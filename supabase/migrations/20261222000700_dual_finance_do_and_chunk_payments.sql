-- Migration: 20261222000700_dual_finance_do_and_chunk_payments.sql
-- 1. Mirror non-sensitive finance_type & outer_finance_bank onto sales_submissions (preserving Side 3 RLS)
-- 2. Enforce Bank DO -> Cashier Verification -> Official Receipt (no auto-verified bypass by Finance)
-- 3. Allow SO multi-chunk customer payments across sm_review / allocated / bo_review -> Cashier verified receipts

alter table public.sales_submissions
  add column if not exists finance_type text
    check (finance_type is null or finance_type in ('in_house', 'cash', 'outer')),
  add column if not exists outer_finance_bank text;

-- Backfill any existing finance classifications into sales_submissions safely
update public.sales_submissions s
set
  finance_type = f.finance_type,
  outer_finance_bank = f.outer_finance_bank
from public.finance_ledger_entries f
where f.booking_id = s.booking_id
  and f.finance_type is not null;

-- Update save_finance_deal_type to mirror non-P&L finance_type onto sales_submissions
create or replace function public.save_finance_deal_type(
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
  b public.bookings;
  v_existing public.finance_ledger_entries;
  v_saved private.command_results;
  v_req jsonb;
  v_type text;
  v_reason text;
  v_bank text;
  v_comments text;
  v_roi numeric(5,2);
  v_actor_name text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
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
  select * into v_saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'booking_not_found' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Finance', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into v_existing from public.finance_ledger_entries where booking_id=b.id for update;
  if found and v_existing.month_closed_ym is not null then
    if exists (
      select 1 from public.month_end_closings mc
      where mc.branch_id=b.branch_id and mc.period_ym=v_existing.month_closed_ym and mc.status='closed'
    ) then
      raise exception 'month_closed' using errcode='22023';
    end if;
  end if;

  select display_name into v_actor_name from public.staff where id=auth.uid() and active;

  insert into public.finance_ledger_entries (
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
  update public.sales_submissions set
    finance_type = v_type,
    outer_finance_bank = v_bank
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
  values (
    b.branch_id,
    auth.uid(),
    'finance.deal_type_saved',
    b.id,
    v_type || coalesce(' · ' || v_bank, '') || coalesce(' · ' || v_reason, '')
  );

  insert into private.command_results values(auth.uid(), p_operation, v_req, b.id);
  return b.id;
end $$;

-- Update payment_receipt lock & storage insert to permit SO chunks in draft / sm_review / allocated / bo_review
create or replace function private.lock_booking_for_document(p_booking uuid, p_kind text) returns public.bookings
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
begin
  if auth.uid() is null or not private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from public.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar', 'pan') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or m.role in ('TL','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'sm_review', 'allocated', 'bo_review'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'insurance_policy' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from public.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.booking_documents d
    join public.bookings b on b.id = d.booking_id
    join public.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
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
          select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

-- Expand SO multi-chunk customer payments across sm_review / allocated / bo_review + neft_rtgs method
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
        (v_type in ('balance_payment', 'margin_money') and b.state in ('sm_review', 'allocated', 'bo_review'))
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

-- Update Finance DO submission: MUST start in pending_verification and go through Cashier Official Receipt verification
create or replace function public.record_finance_disbursement_receipt(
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
  b public.bookings;
  v_saved private.command_results;
  v_req jsonb;
  v_method text;
  v_ref text;
  v_notes text;
  v_id uuid;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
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
  select * into v_saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'booking_not_found' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Finance', 'Admin') and m.active and s.active
    for share of m, s;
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

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
  values(b.branch_id, auth.uid(), 'finance.do_triggered_to_cashier', v_id, v_ref || ' · ' || p_amount::text);

  insert into private.command_results values(auth.uid(), p_operation, v_req, v_id);
  return v_id;
end $$;
