-- Mandatory Cashier Receipt Flow:
-- 1. Separate official Cashier Receipt document ('cashier_receipt' in booking_documents, linked via receipt_document_id)
--    from optional SO customer payment screenshot ('payment_receipt', linked via proof_document_id).
-- 2. Every payment verification (Card, UPI, Cheque, AND Cash) strictly requires non-blank Receipt No. + Cashier receipt document.
-- 3. Cashier can also directly issue & upload an official Receipt against any active branch Order ID (Advance or Balance).
-- 4. send_booking_to_tl requires a Cashier-verified booking_advance with receipt_document_id; handover_to_bo_sm requires verified balance receipt.

grant create on schema public, private to filesdigi_commands;

alter table public.booking_payments
  add column if not exists receipt_document_id uuid references public.booking_documents(id);

-- Backfill historical verified payments that already have a ready proof_document_id
update public.booking_payments
set receipt_document_id = proof_document_id
where status = 'verified'
  and receipt_document_id is null
  and proof_document_id is not null;

-- Add 'cashier_receipt' to allowed document kinds
alter table public.booking_documents
  drop constraint if exists booking_documents_kind_check;

alter table public.booking_documents
  add constraint booking_documents_kind_check check (
    kind = any (array[
      'aadhaar'::text, 'pan'::text, 'form20'::text, 'form21'::text, 'form22'::text, 'form34'::text,
      'disclaimer'::text, 'vahan_ack'::text, 'payment_receipt'::text, 'cashier_receipt'::text,
      'insurance_policy'::text, 'vehicle_invoice'::text, 'road_tax_receipt'::text,
      'fastag_document'::text, 'accessories_bill'::text, 'rto_rc_copy'::text,
      'gate_pass'::text, 'delivery_acknowledgment'::text
    ])
  );

create or replace function private.lock_booking_for_document(p_booking uuid, p_kind text) returns public.bookings
language plpgsql security definer set search_path='' as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if b.state = 'draft' then
      if not private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
      perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
        where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
      if not found then raise exception 'forbidden' using errcode='42501'; end if;
      select * into b from public.bookings where id=p_booking for update;
    elsif b.state = 'tl_review' then
      perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
        where m.staff_id=auth.uid() and m.branch_id=b.branch_id
          and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id)
          and m.active and s.active for share of m,s;
      if not found then raise exception 'forbidden' using errcode='42501'; end if;
      select * into b from public.bookings where id=p_booking for update;
    else
      raise exception 'forbidden' using errcode='42501';
    end if;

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
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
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
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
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

-- Mandatory Receipt Scan + Receipt No. from Cashier for ALL modes (including Cash), separate from SO's customer slip
create or replace function public.verify_booking_payment(
  p_operation uuid,
  p_payment_id uuid,
  p_receipt_no text,
  p_proof_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  pay public.booking_payments;
  req jsonb;
  saved private.command_results;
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

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into pay from public.booking_payments where id=p_payment_id for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=pay.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if pay.status = 'verified' then return pay.id; end if;

  -- Every mode (Card, UPI, Cheque, Cash) strictly requires a Cashier-uploaded official receipt document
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

  insert into private.command_results values(auth.uid(), p_operation, req, pay.id);
  return pay.id;
end $$;

-- Direct Cashier-initiated Official Receipt against an Order ID / Booking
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

  insert into private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

-- Enforce verified Advance Receipt (from Cashier) in send_booking_to_tl
create or replace function public.send_booking_to_tl(p_operation uuid,p_booking uuid,p_revision integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare b public.bookings; req jsonb; saved private.command_results; actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req:=jsonb_build_object('command','send_to_tl','booking',p_booking,'revision',p_revision);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input<>req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  b:=private.lock_owned_draft(p_booking);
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
      select 1 from public.booking_documents d
      where d.booking_id=b.id and d.kind=k and d.status='ready'
        and d.owner_snapshot=private.registration_subject(b.data)
        and d.version=(select max(x.version) from public.booking_documents x where x.booking_id=b.id and x.kind=k and x.status='ready')
    )
  ) then
    raise exception 'owner_documents_required' using errcode='22023';
  end if;

  if exists(select 1 from public.booking_payments where booking_id=b.id and status<>'verified') then
    raise exception 'pending_payment_verification' using errcode='22023';
  end if;

  if not exists(
    select 1 from public.booking_payments
    where booking_id=b.id
      and payment_type='booking_advance'
      and status='verified'
      and receipt_no is not null
      and receipt_document_id is not null
  ) then
    raise exception 'advance_receipt_required' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
  if not found then raise exception 'team_leader_required' using errcode='22023'; end if;

  update public.bookings set state='tl_review',revision=revision+1,updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version) values(b.id,b.revision,b.data,auth.uid(),actor_name,b.form_version);

  insert into public.sales_submissions(booking_id,file_revision,sent_by,sent_at)
  values(b.id,b.revision,auth.uid(),now())
  on conflict (booking_id) do update set
    file_revision = excluded.file_revision,
    sent_by = auth.uid(),
    sent_at = now();

  insert into public.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'booking.sent_to_tl',b.id,b.revision);
  insert into private.command_results values(auth.uid(),p_operation,req,b.id);
  return b.id;
end $$;

-- Enforce verified Balance Receipt (from Cashier) in handover_to_bo_sm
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
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','handover_to_bo_sm','booking',p_booking,'revision',p_revision);

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=p_booking for update;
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

alter function private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function private.document_object_insert(text) owner to filesdigi_commands;
alter function public.verify_booking_payment(uuid, uuid, text, uuid) owner to filesdigi_commands;
alter function public.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid) owner to filesdigi_commands;
alter function public.send_booking_to_tl(uuid, uuid, integer) owner to filesdigi_commands;
alter function public.handover_to_bo_sm(uuid, uuid, integer) owner to filesdigi_commands;

revoke all on function private.lock_booking_for_document(uuid, text), private.document_object_insert(text),
  public.verify_booking_payment(uuid, uuid, text, uuid),
  public.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid),
  public.send_booking_to_tl(uuid, uuid, integer),
  public.handover_to_bo_sm(uuid, uuid, integer)
  from public, anon, authenticated, service_role;

grant execute on function private.document_object_insert(text),
  public.verify_booking_payment(uuid, uuid, text, uuid),
  public.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid),
  public.send_booking_to_tl(uuid, uuid, integer),
  public.handover_to_bo_sm(uuid, uuid, integer)
  to authenticated;

revoke create on schema public, private from filesdigi_commands;
notify pgrst, 'reload schema';
