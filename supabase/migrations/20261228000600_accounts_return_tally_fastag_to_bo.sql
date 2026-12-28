-- Migration: 20261228000600_accounts_return_tally_fastag_to_bo.sql
-- Supports PDF Arrow 6 (SRC-H06): after Accounts completes Job 1 (Tally/Invoice + file upload)
-- and Job 2 (FASTag + receipt upload), Accounts explicitly returns the file to Back Office
-- before the subsequent Road Tax / Final Clearance stage.

alter table public.bo_preparations
  add column if not exists accounts_returned_at timestamptz,
  add column if not exists accounts_returned_by uuid references public.staff(id);

grant create on schema public, private to filesdigi_commands;

create or replace function public.return_accounts_tally_fastag_to_bo(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  prep public.bo_preparations;
  v_rec public.accounts_records;
  actor_name text;
  v_now timestamptz := now();
  v_req jsonb;
  v_saved private.command_results;
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_req := jsonb_build_object(
    'command', 'return_accounts_tally_fastag_to_bo',
    'booking', p_booking,
    'revision', p_revision
  );
  select * into v_saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if v_saved.input <> v_req then raise exception 'operation_reused' using errcode='22023'; end if;
    return v_saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into prep from public.bo_preparations where booking_id=b.id for update;
  if not found or prep.accounts_dispatched_at is null then
    raise exception 'accounts_not_dispatched' using errcode='42501';
  end if;

  select * into v_rec from public.accounts_records where booking_id=b.id;
  if not found or v_rec.invoice_number is null then
    raise exception 'tally_invoice_missing' using errcode='22023';
  end if;
  if v_rec.invoice_document_id is null then
    raise exception 'tally_document_missing' using errcode='22023';
  end if;
  if v_rec.fastag_tag_id is null then
    raise exception 'fastag_missing' using errcode='22023';
  end if;
  if v_rec.fastag_document_id is null then
    raise exception 'fastag_document_missing' using errcode='22023';
  end if;

  update public.bo_preparations set
    accounts_returned_at = coalesce(accounts_returned_at, v_now),
    accounts_returned_by = coalesce(accounts_returned_by, auth.uid()),
    updated_at = v_now
  where booking_id = b.id;

  update public.bookings set
    state = case when state = 'allocated' then 'bo_review' else state end,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id
  returning * into b;

  select display_name into actor_name from public.staff where id=auth.uid();
  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'accounts.returned_to_bo',
    b.id,
    b.revision,
    'Accounts returned Tally (' || coalesce(v_rec.tally_voucher_no, v_rec.invoice_number) || ') and FASTag (' || v_rec.fastag_tag_id || ') to Back Office'
  );

  insert into private.command_results values(auth.uid(), p_operation, v_req, b.id);

  return b.id;
end $$;

alter function public.return_accounts_tally_fastag_to_bo(uuid, uuid, integer) owner to filesdigi_commands;
revoke all on function public.return_accounts_tally_fastag_to_bo(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.return_accounts_tally_fastag_to_bo(uuid, uuid, integer) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
