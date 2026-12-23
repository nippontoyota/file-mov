-- Migration: 20261222000400_tl_signature_and_vehicle_blocking_bridge.sql
-- Adds:
--   1. TL outbound Vehicle Blocking trigger tracking (tl_block_triggered_at, tl_block_triggered_by, tl_block_trigger_ref)
--   2. public.trigger_stock_block_tl RPC (requires TL signature first, logs outbound Stock Blocking dispatch)
--   3. Allows 'TL' role in public.sync_stock_block_by_order for bi-directional TL <-> Stock Blocking sync
--   4. SECURITY DEFINER public.export_tl_pipeline_feed for service_role HMAC Excel auto-link feed

grant create on schema public, private to filesdigi_commands;

-- 1. Outbound trigger tracking columns on sales_submissions
alter table public.sales_submissions
  add column if not exists tl_block_triggered_at timestamptz,
  add column if not exists tl_block_triggered_by uuid references public.staff(id),
  add column if not exists tl_block_trigger_ref text;

-- 2. Reset TL trigger/verification fields cleanly if returned by TL or SM
create or replace function public.return_booking_tl(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  handoff public.sales_submissions;
  req jsonb;
  saved private.command_results;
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

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found then raise exception 'submission_required' using errcode='22023'; end if;

  update public.bookings set state='draft', revision=revision+1, updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update public.sales_submissions set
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

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.returned_by_tl', b.id, b.revision, v_reason);
  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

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

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), v_actor, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.returned_by_sm', b.id, b.revision, v_reason);

  insert into private.command_results values(auth.uid(), p_operation, v_req, b.id);
  return b.id;
end $$;

-- 3. TL Vehicle Blocking Trigger RPC: records outbound dispatch to Stock Blocking Application
create or replace function public.trigger_stock_block_tl(
  p_operation uuid,
  p_booking uuid,
  p_trigger_ref text default null
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  sub public.sales_submissions;
  req jsonb;
  saved private.command_results;
  v_ref text;
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'trigger_stock_block_tl', 'booking', p_booking, 'ref', coalesce(p_trigger_ref, ''));
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    select * into sub from public.sales_submissions where booking_id = p_booking;
    return jsonb_build_object('booking_id', p_booking, 'trigger_ref', sub.tl_block_trigger_ref, 'triggered_at', sub.tl_block_triggered_at, 'deduped', true);
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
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

  select * into sub from public.sales_submissions where booking_id = b.id for update;
  if not found or sub.tl_approved_at is null then
    raise exception 'tl_signature_required' using errcode='22023';
  end if;

  v_ref := coalesce(
    sub.tl_block_trigger_ref,
    nullif(btrim(coalesce(p_trigger_ref, '')), ''),
    'SB-REQ-' || upper(substr(replace(b.id::text, '-', ''), 1, 8))
  );

  update public.sales_submissions set
    stock_block_unlocked_at = coalesce(stock_block_unlocked_at, v_now),
    tl_block_triggered_at = coalesce(tl_block_triggered_at, v_now),
    tl_block_triggered_by = coalesce(tl_block_triggered_by, auth.uid()),
    tl_block_trigger_ref = v_ref
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'tl.stock_block_triggered', b.id, b.revision, v_ref);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return jsonb_build_object(
    'booking_id', b.id,
    'trigger_ref', v_ref,
    'triggered_at', coalesce(sub.tl_block_triggered_at, v_now)
  );
end $$;

-- 4. Allow 'TL' (in addition to SM/BO/Admin) to sync Stock Block return events via Order ID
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
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role in ('TL', 'SM', 'BO', 'Admin') and m.active and s.active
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

-- 5. Security-definer export feed RPC for HMAC-signed Excel Auto-Link (service_role only)
create or replace function public.export_tl_pipeline_feed(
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
          from public.sales_submissions s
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
          from public.booking_payments p
          where p.booking_id = b.id
        )
      ) as row_obj
    from public.bookings b
    left join public.teams t on t.id = b.team_id
    where b.branch_id = p_branch
      and b.deleted_at is null
      and (p_team is null or b.team_id = p_team)
    order by b.updated_at desc
    limit 500
  ) q;
$$;

alter function public.return_booking_tl(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function public.return_booking_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function public.trigger_stock_block_tl(uuid, uuid, text) owner to filesdigi_commands;
alter function public.sync_stock_block_by_order(uuid, uuid, text, text, text, text, text, text, text, text, text) owner to filesdigi_commands;
alter function public.export_tl_pipeline_feed(uuid, uuid) owner to filesdigi_commands;

revoke all on function
  public.trigger_stock_block_tl(uuid, uuid, text),
  public.export_tl_pipeline_feed(uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function public.trigger_stock_block_tl(uuid, uuid, text) to authenticated;
grant execute on function public.export_tl_pipeline_feed(uuid, uuid) to service_role;

revoke create on schema public, private from filesdigi_commands;
