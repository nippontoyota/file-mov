-- Migration: 20261216000300_sm_discount_and_stock_blocking.sql
-- Shifts Sales Manager core action to Discount Verification & Approval while integrating
-- Stock Blocking events matched automatically by (branch_id, Order ID / booking_number).

grant create on schema public, private to filesdigi_commands;

-- 1. Expand sales_submissions with Discount Verification & Stock Blocking tracking
alter table public.sales_submissions
  add column if not exists proposed_discount numeric(12,2) not null default 0,
  add column if not exists approved_discount numeric(12,2) not null default 0,
  add column if not exists discount_verified_at timestamptz,
  add column if not exists discount_verified_by uuid references public.staff(id),
  add column if not exists discount_verifier_name text,
  add column if not exists discount_remarks text,
  add column if not exists stock_block_ref text,
  add column if not exists stock_blocked_at timestamptz,
  add column if not exists stock_block_source text check(stock_block_source is null or stock_block_source in ('stock_blocking_app', 'manual_fallback')),
  add column if not exists engine_no text;

-- 2. Stock Blocking Events log (inbound events from external Stock Blocking App, matched by branch + Order ID)
create table if not exists public.stock_block_events (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  booking_id uuid references public.bookings(id) on delete set null,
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
  resolved_by uuid references public.staff(id),
  resolved_at timestamptz,
  raw_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique nulls not distinct (branch_id, external_event_id)
);

create index if not exists stock_block_events_branch_idx
  on public.stock_block_events(branch_id, match_status, created_at desc);

alter table public.stock_block_events enable row level security;
drop policy if exists stock_block_events_read on public.stock_block_events;
create policy stock_block_events_read on public.stock_block_events for select to authenticated using(
  exists(
    select 1 from public.memberships m
    where m.branch_id = stock_block_events.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and m.role in ('SM', 'BO', 'Finance', 'Accounts', 'Admin')
  )
);
revoke all on public.stock_block_events from public, anon, authenticated, service_role;
grant select on public.stock_block_events to authenticated;
alter table public.stock_block_events owner to filesdigi_commands;

-- 3. Core Internal Helper: Match (branch_id, Order ID) and apply VIN/Engine/Allotment atomically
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
  p_raw_payload jsonb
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
  v_new_data jsonb;
begin
  v_norm_order := upper(regexp_replace(btrim(coalesce(p_order_id, '')), '\s+', '', 'g'));
  if v_norm_order = '' then
    raise exception 'order_id_required' using errcode='22023';
  end if;

  if p_external_event_id is not null then
    select id, match_status, booking_id into v_event_id, v_next_state, v_booking.id
    from public.stock_block_events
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
  from public.bookings b
  where b.branch_id = p_branch
    and b.deleted_at is null
    and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order;

  if v_match_count = 0 then
    insert into public.stock_block_events(
      branch_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
      p_model, p_suffix, p_colour, v_blk, p_actor_name, now(), 'unmatched_order_id', coalesce(p_raw_payload, '{}'::jsonb)
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'match_status', 'unmatched_order_id', 'booking_id', null);
  elsif v_match_count > 1 then
    insert into public.stock_block_events(
      branch_id, external_event_id, order_id, event_type, vin_chassis, engine_no,
      model, suffix, colour, block_ref, blocked_by_external, blocked_at, match_status, raw_payload
    ) values (
      p_branch, p_external_event_id, btrim(p_order_id), p_event_type, v_vin, v_eng,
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

  insert into public.sales_submissions(booking_id, branch_id, team_id, so_id)
  values(v_booking.id, v_booking.branch_id, v_booking.team_id, v_booking.so_id)
  on conflict (booking_id) do nothing;

  select * into v_sub from public.sales_submissions where booking_id = v_booking.id for update;

  if p_event_type = 'released' then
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
    select 1 from public.booking_payments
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

  update public.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = v_booking.id returning * into v_booking;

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

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(v_booking.id, v_booking.revision, v_booking.data, coalesce(p_actor, v_booking.so_id), coalesce(nullif(p_actor_name, ''), 'Stock Blocking Sync'), v_booking.form_version);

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

-- 4. Public RPC for Staff Stock-Block Sync / Simulator (SM / BO / Admin)
create or replace function public.sync_stock_block_by_order(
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
  v_saved private.command_results;
  v_req jsonb;
  v_actor_name text;
  v_res jsonb;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role in ('SM', 'BO', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'sync_stock_block', 'branch', p_branch, 'order', p_order_id, 'vin', p_vin, 'type', p_event_type);
  select * into v_saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return jsonb_build_object('booking_id', v_saved.result, 'deduped', true);
  end if;

  select display_name into v_actor_name from public.staff where id=auth.uid() and active;

  v_res := private.apply_stock_block_internal(
    p_branch, p_order_id, p_vin, p_engine_no, p_model, p_suffix, p_colour, p_block_ref,
    coalesce(p_event_type, 'blocked'), p_external_event_id, auth.uid(),
    coalesce(v_actor_name, 'Stock Blocking App'), 'stock_blocking_app',
    jsonb_build_object('order_id', p_order_id, 'vin', p_vin, 'engine_no', p_engine_no, 'block_ref', p_block_ref)
  );

  insert into private.command_results values(
    auth.uid(), p_operation, v_req,
    coalesce((v_res->>'booking_id')::uuid, (v_res->>'event_id')::uuid)
  );
  return v_res;
end $$;

-- 5. Rematch an unmatched stock_block_events row to a specific booking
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
  v_new_data jsonb;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into v_ev from public.stock_block_events where id=p_event_id for update;
  if not found then raise exception 'event_not_found' using errcode='22023'; end if;

  select * into v_b from public.bookings where id=p_booking and branch_id=v_ev.branch_id and deleted_at is null for update;
  if not found then raise exception 'booking_not_found' using errcode='22023'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_ev.branch_id and m.role in ('SM', 'BO', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'rematch_stock_block', 'event', p_event_id, 'booking', p_booking);
  select * into v_saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return jsonb_build_object('booking_id', v_saved.result, 'deduped', true);
  end if;

  select display_name into v_actor_name from public.staff where id=auth.uid() and active;

  insert into public.sales_submissions(booking_id, branch_id, team_id, so_id)
  values(v_b.id, v_b.branch_id, v_b.team_id, v_b.so_id)
  on conflict (booking_id) do nothing;
  select * into v_sub from public.sales_submissions where booking_id=v_b.id for update;

  v_new_data := coalesce(v_b.data, '{}'::jsonb);
  if v_ev.vin_chassis is not null then
    v_new_data := jsonb_set(v_new_data, '{allocation_ref}', to_jsonb(v_ev.vin_chassis));
  end if;
  if v_ev.engine_no is not null then
    v_new_data := jsonb_set(v_new_data, '{engine_no}', to_jsonb(v_ev.engine_no));
  end if;

  select exists(
    select 1 from public.booking_payments
    where booking_id = v_b.id and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement') and status = 'verified'
  ) into v_has_balance;

  v_next_state := v_b.state;
  if v_b.state = 'sm_review' and (v_sub.discount_verified_at is not null or v_sub.sm_approved_at is not null) then
    v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
  end if;

  update public.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = v_b.id returning * into v_b;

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

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(v_b.id, v_b.revision, v_b.data, auth.uid(), v_actor_name, v_b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_b.branch_id, auth.uid(), 'stock_block.rematched', v_b.id, v_b.revision, v_ev.order_id);

  insert into private.command_results values(auth.uid(), p_operation, v_req, v_b.id);
  return jsonb_build_object('booking_id', v_b.id, 'match_status', 'matched', 'state', v_next_state);
end $$;

-- 6. Sales Manager Discount Verification & Deal Sign-Off (replaces manual VIN typing as SM main job)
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
  v_has_balance boolean := false;
  v_next_state text;
  v_new_data jsonb;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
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
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('SM', 'Admin') and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then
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

  v_new_data := coalesce(b.data, '{}'::jsonb);
  v_new_data := jsonb_set(v_new_data, '{sm_signed_at}', to_jsonb(now()::text));
  v_new_data := jsonb_set(v_new_data, '{sm_signer_name}', to_jsonb(actor_name));
  v_new_data := jsonb_set(v_new_data, '{sm_signature_type}', '"digital_verified_stamp"');
  v_new_data := jsonb_set(v_new_data, '{approved_discount}', to_jsonb(v_disc));
  v_new_data := jsonb_set(v_new_data, '{existing_customer}', to_jsonb(case when coalesce(p_existing_customer, false) then 'yes' else 'no' end));
  if v_rem is not null then
    v_new_data := jsonb_set(v_new_data, '{discount_remarks}', to_jsonb(v_rem));
  end if;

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
    sm_approved_at = coalesce(sm_approved_at, now()),
    sm_approved_by = coalesce(sm_approved_by, auth.uid()),
    sm_approver_name = coalesce(sm_approver_name, actor_name)
  where booking_id = b.id;

  -- Keep Side 3 Finance Ledger dealer_discount synced unless month-closed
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

-- 7. SM Return for Discount Revision
create or replace function public.return_booking_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  v_saved private.command_results;
  v_req jsonb;
  v_reason text;
  v_actor text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'reason_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'return_sm', 'booking', p_booking, 'revision', p_revision, 'reason', v_reason);
  select * into v_saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  if b.state <> 'sm_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('SM', 'Admin') and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select display_name into v_actor from public.staff where id=auth.uid();

  update public.bookings set
    state = 'draft',
    revision = revision + 1,
    updated_at = now()
  where id = b.id returning * into b;

  update public.sales_submissions set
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

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), v_actor, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.returned_by_sm', b.id, b.revision, v_reason);

  insert into private.command_results values(auth.uid(), p_operation, v_req, b.id);
  return b.id;
end $$;

-- 7B. Service-only webhook entrypoint for external Stock Blocking Application
create or replace function public.ingest_stock_block_webhook(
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
  return private.apply_stock_block_internal(
    p_branch, p_order_id, p_vin, p_engine_no, p_model, p_suffix, p_colour, p_block_ref,
    coalesce(p_event_type, 'blocked'), p_external_event_id, null,
    coalesce(nullif(btrim(coalesce(p_blocked_by, '')), ''), 'Stock Blocking App'),
    'stock_blocking_app',
    coalesce(p_raw_payload, '{}'::jsonb)
  );
end $$;

-- 8. Privileges
alter function private.apply_stock_block_internal(uuid, text, text, text, text, text, text, text, text, text, uuid, text, text, jsonb) owner to filesdigi_commands;
alter function public.sync_stock_block_by_order(uuid, uuid, text, text, text, text, text, text, text, text, text) owner to filesdigi_commands;
alter function public.rematch_stock_block_event(uuid, uuid, uuid) owner to filesdigi_commands;
alter function public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text) owner to filesdigi_commands;
alter function public.return_booking_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function public.ingest_stock_block_webhook(uuid, text, text, text, text, text, text, text, text, text, text, jsonb) owner to filesdigi_commands;

revoke all on function private.apply_stock_block_internal(uuid, text, text, text, text, text, text, text, text, text, uuid, text, text, jsonb)
from public, anon, authenticated, service_role;

revoke all on function
  public.sync_stock_block_by_order(uuid, uuid, text, text, text, text, text, text, text, text, text),
  public.rematch_stock_block_event(uuid, uuid, uuid),
  public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text),
  public.return_booking_sm(uuid, uuid, integer, text),
  public.ingest_stock_block_webhook(uuid, text, text, text, text, text, text, text, text, text, text, jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  public.sync_stock_block_by_order(uuid, uuid, text, text, text, text, text, text, text, text, text),
  public.rematch_stock_block_event(uuid, uuid, uuid),
  public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text),
  public.return_booking_sm(uuid, uuid, integer, text)
to authenticated;

grant execute on function
  public.ingest_stock_block_webhook(uuid, text, text, text, text, text, text, text, text, text, text, jsonb)
to service_role;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
