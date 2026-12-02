-- Migration: 20261202000100_cash_payment_no_proof.sql
-- Cash payments verified at the Cashier counter do not require a payment proof slip/screenshot.
-- Card, UPI, and Cheque payments still strictly require an attached ready proof document.

grant create on schema public, private to filesdigi_commands;

create or replace function public.verify_booking_payment(
  p_operation uuid,
  p_payment_id uuid,
  p_receipt_no text,
  p_proof_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  pay public.booking_payments;
  req jsonb;
  saved private.command_results;
  v_receipt text;
  v_proof uuid;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_receipt := nullif(btrim(coalesce(p_receipt_no, '')), '');
  if v_receipt is null or length(v_receipt) > 50 then raise exception 'receipt_no_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'verify_booking_payment',
    'payment_id', p_payment_id,
    'receipt_no', v_receipt,
    'proof_document', p_proof_document
  );

  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into pay from public.booking_payments where id=p_payment_id for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Must be Cashier in branch
  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=pay.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if pay.status = 'verified' then return pay.id; end if;

  -- Proof is required for non-cash modes; optional for cash counter collections
  v_proof := coalesce(p_proof_document, pay.proof_document_id);
  if pay.payment_method <> 'cash' and v_proof is null then
    raise exception 'proof_document_required' using errcode='22023';
  end if;

  -- Validate proof document when provided
  if v_proof is not null and not exists (
    select 1 from public.booking_documents d
    where d.id = v_proof and d.booking_id = pay.booking_id and d.status = 'ready'
  ) then
    raise exception 'invalid_proof_document' using errcode='22023';
  end if;

  update public.booking_payments set
    status = 'verified',
    receipt_no = v_receipt,
    proof_document_id = v_proof,
    verified_by = auth.uid(),
    verified_at = now(),
    updated_at = now()
  where id = pay.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
    values(pay.branch_id, auth.uid(), 'cashier.payment_verified', pay.id, v_receipt);

  insert into private.command_results values(auth.uid(), p_operation, req, pay.id);
  return pay.id;
end $$;

alter function public.verify_booking_payment(uuid, uuid, text, uuid) owner to filesdigi_commands;
revoke all on function public.verify_booking_payment(uuid, uuid, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.verify_booking_payment(uuid, uuid, text, uuid)
  to authenticated;

revoke create on schema public, private from filesdigi_commands;
