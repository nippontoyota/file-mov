-- Migration: 20261229000400_bo_temp_reg_certificate_gate.sql
-- Temporary Registration Certificate upload gate:
-- 1. Adds 'temp_registration_certificate' to booking_documents allowed kinds and BO/Admin upload rules.
-- 2. Adds temp_cert_document_id column to bo_preparations.
-- 3. Updates record_road_tax_payment so paying Road Tax NO LONGER auto-completes Temporary Registration.
-- 4. Adds complete_temp_registration RPC requiring Road Tax paid + uploaded 'temp_registration_certificate'.

alter table public.booking_documents
  drop constraint if exists booking_documents_kind_check;

alter table public.booking_documents
  add constraint booking_documents_kind_check check (
    kind = any (array[
      'aadhaar'::text, 'pan'::text, 'customer_photo'::text,
      'driving_licence'::text, 'passport'::text, 'voter_id'::text, 'address_proof'::text, 'gst_certificate'::text,
      'form20'::text, 'form21'::text, 'form22'::text, 'form34'::text,
      'sale_letter'::text, 'disclaimer'::text, 'vahan_ack'::text, 'temp_registration_certificate'::text,
      'payment_receipt'::text, 'cashier_receipt'::text,
      'vehicle_change_letter'::text,
      'insurance_policy'::text, 'vehicle_invoice'::text, 'road_tax_receipt'::text,
      'fastag_document'::text, 'accessories_bill'::text, 'rto_rc_copy'::text,
      'gate_pass'::text, 'delivery_acknowledgment'::text
    ])
  );

alter table public.bo_preparations
  add column if not exists temp_cert_document_id uuid references public.booking_documents(id);

grant create on schema public, private to filesdigi_commands;

create or replace function private.lock_booking_for_document(p_booking uuid, p_kind text) returns public.bookings
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
begin
  if auth.uid() is null or not private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from public.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar', 'pan', 'passport', 'voter_id', 'address_proof', 'gst_certificate') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'driving_licence' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
        or (b.state in ('sm_review', 'allocated', 'bo_review') and (
          (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
          or (m.role='TL' and m.team_id=b.team_id)
          or m.role in ('BO', 'Admin')
        ))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'customer_photo' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or (m.role='TL' and m.team_id=b.team_id)
        or m.role in ('BO', 'Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state not in ('sm_review', 'allocated', 'bo_review') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or m.role in ('TL','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','sale_letter','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'temp_registration_certificate' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'sm_review', 'allocated', 'bo_review'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'insurance_policy' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.insurance_completed_at is not null) then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
    end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.booking_documents d
    join public.bookings b on b.id = d.booking_id
    join public.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan','driving_licence','passport','voter_id','address_proof','gst_certificate'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan','driving_licence','passport','voter_id','address_proof','gst_certificate'))
        or (b.state in ('sm_review', 'allocated', 'bo_review') and d.kind in ('customer_photo', 'driving_licence') and (
          (b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role = 'TL' and m.team_id = b.team_id)
          or m.role in ('BO', 'Admin')
        ))
        or (b.deleted_at is null and b.state <> 'archived' and d.kind = 'vehicle_change_letter' and ((m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id) or m.role in ('TL', 'Admin')))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','sale_letter','disclaimer','vahan_ack','rto_rc_copy'))
        or (b.deleted_at is null and b.state <> 'archived' and m.role in ('BO','Admin') and d.kind = 'temp_registration_certificate')
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'sm_review', 'allocated', 'bo_review') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'cashier_receipt' and b.deleted_at is null and b.state <> 'archived' and m.role in ('Cashier', 'Admin'))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

-- Accounts records Road Tax payment & returns challan to BO.
-- Neither Temporary nor Permanent registration is completed here:
-- Temporary waits for BO to upload the Temporary Registration Certificate (complete_temp_registration).
-- Permanent waits for BO to allocate the vehicle number plate (record_rto_registration).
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

  update public.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.road_tax_recorded', b.id, b.revision,
    'Kerala road tax payment challan ' || btrim(p_receipt_no) || ' recorded for Rs. ' || p_amount::text);

  insert into private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd', 'record_road_tax_payment', 'booking', b.id, 'receipt', btrim(p_receipt_no)), b.id);

  return b.id;
end $$;

-- BO completes Temporary Registration ONLY after uploading Temporary Registration Certificate
-- (and after Accounts has paid Road Tax).
create or replace function public.complete_temp_registration(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_document_id uuid,
  p_temp_reg_no text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  acc public.accounts_records;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_temp_reg_no text := upper(btrim(coalesce(p_temp_reg_no, '')));
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if length(v_temp_reg_no) > 64 then
    raise exception 'invalid_temp_registration_no' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'complete_temp_registration',
    'booking', p_booking,
    'revision', p_revision,
    'document_id', p_document_id,
    'temp_reg_no', v_temp_reg_no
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

  if b.state = 'archived' then raise exception 'forbidden' using errcode = '42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;

  if coalesce(b.data->>'registration_type', '') <> 'temporary' then
    raise exception 'temp_registration_required' using errcode = '22023';
  end if;

  select * into acc from public.accounts_records where booking_id = b.id;
  if not found or btrim(coalesce(acc.road_tax_receipt_no, '')) = '' then
    raise exception 'road_tax_payment_required' using errcode = '22023';
  end if;

  if p_document_id is null then
    raise exception 'temp_reg_certificate_required' using errcode = '22023';
  end if;
  perform 1 from public.booking_documents d
    where d.id = p_document_id
      and d.booking_id = b.id
      and d.kind = 'temp_registration_certificate'
      and d.status in ('ready', 'finalized');
  if not found then
    raise exception 'temp_reg_certificate_required' using errcode = '22023';
  end if;

  insert into public.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from public.bo_preparations where booking_id = b.id for update;

  update public.bo_preparations set
    temp_cert_document_id = p_document_id,
    rto_registration_no = coalesce(nullif(v_temp_reg_no, ''), rto_registration_no),
    rto_registration_date = coalesce(rto_registration_date, acc.road_tax_paid_date, current_date),
    rc_status = 'temporary_completed',
    rto_completed_at = coalesce(rto_completed_at, v_now),
    rto_completed_by = coalesce(rto_completed_by, auth.uid()),
    reg_completed_at = v_now,
    reg_completed_by = auth.uid(),
    reg_completion_mode = 'temporary',
    updated_at = v_now
  where booking_id = b.id;

  update public.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  select display_name into actor_name from public.staff where id = auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'rto.temporary_registration_completed',
    b.id,
    b.revision,
    'Temporary registration completed with certificate doc ' || p_document_id::text ||
      case when v_temp_reg_no <> '' then ' (' || v_temp_reg_no || ')' else '' end
  );

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function private.document_object_insert(text) owner to filesdigi_commands;
alter function public.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) owner to filesdigi_commands;
alter function public.complete_temp_registration(uuid, uuid, integer, uuid, text) owner to filesdigi_commands;

revoke all on function private.lock_booking_for_document(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.document_object_insert(text) from public, anon, authenticated, service_role;
grant execute on function private.document_object_insert(text) to authenticated;

revoke all on function public.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) from public, anon, authenticated, service_role;
grant execute on function public.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) to authenticated;

revoke all on function public.complete_temp_registration(uuid, uuid, integer, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.complete_temp_registration(uuid, uuid, integer, uuid, text) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
