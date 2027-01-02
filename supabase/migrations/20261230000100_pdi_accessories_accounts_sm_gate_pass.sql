-- Migration: 20261230000100_pdi_accessories_accounts_sm_gate_pass.sql
-- Post-registration fulfilment pipeline:
--   1. PDI confirmation & send-to-Accounts handoff (`pdi_sent_to_accounts_at`, `send_pdi_to_accounts`).
--   2. Accessories confirmation & send-to-Accounts handoff (`accessories_sent_to_accounts_at`, `send_accessories_to_accounts`).
--   3. Accounts Final Clearance (`record_financial_closure`) gated on registration completion + PDI & Accessories handoffs.
--   4. Sales Manager 1-Page Gate Pass Approval (`delivery_records.sm_gate_pass_approved_at`, `approve_sm_gate_pass`).

grant create on schema public, private to filesdigi_commands;

alter table public.bo_preparations
  add column if not exists pdi_sent_to_accounts_at timestamptz null,
  add column if not exists pdi_sent_to_accounts_by uuid null references public.staff(id),
  add column if not exists pdi_sent_to_accounts_by_name text null,
  add column if not exists accessories_sent_to_accounts_at timestamptz null,
  add column if not exists accessories_sent_to_accounts_by uuid null references public.staff(id),
  add column if not exists accessories_sent_to_accounts_by_name text null;

alter table public.delivery_records
  add column if not exists sm_gate_pass_approved_at timestamptz null,
  add column if not exists sm_gate_pass_approved_by uuid null references public.staff(id),
  add column if not exists sm_gate_pass_approved_by_name text null,
  add column if not exists sm_gate_pass_no text null check(sm_gate_pass_no is null or length(sm_gate_pass_no) between 1 and 64),
  add column if not exists sm_gate_pass_notes text null check(sm_gate_pass_notes is null or length(sm_gate_pass_notes) <= 500);

alter table public.delivery_records
  drop constraint if exists delivery_records_status_check;

alter table public.delivery_records
  add constraint delivery_records_status_check
  check(status in ('pending', 'financial_closed', 'sm_gate_pass_approved', 'gate_pass_issued', 'delivered', 'file_returned', 'archived'));

-- Keep Accounts visibility aligned if PDI or Accessories sent a file to Accounts
create or replace function private.can_read_booking_id(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.bookings b
    where b.id = p_booking and (
      private.can_read_booking(b.branch_id, b.team_id, b.so_id)
      or exists(
        select 1 from public.memberships m
        where m.staff_id = auth.uid()
          and m.active
          and m.branch_id = b.branch_id
          and m.role in ('Cashier', 'Finance')
      )
      or (
        b.state not in ('draft', 'cashier_review', 'tl_review', 'sm_review') and exists(
          select 1 from public.memberships m
          where m.staff_id = auth.uid()
            and m.active
            and m.branch_id = b.branch_id
            and (
              m.role in ('Admin', 'BO', 'Finance')
              or (
                m.role = 'PDI'
                and exists(select 1 from public.bo_preparations p where p.booking_id = b.id and p.pdi_dispatched_at is not null)
              )
              or (
                m.role = 'Insurance'
                and exists(select 1 from public.bo_preparations p where p.booking_id = b.id and p.insurance_dispatched_at is not null)
              )
              or (
                m.role in ('Accounts', 'Cashier')
                and exists(
                  select 1 from public.bo_preparations p
                  where p.booking_id = b.id
                    and (
                      p.accounts_dispatched_at is not null
                      or p.pdi_sent_to_accounts_at is not null
                      or p.accessories_sent_to_accounts_at is not null
                    )
                )
              )
              or (
                m.role = 'Accessories'
                and exists(select 1 from public.bo_preparations p where p.booking_id = b.id and p.accessories_dispatched_at is not null)
              )
              or (
                m.role = 'Security'
                and (
                  exists(select 1 from public.delivery_records d where d.booking_id = b.id and (d.financial_closure_at is not null or d.sm_gate_pass_approved_at is not null))
                  or b.state in ('bo_review', 'archived')
                )
              )
            )
        )
      )
    )
  )
$$;

-- 1. PDI confirms Passed inspection & sends file to Accounts for clearance
create or replace function public.send_pdi_to_accounts(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  req jsonb;
  saved private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'send_pdi_to_accounts', 'booking', p_booking, 'revision', p_revision);
  select * into saved from private.command_results where actor_id = auth.uid() and operation_id = p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode = '22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode = '42501'; end if;
  if b.state not in ('bo_review', 'allocated', 'delivered') then raise exception 'forbidden' using errcode = '42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;

  select m.role into caller_role
  from public.memberships m join public.staff s on s.id = m.staff_id
  where m.staff_id = auth.uid() and m.branch_id = b.branch_id and m.active and s.active
    and m.role in ('PDI', 'BO', 'Admin')
  order by case m.role when 'PDI' then 1 when 'BO' then 2 else 3 end
  limit 1;
  if caller_role is null then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into prep from public.bo_preparations where booking_id = b.id for update;
  if not found or (caller_role = 'PDI' and prep.pdi_dispatched_at is null) then
    raise exception 'pdi_not_dispatched' using errcode = '42501';
  end if;
  if coalesce(prep.pdi_status, 'pending') <> 'passed' then
    raise exception 'pdi_pass_required_before_accounts_send' using errcode = '22023';
  end if;

  select display_name into actor_name from public.staff where id = auth.uid();

  update public.bo_preparations set
    pdi_completed_at = coalesce(pdi_completed_at, v_now),
    pdi_completed_by = coalesce(pdi_completed_by, auth.uid()),
    pdi_sent_to_accounts_at = coalesce(pdi_sent_to_accounts_at, v_now),
    pdi_sent_to_accounts_by = auth.uid(),
    pdi_sent_to_accounts_by_name = actor_name,
    updated_at = v_now
  where booking_id = b.id;

  update public.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'pdi.sent_to_accounts', b.id, b.revision,
      'PDI inspection confirmed Passed and sent to Accounts for clearance by ' || coalesce(actor_name, 'PDI'));

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 2. Accessories confirms completion (billed + margin signed, OR explicit NIL accessories) & sends to Accounts
create or replace function public.send_accessories_to_accounts(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_no_accessories boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  v_acc public.accessories_records;
  req jsonb;
  saved private.command_results;
  actor_name text;
  caller_role text;
  v_no_acc boolean := coalesce(p_no_accessories, false);
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'send_accessories_to_accounts', 'booking', p_booking, 'revision', p_revision, 'no_accessories', v_no_acc);
  select * into saved from private.command_results where actor_id = auth.uid() and operation_id = p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode = '22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode = '42501'; end if;
  if b.state not in ('bo_review', 'allocated', 'delivered') then raise exception 'forbidden' using errcode = '42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;

  select m.role into caller_role
  from public.memberships m join public.staff s on s.id = m.staff_id
  where m.staff_id = auth.uid() and m.branch_id = b.branch_id and m.active and s.active
    and m.role in ('Accessories', 'BO', 'Admin')
  order by case m.role when 'Accessories' then 1 when 'BO' then 2 else 3 end
  limit 1;
  if caller_role is null then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into prep from public.bo_preparations where booking_id = b.id for update;
  if not found or (caller_role = 'Accessories' and prep.accessories_dispatched_at is null) then
    raise exception 'accessories_not_dispatched' using errcode = '42501';
  end if;

  select * into v_acc from public.accessories_records where booking_id = b.id for update;

  if v_no_acc then
    if v_acc.id is not null and v_acc.bill_number is not null then
      raise exception 'accessories_bill_already_recorded' using errcode = '22023';
    end if;
    insert into public.accessories_records (
      booking_id, branch_id, items, stock_status,
      parts_amount, labour_amount, total_bill_amount, cost_amount, profit_loss_amount, margin_percentage,
      margin_signed, margin_signed_by, margin_signed_at, payment_status, status,
      bo_forwarded_at, bo_forwarded_by, updated_at
    ) values (
      b.id, b.branch_id, '[]'::jsonb, 'full_stock',
      0, 0, 0, 0, 0, 0,
      true, auth.uid(), v_now, 'foc_scheme', 'forwarded_bo',
      v_now, auth.uid(), v_now
    )
    on conflict (booking_id) do update set
      stock_status = 'full_stock',
      total_bill_amount = 0,
      cost_amount = 0,
      profit_loss_amount = 0,
      margin_percentage = 0,
      margin_signed = true,
      margin_signed_by = auth.uid(),
      margin_signed_at = coalesce(accessories_records.margin_signed_at, v_now),
      payment_status = 'foc_scheme',
      status = 'forwarded_bo',
      bo_forwarded_at = coalesce(accessories_records.bo_forwarded_at, v_now),
      bo_forwarded_by = coalesce(accessories_records.bo_forwarded_by, auth.uid()),
      updated_at = v_now;
  else
    if v_acc.id is null or v_acc.bill_number is null then
      raise exception 'bill_missing' using errcode = '22023';
    end if;
    if not v_acc.margin_signed then
      raise exception 'margin_signature_required' using errcode = '22023';
    end if;
    update public.accessories_records set
      status = 'forwarded_bo',
      bo_forwarded_at = coalesce(bo_forwarded_at, v_now),
      bo_forwarded_by = coalesce(bo_forwarded_by, auth.uid()),
      updated_at = v_now
    where booking_id = b.id;
  end if;

  select display_name into actor_name from public.staff where id = auth.uid();

  update public.bo_preparations set
    accessories_completed_at = coalesce(accessories_completed_at, v_now),
    accessories_completed_by = coalesce(accessories_completed_by, auth.uid()),
    accessories_sent_to_accounts_at = coalesce(accessories_sent_to_accounts_at, v_now),
    accessories_sent_to_accounts_by = auth.uid(),
    accessories_sent_to_accounts_by_name = actor_name,
    updated_at = v_now
  where booking_id = b.id;

  update public.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'accessories.sent_to_accounts', b.id, b.revision,
      case when v_no_acc
        then 'No Accessories (NIL) confirmed and sent to Accounts for clearance by ' || coalesce(actor_name, 'Accessories')
        else 'Accessories fitment, bill, and margin confirmed and sent to Accounts for clearance by ' || coalesce(actor_name, 'Accessories')
      end);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- Keep legacy forward_accessories_to_accounts synced with accessories_sent_to_accounts_at
create or replace function public.forward_accessories_to_accounts(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  v_rec public.accessories_records;
  v_branch uuid;
  actor_name text;
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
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
      and m.role in ('BO', 'Accessories', 'Admin') for share of m, s;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into b from public.bookings where id = p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;

  select * into v_rec from public.accessories_records where booking_id = b.id;
  if not found or not v_rec.margin_signed then
    raise exception 'invalid_submission_state' using errcode = '22023';
  end if;

  select display_name into actor_name from public.staff where id = auth.uid();

  update public.accessories_records set
    status = 'forwarded_bo',
    bo_forwarded_at = coalesce(bo_forwarded_at, v_now),
    bo_forwarded_by = coalesce(bo_forwarded_by, auth.uid()),
    updated_at = v_now
  where booking_id = b.id;

  update public.bo_preparations set
    accessories_completed_at = coalesce(accessories_completed_at, v_now),
    accessories_completed_by = coalesce(accessories_completed_by, auth.uid()),
    accessories_sent_to_accounts_at = coalesce(accessories_sent_to_accounts_at, v_now),
    accessories_sent_to_accounts_by = coalesce(accessories_sent_to_accounts_by, auth.uid()),
    accessories_sent_to_accounts_by_name = coalesce(accessories_sent_to_accounts_by_name, actor_name),
    updated_at = v_now
  where booking_id = b.id;

  update public.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'accessories.forwarded_to_accounts', b.id, b.revision,
    'Forwarded accessory bills to Accounts for final clearance');

  insert into private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd', 'forward_accessories_to_accounts', 'booking', b.id), b.id);
  return b.id;
end $$;

-- 3. Accounts Final Clearance / Financial Closure:
--    Requires Accounts Stage 1+Tax completion, Registration completed, PDI sent to Accounts, and Accessories sent to Accounts.
create or replace function public.record_financial_closure(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'record_financial_closure', 'booking', p_booking, 'revision', p_revision, 'notes', v_notes);
  select * into saved from private.command_results where actor_id = auth.uid() and operation_id = p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode = '22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid() and m.branch_id = b.branch_id and m.active and s.active
      and m.role in ('Accounts', 'Admin') for share of m, s;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into prep from public.bo_preparations where booking_id = b.id for update;
  if not found or prep.accounts_completed_at is null then
    raise exception 'accounts_clearance_required' using errcode = '22023';
  end if;

  if prep.reg_completed_at is null and prep.rto_completed_at is null then
    raise exception 'registration_completion_required' using errcode = '22023';
  end if;

  if prep.pdi_dispatched_at is not null and prep.pdi_sent_to_accounts_at is null then
    raise exception 'pdi_clearance_required' using errcode = '22023';
  end if;

  if prep.accessories_dispatched_at is not null
     and prep.accessories_sent_to_accounts_at is null
     and not exists (select 1 from public.accessories_records ar where ar.booking_id = b.id and ar.bo_forwarded_at is not null)
  then
    raise exception 'accessories_clearance_required' using errcode = '22023';
  end if;

  if exists (select 1 from public.accessories_records ar where ar.booking_id = b.id and ar.bill_number is not null and not ar.margin_signed) then
    raise exception 'accessories_margin_sign_required' using errcode = '22023';
  end if;

  if b.revision <> p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;

  insert into public.delivery_records(
    booking_id, branch_id, financial_closure_at, financial_closure_by, financial_closure_notes, status, updated_at
  ) values (
    b.id, b.branch_id, v_now, auth.uid(), v_notes, 'financial_closed', v_now
  )
  on conflict (booking_id) do update set
    financial_closure_at = coalesce(delivery_records.financial_closure_at, v_now),
    financial_closure_by = auth.uid(),
    financial_closure_notes = coalesce(v_notes, delivery_records.financial_closure_notes),
    status = case when delivery_records.status in ('sm_gate_pass_approved', 'gate_pass_issued', 'delivered', 'file_returned', 'archived') then delivery_records.status else 'financial_closed' end,
    updated_at = v_now;

  select display_name into actor_name from public.staff where id = auth.uid();
  update public.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.financial_closure', b.id, b.revision,
    'Accounts completed final clearance (Registration, PDI, Accessories & Commercials verified); sent to SO & SM for Gate Pass approval');

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 4. Sales Manager Final Gate Pass Approval (1-Page Format) after Accounts Final Clearance
create or replace function public.approve_sm_gate_pass(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_gate_pass_no text default null,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  delv public.delivery_records;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_pass_no text;
  v_notes text := nullif(left(btrim(coalesce(p_notes, '')), 500), '');
  v_now timestamptz := now();
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_pass_no := nullif(upper(btrim(coalesce(p_gate_pass_no, ''))), '');
  if v_pass_no is not null and length(v_pass_no) > 64 then
    raise exception 'invalid_gate_pass_no' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'approve_sm_gate_pass',
    'booking', p_booking,
    'revision', p_revision,
    'gate_pass_no', v_pass_no,
    'notes', v_notes
  );
  select * into saved from private.command_results where actor_id = auth.uid() and operation_id = p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode = '22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid() and m.branch_id = b.branch_id and m.active and s.active
      and m.role in ('SM', 'Admin') for share of m, s;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into delv from public.delivery_records where booking_id = b.id for update;
  if not found or delv.financial_closure_at is null then
    raise exception 'accounts_financial_closure_required' using errcode = '22023';
  end if;

  if b.revision <> p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;

  if v_pass_no is null then
    v_pass_no := 'GP-' || coalesce(
      nullif(regexp_replace(upper(coalesce(b.data->>'booking_number', '')), '[^A-Z0-9]', '', 'g'), ''),
      upper(left(b.id::text, 6))
    );
  end if;

  select display_name into actor_name from public.staff where id = auth.uid();

  update public.delivery_records set
    sm_gate_pass_approved_at = coalesce(sm_gate_pass_approved_at, v_now),
    sm_gate_pass_approved_by = auth.uid(),
    sm_gate_pass_approved_by_name = actor_name,
    sm_gate_pass_no = coalesce(sm_gate_pass_no, v_pass_no),
    sm_gate_pass_notes = coalesce(v_notes, sm_gate_pass_notes),
    gate_pass_no = coalesce(gate_pass_no, v_pass_no),
    status = case
      when status in ('gate_pass_issued', 'delivered', 'file_returned', 'archived') then status
      else 'sm_gate_pass_approved'
    end,
    updated_at = v_now
  where booking_id = b.id;

  update public.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'sm.gate_pass_approved', b.id, b.revision,
      'Sales Manager approved final 1-page Gate Pass #' || v_pass_no || ' by ' || coalesce(actor_name, 'SM'));

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function private.can_read_booking_id(uuid) owner to filesdigi_commands;
alter function public.send_pdi_to_accounts(uuid, uuid, integer) owner to filesdigi_commands;
alter function public.send_accessories_to_accounts(uuid, uuid, integer, boolean) owner to filesdigi_commands;
alter function public.forward_accessories_to_accounts(uuid, uuid, integer) owner to filesdigi_commands;
alter function public.record_financial_closure(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function public.approve_sm_gate_pass(uuid, uuid, integer, text, text) owner to filesdigi_commands;

revoke all on function public.send_pdi_to_accounts(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.send_pdi_to_accounts(uuid, uuid, integer) to authenticated;

revoke all on function public.send_accessories_to_accounts(uuid, uuid, integer, boolean) from public, anon, authenticated, service_role;
grant execute on function public.send_accessories_to_accounts(uuid, uuid, integer, boolean) to authenticated;

revoke all on function public.forward_accessories_to_accounts(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.forward_accessories_to_accounts(uuid, uuid, integer) to authenticated;

revoke all on function public.record_financial_closure(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.record_financial_closure(uuid, uuid, integer, text) to authenticated;

revoke all on function public.approve_sm_gate_pass(uuid, uuid, integer, text, text) from public, anon, authenticated, service_role;
grant execute on function public.approve_sm_gate_pass(uuid, uuid, integer, text, text) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
