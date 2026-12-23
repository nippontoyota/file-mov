-- Migration: 20261222001900_fix_can_read_booking_id_pdi.sql
-- Restore strict pre-handover Admin/BO draft exclusion from 20261222000200 while preserving PDI dispatch scoping.

grant create on schema public, private to filesdigi_commands;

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
                and exists(select 1 from public.bo_preparations p where p.booking_id = b.id and p.accounts_dispatched_at is not null)
              )
              or (
                m.role = 'Accessories'
                and exists(select 1 from public.bo_preparations p where p.booking_id = b.id and p.accessories_dispatched_at is not null)
              )
              or (
                m.role = 'Security'
                and (
                  exists(select 1 from public.delivery_records d where d.booking_id = b.id and d.financial_closure_at is not null)
                  or b.state in ('bo_review', 'archived')
                )
              )
            )
        )
      )
    )
  )
$$;

alter function private.can_read_booking_id(uuid) owner to filesdigi_commands;
revoke all on function private.can_read_booking_id(uuid) from public, anon, authenticated, service_role;
grant execute on function private.can_read_booking_id(uuid) to authenticated;

revoke create on schema public, private from filesdigi_commands;
