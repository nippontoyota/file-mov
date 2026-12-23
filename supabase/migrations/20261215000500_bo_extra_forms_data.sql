-- Migration: 20261215000500_bo_extra_forms_data.sql
-- Stores Form 21, Form 22, and Form 34 inline edits & position offsets on bo_preparations.forms_data.

grant create on schema public to filesdigi_commands;

alter table public.bo_preparations
  add column if not exists forms_data jsonb not null default '{}'::jsonb;

create or replace function public.save_bo_form_data(
  p_booking uuid,
  p_form_key text,
  p_data jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_form_key not in ('form21', 'form22', 'form34') then
    raise exception 'invalid_form_key' using errcode = '22023';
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
  if not found or prep.pdi_status is distinct from 'passed' then
    raise exception 'pdi_passed_required' using errcode = '22023';
  end if;

  update public.bo_preparations
  set forms_data = coalesce(forms_data, '{}'::jsonb) || jsonb_build_object(p_form_key, coalesce(p_data, '{}'::jsonb)),
      updated_at = now()
  where booking_id = b.id;

  return b.id;
end $$;

alter function public.save_bo_form_data(uuid, text, jsonb) owner to filesdigi_commands;
revoke all on function public.save_bo_form_data(uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_bo_form_data(uuid, text, jsonb) to authenticated;

revoke create on schema public from filesdigi_commands;

notify pgrst, 'reload schema';
