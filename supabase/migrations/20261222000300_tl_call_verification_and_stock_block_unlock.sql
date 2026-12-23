-- Migration: 20261222000300_tl_call_verification_and_stock_block_unlock.sql
-- Adds TL 4-role workflow fields and atomic RPCs:
--   1. Customer call verification of SO details + KYC ('verify_tl_details')
--   2. Confirmed Likely Delivery Date (replacing/confirming SO initial likely_delivery_date)
--   3. Special Request flag (optional Yes/No + remarks)
--   4. Second Choice Model / Suffix / Colour (optional fallback vehicle preference)
--   5. Unlock Stock Block & Official TL Approval ('approve_tl_unlock_stock_block') + Excel bulk import RPC

grant create on schema public, private to filesdigi_commands;

-- 1. Allow 'likely_delivery_date' and 'model_2' in private.valid_booking_draft
create or replace function private.valid_booking_draft(p_data jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  item record;
  value text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 16000 then
    return false;
  end if;

  for item in select * from jsonb_each(p_data) loop
    if item.key <> all(array[
      'customer_code','booking_number','enquiry_number','booking_date','tl_name',
      'gst_billing','registration_type','customer_name','communication_address',
      'contact_person','mobile','email','pin','model','model_2','suffix_1','suffix_2','colour_1','colour_2',
      'interior_colour','special_request','registration_same','registration_name',
      'registration_address','registration_pin','registration_model','registration_suffix',
      'registration_colour','requested_discount','existing_customer','discount_notes',
      'purchase_mode','financier_name','nominee_name','nominee_relation','likely_delivery_date'
    ]) or jsonb_typeof(item.value) <> 'string' then
      return false;
    end if;

    value := item.value #>> '{}';
    if length(value) > (
      case
        when item.key in ('communication_address','special_request','registration_address','discount_notes') then 2000
        else 200
      end
    ) then
      return false;
    end if;
  end loop;

  if coalesce(p_data->>'gst_billing','') not in ('','yes','no')
     or coalesce(p_data->>'registration_type','') not in ('','permanent','temporary')
     or coalesce(p_data->>'existing_customer','') not in ('','yes','no')
     or coalesce(p_data->>'purchase_mode','') not in ('','cash','in_house_finance','own_finance') then
    return false;
  end if;

  if coalesce(p_data->>'booking_date','') <> '' then
    if p_data->>'booking_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    perform (p_data->>'booking_date')::date;
  end if;

  if coalesce(p_data->>'likely_delivery_date','') <> '' then
    if p_data->>'likely_delivery_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    perform (p_data->>'likely_delivery_date')::date;
  end if;

  if coalesce(p_data->>'registration_same','no') not in ('yes','no') then
    return false;
  end if;

  if p_data->>'registration_same' = 'yes' and (
    coalesce(p_data->>'registration_name','') <> coalesce(p_data->>'customer_name','') or
    coalesce(p_data->>'registration_address','') <> coalesce(p_data->>'communication_address','') or
    coalesce(p_data->>'registration_pin','') <> coalesce(p_data->>'pin','') or
    coalesce(p_data->>'registration_model','') <> coalesce(p_data->>'model','') or
    coalesce(p_data->>'registration_suffix','') <> coalesce(p_data->>'suffix_1','') or
    coalesce(p_data->>'registration_colour','') <> coalesce(p_data->>'colour_1','')
  ) then
    return false;
  end if;

  return true;
exception when datetime_field_overflow or invalid_datetime_format then
  return false;
end $$;

-- 2. Extend public.sales_submissions with TL Call Verification, Post-Call Options & Block-Unlock tracking
alter table public.sales_submissions
  add column if not exists tl_details_verified_at timestamptz,
  add column if not exists tl_details_verified_by uuid references public.staff(id),
  add column if not exists tl_confirmed_delivery_date date,
  add column if not exists tl_special_request boolean not null default false,
  add column if not exists tl_special_request_notes text,
  add column if not exists tl_second_choice_model text,
  add column if not exists tl_second_choice_suffix text,
  add column if not exists tl_second_choice_colour text,
  add column if not exists stock_block_unlocked_at timestamptz;

-- 3. Role 1 RPC: TL calls customer, verifies/corrects SO details & KYC -> unlocks post-call options
create or replace function public.verify_tl_details(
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

  if v_addr_status not in ('right', 'corrected')
     or v_aadhaar_status not in ('right', 'replaced')
     or v_pan_status not in ('right', 'replaced') then
    raise exception 'wrong_items_must_be_corrected_or_returned' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_tl_details',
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

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'tl_review' then raise exception 'invalid_state' using errcode='22023'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  v_merged := coalesce(b.data, '{}'::jsonb) || coalesce(p_data, '{}'::jsonb);
  if not private.valid_booking_draft(v_merged) then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  if exists(
    select 1 from unnest(array['aadhaar','pan']) k
    where not exists(
      select 1 from public.booking_documents d
      where d.booking_id=b.id and d.kind=k and d.status='ready'
    )
  ) then
    raise exception 'kyc_documents_required' using errcode='22023';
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

  update public.booking_documents set
    owner_snapshot = private.registration_subject(b.data)
  where booking_id = b.id and kind in ('aadhaar', 'pan') and status = 'ready';

  update public.sales_submissions set
    received_at = coalesce(received_at, now()),
    received_by = coalesce(received_by, auth.uid()),
    tl_address_status = v_addr_status,
    tl_address_notes = nullif(btrim(coalesce(p_address_notes, '')), ''),
    tl_aadhaar_status = v_aadhaar_status,
    tl_pan_status = v_pan_status,
    tl_correction_summary = nullif(btrim(coalesce(p_correction_summary, '')), ''),
    tl_checked_at = now(),
    tl_checked_by = auth.uid(),
    tl_details_verified_at = now(),
    tl_details_verified_by = auth.uid()
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.tl_details_verified', b.id, b.revision, coalesce(nullif(btrim(p_correction_summary), ''), 'Customer call & details verified'));

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 4. Keep approve_booking_tl compatible while also setting tl_details_verified_at and stock_block_unlocked_at
create or replace function public.approve_booking_tl(p_operation uuid, p_booking uuid, p_revision integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare b public.bookings; handoff public.sales_submissions; req jsonb; saved private.command_results; actor_name text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'approve_tl', 'booking', p_booking, 'revision', p_revision);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found or handoff.received_at is null then raise exception 'receipt_required' using errcode='22023'; end if;
  if handoff.tl_approved_at is not null then return b.id; end if;

  if handoff.tl_checked_at is null
     or handoff.tl_address_status is null
     or handoff.tl_aadhaar_status is null
     or handoff.tl_pan_status is null then
    raise exception 'tl_checks_required' using errcode='22023';
  end if;

  if handoff.tl_address_status = 'wrong'
     or handoff.tl_aadhaar_status = 'wrong'
     or handoff.tl_pan_status = 'wrong' then
    raise exception 'wrong_items_must_be_corrected_or_returned' using errcode='22023';
  end if;

  if exists(
    select 1 from unnest(array['aadhaar','pan']) k
    where not exists(
      select 1 from public.booking_documents d
      where d.booking_id=b.id and d.kind=k and d.status='ready'
        and d.owner_snapshot=private.registration_subject(b.data)
        and d.version=(select max(x.version) from public.booking_documents x where x.booking_id=b.id and x.kind=k and x.status='ready')
    )
  ) then
    raise exception 'kyc_documents_required' using errcode='22023';
  end if;

  update public.bookings set state='sm_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);
  update public.sales_submissions set
    tl_details_verified_at = coalesce(tl_details_verified_at, now()),
    tl_details_verified_by = coalesce(tl_details_verified_by, auth.uid()),
    tl_approved_by = auth.uid(),
    tl_approved_at = now(),
    tl_approver_name = actor_name,
    stock_block_unlocked_at = coalesce(stock_block_unlocked_at, now())
  where booking_id=b.id;
  insert into public.audit_events(branch_id, actor_id, action, target_id, revision)
    values(b.branch_id, auth.uid(), 'booking.approved_by_tl', b.id, b.revision);
  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 5. Roles 2-4 RPC: Save Delivery Date, Special Request, Second Choice -> Officially Approve TL & Unlock Stock Block
create or replace function public.approve_tl_unlock_stock_block(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_delivery_date date default null,
  p_special_request boolean default false,
  p_special_request_notes text default null,
  p_second_model text default null,
  p_second_suffix text default null,
  p_second_colour text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  handoff public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_notes text;
  v_m2 text;
  v_s2 text;
  v_c2 text;
  v_data jsonb;
  v_del_date date;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_notes := nullif(btrim(coalesce(p_special_request_notes, '')), '');
  v_m2 := nullif(btrim(coalesce(p_second_model, '')), '');
  v_s2 := nullif(btrim(coalesce(p_second_suffix, '')), '');
  v_c2 := nullif(btrim(coalesce(p_second_colour, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'approve_tl_unlock_stock_block',
    'booking', p_booking,
    'revision', p_revision,
    'delivery_date', p_delivery_date,
    'special_request', coalesce(p_special_request, false),
    'notes', v_notes,
    'm2', v_m2,
    's2', v_s2,
    'c2', v_c2
  );
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found or handoff.received_at is null or handoff.tl_details_verified_at is null then
    raise exception 'tl_details_verification_required' using errcode='22023';
  end if;

  if handoff.tl_address_status in ('wrong') or handoff.tl_aadhaar_status in ('wrong') or handoff.tl_pan_status in ('wrong') then
    raise exception 'wrong_items_must_be_corrected_or_returned' using errcode='22023';
  end if;

  if exists(
    select 1 from unnest(array['aadhaar','pan']) k
    where not exists(
      select 1 from public.booking_documents d
      where d.booking_id=b.id and d.kind=k and d.status='ready'
        and d.owner_snapshot=private.registration_subject(b.data)
        and d.version=(select max(x.version) from public.booking_documents x where x.booking_id=b.id and x.kind=k and x.status='ready')
    )
  ) then
    raise exception 'kyc_documents_required' using errcode='22023';
  end if;

  v_del_date := coalesce(
    p_delivery_date,
    nullif(b.data->>'likely_delivery_date', '')::date
  );

  v_data := b.data;
  if v_del_date is not null then
    v_data := v_data || jsonb_build_object('likely_delivery_date', to_char(v_del_date, 'YYYY-MM-DD'));
  end if;
  if p_special_request then
    v_data := v_data || jsonb_build_object('special_request', coalesce(v_notes, 'Yes'));
  end if;
  if v_m2 is not null then v_data := v_data || jsonb_build_object('model_2', v_m2); end if;
  if v_s2 is not null then v_data := v_data || jsonb_build_object('suffix_2', v_s2); end if;
  if v_c2 is not null then v_data := v_data || jsonb_build_object('colour_2', v_c2); end if;

  if not private.valid_booking_draft(v_data) then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  select display_name into actor_name from public.staff where id=auth.uid();

  update public.bookings set
    data = v_data,
    state = 'sm_review',
    revision = revision + 1,
    updated_at = now()
  where id = b.id
  returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update public.sales_submissions set
    tl_confirmed_delivery_date = v_del_date,
    tl_special_request = coalesce(p_special_request, false),
    tl_special_request_notes = v_notes,
    tl_second_choice_model = v_m2,
    tl_second_choice_suffix = v_s2,
    tl_second_choice_colour = v_c2,
    tl_approved_by = auth.uid(),
    tl_approved_at = now(),
    tl_approver_name = actor_name,
    stock_block_unlocked_at = now()
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(
      b.branch_id,
      auth.uid(),
      'booking.tl_approved_block_unlocked',
      b.id,
      b.revision,
      coalesce('Delivery: ' || to_char(v_del_date, 'YYYY-MM-DD'), 'TL verified & Stock Block unlocked')
    );

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 6. Reset TL details/verification/unlock flags on TL Return or SM Return so flow remains clean
create or replace function public.return_booking_tl(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  handoff public.sales_submissions;
  req jsonb;
  saved private.command_results;
  v_reason text;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) < 3 or length(v_reason) > 500 then
    raise exception 'reason_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','return_tl','booking',p_booking,'revision',p_revision,'reason',v_reason);

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found then raise exception 'submission_required' using errcode='22023'; end if;

  update public.bookings set state='draft', revision=revision+1, updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update public.sales_submissions set
    tl_approved_at = null,
    tl_approved_by = null,
    tl_approver_name = null,
    tl_checked_at = null,
    tl_checked_by = null,
    tl_details_verified_at = null,
    tl_details_verified_by = null,
    stock_block_unlocked_at = null,
    tl_address_status = null,
    tl_aadhaar_status = null,
    tl_pan_status = null,
    tl_correction_summary = v_reason
  where booking_id=b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.returned_by_tl', b.id, b.revision, v_reason);
  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 7. Excel Bulk Import RPC: updates TL Call Preferences (Delivery Date, Special Request, 2nd Choice) by Order ID
create or replace function public.bulk_update_tl_from_excel(
  p_operation uuid,
  p_rows jsonb
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  tl_scope public.memberships;
  req jsonb;
  saved private.command_results;
  elem jsonb;
  v_norm_order text;
  b public.bookings;
  sub public.sales_submissions;
  v_del_date date;
  v_spec boolean;
  v_spec_notes text;
  v_m2 text;
  v_s2 text;
  v_c2 text;
  v_updated integer := 0;
  v_skipped integer := 0;
  v_data jsonb;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into tl_scope from public.memberships
  where staff_id = auth.uid() and role in ('TL', 'Admin') and active
  limit 1;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'bulk_update_tl_from_excel', 'rows', p_rows);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    return jsonb_build_object('updated', v_updated, 'cached', true, 'result_id', saved.result);
  end if;

  for elem in select * from jsonb_array_elements(p_rows) loop
    v_norm_order := upper(regexp_replace(btrim(coalesce(elem->>'order_id', '')), '\s+', '', 'g'));
    if v_norm_order = '' then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    select * into b from public.bookings bk
    where bk.branch_id = tl_scope.branch_id
      and (tl_scope.role = 'Admin' or tl_scope.team_id is null or bk.team_id = tl_scope.team_id)
      and bk.deleted_at is null
      and bk.state <> 'archived'
      and upper(regexp_replace(btrim(coalesce(bk.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order
    limit 1
    for update;

    if not found then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    v_del_date := case
      when nullif(btrim(coalesce(elem->>'delivery_date', '')), '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      then (btrim(elem->>'delivery_date'))::date
      else null
    end;
    v_spec := case
      when lower(btrim(coalesce(elem->>'special_request', ''))) in ('yes', 'true', '1', 'y') then true
      when lower(btrim(coalesce(elem->>'special_request', ''))) in ('no', 'false', '0', 'n') then false
      else null
    end;
    v_spec_notes := nullif(btrim(coalesce(elem->>'special_request_notes', '')), '');
    v_m2 := nullif(btrim(coalesce(elem->>'second_model', '')), '');
    v_s2 := nullif(btrim(coalesce(elem->>'second_suffix', '')), '');
    v_c2 := nullif(btrim(coalesce(elem->>'second_colour', '')), '');

    v_data := b.data;
    if v_del_date is not null then
      v_data := v_data || jsonb_build_object('likely_delivery_date', to_char(v_del_date, 'YYYY-MM-DD'));
    end if;
    if v_m2 is not null then v_data := v_data || jsonb_build_object('model_2', v_m2); end if;
    if v_s2 is not null then v_data := v_data || jsonb_build_object('suffix_2', v_s2); end if;
    if v_c2 is not null then v_data := v_data || jsonb_build_object('colour_2', v_c2); end if;
    if v_spec is true then
      v_data := v_data || jsonb_build_object('special_request', coalesce(v_spec_notes, 'Yes'));
    end if;

    if private.valid_booking_draft(v_data) then
      update public.bookings set data = v_data, updated_at = now() where id = b.id;
    end if;

    select * into sub from public.sales_submissions where booking_id = b.id for update;
    if not found then
      insert into public.sales_submissions(booking_id, file_revision, sent_by)
      values(b.id, b.revision, coalesce(b.so_id, auth.uid()))
      on conflict (booking_id) do nothing;
    end if;

    update public.sales_submissions set
      tl_confirmed_delivery_date = coalesce(v_del_date, tl_confirmed_delivery_date),
      tl_special_request = coalesce(v_spec, tl_special_request),
      tl_special_request_notes = coalesce(v_spec_notes, tl_special_request_notes),
      tl_second_choice_model = coalesce(v_m2, tl_second_choice_model),
      tl_second_choice_suffix = coalesce(v_s2, tl_second_choice_suffix),
      tl_second_choice_colour = coalesce(v_c2, tl_second_choice_colour)
    where booking_id = b.id;

    v_updated := v_updated + 1;
  end loop;

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
    values(tl_scope.branch_id, auth.uid(), 'tl.excel_import', tl_scope.branch_id, 'Updated ' || v_updated::text || ' bookings, skipped ' || v_skipped::text);

  insert into private.command_results values(auth.uid(), p_operation, req, tl_scope.branch_id);
  return jsonb_build_object('updated', v_updated, 'skipped', v_skipped);
end $$;

alter function private.valid_booking_draft(jsonb) owner to filesdigi_commands;
alter function public.verify_tl_details(uuid, uuid, integer, jsonb, text, text, text, text, text) owner to filesdigi_commands;
alter function public.approve_booking_tl(uuid, uuid, integer) owner to filesdigi_commands;
alter function public.approve_tl_unlock_stock_block(uuid, uuid, integer, date, boolean, text, text, text, text) owner to filesdigi_commands;
alter function public.return_booking_tl(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function public.bulk_update_tl_from_excel(uuid, jsonb) owner to filesdigi_commands;

revoke all on function
  public.verify_tl_details(uuid, uuid, integer, jsonb, text, text, text, text, text),
  public.approve_tl_unlock_stock_block(uuid, uuid, integer, date, boolean, text, text, text, text),
  public.bulk_update_tl_from_excel(uuid, jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  public.verify_tl_details(uuid, uuid, integer, jsonb, text, text, text, text, text),
  public.approve_tl_unlock_stock_block(uuid, uuid, integer, date, boolean, text, text, text, text),
  public.bulk_update_tl_from_excel(uuid, jsonb)
to authenticated;

revoke create on schema public, private from filesdigi_commands;
