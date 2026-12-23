-- Migration: 20261222002100_ctdms_invoice_no_bo_finalise.sql
-- Adds CTDMS Invoice No. linking field on sales_submissions and requires it on Back Office Stage 1 finalisation.

grant create on schema public, private to filesdigi_commands;

alter table public.sales_submissions
  add column if not exists ctdms_invoice_no text null;

create index if not exists sales_submissions_ctdms_invoice_idx
  on public.sales_submissions(ctdms_invoice_no)
  where ctdms_invoice_no is not null;

create or replace function public.bo_finalise_stage1(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  sub public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_now timestamptz := now();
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
  v_dl text := btrim(coalesce(p_payload->>'driving_licence_no', ''));
  v_nom_name text := btrim(coalesce(p_payload->>'nominee_name', ''));
  v_nom_age text := btrim(coalesce(p_payload->>'nominee_age', ''));
  v_nom_rel text := btrim(coalesce(p_payload->>'nominee_relation', ''));
  v_del_date text := btrim(coalesce(p_payload->>'delivery_date', ''));
  v_del_time text := btrim(coalesce(p_payload->>'delivery_time', ''));
  v_disc_details text := btrim(coalesce(p_payload->>'discount_details', ''));
  v_ctdms_inv text := upper(btrim(coalesce(p_payload->>'ctdms_invoice_no', '')));
  v_photo_id_text text := btrim(coalesce(p_payload->>'customer_photo_document_id', ''));
  v_stage1 jsonb;
  v_data jsonb;
  v_reg_same text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'bo_finalise_stage1',
    'booking', p_booking,
    'revision', p_revision,
    'payload', p_payload
  );
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('bo_review', 'allocated') then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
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
  if v_mob_aadhaar = '' or v_pan = '' then
    raise exception 'contact_pan_required' using errcode='22023';
  end if;
  if v_ctdms_inv = '' then
    raise exception 'ctdms_invoice_no_required' using errcode='22023';
  end if;
  if v_fin_source not in ('dlr_dsa', 'customer') then
    v_fin_source := 'customer';
  end if;
  if v_ins_provider not in ('nippon', 'direct') then v_ins_provider := 'nippon'; end if;
  if v_ins_usage not in ('private', 'taxi') then v_ins_usage := 'private'; end if;
  if v_ncb not in ('yes', 'no') then v_ncb := 'no'; end if;
  if v_del_date <> '' then
    if v_del_date !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'invalid_delivery_date' using errcode='22023';
    end if;
    perform v_del_date::date;
  end if;

  if v_model = '' then v_model := coalesce(b.data->>'model', ''); end if;
  if v_suffix = '' then v_suffix := coalesce(b.data->>'suffix_1', ''); end if;
  if v_colour = '' then v_colour := coalesce(b.data->>'colour_1', ''); end if;

  select display_name into actor_name from public.staff where id = auth.uid();
  select * into sub from public.sales_submissions where booking_id = b.id for update;

  if v_photo_id_text = '' and sub.registration_stage1_data is not null then
    v_photo_id_text := coalesce(sub.registration_stage1_data->>'customer_photo_document_id', '');
  end if;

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
    'discount_details', left(v_disc_details, 500),
    'ctdms_invoice_no', left(v_ctdms_inv, 80),
    'customer_photo_document_id', nullif(v_photo_id_text, '')
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object(
    'registration_name', left(v_cust_name, 200),
    'registration_address', left(v_perm_addr, 2000),
    'registration_pin', v_perm_pin,
    'registration_model', left(v_model, 200),
    'registration_suffix', left(v_suffix, 200),
    'registration_colour', left(v_colour, 200),
    'model', left(v_model, 200),
    'suffix_1', left(v_suffix, 200),
    'colour_1', left(v_colour, 200),
    'mobile', left(v_mob_aadhaar, 200),
    'email', left(v_email, 200),
    'nominee_name', left(v_nom_name, 200),
    'nominee_relation', left(v_nom_rel, 200)
  );
  if v_del_date <> '' then
    v_data := v_data || jsonb_build_object('likely_delivery_date', v_del_date);
  end if;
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
    state = 'bo_review',
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  if sub.booking_id is not null then
    update public.sales_submissions set
      registration_stage1_data = v_stage1,
      ctdms_invoice_no = left(v_ctdms_inv, 80),
      registration_stage1_saved_at = coalesce(registration_stage1_saved_at, v_now),
      tl_confirmed_delivery_date = case when v_del_date <> '' then v_del_date::date else tl_confirmed_delivery_date end
    where booking_id = b.id;
  end if;

  insert into public.bo_preparations(booking_id, branch_id, bo_stage1_finalised_at, bo_stage1_finalised_by, bo_stage1_finalised_by_name)
    values(b.id, b.branch_id, v_now, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    bo_stage1_finalised_at = v_now,
    bo_stage1_finalised_by = auth.uid(),
    bo_stage1_finalised_by_name = actor_name,
    updated_at = v_now;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.stage1_finalised', b.id, b.revision, v_cust_name || ' · ' || v_rto || ' · CTDMS Inv: ' || left(v_ctdms_inv, 80));

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
exception
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'invalid_delivery_date' using errcode='22023';
end $$;

alter function public.bo_finalise_stage1(uuid, uuid, integer, jsonb) owner to filesdigi_commands;
revoke all on function public.bo_finalise_stage1(uuid, uuid, integer, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.bo_finalise_stage1(uuid, uuid, integer, jsonb) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
