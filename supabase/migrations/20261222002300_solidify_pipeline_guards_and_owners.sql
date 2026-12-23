-- Migration: 20261222002300_solidify_pipeline_guards_and_owners.sql
-- Hardens end-to-end pipeline consistency, active-staff checks, revision audit trail,
-- allocate_vehicle_sm compatibility when registration already moved booking to bo_review,
-- insurance margin commission reset to 0 when revised down, and uniform filesdigi_commands ownership.

grant create on schema public, private to filesdigi_commands;

-- 1. Harden send_booking_to_cashier with private.is_active()
create or replace function public.send_booking_to_cashier(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  req jsonb;
  saved private.command_results;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command', 'send_to_cashier', 'booking', p_booking, 'revision', p_revision);

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  b := private.lock_owned_draft(p_booking);
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if exists(
    select 1
    from unnest(array['booking_number','booking_date','customer_name','communication_address','contact_person','pin','model','suffix_1','colour_1']) k
    where nullif(btrim(b.data->>k),'') is null
  ) then
    raise exception 'booking_details_required' using errcode='22023';
  end if;

  update public.bookings set
    state = 'cashier_review',
    revision = revision + 1,
    cashier_sent_at = now(),
    cashier_return_reason = null,
    updated_at = now()
  where id = b.id
  returning * into b;

  select display_name into actor_name from public.staff where id = auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision)
    values(b.branch_id, auth.uid(), 'booking.sent_to_cashier', b.id, b.revision);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 2. Harden return_booking_cashier with private.is_active()
create or replace function public.return_booking_cashier(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  req jsonb;
  saved private.command_results;
  v_reason text;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) > 500 then raise exception 'reason_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command', 'return_booking_cashier', 'booking', p_booking, 'revision', p_revision, 'reason', v_reason);

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking and deleted_at is null for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'cashier_review' then raise exception 'invalid_state' using errcode='22023'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update public.bookings set
    state = 'draft',
    revision = revision + 1,
    cashier_returned_at = now(),
    cashier_return_reason = v_reason,
    updated_at = now()
  where id = b.id
  returning * into b;

  select display_name into actor_name from public.staff where id = auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'cashier.returned_for_correction', b.id, b.revision, v_reason);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 3. Harden verify_booking_payment with private.is_active() & archived booking block
create or replace function public.verify_booking_payment(
  p_operation uuid,
  p_payment_id uuid,
  p_receipt_no text,
  p_proof_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  pay public.booking_payments;
  b public.bookings;
  req jsonb;
  saved private.command_results;
  v_receipt text;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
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

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into pay from public.booking_payments where id=p_payment_id for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=pay.booking_id for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=pay.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if pay.status = 'verified' then return pay.id; end if;

  if p_proof_document is null then
    raise exception 'proof_document_required' using errcode='22023';
  end if;

  if not exists (
    select 1 from public.booking_documents d
    where d.id = p_proof_document
      and d.booking_id = pay.booking_id
      and d.status = 'ready'
      and d.kind = 'cashier_receipt'
  ) then
    raise exception 'invalid_proof_document' using errcode='22023';
  end if;

  update public.booking_payments set
    status = 'verified',
    receipt_no = v_receipt,
    receipt_document_id = p_proof_document,
    verified_by = auth.uid(),
    verified_at = now(),
    updated_at = now()
  where id = pay.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
    values(pay.branch_id, auth.uid(), 'cashier.payment_verified', pay.id, v_receipt);

  if b.state = 'cashier_review' then
    update public.bookings set
      state = 'draft',
      revision = revision + 1,
      cashier_returned_at = now(),
      cashier_return_reason = null,
      updated_at = now()
    where id = b.id
    returning * into b;

    select display_name into actor_name from public.staff where id = auth.uid();
    insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
      values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

    insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'cashier.returned_to_so', b.id, b.revision, v_receipt);
  elsif b.state = 'draft' then
    update public.bookings set
      cashier_returned_at = coalesce(cashier_returned_at, now()),
      cashier_return_reason = null,
      updated_at = now()
    where id = b.id;
  end if;

  insert into private.command_results values(auth.uid(), p_operation, req, pay.id);
  return pay.id;
end $$;

-- 4. Harden allocate_vehicle_sm so SM fallback also works cleanly if booking already reached bo_review
create or replace function public.allocate_vehicle_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_allocation_ref text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  handoff public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  alloc text;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  alloc := nullif(btrim(p_allocation_ref),'');
  if alloc is null or length(alloc) > 100 then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','allocate_vehicle_sm','booking',p_booking,'revision',p_revision,'allocation',alloc);

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('SM','Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state not in ('sm_review', 'bo_review') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;
  if handoff.discount_verified_at is null then raise exception 'discount_verification_required' using errcode='22023'; end if;

  select display_name into actor_name from public.staff where id=auth.uid();
  v_next_state := case when b.state = 'bo_review' then 'bo_review' else 'allocated' end;

  update public.bookings set
    state=v_next_state,
    revision=revision+1,
    updated_at=now()
  where id=b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update public.sales_submissions set
    allocation_ref = alloc,
    stock_block_source = coalesce(stock_block_source, 'manual_fallback'),
    allocated_at = coalesce(allocated_at, now()),
    allocated_by = coalesce(allocated_by, auth.uid()),
    allocator_name = coalesce(allocator_name, actor_name)
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.vehicle_allocated', b.id, b.revision, alloc);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 5. Harden handover_to_bo_sm with private.is_active() & deleted_at guard
create or replace function public.handover_to_bo_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  handoff public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','handover_to_bo_sm','booking',p_booking,'revision',p_revision);

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('SM','Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state not in ('allocated', 'sm_review') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;
  if handoff.discount_verified_at is null then raise exception 'discount_verification_required' using errcode='22023'; end if;
  if handoff.allocation_ref is null then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  perform 1 from public.booking_payments
    where booking_id = b.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_no is not null
      and receipt_document_id is not null;
  if not found then
    raise exception 'balance_payment_required' using errcode='22023';
  end if;

  update public.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update public.sales_submissions set
    sm_approved_by=coalesce(sm_approved_by, auth.uid()),
    sm_approved_at=coalesce(sm_approved_at, now()),
    sm_approver_name=coalesce(sm_approver_name, actor_name)
  where booking_id=b.id;

  insert into public.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
    on conflict(booking_id) do nothing;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.approved_by_sm', b.id, b.revision, handoff.allocation_ref);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 6. Harden dispatch_bo_department with private.is_active() & deleted_at guard
create or replace function public.dispatch_bo_department(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_target_dept text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_dept text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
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

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  insert into public.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from public.bo_preparations where booking_id=b.id for update;

  if v_dept = 'pdi' then
    if prep.pdi_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    update public.bo_preparations set pdi_dispatched_at=now(), pdi_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'insurance' then
    if prep.insurance_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null and prep.pdi_status is distinct from 'passed' then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    update public.bo_preparations set insurance_dispatched_at=now(), insurance_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accounts' then
    if prep.accounts_dispatched_at is not null then return b.id; end if;
    if prep.insurance_dispatched_at is null then
      raise exception 'insurance_dispatch_required_before_accounts' using errcode='22023';
    end if;
    if prep.insurance_completed_at is null then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
    end if;
    update public.bo_preparations set accounts_dispatched_at=now(), accounts_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accessories' then
    if prep.accessories_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null and prep.pdi_status is distinct from 'passed' then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    update public.bo_preparations set accessories_dispatched_at=now(), accessories_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;
  end if;

  update public.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.dispatched_' || v_dept, b.id, b.revision, v_dept);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 7. Harden record_insurance_policy & record_external_insurance with is_active, deleted_at, booking_versions, and clean margin sync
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
  if auth.uid() is null or p_operation is null or not private.is_active() then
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

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Insurance', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from public.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if p_document_id is not null then
    perform 1 from public.booking_documents d
      where d.id=p_document_id and d.booking_id=b.id and d.kind='insurance_policy' and d.status in ('ready','finalized');
    if not found then raise exception 'invalid_policy_document' using errcode='22023'; end if;
  end if;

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

  if v_margin > 0 or coalesce(existing_policy.margin_amount, 0) > 0 then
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

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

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
  if auth.uid() is null or p_operation is null or not private.is_active() then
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
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Insurance', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from public.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if p_document_id is not null then
    perform 1 from public.booking_documents d
      where d.id=p_document_id and d.booking_id=b.id and d.kind='insurance_policy' and d.status in ('ready','finalized');
    if not found then raise exception 'invalid_policy_document' using errcode='22023'; end if;
  end if;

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

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'insurance.external_recorded', b.id, b.revision, v_reason);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 8. Transfer ownership of remaining security definer command RPCs to filesdigi_commands
alter function public.acknowledge_fastag_handover(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function public.complete_accounts_clearance(uuid, uuid, integer) owner to filesdigi_commands;
alter function public.forward_accessories_to_accounts(uuid, uuid, integer) owner to filesdigi_commands;
alter function public.issue_gate_pass(uuid, uuid, integer, text, text, integer, uuid) owner to filesdigi_commands;
alter function public.record_accessories_bill(uuid, uuid, integer, text, date, numeric, numeric, numeric, numeric, uuid) owner to filesdigi_commands;
alter function public.record_accessories_work(uuid, uuid, integer, jsonb, text) owner to filesdigi_commands;
alter function public.record_fastag_issuance(uuid, uuid, integer, text, text, numeric, numeric) owner to filesdigi_commands;
alter function public.record_final_archive(uuid, uuid, integer, text, jsonb) owner to filesdigi_commands;
alter function public.record_financial_closure(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function public.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) owner to filesdigi_commands;
alter function public.record_rto_registration(uuid, uuid, integer, text, date, text, text, text) owner to filesdigi_commands;
alter function public.record_vehicle_delivery(uuid, uuid, integer, text, text, boolean, text, uuid) owner to filesdigi_commands;
alter function public.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid) owner to filesdigi_commands;
alter function public.return_file_to_accounts(uuid, uuid, integer) owner to filesdigi_commands;
alter function public.save_finance_deal_type(uuid, uuid, text, text, text, numeric, text) owner to filesdigi_commands;
alter function public.sign_accessories_margin(uuid, uuid, integer) owner to filesdigi_commands;
alter function public.soft_delete_booking(uuid, text) owner to filesdigi_commands;
alter function public.submit_accessories_to_bo(uuid, uuid, integer) owner to filesdigi_commands;

alter function public.send_booking_to_cashier(uuid, uuid, integer) owner to filesdigi_commands;
alter function public.return_booking_cashier(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function public.verify_booking_payment(uuid, uuid, text, uuid) owner to filesdigi_commands;
alter function public.allocate_vehicle_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function public.handover_to_bo_sm(uuid, uuid, integer) owner to filesdigi_commands;
alter function public.dispatch_bo_department(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function public.record_insurance_policy(
  uuid, uuid, integer, text, text, numeric, numeric, text, date, date,
  text, text, integer, text, jsonb, uuid, text, boolean,
  text, text, numeric, text
) owner to filesdigi_commands;
alter function public.record_external_insurance(uuid, uuid, integer, text, text, text, text, uuid, boolean) owner to filesdigi_commands;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
