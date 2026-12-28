-- Migration: 20261228000700_bo_vahan_verify_road_tax_flow.sql
-- Supports PDF Arrow 7 (SRC-H07): after Accounts returns Tally & FASTag to BO,
-- BO verifies uploaded documents and values in VAHAN portal via a verification checkbox,
-- automatically dispatching the Road Tax step to Accounts.
-- Also aligns road_tax_payment_mode constraint with UI options and enforces the gate
-- whenever Accounts has returned Tally & FASTag.

alter table public.bo_preparations
  add column if not exists vahan_docs_verified_at timestamptz,
  add column if not exists vahan_docs_verified_by uuid references public.staff(id),
  add column if not exists road_tax_dispatched_at timestamptz,
  add column if not exists road_tax_dispatched_by uuid references public.staff(id);

alter table public.accounts_records
  drop constraint if exists accounts_records_road_tax_payment_mode_check;

alter table public.accounts_records
  add constraint accounts_records_road_tax_payment_mode_check check (
    road_tax_payment_mode is null
    or road_tax_payment_mode in ('e_treasury_netbanking', 'vahan_challan', 'upi', 'rtgs_neft', 'challan_cash', 'dd')
  );

grant create on schema public, private to filesdigi_commands;

create or replace function public.verify_bo_vahan_and_send_road_tax(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_bo_vahan_and_send_road_tax',
    'booking', p_booking,
    'revision', p_revision
  );
  select * into saved from private.command_results where actor_id = auth.uid() and operation_id = p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode = '22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode = '42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid() and m.branch_id = b.branch_id and m.active and s.active
      and m.role in ('BO', 'Admin') for share of m, s;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  if b.state not in ('bo_review', 'allocated') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if b.revision <> p_revision then
    raise exception 'stale_revision' using errcode = '40001';
  end if;

  select * into prep from public.bo_preparations where booking_id = b.id for update;
  if not found or prep.accounts_dispatched_at is null then
    raise exception 'accounts_not_dispatched' using errcode = '22023';
  end if;
  if prep.accounts_returned_at is null then
    raise exception 'accounts_return_required' using errcode = '22023';
  end if;

  update public.bo_preparations set
    vahan_docs_verified_at = coalesce(vahan_docs_verified_at, v_now),
    vahan_docs_verified_by = coalesce(vahan_docs_verified_by, auth.uid()),
    road_tax_dispatched_at = coalesce(road_tax_dispatched_at, v_now),
    road_tax_dispatched_by = coalesce(road_tax_dispatched_by, auth.uid()),
    updated_at = v_now
  where booking_id = b.id;

  update public.bookings set
    state = 'bo_review',
    revision = revision + 1,
    updated_at = v_now
  where id = b.id
  returning * into b;

  select display_name into actor_name from public.staff where id = auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'bo.vahan_verified_and_sent_road_tax',
    b.id,
    b.revision,
    'BO verified documents and values on VAHAN portal and triggered Road Tax dispatch to Accounts'
  );

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);

  return b.id;
end $$;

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

  select * into prep from public.bo_preparations where booking_id = b.id;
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
    p_document_id, auth.uid(), now(), 'road_tax_paid', now()
  )
  on conflict (booking_id) do update set
    road_tax_receipt_no = excluded.road_tax_receipt_no,
    road_tax_amount = excluded.road_tax_amount,
    road_tax_payment_mode = excluded.road_tax_payment_mode,
    road_tax_paid_date = excluded.road_tax_paid_date,
    road_tax_document_id = coalesce(excluded.road_tax_document_id, accounts_records.road_tax_document_id),
    road_tax_recorded_by = auth.uid(),
    road_tax_recorded_at = now(),
    status = case when accounts_records.status = 'pending' then 'road_tax_paid' else accounts_records.status end,
    updated_at = now();

  update public.bookings set revision = revision + 1, updated_at = now() where id = b.id returning * into b;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.road_tax_recorded', b.id, b.revision,
    'Kerala road tax payment challan ' || btrim(p_receipt_no) || ' recorded for Rs. ' || p_amount::text);

  insert into private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd', 'record_road_tax_payment', 'booking', b.id, 'receipt', btrim(p_receipt_no)), b.id);

  return b.id;
end $$;

alter function public.verify_bo_vahan_and_send_road_tax(uuid, uuid, integer) owner to filesdigi_commands;
revoke all on function public.verify_bo_vahan_and_send_road_tax(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.verify_bo_vahan_and_send_road_tax(uuid, uuid, integer) to authenticated;

alter function public.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) owner to filesdigi_commands;
revoke all on function public.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) from public, anon, authenticated, service_role;
grant execute on function public.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
