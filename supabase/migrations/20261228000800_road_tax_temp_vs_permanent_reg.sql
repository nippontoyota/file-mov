-- Migration: 20261228000800_road_tax_temp_vs_permanent_reg.sql
-- Differentiates Temporary vs Permanent registration completion after Accounts records Road Tax:
--   - Temporary: Road Tax payment completes registration immediately (no number plate needed)
--     and logs an audit event for SM/SO morning visibility.
--   - Permanent: Registration remains waiting until BO allocates the permanent number plate
--     via record_rto_registration.

alter table public.bo_preparations
  drop constraint if exists bo_preparations_rc_status_check;

alter table public.bo_preparations
  add constraint bo_preparations_rc_status_check
  check(rc_status in ('pending', 'generated', 'dispatched', 'received', 'temporary_completed'));

alter table public.bo_preparations
  add column if not exists reg_completed_at timestamptz,
  add column if not exists reg_completed_by uuid references public.staff(id),
  add column if not exists reg_completion_mode text check(reg_completion_mode is null or reg_completion_mode in ('temporary', 'permanent'));

grant create on schema public, private to filesdigi_commands;

create or replace function public.record_road_tax_payment(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_receipt_no text,
  p_amount numeric,
  p_payment_mode text,
  p_paid_date date,
  p_document_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  v_branch uuid;
  v_is_temp boolean := false;
  v_now timestamptz := now();
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode = '22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  if exists (select 1 from private.command_results where actor_id = auth.uid() and operation_id = p_operation) then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
    select result into b.id from private.command_results where actor_id = auth.uid() and operation_id = p_operation;
    return b.id;
  end if;

  select * into b from public.bookings where id = p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode = '42501'; end if;
  v_branch := b.branch_id;

  perform 1 from public.memberships m join public.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid() and m.branch_id = v_branch and m.active and s.active
      and m.role in ('Accounts', 'Admin') for share of m, s;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into b from public.bookings where id = p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;

  select * into prep from public.bo_preparations where booking_id = b.id for update;
  if not found or prep.accounts_dispatched_at is null then
    raise exception 'accounts_not_dispatched' using errcode = '42501';
  end if;
  if prep.accounts_returned_at is not null and prep.road_tax_dispatched_at is null then
    raise exception 'bo_vahan_verification_required' using errcode = '22023';
  end if;

  if p_receipt_no is null or length(btrim(p_receipt_no)) = 0 or length(btrim(p_receipt_no)) > 64 then
    raise exception 'missing_receipt_no' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_tax_amount' using errcode = '22023';
  end if;
  if p_paid_date is null then
    raise exception 'missing_paid_date' using errcode = '22023';
  end if;
  if p_payment_mode is null or p_payment_mode not in ('e_treasury_netbanking', 'vahan_challan', 'upi', 'rtgs_neft', 'challan_cash', 'dd') then
    raise exception 'invalid_payment_mode' using errcode = '22023';
  end if;

  if p_document_id is not null then
    perform 1 from public.booking_documents
      where id = p_document_id and booking_id = b.id and kind = 'road_tax_receipt' and status in ('ready', 'finalized');
    if not found then raise exception 'invalid_tax_document' using errcode = '22023'; end if;
  end if;

  insert into public.accounts_records(
    booking_id, branch_id,
    road_tax_receipt_no, road_tax_amount, road_tax_payment_mode, road_tax_paid_date,
    road_tax_document_id, road_tax_recorded_by, road_tax_recorded_at, status, updated_at
  ) values (
    b.id, v_branch,
    btrim(p_receipt_no), p_amount, p_payment_mode, p_paid_date,
    p_document_id, auth.uid(), v_now, 'road_tax_paid', v_now
  )
  on conflict (booking_id) do update set
    road_tax_receipt_no = excluded.road_tax_receipt_no,
    road_tax_amount = excluded.road_tax_amount,
    road_tax_payment_mode = excluded.road_tax_payment_mode,
    road_tax_paid_date = excluded.road_tax_paid_date,
    road_tax_document_id = coalesce(excluded.road_tax_document_id, accounts_records.road_tax_document_id),
    road_tax_recorded_by = auth.uid(),
    road_tax_recorded_at = v_now,
    status = case when accounts_records.status = 'pending' then 'road_tax_paid' else accounts_records.status end,
    updated_at = v_now;

  v_is_temp := coalesce(b.data->>'registration_type', '') = 'temporary';
  if v_is_temp then
    update public.bo_preparations set
      rto_registration_date = coalesce(rto_registration_date, p_paid_date),
      rc_status = case when rc_status = 'pending' then 'temporary_completed' else rc_status end,
      rto_completed_at = coalesce(rto_completed_at, v_now),
      rto_completed_by = coalesce(rto_completed_by, auth.uid()),
      reg_completed_at = coalesce(reg_completed_at, v_now),
      reg_completed_by = coalesce(reg_completed_by, auth.uid()),
      reg_completion_mode = 'temporary',
      updated_at = v_now
    where booking_id = b.id;
  end if;

  update public.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.road_tax_recorded', b.id, b.revision,
    'Kerala road tax payment challan ' || btrim(p_receipt_no) || ' recorded for Rs. ' || p_amount::text);

  if v_is_temp then
    insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'rto.temporary_registration_completed', b.id, b.revision,
      'Temporary registration completed on Road Tax ref ' || btrim(p_receipt_no));
  end if;

  insert into private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd', 'record_road_tax_payment', 'booking', b.id, 'receipt', btrim(p_receipt_no)), b.id);

  return b.id;
end $$;

create or replace function public.record_rto_registration(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_registration_no text,
  p_registration_date date,
  p_location text,
  p_hsrp_status text default 'fitted',
  p_rc_status text default 'generated'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  v_branch uuid;
  v_now timestamptz := now();
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode = '22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  if exists (select 1 from private.command_results where actor_id = auth.uid() and operation_id = p_operation) then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
    select result into b.id from private.command_results where actor_id = auth.uid() and operation_id = p_operation;
    return b.id;
  end if;

  select * into b from public.bookings where id = p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode = '42501'; end if;
  v_branch := b.branch_id;

  perform 1 from public.memberships m join public.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid() and m.branch_id = v_branch and m.active and s.active
      and m.role in ('BO', 'Admin') for share of m, s;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  if not exists (select 1 from public.accounts_records ar where ar.booking_id = b.id and ar.road_tax_receipt_no is not null) then
    raise exception 'road_tax_required_for_rto' using errcode = '22023';
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;

  if p_registration_no is null or length(btrim(p_registration_no)) = 0 then
    raise exception 'missing_registration_no' using errcode = '22023';
  end if;

  update public.bo_preparations set
    rto_registration_no = upper(btrim(p_registration_no)),
    rto_registration_date = coalesce(p_registration_date, current_date),
    rto_location = btrim(p_location),
    hsrp_status = coalesce(p_hsrp_status, 'fitted'),
    rc_status = coalesce(p_rc_status, 'generated'),
    rto_completed_at = v_now,
    rto_completed_by = auth.uid(),
    reg_completed_at = v_now,
    reg_completed_by = auth.uid(),
    reg_completion_mode = 'permanent',
    updated_at = v_now
  where booking_id = b.id;

  update public.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'rto.registration_recorded', b.id, b.revision,
    'Official RTO registration number recorded: ' || upper(btrim(p_registration_no)) || ' (HSRP: ' || coalesce(p_hsrp_status, 'fitted') || ')');

  insert into private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd', 'record_rto_registration', 'booking', b.id, 'reg', upper(btrim(p_registration_no))), b.id);

  return b.id;
end $$;

alter function public.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) owner to filesdigi_commands;
revoke all on function public.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) from public, anon, authenticated, service_role;
grant execute on function public.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) to authenticated;

alter function public.record_rto_registration(uuid, uuid, integer, text, date, text, text, text) owner to filesdigi_commands;
revoke all on function public.record_rto_registration(uuid, uuid, integer, text, date, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.record_rto_registration(uuid, uuid, integer, text, date, text, text, text) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
