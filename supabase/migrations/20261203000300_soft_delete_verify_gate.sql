-- Migration: 20261203000300_soft_delete_verify_gate.sql
-- Ensures public gate pass verification rejects soft-deleted bookings.

grant create on schema public to filesdigi_commands;

create or replace function public.verify_public_gate_pass(p_booking_id uuid)
returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  dr public.delivery_records;
  bp public.bo_preparations;
  sub public.sales_submissions;
begin
  select * into dr from public.delivery_records where booking_id=p_booking_id;
  if not found or dr.gate_pass_issued_at is null then
    return jsonb_build_object('valid', false, 'reason', 'gate_pass_not_found');
  end if;

  select * into b from public.bookings where id=p_booking_id;
  if not found or b.deleted_at is not null then
    return jsonb_build_object('valid', false, 'reason', 'booking_deleted');
  end if;

  select * into bp from public.bo_preparations where booking_id=p_booking_id;
  select * into sub from public.sales_submissions where booking_id=p_booking_id;

  return jsonb_build_object(
    'valid', true,
    'gate_pass_no', dr.gate_pass_no,
    'gate_pass_issued_at', dr.gate_pass_issued_at,
    'security_officer_name', dr.security_officer_name,
    'odometer_reading', dr.odometer_reading,
    'financial_closure_at', dr.financial_closure_at,
    'delivered_at', dr.delivered_at,
    'recipient_name', dr.recipient_name,
    'keys_handed_over', dr.keys_handed_over,
    'status', dr.status,
    'customer_name', b.data->>'customer_name',
    'booking_number', b.data->>'booking_number',
    'model', b.data->>'model',
    'variant', b.data->>'suffix_1',
    'colour', b.data->>'colour_1',
    'chassis_number', sub.allocation_ref,
    'registration_no', coalesce(bp.rto_registration_no, 'Temporary / In-Process')
  );
end $$;

alter function public.verify_public_gate_pass(uuid) owner to filesdigi_commands;
revoke all on function public.verify_public_gate_pass(uuid) from public, anon, authenticated, service_role;
grant execute on function public.verify_public_gate_pass(uuid) to anon, authenticated;

revoke create on schema public from filesdigi_commands;

notify pgrst, 'reload schema';
