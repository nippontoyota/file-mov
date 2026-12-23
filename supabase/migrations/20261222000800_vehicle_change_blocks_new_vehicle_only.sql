-- Ensure approving a Vehicle Change clears any prior 2nd choice and Stock Block trigger/VIN
-- so only the newly approved vehicle is blocked in the Stock Blocking Application.

grant create on schema public, private to filesdigi_commands;

create or replace function public.decide_vehicle_change(
  p_operation uuid,
  p_request_id uuid,
  p_decision text,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  v_req public.vehicle_change_requests;
  b public.bookings;
  sub public.sales_submissions;
  req_json jsonb;
  saved private.command_results;
  actor_name text;
  v_decision text := lower(btrim(coalesce(p_decision, '')));
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_new_data jsonb;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_decision not in ('approved', 'rejected') then
    raise exception 'invalid_decision' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req_json := jsonb_build_object('command', 'decide_vehicle_change', 'id', p_request_id, 'decision', v_decision, 'notes', v_notes);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req_json then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.booking_id;
  end if;

  select * into v_req from public.vehicle_change_requests where id = p_request_id for update;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into b from public.bookings where id = v_req.booking_id for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid()
      and m.branch_id=b.branch_id
      and m.team_id=b.team_id
      and m.role='TL'
      and m.active and s.active
    for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if v_req.status <> 'pending' then
    return v_req.id;
  end if;

  select display_name into actor_name from public.staff where id = auth.uid();

  update public.vehicle_change_requests set
    status = v_decision,
    reviewed_by = auth.uid(),
    reviewed_by_name = actor_name,
    reviewed_at = now(),
    review_notes = v_notes
  where id = v_req.id;

  if v_decision = 'approved' then
    v_new_data := coalesce(b.data, '{}'::jsonb)
      || jsonb_build_object(
        'model', v_req.new_model,
        'suffix_1', v_req.new_suffix,
        'colour_1', v_req.new_colour
      );
    if v_req.new_interior <> '' then
      v_new_data := v_new_data || jsonb_build_object('interior_colour', v_req.new_interior);
    end if;

    if coalesce(v_new_data->>'registration_same', 'no') = 'yes' then
      v_new_data := v_new_data || jsonb_build_object(
        'registration_model', v_req.new_model,
        'registration_suffix', v_req.new_suffix,
        'registration_colour', v_req.new_colour
      );
    end if;

    -- Clear any previous VIN allocation and prior 2nd choice so only the newly approved vehicle is blocked
    v_new_data := v_new_data - 'allocation_ref' - 'engine_no' - 'model_2' - 'suffix_2' - 'colour_2';

    v_next_state := case when b.state = 'allocated' then 'sm_review' else b.state end;

    update public.bookings set
      state = v_next_state,
      data = v_new_data,
      revision = revision + 1,
      updated_at = now()
    where id = b.id returning * into b;

    insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
      values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

    select * into sub from public.sales_submissions where booking_id = b.id for update;
    if found then
      update public.sales_submissions set
        allocation_ref = null,
        engine_no = null,
        stock_blocked_at = null,
        stock_block_ref = null,
        tl_block_triggered_at = null,
        tl_block_triggered_by = null,
        tl_block_trigger_ref = null,
        tl_second_choice_model = null,
        tl_second_choice_suffix = null,
        tl_second_choice_colour = null
      where booking_id = b.id;
    end if;

    insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'tl.vehicle_change_approved', b.id, b.revision, v_req.prev_model || ' -> ' || v_req.new_model || ' (' || v_req.new_suffix || ')');
  else
    insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'tl.vehicle_change_rejected', b.id, b.revision, coalesce(v_notes, 'Rejected by Team Leader'));
  end if;

  insert into private.command_results values(auth.uid(), p_operation, req_json, v_req.id);
  return v_req.id;
end $$;

alter function public.decide_vehicle_change(uuid, uuid, text, text) owner to filesdigi_commands;
revoke all on function public.decide_vehicle_change(uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.decide_vehicle_change(uuid, uuid, text, text) to authenticated;

-- Backfill: ensure bookings with already-approved vehicle changes do not retain stale 2nd choice values
update public.sales_submissions s
set
  tl_second_choice_model = null,
  tl_second_choice_suffix = null,
  tl_second_choice_colour = null
where exists (
  select 1 from public.vehicle_change_requests v
  where v.booking_id = s.booking_id
    and v.status = 'approved'
);

update public.bookings b
set data = b.data - 'model_2' - 'suffix_2' - 'colour_2'
where exists (
  select 1 from public.vehicle_change_requests v
  where v.booking_id = b.id
    and v.status = 'approved'
)
and (b.data ? 'model_2' or b.data ? 'suffix_2' or b.data ? 'colour_2');

revoke create on schema public, private from filesdigi_commands;
