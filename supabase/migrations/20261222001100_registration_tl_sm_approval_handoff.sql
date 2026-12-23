-- Migration: 20261222001100_registration_tl_sm_approval_handoff.sql
-- Registration Review & Approval Handoff:
--   1. Adds Send to TL -> TL Verify (with edits & optional comments) -> Send to SM tracking columns on sales_submissions.
--   2. Allows active same-team TL to edit Registration Stage 1 & Stage 2 and upload customer_photo during TL review.
--   3. Adds atomic RPCs: send_registration_to_tl, verify_registration_tl, send_registration_to_sm.

grant create on schema public, private to filesdigi_commands;

alter table public.sales_submissions
  add column if not exists registration_sent_to_tl_at timestamptz,
  add column if not exists registration_sent_to_tl_by uuid references public.staff(id),
  add column if not exists registration_sent_to_tl_by_name text,
  add column if not exists registration_tl_verified_at timestamptz,
  add column if not exists registration_tl_verified_by uuid references public.staff(id),
  add column if not exists registration_tl_verifier_name text,
  add column if not exists registration_tl_comments text,
  add column if not exists registration_sent_to_sm_at timestamptz,
  add column if not exists registration_sent_to_sm_by uuid references public.staff(id),
  add column if not exists registration_sent_to_sm_by_name text;

create or replace function private.lock_booking_for_document(p_booking uuid, p_kind text) returns public.bookings
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
begin
  if auth.uid() is null or not private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from public.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar', 'pan') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'customer_photo' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or (m.role='TL' and m.team_id=b.team_id)
        or m.role in ('SM','Admin')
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
        or (b.state in ('sm_review', 'allocated', 'bo_review') and d.kind = 'customer_photo' and (
          (b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role = 'TL' and m.team_id = b.team_id)
          or m.role in ('SM', 'Admin')
        ))
        or (b.deleted_at is null and b.state <> 'archived' and d.kind = 'vehicle_change_letter' and ((m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id) or m.role in ('TL', 'Admin')))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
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

-- Allow active same-team TL to edit Stage 1 (without resetting TL review flags; SO re-edits reset pending review)
create or replace function public.save_registration_stage1(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  sub public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  v_fin_type text;
  v_unlocked boolean := false;
  v_cust_name text := btrim(coalesce(p_payload->>'customer_name', ''));
  v_rel_desig text := btrim(coalesce(p_payload->>'relation_designation', ''));
  v_rto text := btrim(coalesce(p_payload->>'rto_name', ''));
  v_perm_addr text := btrim(coalesce(p_payload->>'permanent_address', ''));
  v_perm_pin text := btrim(coalesce(p_payload->>'permanent_pin', ''));
  v_temp_same boolean := coalesce((p_payload->>'temporary_same_as_permanent')::boolean, false);
  v_temp_addr text := btrim(coalesce(p_payload->>'temporary_address', ''));
  v_temp_pin text := btrim(coalesce(p_payload->>'temporary_pin', ''));
  v_model text := btrim(coalesce(p_payload->>'model', ''));
  v_suffix text := btrim(coalesce(p_payload->>'suffix', ''));
  v_colour text := btrim(coalesce(p_payload->>'colour', ''));
  v_mob_aadhaar text := btrim(coalesce(p_payload->>'mobile_aadhaar', ''));
  v_mob_fastag text := btrim(coalesce(p_payload->>'mobile_fastag', ''));
  v_email text := btrim(coalesce(p_payload->>'email', ''));
  v_pan text := upper(btrim(coalesce(p_payload->>'pan_no', '')));
  v_fin_source text := lower(btrim(coalesce(p_payload->>'finance_source', 'customer')));
  v_hypo text := btrim(coalesce(p_payload->>'hypothecation', ''));
  v_ins_provider text := lower(btrim(coalesce(p_payload->>'insurance_provider', 'nippon')));
  v_ins_usage text := lower(btrim(coalesce(p_payload->>'insurance_usage', 'private')));
  v_ncb text := lower(btrim(coalesce(p_payload->>'insurance_ncb', 'no')));
  v_ncb_pct text := btrim(coalesce(p_payload->>'insurance_ncb_pct', ''));
  v_ins_sr text := btrim(coalesce(p_payload->>'insurance_special_request', ''));
  v_dl text := upper(btrim(coalesce(p_payload->>'driving_licence_no', '')));
  v_nom_name text := btrim(coalesce(p_payload->>'nominee_name', ''));
  v_nom_age text := btrim(coalesce(p_payload->>'nominee_age', ''));
  v_nom_rel text := btrim(coalesce(p_payload->>'nominee_relation', ''));
  v_del_date text := btrim(coalesce(p_payload->>'delivery_date', ''));
  v_del_time text := btrim(coalesce(p_payload->>'delivery_time', ''));
  v_photo_doc_id uuid;
  v_aadhaar_ok boolean;
  v_pan_ok boolean;
  v_stage1 jsonb;
  v_data jsonb;
  v_reg_same text;
  v_so_resets boolean := false;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage1', 'booking', p_booking, 'payload', p_payload);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from public.memberships m join public.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role in ('SM', 'Admin'))
      or (m.role='TL' and m.team_id=b.team_id)
      or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
    )
  order by case m.role when 'SM' then 1 when 'TL' then 2 when 'Admin' then 3 else 4 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from public.sales_submissions where booking_id = b.id for update;
  if not found then
    raise exception 'submission_missing' using errcode='22023';
  end if;

  v_fin_type := coalesce(sub.finance_type, '');
  if v_fin_type = 'in_house' then
    select exists(
      select 1 from public.booking_payments p
      where p.booking_id = b.id
        and p.payment_type = 'loan_disbursement'
        and p.status = 'verified'
        and p.receipt_document_id is not null
    ) into v_unlocked;
  else
    select exists(
      select 1 from public.booking_payments p
      where p.booking_id = b.id
        and p.payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
        and p.status = 'verified'
        and p.receipt_document_id is not null
    ) into v_unlocked;
  end if;
  if not v_unlocked then
    raise exception 'registration_payment_required' using errcode='22023';
  end if;

  select exists(select 1 from public.booking_documents d where d.booking_id=b.id and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from public.booking_documents d where d.booking_id=b.id and d.kind='pan' and d.status='ready') into v_pan_ok;
  select d.id into v_photo_doc_id
  from public.booking_documents d
  where d.booking_id=b.id and d.kind='customer_photo' and d.status='ready'
  order by d.version desc
  limit 1;

  if not v_aadhaar_ok or not v_pan_ok or v_photo_doc_id is null then
    raise exception 'mandatory_registration_docs_missing' using errcode='22023';
  end if;

  if v_temp_same then
    v_temp_addr := v_perm_addr;
    v_temp_pin := v_perm_pin;
  end if;

  if v_cust_name = '' or v_rto = '' or v_perm_addr = '' or v_perm_pin !~ '^\d{6}$' then
    raise exception 'registration_identity_required' using errcode='22023';
  end if;
  if v_temp_pin <> '' and v_temp_pin !~ '^\d{6}$' then
    raise exception 'invalid_temp_pin' using errcode='22023';
  end if;
  if v_mob_aadhaar = '' or v_email = '' or v_pan = '' then
    raise exception 'contact_pan_required' using errcode='22023';
  end if;
  if v_fin_source not in ('dlr_dsa', 'customer') then
    raise exception 'invalid_finance_source' using errcode='22023';
  end if;
  if v_ins_provider not in ('nippon', 'direct') or v_ins_usage not in ('private', 'taxi') or v_ncb not in ('yes', 'no') then
    raise exception 'invalid_insurance_selection' using errcode='22023';
  end if;
  if v_nom_name = '' or v_nom_rel = '' then
    raise exception 'nominee_required' using errcode='22023';
  end if;
  if v_del_date !~ '^\d{4}-\d{2}-\d{2}$' or v_del_time = '' then
    raise exception 'delivery_datetime_required' using errcode='22023';
  end if;
  perform v_del_date::date;

  if v_model = '' then v_model := coalesce(b.data->>'model', ''); end if;
  if v_suffix = '' then v_suffix := coalesce(b.data->>'suffix_1', ''); end if;
  if v_colour = '' then v_colour := coalesce(b.data->>'colour_1', ''); end if;

  select display_name into actor_name from public.staff where id = auth.uid();

  v_stage1 := jsonb_build_object(
    'customer_name', left(v_cust_name, 200),
    'relation_designation', left(v_rel_desig, 200),
    'rto_name', left(v_rto, 120),
    'permanent_address', left(v_perm_addr, 2000),
    'permanent_pin', v_perm_pin,
    'temporary_same_as_permanent', v_temp_same,
    'temporary_address', left(v_temp_addr, 2000),
    'temporary_pin', v_temp_pin,
    'model', left(v_model, 120),
    'suffix', left(v_suffix, 120),
    'colour', left(v_colour, 120),
    'mobile_aadhaar', left(v_mob_aadhaar, 30),
    'mobile_fastag', left(coalesce(nullif(v_mob_fastag, ''), v_mob_aadhaar), 30),
    'email', left(v_email, 200),
    'pan_no', left(v_pan, 20),
    'finance_source', v_fin_source,
    'hypothecation', left(v_hypo, 240),
    'insurance_provider', v_ins_provider,
    'insurance_usage', v_ins_usage,
    'insurance_ncb', v_ncb,
    'insurance_ncb_pct', left(v_ncb_pct, 10),
    'insurance_special_request', left(v_ins_sr, 300),
    'driving_licence_no', left(v_dl, 40),
    'nominee_name', left(v_nom_name, 160),
    'nominee_age', left(v_nom_age, 10),
    'nominee_relation', left(v_nom_rel, 80),
    'delivery_date', v_del_date,
    'delivery_time', left(v_del_time, 30),
    'customer_photo_document_id', v_photo_doc_id::text
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object(
    'registration_name', left(v_cust_name, 200),
    'registration_address', left(v_perm_addr, 2000),
    'registration_pin', v_perm_pin,
    'registration_model', left(v_model, 200),
    'registration_suffix', left(v_suffix, 200),
    'registration_colour', left(v_colour, 200),
    'mobile', left(v_mob_aadhaar, 200),
    'email', left(v_email, 200),
    'nominee_name', left(v_nom_name, 200),
    'nominee_relation', left(v_nom_rel, 200)
  );
  if v_hypo <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo, 200));
  end if;

  v_reg_same := case
    when coalesce(v_data->>'registration_name','') = coalesce(v_data->>'customer_name','')
      and coalesce(v_data->>'registration_address','') = coalesce(v_data->>'communication_address','')
      and coalesce(v_data->>'registration_pin','') = coalesce(v_data->>'pin','')
      and coalesce(v_data->>'registration_model','') = coalesce(v_data->>'model','')
      and coalesce(v_data->>'registration_suffix','') = coalesce(v_data->>'suffix_1','')
      and coalesce(v_data->>'registration_colour','') = coalesce(v_data->>'colour_1','')
    then 'yes' else 'no'
  end;
  v_data := v_data || jsonb_build_object('registration_same', v_reg_same);

  update public.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update public.sales_submissions set
    registration_stage1_data = v_stage1,
    registration_stage1_saved_at = v_now,
    registration_stage1_saved_by = auth.uid(),
    registration_stage1_saved_by_name = actor_name,
    tl_confirmed_delivery_date = v_del_date::date,
    registration_edited_by_sm_at = case when caller_role in ('SM', 'Admin') then v_now else registration_edited_by_sm_at end,
    registration_edited_by_sm_by = case when caller_role in ('SM', 'Admin') then auth.uid() else registration_edited_by_sm_by end,
    registration_edited_by_sm_name = case when caller_role in ('SM', 'Admin') then actor_name else registration_edited_by_sm_name end,
    registration_sent_to_tl_at = case when v_so_resets then null else registration_sent_to_tl_at end,
    registration_sent_to_tl_by = case when v_so_resets then null else registration_sent_to_tl_by end,
    registration_sent_to_tl_by_name = case when v_so_resets then null else registration_sent_to_tl_by_name end,
    registration_tl_verified_at = case when v_so_resets then null else registration_tl_verified_at end,
    registration_tl_verified_by = case when v_so_resets then null else registration_tl_verified_by end,
    registration_tl_verifier_name = case when v_so_resets then null else registration_tl_verifier_name end,
    registration_sent_to_sm_at = case when v_so_resets then null else registration_sent_to_sm_at end,
    registration_sent_to_sm_by = case when v_so_resets then null else registration_sent_to_sm_by end,
    registration_sent_to_sm_by_name = case when v_so_resets then null else registration_sent_to_sm_by_name end
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage1_saved', b.id, b.revision, v_rto || ' · Delivery ' || v_del_date || ' ' || v_del_time);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
exception
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'invalid_delivery_date' using errcode='22023';
end $$;

-- Allow active same-team TL to edit Stage 2 (without resetting TL review flags; SO re-edits reset pending review)
create or replace function public.save_registration_stage2(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  sub public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  n_ex_showroom numeric := greatest(0, coalesce((p_payload->>'ex_showroom')::numeric, 0));
  n_tcs numeric := greatest(0, coalesce((p_payload->>'tcs')::numeric, 0));
  n_insurance numeric := greatest(0, coalesce((p_payload->>'insurance')::numeric, 0));
  n_road_tax numeric := greatest(0, coalesce((p_payload->>'road_tax')::numeric, 0));
  n_ext_warranty numeric := greatest(0, coalesce((p_payload->>'extended_warranty')::numeric, 0));
  n_smiles numeric := greatest(0, coalesce((p_payload->>'smiles')::numeric, 0));
  n_rto_fees numeric := greatest(0, coalesce((p_payload->>'rto_fees')::numeric, 0));
  n_fastag numeric := greatest(0, coalesce((p_payload->>'fastag')::numeric, 0));
  n_vtd numeric := greatest(0, coalesce((p_payload->>'vtd')::numeric, 0));
  n_basic_acc numeric := greatest(0, coalesce((p_payload->>'basic_acc')::numeric, 0));
  n_temp_fee numeric := greatest(0, coalesce((p_payload->>'temp_fee')::numeric, 0));
  n_total_a numeric;
  n_discounts_e numeric := greatest(0, coalesce((p_payload->>'discounts_e')::numeric, 0));
  n_add_discount numeric := greatest(0, coalesce((p_payload->>'additional_discount')::numeric, 0));
  v_existing_cust text := lower(btrim(coalesce(p_payload->>'existing_customer', 'no')));
  v_no_of_veh text := btrim(coalesce(p_payload->>'no_of_vehicle', ''));
  v_source text := btrim(coalesce(p_payload->>'source_of_enquiry', ''));
  v_referred_by text := btrim(coalesce(p_payload->>'referred_by', ''));
  v_taxi_pvt text := btrim(coalesce(p_payload->>'taxi_pvt', ''));
  v_remarks text := btrim(coalesce(p_payload->>'other_remarks', ''));
  v_comp_items jsonb := coalesce(p_payload->'complimentary_items', '[]'::jsonb);
  v_stage2 jsonb;
  v_data jsonb;
  v_so_resets boolean := false;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage2', 'booking', p_booking, 'payload', p_payload);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from public.memberships m join public.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role in ('SM', 'Admin'))
      or (m.role='TL' and m.team_id=b.team_id)
      or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
    )
  order by case m.role when 'SM' then 1 when 'TL' then 2 when 'Admin' then 3 else 4 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from public.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null then
    raise exception 'stage1_required' using errcode='22023';
  end if;

  if n_ex_showroom <= 0 then
    raise exception 'ex_showroom_required' using errcode='22023';
  end if;
  if v_existing_cust not in ('yes', 'no') then
    v_existing_cust := 'no';
  end if;
  if jsonb_typeof(v_comp_items) <> 'array' then
    v_comp_items := '[]'::jsonb;
  end if;

  n_total_a := n_ex_showroom + n_tcs + n_insurance + n_road_tax + n_ext_warranty + n_smiles + n_rto_fees + n_fastag + n_vtd + n_basic_acc + n_temp_fee;

  select display_name into actor_name from public.staff where id = auth.uid();

  v_stage2 := jsonb_build_object(
    'ex_showroom', n_ex_showroom,
    'tcs', n_tcs,
    'insurance', n_insurance,
    'road_tax', n_road_tax,
    'extended_warranty', n_ext_warranty,
    'smiles', n_smiles,
    'rto_fees', n_rto_fees,
    'fastag', n_fastag,
    'vtd', n_vtd,
    'basic_acc', n_basic_acc,
    'temp_fee', n_temp_fee,
    'total_a', n_total_a,
    'discounts_e', n_discounts_e,
    'existing_customer', v_existing_cust,
    'no_of_vehicle', left(v_no_of_veh, 40),
    'complimentary_items', v_comp_items,
    'additional_discount', n_add_discount,
    'source_of_enquiry', left(v_source, 160),
    'referred_by', left(v_referred_by, 160),
    'taxi_pvt', left(v_taxi_pvt, 40),
    'other_remarks', left(v_remarks, 2000)
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object('existing_customer', v_existing_cust);
  if v_remarks <> '' then
    v_data := v_data || jsonb_build_object('discount_notes', left(v_remarks, 2000));
  end if;

  update public.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update public.sales_submissions set
    registration_stage2_data = v_stage2,
    registration_stage2_saved_at = v_now,
    registration_stage2_saved_by = auth.uid(),
    registration_stage2_saved_by_name = actor_name,
    approved_discount = case when caller_role in ('SM', 'Admin') and sub.discount_verified_at is not null then n_discounts_e else approved_discount end,
    registration_edited_by_sm_at = case when caller_role in ('SM', 'Admin') then v_now else registration_edited_by_sm_at end,
    registration_edited_by_sm_by = case when caller_role in ('SM', 'Admin') then auth.uid() else registration_edited_by_sm_by end,
    registration_edited_by_sm_name = case when caller_role in ('SM', 'Admin') then actor_name else registration_edited_by_sm_name end,
    registration_sent_to_tl_at = case when v_so_resets then null else registration_sent_to_tl_at end,
    registration_sent_to_tl_by = case when v_so_resets then null else registration_sent_to_tl_by end,
    registration_sent_to_tl_by_name = case when v_so_resets then null else registration_sent_to_tl_by_name end,
    registration_tl_verified_at = case when v_so_resets then null else registration_tl_verified_at end,
    registration_tl_verified_by = case when v_so_resets then null else registration_tl_verified_by end,
    registration_tl_verifier_name = case when v_so_resets then null else registration_tl_verifier_name end,
    registration_sent_to_sm_at = case when v_so_resets then null else registration_sent_to_sm_at end,
    registration_sent_to_sm_by = case when v_so_resets then null else registration_sent_to_sm_by end,
    registration_sent_to_sm_by_name = case when v_so_resets then null else registration_sent_to_sm_by_name end
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage2_saved', b.id, b.revision, 'Total (A): Rs. ' || n_total_a::text);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- Step 1 of Registration handoff: SO forwards completed Stage 1 + Stage 2 to TL
create or replace function public.send_registration_to_tl(
  p_operation uuid,
  p_booking uuid
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  sub public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'send_registration_to_tl', 'booking', p_booking);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'invalid_state' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
      or m.role='Admin'
    )
  for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from public.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null or sub.registration_stage2_saved_at is null then
    raise exception 'registration_stages_required' using errcode='22023';
  end if;

  select display_name into actor_name from public.staff where id = auth.uid();

  update public.bookings set
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update public.sales_submissions set
    registration_sent_to_tl_at = v_now,
    registration_sent_to_tl_by = auth.uid(),
    registration_sent_to_tl_by_name = actor_name,
    registration_tl_verified_at = null,
    registration_tl_verified_by = null,
    registration_tl_verifier_name = null,
    registration_sent_to_sm_at = null,
    registration_sent_to_sm_by = null,
    registration_sent_to_sm_by_name = null
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.sent_to_tl', b.id, b.revision, 'Sent Stage 1 & Stage 2 registration to Team Leader');

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- Step 2 of Registration handoff: TL verifies registration (with optional comments) and unlocks Send to SM
create or replace function public.verify_registration_tl(
  p_operation uuid,
  p_booking uuid,
  p_comments text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  sub public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_comments text := nullif(left(btrim(coalesce(p_comments, '')), 2000), '');
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'verify_registration_tl', 'booking', p_booking, 'comments', v_comments);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'invalid_state' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role='TL' and m.team_id=b.team_id)
      or m.role='Admin'
    )
  for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from public.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null or sub.registration_stage2_saved_at is null then
    raise exception 'registration_stages_required' using errcode='22023';
  end if;
  if sub.registration_sent_to_tl_at is null then
    raise exception 'registration_not_sent_to_tl' using errcode='22023';
  end if;

  select display_name into actor_name from public.staff where id = auth.uid();

  update public.bookings set
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update public.sales_submissions set
    registration_tl_verified_at = v_now,
    registration_tl_verified_by = auth.uid(),
    registration_tl_verifier_name = actor_name,
    registration_tl_comments = v_comments
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.verified_by_tl', b.id, b.revision, coalesce(v_comments, 'Registration verified by Team Leader'));

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- Step 3 of Registration handoff: TL forwards verified registration to Sales Manager
create or replace function public.send_registration_to_sm(
  p_operation uuid,
  p_booking uuid
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  sub public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'send_registration_to_sm', 'booking', p_booking);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'invalid_state' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      (m.role='TL' and m.team_id=b.team_id)
      or m.role='Admin'
    )
  for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from public.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_tl_verified_at is null then
    raise exception 'registration_tl_verification_required' using errcode='22023';
  end if;

  select display_name into actor_name from public.staff where id = auth.uid();

  update public.bookings set
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update public.sales_submissions set
    registration_sent_to_sm_at = v_now,
    registration_sent_to_sm_by = auth.uid(),
    registration_sent_to_sm_by_name = actor_name
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.sent_to_sm', b.id, b.revision, 'Verified registration sent to Sales Manager');

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function private.document_object_insert(text) owner to filesdigi_commands;
alter function public.save_registration_stage1(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function public.save_registration_stage2(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function public.send_registration_to_tl(uuid, uuid) owner to filesdigi_commands;
alter function public.verify_registration_tl(uuid, uuid, text) owner to filesdigi_commands;
alter function public.send_registration_to_sm(uuid, uuid) owner to filesdigi_commands;

revoke all on function
  public.save_registration_stage1(uuid, uuid, jsonb),
  public.save_registration_stage2(uuid, uuid, jsonb),
  public.send_registration_to_tl(uuid, uuid),
  public.verify_registration_tl(uuid, uuid, text),
  public.send_registration_to_sm(uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.save_registration_stage1(uuid, uuid, jsonb),
  public.save_registration_stage2(uuid, uuid, jsonb),
  public.send_registration_to_tl(uuid, uuid),
  public.verify_registration_tl(uuid, uuid, text),
  public.send_registration_to_sm(uuid, uuid)
to authenticated;

revoke create on schema public, private from filesdigi_commands;
notify pgrst, 'reload schema';
