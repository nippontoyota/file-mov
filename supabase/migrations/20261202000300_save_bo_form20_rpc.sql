-- Migration: 20261202000300_save_bo_form20_rpc.sql
-- Stores Form 20 inline edits and field position offsets on bo_preparations.form20_data
-- so bookings.data retains its strict OBF check constraint (valid_booking_draft).

grant create on schema public to filesdigi_commands;

alter table public.bo_preparations
  add column if not exists form20_data jsonb;

create or replace function public.save_bo_form20_data(
  p_booking uuid,
  p_form20 jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into b from public.bookings where id = p_booking;
  if not found or b.deleted_at is not null then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;

  perform 1
  from public.memberships m
  join public.staff s on s.id = m.staff_id
  where m.staff_id = auth.uid()
    and m.branch_id = b.branch_id
    and m.role in ('BO', 'SM', 'Admin')
    and m.active
    and s.active
  for share of m, s;

  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into prep from public.bo_preparations where booking_id = b.id for update;
  if prep.pdi_status is distinct from 'passed' then
    raise exception 'pdi_passed_required' using errcode = '22023';
  end if;

  update public.bo_preparations
  set form20_data = coalesce(p_form20, '{}'::jsonb),
      updated_at = now()
  where booking_id = b.id;

  return b.id;
end $$;

alter function public.save_bo_form20_data(uuid, jsonb) owner to filesdigi_commands;
revoke all on function public.save_bo_form20_data(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_bo_form20_data(uuid, jsonb) to authenticated;
revoke create on schema public from filesdigi_commands;
