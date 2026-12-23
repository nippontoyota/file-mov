-- Migration: 20261222002000_fix_pdi_completed_at_column.sql
-- Uses existing bo_preparations.pdi_completed_at column inside record_pdi_inspection.

grant create on schema public, private to filesdigi_commands;

create or replace function public.record_pdi_inspection(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_status text,
  p_inspector text,
  p_notes text,
  p_likely_delivery_date date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  sub public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  caller_role text;
  v_status text;
  v_inspector text;
  v_notes text;
  v_now timestamptz := now();
  v_data jsonb;
  v_s1 jsonb;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_status := btrim(lower(coalesce(p_status, '')));
  if v_status not in ('passed', 'rework', 'failed') then
    raise exception 'invalid_pdi_status' using errcode='22023';
  end if;
  v_inspector := nullif(btrim(coalesce(p_inspector, '')), '');
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');
  if v_inspector is null then
    raise exception 'inspector_name_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'record_pdi_inspection',
    'booking', p_booking,
    'revision', p_revision,
    'status', v_status,
    'inspector', v_inspector,
    'notes', v_notes,
    'delivery_date', p_likely_delivery_date
  );
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select m.role into caller_role
  from public.memberships m join public.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and m.role in ('PDI', 'BO', 'Admin')
  order by case m.role when 'PDI' then 1 when 'BO' then 2 else 3 end
  limit 1;
  if caller_role is null then raise exception 'forbidden' using errcode='42501'; end if;

  insert into public.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from public.bo_preparations where booking_id = b.id for update;
  if caller_role = 'PDI' and prep.pdi_dispatched_at is null then
    raise exception 'pdi_not_dispatched' using errcode='42501';
  end if;

  select display_name into actor_name from public.staff where id = auth.uid();

  update public.bo_preparations set
    pdi_dispatched_at = coalesce(pdi_dispatched_at, v_now),
    pdi_status = v_status,
    pdi_inspector_name = left(v_inspector, 160),
    pdi_notes = left(v_notes, 2000),
    pdi_completed_at = case when v_status = 'passed' then v_now else null end,
    pdi_completed_by = auth.uid(),
    updated_at = v_now
  where booking_id = b.id;

  v_data := coalesce(b.data, '{}'::jsonb);
  if p_likely_delivery_date is not null then
    v_data := v_data || jsonb_build_object('likely_delivery_date', to_char(p_likely_delivery_date, 'YYYY-MM-DD'));
    select * into sub from public.sales_submissions where booking_id = b.id for update;
    if sub.booking_id is not null then
      v_s1 := coalesce(sub.registration_stage1_data, '{}'::jsonb) || jsonb_build_object('delivery_date', to_char(p_likely_delivery_date, 'YYYY-MM-DD'));
      update public.sales_submissions set
        tl_confirmed_delivery_date = p_likely_delivery_date,
        registration_stage1_data = v_s1
      where booking_id = b.id;
    end if;
  end if;

  update public.bookings set
    state = 'bo_review',
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(
      b.branch_id,
      auth.uid(),
      'pdi.recorded',
      b.id,
      b.revision,
      v_status || coalesce(' · Del: ' || to_char(p_likely_delivery_date, 'YYYY-MM-DD'), '')
    );

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function public.record_pdi_inspection(uuid, uuid, integer, text, text, text, date) owner to filesdigi_commands;
revoke all on function public.record_pdi_inspection(uuid, uuid, integer, text, text, text, date) from public, anon, authenticated, service_role;
grant execute on function public.record_pdi_inspection(uuid, uuid, integer, text, text, text, date) to authenticated;

revoke create on schema public, private from filesdigi_commands;
