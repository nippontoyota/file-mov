-- Migration: 20261215000300_separate_insurance_save_and_return.sql
-- CHG-17: Separates saving insurance policy details (Add/Update Policy) from
-- formally returning the file to Back Office (Send to Back Office).
-- 1. record_insurance_policy gains p_complete (default true for backward-compatible callers;
--    UI 'Add Policy' passes false to store policy_number/document without setting status='issued'
--    or insurance_completed_at until explicit return).
-- 2. New RPC public.return_insurance_to_bo completes Insurance and unlocks Accounts dispatch (D-16).

grant create on schema public to filesdigi_commands;

drop function if exists public.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text);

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
  p_complete boolean default true
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  existing_policy public.insurance_policies;
  req jsonb;
  saved private.command_results;
  v_company text;
  v_policy_no text;
  v_type text;
  v_tally_ref text;
  v_start_date date;
  v_complete boolean;
  v_next_status text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;

  v_company := coalesce(nullif(btrim(coalesce(p_company_name, '')), ''), 'Toyota Insurance Broker');
  v_policy_no := nullif(btrim(coalesce(p_policy_number, '')), '');
  v_type := coalesce(nullif(btrim(p_policy_type), ''), 'comprehensive_1_3');
  v_tally_ref := nullif(btrim(coalesce(p_tally_ref, '')), '');
  v_start_date := coalesce(p_start_date, current_date);
  v_complete := coalesce(p_complete, true);

  if v_policy_no is null then raise exception 'policy_number_required' using errcode='22023'; end if;
  if v_type not in ('comprehensive_1_3', 'comprehensive_1_1', 'standalone_tp', 'own_damage_only') then
    raise exception 'invalid_policy_type' using errcode='22023';
  end if;
  if p_idv is not null and p_idv <= 0 then raise exception 'idv_amount_positive' using errcode='22023'; end if;
  if p_premium is not null and p_premium <= 0 then raise exception 'premium_amount_positive' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_insurance_policy',
    'booking', p_booking,
    'revision', p_revision,
    'company', v_company,
    'policy_number', v_policy_no,
    'type', v_type,
    'idv', p_idv,
    'premium', p_premium,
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
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Insurance' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from public.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into existing_policy from public.insurance_policies where booking_id = b.id;
  v_next_status := case
    when v_complete or existing_policy.status = 'issued' then 'issued'
    else 'pending'
  end;

  insert into public.insurance_policies (
    booking_id, branch_id, status, policy_type, company_name, policy_number,
    idv_amount, premium_amount, policy_start_date, policy_end_date,
    nominee_name, nominee_relation, nominee_age, hypothecation_bank,
    add_ons, document_id, tally_ref, issued_by, issued_at, updated_at
  ) values (
    b.id, b.branch_id, v_next_status, v_type,
    v_company, v_policy_no, p_idv, p_premium, v_start_date, p_end_date,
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
    policy_type = excluded.policy_type,
    company_name = excluded.company_name,
    policy_number = excluded.policy_number,
    idv_amount = excluded.idv_amount,
    premium_amount = excluded.premium_amount,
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

  -- Sync Form 20 policy fields; only mark insurance_completed_at when v_complete is true (or already completed)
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

create or replace function public.return_insurance_to_bo(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  pol public.insurance_policies;
  req jsonb;
  saved private.command_results;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'return_insurance_to_bo',
    'booking', p_booking,
    'revision', p_revision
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
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Insurance' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from public.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into pol from public.insurance_policies where booking_id=b.id for update;
  if not found or nullif(btrim(coalesce(pol.policy_number, '')), '') is null then
    raise exception 'policy_number_required' using errcode='22023';
  end if;

  update public.insurance_policies set
    status = 'issued',
    issued_by = coalesce(issued_by, auth.uid()),
    issued_at = coalesce(issued_at, now()),
    updated_at = now()
  where booking_id = b.id;

  update public.bo_preparations set
    insurance_completed_at = coalesce(insurance_completed_at, now()),
    insurance_completed_by = coalesce(insurance_completed_by, auth.uid()),
    updated_at = now()
  where booking_id = b.id;

  update public.bookings set revision = revision + 1, updated_at = now() where id = b.id returning * into b;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'insurance.policy_issued', b.id, b.revision, pol.policy_number || ' (' || coalesce(pol.company_name, 'Toyota Insurance Broker') || ')');

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function public.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text,boolean) owner to filesdigi_commands;
revoke all on function public.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text,boolean) to authenticated;

alter function public.return_insurance_to_bo(uuid,uuid,integer) owner to filesdigi_commands;
revoke all on function public.return_insurance_to_bo(uuid,uuid,integer) from public, anon, authenticated, service_role;
grant execute on function public.return_insurance_to_bo(uuid,uuid,integer) to authenticated;

revoke create on schema public from filesdigi_commands;

notify pgrst, 'reload schema';
