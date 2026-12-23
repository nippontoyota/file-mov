-- Migration: 20261216000700_tl_counter_check_and_corrections.sql
-- Enables Team Leader (TL) to counter-check documents and addresses (Right / Wrong),
-- edit/correct customer & registration addresses or replace Aadhaar/PAN directly during tl_review,
-- and return files with structured wrong-item flags or approve forward to SM.

grant create on schema public, private to filesdigi_commands;

-- 1. Expand sales_submissions with TL Counter-Check statuses & correction notes
alter table public.sales_submissions
  add column if not exists tl_address_status text check(tl_address_status is null or tl_address_status in ('right', 'corrected', 'wrong')),
  add column if not exists tl_address_notes text,
  add column if not exists tl_aadhaar_status text check(tl_aadhaar_status is null or tl_aadhaar_status in ('right', 'replaced', 'wrong')),
  add column if not exists tl_pan_status text check(tl_pan_status is null or tl_pan_status in ('right', 'replaced', 'wrong')),
  add column if not exists tl_correction_summary text,
  add column if not exists tl_checked_at timestamptz,
  add column if not exists tl_checked_by uuid references public.staff(id);

-- 2. Allow TL (in addition to SO during draft) to replace/upload corrected Aadhaar/PAN in tl_review
create or replace function private.lock_booking_for_document(p_booking uuid, p_kind text) returns public.bookings
language plpgsql security definer set search_path='' as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if b.state = 'draft' then
      if not private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
      perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
        where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
      if not found then raise exception 'forbidden' using errcode='42501'; end if;
      select * into b from public.bookings where id=p_booking for update;
    elsif b.state = 'tl_review' then
      perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
        where m.staff_id=auth.uid() and m.branch_id=b.branch_id
          and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id)
          and m.active and s.active for share of m,s;
      if not found then raise exception 'forbidden' using errcode='42501'; end if;
      select * into b from public.bookings where id=p_booking for update;
    else
      raise exception 'forbidden' using errcode='42501';
    end if;

  elsif p_kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
          or (m.role in ('Cashier', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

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
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from public.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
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
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan'))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Accessories', 'Admin'))
        ))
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

-- 3. RPC for Team Leader to save Address / Customer / Registration corrections & Right/Wrong flags
create or replace function public.save_tl_counter_check(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_data jsonb,
  p_address_status text default 'right',
  p_address_notes text default null,
  p_aadhaar_status text default 'right',
  p_pan_status text default 'right',
  p_correction_summary text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  handoff public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_merged jsonb;
  v_addr_status text;
  v_aadhaar_status text;
  v_pan_status text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_addr_status := coalesce(nullif(btrim(p_address_status), ''), 'right');
  v_aadhaar_status := coalesce(nullif(btrim(p_aadhaar_status), ''), 'right');
  v_pan_status := coalesce(nullif(btrim(p_pan_status), ''), 'right');

  if v_addr_status not in ('right', 'corrected', 'wrong')
     or v_aadhaar_status not in ('right', 'replaced', 'wrong')
     or v_pan_status not in ('right', 'replaced', 'wrong') then
    raise exception 'invalid_check_status' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'save_tl_counter_check',
    'booking', p_booking,
    'revision', p_revision,
    'data', p_data,
    'addr', v_addr_status,
    'aadhaar', v_aadhaar_status,
    'pan', v_pan_status
  );
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;
  if b.state <> 'tl_review' then raise exception 'invalid_state' using errcode='22023'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id
      and m.role in ('TL', 'Admin') and (m.role='Admin' or m.team_id=b.team_id)
      and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  v_merged := coalesce(b.data, '{}'::jsonb) || coalesce(p_data, '{}'::jsonb);
  if not private.valid_booking_draft(v_merged) then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found then raise exception 'submission_required' using errcode='22023'; end if;

  select display_name into actor_name from public.staff where id=auth.uid();

  update public.bookings set
    data = v_merged,
    customer_id = coalesce(nullif(btrim(v_merged->>'customer_code'), ''), customer_id),
    revision = revision + 1,
    updated_at = now()
  where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  -- Preserve valid existing Aadhaar/PAN document snapshots when TL edits address/name typo
  if v_aadhaar_status in ('right', 'replaced') then
    update public.booking_documents set
      owner_snapshot = private.registration_subject(b.data)
    where booking_id = b.id and kind = 'aadhaar' and status = 'ready';
  end if;
  if v_pan_status in ('right', 'replaced') then
    update public.booking_documents set
      owner_snapshot = private.registration_subject(b.data)
    where booking_id = b.id and kind = 'pan' and status = 'ready';
  end if;

  update public.sales_submissions set
    received_at = coalesce(received_at, now()),
    received_by = coalesce(received_by, auth.uid()),
    tl_address_status = v_addr_status,
    tl_address_notes = nullif(btrim(coalesce(p_address_notes, '')), ''),
    tl_aadhaar_status = v_aadhaar_status,
    tl_pan_status = v_pan_status,
    tl_correction_summary = nullif(btrim(coalesce(p_correction_summary, '')), ''),
    tl_checked_at = now(),
    tl_checked_by = auth.uid()
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'booking.corrected_by_tl', b.id, b.revision, coalesce(nullif(btrim(p_correction_summary), ''), 'Counter-check saved (' || v_addr_status || ')'));

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 4. Update approve_booking_tl to enforce KYC readiness & zero unresolved 'wrong' flags
create or replace function public.approve_booking_tl(p_operation uuid, p_booking uuid, p_revision integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare b public.bookings; handoff public.sales_submissions; req jsonb; saved private.command_results; actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','approve_tl','booking',p_booking,'revision',p_revision);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;
  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and (m.role='Admin' or (m.team_id=b.team_id and m.role='TL')) and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from public.bookings where id=p_booking for update;
  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found or handoff.received_at is null then raise exception 'receipt_required' using errcode='22023'; end if;
  if handoff.tl_approved_at is not null then return b.id; end if;

  if coalesce(handoff.tl_address_status, 'right') = 'wrong'
     or coalesce(handoff.tl_aadhaar_status, 'right') = 'wrong'
     or coalesce(handoff.tl_pan_status, 'right') = 'wrong' then
    raise exception 'wrong_items_must_be_corrected_or_returned' using errcode='22023';
  end if;

  if not exists(select 1 from public.booking_documents where booking_id=b.id and kind='aadhaar' and status='ready')
     or not exists(select 1 from public.booking_documents where booking_id=b.id and kind='pan' and status='ready') then
    raise exception 'kyc_documents_required' using errcode='22023';
  end if;

  update public.bookings set state='sm_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);
  update public.sales_submissions set
    tl_approved_by = auth.uid(),
    tl_approved_at = now(),
    tl_approver_name = actor_name,
    tl_address_status = coalesce(tl_address_status, 'right'),
    tl_aadhaar_status = coalesce(tl_aadhaar_status, 'right'),
    tl_pan_status = coalesce(tl_pan_status, 'right'),
    tl_checked_at = coalesce(tl_checked_at, now()),
    tl_checked_by = coalesce(tl_checked_by, auth.uid())
  where booking_id=b.id;
  insert into public.audit_events(branch_id, actor_id, action, target_id, revision)
    values(b.branch_id, auth.uid(), 'booking.approved_by_tl', b.id, b.revision);
  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function public.save_tl_counter_check(uuid, uuid, integer, jsonb, text, text, text, text, text) owner to filesdigi_commands;
revoke all on function public.save_tl_counter_check(uuid, uuid, integer, jsonb, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.save_tl_counter_check(uuid, uuid, integer, jsonb, text, text, text, text, text) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
