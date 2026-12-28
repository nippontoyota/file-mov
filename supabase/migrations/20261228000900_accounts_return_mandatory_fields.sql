-- Migration: 20261228000900_accounts_return_mandatory_fields.sql
-- Enforces all 6 mandatory Accounts Tally & FASTag prerequisites before returning to BO:
--   Tally flow:  Tally Number (tally_voucher_no), Tally Invoice (invoice_number), Tally Form (invoice_document_id)
--   FASTag flow: FASTag Company (fastag_bank), FASTag No. (fastag_tag_id), FASTag Receipt (fastag_document_id)
-- Also allows record_vehicle_invoice to accept null ex_showroom/total_amount when prices were not populated yet,
-- while still rejecting non-positive values when supplied.

grant create on schema public, private to filesdigi_commands;

drop function if exists public.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text);

create or replace function public.record_vehicle_invoice(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_invoice_number text,
  p_invoice_date date default current_date,
  p_ex_showroom numeric default null,
  p_total_amount numeric default null,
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
  v_inv_date date := coalesce(p_invoice_date, current_date);
  v_entry_date date := coalesce(p_tally_entry_date, v_inv_date);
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
  if p_ex_showroom is not null and p_ex_showroom <= 0 then
    raise exception 'invalid_ex_showroom_amount' using errcode='22023';
  end if;
  if p_total_amount is not null and p_total_amount <= 0 then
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
    btrim(p_invoice_number), v_inv_date, p_ex_showroom, coalesce(p_tcs, 0), p_total_amount,
    v_voucher, case when v_voucher is not null then v_entry_date else p_tally_entry_date end, v_narration,
    p_document_id, auth.uid(), now(), 'invoiced', now()
  )
  on conflict (booking_id) do update set
    invoice_number=excluded.invoice_number,
    invoice_date=excluded.invoice_date,
    ex_showroom_amount=coalesce(excluded.ex_showroom_amount, accounts_records.ex_showroom_amount),
    tcs_amount=coalesce(excluded.tcs_amount, accounts_records.tcs_amount),
    total_invoice_amount=coalesce(excluded.total_invoice_amount, accounts_records.total_invoice_amount),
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
    || coalesce(' recorded for Rs. ' || p_total_amount::text, ' recorded'));

  insert into private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_vehicle_invoice','booking',b.id,'invoice',btrim(p_invoice_number),'voucher',coalesce(v_voucher,'')), b.id);

  return b.id;
end $$;

create or replace function public.return_accounts_tally_fastag_to_bo(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  v_rec public.accounts_records;
  actor_name text;
  v_now timestamptz := now();
  v_req jsonb;
  v_saved private.command_results;
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'return_accounts_tally_fastag_to_bo',
    'booking', p_booking,
    'revision', p_revision
  );
  select * into v_saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into prep from public.bo_preparations where booking_id=b.id for update;
  if not found or prep.accounts_dispatched_at is null then
    raise exception 'accounts_not_dispatched' using errcode='42501';
  end if;

  select * into v_rec from public.accounts_records where booking_id=b.id;
  if not found or nullif(btrim(coalesce(v_rec.tally_voucher_no, '')), '') is null then
    raise exception 'tally_number_missing' using errcode='22023';
  end if;
  if nullif(btrim(coalesce(v_rec.invoice_number, '')), '') is null then
    raise exception 'tally_invoice_missing' using errcode='22023';
  end if;
  if v_rec.invoice_document_id is null then
    raise exception 'tally_document_missing' using errcode='22023';
  end if;
  if nullif(btrim(coalesce(v_rec.fastag_bank, '')), '') is null then
    raise exception 'fastag_company_missing' using errcode='22023';
  end if;
  if nullif(btrim(coalesce(v_rec.fastag_tag_id, '')), '') is null then
    raise exception 'fastag_missing' using errcode='22023';
  end if;
  if v_rec.fastag_document_id is null then
    raise exception 'fastag_document_missing' using errcode='22023';
  end if;

  update public.bo_preparations set
    accounts_returned_at = coalesce(accounts_returned_at, v_now),
    accounts_returned_by = coalesce(accounts_returned_by, auth.uid()),
    updated_at = v_now
  where booking_id = b.id;

  update public.bookings set
    state = case when state = 'allocated' then 'bo_review' else state end,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id
  returning * into b;

  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'accounts.returned_to_bo',
    b.id,
    b.revision,
    'Accounts returned Tally (' || btrim(v_rec.tally_voucher_no) || ' · Inv ' || btrim(v_rec.invoice_number) || ') and FASTag (' || btrim(v_rec.fastag_bank) || ' · ' || btrim(v_rec.fastag_tag_id) || ') to Back Office'
  );

  insert into private.command_results values(auth.uid(), p_operation, v_req, b.id);

  return b.id;
end $$;

alter function public.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text) owner to filesdigi_commands;
revoke all on function public.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text) from public, anon, authenticated, service_role;
grant execute on function public.record_vehicle_invoice(uuid, uuid, integer, text, date, numeric, numeric, numeric, uuid, text, date, text) to authenticated;

alter function public.return_accounts_tally_fastag_to_bo(uuid, uuid, integer) owner to filesdigi_commands;
revoke all on function public.return_accounts_tally_fastag_to_bo(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.return_accounts_tally_fastag_to_bo(uuid, uuid, integer) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
