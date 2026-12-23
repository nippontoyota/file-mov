-- Migration: 20261216000200_finance_officer_workflow.sql
-- CHG-20: Finance Officer role, receipt forwarding to Accounts, Side 3 commercial ledger,
-- branch-wide pipeline visibility, and month-end closing workbench.

grant create on schema public, private to filesdigi_commands;

-- 1. Expand booking_payments for bank loan disbursements (DO / NEFT / RTGS) & Finance -> Accounts forwarding
alter table public.booking_payments drop constraint if exists booking_payments_payment_type_check;
alter table public.booking_payments add constraint booking_payments_payment_type_check
  check(payment_type in ('booking_advance', 'balance_payment', 'margin_money', 'accessories', 'loan_disbursement'));

alter table public.booking_payments drop constraint if exists booking_payments_payment_method_check;
alter table public.booking_payments add constraint booking_payments_payment_method_check
  check(payment_method in ('card', 'upi', 'cheque', 'cash', 'neft_rtgs', 'finance_do'));

alter table public.booking_payments
  add column if not exists forwarded_to_accounts_at timestamptz,
  add column if not exists forwarded_to_accounts_by uuid references public.staff(id),
  add column if not exists forwarded_by_name text,
  add column if not exists finance_batch_ref text check(finance_batch_ref is null or length(finance_batch_ref) between 1 and 80),
  add column if not exists finance_notes text;

create index if not exists booking_payments_forwarded_idx
  on public.booking_payments(branch_id, status, forwarded_to_accounts_at);

-- 2. Side 3 Commercial Ledger & Calculations + Per-file Month Closing Lock
create table if not exists public.finance_ledger_entries (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  branch_id uuid not null references public.branches(id),
  finance_company text,
  dsa_dma text,
  finance_commission numeric(12,2) not null default 0,
  finance_subvention numeric(12,2) not null default 0,
  finance_balance numeric(12,2) not null default 0,
  insurance_commission numeric(12,2) not null default 0,
  tkm_non_target numeric(12,2) not null default 0,
  tkm_target numeric(12,2) not null default 0,
  incentive_so numeric(12,2) not null default 0,
  incentive_insurance numeric(12,2) not null default 0,
  incentive_finance numeric(12,2) not null default 0,
  incentive_accessories numeric(12,2) not null default 0,
  dealer_discount numeric(12,2) not null default 0,
  veh_margin numeric(12,2) not null default 0,
  acc_incentive numeric(12,2) not null default 0,
  admn_incentive numeric(12,2) not null default 0,
  kmpl_interest numeric(12,2) not null default 0,
  other_income numeric(12,2) not null default 0,
  other_expense numeric(12,2) not null default 0,
  nett_profit numeric(12,2) not null default 0,
  remarks text,
  cheque_responsibility_no text,
  cheque_responsibility_amt numeric(12,2),
  cheque_responsibility_date date,
  month_closed_ym text check(month_closed_ym is null or month_closed_ym ~ '^\d{4}-\d{2}$'),
  month_closed_at timestamptz,
  month_closed_by uuid references public.staff(id),
  month_closed_by_name text,
  updated_by uuid references public.staff(id),
  updated_by_name text,
  updated_at timestamptz not null default now()
);

create index if not exists finance_ledger_branch_month_idx
  on public.finance_ledger_entries(branch_id, month_closed_ym);

-- 3. Month-End Closing Registry (per Branch + YYYY-MM period)
create table if not exists public.month_end_closings (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  period_ym text not null check(period_ym ~ '^\d{4}-\d{2}$'),
  cohort_basis text not null default 'invoice_date' check(cohort_basis in ('invoice_date', 'delivery_date', 'booking_date')),
  status text not null default 'closed' check(status in ('closed', 'reopened')),
  closed_booking_count integer not null default 0,
  total_invoiced_amount numeric(14,2) not null default 0,
  total_collected_amount numeric(14,2) not null default 0,
  total_nett_amount numeric(14,2) not null default 0,
  notes text,
  summary_snapshot jsonb not null default '{}'::jsonb,
  closed_by uuid not null references public.staff(id),
  closed_by_name text not null,
  closed_at timestamptz not null default now(),
  reopened_by uuid references public.staff(id),
  reopened_by_name text,
  reopened_at timestamptz,
  reopen_reason text,
  unique(branch_id, period_ym)
);

-- 4. Update Branch Read Scope Functions & RLS Policies to include 'Finance'
create or replace function private.can_read_booking_id(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.bookings b
    where b.id=p_booking and (
      private.can_read_booking(b.branch_id,b.team_id,b.so_id)
      or exists(
        select 1 from public.memberships m where m.staff_id=auth.uid() and m.active and m.branch_id=b.branch_id and m.role in ('Admin','BO','Cashier','Finance')
      )
      or (
        b.state not in ('draft','tl_review','sm_review') and exists(
          select 1 from public.memberships m where m.staff_id=auth.uid() and m.active and m.branch_id=b.branch_id and (
            m.role in ('Admin','BO','Finance')
            or (m.role='Insurance' and exists(select 1 from public.bo_preparations p where p.booking_id=b.id and p.insurance_dispatched_at is not null))
            or (m.role in ('Accounts','Cashier') and exists(select 1 from public.bo_preparations p where p.booking_id=b.id and p.accounts_dispatched_at is not null))
            or (m.role='Accessories' and exists(select 1 from public.bo_preparations p where p.booking_id=b.id and p.accessories_dispatched_at is not null))
            or (m.role='Security' and (
              exists(select 1 from public.delivery_records d where d.booking_id=b.id and d.financial_closure_at is not null)
              or b.state in ('bo_review', 'archived')
            ))
          )
        )
      )
    )
  )
$$;

create or replace function private.can_read_payment(p_branch uuid, p_booking uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.memberships m
    where m.staff_id=auth.uid() and m.active and m.branch_id=p_branch and (
      m.role in ('Cashier', 'Finance', 'Accounts', 'Admin') or private.can_read_booking_id(p_booking)
    )
  )
$$;

drop policy if exists accounts_records_read on public.accounts_records;
create policy accounts_records_read on public.accounts_records for select to authenticated using(
  exists(
    select 1 from public.memberships m
    join public.bookings b on b.id = accounts_records.booking_id
    where m.branch_id = accounts_records.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and (
        m.role in ('Accounts','Cashier','Finance','BO','SM','Admin')
        or (m.role in ('SO','TL') and b.team_id = m.team_id)
      )
  )
);

drop policy if exists accessories_records_read on public.accessories_records;
create policy accessories_records_read on public.accessories_records for select to authenticated using(
  exists(
    select 1 from public.memberships m
    where m.branch_id = accessories_records.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and (
        m.role in ('Accessories','BO','SM','Accounts','Cashier','Finance','Admin','Security')
        or exists (select 1 from public.bookings b where b.id = accessories_records.booking_id and b.team_id = m.team_id)
      )
  )
);

drop policy if exists delivery_records_read on public.delivery_records;
create policy delivery_records_read on public.delivery_records for select to authenticated using(
  exists(
    select 1 from public.memberships m
    where m.branch_id = delivery_records.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and (
        m.role in ('Security','Accounts','Cashier','Finance','BO','SM','Admin','Accessories')
        or exists (select 1 from public.bookings b where b.id = delivery_records.booking_id and b.team_id = m.team_id)
      )
  )
);

alter table public.finance_ledger_entries enable row level security;
drop policy if exists finance_ledger_read on public.finance_ledger_entries;
create policy finance_ledger_read on public.finance_ledger_entries for select to authenticated using(
  exists(
    select 1 from public.memberships m
    where m.branch_id = finance_ledger_entries.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and m.role in ('Finance', 'Accounts', 'SM', 'Admin')
  )
);
revoke all on public.finance_ledger_entries from public, anon, authenticated, service_role;
grant select on public.finance_ledger_entries to authenticated;
alter table public.finance_ledger_entries owner to filesdigi_commands;

alter table public.month_end_closings enable row level security;
drop policy if exists month_end_closings_read on public.month_end_closings;
create policy month_end_closings_read on public.month_end_closings for select to authenticated using(
  exists(
    select 1 from public.memberships m
    where m.branch_id = month_end_closings.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and m.role in ('Finance', 'Accounts', 'SM', 'Admin')
  )
);
revoke all on public.month_end_closings from public, anon, authenticated, service_role;
grant select on public.month_end_closings to authenticated;
alter table public.month_end_closings owner to filesdigi_commands;

-- 5. Allow Finance Officer to upload loan DO / disbursement payment_receipt documents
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
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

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
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','BO','SO','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  else
    raise exception 'invalid_kind' using errcode='22023';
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
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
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
        or (d.kind = 'delivery_acknowledgment' and m.role in ('Security','BO','SO','Admin'))
      )
  )
$$;

-- 6. Stored Procedures for Finance Officer

-- 6A. Forward verified receipts (Customer Receipts + Bank Disbursements) to Accounts
create or replace function public.forward_receipts_to_accounts(
  p_operation uuid,
  p_payment_ids uuid[],
  p_batch_ref text default null,
  p_notes text default null
) returns integer
language plpgsql security definer set search_path='' as $$
declare
  v_actor_name text;
  v_saved private.command_results;
  v_req jsonb;
  v_batch text;
  v_notes text;
  v_count integer := 0;
  v_first_id uuid;
  v_pay public.booking_payments;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if p_payment_ids is null or array_length(p_payment_ids, 1) is null or array_length(p_payment_ids, 1) = 0 then
    raise exception 'no_payments_selected' using errcode='22023';
  end if;

  v_batch := nullif(btrim(coalesce(p_batch_ref, '')), '');
  if v_batch is not null and length(v_batch) > 80 then
    raise exception 'invalid_batch_ref' using errcode='22023';
  end if;
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'forward_receipts_to_accounts',
    'payment_ids', p_payment_ids,
    'batch_ref', v_batch,
    'notes', v_notes
  );
  select * into v_saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return 0;
  end if;

  select display_name into v_actor_name from public.staff where id=auth.uid() and active;

  for v_pay in
    select * from public.booking_payments
    where id = any(p_payment_ids)
    order by created_at asc
    for update
  loop
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=v_pay.branch_id and m.role in ('Finance', 'Admin') and m.active and s.active
      for share of m, s;
    if not found then
      raise exception 'forbidden' using errcode='42501';
    end if;

    if v_pay.status <> 'verified' then
      raise exception 'payment_not_verified' using errcode='22023';
    end if;

    if v_pay.forwarded_to_accounts_at is null then
      update public.booking_payments set
        forwarded_to_accounts_at = now(),
        forwarded_to_accounts_by = auth.uid(),
        forwarded_by_name = v_actor_name,
        finance_batch_ref = coalesce(v_batch, finance_batch_ref),
        finance_notes = coalesce(v_notes, finance_notes),
        updated_at = now()
      where id = v_pay.id;

      insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
      values(
        v_pay.branch_id,
        auth.uid(),
        'finance.receipt_forwarded',
        v_pay.id,
        coalesce(v_batch, v_pay.receipt_no, v_pay.reference_no)
      );

      v_count := v_count + 1;
      if v_first_id is null then v_first_id := v_pay.id; end if;
    end if;
  end loop;

  if v_count = 0 and not exists (select 1 from public.booking_payments where id = any(p_payment_ids) and forwarded_to_accounts_at is not null) then
    raise exception 'payment_not_found' using errcode='22023';
  end if;

  insert into private.command_results values(
    auth.uid(),
    p_operation,
    v_req,
    coalesce(v_first_id, p_payment_ids[1])
  );
  return v_count;
end $$;

-- 6B. Record Verified Bank Loan / Financier DO Disbursement Receipt (and optionally forward immediately)
create or replace function public.record_finance_disbursement_receipt(
  p_operation uuid,
  p_booking uuid,
  p_amount numeric,
  p_method text,
  p_reference text,
  p_receipt_no text,
  p_proof_document uuid default null,
  p_forward_immediately boolean default true,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  v_saved private.command_results;
  v_req jsonb;
  v_method text;
  v_ref text;
  v_rec text;
  v_notes text;
  v_actor_name text;
  v_id uuid;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode='22023';
  end if;

  v_method := lower(btrim(coalesce(p_method, 'finance_do')));
  if v_method not in ('finance_do', 'neft_rtgs', 'cheque', 'upi', 'card', 'cash') then
    raise exception 'invalid_payment_method' using errcode='22023';
  end if;

  v_ref := nullif(btrim(coalesce(p_reference, '')), '');
  if v_ref is null or length(v_ref) > 100 then
    raise exception 'invalid_reference' using errcode='22023';
  end if;

  v_rec := nullif(btrim(coalesce(p_receipt_no, '')), '');
  if v_rec is null or length(v_rec) > 50 then
    raise exception 'receipt_no_required' using errcode='22023';
  end if;

  v_notes := nullif(btrim(coalesce(p_notes, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'record_finance_disbursement_receipt',
    'booking', p_booking,
    'amount', p_amount,
    'method', v_method,
    'reference', v_ref,
    'receipt_no', v_rec,
    'proof', p_proof_document,
    'forward', p_forward_immediately,
    'notes', v_notes
  );
  select * into v_saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'booking_not_found' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Finance', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_proof_document is not null then
    perform 1 from public.booking_documents
      where id=p_proof_document and booking_id=b.id and status='ready' and kind='payment_receipt';
    if not found then raise exception 'invalid_proof_document' using errcode='22023'; end if;
  end if;

  select display_name into v_actor_name from public.staff where id=auth.uid() and active;

  insert into public.booking_payments(
    booking_id,
    branch_id,
    payment_type,
    amount,
    payment_method,
    reference_no,
    proof_document_id,
    status,
    receipt_no,
    verified_by,
    verified_at,
    created_by,
    forwarded_to_accounts_at,
    forwarded_to_accounts_by,
    forwarded_by_name,
    finance_notes
  ) values (
    b.id,
    b.branch_id,
    'loan_disbursement',
    p_amount,
    v_method,
    v_ref,
    p_proof_document,
    'verified',
    v_rec,
    auth.uid(),
    now(),
    auth.uid(),
    case when p_forward_immediately then now() else null end,
    case when p_forward_immediately then auth.uid() else null end,
    case when p_forward_immediately then v_actor_name else null end,
    v_notes
  ) returning id into v_id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
  values(b.branch_id, auth.uid(), 'finance.disbursement_recorded', v_id, v_rec || ' · ' || p_amount::text);

  insert into private.command_results values(auth.uid(), p_operation, v_req, v_id);
  return v_id;
end $$;

-- 6C. Save Side 3 Commercial Ledger & Margin Calculations
create or replace function public.save_finance_ledger_entry(
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  v_existing public.finance_ledger_entries;
  v_actor_name text;
  v_fin_comm numeric(12,2);
  v_fin_subv numeric(12,2);
  v_fin_bal numeric(12,2);
  v_ins_comm numeric(12,2);
  v_tkm_non numeric(12,2);
  v_tkm_tgt numeric(12,2);
  v_inc_so numeric(12,2);
  v_inc_ins numeric(12,2);
  v_inc_fin numeric(12,2);
  v_inc_acc numeric(12,2);
  v_disc numeric(12,2);
  v_veh_mgn numeric(12,2);
  v_acc_inc numeric(12,2);
  v_admn_inc numeric(12,2);
  v_kmpl_int numeric(12,2);
  v_other_in numeric(12,2);
  v_other_ex numeric(12,2);
  v_acc_margin numeric(12,2) := 0;
  v_nett numeric(12,2);
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'booking_not_found' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('Finance', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into v_existing from public.finance_ledger_entries where booking_id=b.id for update;
  if found and v_existing.month_closed_ym is not null then
    if exists(
      select 1 from public.month_end_closings mc
      where mc.branch_id = b.branch_id and mc.period_ym = v_existing.month_closed_ym and mc.status = 'closed'
    ) then
      raise exception 'month_locked' using errcode='42501';
    end if;
  end if;

  select display_name into v_actor_name from public.staff where id=auth.uid() and active;

  select coalesce(profit_loss_amount, 0) into v_acc_margin
  from public.accessories_records where booking_id = b.id;

  v_fin_comm := coalesce((p_payload->>'finance_commission')::numeric, 0);
  v_fin_subv := coalesce((p_payload->>'finance_subvention')::numeric, 0);
  v_fin_bal := coalesce((p_payload->>'finance_balance')::numeric, v_fin_comm - v_fin_subv);
  v_ins_comm := coalesce((p_payload->>'insurance_commission')::numeric, 0);
  v_tkm_non := coalesce((p_payload->>'tkm_non_target')::numeric, 0);
  v_tkm_tgt := coalesce((p_payload->>'tkm_target')::numeric, 0);
  v_inc_so := coalesce((p_payload->>'incentive_so')::numeric, 0);
  v_inc_ins := coalesce((p_payload->>'incentive_insurance')::numeric, 0);
  v_inc_fin := coalesce((p_payload->>'incentive_finance')::numeric, 0);
  v_inc_acc := coalesce((p_payload->>'incentive_accessories')::numeric, 0);
  v_disc := coalesce((p_payload->>'dealer_discount')::numeric, 0);
  v_veh_mgn := coalesce((p_payload->>'veh_margin')::numeric, 0);
  v_acc_inc := coalesce((p_payload->>'acc_incentive')::numeric, 0);
  v_admn_inc := coalesce((p_payload->>'admn_incentive')::numeric, 0);
  v_kmpl_int := coalesce((p_payload->>'kmpl_interest')::numeric, 0);
  v_other_in := coalesce((p_payload->>'other_income')::numeric, 0);
  v_other_ex := coalesce((p_payload->>'other_expense')::numeric, 0);

  v_nett := (v_fin_bal + v_ins_comm + coalesce(v_acc_margin, 0) + v_veh_mgn + v_tkm_non + v_tkm_tgt + v_other_in)
          - (v_inc_so + v_inc_ins + v_inc_fin + v_inc_acc + v_disc + v_acc_inc + v_admn_inc + v_kmpl_int + v_other_ex);

  insert into public.finance_ledger_entries(
    booking_id, branch_id, finance_company, dsa_dma,
    finance_commission, finance_subvention, finance_balance,
    insurance_commission, tkm_non_target, tkm_target,
    incentive_so, incentive_insurance, incentive_finance, incentive_accessories,
    dealer_discount, veh_margin, acc_incentive, admn_incentive, kmpl_interest,
    other_income, other_expense, nett_profit, remarks,
    cheque_responsibility_no, cheque_responsibility_amt, cheque_responsibility_date,
    updated_by, updated_by_name, updated_at
  ) values (
    b.id, b.branch_id,
    nullif(btrim(coalesce(p_payload->>'finance_company', '')), ''),
    nullif(btrim(coalesce(p_payload->>'dsa_dma', '')), ''),
    v_fin_comm, v_fin_subv, v_fin_bal,
    v_ins_comm, v_tkm_non, v_tkm_tgt,
    v_inc_so, v_inc_ins, v_inc_fin, v_inc_acc,
    v_disc, v_veh_mgn, v_acc_inc, v_admn_inc, v_kmpl_int,
    v_other_in, v_other_ex, v_nett,
    nullif(btrim(coalesce(p_payload->>'remarks', '')), ''),
    nullif(btrim(coalesce(p_payload->>'cheque_responsibility_no', '')), ''),
    nullif(coalesce(p_payload->>'cheque_responsibility_amt', ''), '')::numeric,
    nullif(coalesce(p_payload->>'cheque_responsibility_date', ''), '')::date,
    auth.uid(), v_actor_name, now()
  )
  on conflict (booking_id) do update set
    finance_company = excluded.finance_company,
    dsa_dma = excluded.dsa_dma,
    finance_commission = excluded.finance_commission,
    finance_subvention = excluded.finance_subvention,
    finance_balance = excluded.finance_balance,
    insurance_commission = excluded.insurance_commission,
    tkm_non_target = excluded.tkm_non_target,
    tkm_target = excluded.tkm_target,
    incentive_so = excluded.incentive_so,
    incentive_insurance = excluded.incentive_insurance,
    incentive_finance = excluded.incentive_finance,
    incentive_accessories = excluded.incentive_accessories,
    dealer_discount = excluded.dealer_discount,
    veh_margin = excluded.veh_margin,
    acc_incentive = excluded.acc_incentive,
    admn_incentive = excluded.admn_incentive,
    kmpl_interest = excluded.kmpl_interest,
    other_income = excluded.other_income,
    other_expense = excluded.other_expense,
    nett_profit = excluded.nett_profit,
    remarks = excluded.remarks,
    cheque_responsibility_no = excluded.cheque_responsibility_no,
    cheque_responsibility_amt = excluded.cheque_responsibility_amt,
    cheque_responsibility_date = excluded.cheque_responsibility_date,
    updated_by = excluded.updated_by,
    updated_by_name = excluded.updated_by_name,
    updated_at = now();

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
  values(b.branch_id, auth.uid(), 'finance.ledger_saved', b.id, 'NETT: ' || v_nett::text);

  return b.id;
end $$;

-- 6D. Month-End Close (Lock reconciled files & snapshot totals)
create or replace function public.close_finance_month(
  p_operation uuid,
  p_branch uuid,
  p_period_ym text,
  p_cohort_basis text default 'invoice_date',
  p_booking_ids uuid[] default '{}',
  p_notes text default null,
  p_snapshot jsonb default '{}'::jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  v_saved private.command_results;
  v_req jsonb;
  v_actor_name text;
  v_basis text;
  v_notes text;
  v_closing_id uuid;
  v_b uuid;
  v_invoiced numeric(14,2) := 0;
  v_collected numeric(14,2) := 0;
  v_nett numeric(14,2) := 0;
  v_cnt integer := 0;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_period_ym is null or p_period_ym !~ '^\d{4}-\d{2}$' then
    raise exception 'invalid_period' using errcode='22023';
  end if;
  v_basis := lower(btrim(coalesce(p_cohort_basis, 'invoice_date')));
  if v_basis not in ('invoice_date', 'delivery_date', 'booking_date') then
    raise exception 'invalid_cohort_basis' using errcode='22023';
  end if;
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role in ('Finance', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'close_finance_month',
    'branch', p_branch,
    'period', p_period_ym,
    'basis', v_basis,
    'bookings', p_booking_ids,
    'notes', v_notes
  );
  select * into v_saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select display_name into v_actor_name from public.staff where id=auth.uid() and active;

  if p_booking_ids is not null and array_length(p_booking_ids, 1) > 0 then
    foreach v_b in array p_booking_ids loop
      perform 1 from public.bookings where id=v_b and branch_id=p_branch and deleted_at is null;
      if not found then raise exception 'booking_not_found' using errcode='22023'; end if;

      insert into public.finance_ledger_entries(booking_id, branch_id, month_closed_ym, month_closed_at, month_closed_by, month_closed_by_name)
      values(v_b, p_branch, p_period_ym, now(), auth.uid(), v_actor_name)
      on conflict (booking_id) do update set
        month_closed_ym = p_period_ym,
        month_closed_at = now(),
        month_closed_by = auth.uid(),
        month_closed_by_name = v_actor_name,
        updated_at = now();

      v_cnt := v_cnt + 1;
    end loop;

    select coalesce(sum(coalesce(ar.total_invoice_amount, 0)), 0) into v_invoiced
    from public.accounts_records ar where ar.booking_id = any(p_booking_ids);

    select coalesce(sum(bp.amount), 0) into v_collected
    from public.booking_payments bp where bp.booking_id = any(p_booking_ids) and bp.status = 'verified';

    select coalesce(sum(fle.nett_profit), 0) into v_nett
    from public.finance_ledger_entries fle where fle.booking_id = any(p_booking_ids);
  end if;

  insert into public.month_end_closings(
    branch_id, period_ym, cohort_basis, status,
    closed_booking_count, total_invoiced_amount, total_collected_amount, total_nett_amount,
    notes, summary_snapshot, closed_by, closed_by_name, closed_at
  ) values (
    p_branch, p_period_ym, v_basis, 'closed',
    v_cnt, v_invoiced, v_collected, v_nett,
    v_notes, coalesce(p_snapshot, '{}'::jsonb), auth.uid(), v_actor_name, now()
  )
  on conflict (branch_id, period_ym) do update set
    cohort_basis = excluded.cohort_basis,
    status = 'closed',
    closed_booking_count = excluded.closed_booking_count,
    total_invoiced_amount = excluded.total_invoiced_amount,
    total_collected_amount = excluded.total_collected_amount,
    total_nett_amount = excluded.total_nett_amount,
    notes = excluded.notes,
    summary_snapshot = excluded.summary_snapshot,
    closed_by = excluded.closed_by,
    closed_by_name = excluded.closed_by_name,
    closed_at = now()
  returning id into v_closing_id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
  values(p_branch, auth.uid(), 'finance.month_closed', v_closing_id, p_period_ym || ' (' || v_cnt || ' files)');

  insert into private.command_results values(auth.uid(), p_operation, v_req, v_closing_id);
  return v_closing_id;
end $$;

-- 6E. Reopen Month-End Close (explicit audited exception)
create or replace function public.reopen_finance_month(
  p_operation uuid,
  p_branch uuid,
  p_period_ym text,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  v_saved private.command_results;
  v_req jsonb;
  v_actor_name text;
  v_reason text;
  v_closing public.month_end_closings;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'reason_required' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role in ('Finance', 'Admin') and m.active and s.active
    for share of m, s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object('command', 'reopen_finance_month', 'branch', p_branch, 'period', p_period_ym, 'reason', v_reason);
  select * into v_saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into v_closing from public.month_end_closings
  where branch_id=p_branch and period_ym=p_period_ym for update;
  if not found then raise exception 'closing_not_found' using errcode='22023'; end if;

  select display_name into v_actor_name from public.staff where id=auth.uid() and active;

  update public.month_end_closings set
    status = 'reopened',
    reopened_by = auth.uid(),
    reopened_by_name = v_actor_name,
    reopened_at = now(),
    reopen_reason = v_reason
  where id = v_closing.id;

  update public.finance_ledger_entries set
    month_closed_ym = null,
    month_closed_at = null,
    month_closed_by = null,
    month_closed_by_name = null,
    updated_at = now()
  where branch_id = p_branch and month_closed_ym = p_period_ym;

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
  values(p_branch, auth.uid(), 'finance.month_reopened', v_closing.id, p_period_ym || ': ' || v_reason);

  insert into private.command_results values(auth.uid(), p_operation, v_req, v_closing.id);
  return v_closing.id;
end $$;

-- 7. Privileges & Owners
alter function private.can_read_booking_id(uuid) owner to filesdigi_commands;
alter function private.can_read_payment(uuid, uuid) owner to filesdigi_commands;
alter function private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function private.document_object_insert(text) owner to filesdigi_commands;
alter function public.forward_receipts_to_accounts(uuid, uuid[], text, text) owner to filesdigi_commands;
alter function public.record_finance_disbursement_receipt(uuid, uuid, numeric, text, text, text, uuid, boolean, text) owner to filesdigi_commands;
alter function public.save_finance_ledger_entry(uuid, jsonb) owner to filesdigi_commands;
alter function public.close_finance_month(uuid, uuid, text, text, uuid[], text, jsonb) owner to filesdigi_commands;
alter function public.reopen_finance_month(uuid, uuid, text, text) owner to filesdigi_commands;

revoke all on function
  public.forward_receipts_to_accounts(uuid, uuid[], text, text),
  public.record_finance_disbursement_receipt(uuid, uuid, numeric, text, text, text, uuid, boolean, text),
  public.save_finance_ledger_entry(uuid, jsonb),
  public.close_finance_month(uuid, uuid, text, text, uuid[], text, jsonb),
  public.reopen_finance_month(uuid, uuid, text, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.forward_receipts_to_accounts(uuid, uuid[], text, text),
  public.record_finance_disbursement_receipt(uuid, uuid, numeric, text, text, text, uuid, boolean, text),
  public.save_finance_ledger_entry(uuid, jsonb),
  public.close_finance_month(uuid, uuid, text, text, uuid[], text, jsonb),
  public.reopen_finance_month(uuid, uuid, text, text)
to authenticated;

revoke create on schema public, private from filesdigi_commands;

-- 8. Seed Demo Finance Officer Login (fin@test.com / Password: test) in Kalamassery
do $$
declare
  v_id uuid;
  v_branch uuid := 'b1000000-0000-0000-0000-000000000001';
begin
  select id into v_id from auth.users where email = 'fin@test.com';
  if v_id is null then
    v_id := gen_random_uuid();
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token,
      email_change, email_change_token_new, recovery_token
    ) values (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
      'fin@test.com', extensions.crypt('test', extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
    );
    insert into auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), v_id, v_id::text, jsonb_build_object('sub', v_id, 'email', 'fin@test.com'), 'email', now(), now(), now()
    );
  end if;

  insert into public.staff(id, display_name, active)
  values(v_id, 'Demo Finance Officer', true)
  on conflict (id) do update set display_name = excluded.display_name, active = true;

  if exists(select 1 from public.branches where id = v_branch) then
    insert into public.memberships(staff_id, branch_id, team_id, role, active)
    values(v_id, v_branch, null, 'Finance', true)
    on conflict (staff_id, branch_id, team_id, role) do update set active = true;
  end if;
end $$;

notify pgrst, 'reload schema';
