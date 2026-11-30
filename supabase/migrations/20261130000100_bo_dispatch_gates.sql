-- Migration: 20261130000100_bo_dispatch_gates.sql
-- Enforces Back Office departmental handover unlocking sequence:
-- 1. Insurance dispatch requires BO preparation complete (PDI passed, VAHAN entered).
-- 2. Accounts dispatch strictly requires insurance completion (Rule D-16: insurance precedes invoicing).
-- 3. Accessories dispatch requires accounts dispatch.
-- Also ensures BO actions can be performed when booking is allocated or in bo_review, transitioning to bo_review.

-- 1. Document locking for BO in allocated or bo_review
create or replace function private.lock_booking_for_document(p_booking uuid, p_kind text) returns public.bookings
language plpgsql security definer set search_path='' as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  if p_kind in ('aadhaar','pan') then
    if not private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;
  elsif p_kind in ('form20','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO', 'Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  elsif p_kind = 'payment_receipt' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
        or m.role='Cashier'
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

-- 2. record_bo_pdi
create or replace function public.record_bo_pdi(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_status text,
  p_inspector text,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_status text;
  v_inspector text;
  v_notes text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_status := btrim(lower(coalesce(p_status, '')));
  if v_status not in ('passed', 'rework', 'pending') then raise exception 'invalid_pdi_status' using errcode='22023'; end if;
  v_inspector := btrim(coalesce(p_inspector, ''));
  if length(v_inspector) < 2 or length(v_inspector) > 100 then raise exception 'inspector_name_required' using errcode='22023'; end if;
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');
  if length(coalesce(v_notes, '')) > 1000 then raise exception 'notes_too_long' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_bo_pdi',
    'booking', p_booking,
    'revision', p_revision,
    'status', v_status,
    'inspector', v_inspector,
    'notes', v_notes
  );

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update public.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into public.bo_preparations(booking_id, branch_id, pdi_status, pdi_completed_by, pdi_completed_at, pdi_inspector_name, pdi_notes, updated_at)
    values(b.id, b.branch_id, v_status, auth.uid(), now(), v_inspector, v_notes, now())
  on conflict (booking_id) do update set
    pdi_status=excluded.pdi_status,
    pdi_completed_by=excluded.pdi_completed_by,
    pdi_completed_at=excluded.pdi_completed_at,
    pdi_inspector_name=excluded.pdi_inspector_name,
    pdi_notes=excluded.pdi_notes,
    updated_at=now();

  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.pdi_recorded', b.id, b.revision, v_status);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 3. record_bo_vahan_and_statutory
create or replace function public.record_bo_vahan_and_statutory(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_vahan_app_no text default null,
  p_form20_signed boolean default false,
  p_disclaimer_signed boolean default false
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_vahan text;
  v_f20 boolean;
  v_disc boolean;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_vahan := nullif(btrim(coalesce(p_vahan_app_no, '')), '');
  if v_vahan is not null and (length(v_vahan) < 3 or length(v_vahan) > 100) then
    raise exception 'invalid_vahan_app_no' using errcode='22023';
  end if;
  v_f20 := coalesce(p_form20_signed, false);
  v_disc := coalesce(p_disclaimer_signed, false);

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_bo_vahan_and_statutory',
    'booking', p_booking,
    'revision', p_revision,
    'vahan_app_no', v_vahan,
    'form20_signed', v_f20,
    'disclaimer_signed', v_disc
  );

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update public.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into public.bo_preparations(
    booking_id, branch_id, vahan_app_no, vahan_entered_by, vahan_entered_at,
    form20_signed, disclaimer_signed, documents_completed_by, documents_completed_at, updated_at
  ) values (
    b.id, b.branch_id, v_vahan, auth.uid(), now(),
    v_f20, v_disc, auth.uid(), now(), now()
  )
  on conflict (booking_id) do update set
    vahan_app_no=coalesce(excluded.vahan_app_no, bo_preparations.vahan_app_no),
    vahan_entered_by=case when excluded.vahan_app_no is not null then excluded.vahan_entered_by else bo_preparations.vahan_entered_by end,
    vahan_entered_at=case when excluded.vahan_app_no is not null then excluded.vahan_entered_at else bo_preparations.vahan_entered_at end,
    form20_signed=excluded.form20_signed,
    disclaimer_signed=excluded.disclaimer_signed,
    documents_completed_by=auth.uid(),
    documents_completed_at=now(),
    updated_at=now();

  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.vahan_and_statutory_recorded', b.id, b.revision, coalesce(v_vahan, ''));

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 4. dispatch_bo_department
create or replace function public.dispatch_bo_department(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_target_dept text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_dept text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_dept := btrim(lower(coalesce(p_target_dept, '')));
  if v_dept not in ('insurance', 'accounts', 'accessories') then
    raise exception 'invalid_target_department' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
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

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  insert into public.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from public.bo_preparations where booking_id=b.id for update;

  if v_dept = 'insurance' then
    if prep.insurance_dispatched_at is not null then return b.id; end if;
    if prep.pdi_status is distinct from 'passed' then
      raise exception 'pdi_passed_required_for_insurance' using errcode='22023';
    end if;
    if nullif(btrim(coalesce(prep.vahan_app_no, '')), '') is null then
      raise exception 'vahan_entry_required_for_insurance' using errcode='22023';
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
    if prep.accounts_dispatched_at is null then
      raise exception 'accounts_dispatch_required_before_accessories' using errcode='22023';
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

alter function public.record_bo_pdi(uuid, uuid, integer, text, text, text) owner to filesdigi_commands;
grant execute on function public.record_bo_pdi(uuid, uuid, integer, text, text, text) to authenticated;

alter function public.record_bo_vahan_and_statutory(uuid, uuid, integer, text, boolean, boolean) owner to filesdigi_commands;
grant execute on function public.record_bo_vahan_and_statutory(uuid, uuid, integer, text, boolean, boolean) to authenticated;

alter function public.dispatch_bo_department(uuid, uuid, integer, text) owner to filesdigi_commands;
revoke all on function public.dispatch_bo_department(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.dispatch_bo_department(uuid, uuid, integer, text) to authenticated;
