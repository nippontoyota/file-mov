-- Restrict allocate_vehicle_sm and handover_to_bo_sm strictly to branch SM role
-- (Technical Admin does not hold SM approval or vehicle allocation authority).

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
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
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

alter function public.allocate_vehicle_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function public.handover_to_bo_sm(uuid, uuid, integer) owner to filesdigi_commands;

revoke all on function public.allocate_vehicle_sm(uuid, uuid, integer, text),
  public.handover_to_bo_sm(uuid, uuid, integer)
from public, anon, authenticated, service_role;

grant execute on function public.allocate_vehicle_sm(uuid, uuid, integer, text),
  public.handover_to_bo_sm(uuid, uuid, integer)
to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
