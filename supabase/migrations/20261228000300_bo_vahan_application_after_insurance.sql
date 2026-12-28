-- Migration: 20261228000300_bo_vahan_application_after_insurance.sql
-- Adds dedicated idempotent BO command `save_bo_vahan_application` unlocked once Insurance returns to Back Office,
-- updating only vahan_app_no / vahan_entered_* without overwriting Form 20 or disclaimer status.

grant create on schema public, private to filesdigi_commands;

create or replace function public.save_bo_vahan_application(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_vahan_app_no text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_vahan text := btrim(coalesce(p_vahan_app_no, ''));
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if length(v_vahan) < 3 or length(v_vahan) > 100 then
    raise exception 'invalid_vahan_app_no' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'save_bo_vahan_application',
    'booking', p_booking,
    'revision', p_revision,
    'vahan_app_no', upper(v_vahan)
  );

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state not in ('bo_review', 'allocated') then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  select * into prep from public.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_completed_at is null then
    raise exception 'insurance_completion_required' using errcode='22023';
  end if;

  update public.bookings set
    state='bo_review',
    revision=revision+1,
    updated_at=v_now
  where id=b.id returning * into b;

  update public.bo_preparations set
    vahan_app_no=upper(v_vahan),
    vahan_entered_by=auth.uid(),
    vahan_entered_at=v_now,
    updated_at=v_now
  where booking_id=b.id;

  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.vahan_application_saved', b.id, b.revision, upper(v_vahan));

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function public.save_bo_vahan_application(uuid, uuid, integer, text) owner to filesdigi_commands;
revoke all on function public.save_bo_vahan_application(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.save_bo_vahan_application(uuid, uuid, integer, text) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
