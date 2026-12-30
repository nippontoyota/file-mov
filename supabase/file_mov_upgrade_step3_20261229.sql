-- ==========================================
-- NIPPON TOYOTA FILE MOVEMENT - SINGLE DELTA UPGRADE (2026-12-29)
-- Covers all 5 migrations after 20261228001000 through 20261229000500.
-- Safe to paste & run once in Supabase SQL Editor.
-- Target schemas ONLY: file_mov, file_mov_private (will NOT modify public schema).
-- ==========================================

begin;

-- ===== Migration: supabase/migrations/20261229000100_stage1_rto_dl_aadhaar_optional_delivery.sql =====
-- Migration: 20261229000100_stage1_rto_dl_aadhaar_optional_delivery.sql
-- 1. Allow SO (owner), TL (same team), and Admin to upload/replace 'driving_licence' during Registration Stage 1 ('sm_review', 'allocated', 'bo_review') as well as 'draft' / 'tl_review'.
-- 2. Require Driving Licence PDF/JPEG alongside Customer Photo, Aadhaar, and PAN in Stage 1 Registration.
-- 3. Require 'aadhaar_no' in Registration completeness, unify mobile_fastag fallback from mobile_aadhaar, and store hypothecation_bank / hypothecation_branch / driving_licence_document_id.
-- 4. Make Stage 1 Delivery Date & Delivery Time optional instead of mandatory.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
begin
  if auth.uid() is null or not file_mov_private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar', 'pan', 'passport', 'voter_id', 'address_proof', 'gst_certificate') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'driving_licence' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
        or (b.state in ('sm_review', 'allocated', 'bo_review') and (
          (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
          or (m.role='TL' and m.team_id=b.team_id)
          or m.role='Admin'
        ))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'customer_photo' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or (m.role='TL' and m.team_id=b.team_id)
        or m.role='Admin'
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('sm_review', 'allocated', 'bo_review') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or m.role in ('TL','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','sale_letter','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'sm_review', 'allocated', 'bo_review'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_completed_at is not null) then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan','driving_licence','passport','voter_id','address_proof','gst_certificate'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan','driving_licence','passport','voter_id','address_proof','gst_certificate'))
        or (b.state in ('sm_review', 'allocated', 'bo_review') and d.kind in ('customer_photo', 'driving_licence') and (
          (b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role = 'TL' and m.team_id = b.team_id)
          or m.role = 'Admin'
        ))
        or (b.deleted_at is null and b.state <> 'archived' and d.kind = 'vehicle_change_letter' and ((m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id) or m.role in ('TL', 'Admin')))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','sale_letter','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'sm_review', 'allocated', 'bo_review') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'cashier_receipt' and b.deleted_at is null and b.state <> 'archived' and m.role in ('Cashier', 'Admin'))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

create or replace function file_mov_private.registration_missing_fields(
  p_booking uuid,
  p_sub file_mov.sales_submissions
) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  s1 jsonb := coalesce(p_sub.registration_stage1_data, '{}'::jsonb);
  s2 jsonb := coalesce(p_sub.registration_stage2_data, '{}'::jsonb);
  v_missing text[] := array[]::text[];
  v_aadhaar_ok boolean := false;
  v_pan_ok boolean := false;
  v_photo_ok boolean := false;
  v_dl_ok boolean := false;
begin
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=p_booking and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=p_booking and d.kind='pan' and d.status='ready') into v_pan_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=p_booking and d.kind='customer_photo' and d.status='ready') into v_photo_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=p_booking and d.kind='driving_licence' and d.status='ready') into v_dl_ok;

  if not v_photo_ok then v_missing := array_append(v_missing, 'Customer Photo'); end if;
  if not v_aadhaar_ok then v_missing := array_append(v_missing, 'Aadhaar Card'); end if;
  if not v_pan_ok then v_missing := array_append(v_missing, 'PAN Card'); end if;
  if not v_dl_ok then v_missing := array_append(v_missing, 'Driving Licence Copy'); end if;

  if btrim(coalesce(s1->>'customer_name','')) = '' then v_missing := array_append(v_missing, 'Customer Name'); end if;
  if btrim(coalesce(s1->>'relation_designation','')) = '' then v_missing := array_append(v_missing, 'S/o - D/o - W/o - Designation'); end if;
  if btrim(coalesce(s1->>'rto_name','')) = '' then v_missing := array_append(v_missing, 'RTO Name'); end if;
  if btrim(coalesce(s1->>'permanent_address','')) = '' then v_missing := array_append(v_missing, 'Permanent Address'); end if;
  if btrim(coalesce(s1->>'permanent_pin','')) !~ '^\d{6}$' then v_missing := array_append(v_missing, 'Permanent PIN'); end if;
  if btrim(coalesce(s1->>'temporary_address','')) = '' then v_missing := array_append(v_missing, 'Temporary Address'); end if;
  if btrim(coalesce(s1->>'temporary_pin','')) !~ '^\d{6}$' then v_missing := array_append(v_missing, 'Temporary PIN'); end if;
  if btrim(coalesce(s1->>'mobile_aadhaar','')) = '' then v_missing := array_append(v_missing, 'Phone Number (Aadhaar & FASTag)'); end if;
  if btrim(coalesce(s1->>'email','')) = '' then v_missing := array_append(v_missing, 'E-mail'); end if;
  if btrim(coalesce(s1->>'aadhaar_no','')) = '' then v_missing := array_append(v_missing, 'Aadhaar Number'); end if;
  if btrim(coalesce(s1->>'pan_no','')) = '' then v_missing := array_append(v_missing, 'PAN No.'); end if;
  if btrim(coalesce(s1->>'driving_licence_no','')) = '' then v_missing := array_append(v_missing, 'Driving Licence No.'); end if;
  if btrim(coalesce(s1->>'finance_source','')) not in ('dlr_dsa','customer') then v_missing := array_append(v_missing, 'Finance Source'); end if;
  if btrim(coalesce(s1->>'hypothecation','')) = '' then v_missing := array_append(v_missing, 'Hypothecation Bank'); end if;
  if btrim(coalesce(s1->>'insurance_provider','')) not in ('nippon','direct') then v_missing := array_append(v_missing, 'Insurance Provider'); end if;
  if btrim(coalesce(s1->>'insurance_usage','')) not in ('private','taxi') then v_missing := array_append(v_missing, 'Insurance Category'); end if;
  if btrim(coalesce(s1->>'insurance_ncb','')) not in ('yes','no') then v_missing := array_append(v_missing, 'Insurance NCB'); end if;
  if coalesce(s1->>'insurance_ncb','') = 'yes' and btrim(coalesce(s1->>'insurance_ncb_pct','')) = '' then
    v_missing := array_append(v_missing, 'NCB %');
  end if;
  if btrim(coalesce(s1->>'nominee_name','')) = '' then v_missing := array_append(v_missing, 'Nominee Name'); end if;
  if btrim(coalesce(s1->>'nominee_age','')) = '' then v_missing := array_append(v_missing, 'Nominee Age'); end if;
  if btrim(coalesce(s1->>'nominee_relation','')) = '' then v_missing := array_append(v_missing, 'Nominee Relation'); end if;
  if btrim(coalesce(s1->>'delivery_date','')) <> '' and btrim(coalesce(s1->>'delivery_date','')) !~ '^\d{4}-\d{2}-\d{2}$' then
    v_missing := array_append(v_missing, 'Delivery Date');
  end if;
  if btrim(coalesce(s1->>'discount_details','')) = '' then v_missing := array_append(v_missing, 'Discount Details'); end if;
  if btrim(coalesce(s1->>'model','')) = '' then v_missing := array_append(v_missing, 'Model'); end if;
  if btrim(coalesce(s1->>'suffix','')) = '' then v_missing := array_append(v_missing, 'Suffix'); end if;
  if btrim(coalesce(s1->>'colour','')) = '' then v_missing := array_append(v_missing, 'Colour'); end if;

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

create or replace function file_mov.save_registration_stage1(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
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
  v_aadhaar_no text := btrim(coalesce(p_payload->>'aadhaar_no', ''));
  v_pan text := upper(btrim(coalesce(p_payload->>'pan_no', '')));
  v_fin_source text := lower(btrim(coalesce(p_payload->>'finance_source', 'customer')));
  v_hypo text := btrim(coalesce(p_payload->>'hypothecation', ''));
  v_hypo_bank text := btrim(coalesce(p_payload->>'hypothecation_bank', ''));
  v_hypo_branch text := btrim(coalesce(p_payload->>'hypothecation_branch', ''));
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
  v_discount_details text := btrim(coalesce(p_payload->>'discount_details', ''));
  v_photo_doc_id uuid;
  v_dl_doc_id uuid;
  v_aadhaar_ok boolean;
  v_pan_ok boolean;
  v_stage1 jsonb;
  v_data jsonb;
  v_reg_same text;
  v_so_resets boolean := false;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage1', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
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

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found then
    raise exception 'submission_missing' using errcode='22023';
  end if;

  select exists(
    select 1 from file_mov.booking_payments p
    where p.booking_id = b.id
      and p.payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and p.status = 'verified'
      and p.receipt_document_id is not null
  ) into v_unlocked;
  if not v_unlocked then
    raise exception 'registration_payment_required' using errcode='22023';
  end if;

  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='pan' and d.status='ready') into v_pan_ok;
  select d.id into v_photo_doc_id
  from file_mov.booking_documents d
  where d.booking_id=b.id and d.kind='customer_photo' and d.status='ready'
  order by d.version desc
  limit 1;
  select d.id into v_dl_doc_id
  from file_mov.booking_documents d
  where d.booking_id=b.id and d.kind='driving_licence' and d.status='ready'
  order by d.version desc
  limit 1;

  if not v_aadhaar_ok or not v_pan_ok or v_photo_doc_id is null or v_dl_doc_id is null then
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
  if v_del_date <> '' then
    if v_del_date !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'invalid_delivery_date' using errcode='22023';
    end if;
    perform v_del_date::date;
  end if;

  if v_model = '' then v_model := coalesce(b.data->>'model', ''); end if;
  if v_suffix = '' then v_suffix := coalesce(b.data->>'suffix_1', ''); end if;
  if v_colour = '' then v_colour := coalesce(b.data->>'colour_1', ''); end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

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
    'aadhaar_no', left(v_aadhaar_no, 24),
    'pan_no', left(v_pan, 20),
    'finance_source', v_fin_source,
    'hypothecation', left(v_hypo, 240),
    'hypothecation_bank', left(v_hypo_bank, 140),
    'hypothecation_branch', left(v_hypo_branch, 140),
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
    'discount_details', left(v_discount_details, 500),
    'customer_photo_document_id', v_photo_doc_id::text,
    'driving_licence_document_id', v_dl_doc_id::text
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
  if v_hypo_bank <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo_bank, 200));
  elsif v_hypo <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo, 200));
  end if;
  if v_hypo_branch <> '' then
    v_data := v_data || jsonb_build_object('financier_branch', left(v_hypo_branch, 200));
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

  update file_mov.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update file_mov.sales_submissions set
    registration_stage1_data = v_stage1,
    registration_stage1_saved_at = v_now,
    registration_stage1_saved_by = auth.uid(),
    registration_stage1_saved_by_name = actor_name,
    tl_confirmed_delivery_date = case when v_del_date <> '' then v_del_date::date else null end,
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

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(
      b.branch_id,
      auth.uid(),
      'registration.stage1_saved',
      b.id,
      b.revision,
      v_rto || case when v_del_date <> '' then ' · Delivery ' || v_del_date || coalesce(' ' || nullif(v_del_time, ''), '') else '' end
    );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
exception
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'invalid_delivery_date' using errcode='22023';
end $$;

create or replace function file_mov.bo_finalise_stage1(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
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
  v_aadhaar_no text := btrim(coalesce(p_payload->>'aadhaar_no', ''));
  v_pan text := upper(btrim(coalesce(p_payload->>'pan_no', '')));
  v_fin_source text := lower(btrim(coalesce(p_payload->>'finance_source', 'customer')));
  v_hypo text := btrim(coalesce(p_payload->>'hypothecation', ''));
  v_hypo_bank text := btrim(coalesce(p_payload->>'hypothecation_bank', ''));
  v_hypo_branch text := btrim(coalesce(p_payload->>'hypothecation_branch', ''));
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
  v_disc_details text := btrim(coalesce(p_payload->>'discount_details', ''));
  v_ctdms_inv text := upper(btrim(coalesce(p_payload->>'ctdms_invoice_no', '')));
  v_photo_id_text text := btrim(coalesce(p_payload->>'customer_photo_document_id', ''));
  v_dl_id_text text := btrim(coalesce(p_payload->>'driving_licence_document_id', ''));
  v_stage1 jsonb;
  v_data jsonb;
  v_reg_same text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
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
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('bo_review', 'allocated') then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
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

  select display_name into actor_name from file_mov.staff where id = auth.uid();
  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;

  if v_photo_id_text = '' and sub.registration_stage1_data is not null then
    v_photo_id_text := coalesce(sub.registration_stage1_data->>'customer_photo_document_id', '');
  end if;
  if v_dl_id_text = '' and sub.registration_stage1_data is not null then
    v_dl_id_text := coalesce(sub.registration_stage1_data->>'driving_licence_document_id', '');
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
    'aadhaar_no', left(v_aadhaar_no, 24),
    'pan_no', left(v_pan, 20),
    'finance_source', v_fin_source,
    'hypothecation', left(v_hypo, 240),
    'hypothecation_bank', left(v_hypo_bank, 140),
    'hypothecation_branch', left(v_hypo_branch, 140),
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
    'customer_photo_document_id', nullif(v_photo_id_text, ''),
    'driving_licence_document_id', nullif(v_dl_id_text, '')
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
  if v_hypo_bank <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo_bank, 200));
  elsif v_hypo <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo, 200));
  end if;
  if v_hypo_branch <> '' then
    v_data := v_data || jsonb_build_object('financier_branch', left(v_hypo_branch, 200));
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

  update file_mov.bookings set
    state = 'bo_review',
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  if sub.booking_id is not null then
    update file_mov.sales_submissions set
      registration_stage1_data = v_stage1,
      ctdms_invoice_no = left(v_ctdms_inv, 80),
      registration_stage1_saved_at = coalesce(registration_stage1_saved_at, v_now),
      tl_confirmed_delivery_date = case when v_del_date <> '' then v_del_date::date else tl_confirmed_delivery_date end
    where booking_id = b.id;
  end if;

  insert into file_mov.bo_preparations(booking_id, branch_id, bo_stage1_finalised_at, bo_stage1_finalised_by, bo_stage1_finalised_by_name)
    values(b.id, b.branch_id, v_now, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    bo_stage1_finalised_at = v_now,
    bo_stage1_finalised_by = auth.uid(),
    bo_stage1_finalised_by_name = actor_name,
    updated_at = v_now;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.stage1_finalised', b.id, b.revision, v_cust_name || ' · ' || v_rto || ' · CTDMS Inv: ' || left(v_ctdms_inv, 80));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
exception
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'invalid_delivery_date' using errcode='22023';
end $$;

alter function file_mov_private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov_private.registration_missing_fields(uuid, file_mov.sales_submissions) owner to filesdigi_commands;
alter function file_mov.save_registration_stage1(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function file_mov.bo_finalise_stage1(uuid, uuid, integer, jsonb) owner to filesdigi_commands;

revoke all on function file_mov.save_registration_stage1(uuid, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function file_mov.save_registration_stage1(uuid, uuid, jsonb) to authenticated;

revoke all on function file_mov.bo_finalise_stage1(uuid, uuid, integer, jsonb) from public, anon, authenticated, service_role;
grant execute on function file_mov.bo_finalise_stage1(uuid, uuid, integer, jsonb) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

-- ===== Migration: supabase/migrations/20261229000200_stage1_4line_address_and_ins_sync.sql =====
-- Migration: 20261229000200_stage1_4line_address_and_ins_sync.sql
-- 1. Persist 4-line Permanent & Temporary address fields (perm_addr_1..4, temp_addr_1..4) in save_registration_stage1 & bo_finalise_stage1.
-- 2. Allow Insurance / BO / Admin to persist verified customer/vehicle/insurance-preference edits on registration_stage1_data via save_insurance_reference_stage1.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.save_registration_stage1(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  v_unlocked boolean := false;
  v_cust_name text := btrim(coalesce(p_payload->>'customer_name', ''));
  v_rel_desig text := btrim(coalesce(p_payload->>'relation_designation', ''));
  v_rto text := btrim(coalesce(p_payload->>'rto_name', ''));
  v_perm_1 text := btrim(coalesce(p_payload->>'perm_addr_1', ''));
  v_perm_2 text := btrim(coalesce(p_payload->>'perm_addr_2', ''));
  v_perm_3 text := btrim(coalesce(p_payload->>'perm_addr_3', ''));
  v_perm_4 text := btrim(coalesce(p_payload->>'perm_addr_4', ''));
  v_perm_addr text := btrim(coalesce(p_payload->>'permanent_address', ''));
  v_perm_pin text := btrim(coalesce(p_payload->>'permanent_pin', ''));
  v_temp_same boolean := coalesce((p_payload->>'temporary_same_as_permanent')::boolean, false);
  v_temp_1 text := btrim(coalesce(p_payload->>'temp_addr_1', ''));
  v_temp_2 text := btrim(coalesce(p_payload->>'temp_addr_2', ''));
  v_temp_3 text := btrim(coalesce(p_payload->>'temp_addr_3', ''));
  v_temp_4 text := btrim(coalesce(p_payload->>'temp_addr_4', ''));
  v_temp_addr text := btrim(coalesce(p_payload->>'temporary_address', ''));
  v_temp_pin text := btrim(coalesce(p_payload->>'temporary_pin', ''));
  v_model text := btrim(coalesce(p_payload->>'model', ''));
  v_suffix text := btrim(coalesce(p_payload->>'suffix', ''));
  v_colour text := btrim(coalesce(p_payload->>'colour', ''));
  v_mob_aadhaar text := btrim(coalesce(p_payload->>'mobile_aadhaar', ''));
  v_mob_fastag text := btrim(coalesce(p_payload->>'mobile_fastag', ''));
  v_email text := btrim(coalesce(p_payload->>'email', ''));
  v_aadhaar_no text := btrim(coalesce(p_payload->>'aadhaar_no', ''));
  v_pan text := upper(btrim(coalesce(p_payload->>'pan_no', '')));
  v_fin_source text := lower(btrim(coalesce(p_payload->>'finance_source', 'customer')));
  v_hypo text := btrim(coalesce(p_payload->>'hypothecation', ''));
  v_hypo_bank text := btrim(coalesce(p_payload->>'hypothecation_bank', ''));
  v_hypo_branch text := btrim(coalesce(p_payload->>'hypothecation_branch', ''));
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
  v_discount_details text := btrim(coalesce(p_payload->>'discount_details', ''));
  v_photo_doc_id uuid;
  v_dl_doc_id uuid;
  v_aadhaar_ok boolean;
  v_pan_ok boolean;
  v_stage1 jsonb;
  v_data jsonb;
  v_reg_same text;
  v_so_resets boolean := false;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage1', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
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

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found then
    raise exception 'submission_missing' using errcode='22023';
  end if;

  select exists(
    select 1 from file_mov.booking_payments p
    where p.booking_id = b.id
      and p.payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and p.status = 'verified'
      and p.receipt_document_id is not null
  ) into v_unlocked;
  if not v_unlocked then
    raise exception 'registration_payment_required' using errcode='22023';
  end if;

  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='aadhaar' and d.status='ready') into v_aadhaar_ok;
  select exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='pan' and d.status='ready') into v_pan_ok;
  select d.id into v_photo_doc_id
  from file_mov.booking_documents d
  where d.booking_id=b.id and d.kind='customer_photo' and d.status='ready'
  order by d.version desc
  limit 1;
  select d.id into v_dl_doc_id
  from file_mov.booking_documents d
  where d.booking_id=b.id and d.kind='driving_licence' and d.status='ready'
  order by d.version desc
  limit 1;

  if not v_aadhaar_ok or not v_pan_ok or v_photo_doc_id is null or v_dl_doc_id is null then
    raise exception 'mandatory_registration_docs_missing' using errcode='22023';
  end if;

  if v_perm_addr = '' then
    v_perm_addr := array_to_string(
      array_remove(array[nullif(v_perm_1, ''), nullif(v_perm_2, ''), nullif(v_perm_3, ''), nullif(v_perm_4, '')], null),
      ', '
    );
  end if;

  if v_temp_same then
    v_temp_1 := v_perm_1;
    v_temp_2 := v_perm_2;
    v_temp_3 := v_perm_3;
    v_temp_4 := v_perm_4;
    v_temp_addr := v_perm_addr;
    v_temp_pin := v_perm_pin;
  elsif v_temp_addr = '' then
    v_temp_addr := array_to_string(
      array_remove(array[nullif(v_temp_1, ''), nullif(v_temp_2, ''), nullif(v_temp_3, ''), nullif(v_temp_4, '')], null),
      ', '
    );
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
  if v_del_date <> '' then
    if v_del_date !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'invalid_delivery_date' using errcode='22023';
    end if;
    perform v_del_date::date;
  end if;

  if v_model = '' then v_model := coalesce(b.data->>'model', ''); end if;
  if v_suffix = '' then v_suffix := coalesce(b.data->>'suffix_1', ''); end if;
  if v_colour = '' then v_colour := coalesce(b.data->>'colour_1', ''); end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();

  v_stage1 := jsonb_build_object(
    'customer_name', left(v_cust_name, 200),
    'relation_designation', left(v_rel_desig, 200),
    'rto_name', left(v_rto, 120),
    'perm_addr_1', left(v_perm_1, 500),
    'perm_addr_2', left(v_perm_2, 500),
    'perm_addr_3', left(v_perm_3, 500),
    'perm_addr_4', left(v_perm_4, 500),
    'permanent_address', left(v_perm_addr, 2000),
    'permanent_pin', v_perm_pin,
    'temporary_same_as_permanent', v_temp_same,
    'temp_addr_1', left(v_temp_1, 500),
    'temp_addr_2', left(v_temp_2, 500),
    'temp_addr_3', left(v_temp_3, 500),
    'temp_addr_4', left(v_temp_4, 500),
    'temporary_address', left(v_temp_addr, 2000),
    'temporary_pin', v_temp_pin,
    'model', left(v_model, 120),
    'suffix', left(v_suffix, 120),
    'colour', left(v_colour, 120),
    'mobile_aadhaar', left(v_mob_aadhaar, 30),
    'mobile_fastag', left(coalesce(nullif(v_mob_fastag, ''), v_mob_aadhaar), 30),
    'email', left(v_email, 200),
    'aadhaar_no', left(v_aadhaar_no, 24),
    'pan_no', left(v_pan, 20),
    'finance_source', v_fin_source,
    'hypothecation', left(v_hypo, 240),
    'hypothecation_bank', left(v_hypo_bank, 140),
    'hypothecation_branch', left(v_hypo_branch, 140),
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
    'discount_details', left(v_discount_details, 500),
    'customer_photo_document_id', v_photo_doc_id::text,
    'driving_licence_document_id', v_dl_doc_id::text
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
  if v_hypo_bank <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo_bank, 200));
  elsif v_hypo <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo, 200));
  end if;
  if v_hypo_branch <> '' then
    v_data := v_data || jsonb_build_object('financier_branch', left(v_hypo_branch, 200));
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

  update file_mov.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update file_mov.sales_submissions set
    registration_stage1_data = v_stage1,
    registration_stage1_saved_at = v_now,
    registration_stage1_saved_by = auth.uid(),
    registration_stage1_saved_by_name = actor_name,
    tl_confirmed_delivery_date = case when v_del_date <> '' then v_del_date::date else null end,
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

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(
      b.branch_id,
      auth.uid(),
      'registration.stage1_saved',
      b.id,
      b.revision,
      v_rto || case when v_del_date <> '' then ' · Delivery ' || v_del_date || coalesce(' ' || nullif(v_del_time, ''), '') else '' end
    );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
exception
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'invalid_delivery_date' using errcode='22023';
end $$;

create or replace function file_mov.bo_finalise_stage1(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_now timestamptz := now();
  v_cust_name text := btrim(coalesce(p_payload->>'customer_name', ''));
  v_rel_desig text := btrim(coalesce(p_payload->>'relation_designation', ''));
  v_rto text := btrim(coalesce(p_payload->>'rto_name', ''));
  v_perm_1 text := btrim(coalesce(p_payload->>'perm_addr_1', ''));
  v_perm_2 text := btrim(coalesce(p_payload->>'perm_addr_2', ''));
  v_perm_3 text := btrim(coalesce(p_payload->>'perm_addr_3', ''));
  v_perm_4 text := btrim(coalesce(p_payload->>'perm_addr_4', ''));
  v_perm_addr text := btrim(coalesce(p_payload->>'permanent_address', ''));
  v_perm_pin text := btrim(coalesce(p_payload->>'permanent_pin', ''));
  v_temp_same boolean := coalesce((p_payload->>'temporary_same_as_permanent')::boolean, false);
  v_temp_1 text := btrim(coalesce(p_payload->>'temp_addr_1', ''));
  v_temp_2 text := btrim(coalesce(p_payload->>'temp_addr_2', ''));
  v_temp_3 text := btrim(coalesce(p_payload->>'temp_addr_3', ''));
  v_temp_4 text := btrim(coalesce(p_payload->>'temp_addr_4', ''));
  v_temp_addr text := btrim(coalesce(p_payload->>'temporary_address', ''));
  v_temp_pin text := btrim(coalesce(p_payload->>'temporary_pin', ''));
  v_model text := btrim(coalesce(p_payload->>'model', ''));
  v_suffix text := btrim(coalesce(p_payload->>'suffix', ''));
  v_colour text := btrim(coalesce(p_payload->>'colour', ''));
  v_mob_aadhaar text := btrim(coalesce(p_payload->>'mobile_aadhaar', ''));
  v_mob_fastag text := btrim(coalesce(p_payload->>'mobile_fastag', ''));
  v_email text := btrim(coalesce(p_payload->>'email', ''));
  v_aadhaar_no text := btrim(coalesce(p_payload->>'aadhaar_no', ''));
  v_pan text := upper(btrim(coalesce(p_payload->>'pan_no', '')));
  v_fin_source text := lower(btrim(coalesce(p_payload->>'finance_source', 'customer')));
  v_hypo text := btrim(coalesce(p_payload->>'hypothecation', ''));
  v_hypo_bank text := btrim(coalesce(p_payload->>'hypothecation_bank', ''));
  v_hypo_branch text := btrim(coalesce(p_payload->>'hypothecation_branch', ''));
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
  v_disc_details text := btrim(coalesce(p_payload->>'discount_details', ''));
  v_ctdms_inv text := upper(btrim(coalesce(p_payload->>'ctdms_invoice_no', '')));
  v_photo_id_text text := btrim(coalesce(p_payload->>'customer_photo_document_id', ''));
  v_dl_id_text text := btrim(coalesce(p_payload->>'driving_licence_document_id', ''));
  v_stage1 jsonb;
  v_data jsonb;
  v_reg_same text;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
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
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('bo_review', 'allocated') then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if v_perm_addr = '' then
    v_perm_addr := array_to_string(
      array_remove(array[nullif(v_perm_1, ''), nullif(v_perm_2, ''), nullif(v_perm_3, ''), nullif(v_perm_4, '')], null),
      ', '
    );
  end if;

  if v_temp_same then
    v_temp_1 := v_perm_1;
    v_temp_2 := v_perm_2;
    v_temp_3 := v_perm_3;
    v_temp_4 := v_perm_4;
    v_temp_addr := v_perm_addr;
    v_temp_pin := v_perm_pin;
  elsif v_temp_addr = '' then
    v_temp_addr := array_to_string(
      array_remove(array[nullif(v_temp_1, ''), nullif(v_temp_2, ''), nullif(v_temp_3, ''), nullif(v_temp_4, '')], null),
      ', '
    );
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

  select display_name into actor_name from file_mov.staff where id = auth.uid();
  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;

  if v_photo_id_text = '' and sub.registration_stage1_data is not null then
    v_photo_id_text := coalesce(sub.registration_stage1_data->>'customer_photo_document_id', '');
  end if;
  if v_dl_id_text = '' and sub.registration_stage1_data is not null then
    v_dl_id_text := coalesce(sub.registration_stage1_data->>'driving_licence_document_id', '');
  end if;

  v_stage1 := jsonb_build_object(
    'customer_name', left(v_cust_name, 200),
    'relation_designation', left(v_rel_desig, 200),
    'rto_name', left(v_rto, 120),
    'perm_addr_1', left(v_perm_1, 500),
    'perm_addr_2', left(v_perm_2, 500),
    'perm_addr_3', left(v_perm_3, 500),
    'perm_addr_4', left(v_perm_4, 500),
    'permanent_address', left(v_perm_addr, 2000),
    'permanent_pin', v_perm_pin,
    'temporary_same_as_permanent', v_temp_same,
    'temp_addr_1', left(v_temp_1, 500),
    'temp_addr_2', left(v_temp_2, 500),
    'temp_addr_3', left(v_temp_3, 500),
    'temp_addr_4', left(v_temp_4, 500),
    'temporary_address', left(v_temp_addr, 2000),
    'temporary_pin', v_temp_pin,
    'model', left(v_model, 120),
    'suffix', left(v_suffix, 120),
    'colour', left(v_colour, 120),
    'mobile_aadhaar', left(v_mob_aadhaar, 30),
    'mobile_fastag', left(coalesce(nullif(v_mob_fastag, ''), v_mob_aadhaar), 30),
    'email', left(v_email, 200),
    'aadhaar_no', left(v_aadhaar_no, 24),
    'pan_no', left(v_pan, 20),
    'finance_source', v_fin_source,
    'hypothecation', left(v_hypo, 240),
    'hypothecation_bank', left(v_hypo_bank, 140),
    'hypothecation_branch', left(v_hypo_branch, 140),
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
    'customer_photo_document_id', nullif(v_photo_id_text, ''),
    'driving_licence_document_id', nullif(v_dl_id_text, '')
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
  if v_hypo_bank <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo_bank, 200));
  elsif v_hypo <> '' then
    v_data := v_data || jsonb_build_object('financier_name', left(v_hypo, 200));
  end if;
  if v_hypo_branch <> '' then
    v_data := v_data || jsonb_build_object('financier_branch', left(v_hypo_branch, 200));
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

  update file_mov.bookings set
    state = 'bo_review',
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  if sub.booking_id is not null then
    update file_mov.sales_submissions set
      registration_stage1_data = v_stage1,
      ctdms_invoice_no = left(v_ctdms_inv, 80),
      registration_stage1_saved_at = coalesce(registration_stage1_saved_at, v_now),
      tl_confirmed_delivery_date = case when v_del_date <> '' then v_del_date::date else tl_confirmed_delivery_date end
    where booking_id = b.id;
  end if;

  insert into file_mov.bo_preparations(booking_id, branch_id, bo_stage1_finalised_at, bo_stage1_finalised_by, bo_stage1_finalised_by_name)
    values(b.id, b.branch_id, v_now, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    bo_stage1_finalised_at = v_now,
    bo_stage1_finalised_by = auth.uid(),
    bo_stage1_finalised_by_name = actor_name,
    updated_at = v_now;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.stage1_finalised', b.id, b.revision, v_cust_name || ' · ' || v_rto || ' · CTDMS Inv: ' || left(v_ctdms_inv, 80));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
exception
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'invalid_delivery_date' using errcode='22023';
end $$;

create or replace function file_mov.save_insurance_reference_stage1(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  sub file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_now timestamptz := now();
  v_existing jsonb;
  v_perm_1 text := btrim(coalesce(p_payload->>'perm_addr_1', ''));
  v_perm_2 text := btrim(coalesce(p_payload->>'perm_addr_2', ''));
  v_perm_3 text := btrim(coalesce(p_payload->>'perm_addr_3', ''));
  v_perm_4 text := btrim(coalesce(p_payload->>'perm_addr_4', ''));
  v_perm_addr text := btrim(coalesce(p_payload->>'permanent_address', ''));
  v_temp_same boolean := coalesce((p_payload->>'temporary_same_as_permanent')::boolean, true);
  v_temp_1 text := btrim(coalesce(p_payload->>'temp_addr_1', ''));
  v_temp_2 text := btrim(coalesce(p_payload->>'temp_addr_2', ''));
  v_temp_3 text := btrim(coalesce(p_payload->>'temp_addr_3', ''));
  v_temp_4 text := btrim(coalesce(p_payload->>'temp_addr_4', ''));
  v_temp_addr text := btrim(coalesce(p_payload->>'temporary_address', ''));
  v_temp_pin text := btrim(coalesce(p_payload->>'temporary_pin', ''));
  v_perm_pin text := btrim(coalesce(p_payload->>'permanent_pin', ''));
  v_merged jsonb;
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_insurance_reference_stage1', 'booking', p_booking, 'payload', p_payload);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Insurance', 'BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from file_mov.sales_submissions where booking_id = b.id for update;
  if not found then
    raise exception 'submission_missing' using errcode='22023';
  end if;

  if v_perm_addr = '' then
    v_perm_addr := array_to_string(
      array_remove(array[nullif(v_perm_1, ''), nullif(v_perm_2, ''), nullif(v_perm_3, ''), nullif(v_perm_4, '')], null),
      ', '
    );
  end if;
  if v_temp_same then
    v_temp_1 := v_perm_1;
    v_temp_2 := v_perm_2;
    v_temp_3 := v_perm_3;
    v_temp_4 := v_perm_4;
    v_temp_addr := v_perm_addr;
    v_temp_pin := v_perm_pin;
  elsif v_temp_addr = '' then
    v_temp_addr := array_to_string(
      array_remove(array[nullif(v_temp_1, ''), nullif(v_temp_2, ''), nullif(v_temp_3, ''), nullif(v_temp_4, '')], null),
      ', '
    );
  end if;

  select display_name into actor_name from file_mov.staff where id = auth.uid();
  v_existing := coalesce(sub.registration_stage1_data, '{}'::jsonb);

  v_merged := v_existing || jsonb_build_object(
    'customer_name', left(coalesce(nullif(btrim(coalesce(p_payload->>'customer_name','')), ''), coalesce(v_existing->>'customer_name','')), 200),
    'relation_designation', left(btrim(coalesce(p_payload->>'relation_designation', coalesce(v_existing->>'relation_designation',''))), 200),
    'rto_name', left(btrim(coalesce(p_payload->>'rto_name', coalesce(v_existing->>'rto_name',''))), 120),
    'perm_addr_1', left(v_perm_1, 500),
    'perm_addr_2', left(v_perm_2, 500),
    'perm_addr_3', left(v_perm_3, 500),
    'perm_addr_4', left(v_perm_4, 500),
    'permanent_address', left(v_perm_addr, 2000),
    'permanent_pin', left(v_perm_pin, 6),
    'temporary_same_as_permanent', v_temp_same,
    'temp_addr_1', left(v_temp_1, 500),
    'temp_addr_2', left(v_temp_2, 500),
    'temp_addr_3', left(v_temp_3, 500),
    'temp_addr_4', left(v_temp_4, 500),
    'temporary_address', left(v_temp_addr, 2000),
    'temporary_pin', left(v_temp_pin, 6),
    'model', left(btrim(coalesce(p_payload->>'model', coalesce(v_existing->>'model',''))), 120),
    'suffix', left(btrim(coalesce(p_payload->>'suffix', coalesce(v_existing->>'suffix',''))), 120),
    'colour', left(btrim(coalesce(p_payload->>'colour', coalesce(v_existing->>'colour',''))), 120),
    'mobile_aadhaar', left(btrim(coalesce(p_payload->>'mobile_aadhaar', coalesce(v_existing->>'mobile_aadhaar',''))), 30),
    'mobile_fastag', left(btrim(coalesce(p_payload->>'mobile_aadhaar', coalesce(v_existing->>'mobile_fastag',''))), 30),
    'email', left(btrim(coalesce(p_payload->>'email', coalesce(v_existing->>'email',''))), 200),
    'aadhaar_no', left(btrim(coalesce(p_payload->>'aadhaar_no', coalesce(v_existing->>'aadhaar_no',''))), 24),
    'pan_no', upper(left(btrim(coalesce(p_payload->>'pan_no', coalesce(v_existing->>'pan_no',''))), 20)),
    'driving_licence_no', upper(left(btrim(coalesce(p_payload->>'driving_licence_no', coalesce(v_existing->>'driving_licence_no',''))), 40)),
    'insurance_provider', case when lower(btrim(coalesce(p_payload->>'insurance_provider',''))) in ('nippon','direct') then lower(btrim(p_payload->>'insurance_provider')) else coalesce(v_existing->>'insurance_provider','nippon') end,
    'insurance_usage', case when lower(btrim(coalesce(p_payload->>'insurance_usage',''))) in ('private','taxi') then lower(btrim(p_payload->>'insurance_usage')) else coalesce(v_existing->>'insurance_usage','private') end,
    'insurance_ncb', case when lower(btrim(coalesce(p_payload->>'insurance_ncb',''))) in ('yes','no') then lower(btrim(p_payload->>'insurance_ncb')) else coalesce(v_existing->>'insurance_ncb','no') end,
    'insurance_ncb_pct', left(btrim(coalesce(p_payload->>'insurance_ncb_pct', coalesce(v_existing->>'insurance_ncb_pct',''))), 10),
    'insurance_special_request', left(btrim(coalesce(p_payload->>'insurance_special_request', coalesce(v_existing->>'insurance_special_request',''))), 300)
  );

  update file_mov.sales_submissions
  set registration_stage1_data = v_merged
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'insurance.reference_updated', b.id, b.revision, coalesce(actor_name, 'Insurance') || ' verified/updated reference fields');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.save_registration_stage1(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function file_mov.bo_finalise_stage1(uuid, uuid, integer, jsonb) owner to filesdigi_commands;
alter function file_mov.save_insurance_reference_stage1(uuid, uuid, jsonb) owner to filesdigi_commands;

revoke all on function file_mov.save_registration_stage1(uuid, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function file_mov.save_registration_stage1(uuid, uuid, jsonb) to authenticated;

revoke all on function file_mov.bo_finalise_stage1(uuid, uuid, integer, jsonb) from public, anon, authenticated, service_role;
grant execute on function file_mov.bo_finalise_stage1(uuid, uuid, integer, jsonb) to authenticated;

revoke all on function file_mov.save_insurance_reference_stage1(uuid, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function file_mov.save_insurance_reference_stage1(uuid, uuid, jsonb) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

-- ===== Migration: supabase/migrations/20261229000300_bo_insurance_4docs_gate.sql =====
-- Migration: 20261229000300_bo_insurance_4docs_gate.sql
-- 1. Enforce all 4 mandatory KYC documents (Customer Photo, Aadhaar, PAN, Driving Licence)
--    before Back Office can dispatch a booking to Insurance (dispatch_bo_department).
-- 2. Allow BO (alongside SO/TL/Admin) in bo_review/allocated to upload/replace missing
--    customer_photo or driving_licence before dispatching to Insurance.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
begin
  if auth.uid() is null or not file_mov_private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar', 'pan', 'passport', 'voter_id', 'address_proof', 'gst_certificate') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'driving_licence' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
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
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'customer_photo' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or (m.role='TL' and m.team_id=b.team_id)
        or m.role in ('BO', 'Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('sm_review', 'allocated', 'bo_review') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or m.role in ('TL','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','sale_letter','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'sm_review', 'allocated', 'bo_review'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_completed_at is not null) then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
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
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'sm_review', 'allocated', 'bo_review') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'cashier_receipt' and b.deleted_at is null and b.state <> 'archived' and m.role in ('Cashier', 'Admin'))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

create or replace function file_mov.dispatch_bo_department(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_target_dept text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_dept text;
  v_missing_ins_docs text[] := array[]::text[];
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  v_dept := btrim(lower(coalesce(p_target_dept, '')));
  if v_dept not in ('pdi', 'insurance', 'accounts', 'accessories') then
    raise exception 'invalid_target_department' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'dispatch_bo_department',
    'booking', p_booking,
    'revision', p_revision,
    'target_dept', v_dept
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;

  if v_dept = 'pdi' then
    if prep.pdi_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    update file_mov.bo_preparations set pdi_dispatched_at=now(), pdi_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'insurance' then
    if prep.insurance_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null and prep.pdi_status is distinct from 'passed' then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    if not exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='customer_photo' and d.status='ready') then
      v_missing_ins_docs := array_append(v_missing_ins_docs, 'Customer Photo');
    end if;
    if not exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='aadhaar' and d.status='ready') then
      v_missing_ins_docs := array_append(v_missing_ins_docs, 'Aadhaar');
    end if;
    if not exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='pan' and d.status='ready') then
      v_missing_ins_docs := array_append(v_missing_ins_docs, 'PAN');
    end if;
    if not exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind='driving_licence' and d.status='ready') then
      v_missing_ins_docs := array_append(v_missing_ins_docs, 'Driving Licence');
    end if;
    if coalesce(array_length(v_missing_ins_docs, 1), 0) > 0 then
      raise exception 'insurance_4_kyc_docs_required:%', array_to_string(v_missing_ins_docs, ', ') using errcode='22023';
    end if;
    update file_mov.bo_preparations set insurance_dispatched_at=now(), insurance_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accounts' then
    if prep.accounts_dispatched_at is not null then return b.id; end if;
    if prep.insurance_dispatched_at is null then
      raise exception 'insurance_dispatch_required_before_accounts' using errcode='22023';
    end if;
    if prep.insurance_completed_at is null then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
    end if;
    update file_mov.bo_preparations set accounts_dispatched_at=now(), accounts_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accessories' then
    if prep.accessories_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null and prep.pdi_status is distinct from 'passed' then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    update file_mov.bo_preparations set accessories_dispatched_at=now(), accessories_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;
  end if;

  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.dispatched_' || v_dept, b.id, b.revision, v_dept);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov_private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov.dispatch_bo_department(uuid, uuid, integer, text) owner to filesdigi_commands;

revoke all on function file_mov_private.lock_booking_for_document(uuid, text) from public, anon, authenticated, service_role;
revoke all on function file_mov_private.document_object_insert(text) from public, anon, authenticated, service_role;
grant execute on function file_mov_private.document_object_insert(text) to authenticated;
revoke all on function file_mov.dispatch_bo_department(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.dispatch_bo_department(uuid, uuid, integer, text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

-- ===== Migration: supabase/migrations/20261229000400_bo_temp_reg_certificate_gate.sql =====
-- Migration: 20261229000400_bo_temp_reg_certificate_gate.sql
-- Temporary Registration Certificate upload gate:
-- 1. Adds 'temp_registration_certificate' to booking_documents allowed kinds and BO/Admin upload rules.
-- 2. Adds temp_cert_document_id column to bo_preparations.
-- 3. Updates record_road_tax_payment so paying Road Tax NO LONGER auto-completes Temporary Registration.
-- 4. Adds complete_temp_registration RPC requiring Road Tax paid + uploaded 'temp_registration_certificate'.

alter table file_mov.booking_documents
  drop constraint if exists booking_documents_kind_check;

alter table file_mov.booking_documents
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

alter table file_mov.bo_preparations
  add column if not exists temp_cert_document_id uuid references file_mov.booking_documents(id);

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
begin
  if auth.uid() is null or not file_mov_private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from file_mov.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar', 'pan', 'passport', 'voter_id', 'address_proof', 'gst_certificate') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'driving_licence' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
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
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'customer_photo' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or (m.role='TL' and m.team_id=b.team_id)
        or m.role in ('BO', 'Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('sm_review', 'allocated', 'bo_review') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or m.role in ('TL','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','sale_letter','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'temp_registration_certificate' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'sm_review', 'allocated', 'bo_review'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_completed_at is not null) then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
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
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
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
create or replace function file_mov.record_road_tax_payment(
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
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  v_branch uuid;
  v_now timestamptz := now();
begin
  if auth.uid() is null or not file_mov_private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode = '22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  if exists (select 1 from file_mov_private.command_results where actor_id = auth.uid() and operation_id = p_operation) then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
    select result into b.id from file_mov_private.command_results where actor_id = auth.uid() and operation_id = p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id = p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode = '42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid() and m.branch_id = v_branch and m.active and s.active
      and m.role in ('Accounts', 'Admin') for share of m, s;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;

  select * into prep from file_mov.bo_preparations where booking_id = b.id for update;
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
    perform 1 from file_mov.booking_documents
      where id = p_document_id and booking_id = b.id and kind = 'road_tax_receipt' and status in ('ready', 'finalized');
    if not found then raise exception 'invalid_tax_document' using errcode = '22023'; end if;
  end if;

  insert into file_mov.accounts_records(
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

  update file_mov.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.road_tax_recorded', b.id, b.revision,
    'Kerala road tax payment challan ' || btrim(p_receipt_no) || ' recorded for Rs. ' || p_amount::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd', 'record_road_tax_payment', 'booking', b.id, 'receipt', btrim(p_receipt_no)), b.id);

  return b.id;
end $$;

-- BO completes Temporary Registration ONLY after uploading Temporary Registration Certificate
-- (and after Accounts has paid Road Tax).
create or replace function file_mov.complete_temp_registration(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_document_id uuid,
  p_temp_reg_no text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  acc file_mov.accounts_records;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_temp_reg_no text := upper(btrim(coalesce(p_temp_reg_no, '')));
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not file_mov_private.is_active() then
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

  select * into saved from file_mov_private.command_results where actor_id = auth.uid() and operation_id = p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode = '22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode = '42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid() and m.branch_id = b.branch_id and m.active and s.active
      and m.role in ('BO', 'Admin') for share of m, s;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  if b.state = 'archived' then raise exception 'forbidden' using errcode = '42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;

  if coalesce(b.data->>'registration_type', '') <> 'temporary' then
    raise exception 'temp_registration_required' using errcode = '22023';
  end if;

  select * into acc from file_mov.accounts_records where booking_id = b.id;
  if not found or btrim(coalesce(acc.road_tax_receipt_no, '')) = '' then
    raise exception 'road_tax_payment_required' using errcode = '22023';
  end if;

  if p_document_id is null then
    raise exception 'temp_reg_certificate_required' using errcode = '22023';
  end if;
  perform 1 from file_mov.booking_documents d
    where d.id = p_document_id
      and d.booking_id = b.id
      and d.kind = 'temp_registration_certificate'
      and d.status in ('ready', 'finalized');
  if not found then
    raise exception 'temp_reg_certificate_required' using errcode = '22023';
  end if;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from file_mov.bo_preparations where booking_id = b.id for update;

  update file_mov.bo_preparations set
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

  update file_mov.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id = auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'rto.temporary_registration_completed',
    b.id,
    b.revision,
    'Temporary registration completed with certificate doc ' || p_document_id::text ||
      case when v_temp_reg_no <> '' then ' (' || v_temp_reg_no || ')' else '' end
  );

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov_private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) owner to filesdigi_commands;
alter function file_mov.complete_temp_registration(uuid, uuid, integer, uuid, text) owner to filesdigi_commands;

revoke all on function file_mov_private.lock_booking_for_document(uuid, text) from public, anon, authenticated, service_role;
revoke all on function file_mov_private.document_object_insert(text) from public, anon, authenticated, service_role;
grant execute on function file_mov_private.document_object_insert(text) to authenticated;

revoke all on function file_mov.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_road_tax_payment(uuid, uuid, integer, text, numeric, text, date, uuid) to authenticated;

revoke all on function file_mov.complete_temp_registration(uuid, uuid, integer, uuid, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.complete_temp_registration(uuid, uuid, integer, uuid, text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

-- ===== Migration: supabase/migrations/20261229000500_allow_financier_branch_in_draft.sql =====
-- Migration: 20261229000500_allow_financier_branch_in_draft.sql
-- Adds 'financier_branch' to file_mov_private.valid_booking_draft allowed keys so SO booking draft saves
-- (which serialize all bookingFields including financier_branch) pass validation.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov_private.valid_booking_draft(p_data jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  item record;
  value text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 24000 then
    return false;
  end if;

  for item in select * from jsonb_each(p_data) loop
    if item.key <> all(array[
      'customer_code','booking_number','enquiry_number','booking_date','tl_name',
      'gst_billing','registration_type','customer_name','communication_address',
      'contact_person','mobile','email','pin','model','model_2','suffix_1','suffix_2','colour_1','colour_2',
      'interior_colour','special_request','registration_same','registration_name',
      'registration_address','registration_pin','registration_model','registration_suffix',
      'registration_colour','requested_discount','discount_items','existing_customer','discount_notes',
      'purchase_mode','financier_name','financier_branch','nominee_name','nominee_relation','likely_delivery_date'
    ]) or jsonb_typeof(item.value) <> 'string' then
      return false;
    end if;

    value := item.value #>> '{}';
    if length(value) > (
      case
        when item.key = 'discount_items' then 4000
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
    begin
      perform (p_data->>'booking_date')::date;
    exception when others then
      return false;
    end;
  end if;

  if coalesce(p_data->>'likely_delivery_date','') <> '' then
    if p_data->>'likely_delivery_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    begin
      perform (p_data->>'likely_delivery_date')::date;
    exception when others then
      return false;
    end;
  end if;

  return coalesce(p_data->>'pin','') ~ '^$|^[0-9]{6}$'
     and coalesce(p_data->>'registration_pin','') ~ '^$|^[0-9]{6}$'
     and coalesce(p_data->>'requested_discount','') ~ '^$|^[0-9]{1,8}(\.[0-9]{1,2})?$';
end $$;

alter function file_mov_private.valid_booking_draft(jsonb) owner to filesdigi_commands;
revoke all on function file_mov_private.valid_booking_draft(jsonb) from public, anon, authenticated, service_role;
revoke create on schema file_mov, file_mov_private from filesdigi_commands;

commit;

notify pgrst, 'reload schema';
