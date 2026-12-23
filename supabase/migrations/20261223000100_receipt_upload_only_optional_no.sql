-- Make Cashier receipt_no optional across upload & verification RPCs and downstream gates:
-- Cashier only needs to ingest the official receipt file (PDF, JPEG, or PNG);
-- receipt_document_id remains strictly mandatory.

create or replace function public.verify_booking_payment(
  p_operation uuid,
  p_payment_id uuid,
  p_receipt_no text default null,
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
    values(pay.branch_id, auth.uid(), 'cashier.payment_verified', pay.id, coalesce(v_receipt, 'Receipt uploaded'));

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
      values(b.branch_id, auth.uid(), 'cashier.returned_to_so', b.id, b.revision, coalesce(v_receipt, 'Receipt uploaded'));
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

create or replace function public.issue_cashier_receipt(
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
  if auth.uid() is null or p_operation is null or not private.is_active() then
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
    values(b.branch_id, auth.uid(), 'cashier.receipt_issued', v_id, coalesce(v_receipt, 'Receipt uploaded') || ':' || p_amount::text);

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
      values(b.branch_id, auth.uid(), 'cashier.returned_to_so', b.id, b.revision, coalesce(v_receipt, 'Receipt uploaded'));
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

create or replace function public.send_booking_to_tl(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare b public.bookings; req jsonb; saved private.command_results; actor_name text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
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
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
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

create or replace function public.verify_discount_sm(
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
  b public.bookings;
  handoff public.sales_submissions;
  req jsonb;
  saved private.command_results;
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
  if auth.uid() is null or p_operation is null or not private.is_active() then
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
    v_norm_items := private.normalize_discount_items(p_discount_items);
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
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'sm_review' then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null or handoff.tl_checked_at is null then
    raise exception 'tl_approval_required' using errcode='22023';
  end if;

  select display_name into actor_name from public.staff where id=auth.uid();

  select exists(
    select 1 from public.booking_payments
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

  update public.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = b.id returning * into b;

  if v_next_state = 'bo_review' then
    insert into public.bo_preparations(booking_id, branch_id) values(b.id, b.branch_id) on conflict(booking_id) do nothing;
  end if;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update public.sales_submissions set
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

  insert into public.finance_ledger_entries(booking_id, branch_id, dealer_discount, tkm_target, updated_by, updated_by_name)
  values(b.id, b.branch_id, v_nippon, v_tkm, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    dealer_discount = case
      when public.finance_ledger_entries.month_closed_ym is null then excluded.dealer_discount
      else public.finance_ledger_entries.dealer_discount
    end,
    tkm_target = case
      when public.finance_ledger_entries.month_closed_ym is null then excluded.tkm_target
      else public.finance_ledger_entries.tkm_target
    end,
    updated_at = now();

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'booking.discount_verified_by_sm',
    b.id,
    b.revision,
    'Discount Rs. ' || v_disc::text || ' (TKM: Rs. ' || v_tkm::text || ', Nippon: Rs. ' || v_nippon::text || ', Invoice: ' || v_treatment || ' Rs. ' || v_inv_ded::text || ')'
  );

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function private.apply_stock_block_internal(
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
  v_booking public.bookings;
  v_sub public.sales_submissions;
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
    from public.stock_block_events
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
  from public.bookings b
  where b.branch_id = p_branch
    and b.deleted_at is null
    and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order;

  if v_match_count = 0 then
    insert into public.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, null, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'unmatched_order_id', coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'unmatched_order_id', 'booking_id', null);
  elsif v_match_count > 1 then
    insert into public.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, null, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'ambiguous_order_id', coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'ambiguous_order_id', 'booking_id', null);
  end if;

  select * into v_booking
  from public.bookings b
  where b.branch_id = p_branch
    and b.deleted_at is null
    and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order
  for update;

  if p_event_type = 'released' then
    insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(v_booking.id, v_booking.revision, v_booking.data, coalesce(p_actor, v_booking.so_id), coalesce(nullif(p_actor_name, ''), 'Stock Blocking Sync'), v_booking.form_version)
    on conflict (booking_id, revision) do nothing;

    insert into public.sales_submissions(booking_id, file_revision, sent_by)
    values(v_booking.id, v_booking.revision, coalesce(p_actor, v_booking.so_id))
    on conflict (booking_id) do nothing;

    update public.sales_submissions set
      allocation_ref = null,
      engine_no = null,
      stock_block_ref = null,
      stock_blocked_at = null,
      stock_block_source = null
    where booking_id = v_booking.id;

    insert into public.stock_block_events(
      branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, resolved_by, resolved_at, raw_payload
    ) values (
      p_branch, v_booking.id, p_external_event_id, btrim(p_order_id), 'released', v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'released', p_actor, now(), coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(p_branch, coalesce(p_actor, v_booking.so_id), 'stock_block.released', v_booking.id, v_booking.revision, btrim(p_order_id));

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'released', 'booking_id', v_booking.id);
  end if;

  select * into v_sub from public.sales_submissions where booking_id = v_booking.id for update;

  select exists(
    select 1 from public.booking_payments
    where booking_id = v_booking.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_document_id is not null
  ) into v_has_balance;

  v_next_state := v_booking.state;
  if v_booking.state = 'sm_review' and v_sub.tl_approved_at is not null and v_sub.discount_verified_at is not null then
    v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
  end if;

  update public.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now()
  where id = v_booking.id returning * into v_booking;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(v_booking.id, v_booking.revision, v_booking.data, coalesce(p_actor, v_booking.so_id), coalesce(nullif(p_actor_name, ''), 'Stock Blocking Sync'), v_booking.form_version);

  insert into public.sales_submissions(booking_id, file_revision, sent_by)
  values(v_booking.id, v_booking.revision, coalesce(p_actor, v_booking.so_id))
  on conflict (booking_id) do nothing;

  if v_next_state = 'bo_review' then
    insert into public.bo_preparations(booking_id, branch_id)
    values(v_booking.id, v_booking.branch_id)
    on conflict(booking_id) do nothing;
  end if;

  update public.sales_submissions set
    allocation_ref = v_vin,
    engine_no = coalesce(v_eng, engine_no),
    stock_block_ref = coalesce(v_blk, stock_block_ref),
    stock_blocked_at = now(),
    stock_block_source = p_source,
    allocated_at = coalesce(allocated_at, now()),
    allocated_by = coalesce(allocated_by, p_actor),
    allocator_name = coalesce(nullif(p_actor_name, ''), allocator_name, 'Stock Blocking App')
  where booking_id = v_booking.id;

  insert into public.stock_block_events(
    branch_id, booking_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
    model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, resolved_by, resolved_at, raw_payload
  ) values (
    p_branch, v_booking.id, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
    p_model, p_suffix, p_colour, v_blk, coalesce(nullif(p_actor_name, ''), 'Stock Blocking App'), now(), 'matched', p_actor, now(), coalesce(p_raw_payload, '{}'::jsonb)
  ) returning id into v_event_id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(p_branch, coalesce(p_actor, v_booking.so_id), 'stock_block.matched', v_booking.id, v_booking.revision, btrim(p_order_id) || ' -> ' || v_vin);

  return jsonb_build_object('event_id', v_event_id, 'match_status', 'matched', 'booking_id', v_booking.id, 'state', v_next_state);
end $$;

alter function public.verify_booking_payment(uuid, uuid, text, uuid) owner to filesdigi_commands;
alter function public.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid) owner to filesdigi_commands;
alter function public.send_booking_to_tl(uuid, uuid, integer) owner to filesdigi_commands;
alter function public.handover_to_bo_sm(uuid, uuid, integer) owner to filesdigi_commands;
alter function public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb) owner to filesdigi_commands;
alter function private.apply_stock_block_internal(uuid, text, text, text, text, text, text, text, text, text, uuid, text, text, jsonb) owner to filesdigi_commands;

revoke all on function
  public.verify_booking_payment(uuid, uuid, text, uuid),
  public.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid),
  public.send_booking_to_tl(uuid, uuid, integer),
  public.handover_to_bo_sm(uuid, uuid, integer),
  public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  public.verify_booking_payment(uuid, uuid, text, uuid),
  public.issue_cashier_receipt(uuid, uuid, text, numeric, text, text, text, uuid),
  public.send_booking_to_tl(uuid, uuid, integer),
  public.handover_to_bo_sm(uuid, uuid, integer),
  public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb)
to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
