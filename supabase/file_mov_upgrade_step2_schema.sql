-- ==========================================
-- NIPPON TOYOTA FILE MOVEMENT - DELTA UPGRADE STEP 2 (SCHEMA & RPCs)
-- Covers all migrations after 20261203000400 through latest.
-- Prerequisite: Run file_mov_upgrade_step1_enums.sql FIRST.
-- Target schemas: file_mov, file_mov_private
-- ==========================================

-- ===== Migration: supabase/migrations/20261203000500_fix_allocate_vehicle_sm_data_check.sql =====
-- Fix bookings_data_check violation (SQLSTATE 23514) in allocate_vehicle_sm.
-- bookings.data and booking_versions.data enforce file_mov_private.valid_booking_draft(data),
-- which strictly allows only the 25 OBF form keys.
-- Migration 20261127000200 injected sm_signed_at, sm_signer_name, and sm_signature_type
-- into bookings.data, breaking vehicle allocation. SM approval and signature metadata
-- are recorded on file_mov.sales_submissions (allocated_at, allocated_by, allocator_name,
-- sm_approved_at, sm_approved_by, sm_approver_name).

create or replace function file_mov.allocate_vehicle_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_allocation_ref text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  alloc text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  alloc := nullif(btrim(p_allocation_ref),'');
  if alloc is null or length(alloc) > 100 then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','allocate_vehicle_sm','booking',p_booking,'revision',p_revision,'allocation',alloc);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'sm_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  update file_mov.bookings set
    state='allocated',
    revision=revision+1,
    updated_at=now()
  where id=b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    allocation_ref = alloc,
    allocated_at = now(),
    allocated_by = auth.uid(),
    allocator_name = actor_name,
    sm_approved_at = coalesce(sm_approved_at, now()),
    sm_approved_by = coalesce(sm_approved_by, auth.uid()),
    sm_approver_name = coalesce(sm_approver_name, actor_name)
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.vehicle_allocated', b.id, b.revision, alloc);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end;
$$;

alter function file_mov.allocate_vehicle_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
revoke all on function file_mov.allocate_vehicle_sm(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.allocate_vehicle_sm(uuid, uuid, integer, text) to authenticated;


-- ===== Migration: supabase/migrations/20261215000100_insurance_minimal_handoff.sql =====
-- Migration: 20261215000100_insurance_minimal_handoff.sql
-- CHG-16: Insurance operates on Nippon Toyota's fixed third-party tie-up (Toyota Insurance Broker).
-- Policy underwriting fields (insurer choice, IDV, gross premium, policy type, nominee, add-ons) are
-- no longer mandatory to return the file to BO; policy_number + optional policy copy + verification
-- suffice, while defaulting company_name to 'Toyota Insurance Broker' when omitted.

grant create on schema file_mov to filesdigi_commands;

drop function if exists file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text);
drop function if exists file_mov.record_insurance_policy(uuid,uuid,integer,text,text,text,numeric,numeric,date,date,text,text,integer,text,jsonb,uuid,text);

create or replace function file_mov.record_insurance_policy(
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
  p_tally_ref text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  req jsonb;
  saved file_mov_private.command_results;
  v_company text;
  v_policy_no text;
  v_type text;
  v_tally_ref text;
  v_start_date date;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;

  v_company := coalesce(nullif(btrim(coalesce(p_company_name, '')), ''), 'Toyota Insurance Broker');
  v_policy_no := nullif(btrim(coalesce(p_policy_number, '')), '');
  v_type := coalesce(nullif(btrim(p_policy_type), ''), 'comprehensive_1_3');
  v_tally_ref := nullif(btrim(coalesce(p_tally_ref, '')), '');
  v_start_date := coalesce(p_start_date, current_date);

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
    'tally_ref', coalesce(v_tally_ref, '')
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Insurance' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  insert into file_mov.insurance_policies (
    booking_id, branch_id, status, policy_type, company_name, policy_number,
    idv_amount, premium_amount, policy_start_date, policy_end_date,
    nominee_name, nominee_relation, nominee_age, hypothecation_bank,
    add_ons, document_id, tally_ref, issued_by, issued_at, updated_at
  ) values (
    b.id, b.branch_id, 'issued', v_type,
    v_company, v_policy_no, p_idv, p_premium, v_start_date, p_end_date,
    nullif(btrim(coalesce(p_nominee_name, '')), ''),
    nullif(btrim(coalesce(p_nominee_relation, '')), ''),
    p_nominee_age,
    nullif(btrim(coalesce(p_hypothecation_bank, '')), ''),
    coalesce(p_add_ons, '[]'::jsonb), p_document_id, v_tally_ref, auth.uid(), now(), now()
  )
  on conflict (booking_id) do update set
    status = 'issued',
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
    issued_by = auth.uid(),
    issued_at = now(),
    updated_at = now();

  -- Mark insurance completed (returned to BO) & sync key policy fields into Form 20 draft data
  update file_mov.bo_preparations set
    insurance_completed_at = now(),
    insurance_completed_by = auth.uid(),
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

  update file_mov.bookings set revision = revision + 1, updated_at = now() where id = b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'insurance.policy_issued', b.id, b.revision, v_policy_no || ' (' || v_company || ')');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text) owner to filesdigi_commands;
revoke all on function file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text) to authenticated;

revoke create on schema file_mov from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261215000200_restore_lock_booking_for_document.sql =====
-- Migration: 20261215000200_restore_lock_booking_for_document.sql
-- Restores downstream departmental document kinds (insurance_policy, vehicle_invoice,
-- road_tax_receipt, fastag_document, accessories_bill, gate_pass, delivery_acknowledgment)
-- into file_mov_private.lock_booking_for_document while preserving allocated + bo_review support
-- for BO documents added in 20261130000100_bo_dispatch_gates.sql.

grant create on schema file_mov_private to filesdigi_commands;

create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
          or (m.role in ('Cashier', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

alter function file_mov_private.lock_booking_for_document(uuid,text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
revoke all on function file_mov_private.lock_booking_for_document(uuid,text), file_mov_private.document_object_insert(text) from public,anon,authenticated,service_role;
grant execute on function file_mov_private.document_object_insert(text) to authenticated;

revoke create on schema file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261215000300_separate_insurance_save_and_return.sql =====
-- Migration: 20261215000300_separate_insurance_save_and_return.sql
-- CHG-17: Separates saving insurance policy details (Add/Update Policy) from
-- formally returning the file to Back Office (Send to Back Office).
-- 1. record_insurance_policy gains p_complete (default true for backward-compatible callers;
--    UI 'Add Policy' passes false to store policy_number/document without setting status='issued'
--    or insurance_completed_at until explicit return).
-- 2. New RPC file_mov.return_insurance_to_bo completes Insurance and unlocks Accounts dispatch (D-16).

grant create on schema file_mov to filesdigi_commands;

drop function if exists file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text);

create or replace function file_mov.record_insurance_policy(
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
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  existing_policy file_mov.insurance_policies;
  req jsonb;
  saved file_mov_private.command_results;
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

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Insurance' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into existing_policy from file_mov.insurance_policies where booking_id = b.id;
  v_next_status := case
    when v_complete or existing_policy.status = 'issued' then 'issued'
    else 'pending'
  end;

  insert into file_mov.insurance_policies (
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
  update file_mov.bo_preparations set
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

  update file_mov.bookings set revision = revision + 1, updated_at = now() where id = b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(
      b.branch_id,
      auth.uid(),
      case when v_complete then 'insurance.policy_issued' else 'insurance.policy_saved' end,
      b.id,
      b.revision,
      v_policy_no || ' (' || v_company || ')'
    );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov.return_insurance_to_bo(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  pol file_mov.insurance_policies;
  req jsonb;
  saved file_mov_private.command_results;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'return_insurance_to_bo',
    'booking', p_booking,
    'revision', p_revision
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Insurance' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into pol from file_mov.insurance_policies where booking_id=b.id for update;
  if not found or nullif(btrim(coalesce(pol.policy_number, '')), '') is null then
    raise exception 'policy_number_required' using errcode='22023';
  end if;

  update file_mov.insurance_policies set
    status = 'issued',
    issued_by = coalesce(issued_by, auth.uid()),
    issued_at = coalesce(issued_at, now()),
    updated_at = now()
  where booking_id = b.id;

  update file_mov.bo_preparations set
    insurance_completed_at = coalesce(insurance_completed_at, now()),
    insurance_completed_by = coalesce(insurance_completed_by, auth.uid()),
    updated_at = now()
  where booking_id = b.id;

  update file_mov.bookings set revision = revision + 1, updated_at = now() where id = b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'insurance.policy_issued', b.id, b.revision, pol.policy_number || ' (' || coalesce(pol.company_name, 'Toyota Insurance Broker') || ')');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text,boolean) owner to filesdigi_commands;
revoke all on function file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text,boolean) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text,boolean) to authenticated;

alter function file_mov.return_insurance_to_bo(uuid,uuid,integer) owner to filesdigi_commands;
revoke all on function file_mov.return_insurance_to_bo(uuid,uuid,integer) from public, anon, authenticated, service_role;
grant execute on function file_mov.return_insurance_to_bo(uuid,uuid,integer) to authenticated;

revoke create on schema file_mov from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261215000400_bo_multi_forms.sql =====
-- Migration: 20261215000400_bo_multi_forms.sql
-- Supports multi-form selection and signed uploads in Back Office (Form 20, Form 21, Form 22, Form 34).

grant create on schema file_mov, file_mov_private to filesdigi_commands;

alter table file_mov.bo_preparations
  add column if not exists added_forms text[];

-- 1. Expand booking_documents_kind_check to include form21, form22, form34
alter table file_mov.booking_documents drop constraint if exists booking_documents_kind_check;
alter table file_mov.booking_documents add constraint booking_documents_kind_check
  check(kind in (
    'aadhaar',
    'pan',
    'form20',
    'form21',
    'form22',
    'form34',
    'disclaimer',
    'vahan_ack',
    'payment_receipt',
    'insurance_policy',
    'vehicle_invoice',
    'road_tax_receipt',
    'fastag_document',
    'accessories_bill',
    'rto_rc_copy',
    'gate_pass',
    'delivery_acknowledgment'
  ));

-- 2. Update document locking & storage insert rules to support form21, form22, form34
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
          or (m.role in ('Cashier', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

-- 3. Scoped RPC to persist selected BO forms on bo_preparations.added_forms
create or replace function file_mov.set_bo_added_forms(
  p_booking uuid,
  p_forms text[]
) returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  v_clean text[];
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into b from file_mov.bookings where id = p_booking;
  if not found or b.deleted_at is not null then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;

  perform 1
  from file_mov.memberships m
  join file_mov.staff s on s.id = m.staff_id
  where m.staff_id = auth.uid()
    and m.branch_id = b.branch_id
    and m.role in ('BO', 'SM', 'Admin')
    and m.active
    and s.active
  for share of m, s;

  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into prep from file_mov.bo_preparations where booking_id = b.id for update;
  if not found or prep.pdi_status is distinct from 'passed' then
    raise exception 'pdi_passed_required' using errcode = '22023';
  end if;

  select coalesce(array_agg(f order by ord), '{}'::text[])
  into v_clean
  from (
    select f, min(idx) as ord
    from unnest(coalesce(p_forms, '{}'::text[])) with ordinality as t(f, idx)
    where f in ('form20', 'form21', 'form22', 'form34')
    group by f
  ) dedup;

  update file_mov.bo_preparations
  set added_forms = v_clean,
      updated_at = now()
  where booking_id = b.id;

  return v_clean;
end $$;

alter function file_mov_private.lock_booking_for_document(uuid,text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov.set_bo_added_forms(uuid, text[]) owner to filesdigi_commands;

revoke all on function file_mov_private.lock_booking_for_document(uuid,text), file_mov_private.document_object_insert(text), file_mov.set_bo_added_forms(uuid, text[]) from public, anon, authenticated, service_role;
grant execute on function file_mov_private.document_object_insert(text), file_mov.set_bo_added_forms(uuid, text[]) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261215000500_bo_extra_forms_data.sql =====
-- Migration: 20261215000500_bo_extra_forms_data.sql
-- Stores Form 21, Form 22, and Form 34 inline edits & position offsets on bo_preparations.forms_data.

grant create on schema file_mov to filesdigi_commands;

alter table file_mov.bo_preparations
  add column if not exists forms_data jsonb not null default '{}'::jsonb;

create or replace function file_mov.save_bo_form_data(
  p_booking uuid,
  p_form_key text,
  p_data jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_form_key not in ('form21', 'form22', 'form34') then
    raise exception 'invalid_form_key' using errcode = '22023';
  end if;

  select * into b from file_mov.bookings where id = p_booking;
  if not found or b.deleted_at is not null then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;

  perform 1
  from file_mov.memberships m
  join file_mov.staff s on s.id = m.staff_id
  where m.staff_id = auth.uid()
    and m.branch_id = b.branch_id
    and m.role in ('BO', 'SM', 'Admin')
    and m.active
    and s.active
  for share of m, s;

  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into prep from file_mov.bo_preparations where booking_id = b.id for update;
  if not found or prep.pdi_status is distinct from 'passed' then
    raise exception 'pdi_passed_required' using errcode = '22023';
  end if;

  update file_mov.bo_preparations
  set forms_data = coalesce(forms_data, '{}'::jsonb) || jsonb_build_object(p_form_key, coalesce(p_data, '{}'::jsonb)),
      updated_at = now()
  where booking_id = b.id;

  return b.id;
end $$;

alter function file_mov.save_bo_form_data(uuid, text, jsonb) owner to filesdigi_commands;
revoke all on function file_mov.save_bo_form_data(uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function file_mov.save_bo_form_data(uuid, text, jsonb) to authenticated;

revoke create on schema file_mov from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261216000200_finance_officer_workflow.sql =====
-- Migration: 20261216000200_finance_officer_workflow.sql
-- CHG-20: Finance Officer role, receipt forwarding to Accounts, Side 3 commercial ledger,
-- branch-wide pipeline visibility, and month-end closing workbench.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. Expand booking_payments for bank loan disbursements (DO / NEFT / RTGS) & Finance -> Accounts forwarding
alter table file_mov.booking_payments drop constraint if exists booking_payments_payment_type_check;
alter table file_mov.booking_payments add constraint booking_payments_payment_type_check
  check(payment_type in ('booking_advance', 'balance_payment', 'margin_money', 'accessories', 'loan_disbursement'));

alter table file_mov.booking_payments drop constraint if exists booking_payments_payment_method_check;
alter table file_mov.booking_payments add constraint booking_payments_payment_method_check
  check(payment_method in ('card', 'upi', 'cheque', 'cash', 'neft_rtgs', 'finance_do'));

alter table file_mov.booking_payments
  add column if not exists forwarded_to_accounts_at timestamptz,
  add column if not exists forwarded_to_accounts_by uuid references file_mov.staff(id),
  add column if not exists forwarded_by_name text,
  add column if not exists finance_batch_ref text check(finance_batch_ref is null or length(finance_batch_ref) between 1 and 80),
  add column if not exists finance_notes text;

create index if not exists booking_payments_forwarded_idx
  on file_mov.booking_payments(branch_id, status, forwarded_to_accounts_at);

-- 2. Side 3 Commercial Ledger & Calculations + Per-file Month Closing Lock
create table if not exists file_mov.finance_ledger_entries (
  booking_id uuid primary key references file_mov.bookings(id) on delete cascade,
  branch_id uuid not null references file_mov.branches(id),
  finance_company text,
  dsa_dma text,
  finance_commission numeric(12,2) not null default 0,
  finance_subvention numeric(12,2) not null default 0,
  finance_balance numeric(12,2) not null default 0,
  insurance_commission numeric(12,2) not null default 0,
  tkm_non_target numeric(12,2) not null default 0,
  tkm_target numeric(12,2) not null default 0,
  incentive_so numeric(12,2) not null default 0,
  incentive_insurance numeric(12,2) not null default 0,
  incentive_finance numeric(12,2) not null default 0,
  incentive_accessories numeric(12,2) not null default 0,
  dealer_discount numeric(12,2) not null default 0,
  veh_margin numeric(12,2) not null default 0,
  acc_incentive numeric(12,2) not null default 0,
  admn_incentive numeric(12,2) not null default 0,
  kmpl_interest numeric(12,2) not null default 0,
  other_income numeric(12,2) not null default 0,
  other_expense numeric(12,2) not null default 0,
  nett_profit numeric(12,2) not null default 0,
  remarks text,
  cheque_responsibility_no text,
  cheque_responsibility_amt numeric(12,2),
  cheque_responsibility_date date,
  month_closed_ym text check(month_closed_ym is null or month_closed_ym ~ '^\d{4}-\d{2}$'),
  month_closed_at timestamptz,
  month_closed_by uuid references file_mov.staff(id),
  month_closed_by_name text,
  updated_by uuid references file_mov.staff(id),
  updated_by_name text,
  updated_at timestamptz not null default now()
);

create index if not exists finance_ledger_branch_month_idx
  on file_mov.finance_ledger_entries(branch_id, month_closed_ym);

-- 3. Month-End Closing Registry (per Branch + YYYY-MM period)
create table if not exists file_mov.month_end_closings (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references file_mov.branches(id),
  period_ym text not null check(period_ym ~ '^\d{4}-\d{2}$'),
  cohort_basis text not null default 'invoice_date' check(cohort_basis in ('invoice_date', 'delivery_date', 'booking_date')),
  status text not null default 'closed' check(status in ('closed', 'reopened')),
  closed_booking_count integer not null default 0,
  total_invoiced_amount numeric(14,2) not null default 0,
  total_collected_amount numeric(14,2) not null default 0,
  total_nett_amount numeric(14,2) not null default 0,
  notes text,
  summary_snapshot jsonb not null default '{}'::jsonb,
  closed_by uuid not null references file_mov.staff(id),
  closed_by_name text not null,
  closed_at timestamptz not null default now(),
  reopened_by uuid references file_mov.staff(id),
  reopened_by_name text,
  reopened_at timestamptz,
  reopen_reason text,
  unique(branch_id, period_ym)
);

-- 4. Update Branch Read Scope Functions & RLS Policies to include 'Finance'
create or replace function file_mov_private.can_read_booking_id(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from file_mov.bookings b
    where b.id=p_booking and (
      file_mov_private.can_read_booking(b.branch_id,b.team_id,b.so_id)
      or exists(
        select 1 from file_mov.memberships m where m.staff_id=auth.uid() and m.active and m.branch_id=b.branch_id and m.role in ('Admin','BO','Cashier','Finance')
      )
      or (
        b.state not in ('draft','tl_review','sm_review') and exists(
          select 1 from file_mov.memberships m where m.staff_id=auth.uid() and m.active and m.branch_id=b.branch_id and (
            m.role in ('Admin','BO','Finance')
            or (m.role='Insurance' and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.insurance_dispatched_at is not null))
            or (m.role in ('Accounts','Cashier') and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.accounts_dispatched_at is not null))
            or (m.role='Accessories' and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.accessories_dispatched_at is not null))
            or (m.role='Security' and (
              exists(select 1 from file_mov.delivery_records d where d.booking_id=b.id and d.financial_closure_at is not null)
              or b.state in ('bo_review', 'archived')
            ))
          )
        )
      )
    )
  )
$$;

create or replace function file_mov_private.can_read_payment(p_branch uuid, p_booking uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.memberships m
    where m.staff_id=auth.uid() and m.active and m.branch_id=p_branch and (
      m.role in ('Cashier', 'Finance', 'Accounts', 'Admin') or file_mov_private.can_read_booking_id(p_booking)
    )
  )
$$;

drop policy if exists accounts_records_read on file_mov.accounts_records;
create policy accounts_records_read on file_mov.accounts_records for select to authenticated using(
  exists(
    select 1 from file_mov.memberships m
    join file_mov.bookings b on b.id = accounts_records.booking_id
    where m.branch_id = accounts_records.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and (
        m.role in ('Accounts','Cashier','Finance','BO','SM','Admin')
        or (m.role in ('SO','TL') and b.team_id = m.team_id)
      )
  )
);

drop policy if exists accessories_records_read on file_mov.accessories_records;
create policy accessories_records_read on file_mov.accessories_records for select to authenticated using(
  exists(
    select 1 from file_mov.memberships m
    where m.branch_id = accessories_records.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and (
        m.role in ('Accessories','BO','SM','Accounts','Cashier','Finance','Admin','Security')
        or exists (select 1 from file_mov.bookings b where b.id = accessories_records.booking_id and b.team_id = m.team_id)
      )
  )
);

drop policy if exists delivery_records_read on file_mov.delivery_records;
create policy delivery_records_read on file_mov.delivery_records for select to authenticated using(
  exists(
    select 1 from file_mov.memberships m
    where m.branch_id = delivery_records.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and (
        m.role in ('Security','Accounts','Cashier','Finance','BO','SM','Admin','Accessories')
        or exists (select 1 from file_mov.bookings b where b.id = delivery_records.booking_id and b.team_id = m.team_id)
      )
  )
);

alter table file_mov.finance_ledger_entries enable row level security;
drop policy if exists finance_ledger_read on file_mov.finance_ledger_entries;
create policy finance_ledger_read on file_mov.finance_ledger_entries for select to authenticated using(
  exists(
    select 1 from file_mov.memberships m
    where m.branch_id = finance_ledger_entries.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and m.role in ('Finance', 'Accounts', 'SM', 'Admin')
  )
);
revoke all on file_mov.finance_ledger_entries from public, anon, authenticated, service_role;
grant select on file_mov.finance_ledger_entries to authenticated;
alter table file_mov.finance_ledger_entries owner to filesdigi_commands;

alter table file_mov.month_end_closings enable row level security;
drop policy if exists month_end_closings_read on file_mov.month_end_closings;
create policy month_end_closings_read on file_mov.month_end_closings for select to authenticated using(
  exists(
    select 1 from file_mov.memberships m
    where m.branch_id = month_end_closings.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and m.role in ('Finance', 'Accounts', 'SM', 'Admin')
  )
);
revoke all on file_mov.month_end_closings from public, anon, authenticated, service_role;
grant select on file_mov.month_end_closings to authenticated;
alter table file_mov.month_end_closings owner to filesdigi_commands;

-- 5. Allow Finance Officer to upload loan DO / disbursement payment_receipt documents
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','BO','SO','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('Security','BO','SO','Admin'))
      )
  )
$$;

-- 6. Stored Procedures for Finance Officer

-- 6A. Forward verified receipts (Customer Receipts + Bank Disbursements) to Accounts
create or replace function file_mov.forward_receipts_to_accounts(
  p_operation uuid,
  p_payment_ids uuid[],
  p_batch_ref text default null,
  p_notes text default null
) returns integer
language plpgsql security definer set search_path='' as $$
declare
  v_actor_name text;
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_batch text;
  v_notes text;
  v_count integer := 0;
  v_first_id uuid;
  v_pay file_mov.booking_payments;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if p_payment_ids is null or array_length(p_payment_ids, 1) is null or array_length(p_payment_ids, 1) = 0 then
    raise exception 'no_payments_selected' using errcode='22023';
  end if;

  v_batch := nullif(btrim(coalesce(p_batch_ref, '')), '');
  if v_batch is not null and length(v_batch) > 80 then
    raise exception 'invalid_batch_ref' using errcode='22023';
  end if;
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'forward_receipts_to_accounts',
    'payment_ids', p_payment_ids,
    'batch_ref', v_batch,
    'notes', v_notes
  );
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return 0;
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid() and active;

  for v_pay in
    select * from file_mov.booking_payments
    where id = any(p_payment_ids)
    order by created_at asc
    for update
  loop
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=v_pay.branch_id and m.role in ('Finance', 'Admin') and m.active and s.active
      for share of m, s;
    if not found then
      raise exception 'forbidden' using errcode='42501';
    end if;

    if v_pay.status <> 'verified' then
      raise exception 'payment_not_verified' using errcode='22023';
    end if;

    if v_pay.forwarded_to_accounts_at is null then
      update file_mov.booking_payments set
        forwarded_to_accounts_at = now(),
        forwarded_to_accounts_by = auth.uid(),
        forwarded_by_name = v_actor_name,
        finance_batch_ref = coalesce(v_batch, finance_batch_ref),
        finance_notes = coalesce(v_notes, finance_notes),
        updated_at = now()
      where id = v_pay.id;

      insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
      values(
        v_pay.branch_id,
        auth.uid(),
        'finance.receipt_forwarded',
        v_pay.id,
        coalesce(v_batch, v_pay.receipt_no, v_pay.reference_no)
      );

      v_count := v_count + 1;
      if v_first_id is null then v_first_id := v_pay.id; end if;
    end if;
  end loop;

  if v_count = 0 and not exists (select 1 from file_mov.booking_payments where id = any(p_payment_ids) and forwarded_to_accounts_at is not null) then
    raise exception 'payment_not_found' using errcode='22023';
  end if;

  insert into file_mov_private.command_results values(
    auth.uid(),
    p_operation,
    v_req,
    coalesce(v_first_id, p_payment_ids[1])
  );
  return v_count;
end $$;

-- 6B. Record Verified Bank Loan / Financier DO Disbursement Receipt (and optionally forward immediately)
create or replace function file_mov.record_finance_disbursement_receipt(
  p_operation uuid,
  p_booking uuid,
  p_amount numeric,
  p_method text,
  p_reference text,
  p_receipt_no text,
  p_proof_document uuid default null,
  p_forward_immediately boolean default true,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_method text;
  v_ref text;
  v_rec text;
  v_notes text;
  v_actor_name text;
  v_id uuid;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode='22023';
  end if;

  v_method := lower(btrim(coalesce(p_method, 'finance_do')));
  if v_method not in ('finance_do', 'neft_rtgs', 'cheque', 'upi', 'card', 'cash') then
    raise exception 'invalid_payment_method' using errcode='22023';
  end if;

  v_ref := nullif(btrim(coalesce(p_reference, '')), '');
  if v_ref is null or length(v_ref) > 100 then
    raise exception 'invalid_reference' using errcode='22023';
  end if;

  v_rec := nullif(btrim(coalesce(p_receipt_no, '')), '');
  if v_rec is null or length(v_rec) > 50 then
    raise exception 'receipt_no_required' using errcode='22023';
  end if;

  v_notes := nullif(btrim(coalesce(p_notes, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'record_finance_disbursement_receipt',
    'booking', p_booking,
    'amount', p_amount,
    'method', v_method,
    'reference', v_ref,
    'receipt_no', v_rec,
    'proof', p_proof_document,
    'forward', p_forward_immediately,
    'notes', v_notes
  );
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'booking_not_found' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Finance', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_proof_document is not null then
    perform 1 from file_mov.booking_documents
      where id=p_proof_document and booking_id=b.id and status='ready' and kind='payment_receipt';
    if not found then raise exception 'invalid_proof_document' using errcode='22023'; end if;
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid() and active;

  insert into file_mov.booking_payments(
    booking_id,
    branch_id,
    payment_type,
    amount,
    payment_method,
    reference_no,
    proof_document_id,
    status,
    receipt_no,
    verified_by,
    verified_at,
    created_by,
    forwarded_to_accounts_at,
    forwarded_to_accounts_by,
    forwarded_by_name,
    finance_notes
  ) values (
    b.id,
    b.branch_id,
    'loan_disbursement',
    p_amount,
    v_method,
    v_ref,
    p_proof_document,
    'verified',
    v_rec,
    auth.uid(),
    now(),
    auth.uid(),
    case when p_forward_immediately then now() else null end,
    case when p_forward_immediately then auth.uid() else null end,
    case when p_forward_immediately then v_actor_name else null end,
    v_notes
  ) returning id into v_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
  values(b.branch_id, auth.uid(), 'finance.disbursement_recorded', v_id, v_rec || ' · ' || p_amount::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, v_id);
  return v_id;
end $$;

-- 6C. Save Side 3 Commercial Ledger & Margin Calculations
create or replace function file_mov.save_finance_ledger_entry(
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_existing file_mov.finance_ledger_entries;
  v_actor_name text;
  v_fin_comm numeric(12,2);
  v_fin_subv numeric(12,2);
  v_fin_bal numeric(12,2);
  v_ins_comm numeric(12,2);
  v_tkm_non numeric(12,2);
  v_tkm_tgt numeric(12,2);
  v_inc_so numeric(12,2);
  v_inc_ins numeric(12,2);
  v_inc_fin numeric(12,2);
  v_inc_acc numeric(12,2);
  v_disc numeric(12,2);
  v_veh_mgn numeric(12,2);
  v_acc_inc numeric(12,2);
  v_admn_inc numeric(12,2);
  v_kmpl_int numeric(12,2);
  v_other_in numeric(12,2);
  v_other_ex numeric(12,2);
  v_acc_margin numeric(12,2) := 0;
  v_nett numeric(12,2);
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'booking_not_found' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Finance', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into v_existing from file_mov.finance_ledger_entries where booking_id=b.id for update;
  if found and v_existing.month_closed_ym is not null then
    if exists(
      select 1 from file_mov.month_end_closings mc
      where mc.branch_id = b.branch_id and mc.period_ym = v_existing.month_closed_ym and mc.status = 'closed'
    ) then
      raise exception 'month_locked' using errcode='42501';
    end if;
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid() and active;

  select coalesce(profit_loss_amount, 0) into v_acc_margin
  from file_mov.accessories_records where booking_id = b.id;

  v_fin_comm := coalesce((p_payload->>'finance_commission')::numeric, 0);
  v_fin_subv := coalesce((p_payload->>'finance_subvention')::numeric, 0);
  v_fin_bal := coalesce((p_payload->>'finance_balance')::numeric, v_fin_comm - v_fin_subv);
  v_ins_comm := coalesce((p_payload->>'insurance_commission')::numeric, 0);
  v_tkm_non := coalesce((p_payload->>'tkm_non_target')::numeric, 0);
  v_tkm_tgt := coalesce((p_payload->>'tkm_target')::numeric, 0);
  v_inc_so := coalesce((p_payload->>'incentive_so')::numeric, 0);
  v_inc_ins := coalesce((p_payload->>'incentive_insurance')::numeric, 0);
  v_inc_fin := coalesce((p_payload->>'incentive_finance')::numeric, 0);
  v_inc_acc := coalesce((p_payload->>'incentive_accessories')::numeric, 0);
  v_disc := coalesce((p_payload->>'dealer_discount')::numeric, 0);
  v_veh_mgn := coalesce((p_payload->>'veh_margin')::numeric, 0);
  v_acc_inc := coalesce((p_payload->>'acc_incentive')::numeric, 0);
  v_admn_inc := coalesce((p_payload->>'admn_incentive')::numeric, 0);
  v_kmpl_int := coalesce((p_payload->>'kmpl_interest')::numeric, 0);
  v_other_in := coalesce((p_payload->>'other_income')::numeric, 0);
  v_other_ex := coalesce((p_payload->>'other_expense')::numeric, 0);

  v_nett := (v_fin_bal + v_ins_comm + coalesce(v_acc_margin, 0) + v_veh_mgn + v_tkm_non + v_tkm_tgt + v_other_in)
          - (v_inc_so + v_inc_ins + v_inc_fin + v_inc_acc + v_disc + v_acc_inc + v_admn_inc + v_kmpl_int + v_other_ex);

  insert into file_mov.finance_ledger_entries(
    booking_id, branch_id, finance_company, dsa_dma,
    finance_commission, finance_subvention, finance_balance,
    insurance_commission, tkm_non_target, tkm_target,
    incentive_so, incentive_insurance, incentive_finance, incentive_accessories,
    dealer_discount, veh_margin, acc_incentive, admn_incentive, kmpl_interest,
    other_income, other_expense, nett_profit, remarks,
    cheque_responsibility_no, cheque_responsibility_amt, cheque_responsibility_date,
    updated_by, updated_by_name, updated_at
  ) values (
    b.id, b.branch_id,
    nullif(btrim(coalesce(p_payload->>'finance_company', '')), ''),
    nullif(btrim(coalesce(p_payload->>'dsa_dma', '')), ''),
    v_fin_comm, v_fin_subv, v_fin_bal,
    v_ins_comm, v_tkm_non, v_tkm_tgt,
    v_inc_so, v_inc_ins, v_inc_fin, v_inc_acc,
    v_disc, v_veh_mgn, v_acc_inc, v_admn_inc, v_kmpl_int,
    v_other_in, v_other_ex, v_nett,
    nullif(btrim(coalesce(p_payload->>'remarks', '')), ''),
    nullif(btrim(coalesce(p_payload->>'cheque_responsibility_no', '')), ''),
    nullif(coalesce(p_payload->>'cheque_responsibility_amt', ''), '')::numeric,
    nullif(coalesce(p_payload->>'cheque_responsibility_date', ''), '')::date,
    auth.uid(), v_actor_name, now()
  )
  on conflict (booking_id) do update set
    finance_company = excluded.finance_company,
    dsa_dma = excluded.dsa_dma,
    finance_commission = excluded.finance_commission,
    finance_subvention = excluded.finance_subvention,
    finance_balance = excluded.finance_balance,
    insurance_commission = excluded.insurance_commission,
    tkm_non_target = excluded.tkm_non_target,
    tkm_target = excluded.tkm_target,
    incentive_so = excluded.incentive_so,
    incentive_insurance = excluded.incentive_insurance,
    incentive_finance = excluded.incentive_finance,
    incentive_accessories = excluded.incentive_accessories,
    dealer_discount = excluded.dealer_discount,
    veh_margin = excluded.veh_margin,
    acc_incentive = excluded.acc_incentive,
    admn_incentive = excluded.admn_incentive,
    kmpl_interest = excluded.kmpl_interest,
    other_income = excluded.other_income,
    other_expense = excluded.other_expense,
    nett_profit = excluded.nett_profit,
    remarks = excluded.remarks,
    cheque_responsibility_no = excluded.cheque_responsibility_no,
    cheque_responsibility_amt = excluded.cheque_responsibility_amt,
    cheque_responsibility_date = excluded.cheque_responsibility_date,
    updated_by = excluded.updated_by,
    updated_by_name = excluded.updated_by_name,
    updated_at = now();

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
  values(b.branch_id, auth.uid(), 'finance.ledger_saved', b.id, 'NETT: ' || v_nett::text);

  return b.id;
end $$;

-- 6D. Month-End Close (Lock reconciled files & snapshot totals)
create or replace function file_mov.close_finance_month(
  p_operation uuid,
  p_branch uuid,
  p_period_ym text,
  p_cohort_basis text default 'invoice_date',
  p_booking_ids uuid[] default '{}',
  p_notes text default null,
  p_snapshot jsonb default '{}'::jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_actor_name text;
  v_basis text;
  v_notes text;
  v_closing_id uuid;
  v_b uuid;
  v_invoiced numeric(14,2) := 0;
  v_collected numeric(14,2) := 0;
  v_nett numeric(14,2) := 0;
  v_cnt integer := 0;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_period_ym is null or p_period_ym !~ '^\d{4}-\d{2}$' then
    raise exception 'invalid_period' using errcode='22023';
  end if;
  v_basis := lower(btrim(coalesce(p_cohort_basis, 'invoice_date')));
  if v_basis not in ('invoice_date', 'delivery_date', 'booking_date') then
    raise exception 'invalid_cohort_basis' using errcode='22023';
  end if;
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role in ('Finance', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'close_finance_month',
    'branch', p_branch,
    'period', p_period_ym,
    'basis', v_basis,
    'bookings', p_booking_ids,
    'notes', v_notes
  );
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid() and active;

  if p_booking_ids is not null and array_length(p_booking_ids, 1) > 0 then
    foreach v_b in array p_booking_ids loop
      perform 1 from file_mov.bookings where id=v_b and branch_id=p_branch and deleted_at is null;
      if not found then raise exception 'booking_not_found' using errcode='22023'; end if;

      insert into file_mov.finance_ledger_entries(booking_id, branch_id, month_closed_ym, month_closed_at, month_closed_by, month_closed_by_name)
      values(v_b, p_branch, p_period_ym, now(), auth.uid(), v_actor_name)
      on conflict (booking_id) do update set
        month_closed_ym = p_period_ym,
        month_closed_at = now(),
        month_closed_by = auth.uid(),
        month_closed_by_name = v_actor_name,
        updated_at = now();

      v_cnt := v_cnt + 1;
    end loop;

    select coalesce(sum(coalesce(ar.total_invoice_amount, 0)), 0) into v_invoiced
    from file_mov.accounts_records ar where ar.booking_id = any(p_booking_ids);

    select coalesce(sum(bp.amount), 0) into v_collected
    from file_mov.booking_payments bp where bp.booking_id = any(p_booking_ids) and bp.status = 'verified';

    select coalesce(sum(fle.nett_profit), 0) into v_nett
    from file_mov.finance_ledger_entries fle where fle.booking_id = any(p_booking_ids);
  end if;

  insert into file_mov.month_end_closings(
    branch_id, period_ym, cohort_basis, status,
    closed_booking_count, total_invoiced_amount, total_collected_amount, total_nett_amount,
    notes, summary_snapshot, closed_by, closed_by_name, closed_at
  ) values (
    p_branch, p_period_ym, v_basis, 'closed',
    v_cnt, v_invoiced, v_collected, v_nett,
    v_notes, coalesce(p_snapshot, '{}'::jsonb), auth.uid(), v_actor_name, now()
  )
  on conflict (branch_id, period_ym) do update set
    cohort_basis = excluded.cohort_basis,
    status = 'closed',
    closed_booking_count = excluded.closed_booking_count,
    total_invoiced_amount = excluded.total_invoiced_amount,
    total_collected_amount = excluded.total_collected_amount,
    total_nett_amount = excluded.total_nett_amount,
    notes = excluded.notes,
    summary_snapshot = excluded.summary_snapshot,
    closed_by = excluded.closed_by,
    closed_by_name = excluded.closed_by_name,
    closed_at = now()
  returning id into v_closing_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
  values(p_branch, auth.uid(), 'finance.month_closed', v_closing_id, p_period_ym || ' (' || v_cnt || ' files)');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, v_closing_id);
  return v_closing_id;
end $$;

-- 6E. Reopen Month-End Close (explicit audited exception)
create or replace function file_mov.reopen_finance_month(
  p_operation uuid,
  p_branch uuid,
  p_period_ym text,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_actor_name text;
  v_reason text;
  v_closing file_mov.month_end_closings;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'reason_required' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role in ('Finance', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'reopen_finance_month', 'branch', p_branch, 'period', p_period_ym, 'reason', v_reason);
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into v_closing from file_mov.month_end_closings
  where branch_id=p_branch and period_ym=p_period_ym for update;
  if not found then raise exception 'closing_not_found' using errcode='22023'; end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid() and active;

  update file_mov.month_end_closings set
    status = 'reopened',
    reopened_by = auth.uid(),
    reopened_by_name = v_actor_name,
    reopened_at = now(),
    reopen_reason = v_reason
  where id = v_closing.id;

  update file_mov.finance_ledger_entries set
    month_closed_ym = null,
    month_closed_at = null,
    month_closed_by = null,
    month_closed_by_name = null,
    updated_at = now()
  where branch_id = p_branch and month_closed_ym = p_period_ym;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
  values(p_branch, auth.uid(), 'finance.month_reopened', v_closing.id, p_period_ym || ': ' || v_reason);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, v_closing.id);
  return v_closing.id;
end $$;

-- 7. Privileges & Owners
alter function file_mov_private.can_read_booking_id(uuid) owner to filesdigi_commands;
alter function file_mov_private.can_read_payment(uuid, uuid) owner to filesdigi_commands;
alter function file_mov_private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov.forward_receipts_to_accounts(uuid, uuid[], text, text) owner to filesdigi_commands;
alter function file_mov.record_finance_disbursement_receipt(uuid, uuid, numeric, text, text, text, uuid, boolean, text) owner to filesdigi_commands;
alter function file_mov.save_finance_ledger_entry(uuid, jsonb) owner to filesdigi_commands;
alter function file_mov.close_finance_month(uuid, uuid, text, text, uuid[], text, jsonb) owner to filesdigi_commands;
alter function file_mov.reopen_finance_month(uuid, uuid, text, text) owner to filesdigi_commands;

revoke all on function
  file_mov.forward_receipts_to_accounts(uuid, uuid[], text, text),
  file_mov.record_finance_disbursement_receipt(uuid, uuid, numeric, text, text, text, uuid, boolean, text),
  file_mov.save_finance_ledger_entry(uuid, jsonb),
  file_mov.close_finance_month(uuid, uuid, text, text, uuid[], text, jsonb),
  file_mov.reopen_finance_month(uuid, uuid, text, text)
from public, anon, authenticated, service_role;

grant execute on function
  file_mov.forward_receipts_to_accounts(uuid, uuid[], text, text),
  file_mov.record_finance_disbursement_receipt(uuid, uuid, numeric, text, text, text, uuid, boolean, text),
  file_mov.save_finance_ledger_entry(uuid, jsonb),
  file_mov.close_finance_month(uuid, uuid, text, text, uuid[], text, jsonb),
  file_mov.reopen_finance_month(uuid, uuid, text, text)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

-- 8. Seed Demo Finance Officer Login (fin@test.com / Password: test) in Kalamassery
do $$
declare
  v_id uuid;
  v_branch uuid := 'b1000000-0000-0000-0000-000000000001';
begin
  select id into v_id from auth.users where email = 'fin@test.com';
  if v_id is null then
    v_id := gen_random_uuid();
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token,
      email_change, email_change_token_new, recovery_token
    ) values (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
      'fin@test.com', extensions.crypt('test', extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
    );
    insert into auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), v_id, v_id::text, jsonb_build_object('sub', v_id, 'email', 'fin@test.com'), 'email', now(), now(), now()
    );
  end if;

  insert into file_mov.staff(id, display_name, active)
  values(v_id, 'Demo Finance Officer', true)
  on conflict (id) do update set display_name = excluded.display_name, active = true;

  if exists(select 1 from file_mov.branches where id = v_branch) then
    insert into file_mov.memberships(staff_id, branch_id, team_id, role, active)
    values(v_id, v_branch, null, 'Finance', true)
    on conflict (staff_id, branch_id, team_id, role) do update set active = true;
  end if;
end $$;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261216000300_sm_discount_and_stock_blocking.sql =====
-- Migration: 20261216000300_sm_discount_and_stock_blocking.sql
-- Shifts Sales Manager core action to Discount Verification & Approval while integrating
-- Stock Blocking events matched automatically by (branch_id, Order ID / booking_number).

grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. Expand sales_submissions with Discount Verification & Stock Blocking tracking
alter table file_mov.sales_submissions
  add column if not exists proposed_discount numeric(12,2) not null default 0,
  add column if not exists approved_discount numeric(12,2) not null default 0,
  add column if not exists discount_verified_at timestamptz,
  add column if not exists discount_verified_by uuid references file_mov.staff(id),
  add column if not exists discount_verifier_name text,
  add column if not exists discount_remarks text,
  add column if not exists stock_block_ref text,
  add column if not exists stock_blocked_at timestamptz,
  add column if not exists stock_block_source text check(stock_block_source is null or stock_block_source in ('stock_blocking_app', 'manual_fallback')),
  add column if not exists engine_no text;

-- 2. Stock Blocking Events log (inbound events from external Stock Blocking App, matched by branch + Order ID)
create table if not exists file_mov.stock_block_events (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references file_mov.branches(id),
  booking_id uuid references file_mov.bookings(id) on delete set null,
  external_event_id text,
  order_id text not null check(length(btrim(order_id)) between 1 and 120),
  event_type text not null default 'blocked' check(event_type in ('blocked', 'reallotted', 'released')),
  vin_chassis text,
  engine_no text,
  model text,
  suffix text,
  colour text,
  block_ref text,
  blocked_by_external text,
  blocked_at timestamptz,
  match_status text not null default 'matched' check(match_status in ('matched', 'unmatched_order_id', 'ambiguous_order_id', 'released')),
  resolved_by uuid references file_mov.staff(id),
  resolved_at timestamptz,
  raw_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique nulls not distinct (branch_id, external_event_id)
);

create index if not exists stock_block_events_branch_idx
  on file_mov.stock_block_events(branch_id, match_status, created_at desc);

alter table file_mov.stock_block_events enable row level security;
drop policy if exists stock_block_events_read on file_mov.stock_block_events;
create policy stock_block_events_read on file_mov.stock_block_events for select to authenticated using(
  exists(
    select 1 from file_mov.memberships m
    where m.branch_id = stock_block_events.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and m.role in ('SM', 'BO', 'Finance', 'Accounts', 'Admin')
  )
);
revoke all on file_mov.stock_block_events from public, anon, authenticated, service_role;
grant select on file_mov.stock_block_events to authenticated;
alter table file_mov.stock_block_events owner to filesdigi_commands;

-- 3. Core Internal Helper: Match (branch_id, Order ID) and apply VIN/Engine/Allotment atomically
create or replace function file_mov_private.apply_stock_block_internal(
  p_branch uuid,
  p_order_id text,
  p_vin text,
  p_engine_no text,
  p_model text,
  p_suffix text,
  p_colour text,
  p_block_ref text,
  p_event_type text,
  p_external_event_id text,
  p_actor uuid,
  p_actor_name text,
  p_source text,
  p_raw_payload jsonb
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_norm_order text;
  v_match_count integer := 0;
  v_booking file_mov.bookings;
  v_sub file_mov.sales_submissions;
  v_event_id uuid;
  v_vin text;
  v_eng text;
  v_blk text;
  v_has_balance boolean := false;
  v_next_state text;
  v_new_data jsonb;
begin
  v_norm_order := upper(regexp_replace(btrim(coalesce(p_order_id, '')), '\s+', '', 'g'));
  if v_norm_order = '' then
    raise exception 'order_id_required' using errcode='22023';
  end if;

  if p_external_event_id is not null then
    select id, match_status, booking_id into v_event_id, v_next_state, v_booking.id
    from file_mov.stock_block_events
    where branch_id = p_branch and external_event_id = p_external_event_id;
    if found then
      return jsonb_build_object('event_id', v_event_id, 'match_status', v_next_state, 'booking_id', v_booking.id, 'deduped', true);
    end if;
  end if;

  v_vin := upper(nullif(btrim(coalesce(p_vin, '')), ''));
  v_eng := upper(nullif(btrim(coalesce(p_engine_no, '')), ''));
  v_blk := nullif(btrim(coalesce(p_block_ref, '')), '');

  if p_event_type in ('blocked', 'reallotted') and (v_vin is null or length(v_vin) > 100) then
    raise exception 'vin_required' using errcode='22023';
  end if;

  -- Match active booking by normalized Order ID (booking_number) strictly inside the target branch
  select count(*) into v_match_count
  from file_mov.bookings b
  where b.branch_id = p_branch
    and b.deleted_at is null
    and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order;

  if v_match_count = 0 then
    insert into file_mov.stock_block_events(
      branch_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'unmatched_order_id', coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'unmatched_order_id', 'booking_id', null);
  elsif v_match_count > 1 then
    insert into file_mov.stock_block_events(
      branch_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'ambiguous_order_id', coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'ambiguous_order_id', 'booking_id', null);
  end if;

  select * into v_booking
  from file_mov.bookings b
  where b.branch_id = p_branch
    and b.deleted_at is null
    and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order
  for update;

  insert into file_mov.sales_submissions(booking_id, branch_id, team_id, so_id)
  values(v_booking.id, v_booking.branch_id, v_booking.team_id, v_booking.so_id)
  on conflict (booking_id) do nothing;

  select * into v_sub from file_mov.sales_submissions where booking_id = v_booking.id for update;

  if p_event_type = 'released' then
    update file_mov.sales_submissions set
      allocation_ref = null,
      engine_no = null,
      stock_block_ref = null,
      stock_blocked_at = null,
      stock_block_source = null
    where booking_id = v_booking.id;

    insert into file_mov.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, resolved_by, resolved_at, raw_payload
    ) values (
      p_branch, v_booking.id, p_external_event_id, btrim(p_order_id), 'released', v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'released', p_actor, now(), coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(p_branch, coalesce(p_actor, v_booking.so_id), 'stock_block.released', v_booking.id, v_booking.revision, btrim(p_order_id));

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'released', 'booking_id', v_booking.id);
  end if;

  -- Blocked / Reallotted
  v_new_data := coalesce(v_booking.data, '{}'::jsonb);
  v_new_data := jsonb_set(v_new_data, '{allocation_ref}', to_jsonb(v_vin));
  if v_eng is not null then
    v_new_data := jsonb_set(v_new_data, '{engine_no}', to_jsonb(v_eng));
  end if;
  if v_blk is not null then
    v_new_data := jsonb_set(v_new_data, '{stock_block_ref}', to_jsonb(v_blk));
  end if;

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = v_booking.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified'
  ) into v_has_balance;

  v_next_state := v_booking.state;
  if v_booking.state = 'sm_review' and (v_sub.discount_verified_at is not null or v_sub.sm_approved_at is not null) then
    if v_has_balance then
      v_next_state := 'bo_review';
    else
      v_next_state := 'allocated';
    end if;
  end if;

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = v_booking.id returning * into v_booking;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id)
    values(v_booking.id, v_booking.branch_id)
    on conflict(booking_id) do nothing;
  end if;

  update file_mov.sales_submissions set
    allocation_ref = v_vin,
    engine_no = coalesce(v_eng, engine_no),
    stock_block_ref = coalesce(v_blk, stock_block_ref),
    stock_blocked_at = now(),
    stock_block_source = p_source,
    allocated_at = coalesce(allocated_at, now()),
    allocated_by = coalesce(allocated_by, p_actor),
    allocator_name = coalesce(nullif(p_actor_name, ''), allocator_name, 'Stock Blocking App')
  where booking_id = v_booking.id;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(v_booking.id, v_booking.revision, v_booking.data, coalesce(p_actor, v_booking.so_id), coalesce(nullif(p_actor_name, ''), 'Stock Blocking Sync'), v_booking.form_version);

  insert into file_mov.stock_block_events(
    branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
    model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, resolved_by, resolved_at, raw_payload
  ) values (
    p_branch, v_booking.id, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
    p_model, p_suffix, p_colour, v_blk, coalesce(nullif(p_actor_name, ''), 'Stock Blocking App'), now(), 'matched', p_actor, now(), coalesce(p_raw_payload, '{}'::jsonb)
  ) returning id into v_event_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(p_branch, coalesce(p_actor, v_booking.so_id), 'stock_block.matched', v_booking.id, v_booking.revision, btrim(p_order_id) || ' -> ' || v_vin);

  return jsonb_build_object('event_id', v_event_id, 'match_status', 'matched', 'booking_id', v_booking.id, 'state', v_next_state);
end $$;

-- 4. Public RPC for Staff Stock-Block Sync / Simulator (SM / BO / Admin)
create or replace function file_mov.sync_stock_block_by_order(
  p_operation uuid,
  p_branch uuid,
  p_order_id text,
  p_vin text,
  p_engine_no text default null,
  p_model text default null,
  p_suffix text default null,
  p_colour text default null,
  p_block_ref text default null,
  p_event_type text default 'blocked',
  p_external_event_id text default null
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_actor_name text;
  v_res jsonb;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role in ('SM', 'BO', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'sync_stock_block', 'branch', p_branch, 'order', p_order_id, 'vin', p_vin, 'type', p_event_type);
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return jsonb_build_object('booking_id', v_saved.result, 'deduped', true);
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid() and active;

  v_res := file_mov_private.apply_stock_block_internal(
    p_branch, p_order_id, p_vin, p_engine_no, p_model, p_suffix, p_colour, p_block_ref,
    coalesce(p_event_type, 'blocked'), p_external_event_id, auth.uid(),
    coalesce(v_actor_name, 'Stock Blocking App'), 'stock_blocking_app',
    jsonb_build_object('order_id', p_order_id, 'vin', p_vin, 'engine_no', p_engine_no, 'block_ref', p_block_ref)
  );

  insert into file_mov_private.command_results values(
    auth.uid(), p_operation, v_req,
    coalesce((v_res->>'booking_id')::uuid, (v_res->>'event_id')::uuid)
  );
  return v_res;
end $$;

-- 5. Rematch an unmatched stock_block_events row to a specific booking
create or replace function file_mov.rematch_stock_block_event(
  p_operation uuid,
  p_event_id uuid,
  p_booking uuid
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_ev file_mov.stock_block_events;
  v_b file_mov.bookings;
  v_sub file_mov.sales_submissions;
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_actor_name text;
  v_has_balance boolean := false;
  v_next_state text;
  v_new_data jsonb;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into v_ev from file_mov.stock_block_events where id=p_event_id for update;
  if not found then raise exception 'event_not_found' using errcode='22023'; end if;

  select * into v_b from file_mov.bookings where id=p_booking and branch_id=v_ev.branch_id and deleted_at is null for update;
  if not found then raise exception 'booking_not_found' using errcode='22023'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_ev.branch_id and m.role in ('SM', 'BO', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'rematch_stock_block', 'event', p_event_id, 'booking', p_booking);
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return jsonb_build_object('booking_id', v_saved.result, 'deduped', true);
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid() and active;

  insert into file_mov.sales_submissions(booking_id, branch_id, team_id, so_id)
  values(v_b.id, v_b.branch_id, v_b.team_id, v_b.so_id)
  on conflict (booking_id) do nothing;
  select * into v_sub from file_mov.sales_submissions where booking_id=v_b.id for update;

  v_new_data := coalesce(v_b.data, '{}'::jsonb);
  if v_ev.vin_chassis is not null then
    v_new_data := jsonb_set(v_new_data, '{allocation_ref}', to_jsonb(v_ev.vin_chassis));
  end if;
  if v_ev.engine_no is not null then
    v_new_data := jsonb_set(v_new_data, '{engine_no}', to_jsonb(v_ev.engine_no));
  end if;

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = v_b.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified'
  ) into v_has_balance;

  v_next_state := v_b.state;
  if v_b.state = 'sm_review' and (v_sub.discount_verified_at is not null or v_sub.sm_approved_at is not null) then
    v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
  end if;

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = v_b.id returning * into v_b;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id) values(v_b.id, v_b.branch_id) on conflict(booking_id) do nothing;
  end if;

  update file_mov.sales_submissions set
    allocation_ref = coalesce(v_ev.vin_chassis, allocation_ref),
    engine_no = coalesce(v_ev.engine_no, engine_no),
    stock_block_ref = coalesce(v_ev.block_ref, stock_block_ref),
    stock_blocked_at = coalesce(v_ev.blocked_at, now()),
    stock_block_source = 'stock_blocking_app',
    allocated_at = coalesce(allocated_at, now()),
    allocated_by = coalesce(allocated_by, auth.uid()),
    allocator_name = coalesce(allocator_name, v_actor_name)
  where booking_id = v_b.id;

  update file_mov.stock_block_events set
    booking_id = v_b.id,
    match_status = 'matched',
    resolved_by = auth.uid(),
    resolved_at = now()
  where id = v_ev.id;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(v_b.id, v_b.revision, v_b.data, auth.uid(), v_actor_name, v_b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_b.branch_id, auth.uid(), 'stock_block.rematched', v_b.id, v_b.revision, v_ev.order_id);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, v_b.id);
  return jsonb_build_object('booking_id', v_b.id, 'match_status', 'matched', 'state', v_next_state);
end $$;

-- 6. Sales Manager Discount Verification & Deal Sign-Off (replaces manual VIN typing as SM main job)
create or replace function file_mov.verify_discount_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_approved_discount numeric default 0,
  p_existing_customer boolean default false,
  p_remarks text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_disc numeric(12,2);
  v_rem text;
  v_has_balance boolean := false;
  v_next_state text;
  v_new_data jsonb;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_disc := coalesce(p_approved_discount, 0);
  if v_disc < 0 then
    raise exception 'invalid_discount_amount' using errcode='22023';
  end if;
  v_rem := nullif(btrim(coalesce(p_remarks, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_discount_sm',
    'booking', p_booking,
    'revision', p_revision,
    'approved_discount', v_disc,
    'existing_customer', coalesce(p_existing_customer, false),
    'remarks', v_rem
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('SM', 'Admin') and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then
    raise exception 'tl_approval_required' using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = b.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified'
  ) into v_has_balance;

  v_next_state := b.state;
  if b.state = 'sm_review' and handoff.allocation_ref is not null then
    v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
  end if;

  v_new_data := coalesce(b.data, '{}'::jsonb);
  v_new_data := jsonb_set(v_new_data, '{sm_signed_at}', to_jsonb(now()::text));
  v_new_data := jsonb_set(v_new_data, '{sm_signer_name}', to_jsonb(actor_name));
  v_new_data := jsonb_set(v_new_data, '{sm_signature_type}', '"digital_verified_stamp"');
  v_new_data := jsonb_set(v_new_data, '{approved_discount}', to_jsonb(v_disc));
  v_new_data := jsonb_set(v_new_data, '{existing_customer}', to_jsonb(case when coalesce(p_existing_customer, false) then 'yes' else 'no' end));
  if v_rem is not null then
    v_new_data := jsonb_set(v_new_data, '{discount_remarks}', to_jsonb(v_rem));
  end if;

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = b.id returning * into b;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id) values(b.id, b.branch_id) on conflict(booking_id) do nothing;
  end if;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    approved_discount = v_disc,
    discount_verified_at = now(),
    discount_verified_by = auth.uid(),
    discount_verifier_name = actor_name,
    discount_remarks = v_rem,
    sm_approved_at = coalesce(sm_approved_at, now()),
    sm_approved_by = coalesce(sm_approved_by, auth.uid()),
    sm_approver_name = coalesce(sm_approver_name, actor_name)
  where booking_id = b.id;

  -- Keep Side 3 Finance Ledger dealer_discount synced unless month-closed
  insert into file_mov.finance_ledger_entries(booking_id, branch_id, dealer_discount, updated_by, updated_by_name)
  values(b.id, b.branch_id, v_disc, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    dealer_discount = case
      when file_mov.finance_ledger_entries.month_closed_ym is null then excluded.dealer_discount
      else file_mov.finance_ledger_entries.dealer_discount
    end,
    updated_at = now();

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.discount_verified_by_sm', b.id, b.revision, 'Discount Rs. ' || v_disc::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 7. SM Return for Discount Revision
create or replace function file_mov.return_booking_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_reason text;
  v_actor text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'reason_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'return_sm', 'booking', p_booking, 'revision', p_revision, 'reason', v_reason);
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  if b.state <> 'sm_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('SM', 'Admin') and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select display_name into v_actor from file_mov.staff where id=auth.uid();

  update file_mov.bookings set
    state = 'draft',
    revision = revision + 1,
    updated_at = now()
  where id = b.id returning * into b;

  update file_mov.sales_submissions set
    tl_approved_at = null,
    tl_approved_by = null,
    tl_approver_name = null,
    sm_approved_at = null,
    sm_approved_by = null,
    sm_approver_name = null,
    discount_verified_at = null,
    discount_verified_by = null,
    discount_verifier_name = null,
    discount_remarks = v_reason
  where booking_id = b.id;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), v_actor, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.returned_by_sm', b.id, b.revision, v_reason);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, b.id);
  return b.id;
end $$;

-- 7B. Service-only webhook entrypoint for external Stock Blocking Application
create or replace function file_mov.ingest_stock_block_webhook(
  p_branch uuid,
  p_order_id text,
  p_vin text,
  p_engine_no text default null,
  p_model text default null,
  p_suffix text default null,
  p_colour text default null,
  p_block_ref text default null,
  p_event_type text default 'blocked',
  p_external_event_id text default null,
  p_blocked_by text default null,
  p_raw_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  return file_mov_private.apply_stock_block_internal(
    p_branch, p_order_id, p_vin, p_engine_no, p_model, p_suffix, p_colour, p_block_ref,
    coalesce(p_event_type, 'blocked'), p_external_event_id, null,
    coalesce(nullif(btrim(coalesce(p_blocked_by, '')), ''), 'Stock Blocking App'),
    'stock_blocking_app',
    coalesce(p_raw_payload, '{}'::jsonb)
  );
end $$;

-- 8. Privileges
alter function file_mov_private.apply_stock_block_internal(uuid, text, text, text, text, text, text, text, text, text, uuid, text, text, jsonb) owner to filesdigi_commands;
alter function file_mov.sync_stock_block_by_order(uuid, uuid, text, text, text, text, text, text, text, text, text) owner to filesdigi_commands;
alter function file_mov.rematch_stock_block_event(uuid, uuid, uuid) owner to filesdigi_commands;
alter function file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text) owner to filesdigi_commands;
alter function file_mov.return_booking_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function file_mov.ingest_stock_block_webhook(uuid, text, text, text, text, text, text, text, text, text, text, jsonb) owner to filesdigi_commands;

revoke all on function file_mov_private.apply_stock_block_internal(uuid, text, text, text, text, text, text, text, text, text, uuid, text, text, jsonb)
from public, anon, authenticated, service_role;

revoke all on function
  file_mov.sync_stock_block_by_order(uuid, uuid, text, text, text, text, text, text, text, text, text),
  file_mov.rematch_stock_block_event(uuid, uuid, uuid),
  file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text),
  file_mov.return_booking_sm(uuid, uuid, integer, text),
  file_mov.ingest_stock_block_webhook(uuid, text, text, text, text, text, text, text, text, text, text, jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  file_mov.sync_stock_block_by_order(uuid, uuid, text, text, text, text, text, text, text, text, text),
  file_mov.rematch_stock_block_event(uuid, uuid, uuid),
  file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text),
  file_mov.return_booking_sm(uuid, uuid, integer, text)
to authenticated;

grant execute on function
  file_mov.ingest_stock_block_webhook(uuid, text, text, text, text, text, text, text, text, text, text, jsonb)
to service_role;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261216000400_extend_valid_booking_draft_discount_fields.sql =====
-- Allow optional Deal & Discount request fields in bookings.data / booking_versions.data
-- Preserves all existing OBF keys and registration_same constraints.

create or replace function file_mov_private.valid_booking_draft(p_data jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  item record;
  value text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 16000 then
    return false;
  end if;

  for item in select * from jsonb_each(p_data) loop
    if item.key <> all(array[
      'customer_code','booking_number','enquiry_number','booking_date','tl_name',
      'gst_billing','registration_type','customer_name','communication_address',
      'contact_person','pin','model','suffix_1','suffix_2','colour_1','colour_2',
      'interior_colour','special_request','registration_same','registration_name',
      'registration_address','registration_pin','registration_model','registration_suffix',
      'registration_colour','requested_discount','existing_customer','discount_notes'
    ]) or jsonb_typeof(item.value) <> 'string' then
      return false;
    end if;

    value := item.value #>> '{}';
    if length(value) > (
      case
        when item.key in ('communication_address','special_request','registration_address','discount_notes') then 2000
        else 200
      end
    ) then
      return false;
    end if;
  end loop;

  if coalesce(p_data->>'gst_billing','') not in ('','yes','no')
     or coalesce(p_data->>'registration_type','') not in ('','permanent','temporary')
     or coalesce(p_data->>'existing_customer','') not in ('','yes','no') then
    return false;
  end if;

  if coalesce(p_data->>'booking_date','') <> '' then
    if p_data->>'booking_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    perform (p_data->>'booking_date')::date;
  end if;

  if coalesce(p_data->>'registration_same','no') not in ('yes','no') then
    return false;
  end if;

  if p_data->>'registration_same' = 'yes' and (
    coalesce(p_data->>'registration_name','') <> coalesce(p_data->>'customer_name','') or
    coalesce(p_data->>'registration_address','') <> coalesce(p_data->>'communication_address','') or
    coalesce(p_data->>'registration_pin','') <> coalesce(p_data->>'pin','') or
    coalesce(p_data->>'registration_model','') <> coalesce(p_data->>'model','') or
    coalesce(p_data->>'registration_suffix','') <> coalesce(p_data->>'suffix_1','') or
    coalesce(p_data->>'registration_colour','') <> coalesce(p_data->>'colour_1','')
  ) then
    return false;
  end if;

  return true;
exception when datetime_field_overflow or invalid_datetime_format then
  return false;
end $$;


-- ===== Migration: supabase/migrations/20261216000500_fix_sm_stock_block_rpcs.sql =====
-- Fix sales_submissions insert columns (booking_id, file_revision, sent_by)
-- and avoid writing non-OBF keys into bookings.data (valid_booking_draft check).

create or replace function file_mov_private.apply_stock_block_internal(
  p_branch uuid,
  p_order_id text,
  p_vin text,
  p_engine_no text,
  p_model text,
  p_suffix text,
  p_colour text,
  p_block_ref text,
  p_event_type text,
  p_external_event_id text,
  p_actor uuid,
  p_actor_name text,
  p_source text,
  p_raw_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_norm_order text;
  v_match_count integer := 0;
  v_booking file_mov.bookings;
  v_sub file_mov.sales_submissions;
  v_event_id uuid;
  v_vin text;
  v_eng text;
  v_blk text;
  v_has_balance boolean := false;
  v_next_state text;
begin
  v_norm_order := upper(regexp_replace(btrim(coalesce(p_order_id, '')), '\s+', '', 'g'));
  if v_norm_order = '' then
    raise exception 'order_id_required' using errcode = '22023';
  end if;

  if p_external_event_id is not null then
    select id, match_status, booking_id into v_event_id, v_next_state, v_booking.id
    from file_mov.stock_block_events
    where branch_id = p_branch and external_event_id = p_external_event_id;
    if found then
      return jsonb_build_object('event_id', v_event_id, 'match_status', v_next_state, 'booking_id', v_booking.id, 'deduped', true);
    end if;
  end if;

  v_vin := nullif(upper(regexp_replace(btrim(coalesce(p_vin, '')), '\s+', '', 'g')), '');
  v_eng := nullif(upper(btrim(coalesce(p_engine_no, ''))), '');
  v_blk := nullif(btrim(coalesce(p_block_ref, '')), '');

  if p_event_type in ('blocked', 'reallotted') and (v_vin is null or length(v_vin) < 4) then
    raise exception 'vin_required' using errcode = '22023';
  end if;

  select count(*) into v_match_count
  from file_mov.bookings b
  where b.branch_id = p_branch
    and b.deleted_at is null
    and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order;

  if v_match_count = 0 then
    insert into file_mov.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, null, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'unmatched_order_id', coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'unmatched_order_id', 'booking_id', null);
  elsif v_match_count > 1 then
    insert into file_mov.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, null, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'ambiguous_order_id', coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'ambiguous_order_id', 'booking_id', null);
  end if;

  select * into v_booking
  from file_mov.bookings b
  where b.branch_id = p_branch
    and b.deleted_at is null
    and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order
  for update;

  if p_event_type = 'released' then
    insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(v_booking.id, v_booking.revision, v_booking.data, coalesce(p_actor, v_booking.so_id), coalesce(nullif(p_actor_name, ''), 'Stock Blocking Sync'), v_booking.form_version)
    on conflict (booking_id, revision) do nothing;

    insert into file_mov.sales_submissions(booking_id, file_revision, sent_by)
    values(v_booking.id, v_booking.revision, coalesce(p_actor, v_booking.so_id))
    on conflict (booking_id) do nothing;

    update file_mov.sales_submissions set
      allocation_ref = null,
      engine_no = null,
      stock_block_ref = null,
      stock_blocked_at = null,
      stock_block_source = null
    where booking_id = v_booking.id;

    insert into file_mov.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, resolved_by, resolved_at, raw_payload
    ) values (
      p_branch, v_booking.id, p_external_event_id, btrim(p_order_id), 'released', v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'released', p_actor, now(), coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(p_branch, coalesce(p_actor, v_booking.so_id), 'stock_block.released', v_booking.id, v_booking.revision, btrim(p_order_id));

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'released', 'booking_id', v_booking.id);
  end if;

  select * into v_sub from file_mov.sales_submissions where booking_id = v_booking.id for update;

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = v_booking.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified'
  ) into v_has_balance;

  v_next_state := v_booking.state;
  if v_booking.state = 'sm_review' and (v_sub.discount_verified_at is not null or v_sub.sm_approved_at is not null) then
    if v_has_balance then
      v_next_state := 'bo_review';
    else
      v_next_state := 'allocated';
    end if;
  end if;

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now()
  where id = v_booking.id returning * into v_booking;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(v_booking.id, v_booking.revision, v_booking.data, coalesce(p_actor, v_booking.so_id), coalesce(nullif(p_actor_name, ''), 'Stock Blocking Sync'), v_booking.form_version);

  insert into file_mov.sales_submissions(booking_id, file_revision, sent_by)
  values(v_booking.id, v_booking.revision, coalesce(p_actor, v_booking.so_id))
  on conflict (booking_id) do nothing;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id)
    values(v_booking.id, v_booking.branch_id)
    on conflict(booking_id) do nothing;
  end if;

  update file_mov.sales_submissions set
    allocation_ref = v_vin,
    engine_no = coalesce(v_eng, engine_no),
    stock_block_ref = coalesce(v_blk, stock_block_ref),
    stock_blocked_at = now(),
    stock_block_source = p_source,
    allocated_at = coalesce(allocated_at, now()),
    allocated_by = coalesce(allocated_by, p_actor),
    allocator_name = coalesce(nullif(p_actor_name, ''), allocator_name, 'Stock Blocking App')
  where booking_id = v_booking.id;

  insert into file_mov.stock_block_events(
    branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
    model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, resolved_by, resolved_at, raw_payload
  ) values (
    p_branch, v_booking.id, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
    p_model, p_suffix, p_colour, v_blk, coalesce(nullif(p_actor_name, ''), 'Stock Blocking App'), now(), 'matched', p_actor, now(), coalesce(p_raw_payload, '{}'::jsonb)
  ) returning id into v_event_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(p_branch, coalesce(p_actor, v_booking.so_id), 'stock_block.matched', v_booking.id, v_booking.revision, btrim(p_order_id) || ' -> ' || v_vin);

  return jsonb_build_object('event_id', v_event_id, 'match_status', 'matched', 'booking_id', v_booking.id, 'state', v_next_state);
end $$;

create or replace function file_mov.rematch_stock_block_event(
  p_operation uuid,
  p_event_id uuid,
  p_booking uuid
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_ev file_mov.stock_block_events;
  v_b file_mov.bookings;
  v_sub file_mov.sales_submissions;
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_actor_name text;
  v_has_balance boolean := false;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into v_ev from file_mov.stock_block_events where id=p_event_id for update;
  if not found then raise exception 'not_found' using errcode='22023'; end if;

  select * into v_b from file_mov.bookings where id=p_booking for update;
  if not found or v_b.deleted_at is not null or v_b.branch_id <> v_ev.branch_id then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_b.branch_id and m.role in ('SM', 'BO', 'Admin') and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'rematch_stock_block', 'event', p_event_id, 'booking', p_booking);
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return jsonb_build_object('booking_id', v_saved.result, 'deduped', true);
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid() and active;
  select * into v_sub from file_mov.sales_submissions where booking_id=v_b.id for update;

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = v_b.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified'
  ) into v_has_balance;

  v_next_state := v_b.state;
  if v_b.state = 'sm_review' and (v_sub.discount_verified_at is not null or v_sub.sm_approved_at is not null) then
    v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
  end if;

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now()
  where id = v_b.id returning * into v_b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(v_b.id, v_b.revision, v_b.data, auth.uid(), v_actor_name, v_b.form_version);

  insert into file_mov.sales_submissions(booking_id, file_revision, sent_by)
  values(v_b.id, v_b.revision, auth.uid())
  on conflict (booking_id) do nothing;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id) values(v_b.id, v_b.branch_id) on conflict(booking_id) do nothing;
  end if;

  update file_mov.sales_submissions set
    allocation_ref = coalesce(v_ev.vin_chassis, allocation_ref),
    engine_no = coalesce(v_ev.engine_no, engine_no),
    stock_block_ref = coalesce(v_ev.block_ref, stock_block_ref),
    stock_blocked_at = coalesce(v_ev.blocked_at, now()),
    stock_block_source = 'stock_blocking_app',
    allocated_at = coalesce(allocated_at, now()),
    allocated_by = coalesce(allocated_by, auth.uid()),
    allocator_name = coalesce(allocator_name, v_actor_name)
  where booking_id = v_b.id;

  update file_mov.stock_block_events set
    booking_id = v_b.id,
    match_status = 'matched',
    resolved_by = auth.uid(),
    resolved_at = now()
  where id = v_ev.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_b.branch_id, auth.uid(), 'stock_block.rematched', v_b.id, v_b.revision, v_ev.order_id);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, v_b.id);
  return jsonb_build_object('booking_id', v_b.id, 'match_status', 'matched', 'state', v_next_state);
end $$;

create or replace function file_mov.verify_discount_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_approved_discount numeric default 0,
  p_existing_customer boolean default false,
  p_remarks text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_disc numeric(12,2);
  v_rem text;
  v_new_data jsonb;
  v_has_balance boolean := false;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_disc := coalesce(p_approved_discount, 0);
  if v_disc < 0 then
    raise exception 'invalid_discount' using errcode='22023';
  end if;
  v_rem := nullif(btrim(coalesce(p_remarks, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_discount_sm',
    'booking', p_booking,
    'revision', p_revision,
    'discount', v_disc,
    'existing', coalesce(p_existing_customer, false),
    'remarks', v_rem
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('SM', 'Admin') and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'sm_review' then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then
    raise exception 'tl_approval_required' using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = b.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified'
  ) into v_has_balance;

  v_next_state := b.state;
  if b.state = 'sm_review' and handoff.allocation_ref is not null then
    v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
  end if;

  v_new_data := jsonb_set(
    coalesce(b.data, '{}'::jsonb),
    '{existing_customer}',
    to_jsonb(case when coalesce(p_existing_customer, false) then 'yes' else 'no' end)
  );

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = b.id returning * into b;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id) values(b.id, b.branch_id) on conflict(booking_id) do nothing;
  end if;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    approved_discount = v_disc,
    discount_verified_at = now(),
    discount_verified_by = auth.uid(),
    discount_verifier_name = actor_name,
    discount_remarks = v_rem,
    sm_approved_at = coalesce(sm_approved_at, now()),
    sm_approved_by = coalesce(sm_approved_by, auth.uid()),
    sm_approver_name = coalesce(sm_approver_name, actor_name)
  where booking_id = b.id;

  insert into file_mov.finance_ledger_entries(booking_id, branch_id, dealer_discount, updated_by, updated_by_name)
  values(b.id, b.branch_id, v_disc, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    dealer_discount = case
      when file_mov.finance_ledger_entries.month_closed_ym is null then excluded.dealer_discount
      else file_mov.finance_ledger_entries.dealer_discount
    end,
    updated_at = now();

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.discount_verified_by_sm', b.id, b.revision, 'Discount Rs. ' || v_disc::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261216000600_fix_stock_block_events_unique_nulls.sql =====
-- Replace NULLS NOT DISTINCT constraint with partial unique index so multiple
-- manual / webhook events without external_event_id can coexist in the same branch.

alter table file_mov.stock_block_events
  drop constraint if exists stock_block_events_branch_id_external_event_id_key;

create unique index if not exists stock_block_events_branch_ext_idx
  on file_mov.stock_block_events(branch_id, external_event_id)
  where external_event_id is not null;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261216000700_tl_counter_check_and_corrections.sql =====
-- Migration: 20261216000700_tl_counter_check_and_corrections.sql
-- Enables Team Leader (TL) to counter-check documents and addresses (Right / Wrong),
-- edit/correct customer & registration addresses or replace Aadhaar/PAN directly during tl_review,
-- and return files with structured wrong-item flags or approve forward to SM.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. Expand sales_submissions with TL Counter-Check statuses & correction notes
alter table file_mov.sales_submissions
  add column if not exists tl_address_status text check(tl_address_status is null or tl_address_status in ('right', 'corrected', 'wrong')),
  add column if not exists tl_address_notes text,
  add column if not exists tl_aadhaar_status text check(tl_aadhaar_status is null or tl_aadhaar_status in ('right', 'replaced', 'wrong')),
  add column if not exists tl_pan_status text check(tl_pan_status is null or tl_pan_status in ('right', 'replaced', 'wrong')),
  add column if not exists tl_correction_summary text,
  add column if not exists tl_checked_at timestamptz,
  add column if not exists tl_checked_by uuid references file_mov.staff(id);

-- 2. Allow TL (in addition to SO during draft) to replace/upload corrected Aadhaar/PAN in tl_review
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if b.state = 'draft' then
      if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
      perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
        where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
      if not found then raise exception 'forbidden' using errcode='42501'; end if;
      select * into b from file_mov.bookings where id=p_booking for update;
    elsif b.state = 'tl_review' then
      perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
        where m.staff_id=auth.uid() and m.branch_id=b.branch_id
          and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id)
          and m.active and s.active for share of m,s;
      if not found then raise exception 'forbidden' using errcode='42501'; end if;
      select * into b from file_mov.bookings where id=p_booking for update;
    else
      raise exception 'forbidden' using errcode='42501';
    end if;

  elsif p_kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
          or (m.role in ('Cashier', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan'))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

-- 3. RPC for Team Leader to save Address / Customer / Registration corrections & Right/Wrong flags
create or replace function file_mov.save_tl_counter_check(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_data jsonb,
  p_address_status text default 'right',
  p_address_notes text default null,
  p_aadhaar_status text default 'right',
  p_pan_status text default 'right',
  p_correction_summary text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_merged jsonb;
  v_addr_status text;
  v_aadhaar_status text;
  v_pan_status text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_addr_status := coalesce(nullif(btrim(p_address_status), ''), 'right');
  v_aadhaar_status := coalesce(nullif(btrim(p_aadhaar_status), ''), 'right');
  v_pan_status := coalesce(nullif(btrim(p_pan_status), ''), 'right');

  if v_addr_status not in ('right', 'corrected', 'wrong')
     or v_aadhaar_status not in ('right', 'replaced', 'wrong')
     or v_pan_status not in ('right', 'replaced', 'wrong') then
    raise exception 'invalid_check_status' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'save_tl_counter_check',
    'booking', p_booking,
    'revision', p_revision,
    'data', p_data,
    'addr', v_addr_status,
    'aadhaar', v_aadhaar_status,
    'pan', v_pan_status
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  if b.state <> 'tl_review' then raise exception 'invalid_state' using errcode='22023'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id
      and m.role in ('TL', 'Admin') and (m.role='Admin' or m.team_id=b.team_id)
      and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  v_merged := coalesce(b.data, '{}'::jsonb) || coalesce(p_data, '{}'::jsonb);
  if not file_mov_private.valid_booking_draft(v_merged) then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found then raise exception 'submission_required' using errcode='22023'; end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  update file_mov.bookings set
    data = v_merged,
    customer_id = coalesce(nullif(btrim(v_merged->>'customer_code'), ''), customer_id),
    revision = revision + 1,
    updated_at = now()
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  -- Preserve valid existing Aadhaar/PAN document snapshots when TL edits address/name typo
  if v_aadhaar_status in ('right', 'replaced') then
    update file_mov.booking_documents set
      owner_snapshot = file_mov_private.registration_subject(b.data)
    where booking_id = b.id and kind = 'aadhaar' and status = 'ready';
  end if;
  if v_pan_status in ('right', 'replaced') then
    update file_mov.booking_documents set
      owner_snapshot = file_mov_private.registration_subject(b.data)
    where booking_id = b.id and kind = 'pan' and status = 'ready';
  end if;

  update file_mov.sales_submissions set
    received_at = coalesce(received_at, now()),
    received_by = coalesce(received_by, auth.uid()),
    tl_address_status = v_addr_status,
    tl_address_notes = nullif(btrim(coalesce(p_address_notes, '')), ''),
    tl_aadhaar_status = v_aadhaar_status,
    tl_pan_status = v_pan_status,
    tl_correction_summary = nullif(btrim(coalesce(p_correction_summary, '')), ''),
    tl_checked_at = now(),
    tl_checked_by = auth.uid()
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.corrected_by_tl', b.id, b.revision, coalesce(nullif(btrim(p_correction_summary), ''), 'Counter-check saved (' || v_addr_status || ')'));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 4. Update approve_booking_tl to enforce KYC readiness & zero unresolved 'wrong' flags
create or replace function file_mov.approve_booking_tl(p_operation uuid, p_booking uuid, p_revision integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; handoff file_mov.sales_submissions; req jsonb; saved file_mov_private.command_results; actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','approve_tl','booking',p_booking,'revision',p_revision);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and (m.role='Admin' or (m.team_id=b.team_id and m.role='TL')) and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.received_at is null then raise exception 'receipt_required' using errcode='22023'; end if;
  if handoff.tl_approved_at is not null then return b.id; end if;

  if coalesce(handoff.tl_address_status, 'right') = 'wrong'
     or coalesce(handoff.tl_aadhaar_status, 'right') = 'wrong'
     or coalesce(handoff.tl_pan_status, 'right') = 'wrong' then
    raise exception 'wrong_items_must_be_corrected_or_returned' using errcode='22023';
  end if;

  if not exists(select 1 from file_mov.booking_documents where booking_id=b.id and kind='aadhaar' and status='ready')
     or not exists(select 1 from file_mov.booking_documents where booking_id=b.id and kind='pan' and status='ready') then
    raise exception 'kyc_documents_required' using errcode='22023';
  end if;

  update file_mov.bookings set state='sm_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);
  update file_mov.sales_submissions set
    tl_approved_by = auth.uid(),
    tl_approved_at = now(),
    tl_approver_name = actor_name,
    tl_address_status = coalesce(tl_address_status, 'right'),
    tl_aadhaar_status = coalesce(tl_aadhaar_status, 'right'),
    tl_pan_status = coalesce(tl_pan_status, 'right'),
    tl_checked_at = coalesce(tl_checked_at, now()),
    tl_checked_by = coalesce(tl_checked_by, auth.uid())
  where booking_id=b.id;
  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision)
    values(b.branch_id, auth.uid(), 'booking.approved_by_tl', b.id, b.revision);
  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.save_tl_counter_check(uuid, uuid, integer, jsonb, text, text, text, text, text) owner to filesdigi_commands;
revoke all on function file_mov.save_tl_counter_check(uuid, uuid, integer, jsonb, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.save_tl_counter_check(uuid, uuid, integer, jsonb, text, text, text, text, text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261216000800_enforce_rigid_so_tl_sm_pipeline.sql =====
-- Migration: 20261216000800_enforce_rigid_so_tl_sm_pipeline.sql
-- Rigidly enforces the sequential dealership pipeline:
--   SO (draft -> tl_review)
--   -> TL (basic counter-checks verified: Address + Aadhaar + PAN -> sm_review)
--   -> SM (discount verified & signed -> allocated / bo_review when stock blocked & balance verified)
-- Removes Admin inheritance on approval RPCs and blocks all shortcuts past TL basic checks or SM discount verification.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. Team Leader counter-check save: restricted strictly to active TL in booking's branch & team
create or replace function file_mov.save_tl_counter_check(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_data jsonb,
  p_address_status text default 'right',
  p_address_notes text default null,
  p_aadhaar_status text default 'right',
  p_pan_status text default 'right',
  p_correction_summary text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_merged jsonb;
  v_addr_status text;
  v_aadhaar_status text;
  v_pan_status text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_addr_status := coalesce(nullif(btrim(p_address_status), ''), 'right');
  v_aadhaar_status := coalesce(nullif(btrim(p_aadhaar_status), ''), 'right');
  v_pan_status := coalesce(nullif(btrim(p_pan_status), ''), 'right');

  if v_addr_status not in ('right', 'corrected', 'wrong')
     or v_aadhaar_status not in ('right', 'replaced', 'wrong')
     or v_pan_status not in ('right', 'replaced', 'wrong') then
    raise exception 'invalid_check_status' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'save_tl_counter_check',
    'booking', p_booking,
    'revision', p_revision,
    'data', p_data,
    'addr', v_addr_status,
    'aadhaar', v_aadhaar_status,
    'pan', v_pan_status
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'tl_review' then raise exception 'invalid_state' using errcode='22023'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  v_merged := coalesce(b.data, '{}'::jsonb) || coalesce(p_data, '{}'::jsonb);
  if not file_mov_private.valid_booking_draft(v_merged) then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found then raise exception 'submission_required' using errcode='22023'; end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  update file_mov.bookings set
    data = v_merged,
    customer_id = coalesce(nullif(btrim(v_merged->>'customer_code'), ''), customer_id),
    revision = revision + 1,
    updated_at = now()
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  if v_aadhaar_status in ('right', 'replaced') then
    update file_mov.booking_documents set
      owner_snapshot = file_mov_private.registration_subject(b.data)
    where booking_id = b.id and kind = 'aadhaar' and status = 'ready';
  end if;
  if v_pan_status in ('right', 'replaced') then
    update file_mov.booking_documents set
      owner_snapshot = file_mov_private.registration_subject(b.data)
    where booking_id = b.id and kind = 'pan' and status = 'ready';
  end if;

  update file_mov.sales_submissions set
    received_at = coalesce(received_at, now()),
    received_by = coalesce(received_by, auth.uid()),
    tl_address_status = v_addr_status,
    tl_address_notes = nullif(btrim(coalesce(p_address_notes, '')), ''),
    tl_aadhaar_status = v_aadhaar_status,
    tl_pan_status = v_pan_status,
    tl_correction_summary = nullif(btrim(coalesce(p_correction_summary, '')), ''),
    tl_checked_at = now(),
    tl_checked_by = auth.uid()
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.corrected_by_tl', b.id, b.revision, coalesce(nullif(btrim(p_correction_summary), ''), 'Counter-check saved (' || v_addr_status || ')'));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 2. TL approval (tl_review -> sm_review): STRICT TL role + explicit verified checks + KYC snapshots
create or replace function file_mov.approve_booking_tl(p_operation uuid, p_booking uuid, p_revision integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; handoff file_mov.sales_submissions; req jsonb; saved file_mov_private.command_results; actor_name text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'approve_tl', 'booking', p_booking, 'revision', p_revision);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.received_at is null then raise exception 'receipt_required' using errcode='22023'; end if;
  if handoff.tl_approved_at is not null then return b.id; end if;

  -- Rigid basic TL counter-check gate
  if handoff.tl_checked_at is null
     or handoff.tl_address_status is null
     or handoff.tl_aadhaar_status is null
     or handoff.tl_pan_status is null then
    raise exception 'tl_checks_required' using errcode='22023';
  end if;

  if handoff.tl_address_status = 'wrong'
     or handoff.tl_aadhaar_status = 'wrong'
     or handoff.tl_pan_status = 'wrong' then
    raise exception 'wrong_items_must_be_corrected_or_returned' using errcode='22023';
  end if;

  if exists(
    select 1 from unnest(array['aadhaar','pan']) k
    where not exists(
      select 1 from file_mov.booking_documents d
      where d.booking_id=b.id and d.kind=k and d.status='ready'
        and d.owner_snapshot=file_mov_private.registration_subject(b.data)
        and d.version=(select max(x.version) from file_mov.booking_documents x where x.booking_id=b.id and x.kind=k and x.status='ready')
    )
  ) then
    raise exception 'kyc_documents_required' using errcode='22023';
  end if;

  update file_mov.bookings set state='sm_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);
  update file_mov.sales_submissions set
    tl_approved_by = auth.uid(),
    tl_approved_at = now(),
    tl_approver_name = actor_name
  where booking_id=b.id;
  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision)
    values(b.branch_id, auth.uid(), 'booking.approved_by_tl', b.id, b.revision);
  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 3. SM Discount Verification & Sign-Off: STRICT SM role + requires verified TL checks
create or replace function file_mov.verify_discount_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_approved_discount numeric default 0,
  p_existing_customer boolean default false,
  p_remarks text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_disc numeric(12,2);
  v_rem text;
  v_new_data jsonb;
  v_has_balance boolean := false;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_disc := coalesce(p_approved_discount, 0);
  if v_disc < 0 then
    raise exception 'invalid_discount' using errcode='22023';
  end if;
  v_rem := nullif(btrim(coalesce(p_remarks, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_discount_sm',
    'booking', p_booking,
    'revision', p_revision,
    'discount', v_disc,
    'existing', coalesce(p_existing_customer, false),
    'remarks', v_rem
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'sm_review' then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null or handoff.tl_checked_at is null then
    raise exception 'tl_approval_required' using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = b.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified'
  ) into v_has_balance;

  v_next_state := b.state;
  if b.state = 'sm_review' and handoff.allocation_ref is not null then
    v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
  end if;

  v_new_data := jsonb_set(
    coalesce(b.data, '{}'::jsonb),
    '{existing_customer}',
    to_jsonb(case when coalesce(p_existing_customer, false) then 'yes' else 'no' end)
  );

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = b.id returning * into b;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id) values(b.id, b.branch_id) on conflict(booking_id) do nothing;
  end if;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    approved_discount = v_disc,
    discount_verified_at = now(),
    discount_verified_by = auth.uid(),
    discount_verifier_name = actor_name,
    discount_remarks = v_rem,
    sm_approved_at = now(),
    sm_approved_by = auth.uid(),
    sm_approver_name = actor_name
  where booking_id = b.id;

  insert into file_mov.finance_ledger_entries(booking_id, branch_id, dealer_discount, updated_by, updated_by_name)
  values(b.id, b.branch_id, v_disc, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    dealer_discount = case
      when file_mov.finance_ledger_entries.month_closed_ym is null then excluded.dealer_discount
      else file_mov.finance_ledger_entries.dealer_discount
    end,
    updated_at = now();

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.discount_verified_by_sm', b.id, b.revision, 'Discount Rs. ' || v_disc::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 4. Manual VIN Fallback (allocate_vehicle_sm): CANNOT bypass TL checks OR SM Discount Verification
create or replace function file_mov.allocate_vehicle_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_allocation_ref text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  alloc text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  alloc := nullif(btrim(p_allocation_ref),'');
  if alloc is null or length(alloc) > 100 then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','allocate_vehicle_sm','booking',p_booking,'revision',p_revision,'allocation',alloc);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'sm_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;
  if handoff.discount_verified_at is null then raise exception 'discount_verification_required' using errcode='22023'; end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  update file_mov.bookings set
    state='allocated',
    revision=revision+1,
    updated_at=now()
  where id=b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    allocation_ref = alloc,
    stock_block_source = coalesce(stock_block_source, 'manual_fallback'),
    allocated_at = now(),
    allocated_by = auth.uid(),
    allocator_name = actor_name
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.vehicle_allocated', b.id, b.revision, alloc);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 5. Handover to BO: requires TL approval, SM Discount Verification, Stock/VIN, and verified Balance Payment
create or replace function file_mov.handover_to_bo_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','handover_to_bo_sm','booking',p_booking,'revision',p_revision);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state not in ('allocated', 'sm_review') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;
  if handoff.discount_verified_at is null then raise exception 'discount_verification_required' using errcode='22023'; end if;
  if handoff.allocation_ref is null then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  perform 1 from file_mov.booking_payments
    where booking_id = b.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified';
  if not found then
    raise exception 'balance_payment_required' using errcode='22023';
  end if;

  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    sm_approved_by=coalesce(sm_approved_by, auth.uid()),
    sm_approved_at=coalesce(sm_approved_at, now()),
    sm_approver_name=coalesce(sm_approver_name, actor_name)
  where booking_id=b.id;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
    on conflict(booking_id) do nothing;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.approved_by_sm', b.id, b.revision, handoff.allocation_ref);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 6. Harden Stock Block transitions: strictly require TL approval AND SM discount_verified_at (no sm_approved_at shortcut)
create or replace function file_mov_private.apply_stock_block_internal(
  p_branch uuid,
  p_order_id text,
  p_vin text,
  p_engine_no text,
  p_model text,
  p_suffix text,
  p_colour text,
  p_block_ref text,
  p_event_type text,
  p_external_event_id text,
  p_actor uuid,
  p_actor_name text,
  p_source text,
  p_raw_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_norm_order text;
  v_match_count integer := 0;
  v_booking file_mov.bookings;
  v_sub file_mov.sales_submissions;
  v_event_id uuid;
  v_vin text;
  v_eng text;
  v_blk text;
  v_has_balance boolean := false;
  v_next_state text;
begin
  v_norm_order := upper(regexp_replace(btrim(coalesce(p_order_id, '')), '\s+', '', 'g'));
  if v_norm_order = '' then
    raise exception 'order_id_required' using errcode = '22023';
  end if;

  if p_external_event_id is not null then
    select id, match_status, booking_id into v_event_id, v_next_state, v_booking.id
    from file_mov.stock_block_events
    where branch_id = p_branch and external_event_id = p_external_event_id;
    if found then
      return jsonb_build_object('event_id', v_event_id, 'match_status', v_next_state, 'booking_id', v_booking.id, 'deduped', true);
    end if;
  end if;

  v_vin := nullif(upper(regexp_replace(btrim(coalesce(p_vin, '')), '\s+', '', 'g')), '');
  v_eng := nullif(upper(btrim(coalesce(p_engine_no, ''))), '');
  v_blk := nullif(btrim(coalesce(p_block_ref, '')), '');

  if p_event_type in ('blocked', 'reallotted') and (v_vin is null or length(v_vin) < 4) then
    raise exception 'vin_required' using errcode = '22023';
  end if;

  select count(*) into v_match_count
  from file_mov.bookings b
  where b.branch_id = p_branch
    and b.deleted_at is null
    and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order;

  if v_match_count = 0 then
    insert into file_mov.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, null, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'unmatched_order_id', coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'unmatched_order_id', 'booking_id', null);
  elsif v_match_count > 1 then
    insert into file_mov.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, null, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'ambiguous_order_id', coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'ambiguous_order_id', 'booking_id', null);
  end if;

  select * into v_booking
  from file_mov.bookings b
  where b.branch_id = p_branch
    and b.deleted_at is null
    and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order
  for update;

  if p_event_type = 'released' then
    insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(v_booking.id, v_booking.revision, v_booking.data, coalesce(p_actor, v_booking.so_id), coalesce(nullif(p_actor_name, ''), 'Stock Blocking Sync'), v_booking.form_version)
    on conflict (booking_id, revision) do nothing;

    insert into file_mov.sales_submissions(booking_id, file_revision, sent_by)
    values(v_booking.id, v_booking.revision, coalesce(p_actor, v_booking.so_id))
    on conflict (booking_id) do nothing;

    update file_mov.sales_submissions set
      allocation_ref = null,
      engine_no = null,
      stock_block_ref = null,
      stock_blocked_at = null,
      stock_block_source = null
    where booking_id = v_booking.id;

    insert into file_mov.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, resolved_by, resolved_at, raw_payload
    ) values (
      p_branch, v_booking.id, p_external_event_id, btrim(p_order_id), 'released', v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'released', p_actor, now(), coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(p_branch, coalesce(p_actor, v_booking.so_id), 'stock_block.released', v_booking.id, v_booking.revision, btrim(p_order_id));

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'released', 'booking_id', v_booking.id);
  end if;

  select * into v_sub from file_mov.sales_submissions where booking_id = v_booking.id for update;

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = v_booking.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified'
  ) into v_has_balance;

  v_next_state := v_booking.state;
  if v_booking.state = 'sm_review' and v_sub.tl_approved_at is not null and v_sub.discount_verified_at is not null then
    v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
  end if;

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now()
  where id = v_booking.id returning * into v_booking;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(v_booking.id, v_booking.revision, v_booking.data, coalesce(p_actor, v_booking.so_id), coalesce(nullif(p_actor_name, ''), 'Stock Blocking Sync'), v_booking.form_version);

  insert into file_mov.sales_submissions(booking_id, file_revision, sent_by)
  values(v_booking.id, v_booking.revision, coalesce(p_actor, v_booking.so_id))
  on conflict (booking_id) do nothing;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id)
    values(v_booking.id, v_booking.branch_id)
    on conflict(booking_id) do nothing;
  end if;

  update file_mov.sales_submissions set
    allocation_ref = v_vin,
    engine_no = coalesce(v_eng, engine_no),
    stock_block_ref = coalesce(v_blk, stock_block_ref),
    stock_blocked_at = now(),
    stock_block_source = p_source,
    allocated_at = coalesce(allocated_at, now()),
    allocated_by = coalesce(allocated_by, p_actor),
    allocator_name = coalesce(nullif(p_actor_name, ''), allocator_name, 'Stock Blocking App')
  where booking_id = v_booking.id;

  insert into file_mov.stock_block_events(
    branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
    model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, resolved_by, resolved_at, raw_payload
  ) values (
    p_branch, v_booking.id, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
    p_model, p_suffix, p_colour, v_blk, coalesce(nullif(p_actor_name, ''), 'Stock Blocking App'), now(), 'matched', p_actor, now(), coalesce(p_raw_payload, '{}'::jsonb)
  ) returning id into v_event_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(p_branch, coalesce(p_actor, v_booking.so_id), 'stock_block.matched', v_booking.id, v_booking.revision, btrim(p_order_id) || ' -> ' || v_vin);

  return jsonb_build_object('event_id', v_event_id, 'match_status', 'matched', 'booking_id', v_booking.id, 'state', v_next_state);
end $$;

create or replace function file_mov.rematch_stock_block_event(
  p_operation uuid,
  p_event_id uuid,
  p_booking uuid
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_ev file_mov.stock_block_events;
  v_b file_mov.bookings;
  v_sub file_mov.sales_submissions;
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_actor_name text;
  v_has_balance boolean := false;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into v_ev from file_mov.stock_block_events where id=p_event_id for update;
  if not found then raise exception 'not_found' using errcode='22023'; end if;

  select * into v_b from file_mov.bookings where id=p_booking for update;
  if not found or v_b.deleted_at is not null or v_b.branch_id <> v_ev.branch_id then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_b.branch_id and m.role in ('SM', 'BO', 'Admin') and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'rematch_stock_block', 'event', p_event_id, 'booking', p_booking);
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return jsonb_build_object('booking_id', v_saved.result, 'deduped', true);
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid() and active;
  select * into v_sub from file_mov.sales_submissions where booking_id=v_b.id for update;

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = v_b.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified'
  ) into v_has_balance;

  v_next_state := v_b.state;
  if v_b.state = 'sm_review' and v_sub.tl_approved_at is not null and v_sub.discount_verified_at is not null then
    v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
  end if;

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now()
  where id = v_b.id returning * into v_b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(v_b.id, v_b.revision, v_b.data, auth.uid(), v_actor_name, v_b.form_version);

  insert into file_mov.sales_submissions(booking_id, file_revision, sent_by)
  values(v_b.id, v_b.revision, auth.uid())
  on conflict (booking_id) do nothing;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id) values(v_b.id, v_b.branch_id) on conflict(booking_id) do nothing;
  end if;

  update file_mov.sales_submissions set
    allocation_ref = coalesce(v_ev.vin_chassis, allocation_ref),
    engine_no = coalesce(v_ev.engine_no, engine_no),
    stock_block_ref = coalesce(v_ev.block_ref, stock_block_ref),
    stock_blocked_at = coalesce(v_ev.blocked_at, now()),
    stock_block_source = 'stock_blocking_app',
    allocated_at = coalesce(allocated_at, now()),
    allocated_by = coalesce(allocated_by, auth.uid()),
    allocator_name = coalesce(allocator_name, v_actor_name)
  where booking_id = v_b.id;

  update file_mov.stock_block_events set
    booking_id = v_b.id,
    match_status = 'matched',
    resolved_by = auth.uid(),
    resolved_at = now()
  where id = v_ev.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_b.branch_id, auth.uid(), 'stock_block.rematched', v_b.id, v_b.revision, v_ev.order_id);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, v_b.id);
  return jsonb_build_object('booking_id', v_b.id, 'match_status', 'matched', 'state', v_next_state);
end $$;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261216000900_ctdms_order_sync_and_single_order_id.sql =====
-- Migration: 20261216000900_ctdms_order_sync_and_single_order_id.sql
-- Establishes Order ID (booking_number) as the single unique booking identifier per branch,
-- adds CTDMS pre-booking order staging (file_mov.ctdms_orders + webhook/staff RPCs),
-- auto-claims pre-existing Stock Blocking events when a booking draft is created,
-- and removes mandatory gating on redundant customer_code / enquiry_number fields.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. CTDMS Orders Staging Table (synced from CTDMS prior to or alongside SO file creation)
create table if not exists file_mov.ctdms_orders (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references file_mov.branches(id),
  order_id text not null check(length(btrim(order_id)) between 1 and 120),
  norm_order_id text generated always as (upper(regexp_replace(btrim(order_id), '\s+', '', 'g'))) stored,
  customer_name text,
  communication_address text,
  contact_person text,
  pin text,
  mobile text,
  email text,
  booking_date date,
  model text,
  suffix text,
  colour text,
  interior_colour text,
  gst_billing text check(gst_billing is null or gst_billing in ('', 'yes', 'no')),
  registration_type text check(registration_type is null or registration_type in ('', 'permanent', 'temporary')),
  customer_code text,
  enquiry_number text,
  tl_name text,
  so_name text,
  source text not null default 'ctdms_sync',
  raw_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(branch_id, norm_order_id)
);

create index if not exists ctdms_orders_branch_updated_idx
  on file_mov.ctdms_orders(branch_id, updated_at desc);

alter table file_mov.ctdms_orders enable row level security;
drop policy if exists ctdms_orders_read on file_mov.ctdms_orders;
create policy ctdms_orders_read on file_mov.ctdms_orders for select to authenticated using (
  exists (
    select 1 from file_mov.memberships m
    where m.branch_id = ctdms_orders.branch_id
      and m.staff_id = auth.uid()
      and m.active
  )
);

revoke all on file_mov.ctdms_orders from public, anon, authenticated, service_role;
grant select on file_mov.ctdms_orders to authenticated;
alter table file_mov.ctdms_orders owner to filesdigi_commands;

-- 2. Unique active Order ID per branch on file_mov.bookings
create unique index if not exists bookings_branch_order_unique_idx
  on file_mov.bookings(branch_id, upper(regexp_replace(btrim(data->>'booking_number'), '\s+', '', 'g')))
  where deleted_at is null and nullif(btrim(coalesce(data->>'booking_number', '')), '') is not null;

-- 3. Internal helper to claim any pre-existing Stock Blocking event matching (branch_id, Order ID)
create or replace function file_mov_private.claim_stock_block_for_booking(
  p_booking file_mov.bookings,
  p_actor uuid,
  p_actor_name text
) returns void
language plpgsql security definer set search_path='' as $$
declare
  v_norm_order text;
  v_ev file_mov.stock_block_events;
  v_sub file_mov.sales_submissions;
  v_has_released_later boolean := false;
begin
  v_norm_order := upper(regexp_replace(btrim(coalesce(p_booking.data->>'booking_number', '')), '\s+', '', 'g'));
  if v_norm_order = '' then
    return;
  end if;

  select * into v_ev
  from file_mov.stock_block_events e
  where e.branch_id = p_booking.branch_id
    and e.event_type in ('blocked', 'reallotted')
    and e.match_status in ('unmatched_order_id', 'ambiguous_order_id')
    and upper(regexp_replace(btrim(e.order_id), '\s+', '', 'g')) = v_norm_order
    and e.vin_chassis is not null
  order by e.created_at desc
  limit 1
  for update;

  if not found then
    return;
  end if;

  select exists(
    select 1 from file_mov.stock_block_events r
    where r.branch_id = p_booking.branch_id
      and r.event_type = 'released'
      and upper(regexp_replace(btrim(r.order_id), '\s+', '', 'g')) = v_norm_order
      and r.created_at > v_ev.created_at
  ) into v_has_released_later;

  if v_has_released_later then
    return;
  end if;

  select * into v_sub from file_mov.sales_submissions where booking_id = p_booking.id for update;
  if not found then
    insert into file_mov.sales_submissions(booking_id, file_revision, sent_by)
    values(p_booking.id, p_booking.revision, coalesce(p_actor, p_booking.so_id))
    on conflict (booking_id) do nothing;
  end if;

  update file_mov.sales_submissions set
    allocation_ref = coalesce(allocation_ref, v_ev.vin_chassis),
    engine_no = coalesce(engine_no, v_ev.engine_no),
    stock_block_ref = coalesce(stock_block_ref, v_ev.block_ref),
    stock_blocked_at = coalesce(stock_blocked_at, v_ev.blocked_at, now()),
    stock_block_source = coalesce(stock_block_source, 'stock_blocking_app'),
    allocated_at = coalesce(allocated_at, v_ev.blocked_at, now()),
    allocated_by = coalesce(allocated_by, p_actor),
    allocator_name = coalesce(allocator_name, nullif(btrim(coalesce(v_ev.blocked_by_external, '')), ''), 'Stock Blocking App')
  where booking_id = p_booking.id;

  update file_mov.stock_block_events set
    booking_id = p_booking.id,
    match_status = 'matched',
    resolved_by = coalesce(p_actor, p_booking.so_id),
    resolved_at = now()
  where id = v_ev.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(p_booking.branch_id, coalesce(p_actor, p_booking.so_id), 'stock_block.claimed_on_intake', p_booking.id, p_booking.revision, v_ev.order_id || ' -> ' || v_ev.vin_chassis);
end $$;

-- 4. Update save_booking_draft to reject duplicate branch Order IDs & auto-claim waiting Stock Block VINs
create or replace function file_mov.save_booking_draft(
  p_operation uuid,
  p_membership uuid,
  p_data jsonb,
  p_confirmed boolean,
  p_booking uuid default null,
  p_revision integer default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  scope file_mov.memberships;
  booking file_mov.bookings;
  saved file_mov_private.command_results;
  request jsonb;
  actor_name text;
  v_norm_order text;
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into scope from file_mov.memberships where id=p_membership and staff_id=auth.uid() and role='SO' and active for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid() and active for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_operation is null or p_confirmed is distinct from true or not file_mov_private.valid_booking_draft(p_data)
     or (p_booking is null and p_revision is not null) or (p_booking is not null and (p_revision is null or p_revision<1)) then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || p_operation::text, 0));
  request := jsonb_build_object('command','save_booking_draft','membership',p_membership,'booking',p_booking,'revision',p_revision,'data',p_data,'confirmed',p_confirmed);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input<>request then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  v_norm_order := upper(regexp_replace(btrim(coalesce(p_data->>'booking_number', '')), '\s+', '', 'g'));
  if v_norm_order <> '' then
    if exists (
      select 1 from file_mov.bookings b
      where b.branch_id = scope.branch_id
        and b.deleted_at is null
        and (p_booking is null or b.id <> p_booking)
        and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order
    ) then
      raise exception 'duplicate_order_id' using errcode='22023';
    end if;
  end if;

  if p_booking is null then
    insert into file_mov.bookings(branch_id,team_id,so_id,so_name,data,form_version)
    values(scope.branch_id,scope.team_id,auth.uid(),actor_name,p_data,2)
    returning * into booking;
  else
    select * into booking from file_mov.bookings where id=p_booking for update;
    if not found or booking.deleted_at is not null or booking.so_id<>auth.uid() or booking.branch_id<>scope.branch_id or booking.team_id<>scope.team_id then
      raise exception 'forbidden' using errcode='42501';
    end if;
    if booking.revision<>p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
    if booking.state<>'draft' then raise exception 'invalid_transition' using errcode='22023'; end if;
    update file_mov.bookings set data=p_data,form_version=2,revision=revision+1,updated_at=now() where id=booking.id returning * into booking;
  end if;

  insert into file_mov.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version)
  values(booking.id,booking.revision,booking.data,auth.uid(),actor_name,booking.form_version);

  perform file_mov_private.claim_stock_block_for_booking(booking, auth.uid(), actor_name);

  insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision)
  values(scope.branch_id,auth.uid(),case when p_booking is null then 'booking.draft_created' else 'booking.draft_updated' end,booking.id,booking.revision);

  insert into file_mov_private.command_results values(auth.uid(),p_operation,request,booking.id);
  return booking.id;
end $$;

-- 5. Update send_booking_to_tl: remove mandatory customer_code & enquiry_number gates, preserve pre-claimed Stock Block row
create or replace function file_mov.send_booking_to_tl(p_operation uuid,p_booking uuid,p_revision integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; req jsonb; saved file_mov_private.command_results; actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req:=jsonb_build_object('command','send_to_tl','booking',p_booking,'revision',p_revision);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input<>req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  b:=file_mov_private.lock_owned_draft(p_booking);
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if exists(
    select 1
    from unnest(array['booking_number','booking_date','customer_name','communication_address','contact_person','pin','model','suffix_1','colour_1']) k
    where nullif(btrim(b.data->>k),'') is null
  ) then
    raise exception 'booking_details_required' using errcode='22023';
  end if;

  if exists(
    select 1 from unnest(array['aadhaar','pan']) k
    where not exists(
      select 1 from file_mov.booking_documents d
      where d.booking_id=b.id and d.kind=k and d.status='ready'
        and d.owner_snapshot=file_mov_private.registration_subject(b.data)
        and d.version=(select max(x.version) from file_mov.booking_documents x where x.booking_id=b.id and x.kind=k and x.status='ready')
    )
  ) then
    raise exception 'owner_documents_required' using errcode='22023';
  end if;

  if exists(select 1 from file_mov.booking_payments where booking_id=b.id and status<>'verified') then
    raise exception 'pending_payment_verification' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
  if not found then raise exception 'team_leader_required' using errcode='22023'; end if;

  update file_mov.bookings set state='tl_review',revision=revision+1,updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version) values(b.id,b.revision,b.data,auth.uid(),actor_name,b.form_version);

  insert into file_mov.sales_submissions(booking_id,file_revision,sent_by,sent_at)
  values(b.id,b.revision,auth.uid(),now())
  on conflict (booking_id) do update set
    file_revision = excluded.file_revision,
    sent_by = auth.uid(),
    sent_at = now();

  insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'booking.sent_to_tl',b.id,b.revision);
  insert into file_mov_private.command_results values(auth.uid(),p_operation,req,b.id);
  return b.id;
end $$;

-- 6. Preserve Stock Block allotment when TL returns a file to SO draft
create or replace function file_mov.return_booking_tl(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  v_reason text;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) < 3 or length(v_reason) > 500 then
    raise exception 'reason_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','return_tl','booking',p_booking,'revision',p_revision,'reason',v_reason);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  update file_mov.bookings set
    state = 'draft',
    revision = revision + 1,
    updated_at = now()
  where id = b.id returning * into b;

  update file_mov.sales_submissions set
    received_at = null,
    received_by = null,
    tl_approved_at = null,
    tl_approved_by = null,
    tl_approver_name = null,
    tl_address_status = null,
    tl_address_notes = null,
    tl_aadhaar_status = null,
    tl_pan_status = null,
    tl_correction_summary = v_reason,
    tl_checked_at = null,
    tl_checked_by = null,
    sm_approved_at = null,
    sm_approved_by = null,
    sm_approver_name = null,
    discount_verified_at = null,
    discount_verified_by = null,
    discount_verifier_name = null
  where booking_id = b.id;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.returned_by_tl', b.id, b.revision, v_reason);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 7. CTDMS Order Sync RPCs (authenticated branch staff + service_role webhook)
create or replace function file_mov_private.upsert_ctdms_order_internal(
  p_branch uuid,
  p_order_id text,
  p_customer_name text default null,
  p_communication_address text default null,
  p_contact_person text default null,
  p_pin text default null,
  p_mobile text default null,
  p_email text default null,
  p_booking_date date default null,
  p_model text default null,
  p_suffix text default null,
  p_colour text default null,
  p_interior_colour text default null,
  p_gst_billing text default null,
  p_registration_type text default null,
  p_customer_code text default null,
  p_enquiry_number text default null,
  p_tl_name text default null,
  p_so_name text default null,
  p_source text default 'ctdms_sync',
  p_raw_payload jsonb default '{}'::jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  v_order text;
  v_id uuid;
begin
  v_order := nullif(btrim(coalesce(p_order_id, '')), '');
  if v_order is null then
    raise exception 'order_id_required' using errcode='22023';
  end if;

  insert into file_mov.ctdms_orders(
    branch_id, order_id, customer_name, communication_address, contact_person, pin,
    mobile, email, booking_date, model, suffix, colour, interior_colour,
    gst_billing, registration_type, customer_code, enquiry_number, tl_name, so_name,
    source, raw_payload, updated_at
  ) values (
    p_branch,
    v_order,
    nullif(btrim(coalesce(p_customer_name, '')), ''),
    nullif(btrim(coalesce(p_communication_address, '')), ''),
    nullif(btrim(coalesce(p_contact_person, '')), ''),
    nullif(btrim(coalesce(p_pin, '')), ''),
    nullif(btrim(coalesce(p_mobile, '')), ''),
    nullif(btrim(coalesce(p_email, '')), ''),
    p_booking_date,
    nullif(btrim(coalesce(p_model, '')), ''),
    nullif(btrim(coalesce(p_suffix, '')), ''),
    nullif(btrim(coalesce(p_colour, '')), ''),
    nullif(btrim(coalesce(p_interior_colour, '')), ''),
    case when lower(btrim(coalesce(p_gst_billing, ''))) in ('yes','no') then lower(btrim(p_gst_billing)) else null end,
    case when lower(btrim(coalesce(p_registration_type, ''))) in ('permanent','temporary') then lower(btrim(p_registration_type)) else null end,
    nullif(btrim(coalesce(p_customer_code, '')), ''),
    nullif(btrim(coalesce(p_enquiry_number, '')), ''),
    nullif(btrim(coalesce(p_tl_name, '')), ''),
    nullif(btrim(coalesce(p_so_name, '')), ''),
    coalesce(nullif(btrim(coalesce(p_source, '')), ''), 'ctdms_sync'),
    coalesce(p_raw_payload, '{}'::jsonb),
    now()
  )
  on conflict (branch_id, norm_order_id) do update set
    order_id = excluded.order_id,
    customer_name = coalesce(excluded.customer_name, file_mov.ctdms_orders.customer_name),
    communication_address = coalesce(excluded.communication_address, file_mov.ctdms_orders.communication_address),
    contact_person = coalesce(excluded.contact_person, file_mov.ctdms_orders.contact_person),
    pin = coalesce(excluded.pin, file_mov.ctdms_orders.pin),
    mobile = coalesce(excluded.mobile, file_mov.ctdms_orders.mobile),
    email = coalesce(excluded.email, file_mov.ctdms_orders.email),
    booking_date = coalesce(excluded.booking_date, file_mov.ctdms_orders.booking_date),
    model = coalesce(excluded.model, file_mov.ctdms_orders.model),
    suffix = coalesce(excluded.suffix, file_mov.ctdms_orders.suffix),
    colour = coalesce(excluded.colour, file_mov.ctdms_orders.colour),
    interior_colour = coalesce(excluded.interior_colour, file_mov.ctdms_orders.interior_colour),
    gst_billing = coalesce(excluded.gst_billing, file_mov.ctdms_orders.gst_billing),
    registration_type = coalesce(excluded.registration_type, file_mov.ctdms_orders.registration_type),
    customer_code = coalesce(excluded.customer_code, file_mov.ctdms_orders.customer_code),
    enquiry_number = coalesce(excluded.enquiry_number, file_mov.ctdms_orders.enquiry_number),
    tl_name = coalesce(excluded.tl_name, file_mov.ctdms_orders.tl_name),
    so_name = coalesce(excluded.so_name, file_mov.ctdms_orders.so_name),
    source = excluded.source,
    raw_payload = excluded.raw_payload,
    updated_at = now()
  returning id into v_id;

  return v_id;
end $$;

create or replace function file_mov.upsert_ctdms_order(
  p_branch uuid,
  p_order_id text,
  p_customer_name text default null,
  p_communication_address text default null,
  p_contact_person text default null,
  p_pin text default null,
  p_mobile text default null,
  p_email text default null,
  p_booking_date date default null,
  p_model text default null,
  p_suffix text default null,
  p_colour text default null,
  p_interior_colour text default null,
  p_gst_billing text default null,
  p_registration_type text default null,
  p_customer_code text default null,
  p_enquiry_number text default null,
  p_tl_name text default null,
  p_so_name text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch
      and m.role in ('SO', 'TL', 'SM', 'BO', 'Admin') and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  return file_mov_private.upsert_ctdms_order_internal(
    p_branch, p_order_id, p_customer_name, p_communication_address, p_contact_person, p_pin,
    p_mobile, p_email, p_booking_date, p_model, p_suffix, p_colour, p_interior_colour,
    p_gst_billing, p_registration_type, p_customer_code, p_enquiry_number, p_tl_name, p_so_name,
    'ctdms_portal_import', jsonb_build_object('imported_by', auth.uid())
  );
end $$;

create or replace function file_mov.ingest_ctdms_order_webhook(
  p_branch uuid,
  p_order_id text,
  p_customer_name text default null,
  p_communication_address text default null,
  p_contact_person text default null,
  p_pin text default null,
  p_mobile text default null,
  p_email text default null,
  p_booking_date date default null,
  p_model text default null,
  p_suffix text default null,
  p_colour text default null,
  p_interior_colour text default null,
  p_gst_billing text default null,
  p_registration_type text default null,
  p_customer_code text default null,
  p_enquiry_number text default null,
  p_tl_name text default null,
  p_so_name text default null,
  p_raw_payload jsonb default '{}'::jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
begin
  return file_mov_private.upsert_ctdms_order_internal(
    p_branch, p_order_id, p_customer_name, p_communication_address, p_contact_person, p_pin,
    p_mobile, p_email, p_booking_date, p_model, p_suffix, p_colour, p_interior_colour,
    p_gst_billing, p_registration_type, p_customer_code, p_enquiry_number, p_tl_name, p_so_name,
    'ctdms_webhook', coalesce(p_raw_payload, '{}'::jsonb)
  );
end $$;

-- 8. Privileges
alter function file_mov_private.claim_stock_block_for_booking(file_mov.bookings, uuid, text) owner to filesdigi_commands;
alter function file_mov_private.upsert_ctdms_order_internal(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text, text, jsonb) owner to filesdigi_commands;
alter function file_mov.upsert_ctdms_order(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text) owner to filesdigi_commands;
alter function file_mov.ingest_ctdms_order_webhook(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text, jsonb) owner to filesdigi_commands;

revoke all on function file_mov_private.claim_stock_block_for_booking(file_mov.bookings, uuid, text) from public, anon, authenticated, service_role;
revoke all on function file_mov_private.upsert_ctdms_order_internal(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function file_mov.upsert_ctdms_order(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function file_mov.ingest_ctdms_order_webhook(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text, jsonb) from public, anon, authenticated, service_role;

grant execute on function file_mov.upsert_ctdms_order(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text) to authenticated;
grant execute on function file_mov.ingest_ctdms_order_webhook(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text, jsonb) to service_role;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261217000100_fix_draft_rls_scope.sql =====
-- Migration: 20261217000100_fix_draft_rls_scope.sql
-- Restores strict least-privilege RLS on bookings before BO handover:
-- Technical Admin and Back Office must not read Sales drafts, TL/SM review files,
-- or download private KYC storage objects prior to SM approval & BO handover.
-- Cashier (payment verification) and Finance (branch pipeline) retain branch visibility.

create or replace function file_mov_private.can_read_booking_id(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from file_mov.bookings b
    where b.id = p_booking and (
      file_mov_private.can_read_booking(b.branch_id, b.team_id, b.so_id)
      or exists(
        select 1 from file_mov.memberships m
        where m.staff_id = auth.uid()
          and m.active
          and m.branch_id = b.branch_id
          and m.role in ('Cashier', 'Finance')
      )
      or (
        b.state not in ('draft', 'tl_review', 'sm_review') and exists(
          select 1 from file_mov.memberships m
          where m.staff_id = auth.uid()
            and m.active
            and m.branch_id = b.branch_id
            and (
              m.role in ('Admin', 'BO', 'Finance')
              or (
                m.role = 'Insurance'
                and exists(select 1 from file_mov.bo_preparations p where p.booking_id = b.id and p.insurance_dispatched_at is not null)
              )
              or (
                m.role in ('Accounts', 'Cashier')
                and exists(select 1 from file_mov.bo_preparations p where p.booking_id = b.id and p.accounts_dispatched_at is not null)
              )
              or (
                m.role = 'Accessories'
                and exists(select 1 from file_mov.bo_preparations p where p.booking_id = b.id and p.accessories_dispatched_at is not null)
              )
              or (
                m.role = 'Security'
                and (
                  exists(select 1 from file_mov.delivery_records d where d.booking_id = b.id and d.financial_closure_at is not null)
                  or b.state in ('bo_review', 'archived')
                )
              )
            )
        )
      )
    )
  )
$$;

alter function file_mov_private.can_read_booking_id(uuid) owner to filesdigi_commands;
revoke all on function file_mov_private.can_read_booking_id(uuid) from public, anon, authenticated, service_role;
grant execute on function file_mov_private.can_read_booking_id(uuid) to authenticated;


-- ===== Migration: supabase/migrations/20261221000100_clean_staff_display_names.sql =====
-- Remove the "Demo " prefix from seeded role staff display names and recorded workflow actor labels.

update file_mov.staff
set display_name = regexp_replace(display_name, '^Demo\s+', '')
where display_name ~ '^Demo\s+(Sales Officer|Team Leader|Sales Manager|Back Office|Insurance|Accounts|Finance Officer|Cashier|Accessories|Security|Administrator)$';

update file_mov.bookings
set so_name = regexp_replace(so_name, '^Demo\s+', '')
where so_name ~ '^Demo\s+(Sales Officer|Team Leader|Sales Manager|Back Office|Insurance|Accounts|Finance Officer|Cashier|Accessories|Security|Administrator)$';

update file_mov.sales_submissions
set
  sender_name = case when sender_name like 'Demo %' then regexp_replace(sender_name, '^Demo\s+', '') else sender_name end,
  receiver_name = case when receiver_name like 'Demo %' then regexp_replace(receiver_name, '^Demo\s+', '') else receiver_name end,
  tl_approver_name = case when tl_approver_name like 'Demo %' then regexp_replace(tl_approver_name, '^Demo\s+', '') else tl_approver_name end,
  sm_approver_name = case when sm_approver_name like 'Demo %' then regexp_replace(sm_approver_name, '^Demo\s+', '') else sm_approver_name end,
  allocator_name = case when allocator_name like 'Demo %' then regexp_replace(allocator_name, '^Demo\s+', '') else allocator_name end,
  discount_verifier_name = case when discount_verifier_name like 'Demo %' then regexp_replace(discount_verifier_name, '^Demo\s+', '') else discount_verifier_name end
where sender_name like 'Demo %'
   or receiver_name like 'Demo %'
   or tl_approver_name like 'Demo %'
   or sm_approver_name like 'Demo %'
   or allocator_name like 'Demo %'
   or discount_verifier_name like 'Demo %';

update file_mov.booking_versions
set actor_name = regexp_replace(actor_name, '^Demo\s+', '')
where actor_name ~ '^Demo\s+(Sales Officer|Team Leader|Sales Manager|Back Office|Insurance|Accounts|Finance Officer|Cashier|Accessories|Security|Administrator)$';

update file_mov.booking_payments
set forwarded_by_name = regexp_replace(forwarded_by_name, '^Demo\s+', '')
where forwarded_by_name like 'Demo %';

update file_mov.finance_ledger_entries
set
  updated_by_name = case when updated_by_name like 'Demo %' then regexp_replace(updated_by_name, '^Demo\s+', '') else updated_by_name end,
  month_closed_by_name = case when month_closed_by_name like 'Demo %' then regexp_replace(month_closed_by_name, '^Demo\s+', '') else month_closed_by_name end
where updated_by_name like 'Demo %'
   or month_closed_by_name like 'Demo %';

update file_mov.month_end_closings
set
  closed_by_name = case when closed_by_name like 'Demo %' then regexp_replace(closed_by_name, '^Demo\s+', '') else closed_by_name end,
  reopened_by_name = case when reopened_by_name like 'Demo %' then regexp_replace(reopened_by_name, '^Demo\s+', '') else reopened_by_name end
where closed_by_name like 'Demo %'
   or reopened_by_name like 'Demo %';

update file_mov.delivery_records
set security_officer_name = regexp_replace(security_officer_name, '^Demo\s+', '')
where security_officer_name like 'Demo %';


-- ===== Migration: supabase/migrations/20261221000200_extend_obf_intake_fields.sql =====
-- Extend file_mov_private.valid_booking_draft to allow real-world OBF booking intake fields:
-- mobile, email, purchase_mode, financier_name, nominee_name, nominee_relation.

create or replace function file_mov_private.valid_booking_draft(p_data jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  item record;
  value text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 16000 then
    return false;
  end if;

  for item in select * from jsonb_each(p_data) loop
    if item.key <> all(array[
      'customer_code','booking_number','enquiry_number','booking_date','tl_name',
      'gst_billing','registration_type','customer_name','communication_address',
      'contact_person','mobile','email','pin','model','suffix_1','suffix_2','colour_1','colour_2',
      'interior_colour','special_request','registration_same','registration_name',
      'registration_address','registration_pin','registration_model','registration_suffix',
      'registration_colour','requested_discount','existing_customer','discount_notes',
      'purchase_mode','financier_name','nominee_name','nominee_relation'
    ]) or jsonb_typeof(item.value) <> 'string' then
      return false;
    end if;

    value := item.value #>> '{}';
    if length(value) > (
      case
        when item.key in ('communication_address','special_request','registration_address','discount_notes') then 2000
        else 200
      end
    ) then
      return false;
    end if;
  end loop;

  if coalesce(p_data->>'gst_billing','') not in ('','yes','no')
     or coalesce(p_data->>'registration_type','') not in ('','permanent','temporary')
     or coalesce(p_data->>'existing_customer','') not in ('','yes','no')
     or coalesce(p_data->>'purchase_mode','') not in ('','cash','in_house_finance','own_finance') then
    return false;
  end if;

  if coalesce(p_data->>'booking_date','') <> '' then
    if p_data->>'booking_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    perform (p_data->>'booking_date')::date;
  end if;

  if coalesce(p_data->>'registration_same','no') not in ('yes','no') then
    return false;
  end if;

  if p_data->>'registration_same' = 'yes' and (
    coalesce(p_data->>'registration_name','') <> coalesce(p_data->>'customer_name','') or
    coalesce(p_data->>'registration_address','') <> coalesce(p_data->>'communication_address','') or
    coalesce(p_data->>'registration_pin','') <> coalesce(p_data->>'pin','') or
    coalesce(p_data->>'registration_model','') <> coalesce(p_data->>'model','') or
    coalesce(p_data->>'registration_suffix','') <> coalesce(p_data->>'suffix_1','') or
    coalesce(p_data->>'registration_colour','') <> coalesce(p_data->>'colour_1','')
  ) then
    return false;
  end if;

  return true;
exception when datetime_field_overflow or invalid_datetime_format then
  return false;
end $$;


-- ===== Migration: supabase/migrations/20261221000300_optional_payment_reference.sql =====
-- Make customer payment reference_no optional on booking_payments & record_booking_payment

grant create on schema file_mov, file_mov_private to filesdigi_commands;

alter table file_mov.booking_payments
  drop constraint if exists booking_payments_reference_no_check;

alter table file_mov.booking_payments
  add constraint booking_payments_reference_no_check
  check(length(reference_no) between 0 and 100);

create or replace function file_mov.record_booking_payment(
  p_operation uuid,
  p_booking uuid,
  p_amount numeric,
  p_method text,
  p_reference text default '',
  p_proof_document uuid default null,
  p_payment_type text default 'booking_advance'
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_method text;
  v_ref text;
  v_type text;
  v_id uuid;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount' using errcode='22023'; end if;

  v_method := lower(btrim(coalesce(p_method, '')));
  if v_method not in ('card', 'upi', 'cheque', 'cash') then raise exception 'invalid_payment_method' using errcode='22023'; end if;

  v_ref := coalesce(btrim(p_reference), '');
  if length(v_ref) > 100 then raise exception 'invalid_reference' using errcode='22023'; end if;

  v_type := lower(btrim(coalesce(p_payment_type, 'booking_advance')));
  if v_type not in ('booking_advance', 'balance_payment', 'margin_money', 'accessories') then
    raise exception 'invalid_payment_type' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_booking_payment',
    'booking', p_booking,
    'amount', p_amount,
    'method', v_method,
    'reference', v_ref,
    'proof_document', p_proof_document,
    'payment_type', v_type
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
      (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id and (
        (v_type = 'booking_advance' and b.state = 'draft') or
        (v_type = 'balance_payment' and b.state in ('allocated', 'sm_review'))
      ))
      or m.role='Cashier'
    ) for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_proof_document is not null then
    perform 1 from file_mov.booking_documents
      where id=p_proof_document and booking_id=b.id and status='ready' and kind='payment_receipt';
    if not found then raise exception 'invalid_proof_document' using errcode='22023'; end if;
  end if;

  insert into file_mov.booking_payments(
    booking_id,
    branch_id,
    payment_type,
    amount,
    payment_method,
    reference_no,
    proof_document_id,
    created_by
  ) values (
    b.id,
    b.branch_id,
    v_type,
    p_amount,
    v_method,
    v_ref,
    p_proof_document,
    auth.uid()
  ) returning id into v_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(b.branch_id, auth.uid(), 'cashier.payment_recorded', v_id, v_method || ':' || p_amount::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

alter function file_mov.record_booking_payment(uuid, uuid, numeric, text, text, uuid, text) owner to filesdigi_commands;
revoke all on function file_mov.record_booking_payment(uuid, uuid, numeric, text, text, uuid, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_booking_payment(uuid, uuid, numeric, text, text, uuid, text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261221000400_sm_return_reset_tl_checks.sql =====
-- Ensure SM return for discount revision resets TL checks and records summary for SO visibility

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.return_booking_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_reason text;
  v_actor text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'reason_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'return_sm', 'booking', p_booking, 'revision', p_revision, 'reason', v_reason);
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  if b.state <> 'sm_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('SM', 'Admin') and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select display_name into v_actor from file_mov.staff where id=auth.uid();

  update file_mov.bookings set
    state = 'draft',
    revision = revision + 1,
    updated_at = now()
  where id = b.id returning * into b;

  update file_mov.sales_submissions set
    received_at = null,
    received_by = null,
    tl_approved_at = null,
    tl_approved_by = null,
    tl_approver_name = null,
    tl_address_status = null,
    tl_address_notes = null,
    tl_aadhaar_status = null,
    tl_pan_status = null,
    tl_checked_at = null,
    tl_checked_by = null,
    tl_correction_summary = left('SM Discount Revision: ' || v_reason, 500),
    sm_approved_at = null,
    sm_approved_by = null,
    sm_approver_name = null,
    discount_verified_at = null,
    discount_verified_by = null,
    discount_verifier_name = null,
    discount_remarks = v_reason
  where booking_id = b.id;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), v_actor, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.returned_by_sm', b.id, b.revision, v_reason);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, b.id);
  return b.id;
end $$;

alter function file_mov.return_booking_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
revoke all on function file_mov.return_booking_sm(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.return_booking_sm(uuid, uuid, integer, text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261222000100_mandatory_cashier_receipt_flow.sql =====
-- Mandatory Cashier Receipt Flow:
-- 1. Separate official Cashier Receipt document ('cashier_receipt' in booking_documents, linked via receipt_document_id)
--    from optional SO customer payment screenshot ('payment_receipt', linked via proof_document_id).
-- 2. Every payment verification (Card, UPI, Cheque, AND Cash) strictly requires non-blank Receipt No. + Cashier receipt document.
-- 3. Cashier can also directly issue & upload an official Receipt against any active branch Order ID (Advance or Balance).
-- 4. send_booking_to_tl requires a Cashier-verified booking_advance with receipt_document_id; handover_to_bo_sm requires verified balance receipt.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

alter table file_mov.booking_payments
  add column if not exists receipt_document_id uuid references file_mov.booking_documents(id);

-- Backfill historical verified payments that already have a ready proof_document_id
update file_mov.booking_payments
set receipt_document_id = proof_document_id
where status = 'verified'
  and receipt_document_id is null
  and proof_document_id is not null;

-- Add 'cashier_receipt' to allowed document kinds
alter table file_mov.booking_documents
  drop constraint if exists booking_documents_kind_check;

alter table file_mov.booking_documents
  add constraint booking_documents_kind_check check (
    kind = any (array[
      'aadhaar'::text, 'pan'::text, 'form20'::text, 'form21'::text, 'form22'::text, 'form34'::text,
      'disclaimer'::text, 'vahan_ack'::text, 'payment_receipt'::text, 'cashier_receipt'::text,
      'insurance_policy'::text, 'vehicle_invoice'::text, 'road_tax_receipt'::text,
      'fastag_document'::text, 'accessories_bill'::text, 'rto_rc_copy'::text,
      'gate_pass'::text, 'delivery_acknowledgment'::text
    ])
  );

create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if b.state = 'draft' then
      if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
      perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
        where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
      if not found then raise exception 'forbidden' using errcode='42501'; end if;
      select * into b from file_mov.bookings where id=p_booking for update;
    elsif b.state = 'tl_review' then
      perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
        where m.staff_id=auth.uid() and m.branch_id=b.branch_id
          and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id)
          and m.active and s.active for share of m,s;
      if not found then raise exception 'forbidden' using errcode='42501'; end if;
      select * into b from file_mov.bookings where id=p_booking for update;
    else
      raise exception 'forbidden' using errcode='42501';
    end if;

  elsif p_kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan'))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'cashier_receipt' and b.deleted_at is null and b.state <> 'archived' and m.role in ('Cashier', 'Admin'))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

-- Mandatory Receipt Scan + Receipt No. from Cashier for ALL modes (including Cash), separate from SO's customer slip
create or replace function file_mov.verify_booking_payment(
  p_operation uuid,
  p_payment_id uuid,
  p_receipt_no text,
  p_proof_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  pay file_mov.booking_payments;
  req jsonb;
  saved file_mov_private.command_results;
  v_receipt text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_receipt := nullif(btrim(coalesce(p_receipt_no, '')), '');
  if v_receipt is null or length(v_receipt) > 50 then raise exception 'receipt_no_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'verify_booking_payment',
    'payment_id', p_payment_id,
    'receipt_no', v_receipt,
    'proof_document', p_proof_document
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into pay from file_mov.booking_payments where id=p_payment_id for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=pay.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if pay.status = 'verified' then return pay.id; end if;

  -- Every mode (Card, UPI, Cheque, Cash) strictly requires a Cashier-uploaded official receipt document
  if p_proof_document is null then
    raise exception 'proof_document_required' using errcode='22023';
  end if;

  if not exists (
    select 1 from file_mov.booking_documents d
    where d.id = p_proof_document
      and d.booking_id = pay.booking_id
      and d.status = 'ready'
      and d.kind = 'cashier_receipt'
  ) then
    raise exception 'invalid_proof_document' using errcode='22023';
  end if;

  update file_mov.booking_payments set
    status = 'verified',
    receipt_no = v_receipt,
    receipt_document_id = p_proof_document,
    verified_by = auth.uid(),
    verified_at = now(),
    updated_at = now()
  where id = pay.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(pay.branch_id, auth.uid(), 'cashier.payment_verified', pay.id, v_receipt);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, pay.id);
  return pay.id;
end $$;

-- Direct Cashier-initiated Official Receipt against an Order ID / Booking
create or replace function file_mov.issue_cashier_receipt(
  p_operation uuid,
  p_booking uuid,
  p_payment_type text,
  p_amount numeric,
  p_method text,
  p_reference text default '',
  p_receipt_no text default '',
  p_receipt_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_type text;
  v_method text;
  v_ref text;
  v_receipt text;
  v_id uuid;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount' using errcode='22023'; end if;

  v_method := lower(btrim(coalesce(p_method, '')));
  if v_method not in ('card', 'upi', 'cheque', 'cash') then raise exception 'invalid_payment_method' using errcode='22023'; end if;

  v_type := lower(btrim(coalesce(p_payment_type, 'booking_advance')));
  if v_type not in ('booking_advance', 'balance_payment') then raise exception 'invalid_payment_type' using errcode='22023'; end if;

  v_ref := coalesce(btrim(p_reference), '');
  if length(v_ref) > 100 then raise exception 'invalid_reference' using errcode='22023'; end if;

  v_receipt := nullif(btrim(coalesce(p_receipt_no, '')), '');
  if v_receipt is null or length(v_receipt) > 50 then raise exception 'receipt_no_required' using errcode='22023'; end if;

  if p_receipt_document is null then
    raise exception 'proof_document_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'issue_cashier_receipt',
    'booking', p_booking,
    'payment_type', v_type,
    'amount', p_amount,
    'method', v_method,
    'reference', v_ref,
    'receipt_no', v_receipt,
    'receipt_document', p_receipt_document
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if not exists (
    select 1 from file_mov.booking_documents d
    where d.id = p_receipt_document
      and d.booking_id = b.id
      and d.status = 'ready'
      and d.kind = 'cashier_receipt'
  ) then
    raise exception 'invalid_proof_document' using errcode='22023';
  end if;

  insert into file_mov.booking_payments(
    booking_id,
    branch_id,
    payment_type,
    amount,
    payment_method,
    reference_no,
    receipt_no,
    receipt_document_id,
    status,
    verified_by,
    verified_at,
    created_by
  ) values (
    b.id,
    b.branch_id,
    v_type,
    p_amount,
    v_method,
    v_ref,
    v_receipt,
    p_receipt_document,
    'verified',
    auth.uid(),
    now(),
    auth.uid()
  ) returning id into v_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(b.branch_id, auth.uid(), 'cashier.receipt_issued', v_id, v_receipt || ':' || p_amount::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

-- Enforce verified Advance Receipt (from Cashier) in send_booking_to_tl
create or replace function file_mov.send_booking_to_tl(p_operation uuid,p_booking uuid,p_revision integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; req jsonb; saved file_mov_private.command_results; actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req:=jsonb_build_object('command','send_to_tl','booking',p_booking,'revision',p_revision);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input<>req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  b:=file_mov_private.lock_owned_draft(p_booking);
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if exists(
    select 1
    from unnest(array['booking_number','booking_date','customer_name','communication_address','contact_person','pin','model','suffix_1','colour_1']) k
    where nullif(btrim(b.data->>k),'') is null
  ) then
    raise exception 'booking_details_required' using errcode='22023';
  end if;

  if exists(
    select 1 from unnest(array['aadhaar','pan']) k
    where not exists(
      select 1 from file_mov.booking_documents d
      where d.booking_id=b.id and d.kind=k and d.status='ready'
        and d.owner_snapshot=file_mov_private.registration_subject(b.data)
        and d.version=(select max(x.version) from file_mov.booking_documents x where x.booking_id=b.id and x.kind=k and x.status='ready')
    )
  ) then
    raise exception 'owner_documents_required' using errcode='22023';
  end if;

  if exists(select 1 from file_mov.booking_payments where booking_id=b.id and status<>'verified') then
    raise exception 'pending_payment_verification' using errcode='22023';
  end if;

  if not exists(
    select 1 from file_mov.booking_payments
    where booking_id=b.id
      and payment_type='booking_advance'
      and status='verified'
      and receipt_no is not null
      and receipt_document_id is not null
  ) then
    raise exception 'advance_receipt_required' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
  if not found then raise exception 'team_leader_required' using errcode='22023'; end if;

  update file_mov.bookings set state='tl_review',revision=revision+1,updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version) values(b.id,b.revision,b.data,auth.uid(),actor_name,b.form_version);

  insert into file_mov.sales_submissions(booking_id,file_revision,sent_by,sent_at)
  values(b.id,b.revision,auth.uid(),now())
  on conflict (booking_id) do update set
    file_revision = excluded.file_revision,
    sent_by = auth.uid(),
    sent_at = now();

  insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'booking.sent_to_tl',b.id,b.revision);
  insert into file_mov_private.command_results values(auth.uid(),p_operation,req,b.id);
  return b.id;
end $$;

-- Enforce verified Balance Receipt (from Cashier) in handover_to_bo_sm
create or replace function file_mov.handover_to_bo_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','handover_to_bo_sm','booking',p_booking,'revision',p_revision);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state not in ('allocated', 'sm_review') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;
  if handoff.discount_verified_at is null then raise exception 'discount_verification_required' using errcode='22023'; end if;
  if handoff.allocation_ref is null then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  perform 1 from file_mov.booking_payments
    where booking_id = b.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_no is not null
      and receipt_document_id is not null;
  if not found then
    raise exception 'balance_payment_required' using errcode='22023';
  end if;

  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    sm_approved_by=coalesce(sm_approved_by, auth.uid()),
    sm_approved_at=coalesce(sm_approved_at, now()),
    sm_approver_name=coalesce(sm_approver_name, actor_name)
  where booking_id=b.id;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
    on conflict(booking_id) do nothing;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.approved_by_sm', b.id, b.revision, handoff.allocation_ref);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov_private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov.verify_booking_payment(uuid, uuid, text, uuid) owner to filesdigi_commands;
alter function file_mov.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid) owner to filesdigi_commands;
alter function file_mov.send_booking_to_tl(uuid, uuid, integer) owner to filesdigi_commands;
alter function file_mov.handover_to_bo_sm(uuid, uuid, integer) owner to filesdigi_commands;

revoke all on function file_mov_private.lock_booking_for_document(uuid, text), file_mov_private.document_object_insert(text),
  file_mov.verify_booking_payment(uuid, uuid, text, uuid),
  file_mov.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid),
  file_mov.send_booking_to_tl(uuid, uuid, integer),
  file_mov.handover_to_bo_sm(uuid, uuid, integer)
  from public, anon, authenticated, service_role;

grant execute on function file_mov_private.document_object_insert(text),
  file_mov.verify_booking_payment(uuid, uuid, text, uuid),
  file_mov.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid),
  file_mov.send_booking_to_tl(uuid, uuid, integer),
  file_mov.handover_to_bo_sm(uuid, uuid, integer)
  to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;
notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261222000200_so_cashier_so_tl_pipeline.sql =====
-- Migration: 20261222000200_so_cashier_so_tl_pipeline.sql
-- Adds explicit 'cashier_review' booking state so the pre-TL flow strictly follows:
--   SO (Order ID intake + fill missed fields -> Send to Cashier)
--   -> Cashier (Verify Advance Payment + Mandatory Official Receipt -> Send back to SO)
--   -> SO (Review Verified Receipt + KYC -> Confirm & Send to TL)

grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. Expand bookings.state check to include 'cashier_review' and add tracking columns
alter table file_mov.bookings drop constraint if exists bookings_state_check;
alter table file_mov.bookings add constraint bookings_state_check
  check(state in ('draft', 'cashier_review', 'tl_review', 'sm_review', 'allocated', 'bo_review', 'archived'));

alter table file_mov.bookings
  add column if not exists cashier_sent_at timestamptz,
  add column if not exists cashier_returned_at timestamptz,
  add column if not exists cashier_return_reason text;

-- 2. Least-privilege RLS: keep BO/Admin/downstream desks excluded while in 'cashier_review'
create or replace function file_mov_private.can_read_booking_id(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from file_mov.bookings b
    where b.id = p_booking and (
      file_mov_private.can_read_booking(b.branch_id, b.team_id, b.so_id)
      or exists(
        select 1 from file_mov.memberships m
        where m.staff_id = auth.uid()
          and m.active
          and m.branch_id = b.branch_id
          and m.role in ('Cashier', 'Finance')
      )
      or (
        b.state not in ('draft', 'cashier_review', 'tl_review', 'sm_review') and exists(
          select 1 from file_mov.memberships m
          where m.staff_id = auth.uid()
            and m.active
            and m.branch_id = b.branch_id
            and (
              m.role in ('Admin', 'BO', 'Finance')
              or (
                m.role = 'Insurance'
                and exists(select 1 from file_mov.bo_preparations p where p.booking_id = b.id and p.insurance_dispatched_at is not null)
              )
              or (
                m.role in ('Accounts', 'Cashier')
                and exists(select 1 from file_mov.bo_preparations p where p.booking_id = b.id and p.accounts_dispatched_at is not null)
              )
              or (
                m.role = 'Accessories'
                and exists(select 1 from file_mov.bo_preparations p where p.booking_id = b.id and p.accessories_dispatched_at is not null)
              )
              or (
                m.role = 'Security'
                and (
                  exists(select 1 from file_mov.delivery_records d where d.booking_id = b.id and d.financial_closure_at is not null)
                  or b.state in ('bo_review', 'archived')
                )
              )
            )
        )
      )
    )
  )
$$;

-- 3. Update record_booking_payment so Cashier/SO remain explicitly scoped (Cashier can record in draft/cashier_review, SO in draft)
create or replace function file_mov.record_booking_payment(
  p_operation uuid,
  p_booking uuid,
  p_amount numeric,
  p_method text,
  p_reference text default '',
  p_proof_document uuid default null,
  p_payment_type text default 'booking_advance'
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_method text;
  v_ref text;
  v_type text;
  v_id uuid;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount' using errcode='22023'; end if;

  v_method := lower(btrim(coalesce(p_method, '')));
  if v_method not in ('card', 'upi', 'cheque', 'cash') then raise exception 'invalid_payment_method' using errcode='22023'; end if;

  v_ref := coalesce(btrim(p_reference), '');
  if length(v_ref) > 100 then raise exception 'invalid_reference' using errcode='22023'; end if;

  v_type := lower(btrim(coalesce(p_payment_type, 'booking_advance')));
  if v_type not in ('booking_advance', 'balance_payment', 'margin_money', 'accessories') then
    raise exception 'invalid_payment_type' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_booking_payment',
    'booking', p_booking,
    'amount', p_amount,
    'method', v_method,
    'reference', v_ref,
    'proof_document', p_proof_document,
    'payment_type', v_type
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null or b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
      (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id and (
        (v_type = 'booking_advance' and b.state = 'draft') or
        (v_type = 'balance_payment' and b.state in ('allocated', 'sm_review'))
      ))
      or m.role='Cashier'
    ) for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_proof_document is not null then
    perform 1 from file_mov.booking_documents
      where id=p_proof_document and booking_id=b.id and status='ready' and kind='payment_receipt';
    if not found then raise exception 'invalid_proof_document' using errcode='22023'; end if;
  end if;

  insert into file_mov.booking_payments(
    booking_id,
    branch_id,
    payment_type,
    amount,
    payment_method,
    reference_no,
    proof_document_id,
    created_by
  ) values (
    b.id,
    b.branch_id,
    v_type,
    p_amount,
    v_method,
    v_ref,
    p_proof_document,
    auth.uid()
  ) returning id into v_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(b.branch_id, auth.uid(), 'cashier.payment_recorded', v_id, v_method || ':' || p_amount::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

-- 4. SO sends completed draft booking to Cashier for Advance Verification & Official Receipt
create or replace function file_mov.send_booking_to_cashier(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command', 'send_to_cashier', 'booking', p_booking, 'revision', p_revision);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  b := file_mov_private.lock_owned_draft(p_booking);
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if exists(
    select 1
    from unnest(array['booking_number','booking_date','customer_name','communication_address','contact_person','pin','model','suffix_1','colour_1']) k
    where nullif(btrim(b.data->>k),'') is null
  ) then
    raise exception 'booking_details_required' using errcode='22023';
  end if;

  update file_mov.bookings set
    state = 'cashier_review',
    revision = revision + 1,
    cashier_sent_at = now(),
    cashier_return_reason = null,
    updated_at = now()
  where id = b.id
  returning * into b;

  select display_name into actor_name from file_mov.staff where id = auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision)
    values(b.branch_id, auth.uid(), 'booking.sent_to_cashier', b.id, b.revision);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 5. Cashier returns a booking back to SO for correction (without verifying payment)
create or replace function file_mov.return_booking_cashier(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_reason text;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) > 500 then raise exception 'reason_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command', 'return_booking_cashier', 'booking', p_booking, 'revision', p_revision, 'reason', v_reason);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking and deleted_at is null for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'cashier_review' then raise exception 'invalid_state' using errcode='22023'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update file_mov.bookings set
    state = 'draft',
    revision = revision + 1,
    cashier_returned_at = now(),
    cashier_return_reason = v_reason,
    updated_at = now()
  where id = b.id
  returning * into b;

  select display_name into actor_name from file_mov.staff where id = auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'cashier.returned_for_correction', b.id, b.revision, v_reason);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 6. Update verify_booking_payment: verifies payment + mandatory receipt scan and returns 'cashier_review' bookings back to SO ('draft')
create or replace function file_mov.verify_booking_payment(
  p_operation uuid,
  p_payment_id uuid,
  p_receipt_no text,
  p_proof_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  pay file_mov.booking_payments;
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_receipt text;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_receipt := nullif(btrim(coalesce(p_receipt_no, '')), '');
  if v_receipt is null or length(v_receipt) > 50 then raise exception 'receipt_no_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'verify_booking_payment',
    'payment_id', p_payment_id,
    'receipt_no', v_receipt,
    'proof_document', p_proof_document
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into pay from file_mov.booking_payments where id=p_payment_id for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=pay.booking_id for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=pay.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if pay.status = 'verified' then return pay.id; end if;

  if p_proof_document is null then
    raise exception 'proof_document_required' using errcode='22023';
  end if;

  if not exists (
    select 1 from file_mov.booking_documents d
    where d.id = p_proof_document
      and d.booking_id = pay.booking_id
      and d.status = 'ready'
      and d.kind = 'cashier_receipt'
  ) then
    raise exception 'invalid_proof_document' using errcode='22023';
  end if;

  update file_mov.booking_payments set
    status = 'verified',
    receipt_no = v_receipt,
    receipt_document_id = p_proof_document,
    verified_by = auth.uid(),
    verified_at = now(),
    updated_at = now()
  where id = pay.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(pay.branch_id, auth.uid(), 'cashier.payment_verified', pay.id, v_receipt);

  if b.state = 'cashier_review' then
    update file_mov.bookings set
      state = 'draft',
      revision = revision + 1,
      cashier_returned_at = now(),
      cashier_return_reason = null,
      updated_at = now()
    where id = b.id
    returning * into b;

    select display_name into actor_name from file_mov.staff where id = auth.uid();
    insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
      values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'cashier.returned_to_so', b.id, b.revision, v_receipt);
  elsif b.state = 'draft' then
    update file_mov.bookings set
      cashier_returned_at = coalesce(cashier_returned_at, now()),
      cashier_return_reason = null,
      updated_at = now()
    where id = b.id;
  end if;

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, pay.id);
  return pay.id;
end $$;

-- 7. Update issue_cashier_receipt: verifies + returns 'cashier_review' bookings back to SO ('draft')
create or replace function file_mov.issue_cashier_receipt(
  p_operation uuid,
  p_booking uuid,
  p_payment_type text,
  p_amount numeric,
  p_method text,
  p_reference text default '',
  p_receipt_no text default '',
  p_receipt_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_type text;
  v_method text;
  v_ref text;
  v_receipt text;
  v_id uuid;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount' using errcode='22023'; end if;

  v_method := lower(btrim(coalesce(p_method, '')));
  if v_method not in ('card', 'upi', 'cheque', 'cash') then raise exception 'invalid_payment_method' using errcode='22023'; end if;

  v_type := lower(btrim(coalesce(p_payment_type, 'booking_advance')));
  if v_type not in ('booking_advance', 'balance_payment') then raise exception 'invalid_payment_type' using errcode='22023'; end if;

  v_ref := coalesce(btrim(p_reference), '');
  if length(v_ref) > 100 then raise exception 'invalid_reference' using errcode='22023'; end if;

  v_receipt := nullif(btrim(coalesce(p_receipt_no, '')), '');
  if v_receipt is null or length(v_receipt) > 50 then raise exception 'receipt_no_required' using errcode='22023'; end if;

  if p_receipt_document is null then
    raise exception 'proof_document_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'issue_cashier_receipt',
    'booking', p_booking,
    'payment_type', v_type,
    'amount', p_amount,
    'method', v_method,
    'reference', v_ref,
    'receipt_no', v_receipt,
    'receipt_document', p_receipt_document
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if not exists (
    select 1 from file_mov.booking_documents d
    where d.id = p_receipt_document
      and d.booking_id = b.id
      and d.status = 'ready'
      and d.kind = 'cashier_receipt'
  ) then
    raise exception 'invalid_proof_document' using errcode='22023';
  end if;

  insert into file_mov.booking_payments(
    booking_id,
    branch_id,
    payment_type,
    amount,
    payment_method,
    reference_no,
    receipt_no,
    receipt_document_id,
    status,
    verified_by,
    verified_at,
    created_by
  ) values (
    b.id,
    b.branch_id,
    v_type,
    p_amount,
    v_method,
    v_ref,
    v_receipt,
    p_receipt_document,
    'verified',
    auth.uid(),
    now(),
    auth.uid()
  ) returning id into v_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(b.branch_id, auth.uid(), 'cashier.receipt_issued', v_id, v_receipt || ':' || p_amount::text);

  if b.state = 'cashier_review' and v_type = 'booking_advance' then
    update file_mov.bookings set
      state = 'draft',
      revision = revision + 1,
      cashier_returned_at = now(),
      cashier_return_reason = null,
      updated_at = now()
    where id = b.id
    returning * into b;

    select display_name into actor_name from file_mov.staff where id = auth.uid();
    insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
      values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'cashier.returned_to_so', b.id, b.revision, v_receipt);
  elsif b.state = 'draft' and v_type = 'booking_advance' then
    update file_mov.bookings set
      cashier_returned_at = coalesce(cashier_returned_at, now()),
      cashier_return_reason = null,
      updated_at = now()
    where id = b.id;
  end if;

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

alter function file_mov_private.can_read_booking_id(uuid) owner to filesdigi_commands;
alter function file_mov.record_booking_payment(uuid, uuid, numeric, text, text, uuid, text) owner to filesdigi_commands;
alter function file_mov.send_booking_to_cashier(uuid, uuid, integer) owner to filesdigi_commands;
alter function file_mov.return_booking_cashier(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function file_mov.verify_booking_payment(uuid, uuid, text, uuid) owner to filesdigi_commands;
alter function file_mov.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid) owner to filesdigi_commands;

revoke all on function
  file_mov_private.can_read_booking_id(uuid),
  file_mov.send_booking_to_cashier(uuid, uuid, integer),
  file_mov.return_booking_cashier(uuid, uuid, integer, text)
from public, anon, authenticated, service_role;

grant execute on function
  file_mov_private.can_read_booking_id(uuid),
  file_mov.send_booking_to_cashier(uuid, uuid, integer),
  file_mov.return_booking_cashier(uuid, uuid, integer, text)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261222000300_tl_call_verification_and_stock_block_unlock.sql =====
-- Migration: 20261222000300_tl_call_verification_and_stock_block_unlock.sql
-- Adds TL 4-role workflow fields and atomic RPCs:
--   1. Customer call verification of SO details + KYC ('verify_tl_details')
--   2. Confirmed Likely Delivery Date (replacing/confirming SO initial likely_delivery_date)
--   3. Special Request flag (optional Yes/No + remarks)
--   4. Second Choice Model / Suffix / Colour (optional fallback vehicle preference)
--   5. Unlock Stock Block & Official TL Approval ('approve_tl_unlock_stock_block') + Excel bulk import RPC

grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. Allow 'likely_delivery_date' and 'model_2' in file_mov_private.valid_booking_draft
create or replace function file_mov_private.valid_booking_draft(p_data jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  item record;
  value text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 16000 then
    return false;
  end if;

  for item in select * from jsonb_each(p_data) loop
    if item.key <> all(array[
      'customer_code','booking_number','enquiry_number','booking_date','tl_name',
      'gst_billing','registration_type','customer_name','communication_address',
      'contact_person','mobile','email','pin','model','model_2','suffix_1','suffix_2','colour_1','colour_2',
      'interior_colour','special_request','registration_same','registration_name',
      'registration_address','registration_pin','registration_model','registration_suffix',
      'registration_colour','requested_discount','existing_customer','discount_notes',
      'purchase_mode','financier_name','nominee_name','nominee_relation','likely_delivery_date'
    ]) or jsonb_typeof(item.value) <> 'string' then
      return false;
    end if;

    value := item.value #>> '{}';
    if length(value) > (
      case
        when item.key in ('communication_address','special_request','registration_address','discount_notes') then 2000
        else 200
      end
    ) then
      return false;
    end if;
  end loop;

  if coalesce(p_data->>'gst_billing','') not in ('','yes','no')
     or coalesce(p_data->>'registration_type','') not in ('','permanent','temporary')
     or coalesce(p_data->>'existing_customer','') not in ('','yes','no')
     or coalesce(p_data->>'purchase_mode','') not in ('','cash','in_house_finance','own_finance') then
    return false;
  end if;

  if coalesce(p_data->>'booking_date','') <> '' then
    if p_data->>'booking_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    perform (p_data->>'booking_date')::date;
  end if;

  if coalesce(p_data->>'likely_delivery_date','') <> '' then
    if p_data->>'likely_delivery_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    perform (p_data->>'likely_delivery_date')::date;
  end if;

  if coalesce(p_data->>'registration_same','no') not in ('yes','no') then
    return false;
  end if;

  if p_data->>'registration_same' = 'yes' and (
    coalesce(p_data->>'registration_name','') <> coalesce(p_data->>'customer_name','') or
    coalesce(p_data->>'registration_address','') <> coalesce(p_data->>'communication_address','') or
    coalesce(p_data->>'registration_pin','') <> coalesce(p_data->>'pin','') or
    coalesce(p_data->>'registration_model','') <> coalesce(p_data->>'model','') or
    coalesce(p_data->>'registration_suffix','') <> coalesce(p_data->>'suffix_1','') or
    coalesce(p_data->>'registration_colour','') <> coalesce(p_data->>'colour_1','')
  ) then
    return false;
  end if;

  return true;
exception when datetime_field_overflow or invalid_datetime_format then
  return false;
end $$;

-- 2. Extend file_mov.sales_submissions with TL Call Verification, Post-Call Options & Block-Unlock tracking
alter table file_mov.sales_submissions
  add column if not exists tl_details_verified_at timestamptz,
  add column if not exists tl_details_verified_by uuid references file_mov.staff(id),
  add column if not exists tl_confirmed_delivery_date date,
  add column if not exists tl_special_request boolean not null default false,
  add column if not exists tl_special_request_notes text,
  add column if not exists tl_second_choice_model text,
  add column if not exists tl_second_choice_suffix text,
  add column if not exists tl_second_choice_colour text,
  add column if not exists stock_block_unlocked_at timestamptz;

-- 3. Role 1 RPC: TL calls customer, verifies/corrects SO details & KYC -> unlocks post-call options
create or replace function file_mov.verify_tl_details(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_data jsonb,
  p_address_status text default 'right',
  p_address_notes text default null,
  p_aadhaar_status text default 'right',
  p_pan_status text default 'right',
  p_correction_summary text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_merged jsonb;
  v_addr_status text;
  v_aadhaar_status text;
  v_pan_status text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_addr_status := coalesce(nullif(btrim(p_address_status), ''), 'right');
  v_aadhaar_status := coalesce(nullif(btrim(p_aadhaar_status), ''), 'right');
  v_pan_status := coalesce(nullif(btrim(p_pan_status), ''), 'right');

  if v_addr_status not in ('right', 'corrected')
     or v_aadhaar_status not in ('right', 'replaced')
     or v_pan_status not in ('right', 'replaced') then
    raise exception 'wrong_items_must_be_corrected_or_returned' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_tl_details',
    'booking', p_booking,
    'revision', p_revision,
    'data', p_data,
    'addr', v_addr_status,
    'aadhaar', v_aadhaar_status,
    'pan', v_pan_status
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'tl_review' then raise exception 'invalid_state' using errcode='22023'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  v_merged := coalesce(b.data, '{}'::jsonb) || coalesce(p_data, '{}'::jsonb);
  if not file_mov_private.valid_booking_draft(v_merged) then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  if exists(
    select 1 from unnest(array['aadhaar','pan']) k
    where not exists(
      select 1 from file_mov.booking_documents d
      where d.booking_id=b.id and d.kind=k and d.status='ready'
    )
  ) then
    raise exception 'kyc_documents_required' using errcode='22023';
  end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found then raise exception 'submission_required' using errcode='22023'; end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  update file_mov.bookings set
    data = v_merged,
    customer_id = coalesce(nullif(btrim(v_merged->>'customer_code'), ''), customer_id),
    revision = revision + 1,
    updated_at = now()
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.booking_documents set
    owner_snapshot = file_mov_private.registration_subject(b.data)
  where booking_id = b.id and kind in ('aadhaar', 'pan') and status = 'ready';

  update file_mov.sales_submissions set
    received_at = coalesce(received_at, now()),
    received_by = coalesce(received_by, auth.uid()),
    tl_address_status = v_addr_status,
    tl_address_notes = nullif(btrim(coalesce(p_address_notes, '')), ''),
    tl_aadhaar_status = v_aadhaar_status,
    tl_pan_status = v_pan_status,
    tl_correction_summary = nullif(btrim(coalesce(p_correction_summary, '')), ''),
    tl_checked_at = now(),
    tl_checked_by = auth.uid(),
    tl_details_verified_at = now(),
    tl_details_verified_by = auth.uid()
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.tl_details_verified', b.id, b.revision, coalesce(nullif(btrim(p_correction_summary), ''), 'Customer call & details verified'));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 4. Keep approve_booking_tl compatible while also setting tl_details_verified_at and stock_block_unlocked_at
create or replace function file_mov.approve_booking_tl(p_operation uuid, p_booking uuid, p_revision integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; handoff file_mov.sales_submissions; req jsonb; saved file_mov_private.command_results; actor_name text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'approve_tl', 'booking', p_booking, 'revision', p_revision);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.received_at is null then raise exception 'receipt_required' using errcode='22023'; end if;
  if handoff.tl_approved_at is not null then return b.id; end if;

  if handoff.tl_checked_at is null
     or handoff.tl_address_status is null
     or handoff.tl_aadhaar_status is null
     or handoff.tl_pan_status is null then
    raise exception 'tl_checks_required' using errcode='22023';
  end if;

  if handoff.tl_address_status = 'wrong'
     or handoff.tl_aadhaar_status = 'wrong'
     or handoff.tl_pan_status = 'wrong' then
    raise exception 'wrong_items_must_be_corrected_or_returned' using errcode='22023';
  end if;

  if exists(
    select 1 from unnest(array['aadhaar','pan']) k
    where not exists(
      select 1 from file_mov.booking_documents d
      where d.booking_id=b.id and d.kind=k and d.status='ready'
        and d.owner_snapshot=file_mov_private.registration_subject(b.data)
        and d.version=(select max(x.version) from file_mov.booking_documents x where x.booking_id=b.id and x.kind=k and x.status='ready')
    )
  ) then
    raise exception 'kyc_documents_required' using errcode='22023';
  end if;

  update file_mov.bookings set state='sm_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);
  update file_mov.sales_submissions set
    tl_details_verified_at = coalesce(tl_details_verified_at, now()),
    tl_details_verified_by = coalesce(tl_details_verified_by, auth.uid()),
    tl_approved_by = auth.uid(),
    tl_approved_at = now(),
    tl_approver_name = actor_name,
    stock_block_unlocked_at = coalesce(stock_block_unlocked_at, now())
  where booking_id=b.id;
  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision)
    values(b.branch_id, auth.uid(), 'booking.approved_by_tl', b.id, b.revision);
  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 5. Roles 2-4 RPC: Save Delivery Date, Special Request, Second Choice -> Officially Approve TL & Unlock Stock Block
create or replace function file_mov.approve_tl_unlock_stock_block(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_delivery_date date default null,
  p_special_request boolean default false,
  p_special_request_notes text default null,
  p_second_model text default null,
  p_second_suffix text default null,
  p_second_colour text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_notes text;
  v_m2 text;
  v_s2 text;
  v_c2 text;
  v_data jsonb;
  v_del_date date;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_notes := nullif(btrim(coalesce(p_special_request_notes, '')), '');
  v_m2 := nullif(btrim(coalesce(p_second_model, '')), '');
  v_s2 := nullif(btrim(coalesce(p_second_suffix, '')), '');
  v_c2 := nullif(btrim(coalesce(p_second_colour, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'approve_tl_unlock_stock_block',
    'booking', p_booking,
    'revision', p_revision,
    'delivery_date', p_delivery_date,
    'special_request', coalesce(p_special_request, false),
    'notes', v_notes,
    'm2', v_m2,
    's2', v_s2,
    'c2', v_c2
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.received_at is null or handoff.tl_details_verified_at is null then
    raise exception 'tl_details_verification_required' using errcode='22023';
  end if;

  if handoff.tl_address_status in ('wrong') or handoff.tl_aadhaar_status in ('wrong') or handoff.tl_pan_status in ('wrong') then
    raise exception 'wrong_items_must_be_corrected_or_returned' using errcode='22023';
  end if;

  if exists(
    select 1 from unnest(array['aadhaar','pan']) k
    where not exists(
      select 1 from file_mov.booking_documents d
      where d.booking_id=b.id and d.kind=k and d.status='ready'
        and d.owner_snapshot=file_mov_private.registration_subject(b.data)
        and d.version=(select max(x.version) from file_mov.booking_documents x where x.booking_id=b.id and x.kind=k and x.status='ready')
    )
  ) then
    raise exception 'kyc_documents_required' using errcode='22023';
  end if;

  v_del_date := coalesce(
    p_delivery_date,
    nullif(b.data->>'likely_delivery_date', '')::date
  );

  v_data := b.data;
  if v_del_date is not null then
    v_data := v_data || jsonb_build_object('likely_delivery_date', to_char(v_del_date, 'YYYY-MM-DD'));
  end if;
  if p_special_request then
    v_data := v_data || jsonb_build_object('special_request', coalesce(v_notes, 'Yes'));
  end if;
  if v_m2 is not null then v_data := v_data || jsonb_build_object('model_2', v_m2); end if;
  if v_s2 is not null then v_data := v_data || jsonb_build_object('suffix_2', v_s2); end if;
  if v_c2 is not null then v_data := v_data || jsonb_build_object('colour_2', v_c2); end if;

  if not file_mov_private.valid_booking_draft(v_data) then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  update file_mov.bookings set
    data = v_data,
    state = 'sm_review',
    revision = revision + 1,
    updated_at = now()
  where id = b.id
  returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    tl_confirmed_delivery_date = v_del_date,
    tl_special_request = coalesce(p_special_request, false),
    tl_special_request_notes = v_notes,
    tl_second_choice_model = v_m2,
    tl_second_choice_suffix = v_s2,
    tl_second_choice_colour = v_c2,
    tl_approved_by = auth.uid(),
    tl_approved_at = now(),
    tl_approver_name = actor_name,
    stock_block_unlocked_at = now()
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(
      b.branch_id,
      auth.uid(),
      'booking.tl_approved_block_unlocked',
      b.id,
      b.revision,
      coalesce('Delivery: ' || to_char(v_del_date, 'YYYY-MM-DD'), 'TL verified & Stock Block unlocked')
    );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 6. Reset TL details/verification/unlock flags on TL Return or SM Return so flow remains clean
create or replace function file_mov.return_booking_tl(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  v_reason text;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) < 3 or length(v_reason) > 500 then
    raise exception 'reason_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','return_tl','booking',p_booking,'revision',p_revision,'reason',v_reason);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found then raise exception 'submission_required' using errcode='22023'; end if;

  update file_mov.bookings set state='draft', revision=revision+1, updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    tl_approved_at = null,
    tl_approved_by = null,
    tl_approver_name = null,
    tl_checked_at = null,
    tl_checked_by = null,
    tl_details_verified_at = null,
    tl_details_verified_by = null,
    stock_block_unlocked_at = null,
    tl_address_status = null,
    tl_aadhaar_status = null,
    tl_pan_status = null,
    tl_correction_summary = v_reason
  where booking_id=b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.returned_by_tl', b.id, b.revision, v_reason);
  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 7. Excel Bulk Import RPC: updates TL Call Preferences (Delivery Date, Special Request, 2nd Choice) by Order ID
create or replace function file_mov.bulk_update_tl_from_excel(
  p_operation uuid,
  p_rows jsonb
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  tl_scope file_mov.memberships;
  req jsonb;
  saved file_mov_private.command_results;
  elem jsonb;
  v_norm_order text;
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  v_del_date date;
  v_spec boolean;
  v_spec_notes text;
  v_m2 text;
  v_s2 text;
  v_c2 text;
  v_updated integer := 0;
  v_skipped integer := 0;
  v_data jsonb;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into tl_scope from file_mov.memberships
  where staff_id = auth.uid() and role in ('TL', 'Admin') and active
  limit 1;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'bulk_update_tl_from_excel', 'rows', p_rows);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    return jsonb_build_object('updated', v_updated, 'cached', true, 'result_id', saved.result);
  end if;

  for elem in select * from jsonb_array_elements(p_rows) loop
    v_norm_order := upper(regexp_replace(btrim(coalesce(elem->>'order_id', '')), '\s+', '', 'g'));
    if v_norm_order = '' then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    select * into b from file_mov.bookings bk
    where bk.branch_id = tl_scope.branch_id
      and (tl_scope.role = 'Admin' or tl_scope.team_id is null or bk.team_id = tl_scope.team_id)
      and bk.deleted_at is null
      and bk.state <> 'archived'
      and upper(regexp_replace(btrim(coalesce(bk.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order
    limit 1
    for update;

    if not found then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    v_del_date := case
      when nullif(btrim(coalesce(elem->>'delivery_date', '')), '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      then (btrim(elem->>'delivery_date'))::date
      else null
    end;
    v_spec := case
      when lower(btrim(coalesce(elem->>'special_request', ''))) in ('yes', 'true', '1', 'y') then true
      when lower(btrim(coalesce(elem->>'special_request', ''))) in ('no', 'false', '0', 'n') then false
      else null
    end;
    v_spec_notes := nullif(btrim(coalesce(elem->>'special_request_notes', '')), '');
    v_m2 := nullif(btrim(coalesce(elem->>'second_model', '')), '');
    v_s2 := nullif(btrim(coalesce(elem->>'second_suffix', '')), '');
    v_c2 := nullif(btrim(coalesce(elem->>'second_colour', '')), '');

    v_data := b.data;
    if v_del_date is not null then
      v_data := v_data || jsonb_build_object('likely_delivery_date', to_char(v_del_date, 'YYYY-MM-DD'));
    end if;
    if v_m2 is not null then v_data := v_data || jsonb_build_object('model_2', v_m2); end if;
    if v_s2 is not null then v_data := v_data || jsonb_build_object('suffix_2', v_s2); end if;
    if v_c2 is not null then v_data := v_data || jsonb_build_object('colour_2', v_c2); end if;
    if v_spec is true then
      v_data := v_data || jsonb_build_object('special_request', coalesce(v_spec_notes, 'Yes'));
    end if;

    if file_mov_private.valid_booking_draft(v_data) then
      update file_mov.bookings set data = v_data, updated_at = now() where id = b.id;
    end if;

    select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
    if not found then
      insert into file_mov.sales_submissions(booking_id, file_revision, sent_by)
      values(b.id, b.revision, coalesce(b.so_id, auth.uid()))
      on conflict (booking_id) do nothing;
    end if;

    update file_mov.sales_submissions set
      tl_confirmed_delivery_date = coalesce(v_del_date, tl_confirmed_delivery_date),
      tl_special_request = coalesce(v_spec, tl_special_request),
      tl_special_request_notes = coalesce(v_spec_notes, tl_special_request_notes),
      tl_second_choice_model = coalesce(v_m2, tl_second_choice_model),
      tl_second_choice_suffix = coalesce(v_s2, tl_second_choice_suffix),
      tl_second_choice_colour = coalesce(v_c2, tl_second_choice_colour)
    where booking_id = b.id;

    v_updated := v_updated + 1;
  end loop;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(tl_scope.branch_id, auth.uid(), 'tl.excel_import', tl_scope.branch_id, 'Updated ' || v_updated::text || ' bookings, skipped ' || v_skipped::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, tl_scope.branch_id);
  return jsonb_build_object('updated', v_updated, 'skipped', v_skipped);
end $$;

alter function file_mov_private.valid_booking_draft(jsonb) owner to filesdigi_commands;
alter function file_mov.verify_tl_details(uuid, uuid, integer, jsonb, text, text, text, text, text) owner to filesdigi_commands;
alter function file_mov.approve_booking_tl(uuid, uuid, integer) owner to filesdigi_commands;
alter function file_mov.approve_tl_unlock_stock_block(uuid, uuid, integer, date, boolean, text, text, text, text) owner to filesdigi_commands;
alter function file_mov.return_booking_tl(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function file_mov.bulk_update_tl_from_excel(uuid, jsonb) owner to filesdigi_commands;

revoke all on function
  file_mov.verify_tl_details(uuid, uuid, integer, jsonb, text, text, text, text, text),
  file_mov.approve_tl_unlock_stock_block(uuid, uuid, integer, date, boolean, text, text, text, text),
  file_mov.bulk_update_tl_from_excel(uuid, jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  file_mov.verify_tl_details(uuid, uuid, integer, jsonb, text, text, text, text, text),
  file_mov.approve_tl_unlock_stock_block(uuid, uuid, integer, date, boolean, text, text, text, text),
  file_mov.bulk_update_tl_from_excel(uuid, jsonb)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261222000400_tl_signature_and_vehicle_blocking_bridge.sql =====
-- Migration: 20261222000400_tl_signature_and_vehicle_blocking_bridge.sql
-- Adds:
--   1. TL outbound Vehicle Blocking trigger tracking (tl_block_triggered_at, tl_block_triggered_by, tl_block_trigger_ref)
--   2. file_mov.trigger_stock_block_tl RPC (requires TL signature first, logs outbound Stock Blocking dispatch)
--   3. Allows 'TL' role in file_mov.sync_stock_block_by_order for bi-directional TL <-> Stock Blocking sync
--   4. SECURITY DEFINER file_mov.export_tl_pipeline_feed for service_role HMAC Excel auto-link feed

grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. Outbound trigger tracking columns on sales_submissions
alter table file_mov.sales_submissions
  add column if not exists tl_block_triggered_at timestamptz,
  add column if not exists tl_block_triggered_by uuid references file_mov.staff(id),
  add column if not exists tl_block_trigger_ref text;

-- 2. Reset TL trigger/verification fields cleanly if returned by TL or SM
create or replace function file_mov.return_booking_tl(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  v_reason text;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) < 3 or length(v_reason) > 500 then
    raise exception 'reason_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','return_tl','booking',p_booking,'revision',p_revision,'reason',v_reason);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found then raise exception 'submission_required' using errcode='22023'; end if;

  update file_mov.bookings set state='draft', revision=revision+1, updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    tl_approved_at = null,
    tl_approved_by = null,
    tl_approver_name = null,
    tl_checked_at = null,
    tl_checked_by = null,
    tl_details_verified_at = null,
    tl_details_verified_by = null,
    stock_block_unlocked_at = null,
    tl_block_triggered_at = null,
    tl_block_triggered_by = null,
    tl_block_trigger_ref = null,
    tl_address_status = null,
    tl_aadhaar_status = null,
    tl_pan_status = null,
    tl_correction_summary = v_reason
  where booking_id=b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.returned_by_tl', b.id, b.revision, v_reason);
  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov.return_booking_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_reason text;
  v_actor text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'reason_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'return_sm', 'booking', p_booking, 'revision', p_revision, 'reason', v_reason);
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  if b.state <> 'sm_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('SM', 'Admin') and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select display_name into v_actor from file_mov.staff where id=auth.uid();

  update file_mov.bookings set
    state = 'draft',
    revision = revision + 1,
    updated_at = now()
  where id = b.id returning * into b;

  update file_mov.sales_submissions set
    received_at = null,
    received_by = null,
    tl_approved_at = null,
    tl_approved_by = null,
    tl_approver_name = null,
    tl_details_verified_at = null,
    tl_details_verified_by = null,
    stock_block_unlocked_at = null,
    tl_block_triggered_at = null,
    tl_block_triggered_by = null,
    tl_block_trigger_ref = null,
    tl_address_status = null,
    tl_address_notes = null,
    tl_aadhaar_status = null,
    tl_pan_status = null,
    tl_checked_at = null,
    tl_checked_by = null,
    tl_correction_summary = left('SM Discount Revision: ' || v_reason, 500),
    sm_approved_at = null,
    sm_approved_by = null,
    sm_approver_name = null,
    discount_verified_at = null,
    discount_verified_by = null,
    discount_verifier_name = null,
    discount_remarks = v_reason
  where booking_id = b.id;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), v_actor, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.returned_by_sm', b.id, b.revision, v_reason);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, b.id);
  return b.id;
end $$;

-- 3. TL Vehicle Blocking Trigger RPC: records outbound dispatch to Stock Blocking Application
create or replace function file_mov.trigger_stock_block_tl(
  p_operation uuid,
  p_booking uuid,
  p_trigger_ref text default null
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  v_ref text;
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'trigger_stock_block_tl', 'booking', p_booking, 'ref', coalesce(p_trigger_ref, ''));
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    select * into sub from file_mov.sales_submissions where booking_id = p_booking;
    return jsonb_build_object('booking_id', p_booking, 'trigger_ref', sub.tl_block_trigger_ref, 'triggered_at', sub.tl_block_triggered_at, 'deduped', true);
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid()
      and m.branch_id=b.branch_id
      and m.active and s.active
      and (
        (m.role = 'TL' and m.team_id = b.team_id)
        or m.role in ('SM', 'Admin')
      )
    for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.tl_approved_at is null then
    raise exception 'tl_signature_required' using errcode='22023';
  end if;

  v_ref := coalesce(
    sub.tl_block_trigger_ref,
    nullif(btrim(coalesce(p_trigger_ref, '')), ''),
    'SB-REQ-' || upper(substr(replace(b.id::text, '-', ''), 1, 8))
  );

  update file_mov.sales_submissions set
    stock_block_unlocked_at = coalesce(stock_block_unlocked_at, v_now),
    tl_block_triggered_at = coalesce(tl_block_triggered_at, v_now),
    tl_block_triggered_by = coalesce(tl_block_triggered_by, auth.uid()),
    tl_block_trigger_ref = v_ref
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'tl.stock_block_triggered', b.id, b.revision, v_ref);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return jsonb_build_object(
    'booking_id', b.id,
    'trigger_ref', v_ref,
    'triggered_at', coalesce(sub.tl_block_triggered_at, v_now)
  );
end $$;

-- 4. Allow 'TL' (in addition to SM/BO/Admin) to sync Stock Block return events via Order ID
create or replace function file_mov.sync_stock_block_by_order(
  p_operation uuid,
  p_branch uuid,
  p_order_id text,
  p_vin text,
  p_engine_no text default null,
  p_model text default null,
  p_suffix text default null,
  p_colour text default null,
  p_block_ref text default null,
  p_event_type text default 'blocked',
  p_external_event_id text default null
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_actor_name text;
  v_res jsonb;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role in ('TL', 'SM', 'BO', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'sync_stock_block', 'branch', p_branch, 'order', p_order_id, 'vin', p_vin, 'type', p_event_type);
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return jsonb_build_object('booking_id', v_saved.result, 'deduped', true);
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid() and active;

  v_res := file_mov_private.apply_stock_block_internal(
    p_branch, p_order_id, p_vin, p_engine_no, p_model, p_suffix, p_colour, p_block_ref,
    coalesce(p_event_type, 'blocked'), p_external_event_id, auth.uid(),
    coalesce(v_actor_name, 'Stock Blocking App'), 'stock_blocking_app',
    jsonb_build_object('order_id', p_order_id, 'vin', p_vin, 'engine_no', p_engine_no, 'block_ref', p_block_ref)
  );

  insert into file_mov_private.command_results values(
    auth.uid(), p_operation, v_req,
    coalesce((v_res->>'booking_id')::uuid, (v_res->>'event_id')::uuid)
  );
  return v_res;
end $$;

-- 5. Security-definer export feed RPC for HMAC-signed Excel Auto-Link (service_role only)
create or replace function file_mov.export_tl_pipeline_feed(
  p_branch uuid,
  p_team uuid default null
) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(row_obj order by row_updated desc), '[]'::jsonb)
  from (
    select
      b.updated_at as row_updated,
      jsonb_build_object(
        'id', b.id,
        'state', b.state,
        'customer_id', b.customer_id,
        'so_name', b.so_name,
        'data', b.data,
        'updated_at', b.updated_at,
        'team_name', t.name,
        'sub', (
          select to_jsonb(s)
          from file_mov.sales_submissions s
          where s.booking_id = b.id
          limit 1
        ),
        'payments', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'amount', p.amount,
            'status', p.status,
            'payment_type', p.payment_type,
            'receipt_no', p.receipt_no
          )), '[]'::jsonb)
          from file_mov.booking_payments p
          where p.booking_id = b.id
        )
      ) as row_obj
    from file_mov.bookings b
    left join file_mov.teams t on t.id = b.team_id
    where b.branch_id = p_branch
      and b.deleted_at is null
      and (p_team is null or b.team_id = p_team)
    order by b.updated_at desc
    limit 500
  ) q;
$$;

alter function file_mov.return_booking_tl(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function file_mov.return_booking_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function file_mov.trigger_stock_block_tl(uuid, uuid, text) owner to filesdigi_commands;
alter function file_mov.sync_stock_block_by_order(uuid, uuid, text, text, text, text, text, text, text, text, text) owner to filesdigi_commands;
alter function file_mov.export_tl_pipeline_feed(uuid, uuid) owner to filesdigi_commands;

revoke all on function
  file_mov.trigger_stock_block_tl(uuid, uuid, text),
  file_mov.export_tl_pipeline_feed(uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function file_mov.trigger_stock_block_tl(uuid, uuid, text) to authenticated;
grant execute on function file_mov.export_tl_pipeline_feed(uuid, uuid) to service_role;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261222000500_vehicle_change_requests.sql =====
-- Migration: 20261222000500_vehicle_change_requests.sql
-- Adds Customer-Initiated Vehicle Change Request workflow:
--   1. Adds 'vehicle_change_letter' document kind (customer letter proof) uploadable by SO on any non-archived booking
--   2. Adds file_mov.vehicle_change_requests table with RLS (no pending overwrite of bookings.data)
--   3. Adds file_mov.request_vehicle_change (SO only, requires proof letter) & file_mov.decide_vehicle_change (TL only, updates vehicle on approve)

grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. Allow 'vehicle_change_letter' in booking_documents
alter table file_mov.booking_documents
  drop constraint if exists booking_documents_kind_check;

alter table file_mov.booking_documents
  add constraint booking_documents_kind_check check (
    kind = any (array[
      'aadhaar'::text, 'pan'::text, 'form20'::text, 'form21'::text, 'form22'::text, 'form34'::text,
      'disclaimer'::text, 'vahan_ack'::text, 'payment_receipt'::text, 'cashier_receipt'::text,
      'vehicle_change_letter'::text,
      'insurance_policy'::text, 'vehicle_invoice'::text, 'road_tax_receipt'::text,
      'fastag_document'::text, 'accessories_bill'::text, 'rto_rc_copy'::text,
      'gate_pass'::text, 'delivery_acknowledgment'::text
    ])
  );

create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if b.state = 'draft' then
      if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
      perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
        where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
      if not found then raise exception 'forbidden' using errcode='42501'; end if;
      select * into b from file_mov.bookings where id=p_booking for update;
    elsif b.state = 'tl_review' then
      perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
        where m.staff_id=auth.uid() and m.branch_id=b.branch_id
          and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id)
          and m.active and s.active for share of m,s;
      if not found then raise exception 'forbidden' using errcode='42501'; end if;
      select * into b from file_mov.bookings where id=p_booking for update;
    else
      raise exception 'forbidden' using errcode='42501';
    end if;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
          or m.role in ('TL', 'Admin')
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan'))
        or (b.deleted_at is null and b.state <> 'archived' and d.kind = 'vehicle_change_letter' and ((m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id) or m.role in ('TL', 'Admin')))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'cashier_receipt' and b.deleted_at is null and b.state <> 'archived' and m.role in ('Cashier', 'Admin'))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

-- 2. Vehicle Change Requests table
create table if not exists file_mov.vehicle_change_requests (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references file_mov.bookings(id) on delete cascade,
  branch_id uuid not null references file_mov.branches(id),
  team_id uuid not null references file_mov.teams(id),
  requested_by uuid not null references file_mov.staff(id),
  requested_by_name text not null,
  status text not null default 'pending' check(status in ('pending', 'approved', 'rejected')),
  prev_model text not null default '',
  prev_suffix text not null default '',
  prev_colour text not null default '',
  prev_interior text not null default '',
  new_model text not null check(length(btrim(new_model)) between 1 and 200),
  new_suffix text not null check(length(btrim(new_suffix)) between 1 and 200),
  new_colour text not null check(length(btrim(new_colour)) between 1 and 200),
  new_interior text not null default '',
  reason text not null default '',
  proof_document_id uuid not null references file_mov.booking_documents(id),
  reviewed_by uuid references file_mov.staff(id),
  reviewed_by_name text,
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz not null default now()
);

create unique index if not exists vehicle_change_pending_unique_idx
  on file_mov.vehicle_change_requests(booking_id)
  where status = 'pending';

create index if not exists vehicle_change_team_pending_idx
  on file_mov.vehicle_change_requests(branch_id, team_id, status, created_at desc);

alter table file_mov.vehicle_change_requests enable row level security;

drop policy if exists vehicle_change_read on file_mov.vehicle_change_requests;
create policy vehicle_change_read on file_mov.vehicle_change_requests
  for select to authenticated
  using (file_mov_private.can_read_booking_id(booking_id));

revoke all on file_mov.vehicle_change_requests from public, anon, authenticated, service_role;
grant select on file_mov.vehicle_change_requests to authenticated;
alter table file_mov.vehicle_change_requests owner to filesdigi_commands;

-- 3. SO initiates a Vehicle Change Request with mandatory customer letter proof (does not overwrite booking yet)
create or replace function file_mov.request_vehicle_change(
  p_operation uuid,
  p_booking uuid,
  p_new_model text,
  p_new_suffix text,
  p_new_colour text,
  p_new_interior text default '',
  p_reason text default '',
  p_proof_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_model text;
  v_suffix text;
  v_colour text;
  v_interior text;
  v_reason text;
  v_prev_m text;
  v_prev_s text;
  v_prev_c text;
  v_prev_i text;
  v_id uuid;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_model := btrim(coalesce(p_new_model, ''));
  v_suffix := btrim(coalesce(p_new_suffix, ''));
  v_colour := btrim(coalesce(p_new_colour, ''));
  v_interior := btrim(coalesce(p_new_interior, ''));
  v_reason := btrim(coalesce(p_reason, ''));

  if v_model = '' or v_suffix = '' or v_colour = '' then
    raise exception 'new_vehicle_details_required' using errcode='22023';
  end if;
  if p_proof_document is null then
    raise exception 'proof_document_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'request_vehicle_change',
    'booking', p_booking,
    'm', v_model,
    's', v_suffix,
    'c', v_colour,
    'i', v_interior,
    'proof', p_proof_document
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid()
      and m.branch_id=b.branch_id
      and m.team_id=b.team_id
      and b.so_id=auth.uid()
      and m.role='SO'
      and m.active and s.active
    for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if not exists(
    select 1 from file_mov.booking_documents d
    where d.id = p_proof_document
      and d.booking_id = b.id
      and d.status = 'ready'
      and d.kind = 'vehicle_change_letter'
  ) then
    raise exception 'invalid_proof_document' using errcode='22023';
  end if;

  if exists(
    select 1 from file_mov.vehicle_change_requests
    where booking_id = b.id and status = 'pending'
  ) then
    raise exception 'vehicle_change_already_pending' using errcode='22023';
  end if;

  v_prev_m := coalesce(b.data->>'model', '');
  v_prev_s := coalesce(b.data->>'suffix_1', '');
  v_prev_c := coalesce(b.data->>'colour_1', '');
  v_prev_i := coalesce(b.data->>'interior_colour', '');

  if lower(v_model) = lower(v_prev_m)
     and lower(v_suffix) = lower(v_prev_s)
     and lower(v_colour) = lower(v_prev_c)
     and lower(v_interior) = lower(v_prev_i) then
    raise exception 'vehicle_unchanged' using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  insert into file_mov.vehicle_change_requests(
    booking_id, branch_id, team_id, requested_by, requested_by_name,
    prev_model, prev_suffix, prev_colour, prev_interior,
    new_model, new_suffix, new_colour, new_interior,
    reason, proof_document_id
  ) values (
    b.id, b.branch_id, b.team_id, auth.uid(), coalesce(actor_name, 'Sales Officer'),
    v_prev_m, v_prev_s, v_prev_c, v_prev_i,
    v_model, v_suffix, v_colour, v_interior,
    v_reason, p_proof_document
  ) returning id into v_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.vehicle_change_requested', b.id, b.revision, v_model || ' · ' || v_suffix || ' · ' || v_colour);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

-- 4. TL reviews customer proof letter and Approves (updates booking vehicle) or Rejects
create or replace function file_mov.decide_vehicle_change(
  p_operation uuid,
  p_request_id uuid,
  p_decision text,
  p_notes text default ''
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  v_req file_mov.vehicle_change_requests;
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  saved file_mov_private.command_results;
  req_json jsonb;
  v_decision text;
  v_notes text;
  actor_name text;
  v_new_data jsonb;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_decision := lower(btrim(coalesce(p_decision, '')));
  if v_decision not in ('approved', 'rejected') then
    raise exception 'invalid_decision' using errcode='22023';
  end if;
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req_json := jsonb_build_object('command', 'decide_vehicle_change', 'id', p_request_id, 'decision', v_decision, 'notes', v_notes);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req_json then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into v_req from file_mov.vehicle_change_requests where id = p_request_id for update;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into b from file_mov.bookings where id = v_req.booking_id for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid()
      and m.branch_id=b.branch_id
      and m.team_id=b.team_id
      and m.role='TL'
      and m.active and s.active
    for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if v_req.status <> 'pending' then
    return v_req.id;
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  update file_mov.vehicle_change_requests set
    status = v_decision,
    reviewed_by = auth.uid(),
    reviewed_by_name = actor_name,
    reviewed_at = now(),
    review_notes = v_notes
  where id = v_req.id;

  if v_decision = 'approved' then
    v_new_data := coalesce(b.data, '{}'::jsonb)
      || jsonb_build_object(
        'model', v_req.new_model,
        'suffix_1', v_req.new_suffix,
        'colour_1', v_req.new_colour
      );
    if v_req.new_interior <> '' then
      v_new_data := v_new_data || jsonb_build_object('interior_colour', v_req.new_interior);
    end if;

    if coalesce(v_new_data->>'registration_same', 'no') = 'yes' then
      v_new_data := v_new_data || jsonb_build_object(
        'registration_model', v_req.new_model,
        'registration_suffix', v_req.new_suffix,
        'registration_colour', v_req.new_colour
      );
    end if;

    -- Clear stale allocated VIN if old VIN no longer matches changed vehicle preference
    v_new_data := v_new_data - 'allocation_ref' - 'engine_no';

    v_next_state := case when b.state = 'allocated' then 'sm_review' else b.state end;

    update file_mov.bookings set
      state = v_next_state,
      data = v_new_data,
      revision = revision + 1,
      updated_at = now()
    where id = b.id returning * into b;

    insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
      values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

    select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
    if found then
      update file_mov.sales_submissions set
        allocation_ref = null,
        engine_no = null,
        stock_blocked_at = null,
        stock_block_ref = null,
        tl_block_triggered_at = null,
        tl_block_trigger_ref = null
      where booking_id = b.id;
    end if;

    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'tl.vehicle_change_approved', b.id, b.revision, v_req.prev_model || ' -> ' || v_req.new_model || ' (' || v_req.new_suffix || ')');
  else
    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'tl.vehicle_change_rejected', b.id, b.revision, coalesce(v_notes, 'Rejected by Team Leader'));
  end if;

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req_json, v_req.id);
  return v_req.id;
end $$;

alter function file_mov_private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov.request_vehicle_change(uuid, uuid, text, text, text, text, text, uuid) owner to filesdigi_commands;
alter function file_mov.decide_vehicle_change(uuid, uuid, text, text) owner to filesdigi_commands;

revoke all on function
  file_mov.request_vehicle_change(uuid, uuid, text, text, text, text, text, uuid),
  file_mov.decide_vehicle_change(uuid, uuid, text, text)
from public, anon, authenticated, service_role;

grant execute on function
  file_mov.request_vehicle_change(uuid, uuid, text, text, text, text, text, uuid),
  file_mov.decide_vehicle_change(uuid, uuid, text, text)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261222000600_finance_conversion_tracking.sql =====
-- Migration: 20261222000600_finance_conversion_tracking.sql
-- Post-TL Finance Officer workflow: In-House Finance (Ideal) vs Cash Purchase vs Outer Finance
-- Captures mandatory reasons, outer bank, optional interest rate (ROI %), and comments.

alter table file_mov.finance_ledger_entries
  add column if not exists finance_type text
    check (finance_type is null or finance_type in ('in_house', 'cash', 'outer')),
  add column if not exists finance_non_inhouse_reason text,
  add column if not exists outer_finance_bank text,
  add column if not exists outer_finance_roi numeric(5,2),
  add column if not exists finance_case_comments text,
  add column if not exists finance_type_recorded_at timestamptz,
  add column if not exists finance_type_recorded_by uuid references file_mov.staff(id),
  add column if not exists finance_type_recorded_by_name text;

create index if not exists finance_ledger_type_idx
  on file_mov.finance_ledger_entries(branch_id, finance_type);

create or replace function file_mov.save_finance_deal_type(
  p_operation uuid,
  p_booking uuid,
  p_finance_type text,
  p_reason text default null,
  p_outer_bank text default null,
  p_outer_roi numeric default null,
  p_comments text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_existing file_mov.finance_ledger_entries;
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_type text;
  v_reason text;
  v_bank text;
  v_comments text;
  v_roi numeric(5,2);
  v_actor_name text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_type := lower(btrim(coalesce(p_finance_type, '')));
  if v_type not in ('in_house', 'cash', 'outer') then
    raise exception 'invalid_finance_type' using errcode='22023';
  end if;

  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  v_bank := nullif(btrim(coalesce(p_outer_bank, '')), '');
  v_comments := nullif(btrim(coalesce(p_comments, '')), '');
  if v_comments is not null and length(v_comments) > 1000 then
    raise exception 'comments_too_long' using errcode='22023';
  end if;

  if v_type = 'cash' then
    if v_reason is null or length(v_reason) > 200 then
      raise exception 'cash_reason_required' using errcode='22023';
    end if;
    v_bank := null;
    v_roi := null;
  elsif v_type = 'outer' then
    if v_bank is null or length(v_bank) > 160 then
      raise exception 'outer_bank_required' using errcode='22023';
    end if;
    if v_reason is null or length(v_reason) > 200 then
      raise exception 'outer_reason_required' using errcode='22023';
    end if;
    if p_outer_roi is not null then
      if p_outer_roi <= 0 or p_outer_roi >= 50 then
        raise exception 'invalid_outer_roi' using errcode='22023';
      end if;
      v_roi := round(p_outer_roi, 2);
    else
      v_roi := null;
    end if;
  else
    -- in_house: clear non-in-house fields
    v_reason := null;
    v_bank := null;
    v_roi := null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'save_finance_deal_type',
    'booking', p_booking,
    'type', v_type,
    'reason', v_reason,
    'bank', v_bank,
    'roi', v_roi,
    'comments', v_comments
  );
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'booking_not_found' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Finance', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into v_existing from file_mov.finance_ledger_entries where booking_id=b.id for update;
  if found and v_existing.month_closed_ym is not null then
    if exists (
      select 1 from file_mov.month_end_closings mc
      where mc.branch_id=b.branch_id and mc.period_ym=v_existing.month_closed_ym and mc.status='closed'
    ) then
      raise exception 'month_closed' using errcode='22023';
    end if;
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid() and active;

  insert into file_mov.finance_ledger_entries (
    booking_id,
    branch_id,
    finance_type,
    finance_non_inhouse_reason,
    outer_finance_bank,
    outer_finance_roi,
    finance_case_comments,
    finance_type_recorded_at,
    finance_type_recorded_by,
    finance_type_recorded_by_name,
    updated_by,
    updated_by_name,
    updated_at
  ) values (
    b.id,
    b.branch_id,
    v_type,
    v_reason,
    v_bank,
    v_roi,
    v_comments,
    now(),
    auth.uid(),
    v_actor_name,
    auth.uid(),
    v_actor_name,
    now()
  )
  on conflict (booking_id) do update set
    finance_type = excluded.finance_type,
    finance_non_inhouse_reason = excluded.finance_non_inhouse_reason,
    outer_finance_bank = excluded.outer_finance_bank,
    outer_finance_roi = excluded.outer_finance_roi,
    finance_case_comments = excluded.finance_case_comments,
    finance_type_recorded_at = now(),
    finance_type_recorded_by = auth.uid(),
    finance_type_recorded_by_name = v_actor_name,
    updated_by = auth.uid(),
    updated_by_name = v_actor_name,
    updated_at = now();

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
  values (
    b.branch_id,
    auth.uid(),
    'finance.deal_type_saved',
    b.id,
    v_type || coalesce(' · ' || v_bank, '') || coalesce(' · ' || v_reason, '')
  );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, b.id);
  return b.id;
end $$;

revoke all on function file_mov.save_finance_deal_type(uuid, uuid, text, text, text, numeric, text) from public, anon, service_role;
grant execute on function file_mov.save_finance_deal_type(uuid, uuid, text, text, text, numeric, text) to authenticated;


-- ===== Migration: supabase/migrations/20261222000700_dual_finance_do_and_chunk_payments.sql =====
-- Migration: 20261222000700_dual_finance_do_and_chunk_payments.sql
-- 1. Mirror non-sensitive finance_type & outer_finance_bank onto sales_submissions (preserving Side 3 RLS)
-- 2. Enforce Bank DO -> Cashier Verification -> Official Receipt (no auto-verified bypass by Finance)
-- 3. Allow SO multi-chunk customer payments across sm_review / allocated / bo_review -> Cashier verified receipts

alter table file_mov.sales_submissions
  add column if not exists finance_type text
    check (finance_type is null or finance_type in ('in_house', 'cash', 'outer')),
  add column if not exists outer_finance_bank text;

-- Backfill any existing finance classifications into sales_submissions safely
update file_mov.sales_submissions s
set
  finance_type = f.finance_type,
  outer_finance_bank = f.outer_finance_bank
from file_mov.finance_ledger_entries f
where f.booking_id = s.booking_id
  and f.finance_type is not null;

-- Update save_finance_deal_type to mirror non-P&L finance_type onto sales_submissions
create or replace function file_mov.save_finance_deal_type(
  p_operation uuid,
  p_booking uuid,
  p_finance_type text,
  p_reason text default null,
  p_outer_bank text default null,
  p_outer_roi numeric default null,
  p_comments text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_existing file_mov.finance_ledger_entries;
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_type text;
  v_reason text;
  v_bank text;
  v_comments text;
  v_roi numeric(5,2);
  v_actor_name text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_type := lower(btrim(coalesce(p_finance_type, '')));
  if v_type not in ('in_house', 'cash', 'outer') then
    raise exception 'invalid_finance_type' using errcode='22023';
  end if;

  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  v_bank := nullif(btrim(coalesce(p_outer_bank, '')), '');
  v_comments := nullif(btrim(coalesce(p_comments, '')), '');
  if v_comments is not null and length(v_comments) > 1000 then
    raise exception 'comments_too_long' using errcode='22023';
  end if;

  if v_type = 'cash' then
    if v_reason is null or length(v_reason) > 200 then
      raise exception 'cash_reason_required' using errcode='22023';
    end if;
    v_bank := null;
    v_roi := null;
  elsif v_type = 'outer' then
    if v_bank is null or length(v_bank) > 160 then
      raise exception 'outer_bank_required' using errcode='22023';
    end if;
    if v_reason is null or length(v_reason) > 200 then
      raise exception 'outer_reason_required' using errcode='22023';
    end if;
    if p_outer_roi is not null then
      if p_outer_roi <= 0 or p_outer_roi >= 50 then
        raise exception 'invalid_outer_roi' using errcode='22023';
      end if;
      v_roi := round(p_outer_roi, 2);
    else
      v_roi := null;
    end if;
  else
    v_reason := null;
    v_bank := null;
    v_roi := null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'save_finance_deal_type',
    'booking', p_booking,
    'type', v_type,
    'reason', v_reason,
    'bank', v_bank,
    'roi', v_roi,
    'comments', v_comments
  );
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'booking_not_found' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Finance', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into v_existing from file_mov.finance_ledger_entries where booking_id=b.id for update;
  if found and v_existing.month_closed_ym is not null then
    if exists (
      select 1 from file_mov.month_end_closings mc
      where mc.branch_id=b.branch_id and mc.period_ym=v_existing.month_closed_ym and mc.status='closed'
    ) then
      raise exception 'month_closed' using errcode='22023';
    end if;
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid() and active;

  insert into file_mov.finance_ledger_entries (
    booking_id,
    branch_id,
    finance_type,
    finance_non_inhouse_reason,
    outer_finance_bank,
    outer_finance_roi,
    finance_case_comments,
    finance_type_recorded_at,
    finance_type_recorded_by,
    finance_type_recorded_by_name,
    updated_by,
    updated_by_name,
    updated_at
  ) values (
    b.id,
    b.branch_id,
    v_type,
    v_reason,
    v_bank,
    v_roi,
    v_comments,
    now(),
    auth.uid(),
    v_actor_name,
    auth.uid(),
    v_actor_name,
    now()
  )
  on conflict (booking_id) do update set
    finance_type = excluded.finance_type,
    finance_non_inhouse_reason = excluded.finance_non_inhouse_reason,
    outer_finance_bank = excluded.outer_finance_bank,
    outer_finance_roi = excluded.outer_finance_roi,
    finance_case_comments = excluded.finance_case_comments,
    finance_type_recorded_at = now(),
    finance_type_recorded_by = auth.uid(),
    finance_type_recorded_by_name = v_actor_name,
    updated_by = auth.uid(),
    updated_by_name = v_actor_name,
    updated_at = now();

  -- Mirror non-sensitive classification to sales_submissions for SO/TL/SM/Cashier awareness
  update file_mov.sales_submissions set
    finance_type = v_type,
    outer_finance_bank = v_bank
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
  values (
    b.branch_id,
    auth.uid(),
    'finance.deal_type_saved',
    b.id,
    v_type || coalesce(' · ' || v_bank, '') || coalesce(' · ' || v_reason, '')
  );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, b.id);
  return b.id;
end $$;

-- Update payment_receipt lock & storage insert to permit SO chunks in draft / sm_review / allocated / bo_review
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
begin
  if auth.uid() is null or not file_mov_private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar', 'pan') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or m.role in ('TL','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'sm_review', 'allocated', 'bo_review'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan'))
        or (b.deleted_at is null and b.state <> 'archived' and d.kind = 'vehicle_change_letter' and ((m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id) or m.role in ('TL', 'Admin')))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'sm_review', 'allocated', 'bo_review') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'cashier_receipt' and b.deleted_at is null and b.state <> 'archived' and m.role in ('Cashier', 'Admin'))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

-- Expand SO multi-chunk customer payments across sm_review / allocated / bo_review + neft_rtgs method
create or replace function file_mov.record_booking_payment(
  p_operation uuid,
  p_booking uuid,
  p_amount numeric,
  p_method text,
  p_reference text default '',
  p_proof_document uuid default null,
  p_payment_type text default 'booking_advance'
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_method text;
  v_ref text;
  v_type text;
  v_id uuid;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount' using errcode='22023'; end if;

  v_method := lower(btrim(coalesce(p_method, '')));
  if v_method not in ('card', 'upi', 'cheque', 'cash', 'neft_rtgs') then
    raise exception 'invalid_payment_method' using errcode='22023';
  end if;

  v_ref := coalesce(btrim(p_reference), '');
  if length(v_ref) > 100 then raise exception 'invalid_reference' using errcode='22023'; end if;

  v_type := lower(btrim(coalesce(p_payment_type, 'booking_advance')));
  if v_type not in ('booking_advance', 'balance_payment', 'margin_money', 'accessories') then
    raise exception 'invalid_payment_type' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_booking_payment',
    'booking', p_booking,
    'amount', p_amount,
    'method', v_method,
    'reference', v_ref,
    'proof_document', p_proof_document,
    'payment_type', v_type
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null or b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
      (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id and (
        (v_type = 'booking_advance' and b.state = 'draft') or
        (v_type in ('balance_payment', 'margin_money') and b.state in ('sm_review', 'allocated', 'bo_review'))
      ))
      or m.role='Cashier'
    ) for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_proof_document is not null then
    perform 1 from file_mov.booking_documents
      where id=p_proof_document and booking_id=b.id and status='ready' and kind='payment_receipt';
    if not found then raise exception 'invalid_proof_document' using errcode='22023'; end if;
  end if;

  insert into file_mov.booking_payments(
    booking_id,
    branch_id,
    payment_type,
    amount,
    payment_method,
    reference_no,
    proof_document_id,
    created_by
  ) values (
    b.id,
    b.branch_id,
    v_type,
    p_amount,
    v_method,
    v_ref,
    p_proof_document,
    auth.uid()
  ) returning id into v_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(b.branch_id, auth.uid(), 'cashier.payment_recorded', v_id, v_method || ':' || p_amount::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

-- Update Finance DO submission: MUST start in pending_verification and go through Cashier Official Receipt verification
create or replace function file_mov.record_finance_disbursement_receipt(
  p_operation uuid,
  p_booking uuid,
  p_amount numeric,
  p_method text,
  p_reference text,
  p_receipt_no text default null,
  p_proof_document uuid default null,
  p_forward_immediately boolean default false,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_saved file_mov_private.command_results;
  v_req jsonb;
  v_method text;
  v_ref text;
  v_notes text;
  v_id uuid;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode='22023';
  end if;

  v_method := lower(btrim(coalesce(p_method, '')));
  if v_method not in ('finance_do', 'neft_rtgs', 'cheque', 'upi', 'card', 'cash') then
    raise exception 'invalid_payment_method' using errcode='22023';
  end if;

  v_ref := nullif(btrim(coalesce(p_reference, '')), '');
  if v_ref is null or length(v_ref) > 100 then
    raise exception 'invalid_reference' using errcode='22023';
  end if;

  v_notes := nullif(btrim(coalesce(p_notes, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'record_finance_disbursement_receipt',
    'booking', p_booking,
    'amount', p_amount,
    'method', v_method,
    'reference', v_ref,
    'proof', p_proof_document,
    'notes', v_notes
  );
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'booking_not_found' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Finance', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_proof_document is not null then
    perform 1 from file_mov.booking_documents
      where id=p_proof_document and booking_id=b.id and status='ready' and kind='payment_receipt';
    if not found then raise exception 'invalid_proof_document' using errcode='22023'; end if;
  end if;

  insert into file_mov.booking_payments(
    booking_id,
    branch_id,
    payment_type,
    amount,
    payment_method,
    reference_no,
    proof_document_id,
    status,
    receipt_no,
    receipt_document_id,
    created_by,
    finance_notes
  ) values (
    b.id,
    b.branch_id,
    'loan_disbursement',
    p_amount,
    v_method,
    v_ref,
    p_proof_document,
    'pending_verification',
    null,
    null,
    auth.uid(),
    v_notes
  ) returning id into v_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
  values(b.branch_id, auth.uid(), 'finance.do_triggered_to_cashier', v_id, v_ref || ' · ' || p_amount::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, v_id);
  return v_id;
end $$;


-- ===== Migration: supabase/migrations/20261222000800_vehicle_change_blocks_new_vehicle_only.sql =====
-- Ensure approving a Vehicle Change clears any prior 2nd choice and Stock Block trigger/VIN
-- so only the newly approved vehicle is blocked in the Stock Blocking Application.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.decide_vehicle_change(
  p_operation uuid,
  p_request_id uuid,
  p_decision text,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  v_req file_mov.vehicle_change_requests;
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req_json jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_decision text := lower(btrim(coalesce(p_decision, '')));
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_new_data jsonb;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_decision not in ('approved', 'rejected') then
    raise exception 'invalid_decision' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req_json := jsonb_build_object('command', 'decide_vehicle_change', 'id', p_request_id, 'decision', v_decision, 'notes', v_notes);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req_json then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.booking_id;
  end if;

  select * into v_req from file_mov.vehicle_change_requests where id = p_request_id for update;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into b from file_mov.bookings where id = v_req.booking_id for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid()
      and m.branch_id=b.branch_id
      and m.team_id=b.team_id
      and m.role='TL'
      and m.active and s.active
    for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if v_req.status <> 'pending' then
    return v_req.id;
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  update file_mov.vehicle_change_requests set
    status = v_decision,
    reviewed_by = auth.uid(),
    reviewed_by_name = actor_name,
    reviewed_at = now(),
    review_notes = v_notes
  where id = v_req.id;

  if v_decision = 'approved' then
    v_new_data := coalesce(b.data, '{}'::jsonb)
      || jsonb_build_object(
        'model', v_req.new_model,
        'suffix_1', v_req.new_suffix,
        'colour_1', v_req.new_colour
      );
    if v_req.new_interior <> '' then
      v_new_data := v_new_data || jsonb_build_object('interior_colour', v_req.new_interior);
    end if;

    if coalesce(v_new_data->>'registration_same', 'no') = 'yes' then
      v_new_data := v_new_data || jsonb_build_object(
        'registration_model', v_req.new_model,
        'registration_suffix', v_req.new_suffix,
        'registration_colour', v_req.new_colour
      );
    end if;

    -- Clear any previous VIN allocation and prior 2nd choice so only the newly approved vehicle is blocked
    v_new_data := v_new_data - 'allocation_ref' - 'engine_no' - 'model_2' - 'suffix_2' - 'colour_2';

    v_next_state := case when b.state = 'allocated' then 'sm_review' else b.state end;

    update file_mov.bookings set
      state = v_next_state,
      data = v_new_data,
      revision = revision + 1,
      updated_at = now()
    where id = b.id returning * into b;

    insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
      values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

    select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
    if found then
      update file_mov.sales_submissions set
        allocation_ref = null,
        engine_no = null,
        stock_blocked_at = null,
        stock_block_ref = null,
        tl_block_triggered_at = null,
        tl_block_triggered_by = null,
        tl_block_trigger_ref = null,
        tl_second_choice_model = null,
        tl_second_choice_suffix = null,
        tl_second_choice_colour = null
      where booking_id = b.id;
    end if;

    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'tl.vehicle_change_approved', b.id, b.revision, v_req.prev_model || ' -> ' || v_req.new_model || ' (' || v_req.new_suffix || ')');
  else
    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'tl.vehicle_change_rejected', b.id, b.revision, coalesce(v_notes, 'Rejected by Team Leader'));
  end if;

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req_json, v_req.id);
  return v_req.id;
end $$;

alter function file_mov.decide_vehicle_change(uuid, uuid, text, text) owner to filesdigi_commands;
revoke all on function file_mov.decide_vehicle_change(uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.decide_vehicle_change(uuid, uuid, text, text) to authenticated;

-- Backfill: ensure bookings with already-approved vehicle changes do not retain stale 2nd choice values
update file_mov.sales_submissions s
set
  tl_second_choice_model = null,
  tl_second_choice_suffix = null,
  tl_second_choice_colour = null
where exists (
  select 1 from file_mov.vehicle_change_requests v
  where v.booking_id = s.booking_id
    and v.status = 'approved'
);

update file_mov.bookings b
set data = b.data - 'model_2' - 'suffix_2' - 'colour_2'
where exists (
  select 1 from file_mov.vehicle_change_requests v
  where v.booking_id = b.id
    and v.status = 'approved'
)
and (b.data ? 'model_2' or b.data ? 'suffix_2' or b.data ? 'colour_2');

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261222000900_so_sm_registration_two_stage.sql =====
-- Migration: 20261222000900_so_sm_registration_two_stage.sql
-- Two-stage Customer Registration & Customer Ledger (Side 1 & Side 2) workflow:
--   1. Adds 'customer_photo' document kind + 'image/png' support for Customer Photo uploads.
--   2. Adds registration_stage1_data / registration_stage2_data & tracking columns on file_mov.sales_submissions.
--   3. Adds save_registration_stage1 & save_registration_stage2 RPCs (editable by SO owner & Sales Manager).

grant create on schema file_mov, file_mov_private to filesdigi_commands;

alter table file_mov.booking_documents
  drop constraint if exists booking_documents_kind_check;

alter table file_mov.booking_documents
  add constraint booking_documents_kind_check check (
    kind = any (array[
      'aadhaar'::text, 'pan'::text, 'customer_photo'::text,
      'form20'::text, 'form21'::text, 'form22'::text, 'form34'::text,
      'disclaimer'::text, 'vahan_ack'::text, 'payment_receipt'::text, 'cashier_receipt'::text,
      'vehicle_change_letter'::text,
      'insurance_policy'::text, 'vehicle_invoice'::text, 'road_tax_receipt'::text,
      'fastag_document'::text, 'accessories_bill'::text, 'rto_rc_copy'::text,
      'gate_pass'::text, 'delivery_acknowledgment'::text
    ])
  );

alter table file_mov.booking_documents
  drop constraint if exists booking_documents_mime_type_check;

alter table file_mov.booking_documents
  add constraint booking_documents_mime_type_check check (
    mime_type in ('application/pdf', 'image/jpeg', 'image/png')
  );

update storage.buckets
set allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png']
where id = 'booking-documents';

alter table file_mov.sales_submissions
  add column if not exists registration_stage1_data jsonb,
  add column if not exists registration_stage1_saved_at timestamptz,
  add column if not exists registration_stage1_saved_by uuid references file_mov.staff(id),
  add column if not exists registration_stage1_saved_by_name text,
  add column if not exists registration_stage2_data jsonb,
  add column if not exists registration_stage2_saved_at timestamptz,
  add column if not exists registration_stage2_saved_by uuid references file_mov.staff(id),
  add column if not exists registration_stage2_saved_by_name text,
  add column if not exists registration_edited_by_sm_at timestamptz,
  add column if not exists registration_edited_by_sm_by uuid references file_mov.staff(id),
  add column if not exists registration_edited_by_sm_name text;

-- Update document lock & storage insert policy to allow 'customer_photo' for owning SO / SM / Admin
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
begin
  if auth.uid() is null or not file_mov_private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar', 'pan') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'customer_photo' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or m.role in ('SM','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('sm_review', 'allocated', 'bo_review') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or m.role in ('TL','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'sm_review', 'allocated', 'bo_review'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan'))
        or (b.state in ('sm_review', 'allocated', 'bo_review') and d.kind = 'customer_photo' and ((b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id) or m.role in ('SM', 'Admin')))
        or (b.deleted_at is null and b.state <> 'archived' and d.kind = 'vehicle_change_letter' and ((m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id) or m.role in ('TL', 'Admin')))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'sm_review', 'allocated', 'bo_review') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'cashier_receipt' and b.deleted_at is null and b.state <> 'archived' and m.role in ('Cashier', 'Admin'))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

-- Stage 1 RPC: Registration to Insurance + Nominee + Delivery Date/Time + Mandatory Docs Check
create or replace function file_mov.save_registration_stage1(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  v_fin_type text;
  v_unlocked boolean := false;
  v_cust_name text := btrim(coalesce(p_payload->>'customer_name', ''));
  v_rel_desig text := btrim(coalesce(p_payload->>'relation_designation', ''));
  v_rto text := btrim(coalesce(p_payload->>'rto_name', ''));
  v_perm_addr text := btrim(coalesce(p_payload->>'permanent_address', ''));
  v_perm_pin text := btrim(coalesce(p_payload->>'permanent_pin', ''));
  v_temp_same boolean := coalesce((p_payload->>'temporary_same_as_permanent')::boolean, false);
  v_temp_addr text := btrim(coalesce(p_payload->>'temporary_address', ''));
  v_temp_pin text := btrim(coalesce(p_payload->>'temporary_pin', ''));
  v_model text := btrim(coalesce(p_payload->>'model', ''));
  v_suffix text := btrim(coalesce(p_payload->>'suffix', ''));
  v_colour text := btrim(coalesce(p_payload->>'colour', ''));
  v_mob_aadhaar text := btrim(coalesce(p_payload->>'mobile_aadhaar', ''));
  v_mob_fastag text := btrim(coalesce(p_payload->>'mobile_fastag', ''));
  v_email text := btrim(coalesce(p_payload->>'email', ''));
  v_pan text := upper(btrim(coalesce(p_payload->>'pan_no', '')));
  v_fin_source text := lower(btrim(coalesce(p_payload->>'finance_source', 'customer')));
  v_hypo text := btrim(coalesce(p_payload->>'hypothecation', ''));
  v_ins_provider text := lower(btrim(coalesce(p_payload->>'insurance_provider', 'nippon')));
  v_ins_usage text := lower(btrim(coalesce(p_payload->>'insurance_usage', 'private')));
  v_ncb text := lower(btrim(coalesce(p_payload->>'insurance_ncb', 'no')));
  v_ncb_pct text := btrim(coalesce(p_payload->>'insurance_ncb_pct', ''));
  v_ins_sr text := btrim(coalesce(p_payload->>'insurance_special_request', ''));
  v_dl text := upper(btrim(coalesce(p_payload->>'driving_licence_no', '')));
  v_nom_name text := btrim(coalesce(p_payload->>'nominee_name', ''));
  v_nom_age text := btrim(coalesce(p_payload->>'nominee_age', ''));
  v_nom_rel text := btrim(coalesce(p_payload->>'nominee_relation', ''));
  v_del_date text := btrim(coalesce(p_payload->>'delivery_date', ''));
  v_del_time text := btrim(coalesce(p_payload->>'delivery_time', ''));
  v_photo_doc_id uuid;
  v_aadhaar_ok boolean;
  v_pan_ok boolean;
  v_stage1 jsonb;
  v_data jsonb;
  v_reg_same text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage1', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.booking_id;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and ((m.role in ('SM', 'Admin')) or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid()))
  order by case m.role when 'SM' then 1 when 'Admin' then 2 else 3 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found then
    raise exception 'submission_missing' using errcode='22023';
  end if;

  -- Verify unlock rule: In-House Finance requires verified Bank DO; Cash/Outer requires verified Part Payment/Margin Money
  v_fin_type := coalesce(sub.finance_type, '');
  if v_fin_type = 'in_house' then
    select exists(
      select 1 from file_mov.booking_payments p
      where p.booking_id = b.id
        and p.payment_type = 'loan_disbursement'
        and p.status = 'verified'
        and p.receipt_document_id is not null
    ) into v_unlocked;
  else
    select exists(
      select 1 from file_mov.booking_payments p
      where p.booking_id = b.id
        and p.payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
        and p.status = 'verified'
        and p.receipt_document_id is not null
    ) into v_unlocked;
  end if;
  if not v_unlocked then
    raise exception 'registration_payment_required' using errcode='22023';
  end if;

  -- Check mandatory docs: Aadhaar, PAN, and Customer Photo
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='pan' and d.status='ready') into v_pan_ok;
  select d.id into v_photo_doc_id
  from file_mov.booking_documents d
  where d.booking_id=b.id and d.kind='customer_photo' and d.status='ready'
  order by d.version desc
  limit 1;

  if not v_aadhaar_ok or not v_pan_ok or v_photo_doc_id is null then
    raise exception 'mandatory_registration_docs_missing' using errcode='22023';
  end if;

  -- Normalize temporary address if same as permanent
  if v_temp_same then
    v_temp_addr := v_perm_addr;
    v_temp_pin := v_perm_pin;
  end if;

  -- Field validations
  if v_cust_name = '' or v_rto = '' or v_perm_addr = '' or v_perm_pin !~ '^\d{6}$' then
    raise exception 'registration_identity_required' using errcode='22023';
  end if;
  if v_temp_pin <> '' and v_temp_pin !~ '^\d{6}$' then
    raise exception 'invalid_temp_pin' using errcode='22023';
  end if;
  if v_mob_aadhaar = '' or v_email = '' or v_pan = '' then
    raise exception 'contact_pan_required' using errcode='22023';
  end if;
  if v_fin_source not in ('dlr_dsa', 'customer') then
    raise exception 'invalid_finance_source' using errcode='22023';
  end if;
  if v_ins_provider not in ('nippon', 'direct') or v_ins_usage not in ('private', 'taxi') or v_ncb not in ('yes', 'no') then
    raise exception 'invalid_insurance_selection' using errcode='22023';
  end if;
  if v_nom_name = '' or v_nom_rel = '' then
    raise exception 'nominee_required' using errcode='22023';
  end if;
  if v_del_date !~ '^\d{4}-\d{2}-\d{2}$' or v_del_time = '' then
    raise exception 'delivery_datetime_required' using errcode='22023';
  end if;
  perform v_del_date::date;

  if v_model = '' then v_model := coalesce(b.data->>'model', ''); end if;
  if v_suffix = '' then v_suffix := coalesce(b.data->>'suffix_1', ''); end if;
  if v_colour = '' then v_colour := coalesce(b.data->>'colour_1', ''); end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  v_stage1 := jsonb_build_object(
    'customer_name', left(v_cust_name, 200),
    'relation_designation', left(v_rel_desig, 200),
    'rto_name', left(v_rto, 120),
    'permanent_address', left(v_perm_addr, 2000),
    'permanent_pin', v_perm_pin,
    'temporary_same_as_permanent', v_temp_same,
    'temporary_address', left(v_temp_addr, 2000),
    'temporary_pin', v_temp_pin,
    'model', left(v_model, 120),
    'suffix', left(v_suffix, 120),
    'colour', left(v_colour, 120),
    'mobile_aadhaar', left(v_mob_aadhaar, 30),
    'mobile_fastag', left(coalesce(nullif(v_mob_fastag, ''), v_mob_aadhaar), 30),
    'email', left(v_email, 200),
    'pan_no', left(v_pan, 20),
    'finance_source', v_fin_source,
    'hypothecation', left(v_hypo, 240),
    'insurance_provider', v_ins_provider,
    'insurance_usage', v_ins_usage,
    'insurance_ncb', v_ncb,
    'insurance_ncb_pct', left(v_ncb_pct, 10),
    'insurance_special_request', left(v_ins_sr, 300),
    'driving_licence_no', left(v_dl, 40),
    'nominee_name', left(v_nom_name, 160),
    'nominee_age', left(v_nom_age, 10),
    'nominee_relation', left(v_nom_rel, 80),
    'delivery_date', v_del_date,
    'delivery_time', left(v_del_time, 30),
    'customer_photo_document_id', v_photo_doc_id::text
  );

  -- Mirror compatible fields back onto bookings.data cleanly
  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object(
    'registration_name', left(v_cust_name, 200),
    'registration_address', left(v_perm_addr, 2000),
    'registration_pin', v_perm_pin,
    'registration_model', left(v_model, 200),
    'registration_suffix', left(v_suffix, 200),
    'registration_colour', left(v_colour, 200),
    'mobile', left(v_mob_aadhaar, 200),
    'email', left(v_email, 200),
    'nominee_name', left(v_nom_name, 200),
    'nominee_relation', left(v_nom_rel, 200)
  );
  if v_hypo <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo, 200));
  end if;

  v_reg_same := case
    when coalesce(v_data->>'registration_name','') = coalesce(v_data->>'customer_name','')
      and coalesce(v_data->>'registration_address','') = coalesce(v_data->>'communication_address','')
      and coalesce(v_data->>'registration_pin','') = coalesce(v_data->>'pin','')
      and coalesce(v_data->>'registration_model','') = coalesce(v_data->>'model','')
      and coalesce(v_data->>'registration_suffix','') = coalesce(v_data->>'suffix_1','')
      and coalesce(v_data->>'registration_colour','') = coalesce(v_data->>'colour_1','')
    then 'yes' else 'no'
  end;
  v_data := v_data || jsonb_build_object('registration_same', v_reg_same);

  update file_mov.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    registration_stage1_data = v_stage1,
    registration_stage1_saved_at = v_now,
    registration_stage1_saved_by = auth.uid(),
    registration_stage1_saved_by_name = actor_name,
    tl_confirmed_delivery_date = v_del_date::date,
    registration_edited_by_sm_at = case when caller_role in ('SM', 'Admin') then v_now else registration_edited_by_sm_at end,
    registration_edited_by_sm_by = case when caller_role in ('SM', 'Admin') then auth.uid() else registration_edited_by_sm_by end,
    registration_edited_by_sm_name = case when caller_role in ('SM', 'Admin') then actor_name else registration_edited_by_sm_name end
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage1_saved', b.id, b.revision, v_rto || ' · Delivery ' || v_del_date || ' ' || v_del_time);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
exception
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'invalid_delivery_date' using errcode='22023';
end $$;

-- Stage 2 RPC: Customer Ledger (Side 2 Prices, Discounts E, Provisional Approval, Complimentary VAS)
create or replace function file_mov.save_registration_stage2(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  n_ex_showroom numeric := greatest(0, coalesce((p_payload->>'ex_showroom')::numeric, 0));
  n_tcs numeric := greatest(0, coalesce((p_payload->>'tcs')::numeric, 0));
  n_insurance numeric := greatest(0, coalesce((p_payload->>'insurance')::numeric, 0));
  n_road_tax numeric := greatest(0, coalesce((p_payload->>'road_tax')::numeric, 0));
  n_ext_warranty numeric := greatest(0, coalesce((p_payload->>'extended_warranty')::numeric, 0));
  n_smiles numeric := greatest(0, coalesce((p_payload->>'smiles')::numeric, 0));
  n_rto_fees numeric := greatest(0, coalesce((p_payload->>'rto_fees')::numeric, 0));
  n_fastag numeric := greatest(0, coalesce((p_payload->>'fastag')::numeric, 0));
  n_vtd numeric := greatest(0, coalesce((p_payload->>'vtd')::numeric, 0));
  n_basic_acc numeric := greatest(0, coalesce((p_payload->>'basic_acc')::numeric, 0));
  n_temp_fee numeric := greatest(0, coalesce((p_payload->>'temp_fee')::numeric, 0));
  n_total_a numeric;
  n_discounts_e numeric := greatest(0, coalesce((p_payload->>'discounts_e')::numeric, 0));
  n_add_discount numeric := greatest(0, coalesce((p_payload->>'additional_discount')::numeric, 0));
  v_existing_cust text := lower(btrim(coalesce(p_payload->>'existing_customer', 'no')));
  v_no_of_veh text := btrim(coalesce(p_payload->>'no_of_vehicle', ''));
  v_source text := btrim(coalesce(p_payload->>'source_of_enquiry', ''));
  v_referred_by text := btrim(coalesce(p_payload->>'referred_by', ''));
  v_taxi_pvt text := btrim(coalesce(p_payload->>'taxi_pvt', ''));
  v_remarks text := btrim(coalesce(p_payload->>'other_remarks', ''));
  v_comp_items jsonb := coalesce(p_payload->'complimentary_items', '[]'::jsonb);
  v_stage2 jsonb;
  v_data jsonb;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage2', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.booking_id;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and ((m.role in ('SM', 'Admin')) or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid()))
  order by case m.role when 'SM' then 1 when 'Admin' then 2 else 3 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null then
    raise exception 'stage1_required' using errcode='22023';
  end if;

  if n_ex_showroom <= 0 then
    raise exception 'ex_showroom_required' using errcode='22023';
  end if;
  if v_existing_cust not in ('yes', 'no') then
    v_existing_cust := 'no';
  end if;
  if jsonb_typeof(v_comp_items) <> 'array' then
    v_comp_items := '[]'::jsonb;
  end if;

  n_total_a := n_ex_showroom + n_tcs + n_insurance + n_road_tax + n_ext_warranty + n_smiles + n_rto_fees + n_fastag + n_vtd + n_basic_acc + n_temp_fee;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  v_stage2 := jsonb_build_object(
    'ex_showroom', n_ex_showroom,
    'tcs', n_tcs,
    'insurance', n_insurance,
    'road_tax', n_road_tax,
    'extended_warranty', n_ext_warranty,
    'smiles', n_smiles,
    'rto_fees', n_rto_fees,
    'fastag', n_fastag,
    'vtd', n_vtd,
    'basic_acc', n_basic_acc,
    'temp_fee', n_temp_fee,
    'total_a', n_total_a,
    'discounts_e', n_discounts_e,
    'existing_customer', v_existing_cust,
    'no_of_vehicle', left(v_no_of_veh, 40),
    'complimentary_items', v_comp_items,
    'additional_discount', n_add_discount,
    'source_of_enquiry', left(v_source, 160),
    'referred_by', left(v_referred_by, 160),
    'taxi_pvt', left(v_taxi_pvt, 40),
    'other_remarks', left(v_remarks, 2000)
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object('existing_customer', v_existing_cust);
  if v_remarks <> '' then
    v_data := v_data || jsonb_build_object('discount_notes', left(v_remarks, 2000));
  end if;

  update file_mov.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    registration_stage2_data = v_stage2,
    registration_stage2_saved_at = v_now,
    registration_stage2_saved_by = auth.uid(),
    registration_stage2_saved_by_name = actor_name,
    approved_discount = case when caller_role in ('SM', 'Admin') and sub.discount_verified_at is not null then n_discounts_e else approved_discount end,
    registration_edited_by_sm_at = case when caller_role in ('SM', 'Admin') then v_now else registration_edited_by_sm_at end,
    registration_edited_by_sm_by = case when caller_role in ('SM', 'Admin') then auth.uid() else registration_edited_by_sm_by end,
    registration_edited_by_sm_name = case when caller_role in ('SM', 'Admin') then actor_name else registration_edited_by_sm_name end
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage2_saved', b.id, b.revision, 'Total (A): Rs. ' || n_total_a::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov_private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov.save_registration_stage1(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function file_mov.save_registration_stage2(uuid, uuid, jsonb) owner to filesdigi_commands;

revoke all on function
  file_mov.save_registration_stage1(uuid, uuid, jsonb),
  file_mov.save_registration_stage2(uuid, uuid, jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  file_mov.save_registration_stage1(uuid, uuid, jsonb),
  file_mov.save_registration_stage2(uuid, uuid, jsonb)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;
notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261222001000_pipeline_receipt_consistency.sql =====
-- Enforce consistent Cashier Official Receipt check (receipt_no + receipt_document_id)
-- on SM discount verification and Stock Block match auto-transitions to bo_review.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.verify_discount_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_approved_discount numeric default 0,
  p_existing_customer boolean default false,
  p_remarks text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_disc numeric(12,2);
  v_rem text;
  v_new_data jsonb;
  v_has_balance boolean := false;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_disc := coalesce(p_approved_discount, 0);
  if v_disc < 0 then
    raise exception 'invalid_discount' using errcode='22023';
  end if;
  v_rem := nullif(btrim(coalesce(p_remarks, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_discount_sm',
    'booking', p_booking,
    'revision', p_revision,
    'discount', v_disc,
    'existing', coalesce(p_existing_customer, false),
    'remarks', v_rem
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'sm_review' then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null or handoff.tl_checked_at is null then
    raise exception 'tl_approval_required' using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = b.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_no is not null
      and receipt_document_id is not null
  ) into v_has_balance;

  v_next_state := b.state;
  if b.state = 'sm_review' and handoff.allocation_ref is not null then
    v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
  end if;

  v_new_data := jsonb_set(
    coalesce(b.data, '{}'::jsonb),
    '{existing_customer}',
    to_jsonb(case when coalesce(p_existing_customer, false) then 'yes' else 'no' end)
  );

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = b.id returning * into b;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id) values(b.id, b.branch_id) on conflict(booking_id) do nothing;
  end if;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    approved_discount = v_disc,
    discount_verified_at = now(),
    discount_verified_by = auth.uid(),
    discount_verifier_name = actor_name,
    discount_remarks = v_rem,
    sm_approved_at = now(),
    sm_approved_by = auth.uid(),
    sm_approver_name = actor_name
  where booking_id = b.id;

  insert into file_mov.finance_ledger_entries(booking_id, branch_id, dealer_discount, updated_by, updated_by_name)
  values(b.id, b.branch_id, v_disc, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    dealer_discount = case
      when file_mov.finance_ledger_entries.month_closed_ym is null then excluded.dealer_discount
      else file_mov.finance_ledger_entries.dealer_discount
    end,
    updated_at = now();

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.discount_verified_by_sm', b.id, b.revision, 'Discount Rs. ' || v_disc::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov_private.apply_stock_block_internal(
  p_branch uuid,
  p_order_id text,
  p_vin text,
  p_engine_no text,
  p_model text,
  p_suffix text,
  p_colour text,
  p_block_ref text,
  p_event_type text,
  p_external_event_id text,
  p_actor uuid,
  p_actor_name text,
  p_source text,
  p_raw_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_norm_order text;
  v_match_count integer := 0;
  v_booking file_mov.bookings;
  v_sub file_mov.sales_submissions;
  v_event_id uuid;
  v_vin text;
  v_eng text;
  v_blk text;
  v_has_balance boolean := false;
  v_next_state text;
begin
  v_norm_order := upper(regexp_replace(btrim(coalesce(p_order_id, '')), '\s+', '', 'g'));
  if v_norm_order = '' then
    raise exception 'order_id_required' using errcode = '22023';
  end if;

  if p_external_event_id is not null then
    select id, match_status, booking_id into v_event_id, v_next_state, v_booking.id
    from file_mov.stock_block_events
    where branch_id = p_branch and external_event_id = p_external_event_id;
    if found then
      return jsonb_build_object('event_id', v_event_id, 'match_status', v_next_state, 'booking_id', v_booking.id, 'deduped', true);
    end if;
  end if;

  v_vin := nullif(upper(regexp_replace(btrim(coalesce(p_vin, '')), '\s+', '', 'g')), '');
  v_eng := nullif(upper(btrim(coalesce(p_engine_no, ''))), '');
  v_blk := nullif(btrim(coalesce(p_block_ref, '')), '');

  if p_event_type in ('blocked', 'reallotted') and (v_vin is null or length(v_vin) < 4) then
    raise exception 'vin_required' using errcode = '22023';
  end if;

  select count(*) into v_match_count
  from file_mov.bookings b
  where b.branch_id = p_branch
    and b.deleted_at is null
    and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order;

  if v_match_count = 0 then
    insert into file_mov.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, null, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'unmatched_order_id', coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'unmatched_order_id', 'booking_id', null);
  elsif v_match_count > 1 then
    insert into file_mov.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, null, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'ambiguous_order_id', coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'ambiguous_order_id', 'booking_id', null);
  end if;

  select * into v_booking
  from file_mov.bookings b
  where b.branch_id = p_branch
    and b.deleted_at is null
    and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order
  for update;

  if p_event_type = 'released' then
    insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(v_booking.id, v_booking.revision, v_booking.data, coalesce(p_actor, v_booking.so_id), coalesce(nullif(p_actor_name, ''), 'Stock Blocking Sync'), v_booking.form_version)
    on conflict (booking_id, revision) do nothing;

    insert into file_mov.sales_submissions(booking_id, file_revision, sent_by)
    values(v_booking.id, v_booking.revision, coalesce(p_actor, v_booking.so_id))
    on conflict (booking_id) do nothing;

    update file_mov.sales_submissions set
      allocation_ref = null,
      engine_no = null,
      stock_block_ref = null,
      stock_blocked_at = null,
      stock_block_source = null
    where booking_id = v_booking.id;

    insert into file_mov.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, resolved_by, resolved_at, raw_payload
    ) values (
      p_branch, v_booking.id, p_external_event_id, btrim(p_order_id), 'released', v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'released', p_actor, now(), coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(p_branch, coalesce(p_actor, v_booking.so_id), 'stock_block.released', v_booking.id, v_booking.revision, btrim(p_order_id));

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'released', 'booking_id', v_booking.id);
  end if;

  select * into v_sub from file_mov.sales_submissions where booking_id = v_booking.id for update;

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = v_booking.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_no is not null
      and receipt_document_id is not null
  ) into v_has_balance;

  v_next_state := v_booking.state;
  if v_booking.state = 'sm_review' and v_sub.tl_approved_at is not null and v_sub.discount_verified_at is not null then
    v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
  end if;

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now()
  where id = v_booking.id returning * into v_booking;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(v_booking.id, v_booking.revision, v_booking.data, coalesce(p_actor, v_booking.so_id), coalesce(nullif(p_actor_name, ''), 'Stock Blocking Sync'), v_booking.form_version);

  insert into file_mov.sales_submissions(booking_id, file_revision, sent_by)
  values(v_booking.id, v_booking.revision, coalesce(p_actor, v_booking.so_id))
  on conflict (booking_id) do nothing;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id)
    values(v_booking.id, v_booking.branch_id)
    on conflict(booking_id) do nothing;
  end if;

  update file_mov.sales_submissions set
    allocation_ref = v_vin,
    engine_no = coalesce(v_eng, engine_no),
    stock_block_ref = coalesce(v_blk, stock_block_ref),
    stock_blocked_at = now(),
    stock_block_source = p_source,
    allocated_at = coalesce(allocated_at, now()),
    allocated_by = coalesce(allocated_by, p_actor),
    allocator_name = coalesce(nullif(p_actor_name, ''), allocator_name, 'Stock Blocking App')
  where booking_id = v_booking.id;

  insert into file_mov.stock_block_events(
    branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
    model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, resolved_by, resolved_at, raw_payload
  ) values (
    p_branch, v_booking.id, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
    p_model, p_suffix, p_colour, v_blk, coalesce(nullif(p_actor_name, ''), 'Stock Blocking App'), now(), 'matched', p_actor, now(), coalesce(p_raw_payload, '{}'::jsonb)
  ) returning id into v_event_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(p_branch, coalesce(p_actor, v_booking.so_id), 'stock_block.matched', v_booking.id, v_booking.revision, btrim(p_order_id) || ' -> ' || v_vin);

  return jsonb_build_object('event_id', v_event_id, 'match_status', 'matched', 'booking_id', v_booking.id, 'state', v_next_state);
end $$;

alter function file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text) owner to filesdigi_commands;
alter function file_mov_private.apply_stock_block_internal(uuid, text, text, text, text, text, text, text, text, text, uuid, text, text, jsonb) owner to filesdigi_commands;

revoke all on function file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;
notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261222001100_registration_tl_sm_approval_handoff.sql =====
-- Migration: 20261222001100_registration_tl_sm_approval_handoff.sql
-- Registration Review & Approval Handoff:
--   1. Adds Send to TL -> TL Verify (with edits & optional comments) -> Send to SM tracking columns on sales_submissions.
--   2. Allows active same-team TL to edit Registration Stage 1 & Stage 2 and upload customer_photo during TL review.
--   3. Adds atomic RPCs: send_registration_to_tl, verify_registration_tl, send_registration_to_sm.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

alter table file_mov.sales_submissions
  add column if not exists registration_sent_to_tl_at timestamptz,
  add column if not exists registration_sent_to_tl_by uuid references file_mov.staff(id),
  add column if not exists registration_sent_to_tl_by_name text,
  add column if not exists registration_tl_verified_at timestamptz,
  add column if not exists registration_tl_verified_by uuid references file_mov.staff(id),
  add column if not exists registration_tl_verifier_name text,
  add column if not exists registration_tl_comments text,
  add column if not exists registration_sent_to_sm_at timestamptz,
  add column if not exists registration_sent_to_sm_by uuid references file_mov.staff(id),
  add column if not exists registration_sent_to_sm_by_name text;

create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
begin
  if auth.uid() is null or not file_mov_private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar', 'pan') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'customer_photo' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or (m.role='TL' and m.team_id=b.team_id)
        or m.role in ('SM','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('sm_review', 'allocated', 'bo_review') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or m.role in ('TL','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'sm_review', 'allocated', 'bo_review'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan'))
        or (b.state in ('sm_review', 'allocated', 'bo_review') and d.kind = 'customer_photo' and (
          (b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role = 'TL' and m.team_id = b.team_id)
          or m.role in ('SM', 'Admin')
        ))
        or (b.deleted_at is null and b.state <> 'archived' and d.kind = 'vehicle_change_letter' and ((m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id) or m.role in ('TL', 'Admin')))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'sm_review', 'allocated', 'bo_review') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'cashier_receipt' and b.deleted_at is null and b.state <> 'archived' and m.role in ('Cashier', 'Admin'))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

-- Allow active same-team TL to edit Stage 1 (without resetting TL review flags; SO re-edits reset pending review)
create or replace function file_mov.save_registration_stage1(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  v_fin_type text;
  v_unlocked boolean := false;
  v_cust_name text := btrim(coalesce(p_payload->>'customer_name', ''));
  v_rel_desig text := btrim(coalesce(p_payload->>'relation_designation', ''));
  v_rto text := btrim(coalesce(p_payload->>'rto_name', ''));
  v_perm_addr text := btrim(coalesce(p_payload->>'permanent_address', ''));
  v_perm_pin text := btrim(coalesce(p_payload->>'permanent_pin', ''));
  v_temp_same boolean := coalesce((p_payload->>'temporary_same_as_permanent')::boolean, false);
  v_temp_addr text := btrim(coalesce(p_payload->>'temporary_address', ''));
  v_temp_pin text := btrim(coalesce(p_payload->>'temporary_pin', ''));
  v_model text := btrim(coalesce(p_payload->>'model', ''));
  v_suffix text := btrim(coalesce(p_payload->>'suffix', ''));
  v_colour text := btrim(coalesce(p_payload->>'colour', ''));
  v_mob_aadhaar text := btrim(coalesce(p_payload->>'mobile_aadhaar', ''));
  v_mob_fastag text := btrim(coalesce(p_payload->>'mobile_fastag', ''));
  v_email text := btrim(coalesce(p_payload->>'email', ''));
  v_pan text := upper(btrim(coalesce(p_payload->>'pan_no', '')));
  v_fin_source text := lower(btrim(coalesce(p_payload->>'finance_source', 'customer')));
  v_hypo text := btrim(coalesce(p_payload->>'hypothecation', ''));
  v_ins_provider text := lower(btrim(coalesce(p_payload->>'insurance_provider', 'nippon')));
  v_ins_usage text := lower(btrim(coalesce(p_payload->>'insurance_usage', 'private')));
  v_ncb text := lower(btrim(coalesce(p_payload->>'insurance_ncb', 'no')));
  v_ncb_pct text := btrim(coalesce(p_payload->>'insurance_ncb_pct', ''));
  v_ins_sr text := btrim(coalesce(p_payload->>'insurance_special_request', ''));
  v_dl text := upper(btrim(coalesce(p_payload->>'driving_licence_no', '')));
  v_nom_name text := btrim(coalesce(p_payload->>'nominee_name', ''));
  v_nom_age text := btrim(coalesce(p_payload->>'nominee_age', ''));
  v_nom_rel text := btrim(coalesce(p_payload->>'nominee_relation', ''));
  v_del_date text := btrim(coalesce(p_payload->>'delivery_date', ''));
  v_del_time text := btrim(coalesce(p_payload->>'delivery_time', ''));
  v_photo_doc_id uuid;
  v_aadhaar_ok boolean;
  v_pan_ok boolean;
  v_stage1 jsonb;
  v_data jsonb;
  v_reg_same text;
  v_so_resets boolean := false;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage1', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role in ('SM', 'Admin'))
      or (m.role='TL' and m.team_id=b.team_id)
      or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
    )
  order by case m.role when 'SM' then 1 when 'TL' then 2 when 'Admin' then 3 else 4 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found then
    raise exception 'submission_missing' using errcode='22023';
  end if;

  v_fin_type := coalesce(sub.finance_type, '');
  if v_fin_type = 'in_house' then
    select exists(
      select 1 from file_mov.booking_payments p
      where p.booking_id = b.id
        and p.payment_type = 'loan_disbursement'
        and p.status = 'verified'
        and p.receipt_document_id is not null
    ) into v_unlocked;
  else
    select exists(
      select 1 from file_mov.booking_payments p
      where p.booking_id = b.id
        and p.payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
        and p.status = 'verified'
        and p.receipt_document_id is not null
    ) into v_unlocked;
  end if;
  if not v_unlocked then
    raise exception 'registration_payment_required' using errcode='22023';
  end if;

  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='pan' and d.status='ready') into v_pan_ok;
  select d.id into v_photo_doc_id
  from file_mov.booking_documents d
  where d.booking_id=b.id and d.kind='customer_photo' and d.status='ready'
  order by d.version desc
  limit 1;

  if not v_aadhaar_ok or not v_pan_ok or v_photo_doc_id is null then
    raise exception 'mandatory_registration_docs_missing' using errcode='22023';
  end if;

  if v_temp_same then
    v_temp_addr := v_perm_addr;
    v_temp_pin := v_perm_pin;
  end if;

  if v_cust_name = '' or v_rto = '' or v_perm_addr = '' or v_perm_pin !~ '^\d{6}$' then
    raise exception 'registration_identity_required' using errcode='22023';
  end if;
  if v_temp_pin <> '' and v_temp_pin !~ '^\d{6}$' then
    raise exception 'invalid_temp_pin' using errcode='22023';
  end if;
  if v_mob_aadhaar = '' or v_email = '' or v_pan = '' then
    raise exception 'contact_pan_required' using errcode='22023';
  end if;
  if v_fin_source not in ('dlr_dsa', 'customer') then
    raise exception 'invalid_finance_source' using errcode='22023';
  end if;
  if v_ins_provider not in ('nippon', 'direct') or v_ins_usage not in ('private', 'taxi') or v_ncb not in ('yes', 'no') then
    raise exception 'invalid_insurance_selection' using errcode='22023';
  end if;
  if v_nom_name = '' or v_nom_rel = '' then
    raise exception 'nominee_required' using errcode='22023';
  end if;
  if v_del_date !~ '^\d{4}-\d{2}-\d{2}$' or v_del_time = '' then
    raise exception 'delivery_datetime_required' using errcode='22023';
  end if;
  perform v_del_date::date;

  if v_model = '' then v_model := coalesce(b.data->>'model', ''); end if;
  if v_suffix = '' then v_suffix := coalesce(b.data->>'suffix_1', ''); end if;
  if v_colour = '' then v_colour := coalesce(b.data->>'colour_1', ''); end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  v_stage1 := jsonb_build_object(
    'customer_name', left(v_cust_name, 200),
    'relation_designation', left(v_rel_desig, 200),
    'rto_name', left(v_rto, 120),
    'permanent_address', left(v_perm_addr, 2000),
    'permanent_pin', v_perm_pin,
    'temporary_same_as_permanent', v_temp_same,
    'temporary_address', left(v_temp_addr, 2000),
    'temporary_pin', v_temp_pin,
    'model', left(v_model, 120),
    'suffix', left(v_suffix, 120),
    'colour', left(v_colour, 120),
    'mobile_aadhaar', left(v_mob_aadhaar, 30),
    'mobile_fastag', left(coalesce(nullif(v_mob_fastag, ''), v_mob_aadhaar), 30),
    'email', left(v_email, 200),
    'pan_no', left(v_pan, 20),
    'finance_source', v_fin_source,
    'hypothecation', left(v_hypo, 240),
    'insurance_provider', v_ins_provider,
    'insurance_usage', v_ins_usage,
    'insurance_ncb', v_ncb,
    'insurance_ncb_pct', left(v_ncb_pct, 10),
    'insurance_special_request', left(v_ins_sr, 300),
    'driving_licence_no', left(v_dl, 40),
    'nominee_name', left(v_nom_name, 160),
    'nominee_age', left(v_nom_age, 10),
    'nominee_relation', left(v_nom_rel, 80),
    'delivery_date', v_del_date,
    'delivery_time', left(v_del_time, 30),
    'customer_photo_document_id', v_photo_doc_id::text
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object(
    'registration_name', left(v_cust_name, 200),
    'registration_address', left(v_perm_addr, 2000),
    'registration_pin', v_perm_pin,
    'registration_model', left(v_model, 200),
    'registration_suffix', left(v_suffix, 200),
    'registration_colour', left(v_colour, 200),
    'mobile', left(v_mob_aadhaar, 200),
    'email', left(v_email, 200),
    'nominee_name', left(v_nom_name, 200),
    'nominee_relation', left(v_nom_rel, 200)
  );
  if v_hypo <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo, 200));
  end if;

  v_reg_same := case
    when coalesce(v_data->>'registration_name','') = coalesce(v_data->>'customer_name','')
      and coalesce(v_data->>'registration_address','') = coalesce(v_data->>'communication_address','')
      and coalesce(v_data->>'registration_pin','') = coalesce(v_data->>'pin','')
      and coalesce(v_data->>'registration_model','') = coalesce(v_data->>'model','')
      and coalesce(v_data->>'registration_suffix','') = coalesce(v_data->>'suffix_1','')
      and coalesce(v_data->>'registration_colour','') = coalesce(v_data->>'colour_1','')
    then 'yes' else 'no'
  end;
  v_data := v_data || jsonb_build_object('registration_same', v_reg_same);

  update file_mov.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update file_mov.sales_submissions set
    registration_stage1_data = v_stage1,
    registration_stage1_saved_at = v_now,
    registration_stage1_saved_by = auth.uid(),
    registration_stage1_saved_by_name = actor_name,
    tl_confirmed_delivery_date = v_del_date::date,
    registration_edited_by_sm_at = case when caller_role in ('SM', 'Admin') then v_now else registration_edited_by_sm_at end,
    registration_edited_by_sm_by = case when caller_role in ('SM', 'Admin') then auth.uid() else registration_edited_by_sm_by end,
    registration_edited_by_sm_name = case when caller_role in ('SM', 'Admin') then actor_name else registration_edited_by_sm_name end,
    registration_sent_to_tl_at = case when v_so_resets then null else registration_sent_to_tl_at end,
    registration_sent_to_tl_by = case when v_so_resets then null else registration_sent_to_tl_by end,
    registration_sent_to_tl_by_name = case when v_so_resets then null else registration_sent_to_tl_by_name end,
    registration_tl_verified_at = case when v_so_resets then null else registration_tl_verified_at end,
    registration_tl_verified_by = case when v_so_resets then null else registration_tl_verified_by end,
    registration_tl_verifier_name = case when v_so_resets then null else registration_tl_verifier_name end,
    registration_sent_to_sm_at = case when v_so_resets then null else registration_sent_to_sm_at end,
    registration_sent_to_sm_by = case when v_so_resets then null else registration_sent_to_sm_by end,
    registration_sent_to_sm_by_name = case when v_so_resets then null else registration_sent_to_sm_by_name end
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage1_saved', b.id, b.revision, v_rto || ' · Delivery ' || v_del_date || ' ' || v_del_time);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
exception
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'invalid_delivery_date' using errcode='22023';
end $$;

-- Allow active same-team TL to edit Stage 2 (without resetting TL review flags; SO re-edits reset pending review)
create or replace function file_mov.save_registration_stage2(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  n_ex_showroom numeric := greatest(0, coalesce((p_payload->>'ex_showroom')::numeric, 0));
  n_tcs numeric := greatest(0, coalesce((p_payload->>'tcs')::numeric, 0));
  n_insurance numeric := greatest(0, coalesce((p_payload->>'insurance')::numeric, 0));
  n_road_tax numeric := greatest(0, coalesce((p_payload->>'road_tax')::numeric, 0));
  n_ext_warranty numeric := greatest(0, coalesce((p_payload->>'extended_warranty')::numeric, 0));
  n_smiles numeric := greatest(0, coalesce((p_payload->>'smiles')::numeric, 0));
  n_rto_fees numeric := greatest(0, coalesce((p_payload->>'rto_fees')::numeric, 0));
  n_fastag numeric := greatest(0, coalesce((p_payload->>'fastag')::numeric, 0));
  n_vtd numeric := greatest(0, coalesce((p_payload->>'vtd')::numeric, 0));
  n_basic_acc numeric := greatest(0, coalesce((p_payload->>'basic_acc')::numeric, 0));
  n_temp_fee numeric := greatest(0, coalesce((p_payload->>'temp_fee')::numeric, 0));
  n_total_a numeric;
  n_discounts_e numeric := greatest(0, coalesce((p_payload->>'discounts_e')::numeric, 0));
  n_add_discount numeric := greatest(0, coalesce((p_payload->>'additional_discount')::numeric, 0));
  v_existing_cust text := lower(btrim(coalesce(p_payload->>'existing_customer', 'no')));
  v_no_of_veh text := btrim(coalesce(p_payload->>'no_of_vehicle', ''));
  v_source text := btrim(coalesce(p_payload->>'source_of_enquiry', ''));
  v_referred_by text := btrim(coalesce(p_payload->>'referred_by', ''));
  v_taxi_pvt text := btrim(coalesce(p_payload->>'taxi_pvt', ''));
  v_remarks text := btrim(coalesce(p_payload->>'other_remarks', ''));
  v_comp_items jsonb := coalesce(p_payload->'complimentary_items', '[]'::jsonb);
  v_stage2 jsonb;
  v_data jsonb;
  v_so_resets boolean := false;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage2', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role in ('SM', 'Admin'))
      or (m.role='TL' and m.team_id=b.team_id)
      or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
    )
  order by case m.role when 'SM' then 1 when 'TL' then 2 when 'Admin' then 3 else 4 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null then
    raise exception 'stage1_required' using errcode='22023';
  end if;

  if n_ex_showroom <= 0 then
    raise exception 'ex_showroom_required' using errcode='22023';
  end if;
  if v_existing_cust not in ('yes', 'no') then
    v_existing_cust := 'no';
  end if;
  if jsonb_typeof(v_comp_items) <> 'array' then
    v_comp_items := '[]'::jsonb;
  end if;

  n_total_a := n_ex_showroom + n_tcs + n_insurance + n_road_tax + n_ext_warranty + n_smiles + n_rto_fees + n_fastag + n_vtd + n_basic_acc + n_temp_fee;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  v_stage2 := jsonb_build_object(
    'ex_showroom', n_ex_showroom,
    'tcs', n_tcs,
    'insurance', n_insurance,
    'road_tax', n_road_tax,
    'extended_warranty', n_ext_warranty,
    'smiles', n_smiles,
    'rto_fees', n_rto_fees,
    'fastag', n_fastag,
    'vtd', n_vtd,
    'basic_acc', n_basic_acc,
    'temp_fee', n_temp_fee,
    'total_a', n_total_a,
    'discounts_e', n_discounts_e,
    'existing_customer', v_existing_cust,
    'no_of_vehicle', left(v_no_of_veh, 40),
    'complimentary_items', v_comp_items,
    'additional_discount', n_add_discount,
    'source_of_enquiry', left(v_source, 160),
    'referred_by', left(v_referred_by, 160),
    'taxi_pvt', left(v_taxi_pvt, 40),
    'other_remarks', left(v_remarks, 2000)
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object('existing_customer', v_existing_cust);
  if v_remarks <> '' then
    v_data := v_data || jsonb_build_object('discount_notes', left(v_remarks, 2000));
  end if;

  update file_mov.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update file_mov.sales_submissions set
    registration_stage2_data = v_stage2,
    registration_stage2_saved_at = v_now,
    registration_stage2_saved_by = auth.uid(),
    registration_stage2_saved_by_name = actor_name,
    approved_discount = case when caller_role in ('SM', 'Admin') and sub.discount_verified_at is not null then n_discounts_e else approved_discount end,
    registration_edited_by_sm_at = case when caller_role in ('SM', 'Admin') then v_now else registration_edited_by_sm_at end,
    registration_edited_by_sm_by = case when caller_role in ('SM', 'Admin') then auth.uid() else registration_edited_by_sm_by end,
    registration_edited_by_sm_name = case when caller_role in ('SM', 'Admin') then actor_name else registration_edited_by_sm_name end,
    registration_sent_to_tl_at = case when v_so_resets then null else registration_sent_to_tl_at end,
    registration_sent_to_tl_by = case when v_so_resets then null else registration_sent_to_tl_by end,
    registration_sent_to_tl_by_name = case when v_so_resets then null else registration_sent_to_tl_by_name end,
    registration_tl_verified_at = case when v_so_resets then null else registration_tl_verified_at end,
    registration_tl_verified_by = case when v_so_resets then null else registration_tl_verified_by end,
    registration_tl_verifier_name = case when v_so_resets then null else registration_tl_verifier_name end,
    registration_sent_to_sm_at = case when v_so_resets then null else registration_sent_to_sm_at end,
    registration_sent_to_sm_by = case when v_so_resets then null else registration_sent_to_sm_by end,
    registration_sent_to_sm_by_name = case when v_so_resets then null else registration_sent_to_sm_by_name end
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage2_saved', b.id, b.revision, 'Total (A): Rs. ' || n_total_a::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- Step 1 of Registration handoff: SO forwards completed Stage 1 + Stage 2 to TL
create or replace function file_mov.send_registration_to_tl(
  p_operation uuid,
  p_booking uuid
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'send_registration_to_tl', 'booking', p_booking);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'invalid_state' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
      or m.role='Admin'
    )
  for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null or sub.registration_stage2_saved_at is null then
    raise exception 'registration_stages_required' using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  update file_mov.bookings set
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    registration_sent_to_tl_at = v_now,
    registration_sent_to_tl_by = auth.uid(),
    registration_sent_to_tl_by_name = actor_name,
    registration_tl_verified_at = null,
    registration_tl_verified_by = null,
    registration_tl_verifier_name = null,
    registration_sent_to_sm_at = null,
    registration_sent_to_sm_by = null,
    registration_sent_to_sm_by_name = null
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.sent_to_tl', b.id, b.revision, 'Sent Stage 1 & Stage 2 registration to Team Leader');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- Step 2 of Registration handoff: TL verifies registration (with optional comments) and unlocks Send to SM
create or replace function file_mov.verify_registration_tl(
  p_operation uuid,
  p_booking uuid,
  p_comments text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_comments text := nullif(left(btrim(coalesce(p_comments, '')), 2000), '');
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'verify_registration_tl', 'booking', p_booking, 'comments', v_comments);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'invalid_state' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role='TL' and m.team_id=b.team_id)
      or m.role='Admin'
    )
  for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null or sub.registration_stage2_saved_at is null then
    raise exception 'registration_stages_required' using errcode='22023';
  end if;
  if sub.registration_sent_to_tl_at is null then
    raise exception 'registration_not_sent_to_tl' using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  update file_mov.bookings set
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    registration_tl_verified_at = v_now,
    registration_tl_verified_by = auth.uid(),
    registration_tl_verifier_name = actor_name,
    registration_tl_comments = v_comments
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.verified_by_tl', b.id, b.revision, coalesce(v_comments, 'Registration verified by Team Leader'));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- Step 3 of Registration handoff: TL forwards verified registration to Sales Manager
create or replace function file_mov.send_registration_to_sm(
  p_operation uuid,
  p_booking uuid
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'send_registration_to_sm', 'booking', p_booking);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'invalid_state' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role='TL' and m.team_id=b.team_id)
      or m.role='Admin'
    )
  for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_tl_verified_at is null then
    raise exception 'registration_tl_verification_required' using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  update file_mov.bookings set
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    registration_sent_to_sm_at = v_now,
    registration_sent_to_sm_by = auth.uid(),
    registration_sent_to_sm_by_name = actor_name
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.sent_to_sm', b.id, b.revision, 'Verified registration sent to Sales Manager');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov_private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov.save_registration_stage1(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function file_mov.save_registration_stage2(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function file_mov.send_registration_to_tl(uuid, uuid) owner to filesdigi_commands;
alter function file_mov.verify_registration_tl(uuid, uuid, text) owner to filesdigi_commands;
alter function file_mov.send_registration_to_sm(uuid, uuid) owner to filesdigi_commands;

revoke all on function
  file_mov.save_registration_stage1(uuid, uuid, jsonb),
  file_mov.save_registration_stage2(uuid, uuid, jsonb),
  file_mov.send_registration_to_tl(uuid, uuid),
  file_mov.verify_registration_tl(uuid, uuid, text),
  file_mov.send_registration_to_sm(uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  file_mov.save_registration_stage1(uuid, uuid, jsonb),
  file_mov.save_registration_stage2(uuid, uuid, jsonb),
  file_mov.send_registration_to_tl(uuid, uuid),
  file_mov.verify_registration_tl(uuid, uuid, text),
  file_mov.send_registration_to_sm(uuid, uuid)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;
notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261222001200_sm_approve_discount_to_bo.sql =====
-- Migration: 20261222001200_sm_approve_discount_to_bo.sql
-- When Registration has been verified by TL and sent to SM (registration_sent_to_sm_at is not null),
-- SM's "Approve Discount" completes Sales approval and sends the file straight to Back Office ('bo_review').

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.verify_discount_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_approved_discount numeric default 0,
  p_existing_customer boolean default false,
  p_remarks text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_disc numeric(12,2);
  v_rem text;
  v_new_data jsonb;
  v_has_balance boolean := false;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_disc := coalesce(p_approved_discount, 0);
  if v_disc < 0 then
    raise exception 'invalid_discount' using errcode='22023';
  end if;
  v_rem := nullif(btrim(coalesce(p_remarks, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_discount_sm',
    'booking', p_booking,
    'revision', p_revision,
    'discount', v_disc,
    'existing', coalesce(p_existing_customer, false),
    'remarks', v_rem
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'sm_review' then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null or handoff.tl_checked_at is null then
    raise exception 'tl_approval_required' using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = b.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_no is not null
      and receipt_document_id is not null
  ) into v_has_balance;

  v_next_state := b.state;
  if b.state = 'sm_review' then
    if handoff.registration_sent_to_sm_at is not null then
      v_next_state := 'bo_review';
    elsif handoff.allocation_ref is not null then
      v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
    end if;
  end if;

  v_new_data := jsonb_set(
    coalesce(b.data, '{}'::jsonb),
    '{existing_customer}',
    to_jsonb(case when coalesce(p_existing_customer, false) then 'yes' else 'no' end)
  );

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = b.id returning * into b;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id) values(b.id, b.branch_id) on conflict(booking_id) do nothing;
  end if;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    approved_discount = v_disc,
    discount_verified_at = now(),
    discount_verified_by = auth.uid(),
    discount_verifier_name = actor_name,
    discount_remarks = v_rem,
    sm_approved_at = now(),
    sm_approved_by = auth.uid(),
    sm_approver_name = actor_name
  where booking_id = b.id;

  insert into file_mov.finance_ledger_entries(booking_id, branch_id, dealer_discount, updated_by, updated_by_name)
  values(b.id, b.branch_id, v_disc, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    dealer_discount = case
      when file_mov.finance_ledger_entries.month_closed_ym is null then excluded.dealer_discount
      else file_mov.finance_ledger_entries.dealer_discount
    end,
    updated_at = now();

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.discount_verified_by_sm', b.id, b.revision, 'Discount Rs. ' || v_disc::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text) owner to filesdigi_commands;
revoke all on function file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;
notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261222001300_registration_sm_readonly.sql =====
-- Migration: 20261222001300_registration_sm_readonly.sql
-- Restrict Registration Stage 1, Stage 2, and customer_photo edits to SO (owner), TL (same team), and Admin.
-- Sales Manager (SM) views the TL-verified Registration package read-only and approves discounts via verify_discount_sm.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
begin
  if auth.uid() is null or not file_mov_private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar', 'pan') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'customer_photo' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or (m.role='TL' and m.team_id=b.team_id)
        or m.role='Admin'
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('sm_review', 'allocated', 'bo_review') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or m.role in ('TL','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'sm_review', 'allocated', 'bo_review'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan'))
        or (b.state in ('sm_review', 'allocated', 'bo_review') and d.kind = 'customer_photo' and (
          (b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role = 'TL' and m.team_id = b.team_id)
          or m.role = 'Admin'
        ))
        or (b.deleted_at is null and b.state <> 'archived' and d.kind = 'vehicle_change_letter' and ((m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id) or m.role in ('TL', 'Admin')))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'sm_review', 'allocated', 'bo_review') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'cashier_receipt' and b.deleted_at is null and b.state <> 'archived' and m.role in ('Cashier', 'Admin'))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

-- Restrict save_registration_stage1 to SO (owner), TL (same team), and Admin
create or replace function file_mov.save_registration_stage1(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  v_fin_type text;
  v_unlocked boolean := false;
  v_cust_name text := btrim(coalesce(p_payload->>'customer_name', ''));
  v_rel_desig text := btrim(coalesce(p_payload->>'relation_designation', ''));
  v_rto text := btrim(coalesce(p_payload->>'rto_name', ''));
  v_perm_addr text := btrim(coalesce(p_payload->>'permanent_address', ''));
  v_perm_pin text := btrim(coalesce(p_payload->>'permanent_pin', ''));
  v_temp_same boolean := coalesce((p_payload->>'temporary_same_as_permanent')::boolean, false);
  v_temp_addr text := btrim(coalesce(p_payload->>'temporary_address', ''));
  v_temp_pin text := btrim(coalesce(p_payload->>'temporary_pin', ''));
  v_model text := btrim(coalesce(p_payload->>'model', ''));
  v_suffix text := btrim(coalesce(p_payload->>'suffix', ''));
  v_colour text := btrim(coalesce(p_payload->>'colour', ''));
  v_mob_aadhaar text := btrim(coalesce(p_payload->>'mobile_aadhaar', ''));
  v_mob_fastag text := btrim(coalesce(p_payload->>'mobile_fastag', ''));
  v_email text := btrim(coalesce(p_payload->>'email', ''));
  v_pan text := upper(btrim(coalesce(p_payload->>'pan_no', '')));
  v_fin_source text := lower(btrim(coalesce(p_payload->>'finance_source', 'customer')));
  v_hypo text := btrim(coalesce(p_payload->>'hypothecation', ''));
  v_ins_provider text := lower(btrim(coalesce(p_payload->>'insurance_provider', 'nippon')));
  v_ins_usage text := lower(btrim(coalesce(p_payload->>'insurance_usage', 'private')));
  v_ncb text := lower(btrim(coalesce(p_payload->>'insurance_ncb', 'no')));
  v_ncb_pct text := btrim(coalesce(p_payload->>'insurance_ncb_pct', ''));
  v_ins_sr text := btrim(coalesce(p_payload->>'insurance_special_request', ''));
  v_dl text := upper(btrim(coalesce(p_payload->>'driving_licence_no', '')));
  v_nom_name text := btrim(coalesce(p_payload->>'nominee_name', ''));
  v_nom_age text := btrim(coalesce(p_payload->>'nominee_age', ''));
  v_nom_rel text := btrim(coalesce(p_payload->>'nominee_relation', ''));
  v_del_date text := btrim(coalesce(p_payload->>'delivery_date', ''));
  v_del_time text := btrim(coalesce(p_payload->>'delivery_time', ''));
  v_photo_doc_id uuid;
  v_aadhaar_ok boolean;
  v_pan_ok boolean;
  v_stage1 jsonb;
  v_data jsonb;
  v_reg_same text;
  v_so_resets boolean := false;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage1', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      m.role = 'Admin'
      or (m.role='TL' and m.team_id=b.team_id)
      or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
    )
  order by case m.role when 'TL' then 1 when 'Admin' then 2 else 3 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found then
    raise exception 'submission_missing' using errcode='22023';
  end if;

  v_fin_type := coalesce(sub.finance_type, '');
  if v_fin_type = 'in_house' then
    select exists(
      select 1 from file_mov.booking_payments p
      where p.booking_id = b.id
        and p.payment_type = 'loan_disbursement'
        and p.status = 'verified'
        and p.receipt_document_id is not null
    ) into v_unlocked;
  else
    select exists(
      select 1 from file_mov.booking_payments p
      where p.booking_id = b.id
        and p.payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
        and p.status = 'verified'
        and p.receipt_document_id is not null
    ) into v_unlocked;
  end if;
  if not v_unlocked then
    raise exception 'registration_payment_required' using errcode='22023';
  end if;

  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='pan' and d.status='ready') into v_pan_ok;
  select d.id into v_photo_doc_id
  from file_mov.booking_documents d
  where d.booking_id=b.id and d.kind='customer_photo' and d.status='ready'
  order by d.version desc
  limit 1;

  if not v_aadhaar_ok or not v_pan_ok or v_photo_doc_id is null then
    raise exception 'mandatory_registration_docs_missing' using errcode='22023';
  end if;

  if v_temp_same then
    v_temp_addr := v_perm_addr;
    v_temp_pin := v_perm_pin;
  end if;

  if v_cust_name = '' or v_rto = '' or v_perm_addr = '' or v_perm_pin !~ '^\d{6}$' then
    raise exception 'registration_identity_required' using errcode='22023';
  end if;
  if v_temp_pin <> '' and v_temp_pin !~ '^\d{6}$' then
    raise exception 'invalid_temp_pin' using errcode='22023';
  end if;
  if v_mob_aadhaar = '' or v_email = '' or v_pan = '' then
    raise exception 'contact_pan_required' using errcode='22023';
  end if;
  if v_fin_source not in ('dlr_dsa', 'customer') then
    raise exception 'invalid_finance_source' using errcode='22023';
  end if;
  if v_ins_provider not in ('nippon', 'direct') or v_ins_usage not in ('private', 'taxi') or v_ncb not in ('yes', 'no') then
    raise exception 'invalid_insurance_selection' using errcode='22023';
  end if;
  if v_nom_name = '' or v_nom_rel = '' then
    raise exception 'nominee_required' using errcode='22023';
  end if;
  if v_del_date !~ '^\d{4}-\d{2}-\d{2}$' or v_del_time = '' then
    raise exception 'delivery_datetime_required' using errcode='22023';
  end if;
  perform v_del_date::date;

  if v_model = '' then v_model := coalesce(b.data->>'model', ''); end if;
  if v_suffix = '' then v_suffix := coalesce(b.data->>'suffix_1', ''); end if;
  if v_colour = '' then v_colour := coalesce(b.data->>'colour_1', ''); end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  v_stage1 := jsonb_build_object(
    'customer_name', left(v_cust_name, 200),
    'relation_designation', left(v_rel_desig, 200),
    'rto_name', left(v_rto, 120),
    'permanent_address', left(v_perm_addr, 2000),
    'permanent_pin', v_perm_pin,
    'temporary_same_as_permanent', v_temp_same,
    'temporary_address', left(v_temp_addr, 2000),
    'temporary_pin', v_temp_pin,
    'model', left(v_model, 120),
    'suffix', left(v_suffix, 120),
    'colour', left(v_colour, 120),
    'mobile_aadhaar', left(v_mob_aadhaar, 30),
    'mobile_fastag', left(coalesce(nullif(v_mob_fastag, ''), v_mob_aadhaar), 30),
    'email', left(v_email, 200),
    'pan_no', left(v_pan, 20),
    'finance_source', v_fin_source,
    'hypothecation', left(v_hypo, 240),
    'insurance_provider', v_ins_provider,
    'insurance_usage', v_ins_usage,
    'insurance_ncb', v_ncb,
    'insurance_ncb_pct', left(v_ncb_pct, 10),
    'insurance_special_request', left(v_ins_sr, 300),
    'driving_licence_no', left(v_dl, 40),
    'nominee_name', left(v_nom_name, 160),
    'nominee_age', left(v_nom_age, 10),
    'nominee_relation', left(v_nom_rel, 80),
    'delivery_date', v_del_date,
    'delivery_time', left(v_del_time, 30),
    'customer_photo_document_id', v_photo_doc_id::text
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object(
    'registration_name', left(v_cust_name, 200),
    'registration_address', left(v_perm_addr, 2000),
    'registration_pin', v_perm_pin,
    'registration_model', left(v_model, 200),
    'registration_suffix', left(v_suffix, 200),
    'registration_colour', left(v_colour, 200),
    'mobile', left(v_mob_aadhaar, 200),
    'email', left(v_email, 200),
    'nominee_name', left(v_nom_name, 200),
    'nominee_relation', left(v_nom_rel, 200)
  );
  if v_hypo <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo, 200));
  end if;

  v_reg_same := case
    when coalesce(v_data->>'registration_name','') = coalesce(v_data->>'customer_name','')
      and coalesce(v_data->>'registration_address','') = coalesce(v_data->>'communication_address','')
      and coalesce(v_data->>'registration_pin','') = coalesce(v_data->>'pin','')
      and coalesce(v_data->>'registration_model','') = coalesce(v_data->>'model','')
      and coalesce(v_data->>'registration_suffix','') = coalesce(v_data->>'suffix_1','')
      and coalesce(v_data->>'registration_colour','') = coalesce(v_data->>'colour_1','')
    then 'yes' else 'no'
  end;
  v_data := v_data || jsonb_build_object('registration_same', v_reg_same);

  update file_mov.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update file_mov.sales_submissions set
    registration_stage1_data = v_stage1,
    registration_stage1_saved_at = v_now,
    registration_stage1_saved_by = auth.uid(),
    registration_stage1_saved_by_name = actor_name,
    tl_confirmed_delivery_date = v_del_date::date,
    registration_sent_to_tl_at = case when v_so_resets then null else registration_sent_to_tl_at end,
    registration_sent_to_tl_by = case when v_so_resets then null else registration_sent_to_tl_by end,
    registration_sent_to_tl_by_name = case when v_so_resets then null else registration_sent_to_tl_by_name end,
    registration_tl_verified_at = case when v_so_resets then null else registration_tl_verified_at end,
    registration_tl_verified_by = case when v_so_resets then null else registration_tl_verified_by end,
    registration_tl_verifier_name = case when v_so_resets then null else registration_tl_verifier_name end,
    registration_sent_to_sm_at = case when v_so_resets then null else registration_sent_to_sm_at end,
    registration_sent_to_sm_by = case when v_so_resets then null else registration_sent_to_sm_by end,
    registration_sent_to_sm_by_name = case when v_so_resets then null else registration_sent_to_sm_by_name end
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage1_saved', b.id, b.revision, v_rto || ' · Delivery ' || v_del_date || ' ' || v_del_time);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
exception
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'invalid_delivery_date' using errcode='22023';
end $$;

-- Restrict save_registration_stage2 to SO (owner), TL (same team), and Admin
create or replace function file_mov.save_registration_stage2(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  n_ex_showroom numeric := greatest(0, coalesce((p_payload->>'ex_showroom')::numeric, 0));
  n_tcs numeric := greatest(0, coalesce((p_payload->>'tcs')::numeric, 0));
  n_insurance numeric := greatest(0, coalesce((p_payload->>'insurance')::numeric, 0));
  n_road_tax numeric := greatest(0, coalesce((p_payload->>'road_tax')::numeric, 0));
  n_ext_warranty numeric := greatest(0, coalesce((p_payload->>'extended_warranty')::numeric, 0));
  n_smiles numeric := greatest(0, coalesce((p_payload->>'smiles')::numeric, 0));
  n_rto_fees numeric := greatest(0, coalesce((p_payload->>'rto_fees')::numeric, 0));
  n_fastag numeric := greatest(0, coalesce((p_payload->>'fastag')::numeric, 0));
  n_vtd numeric := greatest(0, coalesce((p_payload->>'vtd')::numeric, 0));
  n_basic_acc numeric := greatest(0, coalesce((p_payload->>'basic_acc')::numeric, 0));
  n_temp_fee numeric := greatest(0, coalesce((p_payload->>'temp_fee')::numeric, 0));
  n_total_a numeric;
  n_discounts_e numeric := greatest(0, coalesce((p_payload->>'discounts_e')::numeric, 0));
  n_add_discount numeric := greatest(0, coalesce((p_payload->>'additional_discount')::numeric, 0));
  v_existing_cust text := lower(btrim(coalesce(p_payload->>'existing_customer', 'no')));
  v_no_of_veh text := btrim(coalesce(p_payload->>'no_of_vehicle', ''));
  v_source text := btrim(coalesce(p_payload->>'source_of_enquiry', ''));
  v_referred_by text := btrim(coalesce(p_payload->>'referred_by', ''));
  v_taxi_pvt text := btrim(coalesce(p_payload->>'taxi_pvt', ''));
  v_remarks text := btrim(coalesce(p_payload->>'other_remarks', ''));
  v_comp_items jsonb := coalesce(p_payload->'complimentary_items', '[]'::jsonb);
  v_stage2 jsonb;
  v_data jsonb;
  v_so_resets boolean := false;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage2', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      m.role = 'Admin'
      or (m.role='TL' and m.team_id=b.team_id)
      or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
    )
  order by case m.role when 'TL' then 1 when 'Admin' then 2 else 3 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null then
    raise exception 'stage1_required' using errcode='22023';
  end if;

  if n_ex_showroom <= 0 then
    raise exception 'ex_showroom_required' using errcode='22023';
  end if;
  if v_existing_cust not in ('yes', 'no') then
    v_existing_cust := 'no';
  end if;
  if jsonb_typeof(v_comp_items) <> 'array' then
    v_comp_items := '[]'::jsonb;
  end if;

  n_total_a := n_ex_showroom + n_tcs + n_insurance + n_road_tax + n_ext_warranty + n_smiles + n_rto_fees + n_fastag + n_vtd + n_basic_acc + n_temp_fee;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  v_stage2 := jsonb_build_object(
    'ex_showroom', n_ex_showroom,
    'tcs', n_tcs,
    'insurance', n_insurance,
    'road_tax', n_road_tax,
    'extended_warranty', n_ext_warranty,
    'smiles', n_smiles,
    'rto_fees', n_rto_fees,
    'fastag', n_fastag,
    'vtd', n_vtd,
    'basic_acc', n_basic_acc,
    'temp_fee', n_temp_fee,
    'total_a', n_total_a,
    'discounts_e', n_discounts_e,
    'existing_customer', v_existing_cust,
    'no_of_vehicle', left(v_no_of_veh, 40),
    'complimentary_items', v_comp_items,
    'additional_discount', n_add_discount,
    'source_of_enquiry', left(v_source, 160),
    'referred_by', left(v_referred_by, 160),
    'taxi_pvt', left(v_taxi_pvt, 40),
    'other_remarks', left(v_remarks, 2000)
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object('existing_customer', v_existing_cust);
  if v_remarks <> '' then
    v_data := v_data || jsonb_build_object('discount_notes', left(v_remarks, 2000));
  end if;

  update file_mov.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update file_mov.sales_submissions set
    registration_stage2_data = v_stage2,
    registration_stage2_saved_at = v_now,
    registration_stage2_saved_by = auth.uid(),
    registration_stage2_saved_by_name = actor_name,
    registration_sent_to_tl_at = case when v_so_resets then null else registration_sent_to_tl_at end,
    registration_sent_to_tl_by = case when v_so_resets then null else registration_sent_to_tl_by end,
    registration_sent_to_tl_by_name = case when v_so_resets then null else registration_sent_to_tl_by_name end,
    registration_tl_verified_at = case when v_so_resets then null else registration_tl_verified_at end,
    registration_tl_verified_by = case when v_so_resets then null else registration_tl_verified_by end,
    registration_tl_verifier_name = case when v_so_resets then null else registration_tl_verifier_name end,
    registration_sent_to_sm_at = case when v_so_resets then null else registration_sent_to_sm_at end,
    registration_sent_to_sm_by = case when v_so_resets then null else registration_sent_to_sm_by end,
    registration_sent_to_sm_by_name = case when v_so_resets then null else registration_sent_to_sm_by_name end
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage2_saved', b.id, b.revision, 'Total (A): Rs. ' || n_total_a::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov_private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov.save_registration_stage1(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function file_mov.save_registration_stage2(uuid, uuid, jsonb) owner to filesdigi_commands;

revoke all on function
  file_mov.save_registration_stage1(uuid, uuid, jsonb),
  file_mov.save_registration_stage2(uuid, uuid, jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  file_mov.save_registration_stage1(uuid, uuid, jsonb),
  file_mov.save_registration_stage2(uuid, uuid, jsonb)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;
notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261222001400_require_all_reg_fields_for_tl.sql =====
-- Migration: 20261222001400_require_all_reg_fields_for_tl.sql
-- Require all mandatory Stage 1 & Stage 2 Registration fields + Aadhaar/PAN/Customer Photo
-- to be completely filled before Team Leader can approve registration (verify_registration_tl).

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.verify_registration_tl(
  p_operation uuid,
  p_booking uuid,
  p_comments text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_comments text := nullif(left(btrim(coalesce(p_comments, '')), 2000), '');
  v_now timestamptz := now();
  s1 jsonb;
  s2 jsonb;
  v_missing text[] := array[]::text[];
  v_aadhaar_ok boolean := false;
  v_pan_ok boolean := false;
  v_photo_ok boolean := false;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'verify_registration_tl', 'booking', p_booking, 'comments', v_comments);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'invalid_state' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role='TL' and m.team_id=b.team_id)
      or m.role='Admin'
    )
  for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null or sub.registration_stage2_saved_at is null then
    raise exception 'registration_stages_required' using errcode='22023';
  end if;
  if sub.registration_sent_to_tl_at is null then
    raise exception 'registration_not_sent_to_tl' using errcode='22023';
  end if;

  s1 := coalesce(sub.registration_stage1_data, '{}'::jsonb);
  s2 := coalesce(sub.registration_stage2_data, '{}'::jsonb);

  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='pan' and d.status='ready') into v_pan_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='customer_photo' and d.status='ready') into v_photo_ok;

  if not v_aadhaar_ok then v_missing := array_append(v_missing, 'Aadhaar Card'); end if;
  if not v_pan_ok then v_missing := array_append(v_missing, 'PAN Card'); end if;
  if not v_photo_ok then v_missing := array_append(v_missing, 'Customer Photo'); end if;

  -- Stage 1 mandatory checks
  if btrim(coalesce(s1->>'customer_name','')) = '' then v_missing := array_append(v_missing, 'Customer Name'); end if;
  if btrim(coalesce(s1->>'relation_designation','')) = '' then v_missing := array_append(v_missing, 'S/o - D/o - W/o - Designation'); end if;
  if btrim(coalesce(s1->>'rto_name','')) = '' then v_missing := array_append(v_missing, 'RTO Name'); end if;
  if btrim(coalesce(s1->>'permanent_address','')) = '' then v_missing := array_append(v_missing, 'Permanent Address'); end if;
  if btrim(coalesce(s1->>'permanent_pin','')) !~ '^\d{6}$' then v_missing := array_append(v_missing, 'Permanent PIN'); end if;
  if btrim(coalesce(s1->>'temporary_address','')) = '' then v_missing := array_append(v_missing, 'Temporary Address'); end if;
  if btrim(coalesce(s1->>'temporary_pin','')) !~ '^\d{6}$' then v_missing := array_append(v_missing, 'Temporary PIN'); end if;
  if btrim(coalesce(s1->>'model','')) = '' then v_missing := array_append(v_missing, 'Model'); end if;
  if btrim(coalesce(s1->>'suffix','')) = '' then v_missing := array_append(v_missing, 'Suffix'); end if;
  if btrim(coalesce(s1->>'colour','')) = '' then v_missing := array_append(v_missing, 'Colour'); end if;
  if btrim(coalesce(s1->>'mobile_aadhaar','')) = '' then v_missing := array_append(v_missing, 'Mobile No. (Aadhaar)'); end if;
  if btrim(coalesce(s1->>'mobile_fastag','')) = '' then v_missing := array_append(v_missing, 'Mobile No. (FASTag)'); end if;
  if btrim(coalesce(s1->>'email','')) = '' then v_missing := array_append(v_missing, 'E-mail'); end if;
  if btrim(coalesce(s1->>'pan_no','')) = '' then v_missing := array_append(v_missing, 'PAN No.'); end if;
  if btrim(coalesce(s1->>'finance_source','')) not in ('dlr_dsa','customer') then v_missing := array_append(v_missing, 'Finance Source'); end if;
  if btrim(coalesce(s1->>'hypothecation','')) = '' then v_missing := array_append(v_missing, 'Hypothecation'); end if;
  if btrim(coalesce(s1->>'insurance_provider','')) not in ('nippon','direct') then v_missing := array_append(v_missing, 'Insurance Provider'); end if;
  if btrim(coalesce(s1->>'insurance_usage','')) not in ('private','taxi') then v_missing := array_append(v_missing, 'Insurance Category'); end if;
  if btrim(coalesce(s1->>'insurance_ncb','')) not in ('yes','no') then v_missing := array_append(v_missing, 'Insurance NCB'); end if;
  if coalesce(s1->>'insurance_ncb','') = 'yes' and btrim(coalesce(s1->>'insurance_ncb_pct','')) = '' then
    v_missing := array_append(v_missing, 'NCB %');
  end if;
  if btrim(coalesce(s1->>'driving_licence_no','')) = '' then v_missing := array_append(v_missing, 'Driving Licence No.'); end if;
  if btrim(coalesce(s1->>'nominee_name','')) = '' then v_missing := array_append(v_missing, 'Nominee Name'); end if;
  if btrim(coalesce(s1->>'nominee_age','')) = '' then v_missing := array_append(v_missing, 'Nominee Age'); end if;
  if btrim(coalesce(s1->>'nominee_relation','')) = '' then v_missing := array_append(v_missing, 'Nominee Relation'); end if;
  if btrim(coalesce(s1->>'delivery_date','')) !~ '^\d{4}-\d{2}-\d{2}$' then v_missing := array_append(v_missing, 'Delivery Date'); end if;
  if btrim(coalesce(s1->>'delivery_time','')) = '' then v_missing := array_append(v_missing, 'Delivery Time'); end if;

  -- Stage 2 mandatory checks
  if coalesce((s2->>'ex_showroom')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'Ex-Showroom Price'); end if;
  if coalesce(s1->>'insurance_provider','') = 'nippon' and coalesce((s2->>'insurance')::numeric, 0) <= 0 then
    v_missing := array_append(v_missing, 'Insurance Amount');
  end if;
  if coalesce((s2->>'road_tax')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'Road Tax'); end if;
  if coalesce((s2->>'rto_fees')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'RTO Fees'); end if;
  if coalesce((s2->>'fastag')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'FASTag'); end if;
  if coalesce(s2->>'existing_customer','') not in ('yes','no') then v_missing := array_append(v_missing, 'Existing Customer'); end if;
  if btrim(coalesce(s2->>'no_of_vehicle','')) = '' then v_missing := array_append(v_missing, 'No. of Vehicle'); end if;
  if btrim(coalesce(s2->>'taxi_pvt','')) = '' then v_missing := array_append(v_missing, 'Taxi / Pvt'); end if;
  if btrim(coalesce(s2->>'source_of_enquiry','')) = '' then v_missing := array_append(v_missing, 'Source of Enquiry'); end if;

  if array_length(v_missing, 1) > 0 then
    raise exception 'registration_incomplete_fields: %', array_to_string(v_missing, ', ') using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  update file_mov.bookings set
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    registration_tl_verified_at = v_now,
    registration_tl_verified_by = auth.uid(),
    registration_tl_verifier_name = actor_name,
    registration_tl_comments = v_comments
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.verified_by_tl', b.id, b.revision, coalesce(v_comments, 'Registration verified by Team Leader'));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.verify_registration_tl(uuid, uuid, text) owner to filesdigi_commands;
revoke all on function file_mov.verify_registration_tl(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.verify_registration_tl(uuid, uuid, text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;
notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261222001500_solidify_physical_form_fields.sql =====
-- Migration: 20261222001500_solidify_physical_form_fields.sql
-- Adds the remaining physical Customer File (Side 1) & Customer Ledger (Side 2) form fields:
--   - Stage 1 DELIVERY section: discount_details
--   - Stage 2 COMPLIMENTARY / DISCOUNT NOTE section: cash_vas_amount
-- And includes discount_details in verify_registration_tl mandatory field validation.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.save_registration_stage1(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  v_fin_type text;
  v_unlocked boolean := false;
  v_cust_name text := btrim(coalesce(p_payload->>'customer_name', ''));
  v_rel_desig text := btrim(coalesce(p_payload->>'relation_designation', ''));
  v_rto text := btrim(coalesce(p_payload->>'rto_name', ''));
  v_perm_addr text := btrim(coalesce(p_payload->>'permanent_address', ''));
  v_perm_pin text := btrim(coalesce(p_payload->>'permanent_pin', ''));
  v_temp_same boolean := coalesce((p_payload->>'temporary_same_as_permanent')::boolean, false);
  v_temp_addr text := btrim(coalesce(p_payload->>'temporary_address', ''));
  v_temp_pin text := btrim(coalesce(p_payload->>'temporary_pin', ''));
  v_model text := btrim(coalesce(p_payload->>'model', ''));
  v_suffix text := btrim(coalesce(p_payload->>'suffix', ''));
  v_colour text := btrim(coalesce(p_payload->>'colour', ''));
  v_mob_aadhaar text := btrim(coalesce(p_payload->>'mobile_aadhaar', ''));
  v_mob_fastag text := btrim(coalesce(p_payload->>'mobile_fastag', ''));
  v_email text := btrim(coalesce(p_payload->>'email', ''));
  v_pan text := upper(btrim(coalesce(p_payload->>'pan_no', '')));
  v_fin_source text := lower(btrim(coalesce(p_payload->>'finance_source', 'customer')));
  v_hypo text := btrim(coalesce(p_payload->>'hypothecation', ''));
  v_ins_provider text := lower(btrim(coalesce(p_payload->>'insurance_provider', 'nippon')));
  v_ins_usage text := lower(btrim(coalesce(p_payload->>'insurance_usage', 'private')));
  v_ncb text := lower(btrim(coalesce(p_payload->>'insurance_ncb', 'no')));
  v_ncb_pct text := btrim(coalesce(p_payload->>'insurance_ncb_pct', ''));
  v_ins_sr text := btrim(coalesce(p_payload->>'insurance_special_request', ''));
  v_dl text := upper(btrim(coalesce(p_payload->>'driving_licence_no', '')));
  v_nom_name text := btrim(coalesce(p_payload->>'nominee_name', ''));
  v_nom_age text := btrim(coalesce(p_payload->>'nominee_age', ''));
  v_nom_rel text := btrim(coalesce(p_payload->>'nominee_relation', ''));
  v_del_date text := btrim(coalesce(p_payload->>'delivery_date', ''));
  v_del_time text := btrim(coalesce(p_payload->>'delivery_time', ''));
  v_discount_details text := btrim(coalesce(p_payload->>'discount_details', ''));
  v_photo_doc_id uuid;
  v_aadhaar_ok boolean;
  v_pan_ok boolean;
  v_stage1 jsonb;
  v_data jsonb;
  v_reg_same text;
  v_so_resets boolean := false;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage1', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      m.role = 'Admin'
      or (m.role='TL' and m.team_id=b.team_id)
      or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
    )
  order by case m.role when 'TL' then 1 when 'Admin' then 2 else 3 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found then
    raise exception 'submission_missing' using errcode='22023';
  end if;

  v_fin_type := coalesce(sub.finance_type, '');
  if v_fin_type = 'in_house' then
    select exists(
      select 1 from file_mov.booking_payments p
      where p.booking_id = b.id
        and p.payment_type = 'loan_disbursement'
        and p.status = 'verified'
        and p.receipt_document_id is not null
    ) into v_unlocked;
  else
    select exists(
      select 1 from file_mov.booking_payments p
      where p.booking_id = b.id
        and p.payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
        and p.status = 'verified'
        and p.receipt_document_id is not null
    ) into v_unlocked;
  end if;
  if not v_unlocked then
    raise exception 'registration_payment_required' using errcode='22023';
  end if;

  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='pan' and d.status='ready') into v_pan_ok;
  select d.id into v_photo_doc_id
  from file_mov.booking_documents d
  where d.booking_id=b.id and d.kind='customer_photo' and d.status='ready'
  order by d.version desc
  limit 1;

  if not v_aadhaar_ok or not v_pan_ok or v_photo_doc_id is null then
    raise exception 'mandatory_registration_docs_missing' using errcode='22023';
  end if;

  if v_temp_same then
    v_temp_addr := v_perm_addr;
    v_temp_pin := v_perm_pin;
  end if;

  if v_cust_name = '' or v_rto = '' or v_perm_addr = '' or v_perm_pin !~ '^\d{6}$' then
    raise exception 'registration_identity_required' using errcode='22023';
  end if;
  if v_temp_pin <> '' and v_temp_pin !~ '^\d{6}$' then
    raise exception 'invalid_temp_pin' using errcode='22023';
  end if;
  if v_mob_aadhaar = '' or v_email = '' or v_pan = '' then
    raise exception 'contact_pan_required' using errcode='22023';
  end if;
  if v_fin_source not in ('dlr_dsa', 'customer') then
    raise exception 'invalid_finance_source' using errcode='22023';
  end if;
  if v_ins_provider not in ('nippon', 'direct') or v_ins_usage not in ('private', 'taxi') or v_ncb not in ('yes', 'no') then
    raise exception 'invalid_insurance_selection' using errcode='22023';
  end if;
  if v_nom_name = '' or v_nom_rel = '' then
    raise exception 'nominee_required' using errcode='22023';
  end if;
  if v_del_date !~ '^\d{4}-\d{2}-\d{2}$' or v_del_time = '' then
    raise exception 'delivery_datetime_required' using errcode='22023';
  end if;
  perform v_del_date::date;

  if v_model = '' then v_model := coalesce(b.data->>'model', ''); end if;
  if v_suffix = '' then v_suffix := coalesce(b.data->>'suffix_1', ''); end if;
  if v_colour = '' then v_colour := coalesce(b.data->>'colour_1', ''); end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  v_stage1 := jsonb_build_object(
    'customer_name', left(v_cust_name, 200),
    'relation_designation', left(v_rel_desig, 200),
    'rto_name', left(v_rto, 120),
    'permanent_address', left(v_perm_addr, 2000),
    'permanent_pin', v_perm_pin,
    'temporary_same_as_permanent', v_temp_same,
    'temporary_address', left(v_temp_addr, 2000),
    'temporary_pin', v_temp_pin,
    'model', left(v_model, 120),
    'suffix', left(v_suffix, 120),
    'colour', left(v_colour, 120),
    'mobile_aadhaar', left(v_mob_aadhaar, 30),
    'mobile_fastag', left(coalesce(nullif(v_mob_fastag, ''), v_mob_aadhaar), 30),
    'email', left(v_email, 200),
    'pan_no', left(v_pan, 20),
    'finance_source', v_fin_source,
    'hypothecation', left(v_hypo, 240),
    'insurance_provider', v_ins_provider,
    'insurance_usage', v_ins_usage,
    'insurance_ncb', v_ncb,
    'insurance_ncb_pct', left(v_ncb_pct, 10),
    'insurance_special_request', left(v_ins_sr, 300),
    'driving_licence_no', left(v_dl, 40),
    'nominee_name', left(v_nom_name, 160),
    'nominee_age', left(v_nom_age, 10),
    'nominee_relation', left(v_nom_rel, 80),
    'delivery_date', v_del_date,
    'delivery_time', left(v_del_time, 30),
    'discount_details', left(v_discount_details, 500),
    'customer_photo_document_id', v_photo_doc_id::text
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object(
    'registration_name', left(v_cust_name, 200),
    'registration_address', left(v_perm_addr, 2000),
    'registration_pin', v_perm_pin,
    'registration_model', left(v_model, 200),
    'registration_suffix', left(v_suffix, 200),
    'registration_colour', left(v_colour, 200),
    'mobile', left(v_mob_aadhaar, 200),
    'email', left(v_email, 200),
    'nominee_name', left(v_nom_name, 200),
    'nominee_relation', left(v_nom_rel, 200)
  );
  if v_hypo <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo, 200));
  end if;

  v_reg_same := case
    when coalesce(v_data->>'registration_name','') = coalesce(v_data->>'customer_name','')
      and coalesce(v_data->>'registration_address','') = coalesce(v_data->>'communication_address','')
      and coalesce(v_data->>'registration_pin','') = coalesce(v_data->>'pin','')
      and coalesce(v_data->>'registration_model','') = coalesce(v_data->>'model','')
      and coalesce(v_data->>'registration_suffix','') = coalesce(v_data->>'suffix_1','')
      and coalesce(v_data->>'registration_colour','') = coalesce(v_data->>'colour_1','')
    then 'yes' else 'no'
  end;
  v_data := v_data || jsonb_build_object('registration_same', v_reg_same);

  update file_mov.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update file_mov.sales_submissions set
    registration_stage1_data = v_stage1,
    registration_stage1_saved_at = v_now,
    registration_stage1_saved_by = auth.uid(),
    registration_stage1_saved_by_name = actor_name,
    tl_confirmed_delivery_date = v_del_date::date,
    registration_sent_to_tl_at = case when v_so_resets then null else registration_sent_to_tl_at end,
    registration_sent_to_tl_by = case when v_so_resets then null else registration_sent_to_tl_by end,
    registration_sent_to_tl_by_name = case when v_so_resets then null else registration_sent_to_tl_by_name end,
    registration_tl_verified_at = case when v_so_resets then null else registration_tl_verified_at end,
    registration_tl_verified_by = case when v_so_resets then null else registration_tl_verified_by end,
    registration_tl_verifier_name = case when v_so_resets then null else registration_tl_verifier_name end,
    registration_sent_to_sm_at = case when v_so_resets then null else registration_sent_to_sm_at end,
    registration_sent_to_sm_by = case when v_so_resets then null else registration_sent_to_sm_by end,
    registration_sent_to_sm_by_name = case when v_so_resets then null else registration_sent_to_sm_by_name end
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage1_saved', b.id, b.revision, v_rto || ' · Delivery ' || v_del_date || ' ' || v_del_time);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
exception
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'invalid_delivery_date' using errcode='22023';
end $$;

create or replace function file_mov.save_registration_stage2(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  n_ex_showroom numeric := greatest(0, coalesce((p_payload->>'ex_showroom')::numeric, 0));
  n_tcs numeric := greatest(0, coalesce((p_payload->>'tcs')::numeric, 0));
  n_insurance numeric := greatest(0, coalesce((p_payload->>'insurance')::numeric, 0));
  n_road_tax numeric := greatest(0, coalesce((p_payload->>'road_tax')::numeric, 0));
  n_ext_warranty numeric := greatest(0, coalesce((p_payload->>'extended_warranty')::numeric, 0));
  n_smiles numeric := greatest(0, coalesce((p_payload->>'smiles')::numeric, 0));
  n_rto_fees numeric := greatest(0, coalesce((p_payload->>'rto_fees')::numeric, 0));
  n_fastag numeric := greatest(0, coalesce((p_payload->>'fastag')::numeric, 0));
  n_vtd numeric := greatest(0, coalesce((p_payload->>'vtd')::numeric, 0));
  n_basic_acc numeric := greatest(0, coalesce((p_payload->>'basic_acc')::numeric, 0));
  n_temp_fee numeric := greatest(0, coalesce((p_payload->>'temp_fee')::numeric, 0));
  n_total_a numeric;
  n_discounts_e numeric := greatest(0, coalesce((p_payload->>'discounts_e')::numeric, 0));
  n_cash_vas numeric := greatest(0, coalesce((p_payload->>'cash_vas_amount')::numeric, 0));
  n_add_discount numeric := greatest(0, coalesce((p_payload->>'additional_discount')::numeric, 0));
  v_existing_cust text := lower(btrim(coalesce(p_payload->>'existing_customer', 'no')));
  v_no_of_veh text := btrim(coalesce(p_payload->>'no_of_vehicle', ''));
  v_source text := btrim(coalesce(p_payload->>'source_of_enquiry', ''));
  v_referred_by text := btrim(coalesce(p_payload->>'referred_by', ''));
  v_taxi_pvt text := btrim(coalesce(p_payload->>'taxi_pvt', ''));
  v_remarks text := btrim(coalesce(p_payload->>'other_remarks', ''));
  v_comp_items jsonb := coalesce(p_payload->'complimentary_items', '[]'::jsonb);
  v_stage2 jsonb;
  v_data jsonb;
  v_so_resets boolean := false;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage2', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      m.role = 'Admin'
      or (m.role='TL' and m.team_id=b.team_id)
      or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
    )
  order by case m.role when 'TL' then 1 when 'Admin' then 2 else 3 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null then
    raise exception 'stage1_required' using errcode='22023';
  end if;

  if n_ex_showroom <= 0 then
    raise exception 'ex_showroom_required' using errcode='22023';
  end if;
  if v_existing_cust not in ('yes', 'no') then
    v_existing_cust := 'no';
  end if;
  if jsonb_typeof(v_comp_items) <> 'array' then
    v_comp_items := '[]'::jsonb;
  end if;

  n_total_a := n_ex_showroom + n_tcs + n_insurance + n_road_tax + n_ext_warranty + n_smiles + n_rto_fees + n_fastag + n_vtd + n_basic_acc + n_temp_fee;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  v_stage2 := jsonb_build_object(
    'ex_showroom', n_ex_showroom,
    'tcs', n_tcs,
    'insurance', n_insurance,
    'road_tax', n_road_tax,
    'extended_warranty', n_ext_warranty,
    'smiles', n_smiles,
    'rto_fees', n_rto_fees,
    'fastag', n_fastag,
    'vtd', n_vtd,
    'basic_acc', n_basic_acc,
    'temp_fee', n_temp_fee,
    'total_a', n_total_a,
    'discounts_e', n_discounts_e,
    'cash_vas_amount', n_cash_vas,
    'existing_customer', v_existing_cust,
    'no_of_vehicle', left(v_no_of_veh, 40),
    'complimentary_items', v_comp_items,
    'additional_discount', n_add_discount,
    'source_of_enquiry', left(v_source, 160),
    'referred_by', left(v_referred_by, 160),
    'taxi_pvt', left(v_taxi_pvt, 40),
    'other_remarks', left(v_remarks, 2000)
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object('existing_customer', v_existing_cust);
  if v_remarks <> '' then
    v_data := v_data || jsonb_build_object('discount_notes', left(v_remarks, 2000));
  end if;

  update file_mov.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update file_mov.sales_submissions set
    registration_stage2_data = v_stage2,
    registration_stage2_saved_at = v_now,
    registration_stage2_saved_by = auth.uid(),
    registration_stage2_saved_by_name = actor_name,
    registration_sent_to_tl_at = case when v_so_resets then null else registration_sent_to_tl_at end,
    registration_sent_to_tl_by = case when v_so_resets then null else registration_sent_to_tl_by end,
    registration_sent_to_tl_by_name = case when v_so_resets then null else registration_sent_to_tl_by_name end,
    registration_tl_verified_at = case when v_so_resets then null else registration_tl_verified_at end,
    registration_tl_verified_by = case when v_so_resets then null else registration_tl_verified_by end,
    registration_tl_verifier_name = case when v_so_resets then null else registration_tl_verifier_name end,
    registration_sent_to_sm_at = case when v_so_resets then null else registration_sent_to_sm_at end,
    registration_sent_to_sm_by = case when v_so_resets then null else registration_sent_to_sm_by end,
    registration_sent_to_sm_by_name = case when v_so_resets then null else registration_sent_to_sm_by_name end
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage2_saved', b.id, b.revision, 'Total (A): Rs. ' || n_total_a::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov.verify_registration_tl(
  p_operation uuid,
  p_booking uuid,
  p_comments text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_comments text := nullif(left(btrim(coalesce(p_comments, '')), 2000), '');
  v_now timestamptz := now();
  s1 jsonb;
  s2 jsonb;
  v_missing text[] := array[]::text[];
  v_aadhaar_ok boolean := false;
  v_pan_ok boolean := false;
  v_photo_ok boolean := false;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'verify_registration_tl', 'booking', p_booking, 'comments', v_comments);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'invalid_state' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role='TL' and m.team_id=b.team_id)
      or m.role='Admin'
    )
  for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null or sub.registration_stage2_saved_at is null then
    raise exception 'registration_stages_required' using errcode='22023';
  end if;
  if sub.registration_sent_to_tl_at is null then
    raise exception 'registration_not_sent_to_tl' using errcode='22023';
  end if;

  s1 := coalesce(sub.registration_stage1_data, '{}'::jsonb);
  s2 := coalesce(sub.registration_stage2_data, '{}'::jsonb);

  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='pan' and d.status='ready') into v_pan_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='customer_photo' and d.status='ready') into v_photo_ok;

  if not v_aadhaar_ok then v_missing := array_append(v_missing, 'Aadhaar Card'); end if;
  if not v_pan_ok then v_missing := array_append(v_missing, 'PAN Card'); end if;
  if not v_photo_ok then v_missing := array_append(v_missing, 'Customer Photo'); end if;

  if btrim(coalesce(s1->>'customer_name','')) = '' then v_missing := array_append(v_missing, 'Customer Name'); end if;
  if btrim(coalesce(s1->>'relation_designation','')) = '' then v_missing := array_append(v_missing, 'S/o - D/o - W/o - Designation'); end if;
  if btrim(coalesce(s1->>'rto_name','')) = '' then v_missing := array_append(v_missing, 'RTO Name'); end if;
  if btrim(coalesce(s1->>'permanent_address','')) = '' then v_missing := array_append(v_missing, 'Permanent Address'); end if;
  if btrim(coalesce(s1->>'permanent_pin','')) !~ '^\d{6}$' then v_missing := array_append(v_missing, 'Permanent PIN'); end if;
  if btrim(coalesce(s1->>'temporary_address','')) = '' then v_missing := array_append(v_missing, 'Temporary Address'); end if;
  if btrim(coalesce(s1->>'temporary_pin','')) !~ '^\d{6}$' then v_missing := array_append(v_missing, 'Temporary PIN'); end if;
  if btrim(coalesce(s1->>'model','')) = '' then v_missing := array_append(v_missing, 'Model'); end if;
  if btrim(coalesce(s1->>'suffix','')) = '' then v_missing := array_append(v_missing, 'Suffix'); end if;
  if btrim(coalesce(s1->>'colour','')) = '' then v_missing := array_append(v_missing, 'Colour'); end if;
  if btrim(coalesce(s1->>'mobile_aadhaar','')) = '' then v_missing := array_append(v_missing, 'Mobile No. (Aadhaar)'); end if;
  if btrim(coalesce(s1->>'mobile_fastag','')) = '' then v_missing := array_append(v_missing, 'Mobile No. (FASTag)'); end if;
  if btrim(coalesce(s1->>'email','')) = '' then v_missing := array_append(v_missing, 'E-mail'); end if;
  if btrim(coalesce(s1->>'pan_no','')) = '' then v_missing := array_append(v_missing, 'PAN No.'); end if;
  if btrim(coalesce(s1->>'finance_source','')) not in ('dlr_dsa','customer') then v_missing := array_append(v_missing, 'Finance Source'); end if;
  if btrim(coalesce(s1->>'hypothecation','')) = '' then v_missing := array_append(v_missing, 'Hypothecation'); end if;
  if btrim(coalesce(s1->>'insurance_provider','')) not in ('nippon','direct') then v_missing := array_append(v_missing, 'Insurance Provider'); end if;
  if btrim(coalesce(s1->>'insurance_usage','')) not in ('private','taxi') then v_missing := array_append(v_missing, 'Insurance Category'); end if;
  if btrim(coalesce(s1->>'insurance_ncb','')) not in ('yes','no') then v_missing := array_append(v_missing, 'Insurance NCB'); end if;
  if coalesce(s1->>'insurance_ncb','') = 'yes' and btrim(coalesce(s1->>'insurance_ncb_pct','')) = '' then
    v_missing := array_append(v_missing, 'NCB %');
  end if;
  if btrim(coalesce(s1->>'driving_licence_no','')) = '' then v_missing := array_append(v_missing, 'Driving Licence No.'); end if;
  if btrim(coalesce(s1->>'nominee_name','')) = '' then v_missing := array_append(v_missing, 'Nominee Name'); end if;
  if btrim(coalesce(s1->>'nominee_age','')) = '' then v_missing := array_append(v_missing, 'Nominee Age'); end if;
  if btrim(coalesce(s1->>'nominee_relation','')) = '' then v_missing := array_append(v_missing, 'Nominee Relation'); end if;
  if btrim(coalesce(s1->>'delivery_date','')) !~ '^\d{4}-\d{2}-\d{2}$' then v_missing := array_append(v_missing, 'Delivery Date'); end if;
  if btrim(coalesce(s1->>'delivery_time','')) = '' then v_missing := array_append(v_missing, 'Delivery Time'); end if;
  if btrim(coalesce(s1->>'discount_details','')) = '' then v_missing := array_append(v_missing, 'Discount Details'); end if;

  if coalesce((s2->>'ex_showroom')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'Ex-Showroom Price'); end if;
  if coalesce(s1->>'insurance_provider','') = 'nippon' and coalesce((s2->>'insurance')::numeric, 0) <= 0 then
    v_missing := array_append(v_missing, 'Insurance Amount');
  end if;
  if coalesce((s2->>'road_tax')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'Road Tax'); end if;
  if coalesce((s2->>'rto_fees')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'RTO Fees'); end if;
  if coalesce((s2->>'fastag')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'FASTag'); end if;
  if coalesce(s2->>'existing_customer','') not in ('yes','no') then v_missing := array_append(v_missing, 'Existing Customer'); end if;
  if btrim(coalesce(s2->>'no_of_vehicle','')) = '' then v_missing := array_append(v_missing, 'No. of Vehicle'); end if;
  if btrim(coalesce(s2->>'taxi_pvt','')) = '' then v_missing := array_append(v_missing, 'Taxi / Pvt'); end if;
  if btrim(coalesce(s2->>'source_of_enquiry','')) = '' then v_missing := array_append(v_missing, 'Source of Enquiry'); end if;

  if array_length(v_missing, 1) > 0 then
    raise exception 'registration_incomplete_fields: %', array_to_string(v_missing, ', ') using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  update file_mov.bookings set
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    registration_tl_verified_at = v_now,
    registration_tl_verified_by = auth.uid(),
    registration_tl_verifier_name = actor_name,
    registration_tl_comments = v_comments
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.verified_by_tl', b.id, b.revision, coalesce(v_comments, 'Registration verified by Team Leader'));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.save_registration_stage1(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function file_mov.save_registration_stage2(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function file_mov.verify_registration_tl(uuid, uuid, text) owner to filesdigi_commands;

revoke all on function
  file_mov.save_registration_stage1(uuid, uuid, jsonb),
  file_mov.save_registration_stage2(uuid, uuid, jsonb),
  file_mov.verify_registration_tl(uuid, uuid, text)
from public, anon, authenticated, service_role;

grant execute on function
  file_mov.save_registration_stage1(uuid, uuid, jsonb),
  file_mov.save_registration_stage2(uuid, uuid, jsonb),
  file_mov.verify_registration_tl(uuid, uuid, text)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;
notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261222001600_structured_discount_split_and_invoice_flow.sql =====
-- Migration: 20261222001600_structured_discount_split_and_invoice_flow.sql
-- Adds structured multi-line discount breakdown (SO -> TL -> SM),
-- SM Bearership Split (TKM vs Nippon / Dealer), and
-- Invoice Treatment flow ('full' | 'partial' | 'none') with automatic Side 3 ledger sync.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

alter table file_mov.sales_submissions
  add column if not exists discount_items jsonb not null default '[]'::jsonb,
  add column if not exists sm_tkm_share numeric(12,2) not null default 0,
  add column if not exists sm_nippon_share numeric(12,2) not null default 0,
  add column if not exists discount_invoice_treatment text not null default 'full',
  add column if not exists discount_invoice_deduction numeric(12,2) not null default 0,
  add column if not exists discount_off_invoice numeric(12,2) not null default 0;

alter table file_mov.sales_submissions
  drop constraint if exists sales_submissions_discount_invoice_treatment_check;
alter table file_mov.sales_submissions
  add constraint sales_submissions_discount_invoice_treatment_check
  check (discount_invoice_treatment in ('full', 'partial', 'none'));

-- Helper: safely parse/normalize discount_items whether passed as a jsonb array or serialized json string
create or replace function file_mov_private.normalize_discount_items(p_raw jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_arr jsonb;
  elem jsonb;
  v_out jsonb := '[]'::jsonb;
  v_key text;
  v_label text;
  v_amt numeric;
  v_count integer := 0;
begin
  if p_raw is null then
    return '[]'::jsonb;
  end if;

  if jsonb_typeof(p_raw) = 'string' then
    begin
      if btrim(p_raw #>> '{}') = '' then
        return '[]'::jsonb;
      end if;
      v_arr := (p_raw #>> '{}')::jsonb;
    exception when others then
      return '[]'::jsonb;
    end;
  elsif jsonb_typeof(p_raw) = 'array' then
    v_arr := p_raw;
  else
    return '[]'::jsonb;
  end if;

  if jsonb_typeof(v_arr) <> 'array' then
    return '[]'::jsonb;
  end if;

  for elem in select value from jsonb_array_elements(v_arr) loop
    exit when v_count >= 30;
    if jsonb_typeof(elem) = 'object' then
      v_label := left(btrim(coalesce(elem->>'label', elem->>'key', '')), 80);
      v_key := left(lower(regexp_replace(coalesce(nullif(btrim(elem->>'key'), ''), v_label), '[^a-z0-9_]+', '_', 'g')), 60);
      begin
        v_amt := round(greatest(0, coalesce((elem->>'amount')::numeric, 0)), 2);
      exception when others then
        v_amt := 0;
      end;
      if v_label <> '' and v_amt > 0 then
        v_out := v_out || jsonb_build_array(
          jsonb_build_object(
            'key', coalesce(nullif(v_key, ''), 'other_discount'),
            'label', v_label,
            'amount', v_amt
          )
        );
        v_count := v_count + 1;
      end if;
    end if;
  end loop;

  return v_out;
end $$;

create or replace function file_mov_private.sum_discount_items(p_items jsonb) returns numeric
language sql immutable set search_path = '' as $$
  select round(coalesce(sum(greatest(0, coalesce((elem->>'amount')::numeric, 0))), 0), 2)
  from jsonb_array_elements(
    case
      when p_items is not null and jsonb_typeof(p_items) = 'array' then p_items
      else '[]'::jsonb
    end
  ) as elem;
$$;

-- Allow 'discount_items' inside bookings.data JSONB drafts
create or replace function file_mov_private.valid_booking_draft(p_data jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  item record;
  value text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 24000 then
    return false;
  end if;

  for item in select * from jsonb_each(p_data) loop
    if item.key <> all(array[
      'customer_code','booking_number','enquiry_number','booking_date','tl_name',
      'gst_billing','registration_type','customer_name','communication_address',
      'contact_person','mobile','email','pin','model','model_2','suffix_1','suffix_2','colour_1','colour_2',
      'interior_colour','special_request','registration_same','registration_name',
      'registration_address','registration_pin','registration_model','registration_suffix',
      'registration_colour','requested_discount','discount_items','existing_customer','discount_notes',
      'purchase_mode','financier_name','nominee_name','nominee_relation','likely_delivery_date'
    ]) or jsonb_typeof(item.value) <> 'string' then
      return false;
    end if;

    value := item.value #>> '{}';
    if length(value) > (
      case
        when item.key = 'discount_items' then 4000
        when item.key in ('communication_address','special_request','registration_address','discount_notes') then 2000
        else 200
      end
    ) then
      return false;
    end if;
  end loop;

  if coalesce(p_data->>'gst_billing','') not in ('','yes','no')
     or coalesce(p_data->>'registration_type','') not in ('','permanent','temporary')
     or coalesce(p_data->>'existing_customer','') not in ('','yes','no')
     or coalesce(p_data->>'purchase_mode','') not in ('','cash','in_house_finance','own_finance') then
    return false;
  end if;

  if coalesce(p_data->>'booking_date','') <> '' then
    if p_data->>'booking_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    begin
      perform (p_data->>'booking_date')::date;
    exception when others then
      return false;
    end;
  end if;

  if coalesce(p_data->>'likely_delivery_date','') <> '' then
    if p_data->>'likely_delivery_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    begin
      perform (p_data->>'likely_delivery_date')::date;
    exception when others then
      return false;
    end;
  end if;

  return coalesce(p_data->>'pin','') ~ '^$|^[0-9]{6}$'
     and coalesce(p_data->>'registration_pin','') ~ '^$|^[0-9]{6}$'
     and coalesce(p_data->>'requested_discount','') ~ '^$|^[0-9]{1,8}(\.[0-9]{1,2})?$';
end $$;

-- Sync normalized discount_items on save_booking_draft when sales_submissions exists
create or replace function file_mov.save_booking_draft(
  p_operation uuid,
  p_membership uuid,
  p_data jsonb,
  p_confirmed boolean,
  p_booking uuid default null,
  p_revision integer default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  scope file_mov.memberships;
  booking file_mov.bookings;
  saved file_mov_private.command_results;
  request jsonb;
  actor_name text;
  v_norm_order text;
  v_items jsonb;
  v_req_disc numeric(12,2);
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into scope from file_mov.memberships where id=p_membership and staff_id=auth.uid() and role='SO' and active for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid() and active for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_operation is null or p_confirmed is distinct from true or not file_mov_private.valid_booking_draft(p_data)
     or (p_booking is null and p_revision is not null) or (p_booking is not null and (p_revision is null or p_revision<1)) then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || p_operation::text, 0));
  request := jsonb_build_object('command','save_booking_draft','membership',p_membership,'booking',p_booking,'revision',p_revision,'data',p_data,'confirmed',p_confirmed);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input<>request then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  v_norm_order := upper(regexp_replace(btrim(coalesce(p_data->>'booking_number', '')), '\s+', '', 'g'));
  if v_norm_order <> '' then
    if exists (
      select 1 from file_mov.bookings b
      where b.branch_id = scope.branch_id
        and b.deleted_at is null
        and (p_booking is null or b.id <> p_booking)
        and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order
    ) then
      raise exception 'duplicate_order_id' using errcode='22023';
    end if;
  end if;

  if p_booking is null then
    insert into file_mov.bookings(branch_id,team_id,so_id,so_name,data,form_version)
    values(scope.branch_id,scope.team_id,auth.uid(),actor_name,p_data,2)
    returning * into booking;
  else
    select * into booking from file_mov.bookings where id=p_booking for update;
    if not found or booking.deleted_at is not null or booking.so_id<>auth.uid() or booking.branch_id<>scope.branch_id or booking.team_id<>scope.team_id then
      raise exception 'forbidden' using errcode='42501';
    end if;
    if booking.revision<>p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
    if booking.state<>'draft' then raise exception 'invalid_transition' using errcode='22023'; end if;
    update file_mov.bookings set data=p_data,form_version=2,revision=revision+1,updated_at=now() where id=booking.id returning * into booking;
  end if;

  v_items := file_mov_private.normalize_discount_items(p_data->'discount_items');
  begin
    v_req_disc := coalesce(nullif(btrim(coalesce(p_data->>'requested_discount', '')), '')::numeric, 0);
  exception when others then
    v_req_disc := 0;
  end;
  if jsonb_array_length(v_items) > 0 then
    v_req_disc := file_mov_private.sum_discount_items(v_items);
  end if;

  update file_mov.sales_submissions set
    discount_items = case when p_data ? 'discount_items' then v_items else discount_items end,
    proposed_discount = case when discount_verified_at is null then v_req_disc else proposed_discount end
  where booking_id = booking.id;

  insert into file_mov.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version)
  values(booking.id,booking.revision,booking.data,auth.uid(),actor_name,booking.form_version);

  perform file_mov_private.claim_stock_block_for_booking(booking, auth.uid(), actor_name);

  insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision)
  values(scope.branch_id,auth.uid(),case when p_booking is null then 'booking.draft_created' else 'booking.draft_updated' end,booking.id,booking.revision);

  insert into file_mov_private.command_results values(auth.uid(),p_operation,request,booking.id);
  return booking.id;
end $$;

-- Update save_registration_stage2 so structured discount_items persist on Stage 2 + sales_submissions
create or replace function file_mov.save_registration_stage2(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  n_ex_showroom numeric := greatest(0, coalesce((p_payload->>'ex_showroom')::numeric, 0));
  n_tcs numeric := greatest(0, coalesce((p_payload->>'tcs')::numeric, 0));
  n_insurance numeric := greatest(0, coalesce((p_payload->>'insurance')::numeric, 0));
  n_road_tax numeric := greatest(0, coalesce((p_payload->>'road_tax')::numeric, 0));
  n_ext_warranty numeric := greatest(0, coalesce((p_payload->>'extended_warranty')::numeric, 0));
  n_smiles numeric := greatest(0, coalesce((p_payload->>'smiles')::numeric, 0));
  n_rto_fees numeric := greatest(0, coalesce((p_payload->>'rto_fees')::numeric, 0));
  n_fastag numeric := greatest(0, coalesce((p_payload->>'fastag')::numeric, 0));
  n_vtd numeric := greatest(0, coalesce((p_payload->>'vtd')::numeric, 0));
  n_basic_acc numeric := greatest(0, coalesce((p_payload->>'basic_acc')::numeric, 0));
  n_temp_fee numeric := greatest(0, coalesce((p_payload->>'temp_fee')::numeric, 0));
  n_total_a numeric;
  n_discounts_e numeric := greatest(0, coalesce((p_payload->>'discounts_e')::numeric, 0));
  n_cash_vas numeric := greatest(0, coalesce((p_payload->>'cash_vas_amount')::numeric, 0));
  n_add_discount numeric := greatest(0, coalesce((p_payload->>'additional_discount')::numeric, 0));
  v_existing_cust text := lower(btrim(coalesce(p_payload->>'existing_customer', 'no')));
  v_no_of_veh text := btrim(coalesce(p_payload->>'no_of_vehicle', ''));
  v_source text := btrim(coalesce(p_payload->>'source_of_enquiry', ''));
  v_referred_by text := btrim(coalesce(p_payload->>'referred_by', ''));
  v_taxi_pvt text := btrim(coalesce(p_payload->>'taxi_pvt', ''));
  v_remarks text := btrim(coalesce(p_payload->>'other_remarks', ''));
  v_comp_items jsonb := coalesce(p_payload->'complimentary_items', '[]'::jsonb);
  v_has_disc_items boolean := (p_payload ? 'discount_items') and jsonb_typeof(p_payload->'discount_items') = 'array';
  v_disc_items jsonb := '[]'::jsonb;
  v_stage2 jsonb;
  v_data jsonb;
  v_so_resets boolean := false;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage2', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      m.role = 'Admin'
      or (m.role='TL' and m.team_id=b.team_id)
      or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
    )
  order by case m.role when 'TL' then 1 when 'Admin' then 2 else 3 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null then
    raise exception 'stage1_required' using errcode='22023';
  end if;

  if n_ex_showroom <= 0 then
    raise exception 'ex_showroom_required' using errcode='22023';
  end if;
  if v_existing_cust not in ('yes', 'no') then
    v_existing_cust := 'no';
  end if;
  if jsonb_typeof(v_comp_items) <> 'array' then
    v_comp_items := '[]'::jsonb;
  end if;

  if v_has_disc_items then
    v_disc_items := file_mov_private.normalize_discount_items(p_payload->'discount_items');
    n_discounts_e := file_mov_private.sum_discount_items(v_disc_items);
  else
    v_disc_items := coalesce(sub.discount_items, '[]'::jsonb);
  end if;

  n_total_a := n_ex_showroom + n_tcs + n_insurance + n_road_tax + n_ext_warranty + n_smiles + n_rto_fees + n_fastag + n_vtd + n_basic_acc + n_temp_fee;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  v_stage2 := jsonb_build_object(
    'ex_showroom', n_ex_showroom,
    'tcs', n_tcs,
    'insurance', n_insurance,
    'road_tax', n_road_tax,
    'extended_warranty', n_ext_warranty,
    'smiles', n_smiles,
    'rto_fees', n_rto_fees,
    'fastag', n_fastag,
    'vtd', n_vtd,
    'basic_acc', n_basic_acc,
    'temp_fee', n_temp_fee,
    'total_a', n_total_a,
    'discounts_e', n_discounts_e,
    'discount_items', v_disc_items,
    'cash_vas_amount', n_cash_vas,
    'existing_customer', v_existing_cust,
    'no_of_vehicle', left(v_no_of_veh, 40),
    'complimentary_items', v_comp_items,
    'additional_discount', n_add_discount,
    'source_of_enquiry', left(v_source, 160),
    'referred_by', left(v_referred_by, 160),
    'taxi_pvt', left(v_taxi_pvt, 40),
    'other_remarks', left(v_remarks, 2000)
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object('existing_customer', v_existing_cust);
  if v_remarks <> '' then
    v_data := v_data || jsonb_build_object('discount_notes', left(v_remarks, 2000));
  end if;
  if v_has_disc_items then
    v_data := v_data || jsonb_build_object(
      'discount_items', left(v_disc_items::text, 4000),
      'requested_discount', n_discounts_e::text
    );
  end if;

  update file_mov.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update file_mov.sales_submissions set
    registration_stage2_data = v_stage2,
    registration_stage2_saved_at = v_now,
    registration_stage2_saved_by = auth.uid(),
    registration_stage2_saved_by_name = actor_name,
    discount_items = case when v_has_disc_items then v_disc_items else discount_items end,
    proposed_discount = case when discount_verified_at is null and v_has_disc_items then n_discounts_e else proposed_discount end,
    registration_sent_to_tl_at = case when v_so_resets then null else registration_sent_to_tl_at end,
    registration_sent_to_tl_by = case when v_so_resets then null else registration_sent_to_tl_by end,
    registration_sent_to_tl_by_name = case when v_so_resets then null else registration_sent_to_tl_by_name end,
    registration_tl_verified_at = case when v_so_resets then null else registration_tl_verified_at end,
    registration_tl_verified_by = case when v_so_resets then null else registration_tl_verified_by end,
    registration_tl_verifier_name = case when v_so_resets then null else registration_tl_verifier_name end,
    registration_sent_to_sm_at = case when v_so_resets then null else registration_sent_to_sm_at end,
    registration_sent_to_sm_by = case when v_so_resets then null else registration_sent_to_sm_by end,
    registration_sent_to_sm_by_name = case when v_so_resets then null else registration_sent_to_sm_by_name end
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage2_saved', b.id, b.revision, 'Total (A): Rs. ' || n_total_a::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- Drop previous 6-arg signature before recreating extended verify_discount_sm
drop function if exists file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text);

create or replace function file_mov.verify_discount_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_approved_discount numeric default 0,
  p_existing_customer boolean default false,
  p_remarks text default null,
  p_tkm_share numeric default null,
  p_nippon_share numeric default null,
  p_invoice_treatment text default 'full',
  p_invoice_deduction numeric default null,
  p_discount_items jsonb default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_disc numeric(12,2);
  v_tkm numeric(12,2);
  v_nippon numeric(12,2);
  v_treatment text;
  v_inv_ded numeric(12,2);
  v_off_inv numeric(12,2);
  v_rem text;
  v_new_data jsonb;
  v_has_balance boolean := false;
  v_next_state text;
  v_has_items boolean := (p_discount_items is not null) and jsonb_typeof(p_discount_items) = 'array';
  v_norm_items jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_disc := round(coalesce(p_approved_discount, 0), 2);
  if v_disc < 0 then
    raise exception 'invalid_discount' using errcode='22023';
  end if;

  if p_tkm_share is not null or p_nippon_share is not null then
    v_tkm := round(coalesce(p_tkm_share, 0), 2);
    v_nippon := round(coalesce(p_nippon_share, 0), 2);
    if v_tkm < 0 or v_nippon < 0 or abs((v_tkm + v_nippon) - v_disc) > 0.01 then
      raise exception 'discount_split_mismatch' using errcode='22023';
    end if;
  else
    -- Backward-compatible default when split params are omitted by legacy callers
    v_tkm := 0;
    v_nippon := v_disc;
  end if;

  v_treatment := lower(btrim(coalesce(p_invoice_treatment, 'full')));
  if v_treatment not in ('full', 'partial', 'none') then
    raise exception 'invalid_invoice_treatment' using errcode='22023';
  end if;

  if v_treatment = 'full' then
    v_inv_ded := v_disc;
    v_off_inv := 0;
  elsif v_treatment = 'none' then
    v_inv_ded := 0;
    v_off_inv := v_disc;
  else
    if v_disc <= 0 or coalesce(p_invoice_deduction, -1) <= 0 or p_invoice_deduction >= v_disc then
      raise exception 'invalid_partial_deduction' using errcode='22023';
    end if;
    v_inv_ded := round(p_invoice_deduction, 2);
    v_off_inv := round(v_disc - v_inv_ded, 2);
  end if;

  if v_has_items then
    v_norm_items := file_mov_private.normalize_discount_items(p_discount_items);
  end if;

  v_rem := nullif(btrim(coalesce(p_remarks, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_discount_sm',
    'booking', p_booking,
    'revision', p_revision,
    'discount', v_disc,
    'tkm_share', v_tkm,
    'nippon_share', v_nippon,
    'invoice_treatment', v_treatment,
    'invoice_deduction', v_inv_ded,
    'existing', coalesce(p_existing_customer, false),
    'remarks', v_rem,
    'items', case when v_has_items then v_norm_items else null end
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'sm_review' then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null or handoff.tl_checked_at is null then
    raise exception 'tl_approval_required' using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = b.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_no is not null
      and receipt_document_id is not null
  ) into v_has_balance;

  v_next_state := b.state;
  if b.state = 'sm_review' then
    if handoff.registration_sent_to_sm_at is not null then
      v_next_state := 'bo_review';
    elsif handoff.allocation_ref is not null then
      v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
    end if;
  end if;

  v_new_data := jsonb_set(
    coalesce(b.data, '{}'::jsonb),
    '{existing_customer}',
    to_jsonb(case when coalesce(p_existing_customer, false) then 'yes' else 'no' end)
  );

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = b.id returning * into b;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id) values(b.id, b.branch_id) on conflict(booking_id) do nothing;
  end if;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    approved_discount = v_disc,
    sm_tkm_share = v_tkm,
    sm_nippon_share = v_nippon,
    discount_invoice_treatment = v_treatment,
    discount_invoice_deduction = v_inv_ded,
    discount_off_invoice = v_off_inv,
    discount_items = case when v_has_items then v_norm_items else discount_items end,
    discount_verified_at = now(),
    discount_verified_by = auth.uid(),
    discount_verifier_name = actor_name,
    discount_remarks = v_rem,
    sm_approved_at = now(),
    sm_approved_by = auth.uid(),
    sm_approver_name = actor_name
  where booking_id = b.id;

  insert into file_mov.finance_ledger_entries(booking_id, branch_id, dealer_discount, tkm_target, updated_by, updated_by_name)
  values(b.id, b.branch_id, v_nippon, v_tkm, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    dealer_discount = case
      when file_mov.finance_ledger_entries.month_closed_ym is null then excluded.dealer_discount
      else file_mov.finance_ledger_entries.dealer_discount
    end,
    tkm_target = case
      when file_mov.finance_ledger_entries.month_closed_ym is null then excluded.tkm_target
      else file_mov.finance_ledger_entries.tkm_target
    end,
    updated_at = now();

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'booking.discount_verified_by_sm',
    b.id,
    b.revision,
    'Discount Rs. ' || v_disc::text || ' (TKM: Rs. ' || v_tkm::text || ', Nippon: Rs. ' || v_nippon::text || ', Invoice: ' || v_treatment || ' Rs. ' || v_inv_ded::text || ')'
  );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov_private.normalize_discount_items(jsonb) owner to filesdigi_commands;
alter function file_mov_private.sum_discount_items(jsonb) owner to filesdigi_commands;
alter function file_mov_private.valid_booking_draft(jsonb) owner to filesdigi_commands;
alter function file_mov.save_booking_draft(uuid, uuid, jsonb, boolean, uuid, integer) owner to filesdigi_commands;
alter function file_mov.save_registration_stage2(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb) owner to filesdigi_commands;

revoke all on function
  file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261222001800_bo_finalise_stage1_pdi_insurance_flow.sql =====
-- Migration: 20261222001800_bo_finalise_stage1_pdi_insurance_flow.sql
-- Adds:
--   1. Back Office Stage 1 Editable Review & Finalisation gate (`bo_stage1_finalised_at`) before PDI / Insurance / Accessories dispatches.
--   2. Dedicated PDI department dispatch (`dispatch_bo_department(..., 'pdi')`), strict `PDI` RLS scoping (`can_read_booking_id`),
--      and `record_pdi_inspection` RPC (with editable Likely Delivery Date).
--   3. Demo PDI account (`pdi@test.com` / password `test`) in Kalamassery branch.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

alter table file_mov.bo_preparations
  add column if not exists bo_stage1_finalised_at timestamptz null,
  add column if not exists bo_stage1_finalised_by uuid null references file_mov.staff(id),
  add column if not exists bo_stage1_finalised_by_name text null,
  add column if not exists pdi_dispatched_at timestamptz null,
  add column if not exists pdi_dispatched_by uuid null references file_mov.staff(id),
  add column if not exists pdi_completed_at timestamptz null;

-- 1. Update file_mov_private.can_read_booking_id to enforce strict branch + PDI dispatch scoping
create or replace function file_mov_private.can_read_booking_id(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from file_mov.bookings b
    where b.id=p_booking and (
      file_mov_private.can_read_booking(b.branch_id,b.team_id,b.so_id)
      or exists(
        select 1 from file_mov.memberships m where m.staff_id=auth.uid() and m.active and m.branch_id=b.branch_id and m.role in ('Admin','BO','Cashier','Finance')
      )
      or (
        b.state not in ('draft','tl_review','sm_review') and exists(
          select 1 from file_mov.memberships m where m.staff_id=auth.uid() and m.active and m.branch_id=b.branch_id and (
            m.role in ('Admin','BO','Finance')
            or (m.role='PDI' and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.pdi_dispatched_at is not null))
            or (m.role='Insurance' and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.insurance_dispatched_at is not null))
            or (m.role in ('Accounts','Cashier') and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.accounts_dispatched_at is not null))
            or (m.role='Accessories' and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.accessories_dispatched_at is not null))
            or (m.role='Security' and (
              exists(select 1 from file_mov.delivery_records d where d.booking_id=b.id and d.financial_closure_at is not null)
              or b.state in ('bo_review', 'archived')
            ))
          )
        )
      )
    )
  )
$$;

-- 2. Back Office Stage 1 Editable Finalisation RPC
create or replace function file_mov.bo_finalise_stage1(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_now timestamptz := now();
  v_cust_name text := btrim(coalesce(p_payload->>'customer_name', ''));
  v_rel_desig text := btrim(coalesce(p_payload->>'relation_designation', ''));
  v_rto text := btrim(coalesce(p_payload->>'rto_name', ''));
  v_perm_addr text := btrim(coalesce(p_payload->>'permanent_address', ''));
  v_perm_pin text := btrim(coalesce(p_payload->>'permanent_pin', ''));
  v_temp_same boolean := coalesce((p_payload->>'temporary_same_as_permanent')::boolean, false);
  v_temp_addr text := btrim(coalesce(p_payload->>'temporary_address', ''));
  v_temp_pin text := btrim(coalesce(p_payload->>'temporary_pin', ''));
  v_model text := btrim(coalesce(p_payload->>'model', ''));
  v_suffix text := btrim(coalesce(p_payload->>'suffix', ''));
  v_colour text := btrim(coalesce(p_payload->>'colour', ''));
  v_mob_aadhaar text := btrim(coalesce(p_payload->>'mobile_aadhaar', ''));
  v_mob_fastag text := btrim(coalesce(p_payload->>'mobile_fastag', ''));
  v_email text := btrim(coalesce(p_payload->>'email', ''));
  v_pan text := upper(btrim(coalesce(p_payload->>'pan_no', '')));
  v_fin_source text := lower(btrim(coalesce(p_payload->>'finance_source', 'customer')));
  v_hypo text := btrim(coalesce(p_payload->>'hypothecation', ''));
  v_ins_provider text := lower(btrim(coalesce(p_payload->>'insurance_provider', 'nippon')));
  v_ins_usage text := lower(btrim(coalesce(p_payload->>'insurance_usage', 'private')));
  v_ncb text := lower(btrim(coalesce(p_payload->>'insurance_ncb', 'no')));
  v_ncb_pct text := btrim(coalesce(p_payload->>'insurance_ncb_pct', ''));
  v_ins_sr text := btrim(coalesce(p_payload->>'insurance_special_request', ''));
  v_dl text := btrim(coalesce(p_payload->>'driving_licence_no', ''));
  v_nom_name text := btrim(coalesce(p_payload->>'nominee_name', ''));
  v_nom_age text := btrim(coalesce(p_payload->>'nominee_age', ''));
  v_nom_rel text := btrim(coalesce(p_payload->>'nominee_relation', ''));
  v_del_date text := btrim(coalesce(p_payload->>'delivery_date', ''));
  v_del_time text := btrim(coalesce(p_payload->>'delivery_time', ''));
  v_disc_details text := btrim(coalesce(p_payload->>'discount_details', ''));
  v_photo_id_text text := btrim(coalesce(p_payload->>'customer_photo_document_id', ''));
  v_stage1 jsonb;
  v_data jsonb;
  v_reg_same text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'bo_finalise_stage1',
    'booking', p_booking,
    'revision', p_revision,
    'payload', p_payload
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('bo_review', 'allocated') then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if v_temp_same then
    v_temp_addr := v_perm_addr;
    v_temp_pin := v_perm_pin;
  end if;

  if v_cust_name = '' or v_rto = '' or v_perm_addr = '' or v_perm_pin !~ '^\d{6}$' then
    raise exception 'registration_identity_required' using errcode='22023';
  end if;
  if v_temp_pin <> '' and v_temp_pin !~ '^\d{6}$' then
    raise exception 'invalid_temp_pin' using errcode='22023';
  end if;
  if v_mob_aadhaar = '' or v_pan = '' then
    raise exception 'contact_pan_required' using errcode='22023';
  end if;
  if v_fin_source not in ('dlr_dsa', 'customer') then
    v_fin_source := 'customer';
  end if;
  if v_ins_provider not in ('nippon', 'direct') then v_ins_provider := 'nippon'; end if;
  if v_ins_usage not in ('private', 'taxi') then v_ins_usage := 'private'; end if;
  if v_ncb not in ('yes', 'no') then v_ncb := 'no'; end if;
  if v_del_date <> '' then
    if v_del_date !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'invalid_delivery_date' using errcode='22023';
    end if;
    perform v_del_date::date;
  end if;

  if v_model = '' then v_model := coalesce(b.data->>'model', ''); end if;
  if v_suffix = '' then v_suffix := coalesce(b.data->>'suffix_1', ''); end if;
  if v_colour = '' then v_colour := coalesce(b.data->>'colour_1', ''); end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();
  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;

  if v_photo_id_text = '' and sub.registration_stage1_data is not null then
    v_photo_id_text := coalesce(sub.registration_stage1_data->>'customer_photo_document_id', '');
  end if;

  v_stage1 := jsonb_build_object(
    'customer_name', left(v_cust_name, 200),
    'relation_designation', left(v_rel_desig, 200),
    'rto_name', left(v_rto, 120),
    'permanent_address', left(v_perm_addr, 2000),
    'permanent_pin', v_perm_pin,
    'temporary_same_as_permanent', v_temp_same,
    'temporary_address', left(v_temp_addr, 2000),
    'temporary_pin', v_temp_pin,
    'model', left(v_model, 120),
    'suffix', left(v_suffix, 120),
    'colour', left(v_colour, 120),
    'mobile_aadhaar', left(v_mob_aadhaar, 30),
    'mobile_fastag', left(coalesce(nullif(v_mob_fastag, ''), v_mob_aadhaar), 30),
    'email', left(v_email, 200),
    'pan_no', left(v_pan, 20),
    'finance_source', v_fin_source,
    'hypothecation', left(v_hypo, 240),
    'insurance_provider', v_ins_provider,
    'insurance_usage', v_ins_usage,
    'insurance_ncb', v_ncb,
    'insurance_ncb_pct', left(v_ncb_pct, 10),
    'insurance_special_request', left(v_ins_sr, 300),
    'driving_licence_no', left(v_dl, 40),
    'nominee_name', left(v_nom_name, 160),
    'nominee_age', left(v_nom_age, 10),
    'nominee_relation', left(v_nom_rel, 80),
    'delivery_date', v_del_date,
    'delivery_time', left(v_del_time, 30),
    'discount_details', left(v_disc_details, 500),
    'customer_photo_document_id', nullif(v_photo_id_text, '')
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object(
    'registration_name', left(v_cust_name, 200),
    'registration_address', left(v_perm_addr, 2000),
    'registration_pin', v_perm_pin,
    'registration_model', left(v_model, 200),
    'registration_suffix', left(v_suffix, 200),
    'registration_colour', left(v_colour, 200),
    'model', left(v_model, 200),
    'suffix_1', left(v_suffix, 200),
    'colour_1', left(v_colour, 200),
    'mobile', left(v_mob_aadhaar, 200),
    'email', left(v_email, 200),
    'nominee_name', left(v_nom_name, 200),
    'nominee_relation', left(v_nom_rel, 200)
  );
  if v_del_date <> '' then
    v_data := v_data || jsonb_build_object('likely_delivery_date', v_del_date);
  end if;
  if v_hypo <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo, 200));
  end if;

  v_reg_same := case
    when coalesce(v_data->>'registration_name','') = coalesce(v_data->>'customer_name','')
      and coalesce(v_data->>'registration_address','') = coalesce(v_data->>'communication_address','')
      and coalesce(v_data->>'registration_pin','') = coalesce(v_data->>'pin','')
      and coalesce(v_data->>'registration_model','') = coalesce(v_data->>'model','')
      and coalesce(v_data->>'registration_suffix','') = coalesce(v_data->>'suffix_1','')
      and coalesce(v_data->>'registration_colour','') = coalesce(v_data->>'colour_1','')
    then 'yes' else 'no'
  end;
  v_data := v_data || jsonb_build_object('registration_same', v_reg_same);

  update file_mov.bookings set
    state = 'bo_review',
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  if sub.booking_id is not null then
    update file_mov.sales_submissions set
      registration_stage1_data = v_stage1,
      registration_stage1_saved_at = coalesce(registration_stage1_saved_at, v_now),
      tl_confirmed_delivery_date = case when v_del_date <> '' then v_del_date::date else tl_confirmed_delivery_date end
    where booking_id = b.id;
  end if;

  insert into file_mov.bo_preparations(booking_id, branch_id, bo_stage1_finalised_at, bo_stage1_finalised_by, bo_stage1_finalised_by_name)
    values(b.id, b.branch_id, v_now, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    bo_stage1_finalised_at = v_now,
    bo_stage1_finalised_by = auth.uid(),
    bo_stage1_finalised_by_name = actor_name,
    updated_at = v_now;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.stage1_finalised', b.id, b.revision, v_cust_name || ' · ' || v_rto);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
exception
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'invalid_delivery_date' using errcode='22023';
end $$;

-- 3. Dedicated PDI Inspection RPC (callable by PDI role after PDI dispatch, or BO/Admin)
create or replace function file_mov.record_pdi_inspection(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_status text,
  p_inspector text,
  p_notes text,
  p_likely_delivery_date date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_status text;
  v_inspector text;
  v_notes text;
  v_now timestamptz := now();
  v_data jsonb;
  v_s1 jsonb;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_status := btrim(lower(coalesce(p_status, '')));
  if v_status not in ('passed', 'rework', 'failed') then
    raise exception 'invalid_pdi_status' using errcode='22023';
  end if;
  v_inspector := nullif(btrim(coalesce(p_inspector, '')), '');
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');
  if v_inspector is null then
    raise exception 'inspector_name_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'record_pdi_inspection',
    'booking', p_booking,
    'revision', p_revision,
    'status', v_status,
    'inspector', v_inspector,
    'notes', v_notes,
    'delivery_date', p_likely_delivery_date
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and m.role in ('PDI', 'BO', 'Admin')
  order by case m.role when 'PDI' then 1 when 'BO' then 2 else 3 end
  limit 1;
  if caller_role is null then raise exception 'forbidden' using errcode='42501'; end if;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from file_mov.bo_preparations where booking_id = b.id for update;
  if caller_role = 'PDI' and prep.pdi_dispatched_at is null then
    raise exception 'pdi_not_dispatched' using errcode='42501';
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  update file_mov.bo_preparations set
    pdi_dispatched_at = coalesce(pdi_dispatched_at, v_now),
    pdi_status = v_status,
    pdi_inspector_name = left(v_inspector, 160),
    pdi_notes = left(v_notes, 2000),
    pdi_recorded_at = v_now,
    pdi_completed_at = case when v_status = 'passed' then v_now else null end,
    pdi_completed_by = auth.uid(),
    updated_at = v_now
  where booking_id = b.id;

  v_data := coalesce(b.data, '{}'::jsonb);
  if p_likely_delivery_date is not null then
    v_data := v_data || jsonb_build_object('likely_delivery_date', to_char(p_likely_delivery_date, 'YYYY-MM-DD'));
    select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
    if found then
      v_s1 := coalesce(sub.registration_stage1_data, '{}'::jsonb) || jsonb_build_object('delivery_date', to_char(p_likely_delivery_date, 'YYYY-MM-DD'));
      update file_mov.sales_submissions set
        tl_confirmed_delivery_date = p_likely_delivery_date,
        registration_stage1_data = v_s1
      where booking_id = b.id;
    end if;
  end if;

  update file_mov.bookings set
    state = 'bo_review',
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(
      b.branch_id,
      auth.uid(),
      'pdi.recorded',
      b.id,
      b.revision,
      v_status || coalesce(' · Del: ' || to_char(p_likely_delivery_date, 'YYYY-MM-DD'), '')
    );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 4. Update dispatch_bo_department to support 'pdi' and enforce BO Stage 1 Finalisation gate (preserving backward compatibility when pdi_status = 'passed')
create or replace function file_mov.dispatch_bo_department(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_target_dept text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_dept text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_dept := btrim(lower(coalesce(p_target_dept, '')));
  if v_dept not in ('pdi', 'insurance', 'accounts', 'accessories') then
    raise exception 'invalid_target_department' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'dispatch_bo_department',
    'booking', p_booking,
    'revision', p_revision,
    'target_dept', v_dept
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;

  if v_dept = 'pdi' then
    if prep.pdi_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    update file_mov.bo_preparations set pdi_dispatched_at=now(), pdi_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'insurance' then
    if prep.insurance_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null and prep.pdi_status is distinct from 'passed' then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    update file_mov.bo_preparations set insurance_dispatched_at=now(), insurance_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accounts' then
    if prep.accounts_dispatched_at is not null then return b.id; end if;
    if prep.insurance_dispatched_at is null then
      raise exception 'insurance_dispatch_required_before_accounts' using errcode='22023';
    end if;
    if prep.insurance_completed_at is null then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
    end if;
    update file_mov.bo_preparations set accounts_dispatched_at=now(), accounts_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accessories' then
    if prep.accessories_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null and prep.pdi_status is distinct from 'passed' then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    update file_mov.bo_preparations set accessories_dispatched_at=now(), accessories_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;
  end if;

  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.dispatched_' || v_dept, b.id, b.revision, v_dept);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov_private.can_read_booking_id(uuid) owner to filesdigi_commands;
alter function file_mov.bo_finalise_stage1(uuid, uuid, integer, jsonb) owner to filesdigi_commands;
alter function file_mov.record_pdi_inspection(uuid, uuid, integer, text, text, text, date) owner to filesdigi_commands;
alter function file_mov.dispatch_bo_department(uuid, uuid, integer, text) owner to filesdigi_commands;

revoke all on function
  file_mov.bo_finalise_stage1(uuid, uuid, integer, jsonb),
  file_mov.record_pdi_inspection(uuid, uuid, integer, text, text, text, date),
  file_mov.dispatch_bo_department(uuid, uuid, integer, text)
from public, anon, authenticated, service_role;

grant execute on function
  file_mov.bo_finalise_stage1(uuid, uuid, integer, jsonb),
  file_mov.record_pdi_inspection(uuid, uuid, integer, text, text, text, date),
  file_mov.dispatch_bo_department(uuid, uuid, integer, text)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

-- 5. Seed Demo PDI Officer Login (pdi@test.com / Password: test) in Kalamassery branch
do $$
declare
  v_id uuid;
  v_branch uuid := 'b1000000-0000-0000-0000-000000000001';
begin
  select id into v_id from auth.users where email = 'pdi@test.com';
  if v_id is null then
    v_id := gen_random_uuid();
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token,
      email_change, email_change_token_new, recovery_token
    ) values (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
      'pdi@test.com', extensions.crypt('test', extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
    );
    insert into auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), v_id, v_id::text, jsonb_build_object('sub', v_id, 'email', 'pdi@test.com'), 'email', now(), now(), now()
    );
  end if;

  insert into file_mov.staff(id, display_name, active)
  values(v_id, 'Demo PDI Officer', true)
  on conflict (id) do update set display_name = excluded.display_name, active = true;

  if exists(select 1 from file_mov.branches where id = v_branch) then
    insert into file_mov.memberships(staff_id, branch_id, team_id, role, active)
    values(v_id, v_branch, null, 'PDI', true)
    on conflict (staff_id, branch_id, team_id, role) do update set active = true;
  end if;
end $$;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261222001900_fix_can_read_booking_id_pdi.sql =====
-- Migration: 20261222001900_fix_can_read_booking_id_pdi.sql
-- Restore strict pre-handover Admin/BO draft exclusion from 20261222000200 while preserving PDI dispatch scoping.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov_private.can_read_booking_id(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from file_mov.bookings b
    where b.id = p_booking and (
      file_mov_private.can_read_booking(b.branch_id, b.team_id, b.so_id)
      or exists(
        select 1 from file_mov.memberships m
        where m.staff_id = auth.uid()
          and m.active
          and m.branch_id = b.branch_id
          and m.role in ('Cashier', 'Finance')
      )
      or (
        b.state not in ('draft', 'cashier_review', 'tl_review', 'sm_review') and exists(
          select 1 from file_mov.memberships m
          where m.staff_id = auth.uid()
            and m.active
            and m.branch_id = b.branch_id
            and (
              m.role in ('Admin', 'BO', 'Finance')
              or (
                m.role = 'PDI'
                and exists(select 1 from file_mov.bo_preparations p where p.booking_id = b.id and p.pdi_dispatched_at is not null)
              )
              or (
                m.role = 'Insurance'
                and exists(select 1 from file_mov.bo_preparations p where p.booking_id = b.id and p.insurance_dispatched_at is not null)
              )
              or (
                m.role in ('Accounts', 'Cashier')
                and exists(select 1 from file_mov.bo_preparations p where p.booking_id = b.id and p.accounts_dispatched_at is not null)
              )
              or (
                m.role = 'Accessories'
                and exists(select 1 from file_mov.bo_preparations p where p.booking_id = b.id and p.accessories_dispatched_at is not null)
              )
              or (
                m.role = 'Security'
                and (
                  exists(select 1 from file_mov.delivery_records d where d.booking_id = b.id and d.financial_closure_at is not null)
                  or b.state in ('bo_review', 'archived')
                )
              )
            )
        )
      )
    )
  )
$$;

alter function file_mov_private.can_read_booking_id(uuid) owner to filesdigi_commands;
revoke all on function file_mov_private.can_read_booking_id(uuid) from public, anon, authenticated, service_role;
grant execute on function file_mov_private.can_read_booking_id(uuid) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261222002000_fix_pdi_completed_at_column.sql =====
-- Migration: 20261222002000_fix_pdi_completed_at_column.sql
-- Uses existing bo_preparations.pdi_completed_at column inside record_pdi_inspection.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.record_pdi_inspection(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_status text,
  p_inspector text,
  p_notes text,
  p_likely_delivery_date date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_status text;
  v_inspector text;
  v_notes text;
  v_now timestamptz := now();
  v_data jsonb;
  v_s1 jsonb;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_status := btrim(lower(coalesce(p_status, '')));
  if v_status not in ('passed', 'rework', 'failed') then
    raise exception 'invalid_pdi_status' using errcode='22023';
  end if;
  v_inspector := nullif(btrim(coalesce(p_inspector, '')), '');
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');
  if v_inspector is null then
    raise exception 'inspector_name_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'record_pdi_inspection',
    'booking', p_booking,
    'revision', p_revision,
    'status', v_status,
    'inspector', v_inspector,
    'notes', v_notes,
    'delivery_date', p_likely_delivery_date
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and m.role in ('PDI', 'BO', 'Admin')
  order by case m.role when 'PDI' then 1 when 'BO' then 2 else 3 end
  limit 1;
  if caller_role is null then raise exception 'forbidden' using errcode='42501'; end if;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from file_mov.bo_preparations where booking_id = b.id for update;
  if caller_role = 'PDI' and prep.pdi_dispatched_at is null then
    raise exception 'pdi_not_dispatched' using errcode='42501';
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  update file_mov.bo_preparations set
    pdi_dispatched_at = coalesce(pdi_dispatched_at, v_now),
    pdi_status = v_status,
    pdi_inspector_name = left(v_inspector, 160),
    pdi_notes = left(v_notes, 2000),
    pdi_completed_at = case when v_status = 'passed' then v_now else null end,
    pdi_completed_by = auth.uid(),
    updated_at = v_now
  where booking_id = b.id;

  v_data := coalesce(b.data, '{}'::jsonb);
  if p_likely_delivery_date is not null then
    v_data := v_data || jsonb_build_object('likely_delivery_date', to_char(p_likely_delivery_date, 'YYYY-MM-DD'));
    select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
    if sub.booking_id is not null then
      v_s1 := coalesce(sub.registration_stage1_data, '{}'::jsonb) || jsonb_build_object('delivery_date', to_char(p_likely_delivery_date, 'YYYY-MM-DD'));
      update file_mov.sales_submissions set
        tl_confirmed_delivery_date = p_likely_delivery_date,
        registration_stage1_data = v_s1
      where booking_id = b.id;
    end if;
  end if;

  update file_mov.bookings set
    state = 'bo_review',
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(
      b.branch_id,
      auth.uid(),
      'pdi.recorded',
      b.id,
      b.revision,
      v_status || coalesce(' · Del: ' || to_char(p_likely_delivery_date, 'YYYY-MM-DD'), '')
    );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.record_pdi_inspection(uuid, uuid, integer, text, text, text, date) owner to filesdigi_commands;
revoke all on function file_mov.record_pdi_inspection(uuid, uuid, integer, text, text, text, date) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_pdi_inspection(uuid, uuid, integer, text, text, text, date) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261222002100_ctdms_invoice_no_bo_finalise.sql =====
-- Migration: 20261222002100_ctdms_invoice_no_bo_finalise.sql
-- Adds CTDMS Invoice No. linking field on sales_submissions and requires it on Back Office Stage 1 finalisation.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

alter table file_mov.sales_submissions
  add column if not exists ctdms_invoice_no text null;

create index if not exists sales_submissions_ctdms_invoice_idx
  on file_mov.sales_submissions(ctdms_invoice_no)
  where ctdms_invoice_no is not null;

create or replace function file_mov.bo_finalise_stage1(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_now timestamptz := now();
  v_cust_name text := btrim(coalesce(p_payload->>'customer_name', ''));
  v_rel_desig text := btrim(coalesce(p_payload->>'relation_designation', ''));
  v_rto text := btrim(coalesce(p_payload->>'rto_name', ''));
  v_perm_addr text := btrim(coalesce(p_payload->>'permanent_address', ''));
  v_perm_pin text := btrim(coalesce(p_payload->>'permanent_pin', ''));
  v_temp_same boolean := coalesce((p_payload->>'temporary_same_as_permanent')::boolean, false);
  v_temp_addr text := btrim(coalesce(p_payload->>'temporary_address', ''));
  v_temp_pin text := btrim(coalesce(p_payload->>'temporary_pin', ''));
  v_model text := btrim(coalesce(p_payload->>'model', ''));
  v_suffix text := btrim(coalesce(p_payload->>'suffix', ''));
  v_colour text := btrim(coalesce(p_payload->>'colour', ''));
  v_mob_aadhaar text := btrim(coalesce(p_payload->>'mobile_aadhaar', ''));
  v_mob_fastag text := btrim(coalesce(p_payload->>'mobile_fastag', ''));
  v_email text := btrim(coalesce(p_payload->>'email', ''));
  v_pan text := upper(btrim(coalesce(p_payload->>'pan_no', '')));
  v_fin_source text := lower(btrim(coalesce(p_payload->>'finance_source', 'customer')));
  v_hypo text := btrim(coalesce(p_payload->>'hypothecation', ''));
  v_ins_provider text := lower(btrim(coalesce(p_payload->>'insurance_provider', 'nippon')));
  v_ins_usage text := lower(btrim(coalesce(p_payload->>'insurance_usage', 'private')));
  v_ncb text := lower(btrim(coalesce(p_payload->>'insurance_ncb', 'no')));
  v_ncb_pct text := btrim(coalesce(p_payload->>'insurance_ncb_pct', ''));
  v_ins_sr text := btrim(coalesce(p_payload->>'insurance_special_request', ''));
  v_dl text := btrim(coalesce(p_payload->>'driving_licence_no', ''));
  v_nom_name text := btrim(coalesce(p_payload->>'nominee_name', ''));
  v_nom_age text := btrim(coalesce(p_payload->>'nominee_age', ''));
  v_nom_rel text := btrim(coalesce(p_payload->>'nominee_relation', ''));
  v_del_date text := btrim(coalesce(p_payload->>'delivery_date', ''));
  v_del_time text := btrim(coalesce(p_payload->>'delivery_time', ''));
  v_disc_details text := btrim(coalesce(p_payload->>'discount_details', ''));
  v_ctdms_inv text := upper(btrim(coalesce(p_payload->>'ctdms_invoice_no', '')));
  v_photo_id_text text := btrim(coalesce(p_payload->>'customer_photo_document_id', ''));
  v_stage1 jsonb;
  v_data jsonb;
  v_reg_same text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'bo_finalise_stage1',
    'booking', p_booking,
    'revision', p_revision,
    'payload', p_payload
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('bo_review', 'allocated') then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if v_temp_same then
    v_temp_addr := v_perm_addr;
    v_temp_pin := v_perm_pin;
  end if;

  if v_cust_name = '' or v_rto = '' or v_perm_addr = '' or v_perm_pin !~ '^\d{6}$' then
    raise exception 'registration_identity_required' using errcode='22023';
  end if;
  if v_temp_pin <> '' and v_temp_pin !~ '^\d{6}$' then
    raise exception 'invalid_temp_pin' using errcode='22023';
  end if;
  if v_mob_aadhaar = '' or v_pan = '' then
    raise exception 'contact_pan_required' using errcode='22023';
  end if;
  if v_ctdms_inv = '' then
    raise exception 'ctdms_invoice_no_required' using errcode='22023';
  end if;
  if v_fin_source not in ('dlr_dsa', 'customer') then
    v_fin_source := 'customer';
  end if;
  if v_ins_provider not in ('nippon', 'direct') then v_ins_provider := 'nippon'; end if;
  if v_ins_usage not in ('private', 'taxi') then v_ins_usage := 'private'; end if;
  if v_ncb not in ('yes', 'no') then v_ncb := 'no'; end if;
  if v_del_date <> '' then
    if v_del_date !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'invalid_delivery_date' using errcode='22023';
    end if;
    perform v_del_date::date;
  end if;

  if v_model = '' then v_model := coalesce(b.data->>'model', ''); end if;
  if v_suffix = '' then v_suffix := coalesce(b.data->>'suffix_1', ''); end if;
  if v_colour = '' then v_colour := coalesce(b.data->>'colour_1', ''); end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();
  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;

  if v_photo_id_text = '' and sub.registration_stage1_data is not null then
    v_photo_id_text := coalesce(sub.registration_stage1_data->>'customer_photo_document_id', '');
  end if;

  v_stage1 := jsonb_build_object(
    'customer_name', left(v_cust_name, 200),
    'relation_designation', left(v_rel_desig, 200),
    'rto_name', left(v_rto, 120),
    'permanent_address', left(v_perm_addr, 2000),
    'permanent_pin', v_perm_pin,
    'temporary_same_as_permanent', v_temp_same,
    'temporary_address', left(v_temp_addr, 2000),
    'temporary_pin', v_temp_pin,
    'model', left(v_model, 120),
    'suffix', left(v_suffix, 120),
    'colour', left(v_colour, 120),
    'mobile_aadhaar', left(v_mob_aadhaar, 30),
    'mobile_fastag', left(coalesce(nullif(v_mob_fastag, ''), v_mob_aadhaar), 30),
    'email', left(v_email, 200),
    'pan_no', left(v_pan, 20),
    'finance_source', v_fin_source,
    'hypothecation', left(v_hypo, 240),
    'insurance_provider', v_ins_provider,
    'insurance_usage', v_ins_usage,
    'insurance_ncb', v_ncb,
    'insurance_ncb_pct', left(v_ncb_pct, 10),
    'insurance_special_request', left(v_ins_sr, 300),
    'driving_licence_no', left(v_dl, 40),
    'nominee_name', left(v_nom_name, 160),
    'nominee_age', left(v_nom_age, 10),
    'nominee_relation', left(v_nom_rel, 80),
    'delivery_date', v_del_date,
    'delivery_time', left(v_del_time, 30),
    'discount_details', left(v_disc_details, 500),
    'ctdms_invoice_no', left(v_ctdms_inv, 80),
    'customer_photo_document_id', nullif(v_photo_id_text, '')
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object(
    'registration_name', left(v_cust_name, 200),
    'registration_address', left(v_perm_addr, 2000),
    'registration_pin', v_perm_pin,
    'registration_model', left(v_model, 200),
    'registration_suffix', left(v_suffix, 200),
    'registration_colour', left(v_colour, 200),
    'model', left(v_model, 200),
    'suffix_1', left(v_suffix, 200),
    'colour_1', left(v_colour, 200),
    'mobile', left(v_mob_aadhaar, 200),
    'email', left(v_email, 200),
    'nominee_name', left(v_nom_name, 200),
    'nominee_relation', left(v_nom_rel, 200)
  );
  if v_del_date <> '' then
    v_data := v_data || jsonb_build_object('likely_delivery_date', v_del_date);
  end if;
  if v_hypo <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo, 200));
  end if;

  v_reg_same := case
    when coalesce(v_data->>'registration_name','') = coalesce(v_data->>'customer_name','')
      and coalesce(v_data->>'registration_address','') = coalesce(v_data->>'communication_address','')
      and coalesce(v_data->>'registration_pin','') = coalesce(v_data->>'pin','')
      and coalesce(v_data->>'registration_model','') = coalesce(v_data->>'model','')
      and coalesce(v_data->>'registration_suffix','') = coalesce(v_data->>'suffix_1','')
      and coalesce(v_data->>'registration_colour','') = coalesce(v_data->>'colour_1','')
    then 'yes' else 'no'
  end;
  v_data := v_data || jsonb_build_object('registration_same', v_reg_same);

  update file_mov.bookings set
    state = 'bo_review',
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  if sub.booking_id is not null then
    update file_mov.sales_submissions set
      registration_stage1_data = v_stage1,
      ctdms_invoice_no = left(v_ctdms_inv, 80),
      registration_stage1_saved_at = coalesce(registration_stage1_saved_at, v_now),
      tl_confirmed_delivery_date = case when v_del_date <> '' then v_del_date::date else tl_confirmed_delivery_date end
    where booking_id = b.id;
  end if;

  insert into file_mov.bo_preparations(booking_id, branch_id, bo_stage1_finalised_at, bo_stage1_finalised_by, bo_stage1_finalised_by_name)
    values(b.id, b.branch_id, v_now, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    bo_stage1_finalised_at = v_now,
    bo_stage1_finalised_by = auth.uid(),
    bo_stage1_finalised_by_name = actor_name,
    updated_at = v_now;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.stage1_finalised', b.id, b.revision, v_cust_name || ' · ' || v_rto || ' · CTDMS Inv: ' || left(v_ctdms_inv, 80));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
exception
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'invalid_delivery_date' using errcode='22023';
end $$;

alter function file_mov.bo_finalise_stage1(uuid, uuid, integer, jsonb) owner to filesdigi_commands;
revoke all on function file_mov.bo_finalise_stage1(uuid, uuid, integer, jsonb) from public, anon, authenticated, service_role;
grant execute on function file_mov.bo_finalise_stage1(uuid, uuid, integer, jsonb) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261222002200_insurance_channel_coverage_margin.sql =====
-- Migration: 20261222002200_insurance_channel_coverage_margin.sql
-- Adds Insurance Channel decision (In-House vs External + reporting reason),
-- Policy Tenure Type (1+3, 3+3, etc.), Coverage Type (Bumper to Bumper, etc.),
-- Margin/Profit (auto-synced to Finance Side 3), and optional Personal Accident Cover.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

alter table file_mov.insurance_policies
  add column if not exists insurance_channel text not null default 'in_house',
  add column if not exists external_reason text null,
  add column if not exists external_notes text null,
  add column if not exists policy_tenure_type text not null default '1_3',
  add column if not exists coverage_type text not null default 'bumper_to_bumper',
  add column if not exists margin_amount numeric(12,2) not null default 0,
  add column if not exists pa_cover text null;

alter table file_mov.insurance_policies
  drop constraint if exists insurance_policies_channel_check;
alter table file_mov.insurance_policies
  add constraint insurance_policies_channel_check
  check (insurance_channel in ('in_house', 'external'));

alter table file_mov.insurance_policies
  drop constraint if exists insurance_policies_tenure_check;
alter table file_mov.insurance_policies
  add constraint insurance_policies_tenure_check
  check (policy_tenure_type in ('1_3', '3_3', '1_1', '1_5', 'standalone_od'));

alter table file_mov.insurance_policies
  drop constraint if exists insurance_policies_coverage_check;
alter table file_mov.insurance_policies
  add constraint insurance_policies_coverage_check
  check (coverage_type in ('bumper_to_bumper', 'bumper_to_bumper_rti', 'comprehensive', 'third_party'));

-- Drop previous 18-arg signature before recreating extended backward-compatible signature
drop function if exists file_mov.record_insurance_policy(
  uuid, uuid, integer, text, text, numeric, numeric, text, date, date,
  text, text, integer, text, jsonb, uuid, text, boolean
);

create or replace function file_mov.record_insurance_policy(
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
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  existing_policy file_mov.insurance_policies;
  actor_name text;
  req jsonb;
  saved file_mov_private.command_results;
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

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Insurance', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  select * into existing_policy from file_mov.insurance_policies where booking_id = b.id;
  v_next_status := case
    when v_complete or existing_policy.status = 'issued' then 'issued'
    else 'pending'
  end;

  insert into file_mov.insurance_policies (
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
    insert into file_mov.finance_ledger_entries(booking_id, branch_id, insurance_commission, updated_by, updated_by_name)
    values(b.id, b.branch_id, v_margin, auth.uid(), actor_name)
    on conflict (booking_id) do update set
      insurance_commission = case
        when file_mov.finance_ledger_entries.month_closed_ym is null then excluded.insurance_commission
        else file_mov.finance_ledger_entries.insurance_commission
      end,
      updated_at = now();
  end if;

  update file_mov.bo_preparations set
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

  update file_mov.bookings set revision = revision + 1, updated_at = now() where id = b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(
      b.branch_id,
      auth.uid(),
      case when v_complete then 'insurance.policy_issued' else 'insurance.policy_saved' end,
      b.id,
      b.revision,
      v_policy_no || ' (' || v_company || ')'
    );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- External / Direct Insurance declaration RPC (captures high-level reporting reason & clears BO gate)
create or replace function file_mov.record_external_insurance(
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
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  req jsonb;
  saved file_mov_private.command_results;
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
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Insurance', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  v_next_status := case when v_complete then 'issued' else 'pending' end;

  insert into file_mov.insurance_policies (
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

  insert into file_mov.finance_ledger_entries(booking_id, branch_id, insurance_commission, updated_by, updated_by_name)
  values(b.id, b.branch_id, 0, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    insurance_commission = case
      when file_mov.finance_ledger_entries.month_closed_ym is null then 0
      else file_mov.finance_ledger_entries.insurance_commission
    end,
    updated_at = v_now;

  update file_mov.bo_preparations set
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

  update file_mov.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'insurance.external_recorded', b.id, b.revision, v_reason);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.record_insurance_policy(
  uuid, uuid, integer, text, text, numeric, numeric, text, date, date,
  text, text, integer, text, jsonb, uuid, text, boolean,
  text, text, numeric, text
) owner to filesdigi_commands;
revoke all on function file_mov.record_insurance_policy(
  uuid, uuid, integer, text, text, numeric, numeric, text, date, date,
  text, text, integer, text, jsonb, uuid, text, boolean,
  text, text, numeric, text
) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_insurance_policy(
  uuid, uuid, integer, text, text, numeric, numeric, text, date, date,
  text, text, integer, text, jsonb, uuid, text, boolean,
  text, text, numeric, text
) to authenticated;

alter function file_mov.record_external_insurance(uuid, uuid, integer, text, text, text, text, uuid, boolean) owner to filesdigi_commands;
revoke all on function file_mov.record_external_insurance(uuid, uuid, integer, text, text, text, text, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_external_insurance(uuid, uuid, integer, text, text, text, text, uuid, boolean) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261222002300_solidify_pipeline_guards_and_owners.sql =====
-- Migration: 20261222002300_solidify_pipeline_guards_and_owners.sql
-- Hardens end-to-end pipeline consistency, active-staff checks, revision audit trail,
-- allocate_vehicle_sm compatibility when registration already moved booking to bo_review,
-- insurance margin commission reset to 0 when revised down, and uniform filesdigi_commands ownership.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. Harden send_booking_to_cashier with file_mov_private.is_active()
create or replace function file_mov.send_booking_to_cashier(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command', 'send_to_cashier', 'booking', p_booking, 'revision', p_revision);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  b := file_mov_private.lock_owned_draft(p_booking);
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if exists(
    select 1
    from unnest(array['booking_number','booking_date','customer_name','communication_address','contact_person','pin','model','suffix_1','colour_1']) k
    where nullif(btrim(b.data->>k),'') is null
  ) then
    raise exception 'booking_details_required' using errcode='22023';
  end if;

  update file_mov.bookings set
    state = 'cashier_review',
    revision = revision + 1,
    cashier_sent_at = now(),
    cashier_return_reason = null,
    updated_at = now()
  where id = b.id
  returning * into b;

  select display_name into actor_name from file_mov.staff where id = auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision)
    values(b.branch_id, auth.uid(), 'booking.sent_to_cashier', b.id, b.revision);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 2. Harden return_booking_cashier with file_mov_private.is_active()
create or replace function file_mov.return_booking_cashier(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_reason text;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) > 500 then raise exception 'reason_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command', 'return_booking_cashier', 'booking', p_booking, 'revision', p_revision, 'reason', v_reason);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking and deleted_at is null for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'cashier_review' then raise exception 'invalid_state' using errcode='22023'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update file_mov.bookings set
    state = 'draft',
    revision = revision + 1,
    cashier_returned_at = now(),
    cashier_return_reason = v_reason,
    updated_at = now()
  where id = b.id
  returning * into b;

  select display_name into actor_name from file_mov.staff where id = auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'cashier.returned_for_correction', b.id, b.revision, v_reason);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 3. Harden verify_booking_payment with file_mov_private.is_active() & archived booking block
create or replace function file_mov.verify_booking_payment(
  p_operation uuid,
  p_payment_id uuid,
  p_receipt_no text,
  p_proof_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  pay file_mov.booking_payments;
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_receipt text;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  v_receipt := nullif(btrim(coalesce(p_receipt_no, '')), '');
  if v_receipt is null or length(v_receipt) > 50 then raise exception 'receipt_no_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'verify_booking_payment',
    'payment_id', p_payment_id,
    'receipt_no', v_receipt,
    'proof_document', p_proof_document
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into pay from file_mov.booking_payments where id=p_payment_id for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=pay.booking_id for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=pay.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if pay.status = 'verified' then return pay.id; end if;

  if p_proof_document is null then
    raise exception 'proof_document_required' using errcode='22023';
  end if;

  if not exists (
    select 1 from file_mov.booking_documents d
    where d.id = p_proof_document
      and d.booking_id = pay.booking_id
      and d.status = 'ready'
      and d.kind = 'cashier_receipt'
  ) then
    raise exception 'invalid_proof_document' using errcode='22023';
  end if;

  update file_mov.booking_payments set
    status = 'verified',
    receipt_no = v_receipt,
    receipt_document_id = p_proof_document,
    verified_by = auth.uid(),
    verified_at = now(),
    updated_at = now()
  where id = pay.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(pay.branch_id, auth.uid(), 'cashier.payment_verified', pay.id, v_receipt);

  if b.state = 'cashier_review' then
    update file_mov.bookings set
      state = 'draft',
      revision = revision + 1,
      cashier_returned_at = now(),
      cashier_return_reason = null,
      updated_at = now()
    where id = b.id
    returning * into b;

    select display_name into actor_name from file_mov.staff where id = auth.uid();
    insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
      values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'cashier.returned_to_so', b.id, b.revision, v_receipt);
  elsif b.state = 'draft' then
    update file_mov.bookings set
      cashier_returned_at = coalesce(cashier_returned_at, now()),
      cashier_return_reason = null,
      updated_at = now()
    where id = b.id;
  end if;

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, pay.id);
  return pay.id;
end $$;

-- 4. Harden allocate_vehicle_sm so SM fallback also works cleanly if booking already reached bo_review
create or replace function file_mov.allocate_vehicle_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_allocation_ref text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  alloc text;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  alloc := nullif(btrim(p_allocation_ref),'');
  if alloc is null or length(alloc) > 100 then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','allocate_vehicle_sm','booking',p_booking,'revision',p_revision,'allocation',alloc);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('SM','Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state not in ('sm_review', 'bo_review') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;
  if handoff.discount_verified_at is null then raise exception 'discount_verification_required' using errcode='22023'; end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  v_next_state := case when b.state = 'bo_review' then 'bo_review' else 'allocated' end;

  update file_mov.bookings set
    state=v_next_state,
    revision=revision+1,
    updated_at=now()
  where id=b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    allocation_ref = alloc,
    stock_block_source = coalesce(stock_block_source, 'manual_fallback'),
    allocated_at = coalesce(allocated_at, now()),
    allocated_by = coalesce(allocated_by, auth.uid()),
    allocator_name = coalesce(allocator_name, actor_name)
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.vehicle_allocated', b.id, b.revision, alloc);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 5. Harden handover_to_bo_sm with file_mov_private.is_active() & deleted_at guard
create or replace function file_mov.handover_to_bo_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','handover_to_bo_sm','booking',p_booking,'revision',p_revision);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('SM','Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state not in ('allocated', 'sm_review') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;
  if handoff.discount_verified_at is null then raise exception 'discount_verification_required' using errcode='22023'; end if;
  if handoff.allocation_ref is null then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  perform 1 from file_mov.booking_payments
    where booking_id = b.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_no is not null
      and receipt_document_id is not null;
  if not found then
    raise exception 'balance_payment_required' using errcode='22023';
  end if;

  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    sm_approved_by=coalesce(sm_approved_by, auth.uid()),
    sm_approved_at=coalesce(sm_approved_at, now()),
    sm_approver_name=coalesce(sm_approver_name, actor_name)
  where booking_id=b.id;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
    on conflict(booking_id) do nothing;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.approved_by_sm', b.id, b.revision, handoff.allocation_ref);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 6. Harden dispatch_bo_department with file_mov_private.is_active() & deleted_at guard
create or replace function file_mov.dispatch_bo_department(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_target_dept text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_dept text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  v_dept := btrim(lower(coalesce(p_target_dept, '')));
  if v_dept not in ('pdi', 'insurance', 'accounts', 'accessories') then
    raise exception 'invalid_target_department' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'dispatch_bo_department',
    'booking', p_booking,
    'revision', p_revision,
    'target_dept', v_dept
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;

  if v_dept = 'pdi' then
    if prep.pdi_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    update file_mov.bo_preparations set pdi_dispatched_at=now(), pdi_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'insurance' then
    if prep.insurance_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null and prep.pdi_status is distinct from 'passed' then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    update file_mov.bo_preparations set insurance_dispatched_at=now(), insurance_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accounts' then
    if prep.accounts_dispatched_at is not null then return b.id; end if;
    if prep.insurance_dispatched_at is null then
      raise exception 'insurance_dispatch_required_before_accounts' using errcode='22023';
    end if;
    if prep.insurance_completed_at is null then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
    end if;
    update file_mov.bo_preparations set accounts_dispatched_at=now(), accounts_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accessories' then
    if prep.accessories_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null and prep.pdi_status is distinct from 'passed' then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    update file_mov.bo_preparations set accessories_dispatched_at=now(), accessories_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;
  end if;

  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.dispatched_' || v_dept, b.id, b.revision, v_dept);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 7. Harden record_insurance_policy & record_external_insurance with is_active, deleted_at, booking_versions, and clean margin sync
create or replace function file_mov.record_insurance_policy(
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
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  existing_policy file_mov.insurance_policies;
  actor_name text;
  req jsonb;
  saved file_mov_private.command_results;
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
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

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
    'doc', p_document_id,
    'tally_ref', coalesce(v_tally_ref, ''),
    'complete', v_complete
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Insurance', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if p_document_id is not null then
    perform 1 from file_mov.booking_documents d
      where d.id=p_document_id and d.booking_id=b.id and d.kind='insurance_policy' and d.status in ('ready','finalized');
    if not found then raise exception 'invalid_policy_document' using errcode='22023'; end if;
  end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  select * into existing_policy from file_mov.insurance_policies where booking_id = b.id;
  v_next_status := case
    when v_complete or existing_policy.status = 'issued' then 'issued'
    else 'pending'
  end;

  insert into file_mov.insurance_policies (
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

  if v_margin > 0 or coalesce(existing_policy.margin_amount, 0) > 0 then
    insert into file_mov.finance_ledger_entries(booking_id, branch_id, insurance_commission, updated_by, updated_by_name)
    values(b.id, b.branch_id, v_margin, auth.uid(), actor_name)
    on conflict (booking_id) do update set
      insurance_commission = case
        when file_mov.finance_ledger_entries.month_closed_ym is null then excluded.insurance_commission
        else file_mov.finance_ledger_entries.insurance_commission
      end,
      updated_at = now();
  end if;

  update file_mov.bo_preparations set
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

  update file_mov.bookings set revision = revision + 1, updated_at = now() where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(
      b.branch_id,
      auth.uid(),
      case when v_complete then 'insurance.policy_issued' else 'insurance.policy_saved' end,
      b.id,
      b.revision,
      v_policy_no || ' (' || v_company || ')'
    );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov.record_external_insurance(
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
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 200), '');
  v_notes text := nullif(left(btrim(coalesce(p_notes, '')), 1000), '');
  v_company text := coalesce(nullif(left(btrim(coalesce(p_company_name, '')), 120), ''), 'External Insurance');
  v_policy_no text := coalesce(nullif(left(btrim(coalesce(p_policy_number, '')), 100), ''), 'EXT-' || to_char(now(), 'YYYYMMDD'));
  v_complete boolean := coalesce(p_complete, true);
  v_next_status text;
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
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
    'doc', p_document_id,
    'complete', v_complete
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Insurance', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if p_document_id is not null then
    perform 1 from file_mov.booking_documents d
      where d.id=p_document_id and d.booking_id=b.id and d.kind='insurance_policy' and d.status in ('ready','finalized');
    if not found then raise exception 'invalid_policy_document' using errcode='22023'; end if;
  end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  v_next_status := case when v_complete then 'issued' else 'pending' end;

  insert into file_mov.insurance_policies (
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

  insert into file_mov.finance_ledger_entries(booking_id, branch_id, insurance_commission, updated_by, updated_by_name)
  values(b.id, b.branch_id, 0, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    insurance_commission = case
      when file_mov.finance_ledger_entries.month_closed_ym is null then 0
      else file_mov.finance_ledger_entries.insurance_commission
    end,
    updated_at = v_now;

  update file_mov.bo_preparations set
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

  update file_mov.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'insurance.external_recorded', b.id, b.revision, v_reason);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 8. Transfer ownership of remaining security definer command RPCs to filesdigi_commands
alter function file_mov.acknowledge_fastag_handover(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function file_mov.complete_accounts_clearance(uuid, uuid, integer) owner to filesdigi_commands;
alter function file_mov.forward_accessories_to_accounts(uuid, uuid, integer) owner to filesdigi_commands;
alter function file_mov.issue_gate_pass(uuid, uuid, integer, text, text, integer, uuid) owner to filesdigi_commands;
alter function file_mov.record_accessories_bill(uuid, uuid, integer, text, date, numeric, numeric, numeric, numeric, uuid) owner to filesdigi_commands;
alter function file_mov.record_accessories_work(uuid, uuid, integer, jsonb, text) owner to filesdigi_commands;
alter function file_mov.record_fastag_issuance(uuid, uuid, integer, text, text, numeric, numeric) owner to filesdigi_commands;
alter function file_mov.record_final_archive(uuid, uuid, integer, text, jsonb) owner to filesdigi_commands;
alter function file_mov.record_financial_closure(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function file_mov.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) owner to filesdigi_commands;
alter function file_mov.record_rto_registration(uuid, uuid, integer, text, date, text, text, text) owner to filesdigi_commands;
alter function file_mov.record_vehicle_delivery(uuid, uuid, integer, text, text, boolean, text, uuid) owner to filesdigi_commands;
alter function file_mov.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid) owner to filesdigi_commands;
alter function file_mov.return_file_to_accounts(uuid, uuid, integer) owner to filesdigi_commands;
alter function file_mov.save_finance_deal_type(uuid, uuid, text, text, text, numeric, text) owner to filesdigi_commands;
alter function file_mov.sign_accessories_margin(uuid, uuid, integer) owner to filesdigi_commands;
alter function file_mov.soft_delete_booking(uuid, text) owner to filesdigi_commands;
alter function file_mov.submit_accessories_to_bo(uuid, uuid, integer) owner to filesdigi_commands;

alter function file_mov.send_booking_to_cashier(uuid, uuid, integer) owner to filesdigi_commands;
alter function file_mov.return_booking_cashier(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function file_mov.verify_booking_payment(uuid, uuid, text, uuid) owner to filesdigi_commands;
alter function file_mov.allocate_vehicle_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function file_mov.handover_to_bo_sm(uuid, uuid, integer) owner to filesdigi_commands;
alter function file_mov.dispatch_bo_department(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function file_mov.record_insurance_policy(
  uuid, uuid, integer, text, text, numeric, numeric, text, date, date,
  text, text, integer, text, jsonb, uuid, text, boolean,
  text, text, numeric, text
) owner to filesdigi_commands;
alter function file_mov.record_external_insurance(uuid, uuid, integer, text, text, text, text, uuid, boolean) owner to filesdigi_commands;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261222002400_fix_sm_role_strict_check.sql =====
-- Restrict allocate_vehicle_sm and handover_to_bo_sm strictly to branch SM role
-- (Technical Admin does not hold SM approval or vehicle allocation authority).

create or replace function file_mov.allocate_vehicle_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_allocation_ref text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  alloc text;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  alloc := nullif(btrim(p_allocation_ref),'');
  if alloc is null or length(alloc) > 100 then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','allocate_vehicle_sm','booking',p_booking,'revision',p_revision,'allocation',alloc);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state not in ('sm_review', 'bo_review') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;
  if handoff.discount_verified_at is null then raise exception 'discount_verification_required' using errcode='22023'; end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  v_next_state := case when b.state = 'bo_review' then 'bo_review' else 'allocated' end;

  update file_mov.bookings set
    state=v_next_state,
    revision=revision+1,
    updated_at=now()
  where id=b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    allocation_ref = alloc,
    stock_block_source = coalesce(stock_block_source, 'manual_fallback'),
    allocated_at = coalesce(allocated_at, now()),
    allocated_by = coalesce(allocated_by, auth.uid()),
    allocator_name = coalesce(allocator_name, actor_name)
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.vehicle_allocated', b.id, b.revision, alloc);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov.handover_to_bo_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','handover_to_bo_sm','booking',p_booking,'revision',p_revision);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state not in ('allocated', 'sm_review') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;
  if handoff.discount_verified_at is null then raise exception 'discount_verification_required' using errcode='22023'; end if;
  if handoff.allocation_ref is null then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  perform 1 from file_mov.booking_payments
    where booking_id = b.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_no is not null
      and receipt_document_id is not null;
  if not found then
    raise exception 'balance_payment_required' using errcode='22023';
  end if;

  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    sm_approved_by=coalesce(sm_approved_by, auth.uid()),
    sm_approved_at=coalesce(sm_approved_at, now()),
    sm_approver_name=coalesce(sm_approver_name, actor_name)
  where booking_id=b.id;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
    on conflict(booking_id) do nothing;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.approved_by_sm', b.id, b.revision, handoff.allocation_ref);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.allocate_vehicle_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function file_mov.handover_to_bo_sm(uuid, uuid, integer) owner to filesdigi_commands;

revoke all on function file_mov.allocate_vehicle_sm(uuid, uuid, integer, text),
  file_mov.handover_to_bo_sm(uuid, uuid, integer)
from public, anon, authenticated, service_role;

grant execute on function file_mov.allocate_vehicle_sm(uuid, uuid, integer, text),
  file_mov.handover_to_bo_sm(uuid, uuid, integer)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261223000100_receipt_upload_only_optional_no.sql =====
-- Make Cashier receipt_no optional across upload & verification RPCs and downstream gates:
-- Cashier only needs to ingest the official receipt file (PDF, JPEG, or PNG);
-- receipt_document_id remains strictly mandatory.

create or replace function file_mov.verify_booking_payment(
  p_operation uuid,
  p_payment_id uuid,
  p_receipt_no text default null,
  p_proof_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  pay file_mov.booking_payments;
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_receipt text;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  v_receipt := nullif(btrim(coalesce(p_receipt_no, '')), '');
  if v_receipt is not null and length(v_receipt) > 50 then
    raise exception 'invalid_receipt_no' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'verify_booking_payment',
    'payment_id', p_payment_id,
    'receipt_no', v_receipt,
    'proof_document', p_proof_document
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into pay from file_mov.booking_payments where id=p_payment_id for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=pay.booking_id for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=pay.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if pay.status = 'verified' then return pay.id; end if;

  if p_proof_document is null then
    raise exception 'proof_document_required' using errcode='22023';
  end if;

  if not exists (
    select 1 from file_mov.booking_documents d
    where d.id = p_proof_document
      and d.booking_id = pay.booking_id
      and d.status = 'ready'
      and d.kind = 'cashier_receipt'
  ) then
    raise exception 'invalid_proof_document' using errcode='22023';
  end if;

  update file_mov.booking_payments set
    status = 'verified',
    receipt_no = v_receipt,
    receipt_document_id = p_proof_document,
    verified_by = auth.uid(),
    verified_at = now(),
    updated_at = now()
  where id = pay.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(pay.branch_id, auth.uid(), 'cashier.payment_verified', pay.id, coalesce(v_receipt, 'Receipt uploaded'));

  if b.state = 'cashier_review' then
    update file_mov.bookings set
      state = 'draft',
      revision = revision + 1,
      cashier_returned_at = now(),
      cashier_return_reason = null,
      updated_at = now()
    where id = b.id
    returning * into b;

    select display_name into actor_name from file_mov.staff where id = auth.uid();
    insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
      values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'cashier.returned_to_so', b.id, b.revision, coalesce(v_receipt, 'Receipt uploaded'));
  elsif b.state = 'draft' then
    update file_mov.bookings set
      cashier_returned_at = coalesce(cashier_returned_at, now()),
      cashier_return_reason = null,
      updated_at = now()
    where id = b.id;
  end if;

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, pay.id);
  return pay.id;
end $$;

create or replace function file_mov.issue_cashier_receipt(
  p_operation uuid,
  p_booking uuid,
  p_payment_type text,
  p_amount numeric,
  p_method text,
  p_reference text default '',
  p_receipt_no text default null,
  p_receipt_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_type text;
  v_method text;
  v_ref text;
  v_receipt text;
  v_id uuid;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount' using errcode='22023'; end if;

  v_method := lower(btrim(coalesce(p_method, '')));
  if v_method not in ('card', 'upi', 'cheque', 'cash') then raise exception 'invalid_payment_method' using errcode='22023'; end if;

  v_type := lower(btrim(coalesce(p_payment_type, 'booking_advance')));
  if v_type not in ('booking_advance', 'balance_payment') then raise exception 'invalid_payment_type' using errcode='22023'; end if;

  v_ref := coalesce(btrim(p_reference), '');
  if length(v_ref) > 100 then raise exception 'invalid_reference' using errcode='22023'; end if;

  v_receipt := nullif(btrim(coalesce(p_receipt_no, '')), '');
  if v_receipt is not null and length(v_receipt) > 50 then
    raise exception 'invalid_receipt_no' using errcode='22023';
  end if;

  if p_receipt_document is null then
    raise exception 'proof_document_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'issue_cashier_receipt',
    'booking', p_booking,
    'payment_type', v_type,
    'amount', p_amount,
    'method', v_method,
    'reference', v_ref,
    'receipt_no', v_receipt,
    'receipt_document', p_receipt_document
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if not exists (
    select 1 from file_mov.booking_documents d
    where d.id = p_receipt_document
      and d.booking_id = b.id
      and d.status = 'ready'
      and d.kind = 'cashier_receipt'
  ) then
    raise exception 'invalid_proof_document' using errcode='22023';
  end if;

  insert into file_mov.booking_payments(
    booking_id,
    branch_id,
    payment_type,
    amount,
    payment_method,
    reference_no,
    receipt_no,
    receipt_document_id,
    status,
    verified_by,
    verified_at,
    created_by
  ) values (
    b.id,
    b.branch_id,
    v_type,
    p_amount,
    v_method,
    v_ref,
    v_receipt,
    p_receipt_document,
    'verified',
    auth.uid(),
    now(),
    auth.uid()
  ) returning id into v_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(b.branch_id, auth.uid(), 'cashier.receipt_issued', v_id, coalesce(v_receipt, 'Receipt uploaded') || ':' || p_amount::text);

  if b.state = 'cashier_review' and v_type = 'booking_advance' then
    update file_mov.bookings set
      state = 'draft',
      revision = revision + 1,
      cashier_returned_at = now(),
      cashier_return_reason = null,
      updated_at = now()
    where id = b.id
    returning * into b;

    select display_name into actor_name from file_mov.staff where id = auth.uid();
    insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
      values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'cashier.returned_to_so', b.id, b.revision, coalesce(v_receipt, 'Receipt uploaded'));
  elsif b.state = 'draft' and v_type = 'booking_advance' then
    update file_mov.bookings set
      cashier_returned_at = coalesce(cashier_returned_at, now()),
      cashier_return_reason = null,
      updated_at = now()
    where id = b.id;
  end if;

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

create or replace function file_mov.send_booking_to_tl(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; req jsonb; saved file_mov_private.command_results; actor_name text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req:=jsonb_build_object('command','send_to_tl','booking',p_booking,'revision',p_revision);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input<>req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  b:=file_mov_private.lock_owned_draft(p_booking);
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if exists(
    select 1
    from unnest(array['booking_number','booking_date','customer_name','communication_address','contact_person','pin','model','suffix_1','colour_1']) k
    where nullif(btrim(b.data->>k),'') is null
  ) then
    raise exception 'booking_details_required' using errcode='22023';
  end if;

  if exists(
    select 1 from unnest(array['aadhaar','pan']) k
    where not exists(
      select 1 from file_mov.booking_documents d
      where d.booking_id=b.id and d.kind=k and d.status='ready'
        and d.owner_snapshot=file_mov_private.registration_subject(b.data)
        and d.version=(select max(x.version) from file_mov.booking_documents x where x.booking_id=b.id and x.kind=k and x.status='ready')
    )
  ) then
    raise exception 'owner_documents_required' using errcode='22023';
  end if;

  if exists(select 1 from file_mov.booking_payments where booking_id=b.id and status<>'verified') then
    raise exception 'pending_payment_verification' using errcode='22023';
  end if;

  if not exists(
    select 1 from file_mov.booking_payments
    where booking_id=b.id
      and payment_type='booking_advance'
      and status='verified'
      and receipt_document_id is not null
  ) then
    raise exception 'advance_receipt_required' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
  if not found then raise exception 'team_leader_required' using errcode='22023'; end if;

  update file_mov.bookings set state='tl_review',revision=revision+1,updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version) values(b.id,b.revision,b.data,auth.uid(),actor_name,b.form_version);

  insert into file_mov.sales_submissions(booking_id,file_revision,sent_by,sent_at)
  values(b.id,b.revision,auth.uid(),now())
  on conflict (booking_id) do update set
    file_revision = excluded.file_revision,
    sent_by = auth.uid(),
    sent_at = now();

  insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'booking.sent_to_tl',b.id,b.revision);
  insert into file_mov_private.command_results values(auth.uid(),p_operation,req,b.id);
  return b.id;
end $$;

create or replace function file_mov.handover_to_bo_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','handover_to_bo_sm','booking',p_booking,'revision',p_revision);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state not in ('allocated', 'sm_review') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;
  if handoff.discount_verified_at is null then raise exception 'discount_verification_required' using errcode='22023'; end if;
  if handoff.allocation_ref is null then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  perform 1 from file_mov.booking_payments
    where booking_id = b.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_document_id is not null;
  if not found then
    raise exception 'balance_payment_required' using errcode='22023';
  end if;

  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    sm_approved_by=coalesce(sm_approved_by, auth.uid()),
    sm_approved_at=coalesce(sm_approved_at, now()),
    sm_approver_name=coalesce(sm_approver_name, actor_name)
  where booking_id=b.id;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
    on conflict(booking_id) do nothing;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.approved_by_sm', b.id, b.revision, handoff.allocation_ref);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov.verify_discount_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_approved_discount numeric default 0,
  p_existing_customer boolean default false,
  p_remarks text default null,
  p_tkm_share numeric default null,
  p_nippon_share numeric default null,
  p_invoice_treatment text default 'full',
  p_invoice_deduction numeric default null,
  p_discount_items jsonb default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_disc numeric(12,2);
  v_tkm numeric(12,2);
  v_nippon numeric(12,2);
  v_treatment text;
  v_inv_ded numeric(12,2);
  v_off_inv numeric(12,2);
  v_rem text;
  v_new_data jsonb;
  v_has_balance boolean := false;
  v_next_state text;
  v_has_items boolean := (p_discount_items is not null) and jsonb_typeof(p_discount_items) = 'array';
  v_norm_items jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_disc := round(coalesce(p_approved_discount, 0), 2);
  if v_disc < 0 then
    raise exception 'invalid_discount' using errcode='22023';
  end if;

  if p_tkm_share is not null or p_nippon_share is not null then
    v_tkm := round(coalesce(p_tkm_share, 0), 2);
    v_nippon := round(coalesce(p_nippon_share, 0), 2);
    if v_tkm < 0 or v_nippon < 0 or abs((v_tkm + v_nippon) - v_disc) > 0.01 then
      raise exception 'discount_split_mismatch' using errcode='22023';
    end if;
  else
    v_tkm := 0;
    v_nippon := v_disc;
  end if;

  v_treatment := lower(btrim(coalesce(p_invoice_treatment, 'full')));
  if v_treatment not in ('full', 'partial', 'none') then
    raise exception 'invalid_invoice_treatment' using errcode='22023';
  end if;

  if v_treatment = 'full' then
    v_inv_ded := v_disc;
    v_off_inv := 0;
  elsif v_treatment = 'none' then
    v_inv_ded := 0;
    v_off_inv := v_disc;
  else
    if v_disc <= 0 or coalesce(p_invoice_deduction, -1) <= 0 or p_invoice_deduction >= v_disc then
      raise exception 'invalid_partial_deduction' using errcode='22023';
    end if;
    v_inv_ded := round(p_invoice_deduction, 2);
    v_off_inv := round(v_disc - v_inv_ded, 2);
  end if;

  if v_has_items then
    v_norm_items := file_mov_private.normalize_discount_items(p_discount_items);
  end if;

  v_rem := nullif(btrim(coalesce(p_remarks, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_discount_sm',
    'booking', p_booking,
    'revision', p_revision,
    'discount', v_disc,
    'tkm_share', v_tkm,
    'nippon_share', v_nippon,
    'invoice_treatment', v_treatment,
    'invoice_deduction', v_inv_ded,
    'existing', coalesce(p_existing_customer, false),
    'remarks', v_rem,
    'items', case when v_has_items then v_norm_items else null end
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'sm_review' then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null or handoff.tl_checked_at is null then
    raise exception 'tl_approval_required' using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = b.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_document_id is not null
  ) into v_has_balance;

  v_next_state := b.state;
  if b.state = 'sm_review' then
    if handoff.registration_sent_to_sm_at is not null then
      v_next_state := 'bo_review';
    elsif handoff.allocation_ref is not null then
      v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
    end if;
  end if;

  v_new_data := jsonb_set(
    coalesce(b.data, '{}'::jsonb),
    '{existing_customer}',
    to_jsonb(case when coalesce(p_existing_customer, false) then 'yes' else 'no' end)
  );

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = b.id returning * into b;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id) values(b.id, b.branch_id) on conflict(booking_id) do nothing;
  end if;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    approved_discount = v_disc,
    sm_tkm_share = v_tkm,
    sm_nippon_share = v_nippon,
    discount_invoice_treatment = v_treatment,
    discount_invoice_deduction = v_inv_ded,
    discount_off_invoice = v_off_inv,
    discount_items = case when v_has_items then v_norm_items else discount_items end,
    discount_verified_at = now(),
    discount_verified_by = auth.uid(),
    discount_verifier_name = actor_name,
    discount_remarks = v_rem,
    sm_approved_at = now(),
    sm_approved_by = auth.uid(),
    sm_approver_name = actor_name
  where booking_id = b.id;

  insert into file_mov.finance_ledger_entries(booking_id, branch_id, dealer_discount, tkm_target, updated_by, updated_by_name)
  values(b.id, b.branch_id, v_nippon, v_tkm, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    dealer_discount = case
      when file_mov.finance_ledger_entries.month_closed_ym is null then excluded.dealer_discount
      else file_mov.finance_ledger_entries.dealer_discount
    end,
    tkm_target = case
      when file_mov.finance_ledger_entries.month_closed_ym is null then excluded.tkm_target
      else file_mov.finance_ledger_entries.tkm_target
    end,
    updated_at = now();

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'booking.discount_verified_by_sm',
    b.id,
    b.revision,
    'Discount Rs. ' || v_disc::text || ' (TKM: Rs. ' || v_tkm::text || ', Nippon: Rs. ' || v_nippon::text || ', Invoice: ' || v_treatment || ' Rs. ' || v_inv_ded::text || ')'
  );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov_private.apply_stock_block_internal(
  p_branch uuid,
  p_order_id text,
  p_vin text,
  p_engine_no text,
  p_model text,
  p_suffix text,
  p_colour text,
  p_block_ref text,
  p_event_type text,
  p_external_event_id text,
  p_actor uuid,
  p_actor_name text,
  p_source text,
  p_raw_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_norm_order text;
  v_match_count integer := 0;
  v_booking file_mov.bookings;
  v_sub file_mov.sales_submissions;
  v_event_id uuid;
  v_vin text;
  v_eng text;
  v_blk text;
  v_has_balance boolean := false;
  v_next_state text;
begin
  v_norm_order := upper(regexp_replace(btrim(coalesce(p_order_id, '')), '\s+', '', 'g'));
  if v_norm_order = '' then
    raise exception 'order_id_required' using errcode = '22023';
  end if;

  if p_external_event_id is not null then
    select id, match_status, booking_id into v_event_id, v_next_state, v_booking.id
    from file_mov.stock_block_events
    where branch_id = p_branch and external_event_id = p_external_event_id;
    if found then
      return jsonb_build_object('event_id', v_event_id, 'match_status', v_next_state, 'booking_id', v_booking.id, 'deduped', true);
    end if;
  end if;

  v_vin := nullif(upper(regexp_replace(btrim(coalesce(p_vin, '')), '\s+', '', 'g')), '');
  v_eng := nullif(upper(btrim(coalesce(p_engine_no, ''))), '');
  v_blk := nullif(btrim(coalesce(p_block_ref, '')), '');

  if p_event_type in ('blocked', 'reallotted') and (v_vin is null or length(v_vin) < 4) then
    raise exception 'vin_required' using errcode = '22023';
  end if;

  select count(*) into v_match_count
  from file_mov.bookings b
  where b.branch_id = p_branch
    and b.deleted_at is null
    and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order;

  if v_match_count = 0 then
    insert into file_mov.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, null, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'unmatched_order_id', coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'unmatched_order_id', 'booking_id', null);
  elsif v_match_count > 1 then
    insert into file_mov.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, null, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'ambiguous_order_id', coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'ambiguous_order_id', 'booking_id', null);
  end if;

  select * into v_booking
  from file_mov.bookings b
  where b.branch_id = p_branch
    and b.deleted_at is null
    and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order
  for update;

  if p_event_type = 'released' then
    insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(v_booking.id, v_booking.revision, v_booking.data, coalesce(p_actor, v_booking.so_id), coalesce(nullif(p_actor_name, ''), 'Stock Blocking Sync'), v_booking.form_version)
    on conflict (booking_id, revision) do nothing;

    insert into file_mov.sales_submissions(booking_id, file_revision, sent_by)
    values(v_booking.id, v_booking.revision, coalesce(p_actor, v_booking.so_id))
    on conflict (booking_id) do nothing;

    update file_mov.sales_submissions set
      allocation_ref = null,
      engine_no = null,
      stock_block_ref = null,
      stock_blocked_at = null,
      stock_block_source = null
    where booking_id = v_booking.id;

    insert into file_mov.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, resolved_by, resolved_at, raw_payload
    ) values (
      p_branch, v_booking.id, p_external_event_id, btrim(p_order_id), 'released', v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'released', p_actor, now(), coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(p_branch, coalesce(p_actor, v_booking.so_id), 'stock_block.released', v_booking.id, v_booking.revision, btrim(p_order_id));

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'released', 'booking_id', v_booking.id);
  end if;

  select * into v_sub from file_mov.sales_submissions where booking_id = v_booking.id for update;

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = v_booking.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_document_id is not null
  ) into v_has_balance;

  v_next_state := v_booking.state;
  if v_booking.state = 'sm_review' and v_sub.tl_approved_at is not null and v_sub.discount_verified_at is not null then
    v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
  end if;

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now()
  where id = v_booking.id returning * into v_booking;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(v_booking.id, v_booking.revision, v_booking.data, coalesce(p_actor, v_booking.so_id), coalesce(nullif(p_actor_name, ''), 'Stock Blocking Sync'), v_booking.form_version);

  insert into file_mov.sales_submissions(booking_id, file_revision, sent_by)
  values(v_booking.id, v_booking.revision, coalesce(p_actor, v_booking.so_id))
  on conflict (booking_id) do nothing;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id)
    values(v_booking.id, v_booking.branch_id)
    on conflict(booking_id) do nothing;
  end if;

  update file_mov.sales_submissions set
    allocation_ref = v_vin,
    engine_no = coalesce(v_eng, engine_no),
    stock_block_ref = coalesce(v_blk, stock_block_ref),
    stock_blocked_at = now(),
    stock_block_source = p_source,
    allocated_at = coalesce(allocated_at, now()),
    allocated_by = coalesce(allocated_by, p_actor),
    allocator_name = coalesce(nullif(p_actor_name, ''), allocator_name, 'Stock Blocking App')
  where booking_id = v_booking.id;

  insert into file_mov.stock_block_events(
    branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
    model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, resolved_by, resolved_at, raw_payload
  ) values (
    p_branch, v_booking.id, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
    p_model, p_suffix, p_colour, v_blk, coalesce(nullif(p_actor_name, ''), 'Stock Blocking App'), now(), 'matched', p_actor, now(), coalesce(p_raw_payload, '{}'::jsonb)
  ) returning id into v_event_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(p_branch, coalesce(p_actor, v_booking.so_id), 'stock_block.matched', v_booking.id, v_booking.revision, btrim(p_order_id) || ' -> ' || v_vin);

  return jsonb_build_object('event_id', v_event_id, 'match_status', 'matched', 'booking_id', v_booking.id, 'state', v_next_state);
end $$;

alter function file_mov.verify_booking_payment(uuid, uuid, text, uuid) owner to filesdigi_commands;
alter function file_mov.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid) owner to filesdigi_commands;
alter function file_mov.send_booking_to_tl(uuid, uuid, integer) owner to filesdigi_commands;
alter function file_mov.handover_to_bo_sm(uuid, uuid, integer) owner to filesdigi_commands;
alter function file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb) owner to filesdigi_commands;
alter function file_mov_private.apply_stock_block_internal(uuid, text, text, text, text, text, text, text, text, text, uuid, text, text, jsonb) owner to filesdigi_commands;

revoke all on function
  file_mov.verify_booking_payment(uuid, uuid, text, uuid),
  file_mov.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid),
  file_mov.send_booking_to_tl(uuid, uuid, integer),
  file_mov.handover_to_bo_sm(uuid, uuid, integer),
  file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  file_mov.verify_booking_payment(uuid, uuid, text, uuid),
  file_mov.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid),
  file_mov.send_booking_to_tl(uuid, uuid, integer),
  file_mov.handover_to_bo_sm(uuid, uuid, integer),
  file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261223000200_additional_kyc_document_kinds.sql =====
-- Add optional extra KYC document kinds selectable by SO/TL:
-- driving_licence, passport, voter_id, address_proof, gst_certificate

alter table file_mov.booking_documents
  drop constraint if exists booking_documents_kind_check;

alter table file_mov.booking_documents
  add constraint booking_documents_kind_check check (
    kind = any (array[
      'aadhaar'::text, 'pan'::text, 'customer_photo'::text,
      'driving_licence'::text, 'passport'::text, 'voter_id'::text, 'address_proof'::text, 'gst_certificate'::text,
      'form20'::text, 'form21'::text, 'form22'::text, 'form34'::text,
      'disclaimer'::text, 'vahan_ack'::text, 'payment_receipt'::text, 'cashier_receipt'::text,
      'vehicle_change_letter'::text,
      'insurance_policy'::text, 'vehicle_invoice'::text, 'road_tax_receipt'::text,
      'fastag_document'::text, 'accessories_bill'::text, 'rto_rc_copy'::text,
      'gate_pass'::text, 'delivery_acknowledgment'::text
    ])
  );

create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
begin
  if auth.uid() is null or not file_mov_private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar', 'pan', 'driving_licence', 'passport', 'voter_id', 'address_proof', 'gst_certificate') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'customer_photo' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or (m.role='TL' and m.team_id=b.team_id)
        or m.role='Admin'
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('sm_review', 'allocated', 'bo_review') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or m.role in ('TL','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'sm_review', 'allocated', 'bo_review'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan','driving_licence','passport','voter_id','address_proof','gst_certificate'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan','driving_licence','passport','voter_id','address_proof','gst_certificate'))
        or (b.state in ('sm_review', 'allocated', 'bo_review') and d.kind = 'customer_photo' and (
          (b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role = 'TL' and m.team_id = b.team_id)
          or m.role = 'Admin'
        ))
        or (b.deleted_at is null and b.state <> 'archived' and d.kind = 'vehicle_change_letter' and ((m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id) or m.role in ('TL', 'Admin')))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'sm_review', 'allocated', 'bo_review') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'cashier_receipt' and b.deleted_at is null and b.state <> 'archived' and m.role in ('Cashier', 'Admin'))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

alter function file_mov_private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261223000300_registration_strict_completeness_and_so_tl_gate.sql =====
-- Migration: 20261223000300_registration_strict_completeness_and_so_tl_gate.sql
-- Unifies mandatory KYC + Stage 1 + Stage 2 (basic costs, discounts, ledger) completeness
-- across save_registration_stage2, send_registration_to_tl, verify_registration_tl, and send_registration_to_sm.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov_private.registration_missing_fields(
  p_booking uuid,
  p_sub file_mov.sales_submissions
) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  s1 jsonb := coalesce(p_sub.registration_stage1_data, '{}'::jsonb);
  s2 jsonb := coalesce(p_sub.registration_stage2_data, '{}'::jsonb);
  v_missing text[] := array[]::text[];
  v_aadhaar_ok boolean := false;
  v_pan_ok boolean := false;
  v_photo_ok boolean := false;
begin
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=p_booking and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=p_booking and d.kind='pan' and d.status='ready') into v_pan_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=p_booking and d.kind='customer_photo' and d.status='ready') into v_photo_ok;

  if not v_aadhaar_ok then v_missing := array_append(v_missing, 'Aadhaar Card'); end if;
  if not v_pan_ok then v_missing := array_append(v_missing, 'PAN Card'); end if;
  if not v_photo_ok then v_missing := array_append(v_missing, 'Customer Photo'); end if;

  if btrim(coalesce(s1->>'customer_name','')) = '' then v_missing := array_append(v_missing, 'Customer Name'); end if;
  if btrim(coalesce(s1->>'relation_designation','')) = '' then v_missing := array_append(v_missing, 'S/o - D/o - W/o - Designation'); end if;
  if btrim(coalesce(s1->>'rto_name','')) = '' then v_missing := array_append(v_missing, 'RTO Name'); end if;
  if btrim(coalesce(s1->>'permanent_address','')) = '' then v_missing := array_append(v_missing, 'Permanent Address'); end if;
  if btrim(coalesce(s1->>'permanent_pin','')) !~ '^\d{6}$' then v_missing := array_append(v_missing, 'Permanent PIN'); end if;
  if btrim(coalesce(s1->>'temporary_address','')) = '' then v_missing := array_append(v_missing, 'Temporary Address'); end if;
  if btrim(coalesce(s1->>'temporary_pin','')) !~ '^\d{6}$' then v_missing := array_append(v_missing, 'Temporary PIN'); end if;
  if btrim(coalesce(s1->>'model','')) = '' then v_missing := array_append(v_missing, 'Model'); end if;
  if btrim(coalesce(s1->>'suffix','')) = '' then v_missing := array_append(v_missing, 'Suffix'); end if;
  if btrim(coalesce(s1->>'colour','')) = '' then v_missing := array_append(v_missing, 'Colour'); end if;
  if btrim(coalesce(s1->>'mobile_aadhaar','')) = '' then v_missing := array_append(v_missing, 'Mobile No. (Aadhaar)'); end if;
  if btrim(coalesce(s1->>'mobile_fastag','')) = '' then v_missing := array_append(v_missing, 'Mobile No. (FASTag)'); end if;
  if btrim(coalesce(s1->>'email','')) = '' then v_missing := array_append(v_missing, 'E-mail'); end if;
  if btrim(coalesce(s1->>'pan_no','')) = '' then v_missing := array_append(v_missing, 'PAN No.'); end if;
  if btrim(coalesce(s1->>'finance_source','')) not in ('dlr_dsa','customer') then v_missing := array_append(v_missing, 'Finance Source'); end if;
  if btrim(coalesce(s1->>'hypothecation','')) = '' then v_missing := array_append(v_missing, 'Hypothecation'); end if;
  if btrim(coalesce(s1->>'insurance_provider','')) not in ('nippon','direct') then v_missing := array_append(v_missing, 'Insurance Provider'); end if;
  if btrim(coalesce(s1->>'insurance_usage','')) not in ('private','taxi') then v_missing := array_append(v_missing, 'Insurance Category'); end if;
  if btrim(coalesce(s1->>'insurance_ncb','')) not in ('yes','no') then v_missing := array_append(v_missing, 'Insurance NCB'); end if;
  if coalesce(s1->>'insurance_ncb','') = 'yes' and btrim(coalesce(s1->>'insurance_ncb_pct','')) = '' then
    v_missing := array_append(v_missing, 'NCB %');
  end if;
  if btrim(coalesce(s1->>'driving_licence_no','')) = '' then v_missing := array_append(v_missing, 'Driving Licence No.'); end if;
  if btrim(coalesce(s1->>'nominee_name','')) = '' then v_missing := array_append(v_missing, 'Nominee Name'); end if;
  if btrim(coalesce(s1->>'nominee_age','')) = '' then v_missing := array_append(v_missing, 'Nominee Age'); end if;
  if btrim(coalesce(s1->>'nominee_relation','')) = '' then v_missing := array_append(v_missing, 'Nominee Relation'); end if;
  if btrim(coalesce(s1->>'delivery_date','')) !~ '^\d{4}-\d{2}-\d{2}$' then v_missing := array_append(v_missing, 'Delivery Date'); end if;
  if btrim(coalesce(s1->>'delivery_time','')) = '' then v_missing := array_append(v_missing, 'Delivery Time'); end if;
  if btrim(coalesce(s1->>'discount_details','')) = '' then v_missing := array_append(v_missing, 'Discount Details'); end if;

  if coalesce((s2->>'ex_showroom')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'Ex-Showroom Price'); end if;
  if coalesce(s1->>'insurance_provider','') = 'nippon' and coalesce((s2->>'insurance')::numeric, 0) <= 0 then
    v_missing := array_append(v_missing, 'Insurance Amount');
  end if;
  if coalesce((s2->>'road_tax')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'Road Tax'); end if;
  if coalesce((s2->>'rto_fees')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'RTO Fees'); end if;
  if coalesce((s2->>'fastag')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'FASTag'); end if;
  if coalesce(s2->>'existing_customer','') not in ('yes','no') then v_missing := array_append(v_missing, 'Existing Customer'); end if;
  if btrim(coalesce(s2->>'no_of_vehicle','')) = '' then v_missing := array_append(v_missing, 'No. of Vehicle'); end if;
  if btrim(coalesce(s2->>'taxi_pvt','')) = '' then v_missing := array_append(v_missing, 'Taxi / Pvt'); end if;
  if btrim(coalesce(s2->>'source_of_enquiry','')) = '' then v_missing := array_append(v_missing, 'Source of Enquiry'); end if;

  return v_missing;
end $$;

create or replace function file_mov.save_registration_stage2(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  n_ex_showroom numeric := greatest(0, coalesce((p_payload->>'ex_showroom')::numeric, 0));
  n_tcs numeric := greatest(0, coalesce((p_payload->>'tcs')::numeric, 0));
  n_insurance numeric := greatest(0, coalesce((p_payload->>'insurance')::numeric, 0));
  n_road_tax numeric := greatest(0, coalesce((p_payload->>'road_tax')::numeric, 0));
  n_ext_warranty numeric := greatest(0, coalesce((p_payload->>'extended_warranty')::numeric, 0));
  n_smiles numeric := greatest(0, coalesce((p_payload->>'smiles')::numeric, 0));
  n_rto_fees numeric := greatest(0, coalesce((p_payload->>'rto_fees')::numeric, 0));
  n_fastag numeric := greatest(0, coalesce((p_payload->>'fastag')::numeric, 0));
  n_vtd numeric := greatest(0, coalesce((p_payload->>'vtd')::numeric, 0));
  n_basic_acc numeric := greatest(0, coalesce((p_payload->>'basic_acc')::numeric, 0));
  n_temp_fee numeric := greatest(0, coalesce((p_payload->>'temp_fee')::numeric, 0));
  n_total_a numeric;
  n_discounts_e numeric := greatest(0, coalesce((p_payload->>'discounts_e')::numeric, 0));
  n_cash_vas numeric := greatest(0, coalesce((p_payload->>'cash_vas_amount')::numeric, 0));
  n_add_discount numeric := greatest(0, coalesce((p_payload->>'additional_discount')::numeric, 0));
  v_existing_cust text := lower(btrim(coalesce(p_payload->>'existing_customer', 'no')));
  v_no_of_veh text := btrim(coalesce(p_payload->>'no_of_vehicle', ''));
  v_source text := btrim(coalesce(p_payload->>'source_of_enquiry', ''));
  v_referred_by text := btrim(coalesce(p_payload->>'referred_by', ''));
  v_taxi_pvt text := btrim(coalesce(p_payload->>'taxi_pvt', ''));
  v_remarks text := btrim(coalesce(p_payload->>'other_remarks', ''));
  v_comp_items jsonb := coalesce(p_payload->'complimentary_items', '[]'::jsonb);
  v_has_disc_items boolean := (p_payload ? 'discount_items') and jsonb_typeof(p_payload->'discount_items') = 'array';
  v_disc_items jsonb := '[]'::jsonb;
  v_stage2 jsonb;
  v_data jsonb;
  v_so_resets boolean := false;
  v_missing text[] := array[]::text[];
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage2', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      m.role = 'Admin'
      or (m.role='TL' and m.team_id=b.team_id)
      or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
    )
  order by case m.role when 'TL' then 1 when 'Admin' then 2 else 3 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null then
    raise exception 'stage1_required' using errcode='22023';
  end if;

  if n_ex_showroom <= 0 then
    raise exception 'ex_showroom_required' using errcode='22023';
  end if;
  if coalesce(sub.registration_stage1_data->>'insurance_provider', '') = 'nippon' and n_insurance <= 0 then
    v_missing := array_append(v_missing, 'Insurance Amount');
  end if;
  if n_road_tax <= 0 then v_missing := array_append(v_missing, 'Road Tax'); end if;
  if n_rto_fees <= 0 then v_missing := array_append(v_missing, 'RTO Fees'); end if;
  if n_fastag <= 0 then v_missing := array_append(v_missing, 'FASTag'); end if;
  if v_no_of_veh = '' then v_missing := array_append(v_missing, 'No. of Vehicle'); end if;
  if v_taxi_pvt = '' then v_missing := array_append(v_missing, 'Taxi / Pvt'); end if;
  if v_source = '' then v_missing := array_append(v_missing, 'Source of Enquiry'); end if;
  if array_length(v_missing, 1) > 0 then
    raise exception 'registration_incomplete_fields: %', array_to_string(v_missing, ', ') using errcode='22023';
  end if;

  if v_existing_cust not in ('yes', 'no') then
    v_existing_cust := 'no';
  end if;
  if jsonb_typeof(v_comp_items) <> 'array' then
    v_comp_items := '[]'::jsonb;
  end if;

  if v_has_disc_items then
    v_disc_items := file_mov_private.normalize_discount_items(p_payload->'discount_items');
    n_discounts_e := file_mov_private.sum_discount_items(v_disc_items);
  else
    v_disc_items := coalesce(sub.discount_items, '[]'::jsonb);
  end if;

  n_total_a := n_ex_showroom + n_tcs + n_insurance + n_road_tax + n_ext_warranty + n_smiles + n_rto_fees + n_fastag + n_vtd + n_basic_acc + n_temp_fee;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  v_stage2 := jsonb_build_object(
    'ex_showroom', n_ex_showroom,
    'tcs', n_tcs,
    'insurance', n_insurance,
    'road_tax', n_road_tax,
    'extended_warranty', n_ext_warranty,
    'smiles', n_smiles,
    'rto_fees', n_rto_fees,
    'fastag', n_fastag,
    'vtd', n_vtd,
    'basic_acc', n_basic_acc,
    'temp_fee', n_temp_fee,
    'total_a', n_total_a,
    'discounts_e', n_discounts_e,
    'discount_items', v_disc_items,
    'cash_vas_amount', n_cash_vas,
    'existing_customer', v_existing_cust,
    'no_of_vehicle', left(v_no_of_veh, 40),
    'complimentary_items', v_comp_items,
    'additional_discount', n_add_discount,
    'source_of_enquiry', left(v_source, 160),
    'referred_by', left(v_referred_by, 160),
    'taxi_pvt', left(v_taxi_pvt, 40),
    'other_remarks', left(v_remarks, 2000)
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object('existing_customer', v_existing_cust);
  if v_remarks <> '' then
    v_data := v_data || jsonb_build_object('discount_notes', left(v_remarks, 2000));
  end if;
  if v_has_disc_items then
    v_data := v_data || jsonb_build_object(
      'discount_items', left(v_disc_items::text, 4000),
      'requested_discount', n_discounts_e::text
    );
  end if;

  update file_mov.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update file_mov.sales_submissions set
    registration_stage2_data = v_stage2,
    registration_stage2_saved_at = v_now,
    registration_stage2_saved_by = auth.uid(),
    registration_stage2_saved_by_name = actor_name,
    discount_items = case when v_has_disc_items then v_disc_items else discount_items end,
    proposed_discount = case when discount_verified_at is null and v_has_disc_items then n_discounts_e else proposed_discount end,
    registration_sent_to_tl_at = case when v_so_resets then null else registration_sent_to_tl_at end,
    registration_sent_to_tl_by = case when v_so_resets then null else registration_sent_to_tl_by end,
    registration_sent_to_tl_by_name = case when v_so_resets then null else registration_sent_to_tl_by_name end,
    registration_tl_verified_at = case when v_so_resets then null else registration_tl_verified_at end,
    registration_tl_verified_by = case when v_so_resets then null else registration_tl_verified_by end,
    registration_tl_verifier_name = case when v_so_resets then null else registration_tl_verifier_name end,
    registration_sent_to_sm_at = case when v_so_resets then null else registration_sent_to_sm_at end,
    registration_sent_to_sm_by = case when v_so_resets then null else registration_sent_to_sm_by end,
    registration_sent_to_sm_by_name = case when v_so_resets then null else registration_sent_to_sm_by_name end
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage2_saved', b.id, b.revision, 'Total (A): Rs. ' || n_total_a::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov.send_registration_to_tl(
  p_operation uuid,
  p_booking uuid
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_now timestamptz := now();
  v_missing text[];
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'send_registration_to_tl', 'booking', p_booking);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'invalid_state' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
      or m.role='Admin'
    )
  for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null or sub.registration_stage2_saved_at is null then
    raise exception 'registration_stages_required' using errcode='22023';
  end if;

  v_missing := file_mov_private.registration_missing_fields(b.id, sub);
  if array_length(v_missing, 1) > 0 then
    raise exception 'registration_incomplete_fields: %', array_to_string(v_missing, ', ') using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  update file_mov.bookings set
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    registration_sent_to_tl_at = v_now,
    registration_sent_to_tl_by = auth.uid(),
    registration_sent_to_tl_by_name = actor_name,
    registration_tl_verified_at = null,
    registration_tl_verified_by = null,
    registration_tl_verifier_name = null,
    registration_sent_to_sm_at = null,
    registration_sent_to_sm_by = null,
    registration_sent_to_sm_by_name = null
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.sent_to_tl', b.id, b.revision, 'Sent verified Stage 1 & Stage 2 registration to Team Leader');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov.verify_registration_tl(
  p_operation uuid,
  p_booking uuid,
  p_comments text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_comments text := nullif(left(btrim(coalesce(p_comments, '')), 2000), '');
  v_now timestamptz := now();
  v_missing text[];
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'verify_registration_tl', 'booking', p_booking, 'comments', v_comments);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'invalid_state' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role='TL' and m.team_id=b.team_id)
      or m.role='Admin'
    )
  for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null or sub.registration_stage2_saved_at is null then
    raise exception 'registration_stages_required' using errcode='22023';
  end if;
  if sub.registration_sent_to_tl_at is null then
    raise exception 'registration_not_sent_to_tl' using errcode='22023';
  end if;

  v_missing := file_mov_private.registration_missing_fields(b.id, sub);
  if array_length(v_missing, 1) > 0 then
    raise exception 'registration_incomplete_fields: %', array_to_string(v_missing, ', ') using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  update file_mov.bookings set
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    registration_tl_verified_at = v_now,
    registration_tl_verified_by = auth.uid(),
    registration_tl_verifier_name = actor_name,
    registration_tl_comments = v_comments
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.verified_by_tl', b.id, b.revision, coalesce(v_comments, 'Registration verified by Team Leader'));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov.send_registration_to_sm(
  p_operation uuid,
  p_booking uuid
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_now timestamptz := now();
  v_missing text[];
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'send_registration_to_sm', 'booking', p_booking);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'invalid_state' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role='TL' and m.team_id=b.team_id)
      or m.role='Admin'
    )
  for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_tl_verified_at is null then
    raise exception 'registration_tl_verification_required' using errcode='22023';
  end if;

  v_missing := file_mov_private.registration_missing_fields(b.id, sub);
  if array_length(v_missing, 1) > 0 then
    raise exception 'registration_incomplete_fields: %', array_to_string(v_missing, ', ') using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  update file_mov.bookings set
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    registration_sent_to_sm_at = v_now,
    registration_sent_to_sm_by = auth.uid(),
    registration_sent_to_sm_by_name = actor_name
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.sent_to_sm', b.id, b.revision, 'Verified registration sent to Sales Manager');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov_private.registration_missing_fields(uuid, file_mov.sales_submissions) owner to filesdigi_commands;
alter function file_mov.save_registration_stage2(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function file_mov.send_registration_to_tl(uuid, uuid) owner to filesdigi_commands;
alter function file_mov.verify_registration_tl(uuid, uuid, text) owner to filesdigi_commands;
alter function file_mov.send_registration_to_sm(uuid, uuid) owner to filesdigi_commands;

revoke all on function file_mov_private.registration_missing_fields(uuid, file_mov.sales_submissions) from public;
grant execute on function
  file_mov.save_registration_stage2(uuid, uuid, jsonb),
  file_mov.send_registration_to_tl(uuid, uuid),
  file_mov.verify_registration_tl(uuid, uuid, text),
  file_mov.send_registration_to_sm(uuid, uuid)
to authenticated;


-- ===== Migration: supabase/migrations/20261223000400_unlock_registration_on_do_or_part_payment.sql =====
-- Migration: 20261223000400_unlock_registration_on_do_or_part_payment.sql
-- Unlocks Registration Stage 1 whenever EITHER:
--   1. Cashier verifies an In-House Bank DO (loan_disbursement) with Official Receipt, OR
--   2. Cashier verifies at least one customer Part Payment / Margin Money (balance_payment / margin_money) with Official Receipt.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.save_registration_stage1(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  v_unlocked boolean := false;
  v_cust_name text := btrim(coalesce(p_payload->>'customer_name', ''));
  v_rel_desig text := btrim(coalesce(p_payload->>'relation_designation', ''));
  v_rto text := btrim(coalesce(p_payload->>'rto_name', ''));
  v_perm_addr text := btrim(coalesce(p_payload->>'permanent_address', ''));
  v_perm_pin text := btrim(coalesce(p_payload->>'permanent_pin', ''));
  v_temp_same boolean := coalesce((p_payload->>'temporary_same_as_permanent')::boolean, false);
  v_temp_addr text := btrim(coalesce(p_payload->>'temporary_address', ''));
  v_temp_pin text := btrim(coalesce(p_payload->>'temporary_pin', ''));
  v_model text := btrim(coalesce(p_payload->>'model', ''));
  v_suffix text := btrim(coalesce(p_payload->>'suffix', ''));
  v_colour text := btrim(coalesce(p_payload->>'colour', ''));
  v_mob_aadhaar text := btrim(coalesce(p_payload->>'mobile_aadhaar', ''));
  v_mob_fastag text := btrim(coalesce(p_payload->>'mobile_fastag', ''));
  v_email text := btrim(coalesce(p_payload->>'email', ''));
  v_pan text := upper(btrim(coalesce(p_payload->>'pan_no', '')));
  v_fin_source text := lower(btrim(coalesce(p_payload->>'finance_source', 'customer')));
  v_hypo text := btrim(coalesce(p_payload->>'hypothecation', ''));
  v_ins_provider text := lower(btrim(coalesce(p_payload->>'insurance_provider', 'nippon')));
  v_ins_usage text := lower(btrim(coalesce(p_payload->>'insurance_usage', 'private')));
  v_ncb text := lower(btrim(coalesce(p_payload->>'insurance_ncb', 'no')));
  v_ncb_pct text := btrim(coalesce(p_payload->>'insurance_ncb_pct', ''));
  v_ins_sr text := btrim(coalesce(p_payload->>'insurance_special_request', ''));
  v_dl text := upper(btrim(coalesce(p_payload->>'driving_licence_no', '')));
  v_nom_name text := btrim(coalesce(p_payload->>'nominee_name', ''));
  v_nom_age text := btrim(coalesce(p_payload->>'nominee_age', ''));
  v_nom_rel text := btrim(coalesce(p_payload->>'nominee_relation', ''));
  v_del_date text := btrim(coalesce(p_payload->>'delivery_date', ''));
  v_del_time text := btrim(coalesce(p_payload->>'delivery_time', ''));
  v_discount_details text := btrim(coalesce(p_payload->>'discount_details', ''));
  v_photo_doc_id uuid;
  v_aadhaar_ok boolean;
  v_pan_ok boolean;
  v_stage1 jsonb;
  v_data jsonb;
  v_reg_same text;
  v_so_resets boolean := false;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage1', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      m.role = 'Admin'
      or (m.role='TL' and m.team_id=b.team_id)
      or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
    )
  order by case m.role when 'TL' then 1 when 'Admin' then 2 else 3 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found then
    raise exception 'submission_missing' using errcode='22023';
  end if;

  select exists(
    select 1 from file_mov.booking_payments p
    where p.booking_id = b.id
      and p.payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and p.status = 'verified'
      and p.receipt_document_id is not null
  ) into v_unlocked;
  if not v_unlocked then
    raise exception 'registration_payment_required' using errcode='22023';
  end if;

  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='pan' and d.status='ready') into v_pan_ok;
  select d.id into v_photo_doc_id
  from file_mov.booking_documents d
  where d.booking_id=b.id and d.kind='customer_photo' and d.status='ready'
  order by d.version desc
  limit 1;

  if not v_aadhaar_ok or not v_pan_ok or v_photo_doc_id is null then
    raise exception 'mandatory_registration_docs_missing' using errcode='22023';
  end if;

  if v_temp_same then
    v_temp_addr := v_perm_addr;
    v_temp_pin := v_perm_pin;
  end if;

  if v_cust_name = '' or v_rto = '' or v_perm_addr = '' or v_perm_pin !~ '^\d{6}$' then
    raise exception 'registration_identity_required' using errcode='22023';
  end if;
  if v_temp_pin <> '' and v_temp_pin !~ '^\d{6}$' then
    raise exception 'invalid_temp_pin' using errcode='22023';
  end if;
  if v_mob_aadhaar = '' or v_email = '' or v_pan = '' then
    raise exception 'contact_pan_required' using errcode='22023';
  end if;
  if v_fin_source not in ('dlr_dsa', 'customer') then
    raise exception 'invalid_finance_source' using errcode='22023';
  end if;
  if v_ins_provider not in ('nippon', 'direct') or v_ins_usage not in ('private', 'taxi') or v_ncb not in ('yes', 'no') then
    raise exception 'invalid_insurance_selection' using errcode='22023';
  end if;
  if v_nom_name = '' or v_nom_rel = '' then
    raise exception 'nominee_required' using errcode='22023';
  end if;
  if v_del_date !~ '^\d{4}-\d{2}-\d{2}$' or v_del_time = '' then
    raise exception 'delivery_datetime_required' using errcode='22023';
  end if;
  perform v_del_date::date;

  if v_model = '' then v_model := coalesce(b.data->>'model', ''); end if;
  if v_suffix = '' then v_suffix := coalesce(b.data->>'suffix_1', ''); end if;
  if v_colour = '' then v_colour := coalesce(b.data->>'colour_1', ''); end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  v_stage1 := jsonb_build_object(
    'customer_name', left(v_cust_name, 200),
    'relation_designation', left(v_rel_desig, 200),
    'rto_name', left(v_rto, 120),
    'permanent_address', left(v_perm_addr, 2000),
    'permanent_pin', v_perm_pin,
    'temporary_same_as_permanent', v_temp_same,
    'temporary_address', left(v_temp_addr, 2000),
    'temporary_pin', v_temp_pin,
    'model', left(v_model, 120),
    'suffix', left(v_suffix, 120),
    'colour', left(v_colour, 120),
    'mobile_aadhaar', left(v_mob_aadhaar, 30),
    'mobile_fastag', left(coalesce(nullif(v_mob_fastag, ''), v_mob_aadhaar), 30),
    'email', left(v_email, 200),
    'pan_no', left(v_pan, 20),
    'finance_source', v_fin_source,
    'hypothecation', left(v_hypo, 240),
    'insurance_provider', v_ins_provider,
    'insurance_usage', v_ins_usage,
    'insurance_ncb', v_ncb,
    'insurance_ncb_pct', left(v_ncb_pct, 10),
    'insurance_special_request', left(v_ins_sr, 300),
    'driving_licence_no', left(v_dl, 40),
    'nominee_name', left(v_nom_name, 160),
    'nominee_age', left(v_nom_age, 10),
    'nominee_relation', left(v_nom_rel, 80),
    'delivery_date', v_del_date,
    'delivery_time', left(v_del_time, 30),
    'discount_details', left(v_discount_details, 500),
    'customer_photo_document_id', v_photo_doc_id::text
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object(
    'registration_name', left(v_cust_name, 200),
    'registration_address', left(v_perm_addr, 2000),
    'registration_pin', v_perm_pin,
    'registration_model', left(v_model, 200),
    'registration_suffix', left(v_suffix, 200),
    'registration_colour', left(v_colour, 200),
    'mobile', left(v_mob_aadhaar, 200),
    'email', left(v_email, 200),
    'nominee_name', left(v_nom_name, 200),
    'nominee_relation', left(v_nom_rel, 200)
  );
  if v_hypo <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo, 200));
  end if;

  v_reg_same := case
    when coalesce(v_data->>'registration_name','') = coalesce(v_data->>'customer_name','')
      and coalesce(v_data->>'registration_address','') = coalesce(v_data->>'communication_address','')
      and coalesce(v_data->>'registration_pin','') = coalesce(v_data->>'pin','')
      and coalesce(v_data->>'registration_model','') = coalesce(v_data->>'model','')
      and coalesce(v_data->>'registration_suffix','') = coalesce(v_data->>'suffix_1','')
      and coalesce(v_data->>'registration_colour','') = coalesce(v_data->>'colour_1','')
    then 'yes' else 'no'
  end;
  v_data := v_data || jsonb_build_object('registration_same', v_reg_same);

  update file_mov.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update file_mov.sales_submissions set
    registration_stage1_data = v_stage1,
    registration_stage1_saved_at = v_now,
    registration_stage1_saved_by = auth.uid(),
    registration_stage1_saved_by_name = actor_name,
    tl_confirmed_delivery_date = v_del_date::date,
    registration_sent_to_tl_at = case when v_so_resets then null else registration_sent_to_tl_at end,
    registration_sent_to_tl_by = case when v_so_resets then null else registration_sent_to_tl_by end,
    registration_sent_to_tl_by_name = case when v_so_resets then null else registration_sent_to_tl_by_name end,
    registration_tl_verified_at = case when v_so_resets then null else registration_tl_verified_at end,
    registration_tl_verified_by = case when v_so_resets then null else registration_tl_verified_by end,
    registration_tl_verifier_name = case when v_so_resets then null else registration_tl_verifier_name end,
    registration_sent_to_sm_at = case when v_so_resets then null else registration_sent_to_sm_at end,
    registration_sent_to_sm_by = case when v_so_resets then null else registration_sent_to_sm_by end,
    registration_sent_to_sm_by_name = case when v_so_resets then null else registration_sent_to_sm_by_name end
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage1_saved', b.id, b.revision, v_rto || ' · Delivery ' || v_del_date || ' ' || v_del_time);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
exception
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'invalid_delivery_date' using errcode='22023';
end $$;

alter function file_mov.save_registration_stage1(uuid, uuid, jsonb) owner to filesdigi_commands;
grant execute on function file_mov.save_registration_stage1(uuid, uuid, jsonb) to authenticated;


-- ===== Migration: supabase/migrations/20261227000100_sm_monthly_schemes_and_kitty_ledger.sql =====
-- Migration: 20261227000100_sm_monthly_schemes_and_kitty_ledger.sql
-- Adds SM-only versioned monthly Model x Suffix scheme matrices, authority thresholds
-- (SO / TL / SM), monthly KITTY pool + per-booking KITTY P&L ledger, and claim proof readiness.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create table if not exists file_mov.sm_monthly_scheme_matrices (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references file_mov.branches(id),
  month_ym text not null check (month_ym ~ '^\d{4}-\d{2}$'),
  model text not null,
  suffix text not null default '',
  so_limit numeric(12,2) not null default 10000 check (so_limit >= 0),
  tl_limit numeric(12,2) not null default 20000 check (tl_limit >= 0),
  sm_limit numeric(12,2) not null default 30000 check (sm_limit >= 0),
  management_budget numeric(12,2) not null default 35000 check (management_budget >= 0),
  kitty_allowance numeric(12,2) not null default 30000 check (kitty_allowance >= 0),
  scheme_rules jsonb not null default '[]'::jsonb,
  notes text,
  active boolean not null default true,
  updated_by uuid references file_mov.staff(id),
  updated_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists sm_monthly_scheme_matrices_unique_idx
  on file_mov.sm_monthly_scheme_matrices (branch_id, month_ym, lower(btrim(model)), lower(btrim(suffix)));

create table if not exists file_mov.sm_kitty_monthly_pools (
  branch_id uuid not null references file_mov.branches(id),
  month_ym text not null check (month_ym ~ '^\d{4}-\d{2}$'),
  opening_balance numeric(12,2) not null default 0,
  carry_forward_enabled boolean not null default false,
  notes text,
  updated_by uuid references file_mov.staff(id),
  updated_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (branch_id, month_ym)
);

create table if not exists file_mov.sm_kitty_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references file_mov.branches(id),
  month_ym text not null check (month_ym ~ '^\d{4}-\d{2}$'),
  booking_id uuid references file_mov.bookings(id),
  order_number text,
  customer_name text,
  model text,
  suffix text,
  entry_type text not null check (entry_type in ('deal_surplus', 'deal_draw', 'manual_adjustment')),
  amount numeric(12,2) not null default 0,
  threshold_limit numeric(12,2) not null default 0,
  approved_discount numeric(12,2) not null default 0,
  tkm_share numeric(12,2) not null default 0,
  dealer_scheme_share numeric(12,2) not null default 0,
  subvention_share numeric(12,2) not null default 0,
  notes text,
  actor_id uuid references file_mov.staff(id),
  actor_name text,
  created_at timestamptz not null default now()
);

create unique index if not exists sm_kitty_ledger_entries_booking_idx
  on file_mov.sm_kitty_ledger_entries (booking_id)
  where booking_id is not null;

create index if not exists sm_kitty_ledger_entries_branch_month_idx
  on file_mov.sm_kitty_ledger_entries (branch_id, month_ym, created_at desc);

alter table file_mov.sales_submissions
  add column if not exists sm_matrix_id uuid references file_mov.sm_monthly_scheme_matrices(id),
  add column if not exists sm_authority_tier text,
  add column if not exists sm_threshold_limit numeric(12,2) not null default 0,
  add column if not exists sm_dealer_scheme_share numeric(12,2) not null default 0,
  add column if not exists sm_kitty_delta numeric(12,2) not null default 0,
  add column if not exists sm_subvention_share numeric(12,2) not null default 0,
  add column if not exists sm_claim_proof_status text not null default 'not_required',
  add column if not exists sm_claim_notes text;

alter table file_mov.sales_submissions
  drop constraint if exists sales_submissions_sm_authority_tier_check;
alter table file_mov.sales_submissions
  add constraint sales_submissions_sm_authority_tier_check
  check (
    sm_authority_tier is null
    or sm_authority_tier in ('within_so', 'within_tl', 'within_sm', 'over_threshold')
  );

alter table file_mov.sales_submissions
  drop constraint if exists sales_submissions_sm_claim_proof_status_check;
alter table file_mov.sales_submissions
  add constraint sales_submissions_sm_claim_proof_status_check
  check (sm_claim_proof_status in ('not_required', 'pending_proof', 'proof_ready', 'submitted'));

-- Strict SM-only read RLS (no SO/TL/BO tampering)
alter table file_mov.sm_monthly_scheme_matrices enable row level security;
alter table file_mov.sm_kitty_monthly_pools enable row level security;
alter table file_mov.sm_kitty_ledger_entries enable row level security;

drop policy if exists sm_matrices_read on file_mov.sm_monthly_scheme_matrices;
create policy sm_matrices_read on file_mov.sm_monthly_scheme_matrices
  for select to authenticated
  using (
    file_mov_private.is_active()
    and exists (
      select 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
      where m.staff_id = auth.uid()
        and m.branch_id = sm_monthly_scheme_matrices.branch_id
        and m.role in ('SM', 'Admin')
        and m.active and s.active
    )
  );

drop policy if exists sm_pools_read on file_mov.sm_kitty_monthly_pools;
create policy sm_pools_read on file_mov.sm_kitty_monthly_pools
  for select to authenticated
  using (
    file_mov_private.is_active()
    and exists (
      select 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
      where m.staff_id = auth.uid()
        and m.branch_id = sm_kitty_monthly_pools.branch_id
        and m.role in ('SM', 'Admin')
        and m.active and s.active
    )
  );

drop policy if exists sm_kitty_ledger_read on file_mov.sm_kitty_ledger_entries;
create policy sm_kitty_ledger_read on file_mov.sm_kitty_ledger_entries
  for select to authenticated
  using (
    file_mov_private.is_active()
    and exists (
      select 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
      where m.staff_id = auth.uid()
        and m.branch_id = sm_kitty_ledger_entries.branch_id
        and m.role in ('SM', 'Admin')
        and m.active and s.active
    )
  );

revoke insert, update, delete on
  file_mov.sm_monthly_scheme_matrices,
  file_mov.sm_kitty_monthly_pools,
  file_mov.sm_kitty_ledger_entries
from public, anon, authenticated;

grant select on
  file_mov.sm_monthly_scheme_matrices,
  file_mov.sm_kitty_monthly_pools,
  file_mov.sm_kitty_ledger_entries
to authenticated;

create or replace function file_mov_private.normalize_scheme_rules(p_rules jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  elem jsonb;
  v_out jsonb := '[]'::jsonb;
  v_key text;
  v_label text;
  v_max numeric(12,2);
  v_tkm numeric(5,2);
  v_dealer numeric(5,2);
  v_req_proof boolean;
  v_proof_label text;
  v_all_units boolean;
  v_cnt integer := 0;
begin
  if p_rules is null or jsonb_typeof(p_rules) <> 'array' then
    return '[]'::jsonb;
  end if;
  for elem in select value from jsonb_array_elements(p_rules) loop
    exit when v_cnt >= 20;
    if jsonb_typeof(elem) = 'object' then
      v_label := left(btrim(coalesce(elem->>'label', elem->>'key', '')), 80);
      v_key := left(lower(regexp_replace(coalesce(nullif(btrim(elem->>'key'), ''), v_label), '[^a-z0-9_]+', '_', 'g')), 60);
      begin
        v_max := round(greatest(0, coalesce((elem->>'max_amount')::numeric, 0)), 2);
      exception when others then
        v_max := 0;
      end;
      begin
        v_tkm := least(100, greatest(0, coalesce((elem->>'tkm_pct')::numeric, 0)));
      exception when others then
        v_tkm := 0;
      end;
      v_dealer := round(greatest(0, 100 - v_tkm), 2);
      v_req_proof := coalesce((elem->>'requires_proof')::boolean, false);
      v_proof_label := left(btrim(coalesce(elem->>'proof_label', '')), 80);
      v_all_units := coalesce((elem->>'auto_apply_all_units')::boolean, false);
      if v_label <> '' and v_key <> '' then
        v_out := v_out || jsonb_build_array(
          jsonb_build_object(
            'key', v_key,
            'label', v_label,
            'max_amount', v_max,
            'tkm_pct', v_tkm,
            'dealer_pct', v_dealer,
            'requires_proof', v_req_proof,
            'proof_label', v_proof_label,
            'auto_apply_all_units', v_all_units
          )
        );
        v_cnt := v_cnt + 1;
      end if;
    end if;
  end loop;
  return v_out;
end $$;

create or replace function file_mov.upsert_sm_scheme_matrix(
  p_branch uuid,
  p_month_ym text,
  p_model text,
  p_suffix text default '',
  p_so_limit numeric default 10000,
  p_tl_limit numeric default 20000,
  p_sm_limit numeric default 30000,
  p_management_budget numeric default 35000,
  p_kitty_allowance numeric default 30000,
  p_scheme_rules jsonb default '[]'::jsonb,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_model text := left(btrim(coalesce(p_model, '')), 120);
  v_suffix text := left(btrim(coalesce(p_suffix, '')), 120);
  v_month text := btrim(coalesce(p_month_ym, ''));
  v_so numeric(12,2) := round(greatest(0, coalesce(p_so_limit, 0)), 2);
  v_tl numeric(12,2) := round(greatest(0, coalesce(p_tl_limit, 0)), 2);
  v_sm numeric(12,2) := round(greatest(0, coalesce(p_sm_limit, 0)), 2);
  v_budget numeric(12,2) := round(greatest(0, coalesce(p_management_budget, 0)), 2);
  v_kitty numeric(12,2) := round(greatest(0, coalesce(p_kitty_allowance, 0)), 2);
  v_rules jsonb := file_mov_private.normalize_scheme_rules(p_scheme_rules);
  v_notes text := nullif(left(btrim(coalesce(p_notes, '')), 500), '');
  v_actor_name text;
  v_id uuid;
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_month !~ '^\d{4}-\d{2}$' or v_model = '' then
    raise exception 'invalid_scheme_matrix_input' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role='SM' and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid();

  insert into file_mov.sm_monthly_scheme_matrices(
    branch_id, month_ym, model, suffix, so_limit, tl_limit, sm_limit,
    management_budget, kitty_allowance, scheme_rules, notes, active, updated_by, updated_by_name
  ) values (
    p_branch, v_month, v_model, v_suffix, v_so, v_tl, v_sm,
    v_budget, v_kitty, v_rules, v_notes, true, auth.uid(), v_actor_name
  )
  on conflict (branch_id, month_ym, lower(btrim(model)), lower(btrim(suffix))) do update set
    model = excluded.model,
    suffix = excluded.suffix,
    so_limit = excluded.so_limit,
    tl_limit = excluded.tl_limit,
    sm_limit = excluded.sm_limit,
    management_budget = excluded.management_budget,
    kitty_allowance = excluded.kitty_allowance,
    scheme_rules = excluded.scheme_rules,
    notes = excluded.notes,
    active = true,
    updated_by = excluded.updated_by,
    updated_by_name = excluded.updated_by_name,
    updated_at = now()
  returning id into v_id;

  return v_id;
end $$;

create or replace function file_mov.delete_sm_scheme_matrix(
  p_matrix_id uuid
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row file_mov.sm_monthly_scheme_matrices;
begin
  if auth.uid() is null or p_matrix_id is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into v_row from file_mov.sm_monthly_scheme_matrices where id=p_matrix_id for update;
  if not found then
    raise exception 'matrix_not_found' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_row.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  update file_mov.sm_monthly_scheme_matrices set
    active = false,
    updated_at = now(),
    updated_by = auth.uid()
  where id = v_row.id;

  return v_row.id;
end $$;

create or replace function file_mov.copy_sm_scheme_matrix_month(
  p_branch uuid,
  p_from_month text,
  p_to_month text
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_from text := btrim(coalesce(p_from_month, ''));
  v_to text := btrim(coalesce(p_to_month, ''));
  v_actor_name text;
  v_count integer := 0;
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_from !~ '^\d{4}-\d{2}$' or v_to !~ '^\d{4}-\d{2}$' or v_from = v_to then
    raise exception 'invalid_month' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role='SM' and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid();

  insert into file_mov.sm_monthly_scheme_matrices(
    branch_id, month_ym, model, suffix, so_limit, tl_limit, sm_limit,
    management_budget, kitty_allowance, scheme_rules, notes, active, updated_by, updated_by_name
  )
  select
    branch_id, v_to, model, suffix, so_limit, tl_limit, sm_limit,
    management_budget, kitty_allowance, scheme_rules, notes, true, auth.uid(), v_actor_name
  from file_mov.sm_monthly_scheme_matrices
  where branch_id = p_branch and month_ym = v_from and active = true
  on conflict (branch_id, month_ym, lower(btrim(model)), lower(btrim(suffix))) do update set
    so_limit = excluded.so_limit,
    tl_limit = excluded.tl_limit,
    sm_limit = excluded.sm_limit,
    management_budget = excluded.management_budget,
    kitty_allowance = excluded.kitty_allowance,
    scheme_rules = excluded.scheme_rules,
    notes = excluded.notes,
    active = true,
    updated_by = excluded.updated_by,
    updated_by_name = excluded.updated_by_name,
    updated_at = now();

  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function file_mov.upsert_sm_kitty_pool(
  p_branch uuid,
  p_month_ym text,
  p_opening_balance numeric default 0,
  p_carry_forward boolean default false,
  p_notes text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_month text := btrim(coalesce(p_month_ym, ''));
  v_open numeric(12,2) := round(coalesce(p_opening_balance, 0), 2);
  v_notes text := nullif(left(btrim(coalesce(p_notes, '')), 500), '');
  v_actor_name text;
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_month !~ '^\d{4}-\d{2}$' then
    raise exception 'invalid_month' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role='SM' and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid();

  insert into file_mov.sm_kitty_monthly_pools(
    branch_id, month_ym, opening_balance, carry_forward_enabled, notes, updated_by, updated_by_name
  ) values (
    p_branch, v_month, v_open, coalesce(p_carry_forward, false), v_notes, auth.uid(), v_actor_name
  )
  on conflict (branch_id, month_ym) do update set
    opening_balance = excluded.opening_balance,
    carry_forward_enabled = excluded.carry_forward_enabled,
    notes = excluded.notes,
    updated_by = excluded.updated_by,
    updated_by_name = excluded.updated_by_name,
    updated_at = now();

  return v_month;
end $$;

create or replace function file_mov.update_sm_claim_proof_status(
  p_booking uuid,
  p_status text,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_notes text := nullif(left(btrim(coalesce(p_notes, '')), 500), '');
begin
  if auth.uid() is null or p_booking is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_status not in ('not_required', 'pending_proof', 'proof_ready', 'submitted') then
    raise exception 'invalid_claim_status' using errcode='22023';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  update file_mov.sales_submissions set
    sm_claim_proof_status = v_status,
    sm_claim_notes = coalesce(v_notes, sm_claim_notes)
  where booking_id = b.id;

  return b.id;
end $$;

drop function if exists file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb);

create or replace function file_mov.verify_discount_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_approved_discount numeric default 0,
  p_existing_customer boolean default false,
  p_remarks text default null,
  p_tkm_share numeric default null,
  p_nippon_share numeric default null,
  p_invoice_treatment text default 'full',
  p_invoice_deduction numeric default null,
  p_discount_items jsonb default null,
  p_matrix_id uuid default null,
  p_authority_tier text default null,
  p_threshold_limit numeric default null,
  p_dealer_scheme_share numeric default null,
  p_kitty_delta numeric default null,
  p_subvention_share numeric default null,
  p_claim_proof_status text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_disc numeric(12,2);
  v_tkm numeric(12,2);
  v_nippon numeric(12,2);
  v_treatment text;
  v_inv_ded numeric(12,2);
  v_off_inv numeric(12,2);
  v_rem text;
  v_new_data jsonb;
  v_has_balance boolean := false;
  v_next_state text;
  v_has_items boolean := (p_discount_items is not null) and jsonb_typeof(p_discount_items) = 'array';
  v_norm_items jsonb := '[]'::jsonb;
  v_tier text := nullif(lower(btrim(coalesce(p_authority_tier, ''))), '');
  v_threshold numeric(12,2) := round(greatest(0, coalesce(p_threshold_limit, 0)), 2);
  v_dealer_scheme numeric(12,2) := round(greatest(0, coalesce(p_dealer_scheme_share, 0)), 2);
  v_kitty_delta numeric(12,2) := round(coalesce(p_kitty_delta, 0), 2);
  v_subvention numeric(12,2) := round(greatest(0, coalesce(p_subvention_share, 0)), 2);
  v_claim_status text := coalesce(nullif(lower(btrim(coalesce(p_claim_proof_status, ''))), ''), 'not_required');
  v_month_ym text := to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM');
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_disc := round(coalesce(p_approved_discount, 0), 2);
  if v_disc < 0 then
    raise exception 'invalid_discount' using errcode='22023';
  end if;

  if v_tier is not null and v_tier not in ('within_so', 'within_tl', 'within_sm', 'over_threshold') then
    raise exception 'invalid_authority_tier' using errcode='22023';
  end if;
  if v_claim_status not in ('not_required', 'pending_proof', 'proof_ready', 'submitted') then
    v_claim_status := 'not_required';
  end if;

  if p_tkm_share is not null or p_nippon_share is not null then
    v_tkm := round(coalesce(p_tkm_share, 0), 2);
    v_nippon := round(coalesce(p_nippon_share, 0), 2);
    if v_tkm < 0 or v_nippon < 0 or abs((v_tkm + v_nippon) - v_disc) > 0.01 then
      raise exception 'discount_split_mismatch' using errcode='22023';
    end if;
  else
    v_tkm := 0;
    v_nippon := v_disc;
  end if;

  v_treatment := lower(btrim(coalesce(p_invoice_treatment, 'full')));
  if v_treatment not in ('full', 'partial', 'none') then
    raise exception 'invalid_invoice_treatment' using errcode='22023';
  end if;

  if v_treatment = 'full' then
    v_inv_ded := v_disc;
    v_off_inv := 0;
  elsif v_treatment = 'none' then
    v_inv_ded := 0;
    v_off_inv := v_disc;
  else
    if v_disc <= 0 or coalesce(p_invoice_deduction, -1) <= 0 or p_invoice_deduction >= v_disc then
      raise exception 'invalid_partial_deduction' using errcode='22023';
    end if;
    v_inv_ded := round(p_invoice_deduction, 2);
    v_off_inv := round(v_disc - v_inv_ded, 2);
  end if;

  if v_has_items then
    v_norm_items := file_mov_private.normalize_discount_items(p_discount_items);
  end if;

  v_rem := nullif(btrim(coalesce(p_remarks, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_discount_sm',
    'booking', p_booking,
    'revision', p_revision,
    'discount', v_disc,
    'tkm_share', v_tkm,
    'nippon_share', v_nippon,
    'invoice_treatment', v_treatment,
    'invoice_deduction', v_inv_ded,
    'existing', coalesce(p_existing_customer, false),
    'remarks', v_rem,
    'items', case when v_has_items then v_norm_items else null end,
    'matrix_id', p_matrix_id,
    'tier', v_tier,
    'threshold', v_threshold,
    'dealer_scheme', v_dealer_scheme,
    'kitty_delta', v_kitty_delta,
    'subvention', v_subvention,
    'claim_status', v_claim_status
  );
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'sm_review' then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  if p_matrix_id is not null then
    perform 1 from file_mov.sm_monthly_scheme_matrices where id=p_matrix_id and branch_id=b.branch_id;
    if not found then
      raise exception 'invalid_scheme_matrix' using errcode='22023';
    end if;
  end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null or handoff.tl_checked_at is null then
    raise exception 'tl_approval_required' using errcode='22023';
  end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = b.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_document_id is not null
  ) into v_has_balance;

  v_next_state := b.state;
  if b.state = 'sm_review' then
    if handoff.registration_sent_to_sm_at is not null then
      v_next_state := 'bo_review';
    elsif handoff.allocation_ref is not null then
      v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
    end if;
  end if;

  v_new_data := jsonb_set(
    coalesce(b.data, '{}'::jsonb),
    '{existing_customer}',
    to_jsonb(case when coalesce(p_existing_customer, false) then 'yes' else 'no' end)
  );

  update file_mov.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = b.id returning * into b;

  if v_next_state = 'bo_review' then
    insert into file_mov.bo_preparations(booking_id, branch_id) values(b.id, b.branch_id) on conflict(booking_id) do nothing;
  end if;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    approved_discount = v_disc,
    sm_tkm_share = v_tkm,
    sm_nippon_share = v_nippon,
    discount_invoice_treatment = v_treatment,
    discount_invoice_deduction = v_inv_ded,
    discount_off_invoice = v_off_inv,
    discount_items = case when v_has_items then v_norm_items else discount_items end,
    discount_verified_at = now(),
    discount_verified_by = auth.uid(),
    discount_verifier_name = actor_name,
    discount_remarks = v_rem,
    sm_approved_at = now(),
    sm_approved_by = auth.uid(),
    sm_approver_name = actor_name,
    sm_matrix_id = p_matrix_id,
    sm_authority_tier = v_tier,
    sm_threshold_limit = v_threshold,
    sm_dealer_scheme_share = v_dealer_scheme,
    sm_kitty_delta = v_kitty_delta,
    sm_subvention_share = v_subvention,
    sm_claim_proof_status = v_claim_status
  where booking_id = b.id;

  if p_matrix_id is not null or p_kitty_delta is not null or v_disc > 0 then
    insert into file_mov.sm_kitty_ledger_entries(
      branch_id, month_ym, booking_id, order_number, customer_name, model, suffix,
      entry_type, amount, threshold_limit, approved_discount, tkm_share, dealer_scheme_share, subvention_share,
      notes, actor_id, actor_name
    ) values (
      b.branch_id,
      v_month_ym,
      b.id,
      b.data->>'booking_number',
      b.data->>'customer_name',
      b.data->>'model',
      b.data->>'suffix_1',
      case when v_kitty_delta >= 0 then 'deal_surplus' else 'deal_draw' end,
      v_kitty_delta,
      v_threshold,
      v_disc,
      v_tkm,
      v_dealer_scheme,
      v_subvention,
      v_rem,
      auth.uid(),
      actor_name
    )
    on conflict (booking_id) where booking_id is not null do update set
      month_ym = excluded.month_ym,
      order_number = excluded.order_number,
      customer_name = excluded.customer_name,
      model = excluded.model,
      suffix = excluded.suffix,
      entry_type = excluded.entry_type,
      amount = excluded.amount,
      threshold_limit = excluded.threshold_limit,
      approved_discount = excluded.approved_discount,
      tkm_share = excluded.tkm_share,
      dealer_scheme_share = excluded.dealer_scheme_share,
      subvention_share = excluded.subvention_share,
      notes = excluded.notes,
      actor_id = excluded.actor_id,
      actor_name = excluded.actor_name;
  end if;

  insert into file_mov.finance_ledger_entries(booking_id, branch_id, dealer_discount, tkm_target, updated_by, updated_by_name)
  values(b.id, b.branch_id, v_nippon, v_tkm, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    dealer_discount = case
      when file_mov.finance_ledger_entries.month_closed_ym is null then excluded.dealer_discount
      else file_mov.finance_ledger_entries.dealer_discount
    end,
    tkm_target = case
      when file_mov.finance_ledger_entries.month_closed_ym is null then excluded.tkm_target
      else file_mov.finance_ledger_entries.tkm_target
    end,
    updated_at = now();

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'booking.discount_verified_by_sm',
    b.id,
    b.revision,
    'Discount Rs. ' || v_disc::text || ' (TKM: Rs. ' || v_tkm::text || ', Nippon: Rs. ' || v_nippon::text || ', Kitty: ' || v_kitty_delta::text || ')'
  );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov_private.normalize_scheme_rules(jsonb) owner to filesdigi_commands;
alter function file_mov.upsert_sm_scheme_matrix(uuid, text, text, text, numeric, numeric, numeric, numeric, numeric, jsonb, text) owner to filesdigi_commands;
alter function file_mov.delete_sm_scheme_matrix(uuid) owner to filesdigi_commands;
alter function file_mov.copy_sm_scheme_matrix_month(uuid, text, text) owner to filesdigi_commands;
alter function file_mov.upsert_sm_kitty_pool(uuid, text, numeric, boolean, text) owner to filesdigi_commands;
alter function file_mov.update_sm_claim_proof_status(uuid, text, text) owner to filesdigi_commands;
alter function file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb, uuid, text, numeric, numeric, numeric, numeric, text) owner to filesdigi_commands;

revoke all on function
  file_mov.upsert_sm_scheme_matrix(uuid, text, text, text, numeric, numeric, numeric, numeric, numeric, jsonb, text),
  file_mov.delete_sm_scheme_matrix(uuid),
  file_mov.copy_sm_scheme_matrix_month(uuid, text, text),
  file_mov.upsert_sm_kitty_pool(uuid, text, numeric, boolean, text),
  file_mov.update_sm_claim_proof_status(uuid, text, text),
  file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb, uuid, text, numeric, numeric, numeric, numeric, text)
from public, anon, authenticated, service_role;

grant execute on function
  file_mov.upsert_sm_scheme_matrix(uuid, text, text, text, numeric, numeric, numeric, numeric, numeric, jsonb, text),
  file_mov.delete_sm_scheme_matrix(uuid),
  file_mov.copy_sm_scheme_matrix_month(uuid, text, text),
  file_mov.upsert_sm_kitty_pool(uuid, text, numeric, boolean, text),
  file_mov.update_sm_claim_proof_status(uuid, text, text),
  file_mov.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb, uuid, text, numeric, numeric, numeric, numeric, text)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261227000200_grant_sm_tables_to_commands_role.sql =====
-- Migration: 20261227000200_grant_sm_tables_to_commands_role.sql
-- Grant filesdigi_commands full access to the SM scheme matrix and KITTY tables
-- so security definer RPCs owned by filesdigi_commands can read and write them cleanly.

grant select, insert, update, delete on
  file_mov.sm_monthly_scheme_matrices,
  file_mov.sm_kitty_monthly_pools,
  file_mov.sm_kitty_ledger_entries
to filesdigi_commands;


-- ===== Migration: supabase/migrations/20261227000300_set_sm_tables_owner_to_commands.sql =====
-- Migration: 20261227000300_set_sm_tables_owner_to_commands.sql
-- Set filesdigi_commands as owner of the SM scheme matrix and KITTY tables
-- matching the project's command-role ownership pattern for RLS-enabled tables.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

alter table file_mov.sm_monthly_scheme_matrices owner to filesdigi_commands;
alter table file_mov.sm_kitty_monthly_pools owner to filesdigi_commands;
alter table file_mov.sm_kitty_ledger_entries owner to filesdigi_commands;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261228000100_sm_excel_bulk_import.sql =====
-- Migration: 20261228000100_sm_excel_bulk_import.sql
-- Adds SM-only bulk Excel import RPC for monthly Model x Suffix scheme matrices.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.bulk_upsert_sm_scheme_matrices(
  p_branch uuid,
  p_month_ym text,
  p_rows jsonb,
  p_overwrite boolean default true
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_month text := btrim(coalesce(p_month_ym, ''));
  v_actor_name text;
  elem jsonb;
  v_model text;
  v_suffix text;
  v_so numeric(12,2);
  v_tl numeric(12,2);
  v_sm numeric(12,2);
  v_budget numeric(12,2);
  v_kitty numeric(12,2);
  v_rules jsonb;
  v_notes text;
  v_exists boolean;
  v_inserted integer := 0;
  v_updated integer := 0;
  v_skipped integer := 0;
  v_count integer := 0;
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_month !~ '^\d{4}-\d{2}$' then
    raise exception 'invalid_month' using errcode='22023';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'invalid_rows_payload' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role='SM' and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select display_name into v_actor_name from file_mov.staff where id=auth.uid();

  for elem in select value from jsonb_array_elements(p_rows) loop
    exit when v_count >= 200;
    if jsonb_typeof(elem) <> 'object' then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    v_model := left(btrim(coalesce(elem->>'model', '')), 120);
    v_suffix := left(btrim(coalesce(elem->>'suffix', '')), 120);
    if v_model = '' then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    v_so := round(greatest(0, coalesce((elem->>'so_limit')::numeric, 10000)), 2);
    v_tl := round(greatest(0, coalesce((elem->>'tl_limit')::numeric, 20000)), 2);
    v_sm := round(greatest(0, coalesce((elem->>'sm_limit')::numeric, 30000)), 2);
    v_budget := round(greatest(0, coalesce((elem->>'management_budget')::numeric, 35000)), 2);
    v_kitty := round(greatest(0, coalesce((elem->>'kitty_allowance')::numeric, v_sm)), 2);
    v_rules := file_mov_private.normalize_scheme_rules(elem->'scheme_rules');
    v_notes := nullif(left(btrim(coalesce(elem->>'notes', '')), 500), '');

    select exists(
      select 1 from file_mov.sm_monthly_scheme_matrices
      where branch_id = p_branch
        and month_ym = v_month
        and lower(btrim(model)) = lower(v_model)
        and lower(btrim(suffix)) = lower(v_suffix)
        and active = true
    ) into v_exists;

    if v_exists and not coalesce(p_overwrite, true) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    insert into file_mov.sm_monthly_scheme_matrices(
      branch_id, month_ym, model, suffix, so_limit, tl_limit, sm_limit,
      management_budget, kitty_allowance, scheme_rules, notes, active, updated_by, updated_by_name
    ) values (
      p_branch, v_month, v_model, v_suffix, v_so, v_tl, v_sm,
      v_budget, v_kitty, v_rules, v_notes, true, auth.uid(), v_actor_name
    )
    on conflict (branch_id, month_ym, lower(btrim(model)), lower(btrim(suffix))) do update set
      model = excluded.model,
      suffix = excluded.suffix,
      so_limit = excluded.so_limit,
      tl_limit = excluded.tl_limit,
      sm_limit = excluded.sm_limit,
      management_budget = excluded.management_budget,
      kitty_allowance = excluded.kitty_allowance,
      scheme_rules = excluded.scheme_rules,
      notes = excluded.notes,
      active = true,
      updated_by = excluded.updated_by,
      updated_by_name = excluded.updated_by_name,
      updated_at = now();

    if v_exists then
      v_updated := v_updated + 1;
    else
      v_inserted := v_inserted + 1;
    end if;
    v_count := v_count + 1;
  end loop;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
  values(
    p_branch,
    auth.uid(),
    'sm.scheme_matrix_excel_imported',
    p_branch,
    'Imported ' || v_month || ' schemes: ' || v_inserted::text || ' added, ' || v_updated::text || ' updated, ' || v_skipped::text || ' skipped'
  );

  return jsonb_build_object(
    'inserted', v_inserted,
    'updated', v_updated,
    'skipped', v_skipped
  );
end $$;

alter function file_mov.bulk_upsert_sm_scheme_matrices(uuid, text, jsonb, boolean) owner to filesdigi_commands;
revoke all on function file_mov.bulk_upsert_sm_scheme_matrices(uuid, text, jsonb, boolean) from public, anon, authenticated, service_role;
grant execute on function file_mov.bulk_upsert_sm_scheme_matrices(uuid, text, jsonb, boolean) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261228000200_sm_configurable_schemes_and_apply_all.sql =====
-- Migration: 20261228000200_sm_configurable_schemes_and_apply_all.sql
-- Adds rich scheme configuration fields (description, pinned_to_so, enabled),
-- safe branch-scoped discount catalog RPC for SO/TL/SM, and month-wide SM scheme propagation RPC.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov_private.normalize_scheme_rules(p_rules jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  elem jsonb;
  v_out jsonb := '[]'::jsonb;
  v_key text;
  v_label text;
  v_desc text;
  v_max numeric(12,2);
  v_tkm numeric(5,2);
  v_dealer numeric(5,2);
  v_req_proof boolean;
  v_proof_label text;
  v_all_units boolean;
  v_pinned boolean;
  v_enabled boolean;
  v_cnt integer := 0;
begin
  if p_rules is null or jsonb_typeof(p_rules) <> 'array' then
    return '[]'::jsonb;
  end if;
  for elem in select value from jsonb_array_elements(p_rules) loop
    exit when v_cnt >= 35;
    if jsonb_typeof(elem) = 'object' then
      v_label := left(btrim(coalesce(elem->>'label', elem->>'key', '')), 80);
      v_key := left(lower(regexp_replace(coalesce(nullif(btrim(elem->>'key'), ''), v_label), '[^a-z0-9_]+', '_', 'g')), 60);
      v_desc := left(btrim(coalesce(elem->>'description', '')), 200);
      begin
        v_max := round(greatest(0, coalesce((elem->>'max_amount')::numeric, 0)), 2);
      exception when others then
        v_max := 0;
      end;
      begin
        v_tkm := least(100, greatest(0, coalesce((elem->>'tkm_pct')::numeric, 0)));
      exception when others then
        v_tkm := 0;
      end;
      v_dealer := round(greatest(0, 100 - v_tkm), 2);
      v_req_proof := coalesce((elem->>'requires_proof')::boolean, false);
      v_proof_label := left(btrim(coalesce(elem->>'proof_label', '')), 80);
      v_all_units := coalesce((elem->>'auto_apply_all_units')::boolean, false);
      v_pinned := coalesce((elem->>'pinned_to_so')::boolean, v_key in ('ntl', 'exchange_bonus', 'loyalty_bonus'));
      v_enabled := coalesce((elem->>'enabled')::boolean, true);
      if v_label <> '' and v_key <> '' then
        v_out := v_out || jsonb_build_array(
          jsonb_build_object(
            'key', v_key,
            'label', v_label,
            'description', v_desc,
            'max_amount', v_max,
            'tkm_pct', v_tkm,
            'dealer_pct', v_dealer,
            'requires_proof', v_req_proof,
            'proof_label', v_proof_label,
            'auto_apply_all_units', v_all_units,
            'pinned_to_so', v_pinned,
            'enabled', v_enabled
          )
        );
        v_cnt := v_cnt + 1;
      end if;
    end if;
  end loop;
  return v_out;
end $$;

create or replace function file_mov.get_branch_discount_catalog(
  p_branch uuid,
  p_month_ym text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_month text := nullif(btrim(coalesce(p_month_ym, '')), '');
  v_out jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or p_branch is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid()
      and m.branch_id = p_branch
      and m.active
      and s.active;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'branch_id', m.branch_id,
        'month_ym', m.month_ym,
        'model', m.model,
        'suffix', m.suffix,
        'so_limit', m.so_limit,
        'tl_limit', m.tl_limit,
        'scheme_rules', file_mov_private.normalize_scheme_rules(m.scheme_rules),
        'active', m.active,
        'updated_at', m.updated_at
      )
      order by m.month_ym desc, m.model asc, m.suffix asc
    ),
    '[]'::jsonb
  )
  into v_out
  from file_mov.sm_monthly_scheme_matrices m
  where m.branch_id = p_branch
    and m.active = true
    and (v_month is null or m.month_ym = v_month);

  return v_out;
end $$;

create or replace function file_mov.apply_sm_schemes_everywhere_month(
  p_branch uuid,
  p_month_ym text,
  p_scheme_rules jsonb,
  p_source_model text default '',
  p_source_suffix text default '',
  p_overwrite_caps boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_month text := btrim(coalesce(p_month_ym, ''));
  v_src_model text := lower(btrim(coalesce(p_source_model, '')));
  v_src_suffix text := lower(btrim(coalesce(p_source_suffix, '')));
  v_rules jsonb := file_mov_private.normalize_scheme_rules(p_scheme_rules);
  v_actor_name text;
  r_row record;
  v_existing_caps jsonb;
  v_merged jsonb;
  v_rule jsonb;
  v_rule_key text;
  v_cap numeric(12,2);
  v_updated integer := 0;
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_month !~ '^\d{4}-\d{2}$' then
    raise exception 'invalid_month' using errcode='22023';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid() and m.branch_id = p_branch and m.role = 'SM' and m.active and s.active for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select display_name into v_actor_name from file_mov.staff where id = auth.uid();

  for r_row in
    select id, model, suffix, scheme_rules
    from file_mov.sm_monthly_scheme_matrices
    where branch_id = p_branch
      and month_ym = v_month
      and active = true
      and not (lower(btrim(model)) = v_src_model and lower(btrim(suffix)) = v_src_suffix)
    for update
  loop
    select coalesce(
      jsonb_object_agg(elem->>'key', (elem->>'max_amount')::numeric),
      '{}'::jsonb
    )
    into v_existing_caps
    from jsonb_array_elements(coalesce(r_row.scheme_rules, '[]'::jsonb)) elem
    where coalesce(elem->>'key', '') <> '';

    v_merged := '[]'::jsonb;
    for v_rule in select value from jsonb_array_elements(v_rules) loop
      v_rule_key := v_rule->>'key';
      if coalesce(p_overwrite_caps, false) then
        v_cap := round(greatest(0, coalesce((v_rule->>'max_amount')::numeric, 0)), 2);
      elsif v_existing_caps ? v_rule_key then
        v_cap := round(greatest(0, coalesce((v_existing_caps->>v_rule_key)::numeric, 0)), 2);
      else
        v_cap := round(greatest(0, coalesce((v_rule->>'max_amount')::numeric, 0)), 2);
      end if;
      v_merged := v_merged || jsonb_build_array(v_rule || jsonb_build_object('max_amount', v_cap));
    end loop;

    update file_mov.sm_monthly_scheme_matrices set
      scheme_rules = v_merged,
      updated_by = auth.uid(),
      updated_by_name = v_actor_name,
      updated_at = now()
    where id = r_row.id;

    v_updated := v_updated + 1;
  end loop;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
  values(
    p_branch,
    auth.uid(),
    'sm.scheme_catalog_applied_everywhere',
    p_branch,
    'Propagated scheme configuration across ' || v_updated::text || ' active rules in ' || v_month ||
      case when coalesce(p_overwrite_caps, false) then ' (with max caps)' else ' (preserving model caps)' end
  );

  return jsonb_build_object('updated_rules', v_updated);
end $$;

alter function file_mov_private.normalize_scheme_rules(jsonb) owner to filesdigi_commands;
alter function file_mov.get_branch_discount_catalog(uuid, text) owner to filesdigi_commands;
alter function file_mov.apply_sm_schemes_everywhere_month(uuid, text, jsonb, text, text, boolean) owner to filesdigi_commands;

revoke all on function file_mov.get_branch_discount_catalog(uuid, text) from public, anon, authenticated, service_role;
revoke all on function file_mov.apply_sm_schemes_everywhere_month(uuid, text, jsonb, text, text, boolean) from public, anon, authenticated, service_role;

grant execute on function file_mov.get_branch_discount_catalog(uuid, text) to authenticated;
grant execute on function file_mov.apply_sm_schemes_everywhere_month(uuid, text, jsonb, text, text, boolean) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261228000300_bo_vahan_application_after_insurance.sql =====
-- Migration: 20261228000300_bo_vahan_application_after_insurance.sql
-- Adds dedicated idempotent BO command `save_bo_vahan_application` unlocked once Insurance returns to Back Office,
-- updating only vahan_app_no / vahan_entered_* without overwriting Form 20 or disclaimer status.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.save_bo_vahan_application(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_vahan_app_no text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_vahan text := btrim(coalesce(p_vahan_app_no, ''));
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if length(v_vahan) < 3 or length(v_vahan) > 100 then
    raise exception 'invalid_vahan_app_no' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'save_bo_vahan_application',
    'booking', p_booking,
    'revision', p_revision,
    'vahan_app_no', upper(v_vahan)
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state not in ('bo_review', 'allocated') then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_completed_at is null then
    raise exception 'insurance_completion_required' using errcode='22023';
  end if;

  update file_mov.bookings set
    state='bo_review',
    revision=revision+1,
    updated_at=v_now
  where id=b.id returning * into b;

  update file_mov.bo_preparations set
    vahan_app_no=upper(v_vahan),
    vahan_entered_by=auth.uid(),
    vahan_entered_at=v_now,
    updated_at=v_now
  where booking_id=b.id;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.vahan_application_saved', b.id, b.revision, upper(v_vahan));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.save_bo_vahan_application(uuid, uuid, integer, text) owner to filesdigi_commands;
revoke all on function file_mov.save_bo_vahan_application(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.save_bo_vahan_application(uuid, uuid, integer, text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261228000400_bo_sale_letter_and_disclaimer_docs.sql =====
-- Migration: 20261228000400_bo_sale_letter_and_disclaimer_docs.sql
-- Adds 'sale_letter' to booking_documents allowed kinds and grants BO/Admin upload access
-- alongside 'disclaimer' and 'vahan_ack' before sending to Accounts.

alter table file_mov.booking_documents
  drop constraint if exists booking_documents_kind_check;

alter table file_mov.booking_documents
  add constraint booking_documents_kind_check check (
    kind = any (array[
      'aadhaar'::text, 'pan'::text, 'customer_photo'::text,
      'driving_licence'::text, 'passport'::text, 'voter_id'::text, 'address_proof'::text, 'gst_certificate'::text,
      'form20'::text, 'form21'::text, 'form22'::text, 'form34'::text,
      'sale_letter'::text, 'disclaimer'::text, 'vahan_ack'::text, 'payment_receipt'::text, 'cashier_receipt'::text,
      'vehicle_change_letter'::text,
      'insurance_policy'::text, 'vehicle_invoice'::text, 'road_tax_receipt'::text,
      'fastag_document'::text, 'accessories_bill'::text, 'rto_rc_copy'::text,
      'gate_pass'::text, 'delivery_acknowledgment'::text
    ])
  );

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
begin
  if auth.uid() is null or not file_mov_private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar', 'pan', 'driving_licence', 'passport', 'voter_id', 'address_proof', 'gst_certificate') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'customer_photo' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or (m.role='TL' and m.team_id=b.team_id)
        or m.role='Admin'
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('sm_review', 'allocated', 'bo_review') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or m.role in ('TL','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','sale_letter','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'sm_review', 'allocated', 'bo_review'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_completed_at is not null) then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan','driving_licence','passport','voter_id','address_proof','gst_certificate'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan','driving_licence','passport','voter_id','address_proof','gst_certificate'))
        or (b.state in ('sm_review', 'allocated', 'bo_review') and d.kind = 'customer_photo' and (
          (b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role = 'TL' and m.team_id = b.team_id)
          or m.role = 'Admin'
        ))
        or (b.deleted_at is null and b.state <> 'archived' and d.kind = 'vehicle_change_letter' and ((m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id) or m.role in ('TL', 'Admin')))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','sale_letter','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'sm_review', 'allocated', 'bo_review') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'cashier_receipt' and b.deleted_at is null and b.state <> 'archived' and m.role in ('Cashier', 'Admin'))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

alter function file_mov_private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261228000500_accounts_tally_and_fastag_docs.sql =====
-- Migration: 20261228000500_accounts_tally_and_fastag_docs.sql
-- Adds Tally voucher/entry tracking and FASTag document upload & portal reference fields
-- on accounts_records, with backward-compatible updates to record_vehicle_invoice and record_fastag_issuance.

alter table file_mov.accounts_records
  add column if not exists tally_voucher_no text check(tally_voucher_no is null or length(tally_voucher_no) between 1 and 64),
  add column if not exists tally_entry_date date,
  add column if not exists tally_narration text check(tally_narration is null or length(tally_narration) <= 500),
  add column if not exists fastag_document_id uuid references file_mov.booking_documents(id) on delete set null,
  add column if not exists fastag_mobile text check(fastag_mobile is null or length(fastag_mobile) between 1 and 32),
  add column if not exists fastag_portal_ref text check(fastag_portal_ref is null or length(fastag_portal_ref) between 1 and 64),
  add column if not exists fastag_remarks text check(fastag_remarks is null or length(fastag_remarks) <= 500);

grant create on schema file_mov, file_mov_private to filesdigi_commands;

drop function if exists file_mov.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid);

create or replace function file_mov.record_vehicle_invoice(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_invoice_number text,
  p_invoice_date date,
  p_ex_showroom numeric,
  p_total_amount numeric,
  p_tcs numeric default 0,
  p_document_id uuid default null,
  p_tally_voucher_no text default null,
  p_tally_entry_date date default null,
  p_tally_narration text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
  v_voucher text := nullif(btrim(coalesce(p_tally_voucher_no, '')), '');
  v_narration text := nullif(btrim(coalesce(p_tally_narration, '')), '');
  v_entry_date date := coalesce(p_tally_entry_date, p_invoice_date);
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
    raise exception 'accounts_not_dispatched' using errcode='42501';
  end if;

  -- Rule D-16 invariant check: Motor insurance must precede vehicle commercial invoicing
  if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued')
     and not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_completed_at is not null) then
    raise exception 'Rule D-16 violation: Motor insurance policy must be issued before generating commercial vehicle tax invoice' using errcode='22023';
  end if;

  if p_invoice_number is null or length(btrim(p_invoice_number)) = 0 or length(btrim(p_invoice_number)) > 64 then
    raise exception 'missing_invoice_number' using errcode='22023';
  end if;
  if p_invoice_date is null then
    raise exception 'missing_invoice_date' using errcode='22023';
  end if;
  if p_ex_showroom is null or p_ex_showroom <= 0 then
    raise exception 'invalid_ex_showroom_amount' using errcode='22023';
  end if;
  if p_total_amount is null or p_total_amount <= 0 then
    raise exception 'invalid_total_invoice_amount' using errcode='22023';
  end if;
  if v_voucher is not null and length(v_voucher) > 64 then
    raise exception 'invalid_tally_voucher_no' using errcode='22023';
  end if;
  if v_narration is not null and length(v_narration) > 500 then
    raise exception 'invalid_tally_narration' using errcode='22023';
  end if;

  if p_document_id is not null then
    perform 1 from file_mov.booking_documents
      where id=p_document_id and booking_id=b.id and kind='vehicle_invoice' and status in ('ready', 'finalized');
    if not found then raise exception 'invalid_invoice_document' using errcode='22023'; end if;
  end if;

  insert into file_mov.accounts_records(
    booking_id, branch_id,
    invoice_number, invoice_date, ex_showroom_amount, tcs_amount, total_invoice_amount,
    tally_voucher_no, tally_entry_date, tally_narration,
    invoice_document_id, invoiced_by, invoiced_at, status, updated_at
  ) values (
    b.id, v_branch,
    btrim(p_invoice_number), p_invoice_date, p_ex_showroom, coalesce(p_tcs, 0), p_total_amount,
    v_voucher, case when v_voucher is not null then v_entry_date else p_tally_entry_date end, v_narration,
    p_document_id, auth.uid(), now(), 'invoiced', now()
  )
  on conflict (booking_id) do update set
    invoice_number=excluded.invoice_number,
    invoice_date=excluded.invoice_date,
    ex_showroom_amount=excluded.ex_showroom_amount,
    tcs_amount=excluded.tcs_amount,
    total_invoice_amount=excluded.total_invoice_amount,
    tally_voucher_no=coalesce(excluded.tally_voucher_no, accounts_records.tally_voucher_no),
    tally_entry_date=coalesce(excluded.tally_entry_date, accounts_records.tally_entry_date),
    tally_narration=coalesce(excluded.tally_narration, accounts_records.tally_narration),
    invoice_document_id=coalesce(excluded.invoice_document_id, accounts_records.invoice_document_id),
    invoiced_by=auth.uid(),
    invoiced_at=now(),
    status=case when accounts_records.status='pending' then 'invoiced' else accounts_records.status end,
    updated_at=now();

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.invoice_recorded', b.id, b.revision,
    'Tally & Tax Invoice ' || btrim(p_invoice_number)
    || coalesce(' (Tally #' || v_voucher || ')', '')
    || ' recorded for Rs. ' || p_total_amount::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_vehicle_invoice','booking',b.id,'invoice',btrim(p_invoice_number),'voucher',coalesce(v_voucher,'')), b.id);

  return b.id;
end $$;

drop function if exists file_mov.record_fastag_issuance(uuid, uuid, integer, text, text, numeric, numeric);

create or replace function file_mov.record_fastag_issuance(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_fastag_tag_id text,
  p_fastag_bank text,
  p_security_deposit numeric default 200,
  p_wallet_balance numeric default 300,
  p_document_id uuid default null,
  p_fastag_mobile text default null,
  p_portal_ref text default null,
  p_remarks text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
  v_mobile text := nullif(btrim(coalesce(p_fastag_mobile, '')), '');
  v_portal_ref text := nullif(btrim(coalesce(p_portal_ref, '')), '');
  v_remarks text := nullif(btrim(coalesce(p_remarks, '')), '');
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
    raise exception 'accounts_not_dispatched' using errcode='42501';
  end if;

  if p_fastag_tag_id is null or length(btrim(p_fastag_tag_id)) = 0 or length(btrim(p_fastag_tag_id)) > 64 then
    raise exception 'missing_fastag_id' using errcode='22023';
  end if;
  if p_fastag_bank is null or length(btrim(p_fastag_bank)) = 0 or length(btrim(p_fastag_bank)) > 64 then
    raise exception 'missing_fastag_bank' using errcode='22023';
  end if;
  if v_mobile is not null and length(v_mobile) > 32 then
    raise exception 'invalid_fastag_mobile' using errcode='22023';
  end if;
  if v_portal_ref is not null and length(v_portal_ref) > 64 then
    raise exception 'invalid_fastag_portal_ref' using errcode='22023';
  end if;
  if v_remarks is not null and length(v_remarks) > 500 then
    raise exception 'invalid_fastag_remarks' using errcode='22023';
  end if;

  if p_document_id is not null then
    perform 1 from file_mov.booking_documents
      where id=p_document_id and booking_id=b.id and kind='fastag_document' and status in ('ready', 'finalized');
    if not found then raise exception 'invalid_fastag_document' using errcode='22023'; end if;
  end if;

  insert into file_mov.accounts_records(
    booking_id, branch_id,
    fastag_tag_id, fastag_bank, fastag_security_deposit, fastag_wallet_balance,
    fastag_mobile, fastag_portal_ref, fastag_remarks, fastag_document_id,
    fastag_issued_by, fastag_issued_at, fastag_handover_status, status, updated_at
  ) values (
    b.id, v_branch,
    btrim(p_fastag_tag_id), btrim(p_fastag_bank), coalesce(p_security_deposit, 200), coalesce(p_wallet_balance, 300),
    v_mobile, v_portal_ref, v_remarks, p_document_id,
    auth.uid(), now(), 'pending_handover', 'fastag_ready', now()
  )
  on conflict (booking_id) do update set
    fastag_tag_id=excluded.fastag_tag_id,
    fastag_bank=excluded.fastag_bank,
    fastag_security_deposit=excluded.fastag_security_deposit,
    fastag_wallet_balance=excluded.fastag_wallet_balance,
    fastag_mobile=coalesce(excluded.fastag_mobile, accounts_records.fastag_mobile),
    fastag_portal_ref=coalesce(excluded.fastag_portal_ref, accounts_records.fastag_portal_ref),
    fastag_remarks=coalesce(excluded.fastag_remarks, accounts_records.fastag_remarks),
    fastag_document_id=coalesce(excluded.fastag_document_id, accounts_records.fastag_document_id),
    fastag_issued_by=auth.uid(),
    fastag_issued_at=now(),
    status=case when accounts_records.status='pending' then 'fastag_ready' else accounts_records.status end,
    updated_at=now();

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.fastag_issued', b.id, b.revision,
    'FASTag issued: ' || btrim(p_fastag_tag_id) || ' (' || btrim(p_fastag_bank) || ')'
    || coalesce(' · Ref ' || v_portal_ref, ''));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_fastag_issuance','booking',b.id,'tag',btrim(p_fastag_tag_id)), b.id);

  return b.id;
end $$;

alter function file_mov.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text) owner to filesdigi_commands;
revoke all on function file_mov.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text) to authenticated;

alter function file_mov.record_fastag_issuance(uuid, uuid, integer, text, text, numeric, numeric, uuid, text, text, text) owner to filesdigi_commands;
revoke all on function file_mov.record_fastag_issuance(uuid, uuid, integer, text, text, numeric, numeric, uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_fastag_issuance(uuid, uuid, integer, text, text, numeric, numeric, uuid, text, text, text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261228000600_accounts_return_tally_fastag_to_bo.sql =====
-- Migration: 20261228000600_accounts_return_tally_fastag_to_bo.sql
-- Supports PDF Arrow 6 (SRC-H06): after Accounts completes Job 1 (Tally/Invoice + file upload)
-- and Job 2 (FASTag + receipt upload), Accounts explicitly returns the file to Back Office
-- before the subsequent Road Tax / Final Clearance stage.

alter table file_mov.bo_preparations
  add column if not exists accounts_returned_at timestamptz,
  add column if not exists accounts_returned_by uuid references file_mov.staff(id);

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.return_accounts_tally_fastag_to_bo(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  v_rec file_mov.accounts_records;
  actor_name text;
  v_now timestamptz := now();
  v_req jsonb;
  v_saved file_mov_private.command_results;
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'return_accounts_tally_fastag_to_bo',
    'booking', p_booking,
    'revision', p_revision
  );
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;
  if not found or prep.accounts_dispatched_at is null then
    raise exception 'accounts_not_dispatched' using errcode='42501';
  end if;

  select * into v_rec from file_mov.accounts_records where booking_id=b.id;
  if not found or v_rec.invoice_number is null then
    raise exception 'tally_invoice_missing' using errcode='22023';
  end if;
  if v_rec.invoice_document_id is null then
    raise exception 'tally_document_missing' using errcode='22023';
  end if;
  if v_rec.fastag_tag_id is null then
    raise exception 'fastag_missing' using errcode='22023';
  end if;
  if v_rec.fastag_document_id is null then
    raise exception 'fastag_document_missing' using errcode='22023';
  end if;

  update file_mov.bo_preparations set
    accounts_returned_at = coalesce(accounts_returned_at, v_now),
    accounts_returned_by = coalesce(accounts_returned_by, auth.uid()),
    updated_at = v_now
  where booking_id = b.id;

  update file_mov.bookings set
    state = case when state = 'allocated' then 'bo_review' else state end,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id
  returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'accounts.returned_to_bo',
    b.id,
    b.revision,
    'Accounts returned Tally (' || coalesce(v_rec.tally_voucher_no, v_rec.invoice_number) || ') and FASTag (' || v_rec.fastag_tag_id || ') to Back Office'
  );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, b.id);

  return b.id;
end $$;

alter function file_mov.return_accounts_tally_fastag_to_bo(uuid, uuid, integer) owner to filesdigi_commands;
revoke all on function file_mov.return_accounts_tally_fastag_to_bo(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function file_mov.return_accounts_tally_fastag_to_bo(uuid, uuid, integer) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261228000700_bo_vahan_verify_road_tax_flow.sql =====
-- Migration: 20261228000700_bo_vahan_verify_road_tax_flow.sql
-- Supports PDF Arrow 7 (SRC-H07): after Accounts returns Tally & FASTag to BO,
-- BO verifies uploaded documents and values in VAHAN portal via a verification checkbox,
-- automatically dispatching the Road Tax step to Accounts.
-- Also aligns road_tax_payment_mode constraint with UI options and enforces the gate
-- whenever Accounts has returned Tally & FASTag.

alter table file_mov.bo_preparations
  add column if not exists vahan_docs_verified_at timestamptz,
  add column if not exists vahan_docs_verified_by uuid references file_mov.staff(id),
  add column if not exists road_tax_dispatched_at timestamptz,
  add column if not exists road_tax_dispatched_by uuid references file_mov.staff(id);

alter table file_mov.accounts_records
  drop constraint if exists accounts_records_road_tax_payment_mode_check;

alter table file_mov.accounts_records
  add constraint accounts_records_road_tax_payment_mode_check check (
    road_tax_payment_mode is null
    or road_tax_payment_mode in ('e_treasury_netbanking', 'vahan_challan', 'upi', 'rtgs_neft', 'challan_cash', 'dd')
  );

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.verify_bo_vahan_and_send_road_tax(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_bo_vahan_and_send_road_tax',
    'booking', p_booking,
    'revision', p_revision
  );
  select * into saved from file_mov_private.command_results where actor_id = auth.uid() and operation_id = p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode = '22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode = '42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid() and m.branch_id = b.branch_id and m.active and s.active
      and m.role in ('BO', 'Admin') for share of m, s;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  if b.state not in ('bo_review', 'allocated') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if b.revision <> p_revision then
    raise exception 'stale_revision' using errcode = '40001';
  end if;

  select * into prep from file_mov.bo_preparations where booking_id = b.id for update;
  if not found or prep.accounts_dispatched_at is null then
    raise exception 'accounts_not_dispatched' using errcode = '22023';
  end if;
  if prep.accounts_returned_at is null then
    raise exception 'accounts_return_required' using errcode = '22023';
  end if;

  update file_mov.bo_preparations set
    vahan_docs_verified_at = coalesce(vahan_docs_verified_at, v_now),
    vahan_docs_verified_by = coalesce(vahan_docs_verified_by, auth.uid()),
    road_tax_dispatched_at = coalesce(road_tax_dispatched_at, v_now),
    road_tax_dispatched_by = coalesce(road_tax_dispatched_by, auth.uid()),
    updated_at = v_now
  where booking_id = b.id;

  update file_mov.bookings set
    state = 'bo_review',
    revision = revision + 1,
    updated_at = v_now
  where id = b.id
  returning * into b;

  select display_name into actor_name from file_mov.staff where id = auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'bo.vahan_verified_and_sent_road_tax',
    b.id,
    b.revision,
    'BO verified documents and values on VAHAN portal and triggered Road Tax dispatch to Accounts'
  );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);

  return b.id;
end $$;

create or replace function file_mov.record_road_tax_payment(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_receipt_no text,
  p_amount numeric,
  p_payment_mode text,
  p_paid_date date,
  p_document_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  v_branch uuid;
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode = '22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  if exists (select 1 from file_mov_private.command_results where actor_id = auth.uid() and operation_id = p_operation) then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
    select result into b.id from file_mov_private.command_results where actor_id = auth.uid() and operation_id = p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id = p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode = '42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid() and m.branch_id = v_branch and m.active and s.active
      and m.role in ('Accounts', 'Admin') for share of m, s;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;

  select * into prep from file_mov.bo_preparations where booking_id = b.id;
  if not found or prep.accounts_dispatched_at is null then
    raise exception 'accounts_not_dispatched' using errcode = '42501';
  end if;
  if prep.accounts_returned_at is not null and prep.road_tax_dispatched_at is null then
    raise exception 'bo_vahan_verification_required' using errcode = '22023';
  end if;

  if p_receipt_no is null or length(btrim(p_receipt_no)) = 0 or length(btrim(p_receipt_no)) > 64 then
    raise exception 'missing_receipt_no' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_tax_amount' using errcode = '22023';
  end if;
  if p_paid_date is null then
    raise exception 'missing_paid_date' using errcode = '22023';
  end if;
  if p_payment_mode is null or p_payment_mode not in ('e_treasury_netbanking', 'vahan_challan', 'upi', 'rtgs_neft', 'challan_cash', 'dd') then
    raise exception 'invalid_payment_mode' using errcode = '22023';
  end if;

  if p_document_id is not null then
    perform 1 from file_mov.booking_documents
      where id = p_document_id and booking_id = b.id and kind = 'road_tax_receipt' and status in ('ready', 'finalized');
    if not found then raise exception 'invalid_tax_document' using errcode = '22023'; end if;
  end if;

  insert into file_mov.accounts_records(
    booking_id, branch_id,
    road_tax_receipt_no, road_tax_amount, road_tax_payment_mode, road_tax_paid_date,
    road_tax_document_id, road_tax_recorded_by, road_tax_recorded_at, status, updated_at
  ) values (
    b.id, v_branch,
    btrim(p_receipt_no), p_amount, p_payment_mode, p_paid_date,
    p_document_id, auth.uid(), now(), 'road_tax_paid', now()
  )
  on conflict (booking_id) do update set
    road_tax_receipt_no = excluded.road_tax_receipt_no,
    road_tax_amount = excluded.road_tax_amount,
    road_tax_payment_mode = excluded.road_tax_payment_mode,
    road_tax_paid_date = excluded.road_tax_paid_date,
    road_tax_document_id = coalesce(excluded.road_tax_document_id, accounts_records.road_tax_document_id),
    road_tax_recorded_by = auth.uid(),
    road_tax_recorded_at = now(),
    status = case when accounts_records.status = 'pending' then 'road_tax_paid' else accounts_records.status end,
    updated_at = now();

  update file_mov.bookings set revision = revision + 1, updated_at = now() where id = b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.road_tax_recorded', b.id, b.revision,
    'Kerala road tax payment challan ' || btrim(p_receipt_no) || ' recorded for Rs. ' || p_amount::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd', 'record_road_tax_payment', 'booking', b.id, 'receipt', btrim(p_receipt_no)), b.id);

  return b.id;
end $$;

alter function file_mov.verify_bo_vahan_and_send_road_tax(uuid, uuid, integer) owner to filesdigi_commands;
revoke all on function file_mov.verify_bo_vahan_and_send_road_tax(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function file_mov.verify_bo_vahan_and_send_road_tax(uuid, uuid, integer) to authenticated;

alter function file_mov.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) owner to filesdigi_commands;
revoke all on function file_mov.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261228000800_road_tax_temp_vs_permanent_reg.sql =====
-- Migration: 20261228000800_road_tax_temp_vs_permanent_reg.sql
-- Differentiates Temporary vs Permanent registration completion after Accounts records Road Tax:
--   - Temporary: Road Tax payment completes registration immediately (no number plate needed)
--     and logs an audit event for SM/SO morning visibility.
--   - Permanent: Registration remains waiting until BO allocates the permanent number plate
--     via record_rto_registration.

alter table file_mov.bo_preparations
  drop constraint if exists bo_preparations_rc_status_check;

alter table file_mov.bo_preparations
  add constraint bo_preparations_rc_status_check
  check(rc_status in ('pending', 'generated', 'dispatched', 'received', 'temporary_completed'));

alter table file_mov.bo_preparations
  add column if not exists reg_completed_at timestamptz,
  add column if not exists reg_completed_by uuid references file_mov.staff(id),
  add column if not exists reg_completion_mode text check(reg_completion_mode is null or reg_completion_mode in ('temporary', 'permanent'));

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.record_road_tax_payment(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_receipt_no text,
  p_amount numeric,
  p_payment_mode text,
  p_paid_date date,
  p_document_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  v_branch uuid;
  v_is_temp boolean := false;
  v_now timestamptz := now();
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode = '22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  if exists (select 1 from file_mov_private.command_results where actor_id = auth.uid() and operation_id = p_operation) then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
    select result into b.id from file_mov_private.command_results where actor_id = auth.uid() and operation_id = p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id = p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode = '42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid() and m.branch_id = v_branch and m.active and s.active
      and m.role in ('Accounts', 'Admin') for share of m, s;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;

  select * into prep from file_mov.bo_preparations where booking_id = b.id for update;
  if not found or prep.accounts_dispatched_at is null then
    raise exception 'accounts_not_dispatched' using errcode = '42501';
  end if;
  if prep.accounts_returned_at is not null and prep.road_tax_dispatched_at is null then
    raise exception 'bo_vahan_verification_required' using errcode = '22023';
  end if;

  if p_receipt_no is null or length(btrim(p_receipt_no)) = 0 or length(btrim(p_receipt_no)) > 64 then
    raise exception 'missing_receipt_no' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_tax_amount' using errcode = '22023';
  end if;
  if p_paid_date is null then
    raise exception 'missing_paid_date' using errcode = '22023';
  end if;
  if p_payment_mode is null or p_payment_mode not in ('e_treasury_netbanking', 'vahan_challan', 'upi', 'rtgs_neft', 'challan_cash', 'dd') then
    raise exception 'invalid_payment_mode' using errcode = '22023';
  end if;

  if p_document_id is not null then
    perform 1 from file_mov.booking_documents
      where id = p_document_id and booking_id = b.id and kind = 'road_tax_receipt' and status in ('ready', 'finalized');
    if not found then raise exception 'invalid_tax_document' using errcode = '22023'; end if;
  end if;

  insert into file_mov.accounts_records(
    booking_id, branch_id,
    road_tax_receipt_no, road_tax_amount, road_tax_payment_mode, road_tax_paid_date,
    road_tax_document_id, road_tax_recorded_by, road_tax_recorded_at, status, updated_at
  ) values (
    b.id, v_branch,
    btrim(p_receipt_no), p_amount, p_payment_mode, p_paid_date,
    p_document_id, auth.uid(), v_now, 'road_tax_paid', v_now
  )
  on conflict (booking_id) do update set
    road_tax_receipt_no = excluded.road_tax_receipt_no,
    road_tax_amount = excluded.road_tax_amount,
    road_tax_payment_mode = excluded.road_tax_payment_mode,
    road_tax_paid_date = excluded.road_tax_paid_date,
    road_tax_document_id = coalesce(excluded.road_tax_document_id, accounts_records.road_tax_document_id),
    road_tax_recorded_by = auth.uid(),
    road_tax_recorded_at = v_now,
    status = case when accounts_records.status = 'pending' then 'road_tax_paid' else accounts_records.status end,
    updated_at = v_now;

  v_is_temp := coalesce(b.data->>'registration_type', '') = 'temporary';
  if v_is_temp then
    update file_mov.bo_preparations set
      rto_registration_date = coalesce(rto_registration_date, p_paid_date),
      rc_status = case when rc_status = 'pending' then 'temporary_completed' else rc_status end,
      rto_completed_at = coalesce(rto_completed_at, v_now),
      rto_completed_by = coalesce(rto_completed_by, auth.uid()),
      reg_completed_at = coalesce(reg_completed_at, v_now),
      reg_completed_by = coalesce(reg_completed_by, auth.uid()),
      reg_completion_mode = 'temporary',
      updated_at = v_now
    where booking_id = b.id;
  end if;

  update file_mov.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.road_tax_recorded', b.id, b.revision,
    'Kerala road tax payment challan ' || btrim(p_receipt_no) || ' recorded for Rs. ' || p_amount::text);

  if v_is_temp then
    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'rto.temporary_registration_completed', b.id, b.revision,
      'Temporary registration completed on Road Tax ref ' || btrim(p_receipt_no));
  end if;

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd', 'record_road_tax_payment', 'booking', b.id, 'receipt', btrim(p_receipt_no)), b.id);

  return b.id;
end $$;

create or replace function file_mov.record_rto_registration(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_registration_no text,
  p_registration_date date,
  p_location text,
  p_hsrp_status text default 'fitted',
  p_rc_status text default 'generated'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
  v_now timestamptz := now();
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode = '22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  if exists (select 1 from file_mov_private.command_results where actor_id = auth.uid() and operation_id = p_operation) then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
    select result into b.id from file_mov_private.command_results where actor_id = auth.uid() and operation_id = p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id = p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode = '42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid() and m.branch_id = v_branch and m.active and s.active
      and m.role in ('BO', 'Admin') for share of m, s;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  if not exists (select 1 from file_mov.accounts_records ar where ar.booking_id = b.id and ar.road_tax_receipt_no is not null) then
    raise exception 'road_tax_required_for_rto' using errcode = '22023';
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;

  if p_registration_no is null or length(btrim(p_registration_no)) = 0 then
    raise exception 'missing_registration_no' using errcode = '22023';
  end if;

  update file_mov.bo_preparations set
    rto_registration_no = upper(btrim(p_registration_no)),
    rto_registration_date = coalesce(p_registration_date, current_date),
    rto_location = btrim(p_location),
    hsrp_status = coalesce(p_hsrp_status, 'fitted'),
    rc_status = coalesce(p_rc_status, 'generated'),
    rto_completed_at = v_now,
    rto_completed_by = auth.uid(),
    reg_completed_at = v_now,
    reg_completed_by = auth.uid(),
    reg_completion_mode = 'permanent',
    updated_at = v_now
  where booking_id = b.id;

  update file_mov.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'rto.registration_recorded', b.id, b.revision,
    'Official RTO registration number recorded: ' || upper(btrim(p_registration_no)) || ' (HSRP: ' || coalesce(p_hsrp_status, 'fitted') || ')');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd', 'record_rto_registration', 'booking', b.id, 'reg', upper(btrim(p_registration_no))), b.id);

  return b.id;
end $$;

alter function file_mov.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) owner to filesdigi_commands;
revoke all on function file_mov.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) to authenticated;

alter function file_mov.record_rto_registration(uuid, uuid, integer, text, date, text, text, text) owner to filesdigi_commands;
revoke all on function file_mov.record_rto_registration(uuid, uuid, integer, text, date, text, text, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_rto_registration(uuid, uuid, integer, text, date, text, text, text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261228000900_accounts_return_mandatory_fields.sql =====
-- Migration: 20261228000900_accounts_return_mandatory_fields.sql
-- Enforces all 6 mandatory Accounts Tally & FASTag prerequisites before returning to BO:
--   Tally flow:  Tally Number (tally_voucher_no), Tally Invoice (invoice_number), Tally Form (invoice_document_id)
--   FASTag flow: FASTag Company (fastag_bank), FASTag No. (fastag_tag_id), FASTag Receipt (fastag_document_id)
-- Also allows record_vehicle_invoice to accept null ex_showroom/total_amount when prices were not populated yet,
-- while still rejecting non-positive values when supplied.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

drop function if exists file_mov.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text);

create or replace function file_mov.record_vehicle_invoice(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_invoice_number text,
  p_invoice_date date default current_date,
  p_ex_showroom numeric default null,
  p_total_amount numeric default null,
  p_tcs numeric default 0,
  p_document_id uuid default null,
  p_tally_voucher_no text default null,
  p_tally_entry_date date default null,
  p_tally_narration text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
  v_voucher text := nullif(btrim(coalesce(p_tally_voucher_no, '')), '');
  v_narration text := nullif(btrim(coalesce(p_tally_narration, '')), '');
  v_inv_date date := coalesce(p_invoice_date, current_date);
  v_entry_date date := coalesce(p_tally_entry_date, v_inv_date);
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
    raise exception 'accounts_not_dispatched' using errcode='42501';
  end if;

  -- Rule D-16 invariant check: Motor insurance must precede vehicle commercial invoicing
  if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued')
     and not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_completed_at is not null) then
    raise exception 'Rule D-16 violation: Motor insurance policy must be issued before generating commercial vehicle tax invoice' using errcode='22023';
  end if;

  if p_invoice_number is null or length(btrim(p_invoice_number)) = 0 or length(btrim(p_invoice_number)) > 64 then
    raise exception 'missing_invoice_number' using errcode='22023';
  end if;
  if p_ex_showroom is not null and p_ex_showroom <= 0 then
    raise exception 'invalid_ex_showroom_amount' using errcode='22023';
  end if;
  if p_total_amount is not null and p_total_amount <= 0 then
    raise exception 'invalid_total_invoice_amount' using errcode='22023';
  end if;
  if v_voucher is not null and length(v_voucher) > 64 then
    raise exception 'invalid_tally_voucher_no' using errcode='22023';
  end if;
  if v_narration is not null and length(v_narration) > 500 then
    raise exception 'invalid_tally_narration' using errcode='22023';
  end if;

  if p_document_id is not null then
    perform 1 from file_mov.booking_documents
      where id=p_document_id and booking_id=b.id and kind='vehicle_invoice' and status in ('ready', 'finalized');
    if not found then raise exception 'invalid_invoice_document' using errcode='22023'; end if;
  end if;

  insert into file_mov.accounts_records(
    booking_id, branch_id,
    invoice_number, invoice_date, ex_showroom_amount, tcs_amount, total_invoice_amount,
    tally_voucher_no, tally_entry_date, tally_narration,
    invoice_document_id, invoiced_by, invoiced_at, status, updated_at
  ) values (
    b.id, v_branch,
    btrim(p_invoice_number), v_inv_date, p_ex_showroom, coalesce(p_tcs, 0), p_total_amount,
    v_voucher, case when v_voucher is not null then v_entry_date else p_tally_entry_date end, v_narration,
    p_document_id, auth.uid(), now(), 'invoiced', now()
  )
  on conflict (booking_id) do update set
    invoice_number=excluded.invoice_number,
    invoice_date=excluded.invoice_date,
    ex_showroom_amount=coalesce(excluded.ex_showroom_amount, accounts_records.ex_showroom_amount),
    tcs_amount=coalesce(excluded.tcs_amount, accounts_records.tcs_amount),
    total_invoice_amount=coalesce(excluded.total_invoice_amount, accounts_records.total_invoice_amount),
    tally_voucher_no=coalesce(excluded.tally_voucher_no, accounts_records.tally_voucher_no),
    tally_entry_date=coalesce(excluded.tally_entry_date, accounts_records.tally_entry_date),
    tally_narration=coalesce(excluded.tally_narration, accounts_records.tally_narration),
    invoice_document_id=coalesce(excluded.invoice_document_id, accounts_records.invoice_document_id),
    invoiced_by=auth.uid(),
    invoiced_at=now(),
    status=case when accounts_records.status='pending' then 'invoiced' else accounts_records.status end,
    updated_at=now();

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.invoice_recorded', b.id, b.revision,
    'Tally & Tax Invoice ' || btrim(p_invoice_number)
    || coalesce(' (Tally #' || v_voucher || ')', '')
    || coalesce(' recorded for Rs. ' || p_total_amount::text, ' recorded'));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_vehicle_invoice','booking',b.id,'invoice',btrim(p_invoice_number),'voucher',coalesce(v_voucher,'')), b.id);

  return b.id;
end $$;

create or replace function file_mov.return_accounts_tally_fastag_to_bo(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  v_rec file_mov.accounts_records;
  actor_name text;
  v_now timestamptz := now();
  v_req jsonb;
  v_saved file_mov_private.command_results;
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'return_accounts_tally_fastag_to_bo',
    'booking', p_booking,
    'revision', p_revision
  );
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;
  if not found or prep.accounts_dispatched_at is null then
    raise exception 'accounts_not_dispatched' using errcode='42501';
  end if;

  select * into v_rec from file_mov.accounts_records where booking_id=b.id;
  if not found or nullif(btrim(coalesce(v_rec.tally_voucher_no, '')), '') is null then
    raise exception 'tally_number_missing' using errcode='22023';
  end if;
  if nullif(btrim(coalesce(v_rec.invoice_number, '')), '') is null then
    raise exception 'tally_invoice_missing' using errcode='22023';
  end if;
  if v_rec.invoice_document_id is null then
    raise exception 'tally_document_missing' using errcode='22023';
  end if;
  if nullif(btrim(coalesce(v_rec.fastag_bank, '')), '') is null then
    raise exception 'fastag_company_missing' using errcode='22023';
  end if;
  if nullif(btrim(coalesce(v_rec.fastag_tag_id, '')), '') is null then
    raise exception 'fastag_missing' using errcode='22023';
  end if;
  if v_rec.fastag_document_id is null then
    raise exception 'fastag_document_missing' using errcode='22023';
  end if;

  update file_mov.bo_preparations set
    accounts_returned_at = coalesce(accounts_returned_at, v_now),
    accounts_returned_by = coalesce(accounts_returned_by, auth.uid()),
    updated_at = v_now
  where booking_id = b.id;

  update file_mov.bookings set
    state = case when state = 'allocated' then 'bo_review' else state end,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id
  returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'accounts.returned_to_bo',
    b.id,
    b.revision,
    'Accounts returned Tally (' || btrim(v_rec.tally_voucher_no) || ' · Inv ' || btrim(v_rec.invoice_number) || ') and FASTag (' || btrim(v_rec.fastag_bank) || ' · ' || btrim(v_rec.fastag_tag_id) || ') to Back Office'
  );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_req, b.id);

  return b.id;
end $$;

alter function file_mov.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text) owner to filesdigi_commands;
revoke all on function file_mov.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text) to authenticated;

alter function file_mov.return_accounts_tally_fastag_to_bo(uuid, uuid, integer) owner to filesdigi_commands;
revoke all on function file_mov.return_accounts_tally_fastag_to_bo(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function file_mov.return_accounts_tally_fastag_to_bo(uuid, uuid, integer) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261228001000_so_whatsapp_doubletick_notifications.sql =====
-- Migration: 20261228001000_so_whatsapp_doubletick_notifications.sql
-- Adds staff.whatsapp_number and idempotent DoubleTick WhatsApp notification tracking
-- exclusively for the booking's assigned Sales Officer (bookings.so_id).

alter table file_mov.staff
  add column if not exists whatsapp_number text
  check(whatsapp_number is null or whatsapp_number ~ '^\+[1-9][0-9]{7,14}$');

create table if not exists file_mov.so_whatsapp_notifications (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references file_mov.bookings(id) on delete cascade,
  branch_id uuid not null references file_mov.branches(id) on delete cascade,
  so_id uuid not null references file_mov.staff(id),
  so_name text not null,
  recipient_phone text,
  stage text not null check(stage in (
    'insurance_done',
    'road_tax_paid',
    'temp_reg_completed',
    'perm_waiting_plate',
    'perm_reg_completed'
  )),
  template_name text not null,
  placeholders jsonb not null default '[]'::jsonb,
  message_preview text not null,
  status text not null default 'pending' check(status in (
    'pending',
    'sent',
    'simulated',
    'failed',
    'skipped_no_phone'
  )),
  provider text not null default 'doubletick',
  provider_message_id text,
  error_message text,
  sent_at timestamptz,
  created_by uuid references file_mov.staff(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(booking_id, stage)
);

create index if not exists so_whatsapp_notifications_booking_idx
  on file_mov.so_whatsapp_notifications(booking_id, created_at desc);

alter table file_mov.so_whatsapp_notifications enable row level security;

drop policy if exists so_whatsapp_read on file_mov.so_whatsapp_notifications;
create policy so_whatsapp_read on file_mov.so_whatsapp_notifications
  for select to authenticated
  using (file_mov_private.can_read_booking_id(booking_id));

revoke all on file_mov.so_whatsapp_notifications from anon, authenticated, service_role;
grant select on file_mov.so_whatsapp_notifications to authenticated;

grant create on schema file_mov, file_mov_private to filesdigi_commands;
alter table file_mov.so_whatsapp_notifications owner to filesdigi_commands;

create or replace function file_mov.update_staff_whatsapp(
  p_operation uuid,
  p_staff_id uuid,
  p_whatsapp_number text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_raw text := regexp_replace(btrim(coalesce(p_whatsapp_number, '')), '[^0-9+]', '', 'g');
  v_normalized text;
  v_branch uuid;
  v_input jsonb;
  v_saved file_mov_private.command_results;
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_operation is null or p_staff_id is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if v_raw = '' then
    v_normalized := null;
  else
    if left(v_raw, 1) = '+' then
      v_normalized := v_raw;
    elsif length(v_raw) = 10 and v_raw ~ '^[0-9]{10}$' then
      v_normalized := '+91' || v_raw;
    elsif length(v_raw) = 12 and left(v_raw, 2) = '91' and v_raw ~ '^[0-9]{12}$' then
      v_normalized := '+' || v_raw;
    elsif length(v_raw) between 8 and 15 and v_raw ~ '^[1-9][0-9]{7,14}$' then
      v_normalized := '+' || v_raw;
    else
      raise exception 'invalid_whatsapp_number' using errcode = '22023';
    end if;
    if v_normalized !~ '^\+[1-9][0-9]{7,14}$' then
      raise exception 'invalid_whatsapp_number' using errcode = '22023';
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_input := jsonb_build_object(
    'command', 'update_staff_whatsapp',
    'staff_id', p_staff_id,
    'whatsapp_number', coalesce(v_normalized, '')
  );
  select * into v_saved from file_mov_private.command_results where actor_id = auth.uid() and operation_id = p_operation;
  if found then
    if v_saved.input <> v_input then raise exception 'operation_reused' using errcode = '22023'; end if;
    return v_saved.result;
  end if;

  if p_staff_id <> auth.uid() and not exists (
    select 1 from file_mov.memberships m
    where m.staff_id = p_staff_id and file_mov_private.is_admin(m.branch_id)
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update file_mov.staff
  set whatsapp_number = v_normalized
  where id = p_staff_id;
  if not found then
    raise exception 'staff_not_found' using errcode = '22023';
  end if;

  select m.branch_id into v_branch
  from file_mov.memberships m
  where m.staff_id = p_staff_id
  order by m.active desc
  limit 1;

  if v_branch is not null then
    insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(
      v_branch,
      auth.uid(),
      'staff.whatsapp_updated',
      p_staff_id,
      case when v_normalized is null then 'Staff WhatsApp number cleared' else 'Staff WhatsApp number updated' end
    );
  end if;

  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_input, p_staff_id);
  return p_staff_id;
end $$;

create or replace function file_mov.prepare_so_whatsapp_notification(
  p_booking uuid,
  p_stage text,
  p_template_name text,
  p_placeholders jsonb,
  p_message_preview text,
  p_allow_retry boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  v_so_phone text;
  v_existing file_mov.so_whatsapp_notifications;
  v_notif_id uuid;
  v_now timestamptz := now();
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_booking is null or p_stage is null or p_template_name is null or p_message_preview is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_stage not in ('insurance_done', 'road_tax_paid', 'temp_reg_completed', 'perm_waiting_plate', 'perm_reg_completed') then
    raise exception 'invalid_notification_stage' using errcode = '22023';
  end if;

  select * into b from file_mov.bookings where id = p_booking;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
  where m.staff_id = auth.uid()
    and m.branch_id = b.branch_id
    and m.active
    and s.active
    and (
      m.role in ('Insurance', 'Accounts', 'BO', 'SM', 'TL', 'Admin')
      or (m.role = 'SO' and b.so_id = auth.uid())
    )
  for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wa:' || b.id::text || ':' || p_stage, 0));

  -- Strictly resolve recipient ONLY from the assigned Sales Officer (bookings.so_id)
  select whatsapp_number into v_so_phone from file_mov.staff where id = b.so_id;

  select * into v_existing
  from file_mov.so_whatsapp_notifications
  where booking_id = b.id and stage = p_stage
  for update;

  if found then
    if v_existing.status in ('sent', 'simulated') then
      return jsonb_build_object(
        'notification_id', v_existing.id,
        'should_send', false,
        'status', v_existing.status,
        'recipient_phone', v_existing.recipient_phone,
        'so_id', v_existing.so_id,
        'so_name', v_existing.so_name
      );
    end if;

    if not p_allow_retry then
      return jsonb_build_object(
        'notification_id', v_existing.id,
        'should_send', false,
        'status', v_existing.status,
        'recipient_phone', v_existing.recipient_phone,
        'so_id', v_existing.so_id,
        'so_name', v_existing.so_name
      );
    end if;

    update file_mov.so_whatsapp_notifications set
      recipient_phone = v_so_phone,
      template_name = left(btrim(p_template_name), 120),
      placeholders = coalesce(p_placeholders, '[]'::jsonb),
      message_preview = left(btrim(p_message_preview), 1000),
      status = 'pending',
      error_message = null,
      updated_at = v_now
    where id = v_existing.id
    returning id into v_notif_id;

    return jsonb_build_object(
      'notification_id', v_notif_id,
      'should_send', true,
      'status', 'pending',
      'recipient_phone', v_so_phone,
      'so_id', b.so_id,
      'so_name', b.so_name
    );
  end if;

  insert into file_mov.so_whatsapp_notifications(
    booking_id, branch_id, so_id, so_name, recipient_phone,
    stage, template_name, placeholders, message_preview,
    status, provider, created_by, created_at, updated_at
  ) values (
    b.id, b.branch_id, b.so_id, b.so_name, v_so_phone,
    p_stage, left(btrim(p_template_name), 120), coalesce(p_placeholders, '[]'::jsonb), left(btrim(p_message_preview), 1000),
    'pending', 'doubletick', auth.uid(), v_now, v_now
  )
  returning id into v_notif_id;

  return jsonb_build_object(
    'notification_id', v_notif_id,
    'should_send', true,
    'status', 'pending',
    'recipient_phone', v_so_phone,
    'so_id', b.so_id,
    'so_name', b.so_name
  );
end $$;

create or replace function file_mov.record_so_whatsapp_result(
  p_notification_id uuid,
  p_status text,
  p_provider_message_id text default null,
  p_error_message text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  n file_mov.so_whatsapp_notifications;
  v_now timestamptz := now();
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_notification_id is null or p_status not in ('sent', 'simulated', 'failed', 'skipped_no_phone') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  select * into n from file_mov.so_whatsapp_notifications where id = p_notification_id for update;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
  where m.staff_id = auth.uid()
    and m.branch_id = n.branch_id
    and m.active
    and s.active
    and (
      m.role in ('Insurance', 'Accounts', 'BO', 'SM', 'TL', 'Admin')
      or (m.role = 'SO' and n.so_id = auth.uid())
    )
  for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update file_mov.so_whatsapp_notifications set
    status = p_status,
    provider_message_id = nullif(btrim(coalesce(p_provider_message_id, '')), ''),
    error_message = nullif(left(btrim(coalesce(p_error_message, '')), 500), ''),
    sent_at = case when p_status in ('sent', 'simulated') then coalesce(sent_at, v_now) else sent_at end,
    updated_at = v_now
  where id = n.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
  values(
    n.branch_id,
    auth.uid(),
    'whatsapp.so_' || p_status,
    n.booking_id,
    'DoubleTick WhatsApp to assigned SO (' || n.so_name || ') [' || n.stage || ']: ' || p_status
  );

  return n.id;
end $$;

alter function file_mov.update_staff_whatsapp(uuid, uuid, text) owner to filesdigi_commands;
revoke all on function file_mov.update_staff_whatsapp(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.update_staff_whatsapp(uuid, uuid, text) to authenticated;

alter function file_mov.prepare_so_whatsapp_notification(uuid, text, text, jsonb, text, boolean) owner to filesdigi_commands;
revoke all on function file_mov.prepare_so_whatsapp_notification(uuid, text, text, jsonb, text, boolean) from public, anon, authenticated, service_role;
grant execute on function file_mov.prepare_so_whatsapp_notification(uuid, text, text, jsonb, text, boolean) to authenticated;

alter function file_mov.record_so_whatsapp_result(uuid, text, text, text) owner to filesdigi_commands;
revoke all on function file_mov.record_so_whatsapp_result(uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_so_whatsapp_result(uuid, text, text, text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


notify pgrst, 'reload schema';
