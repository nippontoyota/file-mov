-- Migration: 20261222000200_so_cashier_so_tl_pipeline.sql
-- Adds explicit 'cashier_review' booking state so the pre-TL flow strictly follows:
--   SO (Order ID intake + fill missed fields -> Send to Cashier)
--   -> Cashier (Verify Advance Payment + Mandatory Official Receipt -> Send back to SO)
--   -> SO (Review Verified Receipt + KYC -> Confirm & Send to TL)

grant create on schema public, private to filesdigi_commands;

-- 1. Expand bookings.state check to include 'cashier_review' and add tracking columns
alter table public.bookings drop constraint if exists bookings_state_check;
alter table public.bookings add constraint bookings_state_check
  check(state in ('draft', 'cashier_review', 'tl_review', 'sm_review', 'allocated', 'bo_review', 'archived'));

alter table public.bookings
  add column if not exists cashier_sent_at timestamptz,
  add column if not exists cashier_returned_at timestamptz,
  add column if not exists cashier_return_reason text;

-- 2. Least-privilege RLS: keep BO/Admin/downstream desks excluded while in 'cashier_review'
create or replace function private.can_read_booking_id(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.bookings b
    where b.id = p_booking and (
      private.can_read_booking(b.branch_id, b.team_id, b.so_id)
      or exists(
        select 1 from public.memberships m
        where m.staff_id = auth.uid()
          and m.active
          and m.branch_id = b.branch_id
          and m.role in ('Cashier', 'Finance')
      )
      or (
        b.state not in ('draft', 'cashier_review', 'tl_review', 'sm_review') and exists(
          select 1 from public.memberships m
          where m.staff_id = auth.uid()
            and m.active
            and m.branch_id = b.branch_id
            and (
              m.role in ('Admin', 'BO', 'Finance')
              or (
                m.role = 'Insurance'
                and exists(select 1 from public.bo_preparations p where p.booking_id = b.id and p.insurance_dispatched_at is not null)
              )
              or (
                m.role in ('Accounts', 'Cashier')
                and exists(select 1 from public.bo_preparations p where p.booking_id = b.id and p.accounts_dispatched_at is not null)
              )
              or (
                m.role = 'Accessories'
                and exists(select 1 from public.bo_preparations p where p.booking_id = b.id and p.accessories_dispatched_at is not null)
              )
              or (
                m.role = 'Security'
                and (
                  exists(select 1 from public.delivery_records d where d.booking_id = b.id and d.financial_closure_at is not null)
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
create or replace function public.record_booking_payment(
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
  b public.bookings;
  req jsonb;
  saved private.command_results;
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

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found or b.deleted_at is not null or b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
      (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id and (
        (v_type = 'booking_advance' and b.state = 'draft') or
        (v_type = 'balance_payment' and b.state in ('allocated', 'sm_review'))
      ))
      or m.role='Cashier'
    ) for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_proof_document is not null then
    perform 1 from public.booking_documents
      where id=p_proof_document and booking_id=b.id and status='ready' and kind='payment_receipt';
    if not found then raise exception 'invalid_proof_document' using errcode='22023'; end if;
  end if;

  insert into public.booking_payments(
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

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
    values(b.branch_id, auth.uid(), 'cashier.payment_recorded', v_id, v_method || ':' || p_amount::text);

  insert into private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

-- 4. SO sends completed draft booking to Cashier for Advance Verification & Official Receipt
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
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;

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

-- 5. Cashier returns a booking back to SO for correction (without verifying payment)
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
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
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

-- 6. Update verify_booking_payment: verifies payment + mandatory receipt scan and returns 'cashier_review' bookings back to SO ('draft')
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

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into pay from public.booking_payments where id=p_payment_id for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=pay.booking_id for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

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

-- 7. Update issue_cashier_receipt: verifies + returns 'cashier_review' bookings back to SO ('draft')
create or replace function public.issue_cashier_receipt(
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
  b public.bookings;
  req jsonb;
  saved private.command_results;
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

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if not exists (
    select 1 from public.booking_documents d
    where d.id = p_receipt_document
      and d.booking_id = b.id
      and d.status = 'ready'
      and d.kind = 'cashier_receipt'
  ) then
    raise exception 'invalid_proof_document' using errcode='22023';
  end if;

  insert into public.booking_payments(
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

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
    values(b.branch_id, auth.uid(), 'cashier.receipt_issued', v_id, v_receipt || ':' || p_amount::text);

  if b.state = 'cashier_review' and v_type = 'booking_advance' then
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
  elsif b.state = 'draft' and v_type = 'booking_advance' then
    update public.bookings set
      cashier_returned_at = coalesce(cashier_returned_at, now()),
      cashier_return_reason = null,
      updated_at = now()
    where id = b.id;
  end if;

  insert into private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

alter function private.can_read_booking_id(uuid) owner to filesdigi_commands;
alter function public.record_booking_payment(uuid, uuid, numeric, text, text, uuid, text) owner to filesdigi_commands;
alter function public.send_booking_to_cashier(uuid, uuid, integer) owner to filesdigi_commands;
alter function public.return_booking_cashier(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function public.verify_booking_payment(uuid, uuid, text, uuid) owner to filesdigi_commands;
alter function public.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid) owner to filesdigi_commands;

revoke all on function
  private.can_read_booking_id(uuid),
  public.send_booking_to_cashier(uuid, uuid, integer),
  public.return_booking_cashier(uuid, uuid, integer, text)
from public, anon, authenticated, service_role;

grant execute on function
  private.can_read_booking_id(uuid),
  public.send_booking_to_cashier(uuid, uuid, integer),
  public.return_booking_cashier(uuid, uuid, integer, text)
to authenticated;

revoke create on schema public, private from filesdigi_commands;
