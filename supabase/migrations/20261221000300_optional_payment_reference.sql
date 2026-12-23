-- Make customer payment reference_no optional on booking_payments & record_booking_payment

grant create on schema public, private to filesdigi_commands;

alter table public.booking_payments
  drop constraint if exists booking_payments_reference_no_check;

alter table public.booking_payments
  add constraint booking_payments_reference_no_check
  check(length(reference_no) between 0 and 100);

create or replace function public.record_booking_payment(
  p_operation uuid,
  p_booking uuid,
  p_amount numeric,
  p_method text,
  p_reference text default '',
  p_proof_document uuid default null,
  p_payment_type text default 'booking_advance'
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  req jsonb;
  saved private.command_results;
  v_method text;
  v_ref text;
  v_type text;
  v_id uuid;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount' using errcode='22023'; end if;

  v_method := lower(btrim(coalesce(p_method, '')));
  if v_method not in ('card', 'upi', 'cheque', 'cash') then raise exception 'invalid_payment_method' using errcode='22023'; end if;

  v_ref := coalesce(btrim(p_reference), '');
  if length(v_ref) > 100 then raise exception 'invalid_reference' using errcode='22023'; end if;

  v_type := lower(btrim(coalesce(p_payment_type, 'booking_advance')));
  if v_type not in ('booking_advance', 'balance_payment', 'margin_money', 'accessories') then
    raise exception 'invalid_payment_type' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_booking_payment',
    'booking', p_booking,
    'amount', p_amount,
    'method', v_method,
    'reference', v_ref,
    'proof_document', p_proof_document,
    'payment_type', v_type
  );

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
      (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id and (
        (v_type = 'booking_advance' and b.state = 'draft') or
        (v_type = 'balance_payment' and b.state in ('allocated', 'sm_review'))
      ))
      or m.role='Cashier'
    ) for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_proof_document is not null then
    perform 1 from public.booking_documents
      where id=p_proof_document and booking_id=b.id and status='ready' and kind='payment_receipt';
    if not found then raise exception 'invalid_proof_document' using errcode='22023'; end if;
  end if;

  insert into public.booking_payments(
    booking_id,
    branch_id,
    payment_type,
    amount,
    payment_method,
    reference_no,
    proof_document_id,
    created_by
  ) values (
    b.id,
    b.branch_id,
    v_type,
    p_amount,
    v_method,
    v_ref,
    p_proof_document,
    auth.uid()
  ) returning id into v_id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
    values(b.branch_id, auth.uid(), 'cashier.payment_recorded', v_id, v_method || ':' || p_amount::text);

  insert into private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

alter function public.record_booking_payment(uuid, uuid, numeric, text, text, uuid, text) owner to filesdigi_commands;
revoke all on function public.record_booking_payment(uuid, uuid, numeric, text, text, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.record_booking_payment(uuid, uuid, numeric, text, text, uuid, text) to authenticated;

revoke create on schema public, private from filesdigi_commands;
