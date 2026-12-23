-- Ensure SM return for discount revision resets TL checks and records summary for SO visibility

grant create on schema public, private to filesdigi_commands;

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

alter function public.return_booking_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
revoke all on function public.return_booking_sm(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.return_booking_sm(uuid, uuid, integer, text) to authenticated;

revoke create on schema public, private from filesdigi_commands;
