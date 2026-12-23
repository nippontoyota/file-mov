-- Migration: 20261216000900_ctdms_order_sync_and_single_order_id.sql
-- Establishes Order ID (booking_number) as the single unique booking identifier per branch,
-- adds CTDMS pre-booking order staging (public.ctdms_orders + webhook/staff RPCs),
-- auto-claims pre-existing Stock Blocking events when a booking draft is created,
-- and removes mandatory gating on redundant customer_code / enquiry_number fields.

grant create on schema public, private to filesdigi_commands;

-- 1. CTDMS Orders Staging Table (synced from CTDMS prior to or alongside SO file creation)
create table if not exists public.ctdms_orders (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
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
  on public.ctdms_orders(branch_id, updated_at desc);

alter table public.ctdms_orders enable row level security;
drop policy if exists ctdms_orders_read on public.ctdms_orders;
create policy ctdms_orders_read on public.ctdms_orders for select to authenticated using (
  exists (
    select 1 from public.memberships m
    where m.branch_id = ctdms_orders.branch_id
      and m.staff_id = auth.uid()
      and m.active
  )
);

revoke all on public.ctdms_orders from public, anon, authenticated, service_role;
grant select on public.ctdms_orders to authenticated;
alter table public.ctdms_orders owner to filesdigi_commands;

-- 2. Unique active Order ID per branch on public.bookings
create unique index if not exists bookings_branch_order_unique_idx
  on public.bookings(branch_id, upper(regexp_replace(btrim(data->>'booking_number'), '\s+', '', 'g')))
  where deleted_at is null and nullif(btrim(coalesce(data->>'booking_number', '')), '') is not null;

-- 3. Internal helper to claim any pre-existing Stock Blocking event matching (branch_id, Order ID)
create or replace function private.claim_stock_block_for_booking(
  p_booking public.bookings,
  p_actor uuid,
  p_actor_name text
) returns void
language plpgsql security definer set search_path='' as $$
declare
  v_norm_order text;
  v_ev public.stock_block_events;
  v_sub public.sales_submissions;
  v_has_released_later boolean := false;
begin
  v_norm_order := upper(regexp_replace(btrim(coalesce(p_booking.data->>'booking_number', '')), '\s+', '', 'g'));
  if v_norm_order = '' then
    return;
  end if;

  select * into v_ev
  from public.stock_block_events e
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
    select 1 from public.stock_block_events r
    where r.branch_id = p_booking.branch_id
      and r.event_type = 'released'
      and upper(regexp_replace(btrim(r.order_id), '\s+', '', 'g')) = v_norm_order
      and r.created_at > v_ev.created_at
  ) into v_has_released_later;

  if v_has_released_later then
    return;
  end if;

  select * into v_sub from public.sales_submissions where booking_id = p_booking.id for update;
  if not found then
    insert into public.sales_submissions(booking_id, file_revision, sent_by)
    values(p_booking.id, p_booking.revision, coalesce(p_actor, p_booking.so_id))
    on conflict (booking_id) do nothing;
  end if;

  update public.sales_submissions set
    allocation_ref = coalesce(allocation_ref, v_ev.vin_chassis),
    engine_no = coalesce(engine_no, v_ev.engine_no),
    stock_block_ref = coalesce(stock_block_ref, v_ev.block_ref),
    stock_blocked_at = coalesce(stock_blocked_at, v_ev.blocked_at, now()),
    stock_block_source = coalesce(stock_block_source, 'stock_blocking_app'),
    allocated_at = coalesce(allocated_at, v_ev.blocked_at, now()),
    allocated_by = coalesce(allocated_by, p_actor),
    allocator_name = coalesce(allocator_name, nullif(btrim(coalesce(v_ev.blocked_by_external, '')), ''), 'Stock Blocking App')
  where booking_id = p_booking.id;

  update public.stock_block_events set
    booking_id = p_booking.id,
    match_status = 'matched',
    resolved_by = coalesce(p_actor, p_booking.so_id),
    resolved_at = now()
  where id = v_ev.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(p_booking.branch_id, coalesce(p_actor, p_booking.so_id), 'stock_block.claimed_on_intake', p_booking.id, p_booking.revision, v_ev.order_id || ' -> ' || v_ev.vin_chassis);
end $$;

-- 4. Update save_booking_draft to reject duplicate branch Order IDs & auto-claim waiting Stock Block VINs
create or replace function public.save_booking_draft(
  p_operation uuid,
  p_membership uuid,
  p_data jsonb,
  p_confirmed boolean,
  p_booking uuid default null,
  p_revision integer default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  scope public.memberships;
  booking public.bookings;
  saved private.command_results;
  request jsonb;
  actor_name text;
  v_norm_order text;
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into scope from public.memberships where id=p_membership and staff_id=auth.uid() and role='SO' and active for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select display_name into actor_name from public.staff where id=auth.uid() and active for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_operation is null or p_confirmed is distinct from true or not private.valid_booking_draft(p_data)
     or (p_booking is null and p_revision is not null) or (p_booking is not null and (p_revision is null or p_revision<1)) then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || p_operation::text, 0));
  request := jsonb_build_object('command','save_booking_draft','membership',p_membership,'booking',p_booking,'revision',p_revision,'data',p_data,'confirmed',p_confirmed);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input<>request then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  v_norm_order := upper(regexp_replace(btrim(coalesce(p_data->>'booking_number', '')), '\s+', '', 'g'));
  if v_norm_order <> '' then
    if exists (
      select 1 from public.bookings b
      where b.branch_id = scope.branch_id
        and b.deleted_at is null
        and (p_booking is null or b.id <> p_booking)
        and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order
    ) then
      raise exception 'duplicate_order_id' using errcode='22023';
    end if;
  end if;

  if p_booking is null then
    insert into public.bookings(branch_id,team_id,so_id,so_name,data,form_version)
    values(scope.branch_id,scope.team_id,auth.uid(),actor_name,p_data,2)
    returning * into booking;
  else
    select * into booking from public.bookings where id=p_booking for update;
    if not found or booking.deleted_at is not null or booking.so_id<>auth.uid() or booking.branch_id<>scope.branch_id or booking.team_id<>scope.team_id then
      raise exception 'forbidden' using errcode='42501';
    end if;
    if booking.revision<>p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
    if booking.state<>'draft' then raise exception 'invalid_transition' using errcode='22023'; end if;
    update public.bookings set data=p_data,form_version=2,revision=revision+1,updated_at=now() where id=booking.id returning * into booking;
  end if;

  insert into public.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version)
  values(booking.id,booking.revision,booking.data,auth.uid(),actor_name,booking.form_version);

  perform private.claim_stock_block_for_booking(booking, auth.uid(), actor_name);

  insert into public.audit_events(branch_id,actor_id,action,target_id,revision)
  values(scope.branch_id,auth.uid(),case when p_booking is null then 'booking.draft_created' else 'booking.draft_updated' end,booking.id,booking.revision);

  insert into private.command_results values(auth.uid(),p_operation,request,booking.id);
  return booking.id;
end $$;

-- 5. Update send_booking_to_tl: remove mandatory customer_code & enquiry_number gates, preserve pre-claimed Stock Block row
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

-- 6. Preserve Stock Block allotment when TL returns a file to SO draft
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
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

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

  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.returned_by_tl', b.id, b.revision, v_reason);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 7. CTDMS Order Sync RPCs (authenticated branch staff + service_role webhook)
create or replace function private.upsert_ctdms_order_internal(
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

  insert into public.ctdms_orders(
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
    customer_name = coalesce(excluded.customer_name, public.ctdms_orders.customer_name),
    communication_address = coalesce(excluded.communication_address, public.ctdms_orders.communication_address),
    contact_person = coalesce(excluded.contact_person, public.ctdms_orders.contact_person),
    pin = coalesce(excluded.pin, public.ctdms_orders.pin),
    mobile = coalesce(excluded.mobile, public.ctdms_orders.mobile),
    email = coalesce(excluded.email, public.ctdms_orders.email),
    booking_date = coalesce(excluded.booking_date, public.ctdms_orders.booking_date),
    model = coalesce(excluded.model, public.ctdms_orders.model),
    suffix = coalesce(excluded.suffix, public.ctdms_orders.suffix),
    colour = coalesce(excluded.colour, public.ctdms_orders.colour),
    interior_colour = coalesce(excluded.interior_colour, public.ctdms_orders.interior_colour),
    gst_billing = coalesce(excluded.gst_billing, public.ctdms_orders.gst_billing),
    registration_type = coalesce(excluded.registration_type, public.ctdms_orders.registration_type),
    customer_code = coalesce(excluded.customer_code, public.ctdms_orders.customer_code),
    enquiry_number = coalesce(excluded.enquiry_number, public.ctdms_orders.enquiry_number),
    tl_name = coalesce(excluded.tl_name, public.ctdms_orders.tl_name),
    so_name = coalesce(excluded.so_name, public.ctdms_orders.so_name),
    source = excluded.source,
    raw_payload = excluded.raw_payload,
    updated_at = now()
  returning id into v_id;

  return v_id;
end $$;

create or replace function public.upsert_ctdms_order(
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
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch
      and m.role in ('SO', 'TL', 'SM', 'BO', 'Admin') and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  return private.upsert_ctdms_order_internal(
    p_branch, p_order_id, p_customer_name, p_communication_address, p_contact_person, p_pin,
    p_mobile, p_email, p_booking_date, p_model, p_suffix, p_colour, p_interior_colour,
    p_gst_billing, p_registration_type, p_customer_code, p_enquiry_number, p_tl_name, p_so_name,
    'ctdms_portal_import', jsonb_build_object('imported_by', auth.uid())
  );
end $$;

create or replace function public.ingest_ctdms_order_webhook(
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
  return private.upsert_ctdms_order_internal(
    p_branch, p_order_id, p_customer_name, p_communication_address, p_contact_person, p_pin,
    p_mobile, p_email, p_booking_date, p_model, p_suffix, p_colour, p_interior_colour,
    p_gst_billing, p_registration_type, p_customer_code, p_enquiry_number, p_tl_name, p_so_name,
    'ctdms_webhook', coalesce(p_raw_payload, '{}'::jsonb)
  );
end $$;

-- 8. Privileges
alter function private.claim_stock_block_for_booking(public.bookings, uuid, text) owner to filesdigi_commands;
alter function private.upsert_ctdms_order_internal(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text, text, jsonb) owner to filesdigi_commands;
alter function public.upsert_ctdms_order(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text) owner to filesdigi_commands;
alter function public.ingest_ctdms_order_webhook(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text, jsonb) owner to filesdigi_commands;

revoke all on function private.claim_stock_block_for_booking(public.bookings, uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.upsert_ctdms_order_internal(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.upsert_ctdms_order(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.ingest_ctdms_order_webhook(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text, jsonb) from public, anon, authenticated, service_role;

grant execute on function public.upsert_ctdms_order(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text) to authenticated;
grant execute on function public.ingest_ctdms_order_webhook(uuid, text, text, text, text, text, text, text, date, text, text, text, text, text, text, text, text, text, text, jsonb) to service_role;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
