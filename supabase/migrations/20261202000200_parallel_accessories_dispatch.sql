-- Migration: 20261202000200_parallel_accessories_dispatch.sql
-- Removes the Accounts prerequisite from Accessories dispatch so BO can dispatch
-- Accessories in parallel whenever needed, while Accounts remains gated until
-- Insurance underwriting is completed (Rule D-16).

grant create on schema public, private to filesdigi_commands;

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
    -- Accessories can run in parallel at any point once file is with Back Office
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

alter function public.dispatch_bo_department(uuid, uuid, integer, text) owner to filesdigi_commands;
revoke all on function public.dispatch_bo_department(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.dispatch_bo_department(uuid, uuid, integer, text) to authenticated;

revoke create on schema public, private from filesdigi_commands;
