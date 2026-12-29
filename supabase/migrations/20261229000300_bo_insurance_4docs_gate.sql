-- Migration: 20261229000300_bo_insurance_4docs_gate.sql
-- 1. Enforce all 4 mandatory KYC documents (Customer Photo, Aadhaar, PAN, Driving Licence)
--    before Back Office can dispatch a booking to Insurance (dispatch_bo_department).
-- 2. Allow BO (alongside SO/TL/Admin) in bo_review/allocated to upload/replace missing
--    customer_photo or driving_licence before dispatching to Insurance.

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

create or replace function public.dispatch_bo_department(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_target_dept text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_dept text;
  v_missing_ins_docs text[] := array[]::text[];
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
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

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  insert into public.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from public.bo_preparations where booking_id=b.id for update;

  if v_dept = 'pdi' then
    if prep.pdi_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    update public.bo_preparations set pdi_dispatched_at=now(), pdi_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'insurance' then
    if prep.insurance_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null and prep.pdi_status is distinct from 'passed' then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    if not exists(select 1 from public.booking_documents d where d.booking_id=b.id and d.kind='customer_photo' and d.status='ready') then
      v_missing_ins_docs := array_append(v_missing_ins_docs, 'Customer Photo');
    end if;
    if not exists(select 1 from public.booking_documents d where d.booking_id=b.id and d.kind='aadhaar' and d.status='ready') then
      v_missing_ins_docs := array_append(v_missing_ins_docs, 'Aadhaar');
    end if;
    if not exists(select 1 from public.booking_documents d where d.booking_id=b.id and d.kind='pan' and d.status='ready') then
      v_missing_ins_docs := array_append(v_missing_ins_docs, 'PAN');
    end if;
    if not exists(select 1 from public.booking_documents d where d.booking_id=b.id and d.kind='driving_licence' and d.status='ready') then
      v_missing_ins_docs := array_append(v_missing_ins_docs, 'Driving Licence');
    end if;
    if coalesce(array_length(v_missing_ins_docs, 1), 0) > 0 then
      raise exception 'insurance_4_kyc_docs_required:%', array_to_string(v_missing_ins_docs, ', ') using errcode='22023';
    end if;
    update public.bo_preparations set insurance_dispatched_at=now(), insurance_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accounts' then
    if prep.accounts_dispatched_at is not null then return b.id; end if;
    if prep.insurance_dispatched_at is null then
      raise exception 'insurance_dispatch_required_before_accounts' using errcode='22023';
    end if;
    if prep.insurance_completed_at is null then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
    end if;
    update public.bo_preparations set accounts_dispatched_at=now(), accounts_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accessories' then
    if prep.accessories_dispatched_at is not null then return b.id; end if;
    if prep.bo_stage1_finalised_at is null and prep.pdi_status is distinct from 'passed' then
      raise exception 'bo_stage1_finalisation_required' using errcode='22023';
    end if;
    update public.bo_preparations set accessories_dispatched_at=now(), accessories_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;
  end if;

  update public.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.dispatched_' || v_dept, b.id, b.revision, v_dept);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function private.document_object_insert(text) owner to filesdigi_commands;
alter function public.dispatch_bo_department(uuid, uuid, integer, text) owner to filesdigi_commands;

revoke all on function private.lock_booking_for_document(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.document_object_insert(text) from public, anon, authenticated, service_role;
grant execute on function private.document_object_insert(text) to authenticated;
revoke all on function public.dispatch_bo_department(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.dispatch_bo_department(uuid, uuid, integer, text) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
