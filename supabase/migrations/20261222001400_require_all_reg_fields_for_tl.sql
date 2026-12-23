-- Migration: 20261222001400_require_all_reg_fields_for_tl.sql
-- Require all mandatory Stage 1 & Stage 2 Registration fields + Aadhaar/PAN/Customer Photo
-- to be completely filled before Team Leader can approve registration (verify_registration_tl).

grant create on schema public, private to filesdigi_commands;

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
  s1 jsonb;
  s2 jsonb;
  v_missing text[] := array[]::text[];
  v_aadhaar_ok boolean := false;
  v_pan_ok boolean := false;
  v_photo_ok boolean := false;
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

  s1 := coalesce(sub.registration_stage1_data, '{}'::jsonb);
  s2 := coalesce(sub.registration_stage2_data, '{}'::jsonb);

  select exists(select 1 from public.booking_documents d where d.booking_id=b.id and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from public.booking_documents d where d.booking_id=b.id and d.kind='pan' and d.status='ready') into v_pan_ok;
  select exists(select 1 from public.booking_documents d where d.booking_id=b.id and d.kind='customer_photo' and d.status='ready') into v_photo_ok;

  if not v_aadhaar_ok then v_missing := array_append(v_missing, 'Aadhaar Card'); end if;
  if not v_pan_ok then v_missing := array_append(v_missing, 'PAN Card'); end if;
  if not v_photo_ok then v_missing := array_append(v_missing, 'Customer Photo'); end if;

  -- Stage 1 mandatory checks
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

  -- Stage 2 mandatory checks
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

alter function public.verify_registration_tl(uuid, uuid, text) owner to filesdigi_commands;
revoke all on function public.verify_registration_tl(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.verify_registration_tl(uuid, uuid, text) to authenticated;

revoke create on schema public, private from filesdigi_commands;
notify pgrst, 'reload schema';
