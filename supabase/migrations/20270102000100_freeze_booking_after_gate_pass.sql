-- Freeze the entire portal file for a booking once Sales Manager issues its 1-page Gate Pass.
-- Enforces read-only protection at the database/trigger boundary while allowing only authorized
-- post-Gate-Pass Security exit & final Archive transitions (`issue_gate_pass`, `record_vehicle_delivery`,
-- `return_file_to_accounts`, `record_final_archive`) and monthly Finance P&L close (`month_closed_*`).

-- 1. Allow all branch portal roles (including Insurance, PDI, TL) to read delivery_records
--    so every department workbench can observe Gate Pass freeze state accurately.
drop policy if exists delivery_records_read on public.delivery_records;
create policy delivery_records_read on public.delivery_records
  for select to authenticated
  using (
    exists (
      select 1
      from public.memberships m
      where m.branch_id = delivery_records.branch_id
        and m.staff_id = auth.uid()
        and m.active
        and (
          m.role = any (array[
            'Security'::public.staff_role,
            'Accounts'::public.staff_role,
            'Cashier'::public.staff_role,
            'Finance'::public.staff_role,
            'BO'::public.staff_role,
            'SM'::public.staff_role,
            'Admin'::public.staff_role,
            'Accessories'::public.staff_role,
            'Insurance'::public.staff_role,
            'PDI'::public.staff_role,
            'TL'::public.staff_role
          ])
          or exists (
            select 1
            from public.bookings b
            where b.id = delivery_records.booking_id
              and b.team_id = m.team_id
          )
        )
    )
  );

-- 2. Freeze check helper: returns true once SM approves/issues the 1-page Gate Pass (or Security issues exit pass).
create or replace function private.is_booking_gate_pass_frozen(p_booking uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
    from public.delivery_records dr
    where dr.booking_id = p_booking
      and (dr.sm_gate_pass_approved_at is not null or dr.gate_pass_no is not null)
  )
$$;

-- 3. Trigger enforcing the freeze across domain tables.
create or replace function private.enforce_gate_pass_freeze()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_booking_id uuid;
begin
  if tg_table_name = 'bookings' then
    v_booking_id := coalesce(new.id, old.id);
    if current_setting('filesdigi.gate_pass_exit_bypass', true) = 'on' then
      return coalesce(new, old);
    end if;
    if private.is_booking_gate_pass_frozen(v_booking_id) then
      raise exception 'gate_pass_frozen' using errcode = '22023';
    end if;
    return coalesce(new, old);
  end if;

  v_booking_id := coalesce(new.booking_id, old.booking_id);
  if v_booking_id is null or not private.is_booking_gate_pass_frozen(v_booking_id) then
    return coalesce(new, old);
  end if;

  if tg_table_name = 'booking_documents' then
    if coalesce(new.kind, old.kind) in ('gate_pass', 'delivery_acknowledgment') then
      return coalesce(new, old);
    end if;
    raise exception 'gate_pass_frozen' using errcode = '22023';
  end if;

  if tg_table_name = 'finance_ledger_entries' and tg_op = 'UPDATE' then
    -- Permit monthly P&L lock/reopen metadata updates while keeping customer deal/ledger figures frozen.
    if row(
      old.finance_company, old.dsa_dma, old.finance_commission, old.finance_subvention,
      old.finance_balance, old.insurance_commission, old.tkm_non_target, old.tkm_target,
      old.incentive_so, old.incentive_insurance, old.incentive_finance, old.incentive_accessories,
      old.dealer_discount, old.veh_margin, old.acc_incentive, old.admn_incentive,
      old.kmpl_interest, old.other_income, old.other_expense, old.nett_profit,
      old.remarks, old.cheque_responsibility_no, old.cheque_responsibility_amt,
      old.cheque_responsibility_date, old.finance_type, old.finance_non_inhouse_reason,
      old.outer_finance_bank, old.outer_finance_roi, old.finance_case_comments
    ) is not distinct from row(
      new.finance_company, new.dsa_dma, new.finance_commission, new.finance_subvention,
      new.finance_balance, new.insurance_commission, new.tkm_non_target, new.tkm_target,
      new.incentive_so, new.incentive_insurance, new.incentive_finance, new.incentive_accessories,
      new.dealer_discount, new.veh_margin, new.acc_incentive, new.admn_incentive,
      new.kmpl_interest, new.other_income, new.other_expense, new.nett_profit,
      new.remarks, new.cheque_responsibility_no, new.cheque_responsibility_amt,
      new.cheque_responsibility_date, new.finance_type, new.finance_non_inhouse_reason,
      new.outer_finance_bank, new.outer_finance_roi, new.finance_case_comments
    ) then
      return new;
    end if;
    raise exception 'gate_pass_frozen' using errcode = '22023';
  end if;

  raise exception 'gate_pass_frozen' using errcode = '22023';
end $$;

drop trigger if exists bookings_gate_pass_freeze on public.bookings;
create trigger bookings_gate_pass_freeze
  before update or delete on public.bookings
  for each row execute function private.enforce_gate_pass_freeze();

drop trigger if exists booking_payments_gate_pass_freeze on public.booking_payments;
create trigger booking_payments_gate_pass_freeze
  before insert or update or delete on public.booking_payments
  for each row execute function private.enforce_gate_pass_freeze();

drop trigger if exists booking_documents_gate_pass_freeze on public.booking_documents;
create trigger booking_documents_gate_pass_freeze
  before insert or update or delete on public.booking_documents
  for each row execute function private.enforce_gate_pass_freeze();

drop trigger if exists sales_submissions_gate_pass_freeze on public.sales_submissions;
create trigger sales_submissions_gate_pass_freeze
  before insert or update or delete on public.sales_submissions
  for each row execute function private.enforce_gate_pass_freeze();

drop trigger if exists bo_preparations_gate_pass_freeze on public.bo_preparations;
create trigger bo_preparations_gate_pass_freeze
  before insert or update or delete on public.bo_preparations
  for each row execute function private.enforce_gate_pass_freeze();

drop trigger if exists insurance_policies_gate_pass_freeze on public.insurance_policies;
create trigger insurance_policies_gate_pass_freeze
  before insert or update or delete on public.insurance_policies
  for each row execute function private.enforce_gate_pass_freeze();

drop trigger if exists accounts_records_gate_pass_freeze on public.accounts_records;
create trigger accounts_records_gate_pass_freeze
  before insert or update or delete on public.accounts_records
  for each row execute function private.enforce_gate_pass_freeze();

drop trigger if exists accessories_records_gate_pass_freeze on public.accessories_records;
create trigger accessories_records_gate_pass_freeze
  before insert or update or delete on public.accessories_records
  for each row execute function private.enforce_gate_pass_freeze();

drop trigger if exists vehicle_change_requests_gate_pass_freeze on public.vehicle_change_requests;
create trigger vehicle_change_requests_gate_pass_freeze
  before insert or update or delete on public.vehicle_change_requests
  for each row execute function private.enforce_gate_pass_freeze();

drop trigger if exists finance_ledger_entries_gate_pass_freeze on public.finance_ledger_entries;
create trigger finance_ledger_entries_gate_pass_freeze
  before insert or update or delete on public.finance_ledger_entries
  for each row execute function private.enforce_gate_pass_freeze();

-- 4. Guard private.lock_booking_for_document before reserving/attaching non-exit documents.
create or replace function private.lock_booking_for_document(p_booking uuid, p_kind text)
returns public.bookings
language plpgsql
security definer
set search_path to ''
as $$
declare
  b public.bookings;
begin
  if auth.uid() is null or not private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from public.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind not in ('gate_pass', 'delivery_acknowledgment') and private.is_booking_gate_pass_frozen(b.id) then
    raise exception 'gate_pass_frozen' using errcode='22023';
  end if;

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
          or m.role in ('BO', 'Insurance', 'SM', 'Admin')
        ))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'customer_photo' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state in ('tl_review', 'sm_review', 'allocated', 'bo_review') and (
          (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
          or (m.role='TL' and m.team_id=b.team_id)
          or m.role in ('BO', 'Insurance', 'SM', 'Admin')
        ))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'payment_receipt' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or m.role in ('Cashier', 'Finance', 'Accounts', 'TL', 'SM', 'Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Cashier', 'Finance', 'Accounts', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or m.role in ('TL', 'SM', 'Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind in ('form20', 'form21', 'form22', 'form34', 'sale_letter', 'disclaimer', 'vahan_ack', 'temp_registration_certificate', 'rto_rc_copy') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('BO', 'Insurance', 'Accessories', 'Accounts', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'insurance_policy' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance', 'BO', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice', 'road_tax_receipt', 'fastag_document') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts', 'BO', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.insurance_completed_at is not null) then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
    end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO', 'BO', 'Security', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

-- 5. Update approve_sm_gate_pass & the 4 post-Gate-Pass exit/archive RPCs to work cleanly with the freeze trigger.
create or replace function public.approve_sm_gate_pass(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_gate_pass_no text default null::text,
  p_notes text default null::text
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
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

  if delv.sm_gate_pass_approved_at is not null or delv.gate_pass_no is not null then
    raise exception 'gate_pass_frozen' using errcode = '22023';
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
    sm_gate_pass_approved_at = v_now,
    sm_gate_pass_approved_by = auth.uid(),
    sm_gate_pass_approved_by_name = actor_name,
    sm_gate_pass_no = v_pass_no,
    sm_gate_pass_notes = coalesce(v_notes, sm_gate_pass_notes),
    gate_pass_no = coalesce(gate_pass_no, v_pass_no),
    status = case
      when status in ('gate_pass_issued', 'delivered', 'file_returned', 'archived') then status
      else 'sm_gate_pass_approved'
    end,
    updated_at = v_now
  where booking_id = b.id;

  perform set_config('filesdigi.gate_pass_exit_bypass', 'on', true);
  update public.bookings set revision = revision + 1, updated_at = v_now where id = b.id returning * into b;
  perform set_config('filesdigi.gate_pass_exit_bypass', '', true);

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'sm.gate_pass_approved', b.id, b.revision,
      'Sales Manager issued 1-page Gate Pass #' || v_pass_no || ' by ' || coalesce(actor_name, 'SM') || ' (File frozen)');

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function public.issue_gate_pass(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_gate_pass_no text,
  p_officer_name text,
  p_odometer integer,
  p_document_id uuid default null::uuid
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  b public.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Security','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if not exists (select 1 from public.delivery_records dr where dr.booking_id=b.id and dr.financial_closure_at is not null) then
    raise exception 'financial_closure_required_for_gate_pass' using errcode='22023';
  end if;

  if p_gate_pass_no is null or length(btrim(p_gate_pass_no)) = 0 then
    raise exception 'missing_gate_pass_no' using errcode='22023';
  end if;

  if p_document_id is not null then
    perform 1 from public.booking_documents
      where id=p_document_id and booking_id=b.id and kind='gate_pass' and status in ('ready','finalized');
    if not found then raise exception 'invalid_gate_pass_document' using errcode='22023'; end if;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update public.delivery_records set
    gate_pass_no=btrim(p_gate_pass_no),
    gate_pass_issued_at=now(),
    gate_pass_issued_by=auth.uid(),
    security_officer_name=btrim(p_officer_name),
    odometer_reading=coalesce(p_odometer, 15),
    gate_pass_document_id=coalesce(p_document_id, delivery_records.gate_pass_document_id),
    status=case when delivery_records.status in ('delivered','file_returned','archived') then delivery_records.status else 'gate_pass_issued' end,
    updated_at=now()
  where booking_id=b.id;

  perform set_config('filesdigi.gate_pass_exit_bypass', 'on', true);
  update public.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;
  perform set_config('filesdigi.gate_pass_exit_bypass', '', true);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'security.gate_pass_issued', b.id, b.revision,
    'Showroom security gate pass #' || btrim(p_gate_pass_no) || ' issued for vehicle release (Odometer: ' || coalesce(p_odometer, 15)::text || ' km)');

  insert into private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','issue_gate_pass','booking',b.id,'pass',btrim(p_gate_pass_no)), b.id);

  return b.id;
end $$;

create or replace function public.record_vehicle_delivery(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_recipient_name text,
  p_relationship text default 'Self'::text,
  p_keys_handed_over boolean default true,
  p_notes text default null::text,
  p_document_id uuid default null::uuid
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  b public.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('SO','BO','Security','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if not exists (select 1 from public.delivery_records dr where dr.booking_id=b.id and dr.gate_pass_issued_at is not null) then
    raise exception 'gate_pass_required_before_delivery' using errcode='22023';
  end if;

  if p_recipient_name is null or length(btrim(p_recipient_name)) = 0 then
    raise exception 'missing_recipient_name' using errcode='22023';
  end if;

  if p_document_id is not null then
    perform 1 from public.booking_documents
      where id=p_document_id and booking_id=b.id and kind='delivery_acknowledgment' and status in ('ready','finalized');
    if not found then raise exception 'invalid_delivery_document' using errcode='22023'; end if;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update public.delivery_records set
    delivered_at=now(),
    delivered_by=auth.uid(),
    recipient_name=btrim(p_recipient_name),
    recipient_relationship=coalesce(btrim(p_relationship), 'Self'),
    keys_handed_over=coalesce(p_keys_handed_over, true),
    delivery_document_id=coalesce(p_document_id, delivery_records.delivery_document_id),
    delivery_notes=btrim(p_notes),
    status=case when delivery_records.status in ('file_returned','archived') then delivery_records.status else 'delivered' end,
    updated_at=now()
  where booking_id=b.id;

  perform set_config('filesdigi.gate_pass_exit_bypass', 'on', true);
  update public.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;
  perform set_config('filesdigi.gate_pass_exit_bypass', '', true);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'delivery.vehicle_delivered', b.id, b.revision,
    'Vehicle handed over to customer (' || btrim(p_recipient_name) || '); keys and delivery kit presented');

  insert into private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_vehicle_delivery','booking',b.id,'recipient',btrim(p_recipient_name)), b.id);

  return b.id;
end $$;

create or replace function public.return_file_to_accounts(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  b public.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Security','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if not exists (select 1 from public.delivery_records dr where dr.booking_id=b.id and dr.gate_pass_issued_at is not null) then
    raise exception 'gate_pass_not_issued' using errcode='22023';
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update public.delivery_records set
    security_file_returned_at=now(),
    security_file_returned_by=auth.uid(),
    status=case when delivery_records.status = 'archived' then 'archived' else 'file_returned' end,
    updated_at=now()
  where booking_id=b.id;

  perform set_config('filesdigi.gate_pass_exit_bypass', 'on', true);
  update public.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;
  perform set_config('filesdigi.gate_pass_exit_bypass', '', true);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'security.file_returned_to_accounts', b.id, b.revision,
    'Physical customer file returned by Security back to Accounts for final audit & record archiving');

  insert into private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','return_file_to_accounts','booking',b.id), b.id);

  return b.id;
end $$;

create or replace function public.record_final_archive(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_location text,
  p_physical_audit jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  b public.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if not exists (select 1 from public.delivery_records dr where dr.booking_id=b.id and dr.security_file_returned_at is not null) then
    raise exception 'file_must_be_returned_from_security_first' using errcode='22023';
  end if;

  if p_location is null or length(btrim(p_location)) = 0 then
    raise exception 'missing_archive_location' using errcode='22023';
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update public.delivery_records set
    archived_at=now(),
    archived_by=auth.uid(),
    archive_location=btrim(p_location),
    archive_physical_audit=coalesce(p_physical_audit, '{}'::jsonb),
    status='archived',
    updated_at=now()
  where booking_id=b.id;

  perform set_config('filesdigi.gate_pass_exit_bypass', 'on', true);
  update public.bookings set
    state='archived',
    revision=revision+1,
    updated_at=now()
  where id=b.id returning * into b;
  perform set_config('filesdigi.gate_pass_exit_bypass', '', true);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'accounts.file_archived', b.id, b.revision,
    'Customer file audit verified; physical folder archived at location: ' || btrim(p_location));

  insert into private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_final_archive','booking',b.id,'loc',btrim(p_location)), b.id);

  return b.id;
end $$;

-- 6. Allow finalize_booking_document to increment booking revision only for exit documents ('gate_pass', 'delivery_acknowledgment') once frozen.
create or replace function public.finalize_booking_document(
  p_document uuid,
  p_revision integer,
  p_attestation text
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  b public.bookings;
  d public.booking_documents;
  signature text;
  actor_name text;
begin
  select * into d from public.booking_documents where id=p_document;
  if not found or d.uploaded_by<>auth.uid() or auth.uid() is null then raise exception 'forbidden' using errcode='42501'; end if;
  b := private.lock_booking_for_document(d.booking_id, d.kind);
  select * into d from public.booking_documents where id=p_document for update;
  if d.status='ready' then return d.id; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
  select encode(extensions.hmac(d.id::text||':'||d.sha256,secret,'sha256'),'hex') into signature from private.document_verifier where singleton;
  if p_attestation is distinct from signature or not private.document_object_matches(d.id) or d.owner_snapshot<>private.registration_subject(b.data) then raise exception 'invalid_document' using errcode='22023'; end if;
  update public.booking_documents set status='ready',finalized_at=now() where id=d.id;
  if d.kind in ('gate_pass', 'delivery_acknowledgment') then
    perform set_config('filesdigi.gate_pass_exit_bypass', 'on', true);
  end if;
  update public.bookings set revision=revision+1,updated_at=now() where id=b.id returning * into b;
  if d.kind in ('gate_pass', 'delivery_acknowledgment') then
    perform set_config('filesdigi.gate_pass_exit_bypass', '', true);
  end if;
  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version) values(b.id,b.revision,b.data,auth.uid(),actor_name,b.form_version);
  insert into public.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'document.attached',d.id,b.revision);
  return d.id;
end $$;

-- 7. Ensure PDI can read bookings where PDI was dispatched OR PDI outcome was already recorded (non-pending).
create or replace function private.can_read_booking_id(p_booking uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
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
                and exists(
                  select 1 from public.bo_preparations p
                  where p.booking_id = b.id
                    and (p.pdi_dispatched_at is not null or p.pdi_completed_at is not null or p.pdi_status <> 'pending')
                )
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
