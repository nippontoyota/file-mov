-- Migration: 20261216000800_enforce_rigid_so_tl_sm_pipeline.sql
-- Rigidly enforces the sequential dealership pipeline:
--   SO (draft -> tl_review)
--   -> TL (basic counter-checks verified: Address + Aadhaar + PAN -> sm_review)
--   -> SM (discount verified & signed -> allocated / bo_review when stock blocked & balance verified)
-- Removes Admin inheritance on approval RPCs and blocks all shortcuts past TL basic checks or SM discount verification.

grant create on schema public, private to filesdigi_commands;

-- 1. Team Leader counter-check save: restricted strictly to active TL in booking's branch & team
create or replace function public.save_tl_counter_check(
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
  b public.bookings;
  handoff public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_merged jsonb;
  v_addr_status text;
  v_aadhaar_status text;
  v_pan_status text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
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
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'tl_review' then raise exception 'invalid_state' using errcode='22023'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  v_merged := coalesce(b.data, '{}'::jsonb) || coalesce(p_data, '{}'::jsonb);
  if not private.valid_booking_draft(v_merged) then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found then raise exception 'submission_required' using errcode='22023'; end if;

  select display_name into actor_name from public.staff where id=auth.uid();

  update public.bookings set
    data = v_merged,
    customer_id = coalesce(nullif(btrim(v_merged->>'customer_code'), ''), customer_id),
    revision = revision + 1,
    updated_at = now()
  where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  if v_aadhaar_status in ('right', 'replaced') then
    update public.booking_documents set
      owner_snapshot = private.registration_subject(b.data)
    where booking_id = b.id and kind = 'aadhaar' and status = 'ready';
  end if;
  if v_pan_status in ('right', 'replaced') then
    update public.booking_documents set
      owner_snapshot = private.registration_subject(b.data)
    where booking_id = b.id and kind = 'pan' and status = 'ready';
  end if;

  update public.sales_submissions set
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

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.corrected_by_tl', b.id, b.revision, coalesce(nullif(btrim(p_correction_summary), ''), 'Counter-check saved (' || v_addr_status || ')'));

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 2. TL approval (tl_review -> sm_review): STRICT TL role + explicit verified checks + KYC snapshots
create or replace function public.approve_booking_tl(p_operation uuid, p_booking uuid, p_revision integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare b public.bookings; handoff public.sales_submissions; req jsonb; saved private.command_results; actor_name text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'approve_tl', 'booking', p_booking, 'revision', p_revision);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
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
      select 1 from public.booking_documents d
      where d.booking_id=b.id and d.kind=k and d.status='ready'
        and d.owner_snapshot=private.registration_subject(b.data)
        and d.version=(select max(x.version) from public.booking_documents x where x.booking_id=b.id and x.kind=k and x.status='ready')
    )
  ) then
    raise exception 'kyc_documents_required' using errcode='22023';
  end if;

  update public.bookings set state='sm_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);
  update public.sales_submissions set
    tl_approved_by = auth.uid(),
    tl_approved_at = now(),
    tl_approver_name = actor_name
  where booking_id=b.id;
  insert into public.audit_events(branch_id, actor_id, action, target_id, revision)
    values(b.branch_id, auth.uid(), 'booking.approved_by_tl', b.id, b.revision);
  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 3. SM Discount Verification & Sign-Off: STRICT SM role + requires verified TL checks
create or replace function public.verify_discount_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_approved_discount numeric default 0,
  p_existing_customer boolean default false,
  p_remarks text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  handoff public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_disc numeric(12,2);
  v_rem text;
  v_new_data jsonb;
  v_has_balance boolean := false;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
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
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m, s;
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
    discount_verified_at = now(),
    discount_verified_by = auth.uid(),
    discount_verifier_name = actor_name,
    discount_remarks = v_rem,
    sm_approved_at = now(),
    sm_approved_by = auth.uid(),
    sm_approver_name = actor_name
  where booking_id = b.id;

  insert into public.finance_ledger_entries(booking_id, branch_id, dealer_discount, updated_by, updated_by_name)
  values(b.id, b.branch_id, v_disc, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    dealer_discount = case
      when public.finance_ledger_entries.month_closed_ym is null then excluded.dealer_discount
      else public.finance_ledger_entries.dealer_discount
    end,
    updated_at = now();

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.discount_verified_by_sm', b.id, b.revision, 'Discount Rs. ' || v_disc::text);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 4. Manual VIN Fallback (allocate_vehicle_sm): CANNOT bypass TL checks OR SM Discount Verification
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
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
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

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.state <> 'sm_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;
  if handoff.discount_verified_at is null then raise exception 'discount_verification_required' using errcode='22023'; end if;

  select display_name into actor_name from public.staff where id=auth.uid();

  update public.bookings set
    state='allocated',
    revision=revision+1,
    updated_at=now()
  where id=b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update public.sales_submissions set
    allocation_ref = alloc,
    stock_block_source = coalesce(stock_block_source, 'manual_fallback'),
    allocated_at = now(),
    allocated_by = auth.uid(),
    allocator_name = actor_name
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.vehicle_allocated', b.id, b.revision, alloc);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 5. Handover to BO: requires TL approval, SM Discount Verification, Stock/VIN, and verified Balance Payment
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
    where booking_id = b.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified';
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

-- 6. Harden Stock Block transitions: strictly require TL approval AND SM discount_verified_at (no sm_approved_at shortcut)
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
language plpgsql security definer set search_path='' as $$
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
    where booking_id = v_booking.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified'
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

create or replace function public.rematch_stock_block_event(
  p_operation uuid,
  p_event_id uuid,
  p_booking uuid
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_ev public.stock_block_events;
  v_b public.bookings;
  v_sub public.sales_submissions;
  v_saved private.command_results;
  v_req jsonb;
  v_actor_name text;
  v_has_balance boolean := false;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into v_ev from public.stock_block_events where id=p_event_id for update;
  if not found then raise exception 'not_found' using errcode='22023'; end if;

  select * into v_b from public.bookings where id=p_booking for update;
  if not found or v_b.deleted_at is not null or v_b.branch_id <> v_ev.branch_id then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_b.branch_id and m.role in ('SM', 'BO', 'Admin') and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'rematch_stock_block', 'event', p_event_id, 'booking', p_booking);
  select * into v_saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return jsonb_build_object('booking_id', v_saved.result, 'deduped', true);
  end if;

  select display_name into v_actor_name from public.staff where id=auth.uid() and active;
  select * into v_sub from public.sales_submissions where booking_id=v_b.id for update;

  select exists(
    select 1 from public.booking_payments
    where booking_id = v_b.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified'
  ) into v_has_balance;

  v_next_state := v_b.state;
  if v_b.state = 'sm_review' and v_sub.tl_approved_at is not null and v_sub.discount_verified_at is not null then
    v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
  end if;

  update public.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now()
  where id = v_b.id returning * into v_b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(v_b.id, v_b.revision, v_b.data, auth.uid(), v_actor_name, v_b.form_version);

  insert into public.sales_submissions(booking_id, file_revision, sent_by)
  values(v_b.id, v_b.revision, auth.uid())
  on conflict (booking_id) do nothing;

  if v_next_state = 'bo_review' then
    insert into public.bo_preparations(booking_id, branch_id) values(v_b.id, v_b.branch_id) on conflict(booking_id) do nothing;
  end if;

  update public.sales_submissions set
    allocation_ref = coalesce(v_ev.vin_chassis, allocation_ref),
    engine_no = coalesce(v_ev.engine_no, engine_no),
    stock_block_ref = coalesce(v_ev.block_ref, stock_block_ref),
    stock_blocked_at = coalesce(v_ev.blocked_at, now()),
    stock_block_source = 'stock_blocking_app',
    allocated_at = coalesce(allocated_at, now()),
    allocated_by = coalesce(allocated_by, auth.uid()),
    allocator_name = coalesce(allocator_name, v_actor_name)
  where booking_id = v_b.id;

  update public.stock_block_events set
    booking_id = v_b.id,
    match_status = 'matched',
    resolved_by = auth.uid(),
    resolved_at = now()
  where id = v_ev.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_b.branch_id, auth.uid(), 'stock_block.rematched', v_b.id, v_b.revision, v_ev.order_id);

  insert into private.command_results values(auth.uid(), p_operation, v_req, v_b.id);
  return jsonb_build_object('booking_id', v_b.id, 'match_status', 'matched', 'state', v_next_state);
end $$;

notify pgrst, 'reload schema';
