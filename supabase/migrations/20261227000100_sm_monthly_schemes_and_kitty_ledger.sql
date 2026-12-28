-- Migration: 20261227000100_sm_monthly_schemes_and_kitty_ledger.sql
-- Adds SM-only versioned monthly Model x Suffix scheme matrices, authority thresholds
-- (SO / TL / SM), monthly KITTY pool + per-booking KITTY P&L ledger, and claim proof readiness.

grant create on schema public, private to filesdigi_commands;

create table if not exists public.sm_monthly_scheme_matrices (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  month_ym text not null check (month_ym ~ '^\d{4}-\d{2}$'),
  model text not null,
  suffix text not null default '',
  so_limit numeric(12,2) not null default 10000 check (so_limit >= 0),
  tl_limit numeric(12,2) not null default 20000 check (tl_limit >= 0),
  sm_limit numeric(12,2) not null default 30000 check (sm_limit >= 0),
  management_budget numeric(12,2) not null default 35000 check (management_budget >= 0),
  kitty_allowance numeric(12,2) not null default 30000 check (kitty_allowance >= 0),
  scheme_rules jsonb not null default '[]'::jsonb,
  notes text,
  active boolean not null default true,
  updated_by uuid references public.staff(id),
  updated_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists sm_monthly_scheme_matrices_unique_idx
  on public.sm_monthly_scheme_matrices (branch_id, month_ym, lower(btrim(model)), lower(btrim(suffix)));

create table if not exists public.sm_kitty_monthly_pools (
  branch_id uuid not null references public.branches(id),
  month_ym text not null check (month_ym ~ '^\d{4}-\d{2}$'),
  opening_balance numeric(12,2) not null default 0,
  carry_forward_enabled boolean not null default false,
  notes text,
  updated_by uuid references public.staff(id),
  updated_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (branch_id, month_ym)
);

create table if not exists public.sm_kitty_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  month_ym text not null check (month_ym ~ '^\d{4}-\d{2}$'),
  booking_id uuid references public.bookings(id),
  order_number text,
  customer_name text,
  model text,
  suffix text,
  entry_type text not null check (entry_type in ('deal_surplus', 'deal_draw', 'manual_adjustment')),
  amount numeric(12,2) not null default 0,
  threshold_limit numeric(12,2) not null default 0,
  approved_discount numeric(12,2) not null default 0,
  tkm_share numeric(12,2) not null default 0,
  dealer_scheme_share numeric(12,2) not null default 0,
  subvention_share numeric(12,2) not null default 0,
  notes text,
  actor_id uuid references public.staff(id),
  actor_name text,
  created_at timestamptz not null default now()
);

create unique index if not exists sm_kitty_ledger_entries_booking_idx
  on public.sm_kitty_ledger_entries (booking_id)
  where booking_id is not null;

create index if not exists sm_kitty_ledger_entries_branch_month_idx
  on public.sm_kitty_ledger_entries (branch_id, month_ym, created_at desc);

alter table public.sales_submissions
  add column if not exists sm_matrix_id uuid references public.sm_monthly_scheme_matrices(id),
  add column if not exists sm_authority_tier text,
  add column if not exists sm_threshold_limit numeric(12,2) not null default 0,
  add column if not exists sm_dealer_scheme_share numeric(12,2) not null default 0,
  add column if not exists sm_kitty_delta numeric(12,2) not null default 0,
  add column if not exists sm_subvention_share numeric(12,2) not null default 0,
  add column if not exists sm_claim_proof_status text not null default 'not_required',
  add column if not exists sm_claim_notes text;

alter table public.sales_submissions
  drop constraint if exists sales_submissions_sm_authority_tier_check;
alter table public.sales_submissions
  add constraint sales_submissions_sm_authority_tier_check
  check (
    sm_authority_tier is null
    or sm_authority_tier in ('within_so', 'within_tl', 'within_sm', 'over_threshold')
  );

alter table public.sales_submissions
  drop constraint if exists sales_submissions_sm_claim_proof_status_check;
alter table public.sales_submissions
  add constraint sales_submissions_sm_claim_proof_status_check
  check (sm_claim_proof_status in ('not_required', 'pending_proof', 'proof_ready', 'submitted'));

-- Strict SM-only read RLS (no SO/TL/BO tampering)
alter table public.sm_monthly_scheme_matrices enable row level security;
alter table public.sm_kitty_monthly_pools enable row level security;
alter table public.sm_kitty_ledger_entries enable row level security;

drop policy if exists sm_matrices_read on public.sm_monthly_scheme_matrices;
create policy sm_matrices_read on public.sm_monthly_scheme_matrices
  for select to authenticated
  using (
    private.is_active()
    and exists (
      select 1 from public.memberships m join public.staff s on s.id = m.staff_id
      where m.staff_id = auth.uid()
        and m.branch_id = sm_monthly_scheme_matrices.branch_id
        and m.role in ('SM', 'Admin')
        and m.active and s.active
    )
  );

drop policy if exists sm_pools_read on public.sm_kitty_monthly_pools;
create policy sm_pools_read on public.sm_kitty_monthly_pools
  for select to authenticated
  using (
    private.is_active()
    and exists (
      select 1 from public.memberships m join public.staff s on s.id = m.staff_id
      where m.staff_id = auth.uid()
        and m.branch_id = sm_kitty_monthly_pools.branch_id
        and m.role in ('SM', 'Admin')
        and m.active and s.active
    )
  );

drop policy if exists sm_kitty_ledger_read on public.sm_kitty_ledger_entries;
create policy sm_kitty_ledger_read on public.sm_kitty_ledger_entries
  for select to authenticated
  using (
    private.is_active()
    and exists (
      select 1 from public.memberships m join public.staff s on s.id = m.staff_id
      where m.staff_id = auth.uid()
        and m.branch_id = sm_kitty_ledger_entries.branch_id
        and m.role in ('SM', 'Admin')
        and m.active and s.active
    )
  );

revoke insert, update, delete on
  public.sm_monthly_scheme_matrices,
  public.sm_kitty_monthly_pools,
  public.sm_kitty_ledger_entries
from public, anon, authenticated;

grant select on
  public.sm_monthly_scheme_matrices,
  public.sm_kitty_monthly_pools,
  public.sm_kitty_ledger_entries
to authenticated;

create or replace function private.normalize_scheme_rules(p_rules jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  elem jsonb;
  v_out jsonb := '[]'::jsonb;
  v_key text;
  v_label text;
  v_max numeric(12,2);
  v_tkm numeric(5,2);
  v_dealer numeric(5,2);
  v_req_proof boolean;
  v_proof_label text;
  v_all_units boolean;
  v_cnt integer := 0;
begin
  if p_rules is null or jsonb_typeof(p_rules) <> 'array' then
    return '[]'::jsonb;
  end if;
  for elem in select value from jsonb_array_elements(p_rules) loop
    exit when v_cnt >= 20;
    if jsonb_typeof(elem) = 'object' then
      v_label := left(btrim(coalesce(elem->>'label', elem->>'key', '')), 80);
      v_key := left(lower(regexp_replace(coalesce(nullif(btrim(elem->>'key'), ''), v_label), '[^a-z0-9_]+', '_', 'g')), 60);
      begin
        v_max := round(greatest(0, coalesce((elem->>'max_amount')::numeric, 0)), 2);
      exception when others then
        v_max := 0;
      end;
      begin
        v_tkm := least(100, greatest(0, coalesce((elem->>'tkm_pct')::numeric, 0)));
      exception when others then
        v_tkm := 0;
      end;
      v_dealer := round(greatest(0, 100 - v_tkm), 2);
      v_req_proof := coalesce((elem->>'requires_proof')::boolean, false);
      v_proof_label := left(btrim(coalesce(elem->>'proof_label', '')), 80);
      v_all_units := coalesce((elem->>'auto_apply_all_units')::boolean, false);
      if v_label <> '' and v_key <> '' then
        v_out := v_out || jsonb_build_array(
          jsonb_build_object(
            'key', v_key,
            'label', v_label,
            'max_amount', v_max,
            'tkm_pct', v_tkm,
            'dealer_pct', v_dealer,
            'requires_proof', v_req_proof,
            'proof_label', v_proof_label,
            'auto_apply_all_units', v_all_units
          )
        );
        v_cnt := v_cnt + 1;
      end if;
    end if;
  end loop;
  return v_out;
end $$;

create or replace function public.upsert_sm_scheme_matrix(
  p_branch uuid,
  p_month_ym text,
  p_model text,
  p_suffix text default '',
  p_so_limit numeric default 10000,
  p_tl_limit numeric default 20000,
  p_sm_limit numeric default 30000,
  p_management_budget numeric default 35000,
  p_kitty_allowance numeric default 30000,
  p_scheme_rules jsonb default '[]'::jsonb,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_model text := left(btrim(coalesce(p_model, '')), 120);
  v_suffix text := left(btrim(coalesce(p_suffix, '')), 120);
  v_month text := btrim(coalesce(p_month_ym, ''));
  v_so numeric(12,2) := round(greatest(0, coalesce(p_so_limit, 0)), 2);
  v_tl numeric(12,2) := round(greatest(0, coalesce(p_tl_limit, 0)), 2);
  v_sm numeric(12,2) := round(greatest(0, coalesce(p_sm_limit, 0)), 2);
  v_budget numeric(12,2) := round(greatest(0, coalesce(p_management_budget, 0)), 2);
  v_kitty numeric(12,2) := round(greatest(0, coalesce(p_kitty_allowance, 0)), 2);
  v_rules jsonb := private.normalize_scheme_rules(p_scheme_rules);
  v_notes text := nullif(left(btrim(coalesce(p_notes, '')), 500), '');
  v_actor_name text;
  v_id uuid;
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_month !~ '^\d{4}-\d{2}$' or v_model = '' then
    raise exception 'invalid_scheme_matrix_input' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role='SM' and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select display_name into v_actor_name from public.staff where id=auth.uid();

  insert into public.sm_monthly_scheme_matrices(
    branch_id, month_ym, model, suffix, so_limit, tl_limit, sm_limit,
    management_budget, kitty_allowance, scheme_rules, notes, active, updated_by, updated_by_name
  ) values (
    p_branch, v_month, v_model, v_suffix, v_so, v_tl, v_sm,
    v_budget, v_kitty, v_rules, v_notes, true, auth.uid(), v_actor_name
  )
  on conflict (branch_id, month_ym, lower(btrim(model)), lower(btrim(suffix))) do update set
    model = excluded.model,
    suffix = excluded.suffix,
    so_limit = excluded.so_limit,
    tl_limit = excluded.tl_limit,
    sm_limit = excluded.sm_limit,
    management_budget = excluded.management_budget,
    kitty_allowance = excluded.kitty_allowance,
    scheme_rules = excluded.scheme_rules,
    notes = excluded.notes,
    active = true,
    updated_by = excluded.updated_by,
    updated_by_name = excluded.updated_by_name,
    updated_at = now()
  returning id into v_id;

  return v_id;
end $$;

create or replace function public.delete_sm_scheme_matrix(
  p_matrix_id uuid
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.sm_monthly_scheme_matrices;
begin
  if auth.uid() is null or p_matrix_id is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into v_row from public.sm_monthly_scheme_matrices where id=p_matrix_id for update;
  if not found then
    raise exception 'matrix_not_found' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_row.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  update public.sm_monthly_scheme_matrices set
    active = false,
    updated_at = now(),
    updated_by = auth.uid()
  where id = v_row.id;

  return v_row.id;
end $$;

create or replace function public.copy_sm_scheme_matrix_month(
  p_branch uuid,
  p_from_month text,
  p_to_month text
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_from text := btrim(coalesce(p_from_month, ''));
  v_to text := btrim(coalesce(p_to_month, ''));
  v_actor_name text;
  v_count integer := 0;
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_from !~ '^\d{4}-\d{2}$' or v_to !~ '^\d{4}-\d{2}$' or v_from = v_to then
    raise exception 'invalid_month' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role='SM' and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select display_name into v_actor_name from public.staff where id=auth.uid();

  insert into public.sm_monthly_scheme_matrices(
    branch_id, month_ym, model, suffix, so_limit, tl_limit, sm_limit,
    management_budget, kitty_allowance, scheme_rules, notes, active, updated_by, updated_by_name
  )
  select
    branch_id, v_to, model, suffix, so_limit, tl_limit, sm_limit,
    management_budget, kitty_allowance, scheme_rules, notes, true, auth.uid(), v_actor_name
  from public.sm_monthly_scheme_matrices
  where branch_id = p_branch and month_ym = v_from and active = true
  on conflict (branch_id, month_ym, lower(btrim(model)), lower(btrim(suffix))) do update set
    so_limit = excluded.so_limit,
    tl_limit = excluded.tl_limit,
    sm_limit = excluded.sm_limit,
    management_budget = excluded.management_budget,
    kitty_allowance = excluded.kitty_allowance,
    scheme_rules = excluded.scheme_rules,
    notes = excluded.notes,
    active = true,
    updated_by = excluded.updated_by,
    updated_by_name = excluded.updated_by_name,
    updated_at = now();

  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function public.upsert_sm_kitty_pool(
  p_branch uuid,
  p_month_ym text,
  p_opening_balance numeric default 0,
  p_carry_forward boolean default false,
  p_notes text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_month text := btrim(coalesce(p_month_ym, ''));
  v_open numeric(12,2) := round(coalesce(p_opening_balance, 0), 2);
  v_notes text := nullif(left(btrim(coalesce(p_notes, '')), 500), '');
  v_actor_name text;
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_month !~ '^\d{4}-\d{2}$' then
    raise exception 'invalid_month' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role='SM' and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select display_name into v_actor_name from public.staff where id=auth.uid();

  insert into public.sm_kitty_monthly_pools(
    branch_id, month_ym, opening_balance, carry_forward_enabled, notes, updated_by, updated_by_name
  ) values (
    p_branch, v_month, v_open, coalesce(p_carry_forward, false), v_notes, auth.uid(), v_actor_name
  )
  on conflict (branch_id, month_ym) do update set
    opening_balance = excluded.opening_balance,
    carry_forward_enabled = excluded.carry_forward_enabled,
    notes = excluded.notes,
    updated_by = excluded.updated_by,
    updated_by_name = excluded.updated_by_name,
    updated_at = now();

  return v_month;
end $$;

create or replace function public.update_sm_claim_proof_status(
  p_booking uuid,
  p_status text,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_notes text := nullif(left(btrim(coalesce(p_notes, '')), 500), '');
begin
  if auth.uid() is null or p_booking is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_status not in ('not_required', 'pending_proof', 'proof_ready', 'submitted') then
    raise exception 'invalid_claim_status' using errcode='22023';
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  update public.sales_submissions set
    sm_claim_proof_status = v_status,
    sm_claim_notes = coalesce(v_notes, sm_claim_notes)
  where booking_id = b.id;

  return b.id;
end $$;

drop function if exists public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb);

create or replace function public.verify_discount_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_approved_discount numeric default 0,
  p_existing_customer boolean default false,
  p_remarks text default null,
  p_tkm_share numeric default null,
  p_nippon_share numeric default null,
  p_invoice_treatment text default 'full',
  p_invoice_deduction numeric default null,
  p_discount_items jsonb default null,
  p_matrix_id uuid default null,
  p_authority_tier text default null,
  p_threshold_limit numeric default null,
  p_dealer_scheme_share numeric default null,
  p_kitty_delta numeric default null,
  p_subvention_share numeric default null,
  p_claim_proof_status text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  handoff public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_disc numeric(12,2);
  v_tkm numeric(12,2);
  v_nippon numeric(12,2);
  v_treatment text;
  v_inv_ded numeric(12,2);
  v_off_inv numeric(12,2);
  v_rem text;
  v_new_data jsonb;
  v_has_balance boolean := false;
  v_next_state text;
  v_has_items boolean := (p_discount_items is not null) and jsonb_typeof(p_discount_items) = 'array';
  v_norm_items jsonb := '[]'::jsonb;
  v_tier text := nullif(lower(btrim(coalesce(p_authority_tier, ''))), '');
  v_threshold numeric(12,2) := round(greatest(0, coalesce(p_threshold_limit, 0)), 2);
  v_dealer_scheme numeric(12,2) := round(greatest(0, coalesce(p_dealer_scheme_share, 0)), 2);
  v_kitty_delta numeric(12,2) := round(coalesce(p_kitty_delta, 0), 2);
  v_subvention numeric(12,2) := round(greatest(0, coalesce(p_subvention_share, 0)), 2);
  v_claim_status text := coalesce(nullif(lower(btrim(coalesce(p_claim_proof_status, ''))), ''), 'not_required');
  v_month_ym text := to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM');
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_disc := round(coalesce(p_approved_discount, 0), 2);
  if v_disc < 0 then
    raise exception 'invalid_discount' using errcode='22023';
  end if;

  if v_tier is not null and v_tier not in ('within_so', 'within_tl', 'within_sm', 'over_threshold') then
    raise exception 'invalid_authority_tier' using errcode='22023';
  end if;
  if v_claim_status not in ('not_required', 'pending_proof', 'proof_ready', 'submitted') then
    v_claim_status := 'not_required';
  end if;

  if p_tkm_share is not null or p_nippon_share is not null then
    v_tkm := round(coalesce(p_tkm_share, 0), 2);
    v_nippon := round(coalesce(p_nippon_share, 0), 2);
    if v_tkm < 0 or v_nippon < 0 or abs((v_tkm + v_nippon) - v_disc) > 0.01 then
      raise exception 'discount_split_mismatch' using errcode='22023';
    end if;
  else
    v_tkm := 0;
    v_nippon := v_disc;
  end if;

  v_treatment := lower(btrim(coalesce(p_invoice_treatment, 'full')));
  if v_treatment not in ('full', 'partial', 'none') then
    raise exception 'invalid_invoice_treatment' using errcode='22023';
  end if;

  if v_treatment = 'full' then
    v_inv_ded := v_disc;
    v_off_inv := 0;
  elsif v_treatment = 'none' then
    v_inv_ded := 0;
    v_off_inv := v_disc;
  else
    if v_disc <= 0 or coalesce(p_invoice_deduction, -1) <= 0 or p_invoice_deduction >= v_disc then
      raise exception 'invalid_partial_deduction' using errcode='22023';
    end if;
    v_inv_ded := round(p_invoice_deduction, 2);
    v_off_inv := round(v_disc - v_inv_ded, 2);
  end if;

  if v_has_items then
    v_norm_items := private.normalize_discount_items(p_discount_items);
  end if;

  v_rem := nullif(btrim(coalesce(p_remarks, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_discount_sm',
    'booking', p_booking,
    'revision', p_revision,
    'discount', v_disc,
    'tkm_share', v_tkm,
    'nippon_share', v_nippon,
    'invoice_treatment', v_treatment,
    'invoice_deduction', v_inv_ded,
    'existing', coalesce(p_existing_customer, false),
    'remarks', v_rem,
    'items', case when v_has_items then v_norm_items else null end,
    'matrix_id', p_matrix_id,
    'tier', v_tier,
    'threshold', v_threshold,
    'dealer_scheme', v_dealer_scheme,
    'kitty_delta', v_kitty_delta,
    'subvention', v_subvention,
    'claim_status', v_claim_status
  );
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'sm_review' then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  if p_matrix_id is not null then
    perform 1 from public.sm_monthly_scheme_matrices where id=p_matrix_id and branch_id=b.branch_id;
    if not found then
      raise exception 'invalid_scheme_matrix' using errcode='22023';
    end if;
  end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null or handoff.tl_checked_at is null then
    raise exception 'tl_approval_required' using errcode='22023';
  end if;

  select display_name into actor_name from public.staff where id=auth.uid();

  select exists(
    select 1 from public.booking_payments
    where booking_id = b.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_document_id is not null
  ) into v_has_balance;

  v_next_state := b.state;
  if b.state = 'sm_review' then
    if handoff.registration_sent_to_sm_at is not null then
      v_next_state := 'bo_review';
    elsif handoff.allocation_ref is not null then
      v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
    end if;
  end if;

  v_new_data := jsonb_set(
    coalesce(b.data, '{}'::jsonb),
    '{existing_customer}',
    to_jsonb(case when coalesce(p_existing_customer, false) then 'yes' else 'no' end)
  );

  update public.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = b.id returning * into b;

  if v_next_state = 'bo_review' then
    insert into public.bo_preparations(booking_id, branch_id) values(b.id, b.branch_id) on conflict(booking_id) do nothing;
  end if;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update public.sales_submissions set
    approved_discount = v_disc,
    sm_tkm_share = v_tkm,
    sm_nippon_share = v_nippon,
    discount_invoice_treatment = v_treatment,
    discount_invoice_deduction = v_inv_ded,
    discount_off_invoice = v_off_inv,
    discount_items = case when v_has_items then v_norm_items else discount_items end,
    discount_verified_at = now(),
    discount_verified_by = auth.uid(),
    discount_verifier_name = actor_name,
    discount_remarks = v_rem,
    sm_approved_at = now(),
    sm_approved_by = auth.uid(),
    sm_approver_name = actor_name,
    sm_matrix_id = p_matrix_id,
    sm_authority_tier = v_tier,
    sm_threshold_limit = v_threshold,
    sm_dealer_scheme_share = v_dealer_scheme,
    sm_kitty_delta = v_kitty_delta,
    sm_subvention_share = v_subvention,
    sm_claim_proof_status = v_claim_status
  where booking_id = b.id;

  if p_matrix_id is not null or p_kitty_delta is not null or v_disc > 0 then
    insert into public.sm_kitty_ledger_entries(
      branch_id, month_ym, booking_id, order_number, customer_name, model, suffix,
      entry_type, amount, threshold_limit, approved_discount, tkm_share, dealer_scheme_share, subvention_share,
      notes, actor_id, actor_name
    ) values (
      b.branch_id,
      v_month_ym,
      b.id,
      b.data->>'booking_number',
      b.data->>'customer_name',
      b.data->>'model',
      b.data->>'suffix_1',
      case when v_kitty_delta >= 0 then 'deal_surplus' else 'deal_draw' end,
      v_kitty_delta,
      v_threshold,
      v_disc,
      v_tkm,
      v_dealer_scheme,
      v_subvention,
      v_rem,
      auth.uid(),
      actor_name
    )
    on conflict (booking_id) where booking_id is not null do update set
      month_ym = excluded.month_ym,
      order_number = excluded.order_number,
      customer_name = excluded.customer_name,
      model = excluded.model,
      suffix = excluded.suffix,
      entry_type = excluded.entry_type,
      amount = excluded.amount,
      threshold_limit = excluded.threshold_limit,
      approved_discount = excluded.approved_discount,
      tkm_share = excluded.tkm_share,
      dealer_scheme_share = excluded.dealer_scheme_share,
      subvention_share = excluded.subvention_share,
      notes = excluded.notes,
      actor_id = excluded.actor_id,
      actor_name = excluded.actor_name;
  end if;

  insert into public.finance_ledger_entries(booking_id, branch_id, dealer_discount, tkm_target, updated_by, updated_by_name)
  values(b.id, b.branch_id, v_nippon, v_tkm, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    dealer_discount = case
      when public.finance_ledger_entries.month_closed_ym is null then excluded.dealer_discount
      else public.finance_ledger_entries.dealer_discount
    end,
    tkm_target = case
      when public.finance_ledger_entries.month_closed_ym is null then excluded.tkm_target
      else public.finance_ledger_entries.tkm_target
    end,
    updated_at = now();

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'booking.discount_verified_by_sm',
    b.id,
    b.revision,
    'Discount Rs. ' || v_disc::text || ' (TKM: Rs. ' || v_tkm::text || ', Nippon: Rs. ' || v_nippon::text || ', Kitty: ' || v_kitty_delta::text || ')'
  );

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function private.normalize_scheme_rules(jsonb) owner to filesdigi_commands;
alter function public.upsert_sm_scheme_matrix(uuid, text, text, text, numeric, numeric, numeric, numeric, numeric, jsonb, text) owner to filesdigi_commands;
alter function public.delete_sm_scheme_matrix(uuid) owner to filesdigi_commands;
alter function public.copy_sm_scheme_matrix_month(uuid, text, text) owner to filesdigi_commands;
alter function public.upsert_sm_kitty_pool(uuid, text, numeric, boolean, text) owner to filesdigi_commands;
alter function public.update_sm_claim_proof_status(uuid, text, text) owner to filesdigi_commands;
alter function public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb, uuid, text, numeric, numeric, numeric, numeric, text) owner to filesdigi_commands;

revoke all on function
  public.upsert_sm_scheme_matrix(uuid, text, text, text, numeric, numeric, numeric, numeric, numeric, jsonb, text),
  public.delete_sm_scheme_matrix(uuid),
  public.copy_sm_scheme_matrix_month(uuid, text, text),
  public.upsert_sm_kitty_pool(uuid, text, numeric, boolean, text),
  public.update_sm_claim_proof_status(uuid, text, text),
  public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb, uuid, text, numeric, numeric, numeric, numeric, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.upsert_sm_scheme_matrix(uuid, text, text, text, numeric, numeric, numeric, numeric, numeric, jsonb, text),
  public.delete_sm_scheme_matrix(uuid),
  public.copy_sm_scheme_matrix_month(uuid, text, text),
  public.upsert_sm_kitty_pool(uuid, text, numeric, boolean, text),
  public.update_sm_claim_proof_status(uuid, text, text),
  public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb, uuid, text, numeric, numeric, numeric, numeric, text)
to authenticated;

revoke create on schema public, private from filesdigi_commands;
