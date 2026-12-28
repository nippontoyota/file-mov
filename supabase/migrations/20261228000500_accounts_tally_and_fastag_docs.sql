-- Migration: 20261228000500_accounts_tally_and_fastag_docs.sql
-- Adds Tally voucher/entry tracking and FASTag document upload & portal reference fields
-- on accounts_records, with backward-compatible updates to record_vehicle_invoice and record_fastag_issuance.

alter table public.accounts_records
  add column if not exists tally_voucher_no text check(tally_voucher_no is null or length(tally_voucher_no) between 1 and 64),
  add column if not exists tally_entry_date date,
  add column if not exists tally_narration text check(tally_narration is null or length(tally_narration) <= 500),
  add column if not exists fastag_document_id uuid references public.booking_documents(id) on delete set null,
  add column if not exists fastag_mobile text check(fastag_mobile is null or length(fastag_mobile) between 1 and 32),
  add column if not exists fastag_portal_ref text check(fastag_portal_ref is null or length(fastag_portal_ref) between 1 and 64),
  add column if not exists fastag_remarks text check(fastag_remarks is null or length(fastag_remarks) <= 500);

grant create on schema public, private to filesdigi_commands;

drop function if exists public.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid);

create or replace function public.record_vehicle_invoice(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_invoice_number text,
  p_invoice_date date,
  p_ex_showroom numeric,
  p_total_amount numeric,
  p_tcs numeric default 0,
  p_document_id uuid default null,
  p_tally_voucher_no text default null,
  p_tally_entry_date date default null,
  p_tally_narration text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  v_branch uuid;
  v_voucher text := nullif(btrim(coalesce(p_tally_voucher_no, '')), '');
  v_narration text := nullif(btrim(coalesce(p_tally_narration, '')), '');
  v_entry_date date := coalesce(p_tally_entry_date, p_invoice_date);
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  if exists (select 1 from private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    select result into b.id from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
    raise exception 'accounts_not_dispatched' using errcode='42501';
  end if;

  -- Rule D-16 invariant check: Motor insurance must precede vehicle commercial invoicing
  if not exists (select 1 from public.insurance_policies ip where ip.booking_id=b.id and ip.status='issued')
     and not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.insurance_completed_at is not null) then
    raise exception 'Rule D-16 violation: Motor insurance policy must be issued before generating commercial vehicle tax invoice' using errcode='22023';
  end if;

  if p_invoice_number is null or length(btrim(p_invoice_number)) = 0 or length(btrim(p_invoice_number)) > 64 then
    raise exception 'missing_invoice_number' using errcode='22023';
  end if;
  if p_invoice_date is null then
    raise exception 'missing_invoice_date' using errcode='22023';
  end if;
  if p_ex_showroom is null or p_ex_showroom <= 0 then
    raise exception 'invalid_ex_showroom_amount' using errcode='22023';
  end if;
  if p_total_amount is null or p_total_amount <= 0 then
    raise exception 'invalid_total_invoice_amount' using errcode='22023';
  end if;
  if v_voucher is not null and length(v_voucher) > 64 then
    raise exception 'invalid_tally_voucher_no' using errcode='22023';
  end if;
  if v_narration is not null and length(v_narration) > 500 then
    raise exception 'invalid_tally_narration' using errcode='22023';
  end if;

  if p_document_id is not null then
    perform 1 from public.booking_documents
      where id=p_document_id and booking_id=b.id and kind='vehicle_invoice' and status in ('ready', 'finalized');
    if not found then raise exception 'invalid_invoice_document' using errcode='22023'; end if;
  end if;

  insert into public.accounts_records(
    booking_id, branch_id,
    invoice_number, invoice_date, ex_showroom_amount, tcs_amount, total_invoice_amount,
    tally_voucher_no, tally_entry_date, tally_narration,
    invoice_document_id, invoiced_by, invoiced_at, status, updated_at
  ) values (
    b.id, v_branch,
    btrim(p_invoice_number), p_invoice_date, p_ex_showroom, coalesce(p_tcs, 0), p_total_amount,
    v_voucher, case when v_voucher is not null then v_entry_date else p_tally_entry_date end, v_narration,
    p_document_id, auth.uid(), now(), 'invoiced', now()
  )
  on conflict (booking_id) do update set
    invoice_number=excluded.invoice_number,
    invoice_date=excluded.invoice_date,
    ex_showroom_amount=excluded.ex_showroom_amount,
    tcs_amount=excluded.tcs_amount,
    total_invoice_amount=excluded.total_invoice_amount,
    tally_voucher_no=coalesce(excluded.tally_voucher_no, accounts_records.tally_voucher_no),
    tally_entry_date=coalesce(excluded.tally_entry_date, accounts_records.tally_entry_date),
    tally_narration=coalesce(excluded.tally_narration, accounts_records.tally_narration),
    invoice_document_id=coalesce(excluded.invoice_document_id, accounts_records.invoice_document_id),
    invoiced_by=auth.uid(),
    invoiced_at=now(),
    status=case when accounts_records.status='pending' then 'invoiced' else accounts_records.status end,
    updated_at=now();

  update public.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.invoice_recorded', b.id, b.revision,
    'Tally & Tax Invoice ' || btrim(p_invoice_number)
    || coalesce(' (Tally #' || v_voucher || ')', '')
    || ' recorded for Rs. ' || p_total_amount::text);

  insert into private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_vehicle_invoice','booking',b.id,'invoice',btrim(p_invoice_number),'voucher',coalesce(v_voucher,'')), b.id);

  return b.id;
end $$;

drop function if exists public.record_fastag_issuance(uuid, uuid, integer, text, text, numeric, numeric);

create or replace function public.record_fastag_issuance(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_fastag_tag_id text,
  p_fastag_bank text,
  p_security_deposit numeric default 200,
  p_wallet_balance numeric default 300,
  p_document_id uuid default null,
  p_fastag_mobile text default null,
  p_portal_ref text default null,
  p_remarks text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  v_branch uuid;
  v_mobile text := nullif(btrim(coalesce(p_fastag_mobile, '')), '');
  v_portal_ref text := nullif(btrim(coalesce(p_portal_ref, '')), '');
  v_remarks text := nullif(btrim(coalesce(p_remarks, '')), '');
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  if exists (select 1 from private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    select result into b.id from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
    raise exception 'accounts_not_dispatched' using errcode='42501';
  end if;

  if p_fastag_tag_id is null or length(btrim(p_fastag_tag_id)) = 0 or length(btrim(p_fastag_tag_id)) > 64 then
    raise exception 'missing_fastag_id' using errcode='22023';
  end if;
  if p_fastag_bank is null or length(btrim(p_fastag_bank)) = 0 or length(btrim(p_fastag_bank)) > 64 then
    raise exception 'missing_fastag_bank' using errcode='22023';
  end if;
  if v_mobile is not null and length(v_mobile) > 32 then
    raise exception 'invalid_fastag_mobile' using errcode='22023';
  end if;
  if v_portal_ref is not null and length(v_portal_ref) > 64 then
    raise exception 'invalid_fastag_portal_ref' using errcode='22023';
  end if;
  if v_remarks is not null and length(v_remarks) > 500 then
    raise exception 'invalid_fastag_remarks' using errcode='22023';
  end if;

  if p_document_id is not null then
    perform 1 from public.booking_documents
      where id=p_document_id and booking_id=b.id and kind='fastag_document' and status in ('ready', 'finalized');
    if not found then raise exception 'invalid_fastag_document' using errcode='22023'; end if;
  end if;

  insert into public.accounts_records(
    booking_id, branch_id,
    fastag_tag_id, fastag_bank, fastag_security_deposit, fastag_wallet_balance,
    fastag_mobile, fastag_portal_ref, fastag_remarks, fastag_document_id,
    fastag_issued_by, fastag_issued_at, fastag_handover_status, status, updated_at
  ) values (
    b.id, v_branch,
    btrim(p_fastag_tag_id), btrim(p_fastag_bank), coalesce(p_security_deposit, 200), coalesce(p_wallet_balance, 300),
    v_mobile, v_portal_ref, v_remarks, p_document_id,
    auth.uid(), now(), 'pending_handover', 'fastag_ready', now()
  )
  on conflict (booking_id) do update set
    fastag_tag_id=excluded.fastag_tag_id,
    fastag_bank=excluded.fastag_bank,
    fastag_security_deposit=excluded.fastag_security_deposit,
    fastag_wallet_balance=excluded.fastag_wallet_balance,
    fastag_mobile=coalesce(excluded.fastag_mobile, accounts_records.fastag_mobile),
    fastag_portal_ref=coalesce(excluded.fastag_portal_ref, accounts_records.fastag_portal_ref),
    fastag_remarks=coalesce(excluded.fastag_remarks, accounts_records.fastag_remarks),
    fastag_document_id=coalesce(excluded.fastag_document_id, accounts_records.fastag_document_id),
    fastag_issued_by=auth.uid(),
    fastag_issued_at=now(),
    status=case when accounts_records.status='pending' then 'fastag_ready' else accounts_records.status end,
    updated_at=now();

  update public.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.fastag_issued', b.id, b.revision,
    'FASTag issued: ' || btrim(p_fastag_tag_id) || ' (' || btrim(p_fastag_bank) || ')'
    || coalesce(' · Ref ' || v_portal_ref, ''));

  insert into private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_fastag_issuance','booking',b.id,'tag',btrim(p_fastag_tag_id)), b.id);

  return b.id;
end $$;

alter function public.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text) owner to filesdigi_commands;
revoke all on function public.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text) from public, anon, authenticated, service_role;
grant execute on function public.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text) to authenticated;

alter function public.record_fastag_issuance(uuid, uuid, integer, text, text, numeric, numeric, uuid, text, text, text) owner to filesdigi_commands;
revoke all on function public.record_fastag_issuance(uuid, uuid, integer, text, text, numeric, numeric, uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.record_fastag_issuance(uuid, uuid, integer, text, text, numeric, numeric, uuid, text, text, text) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
