-- Migration: 20261222000600_finance_conversion_tracking.sql
-- Post-TL Finance Officer workflow: In-House Finance (Ideal) vs Cash Purchase vs Outer Finance
-- Captures mandatory reasons, outer bank, optional interest rate (ROI %), and comments.

alter table public.finance_ledger_entries
  add column if not exists finance_type text
    check (finance_type is null or finance_type in ('in_house', 'cash', 'outer')),
  add column if not exists finance_non_inhouse_reason text,
  add column if not exists outer_finance_bank text,
  add column if not exists outer_finance_roi numeric(5,2),
  add column if not exists finance_case_comments text,
  add column if not exists finance_type_recorded_at timestamptz,
  add column if not exists finance_type_recorded_by uuid references public.staff(id),
  add column if not exists finance_type_recorded_by_name text;

create index if not exists finance_ledger_type_idx
  on public.finance_ledger_entries(branch_id, finance_type);

create or replace function public.save_finance_deal_type(
  p_operation uuid,
  p_booking uuid,
  p_finance_type text,
  p_reason text default null,
  p_outer_bank text default null,
  p_outer_roi numeric default null,
  p_comments text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  v_existing public.finance_ledger_entries;
  v_saved private.command_results;
  v_req jsonb;
  v_type text;
  v_reason text;
  v_bank text;
  v_comments text;
  v_roi numeric(5,2);
  v_actor_name text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_type := lower(btrim(coalesce(p_finance_type, '')));
  if v_type not in ('in_house', 'cash', 'outer') then
    raise exception 'invalid_finance_type' using errcode='22023';
  end if;

  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  v_bank := nullif(btrim(coalesce(p_outer_bank, '')), '');
  v_comments := nullif(btrim(coalesce(p_comments, '')), '');
  if v_comments is not null and length(v_comments) > 1000 then
    raise exception 'comments_too_long' using errcode='22023';
  end if;

  if v_type = 'cash' then
    if v_reason is null or length(v_reason) > 200 then
      raise exception 'cash_reason_required' using errcode='22023';
    end if;
    v_bank := null;
    v_roi := null;
  elsif v_type = 'outer' then
    if v_bank is null or length(v_bank) > 160 then
      raise exception 'outer_bank_required' using errcode='22023';
    end if;
    if v_reason is null or length(v_reason) > 200 then
      raise exception 'outer_reason_required' using errcode='22023';
    end if;
    if p_outer_roi is not null then
      if p_outer_roi <= 0 or p_outer_roi >= 50 then
        raise exception 'invalid_outer_roi' using errcode='22023';
      end if;
      v_roi := round(p_outer_roi, 2);
    else
      v_roi := null;
    end if;
  else
    -- in_house: clear non-in-house fields
    v_reason := null;
    v_bank := null;
    v_roi := null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'save_finance_deal_type',
    'booking', p_booking,
    'type', v_type,
    'reason', v_reason,
    'bank', v_bank,
    'roi', v_roi,
    'comments', v_comments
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
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into v_existing from public.finance_ledger_entries where booking_id=b.id for update;
  if found and v_existing.month_closed_ym is not null then
    if exists (
      select 1 from public.month_end_closings mc
      where mc.branch_id=b.branch_id and mc.period_ym=v_existing.month_closed_ym and mc.status='closed'
    ) then
      raise exception 'month_closed' using errcode='22023';
    end if;
  end if;

  select display_name into v_actor_name from public.staff where id=auth.uid() and active;

  insert into public.finance_ledger_entries (
    booking_id,
    branch_id,
    finance_type,
    finance_non_inhouse_reason,
    outer_finance_bank,
    outer_finance_roi,
    finance_case_comments,
    finance_type_recorded_at,
    finance_type_recorded_by,
    finance_type_recorded_by_name,
    updated_by,
    updated_by_name,
    updated_at
  ) values (
    b.id,
    b.branch_id,
    v_type,
    v_reason,
    v_bank,
    v_roi,
    v_comments,
    now(),
    auth.uid(),
    v_actor_name,
    auth.uid(),
    v_actor_name,
    now()
  )
  on conflict (booking_id) do update set
    finance_type = excluded.finance_type,
    finance_non_inhouse_reason = excluded.finance_non_inhouse_reason,
    outer_finance_bank = excluded.outer_finance_bank,
    outer_finance_roi = excluded.outer_finance_roi,
    finance_case_comments = excluded.finance_case_comments,
    finance_type_recorded_at = now(),
    finance_type_recorded_by = auth.uid(),
    finance_type_recorded_by_name = v_actor_name,
    updated_by = auth.uid(),
    updated_by_name = v_actor_name,
    updated_at = now();

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
  values (
    b.branch_id,
    auth.uid(),
    'finance.deal_type_saved',
    b.id,
    v_type || coalesce(' · ' || v_bank, '') || coalesce(' · ' || v_reason, '')
  );

  insert into private.command_results values(auth.uid(), p_operation, v_req, b.id);
  return b.id;
end $$;

revoke all on function public.save_finance_deal_type(uuid, uuid, text, text, text, numeric, text) from public, anon, service_role;
grant execute on function public.save_finance_deal_type(uuid, uuid, text, text, text, numeric, text) to authenticated;
