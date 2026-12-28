-- Migration: 20261228000400_bo_sale_letter_and_disclaimer_docs.sql
-- Adds 'sale_letter' to booking_documents allowed kinds and grants BO/Admin upload access
-- alongside 'disclaimer' and 'vahan_ack' before sending to Accounts.

alter table public.booking_documents
  drop constraint if exists booking_documents_kind_check;

alter table public.booking_documents
  add constraint booking_documents_kind_check check (
    kind = any (array[
      'aadhaar'::text, 'pan'::text, 'customer_photo'::text,
      'driving_licence'::text, 'passport'::text, 'voter_id'::text, 'address_proof'::text, 'gst_certificate'::text,
      'form20'::text, 'form21'::text, 'form22'::text, 'form34'::text,
      'sale_letter'::text, 'disclaimer'::text, 'vahan_ack'::text, 'payment_receipt'::text, 'cashier_receipt'::text,
      'vehicle_change_letter'::text,
      'insurance_policy'::text, 'vehicle_invoice'::text, 'road_tax_receipt'::text,
      'fastag_document'::text, 'accessories_bill'::text, 'rto_rc_copy'::text,
      'gate_pass'::text, 'delivery_acknowledgment'::text
    ])
  );

grant create on schema public, private to filesdigi_commands;

create or replace function private.lock_booking_for_document(p_booking uuid, p_kind text) returns public.bookings
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
begin
  if auth.uid() is null or not private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from public.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar', 'pan', 'driving_licence', 'passport', 'voter_id', 'address_proof', 'gst_certificate') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (b.state='draft' and b.so_id=auth.uid() and m.role='SO' and m.team_id=b.team_id)
        or (b.state='tl_review' and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id))
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'customer_photo' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or (m.role='TL' and m.team_id=b.team_id)
        or m.role='Admin'
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state not in ('sm_review', 'allocated', 'bo_review') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
        or m.role in ('TL','Admin')
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','sale_letter','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'sm_review', 'allocated', 'bo_review'))
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  elsif p_kind = 'cashier_receipt' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and m.role in ('Cashier', 'Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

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
    if not exists (select 1 from public.bo_preparations prep where prep.booking_id=b.id and prep.insurance_completed_at is not null) then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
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
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;

  else
    raise exception 'invalid_document_kind' using errcode='22023';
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
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan','driving_licence','passport','voter_id','address_proof','gst_certificate'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan','driving_licence','passport','voter_id','address_proof','gst_certificate'))
        or (b.state in ('sm_review', 'allocated', 'bo_review') and d.kind = 'customer_photo' and (
          (b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role = 'TL' and m.team_id = b.team_id)
          or m.role = 'Admin'
        ))
        or (b.deleted_at is null and b.state <> 'archived' and d.kind = 'vehicle_change_letter' and ((m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id) or m.role in ('TL', 'Admin')))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','sale_letter','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'sm_review', 'allocated', 'bo_review') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Finance', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'cashier_receipt' and b.deleted_at is null and b.state <> 'archived' and m.role in ('Cashier', 'Admin'))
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
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

alter function private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function private.document_object_insert(text) owner to filesdigi_commands;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
