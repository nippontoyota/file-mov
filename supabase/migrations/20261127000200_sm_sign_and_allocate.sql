-- Combined SM Digital Signature & Vehicle Allocation
-- When Sales Manager allocates a vehicle (VIN / Chassis number),
-- this simultaneously records the SM digital signature timestamp,
-- signer identity, updates sales_submissions with both allocation and approval,
-- and stamps booking data with sm_signed_at and sm_signer_name.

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

  select display_name into actor_name from public.staff where id=auth.uid();

  update public.bookings set
    state='allocated',
    revision=revision+1,
    updated_at=now(),
    data = jsonb_set(
      jsonb_set(
        jsonb_set(coalesce(data, '{}'::jsonb), '{sm_signed_at}', to_jsonb(now()::text)),
        '{sm_signer_name}', to_jsonb(actor_name)
      ),
      '{sm_signature_type}', '"digital_verified_stamp"'
    )
  where id=b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update public.sales_submissions set
    allocation_ref = alloc,
    allocated_at = now(),
    allocated_by = auth.uid(),
    allocator_name = actor_name,
    sm_approved_at = coalesce(sm_approved_at, now()),
    sm_approved_by = coalesce(sm_approved_by, auth.uid()),
    sm_approver_name = coalesce(sm_approver_name, actor_name)
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.vehicle_allocated', b.id, b.revision, alloc);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end;
$$;

alter function public.allocate_vehicle_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
revoke all on function public.allocate_vehicle_sm(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.allocate_vehicle_sm(uuid, uuid, integer, text) to authenticated;
