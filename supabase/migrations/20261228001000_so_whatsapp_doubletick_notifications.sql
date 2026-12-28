-- Migration: 20261228001000_so_whatsapp_doubletick_notifications.sql
-- Adds staff.whatsapp_number and idempotent DoubleTick WhatsApp notification tracking
-- exclusively for the booking's assigned Sales Officer (bookings.so_id).

alter table public.staff
  add column if not exists whatsapp_number text
  check(whatsapp_number is null or whatsapp_number ~ '^\+[1-9][0-9]{7,14}$');

create table if not exists public.so_whatsapp_notifications (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  so_id uuid not null references public.staff(id),
  so_name text not null,
  recipient_phone text,
  stage text not null check(stage in (
    'insurance_done',
    'road_tax_paid',
    'temp_reg_completed',
    'perm_waiting_plate',
    'perm_reg_completed'
  )),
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
  updated_at timestamptz not null default now(),
  unique(booking_id, stage)
);

create index if not exists so_whatsapp_notifications_booking_idx
  on public.so_whatsapp_notifications(booking_id, created_at desc);

alter table public.so_whatsapp_notifications enable row level security;

drop policy if exists so_whatsapp_read on public.so_whatsapp_notifications;
create policy so_whatsapp_read on public.so_whatsapp_notifications
  for select to authenticated
  using (private.can_read_booking_id(booking_id));

revoke all on public.so_whatsapp_notifications from anon, authenticated, service_role;
grant select on public.so_whatsapp_notifications to authenticated;

grant create on schema public, private to filesdigi_commands;
alter table public.so_whatsapp_notifications owner to filesdigi_commands;

create or replace function public.update_staff_whatsapp(
  p_operation uuid,
  p_staff_id uuid,
  p_whatsapp_number text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_raw text := regexp_replace(btrim(coalesce(p_whatsapp_number, '')), '[^0-9+]', '', 'g');
  v_normalized text;
  v_branch uuid;
  v_input jsonb;
  v_saved private.command_results;
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_operation is null or p_staff_id is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if v_raw = '' then
    v_normalized := null;
  else
    if left(v_raw, 1) = '+' then
      v_normalized := v_raw;
    elsif length(v_raw) = 10 and v_raw ~ '^[0-9]{10}$' then
      v_normalized := '+91' || v_raw;
    elsif length(v_raw) = 12 and left(v_raw, 2) = '91' and v_raw ~ '^[0-9]{12}$' then
      v_normalized := '+' || v_raw;
    elsif length(v_raw) between 8 and 15 and v_raw ~ '^[1-9][0-9]{7,14}$' then
      v_normalized := '+' || v_raw;
    else
      raise exception 'invalid_whatsapp_number' using errcode = '22023';
    end if;
    if v_normalized !~ '^\+[1-9][0-9]{7,14}$' then
      raise exception 'invalid_whatsapp_number' using errcode = '22023';
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_input := jsonb_build_object(
    'command', 'update_staff_whatsapp',
    'staff_id', p_staff_id,
    'whatsapp_number', coalesce(v_normalized, '')
  );
  select * into v_saved from private.command_results where actor_id = auth.uid() and operation_id = p_operation;
  if found then
    if v_saved.input <> v_input then raise exception 'operation_reused' using errcode = '22023'; end if;
    return v_saved.result;
  end if;

  if p_staff_id <> auth.uid() and not exists (
    select 1 from public.memberships m
    where m.staff_id = p_staff_id and private.is_admin(m.branch_id)
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.staff
  set whatsapp_number = v_normalized
  where id = p_staff_id;
  if not found then
    raise exception 'staff_not_found' using errcode = '22023';
  end if;

  select m.branch_id into v_branch
  from public.memberships m
  where m.staff_id = p_staff_id
  order by m.active desc
  limit 1;

  if v_branch is not null then
    insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
    values(
      v_branch,
      auth.uid(),
      'staff.whatsapp_updated',
      p_staff_id,
      case when v_normalized is null then 'Staff WhatsApp number cleared' else 'Staff WhatsApp number updated' end
    );
  end if;

  insert into private.command_results values(auth.uid(), p_operation, v_input, p_staff_id);
  return p_staff_id;
end $$;

create or replace function public.prepare_so_whatsapp_notification(
  p_booking uuid,
  p_stage text,
  p_template_name text,
  p_placeholders jsonb,
  p_message_preview text,
  p_allow_retry boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  v_so_phone text;
  v_existing public.so_whatsapp_notifications;
  v_notif_id uuid;
  v_now timestamptz := now();
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_booking is null or p_stage is null or p_template_name is null or p_message_preview is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_stage not in ('insurance_done', 'road_tax_paid', 'temp_reg_completed', 'perm_waiting_plate', 'perm_reg_completed') then
    raise exception 'invalid_notification_stage' using errcode = '22023';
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
      m.role in ('Insurance', 'Accounts', 'BO', 'SM', 'TL', 'Admin')
      or (m.role = 'SO' and b.so_id = auth.uid())
    )
  for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wa:' || b.id::text || ':' || p_stage, 0));

  -- Strictly resolve recipient ONLY from the assigned Sales Officer (bookings.so_id)
  select whatsapp_number into v_so_phone from public.staff where id = b.so_id;

  select * into v_existing
  from public.so_whatsapp_notifications
  where booking_id = b.id and stage = p_stage
  for update;

  if found then
    if v_existing.status in ('sent', 'simulated') then
      return jsonb_build_object(
        'notification_id', v_existing.id,
        'should_send', false,
        'status', v_existing.status,
        'recipient_phone', v_existing.recipient_phone,
        'so_id', v_existing.so_id,
        'so_name', v_existing.so_name
      );
    end if;

    if not p_allow_retry then
      return jsonb_build_object(
        'notification_id', v_existing.id,
        'should_send', false,
        'status', v_existing.status,
        'recipient_phone', v_existing.recipient_phone,
        'so_id', v_existing.so_id,
        'so_name', v_existing.so_name
      );
    end if;

    update public.so_whatsapp_notifications set
      recipient_phone = v_so_phone,
      template_name = left(btrim(p_template_name), 120),
      placeholders = coalesce(p_placeholders, '[]'::jsonb),
      message_preview = left(btrim(p_message_preview), 1000),
      status = 'pending',
      error_message = null,
      updated_at = v_now
    where id = v_existing.id
    returning id into v_notif_id;

    return jsonb_build_object(
      'notification_id', v_notif_id,
      'should_send', true,
      'status', 'pending',
      'recipient_phone', v_so_phone,
      'so_id', b.so_id,
      'so_name', b.so_name
    );
  end if;

  insert into public.so_whatsapp_notifications(
    booking_id, branch_id, so_id, so_name, recipient_phone,
    stage, template_name, placeholders, message_preview,
    status, provider, created_by, created_at, updated_at
  ) values (
    b.id, b.branch_id, b.so_id, b.so_name, v_so_phone,
    p_stage, left(btrim(p_template_name), 120), coalesce(p_placeholders, '[]'::jsonb), left(btrim(p_message_preview), 1000),
    'pending', 'doubletick', auth.uid(), v_now, v_now
  )
  returning id into v_notif_id;

  return jsonb_build_object(
    'notification_id', v_notif_id,
    'should_send', true,
    'status', 'pending',
    'recipient_phone', v_so_phone,
    'so_id', b.so_id,
    'so_name', b.so_name
  );
end $$;

create or replace function public.record_so_whatsapp_result(
  p_notification_id uuid,
  p_status text,
  p_provider_message_id text default null,
  p_error_message text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  n public.so_whatsapp_notifications;
  v_now timestamptz := now();
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_notification_id is null or p_status not in ('sent', 'simulated', 'failed', 'skipped_no_phone') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  select * into n from public.so_whatsapp_notifications where id = p_notification_id for update;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id = m.staff_id
  where m.staff_id = auth.uid()
    and m.branch_id = n.branch_id
    and m.active
    and s.active
    and (
      m.role in ('Insurance', 'Accounts', 'BO', 'SM', 'TL', 'Admin')
      or (m.role = 'SO' and n.so_id = auth.uid())
    )
  for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.so_whatsapp_notifications set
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
    'whatsapp.so_' || p_status,
    n.booking_id,
    'DoubleTick WhatsApp to assigned SO (' || n.so_name || ') [' || n.stage || ']: ' || p_status
  );

  return n.id;
end $$;

alter function public.update_staff_whatsapp(uuid, uuid, text) owner to filesdigi_commands;
revoke all on function public.update_staff_whatsapp(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.update_staff_whatsapp(uuid, uuid, text) to authenticated;

alter function public.prepare_so_whatsapp_notification(uuid, text, text, jsonb, text, boolean) owner to filesdigi_commands;
revoke all on function public.prepare_so_whatsapp_notification(uuid, text, text, jsonb, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.prepare_so_whatsapp_notification(uuid, text, text, jsonb, text, boolean) to authenticated;

alter function public.record_so_whatsapp_result(uuid, text, text, text) owner to filesdigi_commands;
revoke all on function public.record_so_whatsapp_result(uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.record_so_whatsapp_result(uuid, text, text, text) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
