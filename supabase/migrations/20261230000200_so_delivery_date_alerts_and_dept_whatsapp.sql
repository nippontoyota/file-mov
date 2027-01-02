-- Migration: 20261230000200_so_delivery_date_alerts_and_dept_whatsapp.sql
-- Enables:
--   1. SO delivery date & time updates at any active booking stage (`update_so_delivery_schedule`).
--   2. Cross-department live popup alert queue (`delivery_schedule_alerts` + `delivery_schedule_alert_reads`).
--   3. DoubleTick WhatsApp delivery alerts for PDI & Accessories teams (`department_whatsapp_notifications`).

grant create on schema public, private to filesdigi_commands;

alter table public.sales_submissions
  add column if not exists tl_confirmed_delivery_time text;

create table if not exists public.delivery_schedule_alerts (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  order_number text not null,
  customer_name text not null,
  vehicle_label text not null,
  vin text,
  previous_date date,
  new_date date not null,
  delivery_time text,
  change_reason text,
  is_tomorrow boolean not null default false,
  target_roles text[] not null default array[
    'SO', 'TL', 'SM', 'BO', 'PDI', 'Insurance', 'Accounts', 'Finance', 'Accessories', 'Cashier', 'Security'
  ]::text[],
  changed_by uuid not null references public.staff(id),
  changed_by_name text not null,
  created_at timestamptz not null default now()
);

create index if not exists delivery_schedule_alerts_branch_idx
  on public.delivery_schedule_alerts(branch_id, created_at desc);

create table if not exists public.delivery_schedule_alert_reads (
  alert_id uuid not null references public.delivery_schedule_alerts(id) on delete cascade,
  staff_id uuid not null references public.staff(id) on delete cascade,
  role_context text not null default 'default',
  acknowledged_at timestamptz not null default now(),
  primary key (alert_id, staff_id, role_context)
);

create table if not exists public.department_whatsapp_notifications (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  alert_id uuid references public.delivery_schedule_alerts(id) on delete set null,
  target_role text not null check(target_role in ('PDI', 'Accessories')),
  recipient_staff_id uuid not null references public.staff(id),
  recipient_name text not null,
  recipient_phone text,
  delivery_date date not null,
  delivery_time text,
  template_name text not null,
  placeholders jsonb not null default '[]'::jsonb,
  message_preview text not null,
  status text not null default 'pending' check(status in (
    'pending',
    'sent',
    'simulated',
    'failed',
    'skipped_no_phone'
  )),
  provider text not null default 'doubletick',
  provider_message_id text,
  error_message text,
  sent_at timestamptz,
  created_by uuid references public.staff(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists dept_wa_notifications_booking_idx
  on public.department_whatsapp_notifications(booking_id, created_at desc);

alter table public.delivery_schedule_alerts enable row level security;
alter table public.delivery_schedule_alert_reads enable row level security;
alter table public.department_whatsapp_notifications enable row level security;

drop policy if exists delivery_schedule_alerts_read on public.delivery_schedule_alerts;
create policy delivery_schedule_alerts_read on public.delivery_schedule_alerts
  for select to authenticated
  using (private.can_read_booking_id(booking_id));

drop policy if exists delivery_schedule_alert_reads_own on public.delivery_schedule_alert_reads;
create policy delivery_schedule_alert_reads_own on public.delivery_schedule_alert_reads
  for select to authenticated
  using (staff_id = auth.uid());

drop policy if exists dept_wa_notifications_read on public.department_whatsapp_notifications;
create policy dept_wa_notifications_read on public.department_whatsapp_notifications
  for select to authenticated
  using (private.can_read_booking_id(booking_id));

revoke all on public.delivery_schedule_alerts from anon, authenticated, service_role;
grant select on public.delivery_schedule_alerts to authenticated;

revoke all on public.delivery_schedule_alert_reads from anon, authenticated, service_role;
grant select on public.delivery_schedule_alert_reads to authenticated;

revoke all on public.department_whatsapp_notifications from anon, authenticated, service_role;
grant select on public.department_whatsapp_notifications to authenticated;

alter table public.delivery_schedule_alerts owner to filesdigi_commands;
alter table public.delivery_schedule_alert_reads owner to filesdigi_commands;
alter table public.department_whatsapp_notifications owner to filesdigi_commands;

-- 1. SO (or TL / SM / Admin) updates final Delivery Date & Time at any active point
create or replace function public.update_so_delivery_schedule(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_delivery_date date,
  p_delivery_time text default null,
  p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  sub public.sales_submissions;
  prep public.bo_preparations;
  req jsonb;
  saved private.command_results;
  actor_name text;
  caller_role text;
  v_time text := nullif(left(btrim(coalesce(p_delivery_time, '')), 32), '');
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 300), '');
  v_prev_date date;
  v_tomorrow_ist date := ((now() at time zone 'Asia/Kolkata')::date + 1);
  v_is_tomorrow boolean;
  v_order_no text;
  v_customer text;
  v_vehicle text;
  v_vin text;
  v_alert_id uuid;
  v_data jsonb;
  v_s1 jsonb;
  v_now timestamptz := now();
  v_res jsonb;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_delivery_date is null then
    raise exception 'delivery_date_required' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'update_so_delivery_schedule',
    'booking', p_booking,
    'revision', p_revision,
    'delivery_date', to_char(p_delivery_date, 'YYYY-MM-DD'),
    'delivery_time', coalesce(v_time, ''),
    'reason', coalesce(v_reason, '')
  );
  select * into saved from private.command_results where actor_id = auth.uid() and operation_id = p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if saved.input <> req then
      raise exception 'operation_reused' using errcode = '22023';
    end if;
    select id, previous_date, new_date, delivery_time, is_tomorrow
      into v_alert_id, v_prev_date, p_delivery_date, v_time, v_is_tomorrow
    from public.delivery_schedule_alerts
    where booking_id = p_booking and changed_by = auth.uid()
    order by created_at desc
    limit 1;
    return jsonb_build_object(
      'booking_id', saved.result,
      'revision', p_revision + 1,
      'alert_id', v_alert_id,
      'previous_date', to_char(v_prev_date, 'YYYY-MM-DD'),
      'new_date', to_char(p_delivery_date, 'YYYY-MM-DD'),
      'delivery_time', coalesce(v_time, ''),
      'is_tomorrow', coalesce(v_is_tomorrow, false)
    );
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select m.role into caller_role
  from public.memberships m join public.staff s on s.id = m.staff_id
  where m.staff_id = auth.uid()
    and m.branch_id = b.branch_id
    and m.active
    and s.active
    and (
      (m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id)
      or (m.role = 'TL' and m.team_id = b.team_id)
      or m.role in ('SM', 'Admin')
    )
  order by case m.role when 'SO' then 1 when 'TL' then 2 when 'SM' then 3 else 4 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if b.revision <> p_revision then
    raise exception 'stale_revision' using errcode = '40001';
  end if;

  select * into sub from public.sales_submissions where booking_id = b.id for update;
  select * into prep from public.bo_preparations where booking_id = b.id for update;

  begin
    v_prev_date := coalesce(
      sub.tl_confirmed_delivery_date,
      nullif(substring(coalesce(sub.registration_stage1_data->>'delivery_date', '') from 1 for 10), '')::date,
      nullif(substring(coalesce(b.data->>'likely_delivery_date', '') from 1 for 10), '')::date
    );
  exception when others then
    v_prev_date := sub.tl_confirmed_delivery_date;
  end;

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object(
    'likely_delivery_date', to_char(p_delivery_date, 'YYYY-MM-DD')
  );

  update public.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  if sub.booking_id is not null then
    v_s1 := sub.registration_stage1_data;
    if v_s1 is not null then
      v_s1 := v_s1 || jsonb_build_object('delivery_date', to_char(p_delivery_date, 'YYYY-MM-DD'));
      if v_time is not null then
        v_s1 := v_s1 || jsonb_build_object('delivery_time', v_time);
      end if;
    end if;
    update public.sales_submissions set
      tl_confirmed_delivery_date = p_delivery_date,
      tl_confirmed_delivery_time = coalesce(v_time, tl_confirmed_delivery_time),
      registration_stage1_data = v_s1
    where booking_id = b.id;
  end if;

  if prep.booking_id is not null then
    update public.bo_preparations set updated_at = v_now where booking_id = b.id;
  end if;

  select display_name into actor_name from public.staff where id = auth.uid();
  v_is_tomorrow := (p_delivery_date = v_tomorrow_ist);
  v_order_no := coalesce(nullif(btrim(b.data->>'booking_number'), ''), upper(left(b.id::text, 8)));
  v_customer := coalesce(
    nullif(btrim(sub.registration_stage1_data->>'customer_name'), ''),
    nullif(btrim(b.data->>'customer_name'), ''),
    'Customer'
  );
  v_vehicle := btrim(concat_ws(' ',
    nullif(btrim(coalesce(sub.registration_stage1_data->>'model', b.data->>'model', '')), ''),
    nullif(btrim(coalesce(sub.registration_stage1_data->>'suffix', b.data->>'suffix_1', '')), '')
  ));
  if v_vehicle = '' then v_vehicle := 'Toyota Vehicle'; end if;
  v_vin := nullif(btrim(coalesce(sub.allocation_ref, '')), '');

  insert into public.delivery_schedule_alerts (
    booking_id, branch_id, order_number, customer_name, vehicle_label, vin,
    previous_date, new_date, delivery_time, change_reason, is_tomorrow,
    changed_by, changed_by_name, created_at
  ) values (
    b.id, b.branch_id, v_order_no, v_customer, v_vehicle, v_vin,
    v_prev_date, p_delivery_date, v_time, v_reason, v_is_tomorrow,
    auth.uid(), coalesce(actor_name, 'Sales Officer'), v_now
  ) returning id into v_alert_id;

  -- Mark acknowledged for the sender's own role context so other roles still get the popup
  insert into public.delivery_schedule_alert_reads (alert_id, staff_id, role_context, acknowledged_at)
    values (v_alert_id, auth.uid(), upper(caller_role), v_now)
  on conflict do nothing;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(
      b.branch_id,
      auth.uid(),
      'booking.delivery_date_changed',
      b.id,
      b.revision,
      'Delivery schedule updated to ' || to_char(p_delivery_date, 'YYYY-MM-DD') ||
        case when v_time is not null then ' at ' || v_time else '' end ||
        case when v_prev_date is not null then ' (was ' || to_char(v_prev_date, 'YYYY-MM-DD') || ')' else '' end ||
        case when v_reason is not null then ' · ' || v_reason else '' end
    );

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);

  v_res := jsonb_build_object(
    'booking_id', b.id,
    'revision', b.revision,
    'alert_id', v_alert_id,
    'previous_date', to_char(v_prev_date, 'YYYY-MM-DD'),
    'new_date', to_char(p_delivery_date, 'YYYY-MM-DD'),
    'delivery_time', coalesce(v_time, ''),
    'is_tomorrow', v_is_tomorrow
  );
  return v_res;
end $$;

-- 2. Acknowledge popup alert per (alert, staff, role_context)
create or replace function public.acknowledge_delivery_schedule_alert(
  p_alert_id uuid,
  p_role_context text default 'default'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_alert public.delivery_schedule_alerts;
  v_ctx text := coalesce(nullif(upper(btrim(coalesce(p_role_context, ''))), ''), 'DEFAULT');
begin
  if auth.uid() is null or p_alert_id is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_alert from public.delivery_schedule_alerts where id = p_alert_id;
  if not found or not private.can_read_booking_id(v_alert.booking_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  insert into public.delivery_schedule_alert_reads (alert_id, staff_id, role_context, acknowledged_at)
    values (p_alert_id, auth.uid(), v_ctx, now())
  on conflict (alert_id, staff_id, role_context) do update set acknowledged_at = excluded.acknowledged_at;

  return p_alert_id;
end $$;

-- 3. Prepare DoubleTick WhatsApp rows for PDI & Accessories teams for Tomorrow's Delivery
create or replace function public.prepare_department_whatsapp_notifications(
  p_booking uuid,
  p_alert_id uuid default null,
  p_delivery_date date default null,
  p_delivery_time text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  v_del_date date;
  v_del_time text := nullif(left(btrim(coalesce(p_delivery_time, '')), 32), '');
  v_rec record;
  v_notif_id uuid;
  v_out jsonb := '[]'::jsonb;
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_booking is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into b from public.bookings where id = p_booking;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id = m.staff_id
  where m.staff_id = auth.uid()
    and m.branch_id = b.branch_id
    and m.active
    and s.active
    and (
      (m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id)
      or (m.role = 'TL' and m.team_id = b.team_id)
      or m.role in ('SM', 'BO', 'Admin')
    )
  for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_del_date := coalesce(p_delivery_date, ((now() at time zone 'Asia/Kolkata')::date + 1));

  for v_rec in
    select distinct on (m.role, s.id)
      m.role::text as target_role,
      s.id as staff_id,
      s.display_name as staff_name,
      s.whatsapp_number as phone
    from public.memberships m
    join public.staff s on s.id = m.staff_id
    where m.branch_id = b.branch_id
      and m.active
      and s.active
      and m.role in ('PDI', 'Accessories')
    order by m.role, s.id
  loop
    insert into public.department_whatsapp_notifications (
      booking_id, branch_id, alert_id, target_role,
      recipient_staff_id, recipient_name, recipient_phone,
      delivery_date, delivery_time, template_name, placeholders, message_preview,
      status, provider, created_by, created_at, updated_at
    ) values (
      b.id, b.branch_id, p_alert_id, v_rec.target_role,
      v_rec.staff_id, coalesce(v_rec.staff_name, v_rec.target_role || ' Team'), v_rec.phone,
      v_del_date, v_del_time, 'pending', '[]'::jsonb, 'Pending DoubleTick payload',
      'pending', 'doubletick', auth.uid(), v_now, v_now
    )
    returning id into v_notif_id;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'notification_id', v_notif_id,
      'target_role', v_rec.target_role,
      'recipient_staff_id', v_rec.staff_id,
      'recipient_name', coalesce(v_rec.staff_name, v_rec.target_role || ' Team'),
      'recipient_phone', v_rec.phone
    ));
  end loop;

  return v_out;
end $$;

create or replace function public.record_department_whatsapp_result(
  p_notification_id uuid,
  p_template_name text,
  p_placeholders jsonb,
  p_message_preview text,
  p_status text,
  p_provider_message_id text default null,
  p_error_message text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  n public.department_whatsapp_notifications;
  v_now timestamptz := now();
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_notification_id is null or p_status not in ('sent', 'simulated', 'failed', 'skipped_no_phone') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  select * into n from public.department_whatsapp_notifications where id = p_notification_id for update;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id = m.staff_id
  where m.staff_id = auth.uid()
    and m.branch_id = n.branch_id
    and m.active
    and s.active
    and m.role in ('SO', 'TL', 'SM', 'BO', 'Admin')
  for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.department_whatsapp_notifications set
    template_name = left(btrim(coalesce(p_template_name, template_name)), 120),
    placeholders = coalesce(p_placeholders, '[]'::jsonb),
    message_preview = left(btrim(coalesce(p_message_preview, message_preview)), 1000),
    status = p_status,
    provider_message_id = nullif(btrim(coalesce(p_provider_message_id, '')), ''),
    error_message = nullif(left(btrim(coalesce(p_error_message, '')), 500), ''),
    sent_at = case when p_status in ('sent', 'simulated') then coalesce(sent_at, v_now) else sent_at end,
    updated_at = v_now
  where id = n.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
  values(
    n.branch_id,
    auth.uid(),
    'whatsapp.dept_' || lower(n.target_role) || '_' || p_status,
    n.booking_id,
    'DoubleTick WhatsApp to ' || n.target_role || ' (' || n.recipient_name || ') for delivery ' ||
      to_char(n.delivery_date, 'YYYY-MM-DD') || coalesce(' ' || n.delivery_time, '') || ': ' || p_status
  );

  return n.id;
end $$;

alter function public.update_so_delivery_schedule(uuid, uuid, integer, date, text, text) owner to filesdigi_commands;
alter function public.acknowledge_delivery_schedule_alert(uuid, text) owner to filesdigi_commands;
alter function public.prepare_department_whatsapp_notifications(uuid, uuid, date, text) owner to filesdigi_commands;
alter function public.record_department_whatsapp_result(uuid, text, jsonb, text, text, text, text) owner to filesdigi_commands;

revoke all on function public.update_so_delivery_schedule(uuid, uuid, integer, date, text, text) from public, anon, authenticated, service_role;
grant execute on function public.update_so_delivery_schedule(uuid, uuid, integer, date, text, text) to authenticated;

revoke all on function public.acknowledge_delivery_schedule_alert(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.acknowledge_delivery_schedule_alert(uuid, text) to authenticated;

revoke all on function public.prepare_department_whatsapp_notifications(uuid, uuid, date, text) from public, anon, authenticated, service_role;
grant execute on function public.prepare_department_whatsapp_notifications(uuid, uuid, date, text) to authenticated;

revoke all on function public.record_department_whatsapp_result(uuid, text, jsonb, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.record_department_whatsapp_result(uuid, text, jsonb, text, text, text, text) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
