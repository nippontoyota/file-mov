-- Migration: 20261223000300_registration_strict_completeness_and_so_tl_gate.sql
-- Unifies mandatory KYC + Stage 1 + Stage 2 (basic costs, discounts, ledger) completeness
-- across save_registration_stage2, send_registration_to_tl, verify_registration_tl, and send_registration_to_sm.

grant create on schema public, private to filesdigi_commands;

create or replace function private.registration_missing_fields(
  p_booking uuid,
  p_sub public.sales_submissions
) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  s1 jsonb := coalesce(p_sub.registration_stage1_data, '{}'::jsonb);
  s2 jsonb := coalesce(p_sub.registration_stage2_data, '{}'::jsonb);
  v_missing text[] := array[]::text[];
  v_aadhaar_ok boolean := false;
  v_pan_ok boolean := false;
  v_photo_ok boolean := false;
begin
  select exists(select 1 from public.booking_documents d where d.booking_id=p_booking and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from public.booking_documents d where d.booking_id=p_booking and d.kind='pan' and d.status='ready') into v_pan_ok;
  select exists(select 1 from public.booking_documents d where d.booking_id=p_booking and d.kind='customer_photo' and d.status='ready') into v_photo_ok;

  if not v_aadhaar_ok then v_missing := array_append(v_missing, 'Aadhaar Card'); end if;
  if not v_pan_ok then v_missing := array_append(v_missing, 'PAN Card'); end if;
  if not v_photo_ok then v_missing := array_append(v_missing, 'Customer Photo'); end if;

  if btrim(coalesce(s1->>'customer_name','')) = '' then v_missing := array_append(v_missing, 'Customer Name'); end if;
  if btrim(coalesce(s1->>'relation_designation','')) = '' then v_missing := array_append(v_missing, 'S/o - D/o - W/o - Designation'); end if;
  if btrim(coalesce(s1->>'rto_name','')) = '' then v_missing := array_append(v_missing, 'RTO Name'); end if;
  if btrim(coalesce(s1->>'permanent_address','')) = '' then v_missing := array_append(v_missing, 'Permanent Address'); end if;
  if btrim(coalesce(s1->>'permanent_pin','')) !~ '^\d{6}$' then v_missing := array_append(v_missing, 'Permanent PIN'); end if;
  if btrim(coalesce(s1->>'temporary_address','')) = '' then v_missing := array_append(v_missing, 'Temporary Address'); end if;
  if btrim(coalesce(s1->>'temporary_pin','')) !~ '^\d{6}$' then v_missing := array_append(v_missing, 'Temporary PIN'); end if;
  if btrim(coalesce(s1->>'model','')) = '' then v_missing := array_append(v_missing, 'Model'); end if;
  if btrim(coalesce(s1->>'suffix','')) = '' then v_missing := array_append(v_missing, 'Suffix'); end if;
  if btrim(coalesce(s1->>'colour','')) = '' then v_missing := array_append(v_missing, 'Colour'); end if;
  if btrim(coalesce(s1->>'mobile_aadhaar','')) = '' then v_missing := array_append(v_missing, 'Mobile No. (Aadhaar)'); end if;
  if btrim(coalesce(s1->>'mobile_fastag','')) = '' then v_missing := array_append(v_missing, 'Mobile No. (FASTag)'); end if;
  if btrim(coalesce(s1->>'email','')) = '' then v_missing := array_append(v_missing, 'E-mail'); end if;
  if btrim(coalesce(s1->>'pan_no','')) = '' then v_missing := array_append(v_missing, 'PAN No.'); end if;
  if btrim(coalesce(s1->>'finance_source','')) not in ('dlr_dsa','customer') then v_missing := array_append(v_missing, 'Finance Source'); end if;
  if btrim(coalesce(s1->>'hypothecation','')) = '' then v_missing := array_append(v_missing, 'Hypothecation'); end if;
  if btrim(coalesce(s1->>'insurance_provider','')) not in ('nippon','direct') then v_missing := array_append(v_missing, 'Insurance Provider'); end if;
  if btrim(coalesce(s1->>'insurance_usage','')) not in ('private','taxi') then v_missing := array_append(v_missing, 'Insurance Category'); end if;
  if btrim(coalesce(s1->>'insurance_ncb','')) not in ('yes','no') then v_missing := array_append(v_missing, 'Insurance NCB'); end if;
  if coalesce(s1->>'insurance_ncb','') = 'yes' and btrim(coalesce(s1->>'insurance_ncb_pct','')) = '' then
    v_missing := array_append(v_missing, 'NCB %');
  end if;
  if btrim(coalesce(s1->>'driving_licence_no','')) = '' then v_missing := array_append(v_missing, 'Driving Licence No.'); end if;
  if btrim(coalesce(s1->>'nominee_name','')) = '' then v_missing := array_append(v_missing, 'Nominee Name'); end if;
  if btrim(coalesce(s1->>'nominee_age','')) = '' then v_missing := array_append(v_missing, 'Nominee Age'); end if;
  if btrim(coalesce(s1->>'nominee_relation','')) = '' then v_missing := array_append(v_missing, 'Nominee Relation'); end if;
  if btrim(coalesce(s1->>'delivery_date','')) !~ '^\d{4}-\d{2}-\d{2}$' then v_missing := array_append(v_missing, 'Delivery Date'); end if;
  if btrim(coalesce(s1->>'delivery_time','')) = '' then v_missing := array_append(v_missing, 'Delivery Time'); end if;
  if btrim(coalesce(s1->>'discount_details','')) = '' then v_missing := array_append(v_missing, 'Discount Details'); end if;

  if coalesce((s2->>'ex_showroom')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'Ex-Showroom Price'); end if;
  if coalesce(s1->>'insurance_provider','') = 'nippon' and coalesce((s2->>'insurance')::numeric, 0) <= 0 then
    v_missing := array_append(v_missing, 'Insurance Amount');
  end if;
  if coalesce((s2->>'road_tax')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'Road Tax'); end if;
  if coalesce((s2->>'rto_fees')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'RTO Fees'); end if;
  if coalesce((s2->>'fastag')::numeric, 0) <= 0 then v_missing := array_append(v_missing, 'FASTag'); end if;
  if coalesce(s2->>'existing_customer','') not in ('yes','no') then v_missing := array_append(v_missing, 'Existing Customer'); end if;
  if btrim(coalesce(s2->>'no_of_vehicle','')) = '' then v_missing := array_append(v_missing, 'No. of Vehicle'); end if;
  if btrim(coalesce(s2->>'taxi_pvt','')) = '' then v_missing := array_append(v_missing, 'Taxi / Pvt'); end if;
  if btrim(coalesce(s2->>'source_of_enquiry','')) = '' then v_missing := array_append(v_missing, 'Source of Enquiry'); end if;

  return v_missing;
end $$;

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
  n_cash_vas numeric := greatest(0, coalesce((p_payload->>'cash_vas_amount')::numeric, 0));
  n_add_discount numeric := greatest(0, coalesce((p_payload->>'additional_discount')::numeric, 0));
  v_existing_cust text := lower(btrim(coalesce(p_payload->>'existing_customer', 'no')));
  v_no_of_veh text := btrim(coalesce(p_payload->>'no_of_vehicle', ''));
  v_source text := btrim(coalesce(p_payload->>'source_of_enquiry', ''));
  v_referred_by text := btrim(coalesce(p_payload->>'referred_by', ''));
  v_taxi_pvt text := btrim(coalesce(p_payload->>'taxi_pvt', ''));
  v_remarks text := btrim(coalesce(p_payload->>'other_remarks', ''));
  v_comp_items jsonb := coalesce(p_payload->'complimentary_items', '[]'::jsonb);
  v_has_disc_items boolean := (p_payload ? 'discount_items') and jsonb_typeof(p_payload->'discount_items') = 'array';
  v_disc_items jsonb := '[]'::jsonb;
  v_stage2 jsonb;
  v_data jsonb;
  v_so_resets boolean := false;
  v_missing text[] := array[]::text[];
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
      m.role = 'Admin'
      or (m.role='TL' and m.team_id=b.team_id)
      or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
    )
  order by case m.role when 'TL' then 1 when 'Admin' then 2 else 3 end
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
  if coalesce(sub.registration_stage1_data->>'insurance_provider', '') = 'nippon' and n_insurance <= 0 then
    v_missing := array_append(v_missing, 'Insurance Amount');
  end if;
  if n_road_tax <= 0 then v_missing := array_append(v_missing, 'Road Tax'); end if;
  if n_rto_fees <= 0 then v_missing := array_append(v_missing, 'RTO Fees'); end if;
  if n_fastag <= 0 then v_missing := array_append(v_missing, 'FASTag'); end if;
  if v_no_of_veh = '' then v_missing := array_append(v_missing, 'No. of Vehicle'); end if;
  if v_taxi_pvt = '' then v_missing := array_append(v_missing, 'Taxi / Pvt'); end if;
  if v_source = '' then v_missing := array_append(v_missing, 'Source of Enquiry'); end if;
  if array_length(v_missing, 1) > 0 then
    raise exception 'registration_incomplete_fields: %', array_to_string(v_missing, ', ') using errcode='22023';
  end if;

  if v_existing_cust not in ('yes', 'no') then
    v_existing_cust := 'no';
  end if;
  if jsonb_typeof(v_comp_items) <> 'array' then
    v_comp_items := '[]'::jsonb;
  end if;

  if v_has_disc_items then
    v_disc_items := private.normalize_discount_items(p_payload->'discount_items');
    n_discounts_e := private.sum_discount_items(v_disc_items);
  else
    v_disc_items := coalesce(sub.discount_items, '[]'::jsonb);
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
    'discount_items', v_disc_items,
    'cash_vas_amount', n_cash_vas,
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
  if v_has_disc_items then
    v_data := v_data || jsonb_build_object(
      'discount_items', left(v_disc_items::text, 4000),
      'requested_discount', n_discounts_e::text
    );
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
    discount_items = case when v_has_disc_items then v_disc_items else discount_items end,
    proposed_discount = case when discount_verified_at is null and v_has_disc_items then n_discounts_e else proposed_discount end,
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
  v_missing text[];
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

  v_missing := private.registration_missing_fields(b.id, sub);
  if array_length(v_missing, 1) > 0 then
    raise exception 'registration_incomplete_fields: %', array_to_string(v_missing, ', ') using errcode='22023';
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
    values(b.branch_id, auth.uid(), 'registration.sent_to_tl', b.id, b.revision, 'Sent verified Stage 1 & Stage 2 registration to Team Leader');

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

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
  v_missing text[];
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

  v_missing := private.registration_missing_fields(b.id, sub);
  if array_length(v_missing, 1) > 0 then
    raise exception 'registration_incomplete_fields: %', array_to_string(v_missing, ', ') using errcode='22023';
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
  v_missing text[];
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

  v_missing := private.registration_missing_fields(b.id, sub);
  if array_length(v_missing, 1) > 0 then
    raise exception 'registration_incomplete_fields: %', array_to_string(v_missing, ', ') using errcode='22023';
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

alter function private.registration_missing_fields(uuid, public.sales_submissions) owner to filesdigi_commands;
alter function public.save_registration_stage2(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function public.send_registration_to_tl(uuid, uuid) owner to filesdigi_commands;
alter function public.verify_registration_tl(uuid, uuid, text) owner to filesdigi_commands;
alter function public.send_registration_to_sm(uuid, uuid) owner to filesdigi_commands;

revoke all on function private.registration_missing_fields(uuid, public.sales_submissions) from public;
grant execute on function
  public.save_registration_stage2(uuid, uuid, jsonb),
  public.send_registration_to_tl(uuid, uuid),
  public.verify_registration_tl(uuid, uuid, text),
  public.send_registration_to_sm(uuid, uuid)
to authenticated;
