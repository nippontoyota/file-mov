-- Migration: 20261222000500_vehicle_change_requests.sql
-- Adds Customer-Initiated Vehicle Change Request workflow:
--   1. Adds 'vehicle_change_letter' document kind (customer letter proof) uploadable by SO on any non-archived booking
--   2. Adds public.vehicle_change_requests table with RLS (no pending overwrite of bookings.data)
--   3. Adds public.request_vehicle_change (SO only, requires proof letter) & public.decide_vehicle_change (TL only, updates vehicle on approve)

grant create on schema public, private to filesdigi_commands;

-- 1. Allow 'vehicle_change_letter' in booking_documents
alter table public.booking_documents
  drop constraint if exists booking_documents_kind_check;

alter table public.booking_documents
  add constraint booking_documents_kind_check check (
    kind = any (array[
      'aadhaar'::text, 'pan'::text, 'form20'::text, 'form21'::text, 'form22'::text, 'form34'::text,
      'disclaimer'::text, 'vahan_ack'::text, 'payment_receipt'::text, 'cashier_receipt'::text,
      'vehicle_change_letter'::text,
      'insurance_policy'::text, 'vehicle_invoice'::text, 'road_tax_receipt'::text,
      'fastag_document'::text, 'accessories_bill'::text, 'rto_rc_copy'::text,
      'gate_pass'::text, 'delivery_acknowledgment'::text
    ])
  );

create or replace function private.lock_booking_for_document(p_booking uuid, p_kind text) returns public.bookings
language plpgsql security definer set search_path='' as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id=p_booking;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if b.state = 'draft' then
      if not private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
      perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
        where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
      if not found then raise exception 'forbidden' using errcode='42501'; end if;
      select * into b from public.bookings where id=p_booking for update;
    elsif b.state = 'tl_review' then
      perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
        where m.staff_id=auth.uid() and m.branch_id=b.branch_id
          and m.role in ('TL','Admin') and (m.role='Admin' or m.team_id=b.team_id)
          and m.active and s.active for share of m,s;
      if not found then raise exception 'forbidden' using errcode='42501'; end if;
      select * into b from public.bookings where id=p_booking for update;
    else
      raise exception 'forbidden' using errcode='42501';
    end if;

  elsif p_kind = 'vehicle_change_letter' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
          or m.role in ('TL', 'Admin')
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state = 'archived' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from public.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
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
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from public.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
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
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'tl_review' and m.role in ('TL','Admin') and (m.role = 'Admin' or m.team_id = b.team_id) and d.kind in ('aadhaar','pan'))
        or (b.deleted_at is null and b.state <> 'archived' and d.kind = 'vehicle_change_letter' and ((m.role = 'SO' and b.so_id = auth.uid() and m.team_id = b.team_id) or m.role in ('TL', 'Admin')))
        or (b.state in ('bo_review', 'allocated') and m.role in ('BO','Admin') and d.kind in ('form20','form21','form22','form34','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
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

-- 2. Vehicle Change Requests table
create table if not exists public.vehicle_change_requests (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  branch_id uuid not null references public.branches(id),
  team_id uuid not null references public.teams(id),
  requested_by uuid not null references public.staff(id),
  requested_by_name text not null,
  status text not null default 'pending' check(status in ('pending', 'approved', 'rejected')),
  prev_model text not null default '',
  prev_suffix text not null default '',
  prev_colour text not null default '',
  prev_interior text not null default '',
  new_model text not null check(length(btrim(new_model)) between 1 and 200),
  new_suffix text not null check(length(btrim(new_suffix)) between 1 and 200),
  new_colour text not null check(length(btrim(new_colour)) between 1 and 200),
  new_interior text not null default '',
  reason text not null default '',
  proof_document_id uuid not null references public.booking_documents(id),
  reviewed_by uuid references public.staff(id),
  reviewed_by_name text,
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz not null default now()
);

create unique index if not exists vehicle_change_pending_unique_idx
  on public.vehicle_change_requests(booking_id)
  where status = 'pending';

create index if not exists vehicle_change_team_pending_idx
  on public.vehicle_change_requests(branch_id, team_id, status, created_at desc);

alter table public.vehicle_change_requests enable row level security;

drop policy if exists vehicle_change_read on public.vehicle_change_requests;
create policy vehicle_change_read on public.vehicle_change_requests
  for select to authenticated
  using (private.can_read_booking_id(booking_id));

revoke all on public.vehicle_change_requests from public, anon, authenticated, service_role;
grant select on public.vehicle_change_requests to authenticated;
alter table public.vehicle_change_requests owner to filesdigi_commands;

-- 3. SO initiates a Vehicle Change Request with mandatory customer letter proof (does not overwrite booking yet)
create or replace function public.request_vehicle_change(
  p_operation uuid,
  p_booking uuid,
  p_new_model text,
  p_new_suffix text,
  p_new_colour text,
  p_new_interior text default '',
  p_reason text default '',
  p_proof_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_model text;
  v_suffix text;
  v_colour text;
  v_interior text;
  v_reason text;
  v_prev_m text;
  v_prev_s text;
  v_prev_c text;
  v_prev_i text;
  v_id uuid;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_model := btrim(coalesce(p_new_model, ''));
  v_suffix := btrim(coalesce(p_new_suffix, ''));
  v_colour := btrim(coalesce(p_new_colour, ''));
  v_interior := btrim(coalesce(p_new_interior, ''));
  v_reason := btrim(coalesce(p_reason, ''));

  if v_model = '' or v_suffix = '' or v_colour = '' then
    raise exception 'new_vehicle_details_required' using errcode='22023';
  end if;
  if p_proof_document is null then
    raise exception 'proof_document_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'request_vehicle_change',
    'booking', p_booking,
    'm', v_model,
    's', v_suffix,
    'c', v_colour,
    'i', v_interior,
    'proof', p_proof_document
  );
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null or b.state = 'archived' then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid()
      and m.branch_id=b.branch_id
      and m.team_id=b.team_id
      and b.so_id=auth.uid()
      and m.role='SO'
      and m.active and s.active
    for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if not exists(
    select 1 from public.booking_documents d
    where d.id = p_proof_document
      and d.booking_id = b.id
      and d.status = 'ready'
      and d.kind = 'vehicle_change_letter'
  ) then
    raise exception 'invalid_proof_document' using errcode='22023';
  end if;

  if exists(
    select 1 from public.vehicle_change_requests
    where booking_id = b.id and status = 'pending'
  ) then
    raise exception 'vehicle_change_already_pending' using errcode='22023';
  end if;

  v_prev_m := coalesce(b.data->>'model', '');
  v_prev_s := coalesce(b.data->>'suffix_1', '');
  v_prev_c := coalesce(b.data->>'colour_1', '');
  v_prev_i := coalesce(b.data->>'interior_colour', '');

  if lower(v_model) = lower(v_prev_m)
     and lower(v_suffix) = lower(v_prev_s)
     and lower(v_colour) = lower(v_prev_c)
     and lower(v_interior) = lower(v_prev_i) then
    raise exception 'vehicle_unchanged' using errcode='22023';
  end if;

  select display_name into actor_name from public.staff where id = auth.uid();

  insert into public.vehicle_change_requests(
    booking_id, branch_id, team_id, requested_by, requested_by_name,
    prev_model, prev_suffix, prev_colour, prev_interior,
    new_model, new_suffix, new_colour, new_interior,
    reason, proof_document_id
  ) values (
    b.id, b.branch_id, b.team_id, auth.uid(), coalesce(actor_name, 'Sales Officer'),
    v_prev_m, v_prev_s, v_prev_c, v_prev_i,
    v_model, v_suffix, v_colour, v_interior,
    v_reason, p_proof_document
  ) returning id into v_id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.vehicle_change_requested', b.id, b.revision, v_model || ' · ' || v_suffix || ' · ' || v_colour);

  insert into private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

-- 4. TL reviews customer proof letter and Approves (updates booking vehicle) or Rejects
create or replace function public.decide_vehicle_change(
  p_operation uuid,
  p_request_id uuid,
  p_decision text,
  p_notes text default ''
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  v_req public.vehicle_change_requests;
  b public.bookings;
  sub public.sales_submissions;
  saved private.command_results;
  req_json jsonb;
  v_decision text;
  v_notes text;
  actor_name text;
  v_new_data jsonb;
  v_next_state text;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_decision := lower(btrim(coalesce(p_decision, '')));
  if v_decision not in ('approved', 'rejected') then
    raise exception 'invalid_decision' using errcode='22023';
  end if;
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req_json := jsonb_build_object('command', 'decide_vehicle_change', 'id', p_request_id, 'decision', v_decision, 'notes', v_notes);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req_json then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into v_req from public.vehicle_change_requests where id = p_request_id for update;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into b from public.bookings where id = v_req.booking_id for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid()
      and m.branch_id=b.branch_id
      and m.team_id=b.team_id
      and m.role='TL'
      and m.active and s.active
    for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  if v_req.status <> 'pending' then
    return v_req.id;
  end if;

  select display_name into actor_name from public.staff where id = auth.uid();

  update public.vehicle_change_requests set
    status = v_decision,
    reviewed_by = auth.uid(),
    reviewed_by_name = actor_name,
    reviewed_at = now(),
    review_notes = v_notes
  where id = v_req.id;

  if v_decision = 'approved' then
    v_new_data := coalesce(b.data, '{}'::jsonb)
      || jsonb_build_object(
        'model', v_req.new_model,
        'suffix_1', v_req.new_suffix,
        'colour_1', v_req.new_colour
      );
    if v_req.new_interior <> '' then
      v_new_data := v_new_data || jsonb_build_object('interior_colour', v_req.new_interior);
    end if;

    if coalesce(v_new_data->>'registration_same', 'no') = 'yes' then
      v_new_data := v_new_data || jsonb_build_object(
        'registration_model', v_req.new_model,
        'registration_suffix', v_req.new_suffix,
        'registration_colour', v_req.new_colour
      );
    end if;

    -- Clear stale allocated VIN if old VIN no longer matches changed vehicle preference
    v_new_data := v_new_data - 'allocation_ref' - 'engine_no';

    v_next_state := case when b.state = 'allocated' then 'sm_review' else b.state end;

    update public.bookings set
      state = v_next_state,
      data = v_new_data,
      revision = revision + 1,
      updated_at = now()
    where id = b.id returning * into b;

    insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
      values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

    select * into sub from public.sales_submissions where booking_id = b.id for update;
    if found then
      update public.sales_submissions set
        allocation_ref = null,
        engine_no = null,
        stock_blocked_at = null,
        stock_block_ref = null,
        tl_block_triggered_at = null,
        tl_block_trigger_ref = null
      where booking_id = b.id;
    end if;

    insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'tl.vehicle_change_approved', b.id, b.revision, v_req.prev_model || ' -> ' || v_req.new_model || ' (' || v_req.new_suffix || ')');
  else
    insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
      values(b.branch_id, auth.uid(), 'tl.vehicle_change_rejected', b.id, b.revision, coalesce(v_notes, 'Rejected by Team Leader'));
  end if;

  insert into private.command_results values(auth.uid(), p_operation, req_json, v_req.id);
  return v_req.id;
end $$;

alter function private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function private.document_object_insert(text) owner to filesdigi_commands;
alter function public.request_vehicle_change(uuid, uuid, text, text, text, text, text, uuid) owner to filesdigi_commands;
alter function public.decide_vehicle_change(uuid, uuid, text, text) owner to filesdigi_commands;

revoke all on function
  public.request_vehicle_change(uuid, uuid, text, text, text, text, text, uuid),
  public.decide_vehicle_change(uuid, uuid, text, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.request_vehicle_change(uuid, uuid, text, text, text, text, text, uuid),
  public.decide_vehicle_change(uuid, uuid, text, text)
to authenticated;

revoke create on schema public, private from filesdigi_commands;
