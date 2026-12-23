-- Migration: 20261222002200_insurance_channel_coverage_margin.sql
-- Adds Insurance Channel decision (In-House vs External + reporting reason),
-- Policy Tenure Type (1+3, 3+3, etc.), Coverage Type (Bumper to Bumper, etc.),
-- Margin/Profit (auto-synced to Finance Side 3), and optional Personal Accident Cover.

grant create on schema public, private to filesdigi_commands;

alter table public.insurance_policies
  add column if not exists insurance_channel text not null default 'in_house',
  add column if not exists external_reason text null,
  add column if not exists external_notes text null,
  add column if not exists policy_tenure_type text not null default '1_3',
  add column if not exists coverage_type text not null default 'bumper_to_bumper',
  add column if not exists margin_amount numeric(12,2) not null default 0,
  add column if not exists pa_cover text null;

alter table public.insurance_policies
  drop constraint if exists insurance_policies_channel_check;
alter table public.insurance_policies
  add constraint insurance_policies_channel_check
  check (insurance_channel in ('in_house', 'external'));

alter table public.insurance_policies
  drop constraint if exists insurance_policies_tenure_check;
alter table public.insurance_policies
  add constraint insurance_policies_tenure_check
  check (policy_tenure_type in ('1_3', '3_3', '1_1', '1_5', 'standalone_od'));

alter table public.insurance_policies
  drop constraint if exists insurance_policies_coverage_check;
alter table public.insurance_policies
  add constraint insurance_policies_coverage_check
  check (coverage_type in ('bumper_to_bumper', 'bumper_to_bumper_rti', 'comprehensive', 'third_party'));

-- Drop previous 18-arg signature before recreating extended backward-compatible signature
drop function if exists public.record_insurance_policy(
  uuid, uuid, integer, text, text, numeric, numeric, text, date, date,
  text, text, integer, text, jsonb, uuid, text, boolean
);

create or replace function public.record_insurance_policy(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_policy_number text,
  p_company_name text default 'Toyota Insurance Broker',
  p_idv numeric default null,
  p_premium numeric default null,
  p_policy_type text default 'comprehensive_1_3',
  p_start_date date default null,
  p_end_date date default null,
  p_nominee_name text default null,
  p_nominee_relation text default null,
  p_nominee_age integer default null,
  p_hypothecation_bank text default null,
  p_add_ons jsonb default '[]'::jsonb,
  p_document_id uuid default null,
  p_tally_ref text default null,
  p_complete boolean default true,
  p_policy_tenure_type text default '1_3',
  p_coverage_type text default 'bumper_to_bumper',
  p_margin numeric default 0,
  p_pa_cover text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  existing_policy public.insurance_policies;
  actor_name text;
  req jsonb;
  saved private.command_results;
  v_company text;
  v_policy_no text;
  v_type text;
  v_tenure text;
  v_coverage text;
  v_margin numeric(12,2);
  v_pa_cover text;
  v_tally_ref text;
  v_start_date date;
  v_complete boolean;
  v_next_status text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;

  v_company := coalesce(nullif(btrim(coalesce(p_company_name, '')), ''), 'Toyota Insurance Broker');
  v_policy_no := nullif(btrim(coalesce(p_policy_number, '')), '');
  v_type := coalesce(nullif(btrim(p_policy_type), ''), 'comprehensive_1_3');
  v_tenure := coalesce(nullif(btrim(coalesce(p_policy_tenure_type, '')), ''), '1_3');
  v_coverage := coalesce(nullif(btrim(coalesce(p_coverage_type, '')), ''), 'bumper_to_bumper');
  v_margin := round(coalesce(p_margin, 0), 2);
  v_pa_cover := nullif(left(btrim(coalesce(p_pa_cover, '')), 120), '');
  v_tally_ref := nullif(btrim(coalesce(p_tally_ref, '')), '');
  v_start_date := coalesce(p_start_date, current_date);
  v_complete := coalesce(p_complete, true);

  if v_policy_no is null then raise exception 'policy_number_required' using errcode='22023'; end if;
  if v_type not in ('comprehensive_1_3', 'comprehensive_1_1', 'standalone_tp', 'own_damage_only') then
    raise exception 'invalid_policy_type' using errcode='22023';
  end if;
  if v_tenure not in ('1_3', '3_3', '1_1', '1_5', 'standalone_od') then
    raise exception 'invalid_policy_tenure_type' using errcode='22023';
  end if;
  if v_coverage not in ('bumper_to_bumper', 'bumper_to_bumper_rti', 'comprehensive', 'third_party') then
    raise exception 'invalid_coverage_type' using errcode='22023';
  end if;
  if p_idv is not null and p_idv <= 0 then raise exception 'idv_amount_positive' using errcode='22023'; end if;
  if p_premium is not null and p_premium <= 0 then raise exception 'premium_amount_positive' using errcode='22023'; end if;
  if v_margin < 0 then raise exception 'margin_amount_non_negative' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'record_insurance_policy',
    'booking', p_booking,
    'revision', p_revision,
    'company', v_company,
    'policy_number', v_policy_no,
    'type', v_type,
    'tenure', v_tenure,
    'coverage', v_coverage,
    'idv', p_idv,
    'premium', p_premium,
    'margin', v_margin,
    'pa_cover', v_pa_cover,
    'tally_ref', coalesce(v_tally_ref, ''),
    'complete', v_complete
  );

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Insurance', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from public.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select display_name into actor_name from public.staff where id=auth.uid();
  select * into existing_policy from public.insurance_policies where booking_id = b.id;
  v_next_status := case
    when v_complete or existing_policy.status = 'issued' then 'issued'
    else 'pending'
  end;

  insert into public.insurance_policies (
    booking_id, branch_id, status, insurance_channel, external_reason, external_notes,
    policy_type, policy_tenure_type, coverage_type, company_name, policy_number,
    idv_amount, premium_amount, margin_amount, pa_cover, policy_start_date, policy_end_date,
    nominee_name, nominee_relation, nominee_age, hypothecation_bank,
    add_ons, document_id, tally_ref, issued_by, issued_at, updated_at
  ) values (
    b.id, b.branch_id, v_next_status, 'in_house', null, null,
    v_type, v_tenure, v_coverage, v_company, v_policy_no,
    p_idv, p_premium, v_margin, v_pa_cover, v_start_date, p_end_date,
    nullif(btrim(coalesce(p_nominee_name, '')), ''),
    nullif(btrim(coalesce(p_nominee_relation, '')), ''),
    p_nominee_age,
    nullif(btrim(coalesce(p_hypothecation_bank, '')), ''),
    coalesce(p_add_ons, '[]'::jsonb), p_document_id, v_tally_ref,
    case when v_next_status = 'issued' then auth.uid() else null end,
    case when v_next_status = 'issued' then now() else null end,
    now()
  )
  on conflict (booking_id) do update set
    status = v_next_status,
    insurance_channel = 'in_house',
    external_reason = null,
    external_notes = null,
    policy_type = excluded.policy_type,
    policy_tenure_type = excluded.policy_tenure_type,
    coverage_type = excluded.coverage_type,
    company_name = excluded.company_name,
    policy_number = excluded.policy_number,
    idv_amount = excluded.idv_amount,
    premium_amount = excluded.premium_amount,
    margin_amount = excluded.margin_amount,
    pa_cover = excluded.pa_cover,
    policy_start_date = excluded.policy_start_date,
    policy_end_date = excluded.policy_end_date,
    nominee_name = excluded.nominee_name,
    nominee_relation = excluded.nominee_relation,
    nominee_age = excluded.nominee_age,
    hypothecation_bank = excluded.hypothecation_bank,
    add_ons = excluded.add_ons,
    document_id = coalesce(excluded.document_id, insurance_policies.document_id),
    tally_ref = coalesce(excluded.tally_ref, insurance_policies.tally_ref),
    issued_by = case
      when v_next_status = 'issued' then coalesce(insurance_policies.issued_by, auth.uid())
      else insurance_policies.issued_by
    end,
    issued_at = case
      when v_next_status = 'issued' then coalesce(insurance_policies.issued_at, now())
      else insurance_policies.issued_at
    end,
    updated_at = now();

  if v_margin > 0 then
    insert into public.finance_ledger_entries(booking_id, branch_id, insurance_commission, updated_by, updated_by_name)
    values(b.id, b.branch_id, v_margin, auth.uid(), actor_name)
    on conflict (booking_id) do update set
      insurance_commission = case
        when public.finance_ledger_entries.month_closed_ym is null then excluded.insurance_commission
        else public.finance_ledger_entries.insurance_commission
      end,
      updated_at = now();
  end if;

  update public.bo_preparations set
    insurance_completed_at = case
      when v_complete then coalesce(insurance_completed_at, now())
      else insurance_completed_at
    end,
    insurance_completed_by = case
      when v_complete then coalesce(insurance_completed_by, auth.uid())
      else insurance_completed_by
    end,
    form20_data = coalesce(form20_data, '{}'::jsonb)
      || jsonb_build_object(
        'insurance_cert_cover_no', v_policy_no,
        'insurance_company', v_company,
        'insurance_date', to_char(v_start_date, 'DD/MM/YYYY'),
        'insurance_exempted', 'No'
      )
      || case
           when p_start_date is not null then jsonb_build_object('insurance_valid_from', to_char(p_start_date, 'DD/MM/YYYY'))
           else '{}'::jsonb
         end
      || case
           when p_end_date is not null then jsonb_build_object('insurance_valid_to', to_char(p_end_date, 'DD/MM/YYYY'))
           else '{}'::jsonb
         end,
    updated_at = now()
  where booking_id = b.id;

  update public.bookings set revision = revision + 1, updated_at = now() where id = b.id returning * into b;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(
      b.branch_id,
      auth.uid(),
      case when v_complete then 'insurance.policy_issued' else 'insurance.policy_saved' end,
      b.id,
      b.revision,
      v_policy_no || ' (' || v_company || ')'
    );

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- External / Direct Insurance declaration RPC (captures high-level reporting reason & clears BO gate)
create or replace function public.record_external_insurance(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text,
  p_notes text default null,
  p_company_name text default null,
  p_policy_number text default null,
  p_document_id uuid default null,
  p_complete boolean default true
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 200), '');
  v_notes text := nullif(left(btrim(coalesce(p_notes, '')), 1000), '');
  v_company text := coalesce(nullif(left(btrim(coalesce(p_company_name, '')), 120), ''), 'External Insurance');
  v_policy_no text := coalesce(nullif(left(btrim(coalesce(p_policy_number, '')), 100), ''), 'EXT-' || to_char(now(), 'YYYYMMDD'));
  v_complete boolean := coalesce(p_complete, true);
  v_next_status text;
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  if v_reason is null then raise exception 'external_reason_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'record_external_insurance',
    'booking', p_booking,
    'revision', p_revision,
    'reason', v_reason,
    'notes', v_notes,
    'company', v_company,
    'policy_no', v_policy_no,
    'complete', v_complete
  );
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Insurance', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from public.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select display_name into actor_name from public.staff where id=auth.uid();
  v_next_status := case when v_complete then 'issued' else 'pending' end;

  insert into public.insurance_policies (
    booking_id, branch_id, status, insurance_channel, external_reason, external_notes,
    policy_type, policy_tenure_type, coverage_type, company_name, policy_number,
    premium_amount, margin_amount, document_id, issued_by, issued_at, updated_at
  ) values (
    b.id, b.branch_id, v_next_status, 'external', v_reason, v_notes,
    'comprehensive_1_3', '1_3', 'comprehensive', v_company, v_policy_no,
    null, 0, p_document_id,
    case when v_complete then auth.uid() else null end,
    case when v_complete then v_now else null end,
    v_now
  )
  on conflict (booking_id) do update set
    status = v_next_status,
    insurance_channel = 'external',
    external_reason = excluded.external_reason,
    external_notes = excluded.external_notes,
    company_name = excluded.company_name,
    policy_number = excluded.policy_number,
    premium_amount = null,
    margin_amount = 0,
    document_id = coalesce(excluded.document_id, insurance_policies.document_id),
    issued_by = case when v_complete then coalesce(insurance_policies.issued_by, auth.uid()) else insurance_policies.issued_by end,
    issued_at = case when v_complete then coalesce(insurance_policies.issued_at, v_now) else insurance_policies.issued_at end,
    updated_at = v_now;

  insert into public.finance_ledger_entries(booking_id, branch_id, insurance_commission, updated_by, updated_by_name)
  values(b.id, b.branch_id, 0, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    insurance_commission = case
      when public.finance_ledger_entries.month_closed_ym is null then 0
      else public.finance_ledger_entries.insurance_commission
    end,
    updated_at = v_now;

  update public.bo_preparations set
    insurance_completed_at = case when v_complete then coalesce(insurance_completed_at, v_now) else insurance_completed_at end,
    insurance_completed_by = case when v_complete then coalesce(insurance_completed_by, auth.uid()) else insurance_completed_by end,
    form20_data = coalesce(form20_data, '{}'::jsonb)
      || jsonb_build_object(
        'insurance_cert_cover_no', v_policy_no,
        'insurance_company', v_company,
        'insurance_exempted', 'Yes'
      ),
    updated_at = v_now
  where booking_id = b.id;

  update public.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'insurance.external_recorded', b.id, b.revision, v_reason);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function public.record_insurance_policy(
  uuid, uuid, integer, text, text, numeric, numeric, text, date, date,
  text, text, integer, text, jsonb, uuid, text, boolean,
  text, text, numeric, text
) owner to filesdigi_commands;
revoke all on function public.record_insurance_policy(
  uuid, uuid, integer, text, text, numeric, numeric, text, date, date,
  text, text, integer, text, jsonb, uuid, text, boolean,
  text, text, numeric, text
) from public, anon, authenticated, service_role;
grant execute on function public.record_insurance_policy(
  uuid, uuid, integer, text, text, numeric, numeric, text, date, date,
  text, text, integer, text, jsonb, uuid, text, boolean,
  text, text, numeric, text
) to authenticated;

alter function public.record_external_insurance(uuid, uuid, integer, text, text, text, text, uuid, boolean) owner to filesdigi_commands;
revoke all on function public.record_external_insurance(uuid, uuid, integer, text, text, text, text, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.record_external_insurance(uuid, uuid, integer, text, text, text, text, uuid, boolean) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
