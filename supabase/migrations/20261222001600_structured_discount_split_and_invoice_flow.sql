-- Migration: 20261222001600_structured_discount_split_and_invoice_flow.sql
-- Adds structured multi-line discount breakdown (SO -> TL -> SM),
-- SM Bearership Split (TKM vs Nippon / Dealer), and
-- Invoice Treatment flow ('full' | 'partial' | 'none') with automatic Side 3 ledger sync.

grant create on schema public, private to filesdigi_commands;

alter table public.sales_submissions
  add column if not exists discount_items jsonb not null default '[]'::jsonb,
  add column if not exists sm_tkm_share numeric(12,2) not null default 0,
  add column if not exists sm_nippon_share numeric(12,2) not null default 0,
  add column if not exists discount_invoice_treatment text not null default 'full',
  add column if not exists discount_invoice_deduction numeric(12,2) not null default 0,
  add column if not exists discount_off_invoice numeric(12,2) not null default 0;

alter table public.sales_submissions
  drop constraint if exists sales_submissions_discount_invoice_treatment_check;
alter table public.sales_submissions
  add constraint sales_submissions_discount_invoice_treatment_check
  check (discount_invoice_treatment in ('full', 'partial', 'none'));

-- Helper: safely parse/normalize discount_items whether passed as a jsonb array or serialized json string
create or replace function private.normalize_discount_items(p_raw jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_arr jsonb;
  elem jsonb;
  v_out jsonb := '[]'::jsonb;
  v_key text;
  v_label text;
  v_amt numeric;
  v_count integer := 0;
begin
  if p_raw is null then
    return '[]'::jsonb;
  end if;

  if jsonb_typeof(p_raw) = 'string' then
    begin
      if btrim(p_raw #>> '{}') = '' then
        return '[]'::jsonb;
      end if;
      v_arr := (p_raw #>> '{}')::jsonb;
    exception when others then
      return '[]'::jsonb;
    end;
  elsif jsonb_typeof(p_raw) = 'array' then
    v_arr := p_raw;
  else
    return '[]'::jsonb;
  end if;

  if jsonb_typeof(v_arr) <> 'array' then
    return '[]'::jsonb;
  end if;

  for elem in select value from jsonb_array_elements(v_arr) loop
    exit when v_count >= 30;
    if jsonb_typeof(elem) = 'object' then
      v_label := left(btrim(coalesce(elem->>'label', elem->>'key', '')), 80);
      v_key := left(lower(regexp_replace(coalesce(nullif(btrim(elem->>'key'), ''), v_label), '[^a-z0-9_]+', '_', 'g')), 60);
      begin
        v_amt := round(greatest(0, coalesce((elem->>'amount')::numeric, 0)), 2);
      exception when others then
        v_amt := 0;
      end;
      if v_label <> '' and v_amt > 0 then
        v_out := v_out || jsonb_build_array(
          jsonb_build_object(
            'key', coalesce(nullif(v_key, ''), 'other_discount'),
            'label', v_label,
            'amount', v_amt
          )
        );
        v_count := v_count + 1;
      end if;
    end if;
  end loop;

  return v_out;
end $$;

create or replace function private.sum_discount_items(p_items jsonb) returns numeric
language sql immutable set search_path = '' as $$
  select round(coalesce(sum(greatest(0, coalesce((elem->>'amount')::numeric, 0))), 0), 2)
  from jsonb_array_elements(
    case
      when p_items is not null and jsonb_typeof(p_items) = 'array' then p_items
      else '[]'::jsonb
    end
  ) as elem;
$$;

-- Allow 'discount_items' inside bookings.data JSONB drafts
create or replace function private.valid_booking_draft(p_data jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  item record;
  value text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 24000 then
    return false;
  end if;

  for item in select * from jsonb_each(p_data) loop
    if item.key <> all(array[
      'customer_code','booking_number','enquiry_number','booking_date','tl_name',
      'gst_billing','registration_type','customer_name','communication_address',
      'contact_person','mobile','email','pin','model','model_2','suffix_1','suffix_2','colour_1','colour_2',
      'interior_colour','special_request','registration_same','registration_name',
      'registration_address','registration_pin','registration_model','registration_suffix',
      'registration_colour','requested_discount','discount_items','existing_customer','discount_notes',
      'purchase_mode','financier_name','nominee_name','nominee_relation','likely_delivery_date'
    ]) or jsonb_typeof(item.value) <> 'string' then
      return false;
    end if;

    value := item.value #>> '{}';
    if length(value) > (
      case
        when item.key = 'discount_items' then 4000
        when item.key in ('communication_address','special_request','registration_address','discount_notes') then 2000
        else 200
      end
    ) then
      return false;
    end if;
  end loop;

  if coalesce(p_data->>'gst_billing','') not in ('','yes','no')
     or coalesce(p_data->>'registration_type','') not in ('','permanent','temporary')
     or coalesce(p_data->>'existing_customer','') not in ('','yes','no')
     or coalesce(p_data->>'purchase_mode','') not in ('','cash','in_house_finance','own_finance') then
    return false;
  end if;

  if coalesce(p_data->>'booking_date','') <> '' then
    if p_data->>'booking_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    begin
      perform (p_data->>'booking_date')::date;
    exception when others then
      return false;
    end;
  end if;

  if coalesce(p_data->>'likely_delivery_date','') <> '' then
    if p_data->>'likely_delivery_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    begin
      perform (p_data->>'likely_delivery_date')::date;
    exception when others then
      return false;
    end;
  end if;

  return coalesce(p_data->>'pin','') ~ '^$|^[0-9]{6}$'
     and coalesce(p_data->>'registration_pin','') ~ '^$|^[0-9]{6}$'
     and coalesce(p_data->>'requested_discount','') ~ '^$|^[0-9]{1,8}(\.[0-9]{1,2})?$';
end $$;

-- Sync normalized discount_items on save_booking_draft when sales_submissions exists
create or replace function public.save_booking_draft(
  p_operation uuid,
  p_membership uuid,
  p_data jsonb,
  p_confirmed boolean,
  p_booking uuid default null,
  p_revision integer default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  scope public.memberships;
  booking public.bookings;
  saved private.command_results;
  request jsonb;
  actor_name text;
  v_norm_order text;
  v_items jsonb;
  v_req_disc numeric(12,2);
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into scope from public.memberships where id=p_membership and staff_id=auth.uid() and role='SO' and active for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select display_name into actor_name from public.staff where id=auth.uid() and active for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_operation is null or p_confirmed is distinct from true or not private.valid_booking_draft(p_data)
     or (p_booking is null and p_revision is not null) or (p_booking is not null and (p_revision is null or p_revision<1)) then
    raise exception 'invalid_input' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || p_operation::text, 0));
  request := jsonb_build_object('command','save_booking_draft','membership',p_membership,'booking',p_booking,'revision',p_revision,'data',p_data,'confirmed',p_confirmed);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input<>request then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  v_norm_order := upper(regexp_replace(btrim(coalesce(p_data->>'booking_number', '')), '\s+', '', 'g'));
  if v_norm_order <> '' then
    if exists (
      select 1 from public.bookings b
      where b.branch_id = scope.branch_id
        and b.deleted_at is null
        and (p_booking is null or b.id <> p_booking)
        and upper(regexp_replace(btrim(coalesce(b.data->>'booking_number', '')), '\s+', '', 'g')) = v_norm_order
    ) then
      raise exception 'duplicate_order_id' using errcode='22023';
    end if;
  end if;

  if p_booking is null then
    insert into public.bookings(branch_id,team_id,so_id,so_name,data,form_version)
    values(scope.branch_id,scope.team_id,auth.uid(),actor_name,p_data,2)
    returning * into booking;
  else
    select * into booking from public.bookings where id=p_booking for update;
    if not found or booking.deleted_at is not null or booking.so_id<>auth.uid() or booking.branch_id<>scope.branch_id or booking.team_id<>scope.team_id then
      raise exception 'forbidden' using errcode='42501';
    end if;
    if booking.revision<>p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
    if booking.state<>'draft' then raise exception 'invalid_transition' using errcode='22023'; end if;
    update public.bookings set data=p_data,form_version=2,revision=revision+1,updated_at=now() where id=booking.id returning * into booking;
  end if;

  v_items := private.normalize_discount_items(p_data->'discount_items');
  begin
    v_req_disc := coalesce(nullif(btrim(coalesce(p_data->>'requested_discount', '')), '')::numeric, 0);
  exception when others then
    v_req_disc := 0;
  end;
  if jsonb_array_length(v_items) > 0 then
    v_req_disc := private.sum_discount_items(v_items);
  end if;

  update public.sales_submissions set
    discount_items = case when p_data ? 'discount_items' then v_items else discount_items end,
    proposed_discount = case when discount_verified_at is null then v_req_disc else proposed_discount end
  where booking_id = booking.id;

  insert into public.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version)
  values(booking.id,booking.revision,booking.data,auth.uid(),actor_name,booking.form_version);

  perform private.claim_stock_block_for_booking(booking, auth.uid(), actor_name);

  insert into public.audit_events(branch_id,actor_id,action,target_id,revision)
  values(scope.branch_id,auth.uid(),case when p_booking is null then 'booking.draft_created' else 'booking.draft_updated' end,booking.id,booking.revision);

  insert into private.command_results values(auth.uid(),p_operation,request,booking.id);
  return booking.id;
end $$;

-- Update save_registration_stage2 so structured discount_items persist on Stage 2 + sales_submissions
create or replace function public.save_registration_stage2(
  p_operation uuid,
  p_booking uuid,
  p_payload jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  sub public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  caller_role text;
  v_now timestamptz := now();
  n_ex_showroom numeric := greatest(0, coalesce((p_payload->>'ex_showroom')::numeric, 0));
  n_tcs numeric := greatest(0, coalesce((p_payload->>'tcs')::numeric, 0));
  n_insurance numeric := greatest(0, coalesce((p_payload->>'insurance')::numeric, 0));
  n_road_tax numeric := greatest(0, coalesce((p_payload->>'road_tax')::numeric, 0));
  n_ext_warranty numeric := greatest(0, coalesce((p_payload->>'extended_warranty')::numeric, 0));
  n_smiles numeric := greatest(0, coalesce((p_payload->>'smiles')::numeric, 0));
  n_rto_fees numeric := greatest(0, coalesce((p_payload->>'rto_fees')::numeric, 0));
  n_fastag numeric := greatest(0, coalesce((p_payload->>'fastag')::numeric, 0));
  n_vtd numeric := greatest(0, coalesce((p_payload->>'vtd')::numeric, 0));
  n_basic_acc numeric := greatest(0, coalesce((p_payload->>'basic_acc')::numeric, 0));
  n_temp_fee numeric := greatest(0, coalesce((p_payload->>'temp_fee')::numeric, 0));
  n_total_a numeric;
  n_discounts_e numeric := greatest(0, coalesce((p_payload->>'discounts_e')::numeric, 0));
  n_cash_vas numeric := greatest(0, coalesce((p_payload->>'cash_vas_amount')::numeric, 0));
  n_add_discount numeric := greatest(0, coalesce((p_payload->>'additional_discount')::numeric, 0));
  v_existing_cust text := lower(btrim(coalesce(p_payload->>'existing_customer', 'no')));
  v_no_of_veh text := btrim(coalesce(p_payload->>'no_of_vehicle', ''));
  v_source text := btrim(coalesce(p_payload->>'source_of_enquiry', ''));
  v_referred_by text := btrim(coalesce(p_payload->>'referred_by', ''));
  v_taxi_pvt text := btrim(coalesce(p_payload->>'taxi_pvt', ''));
  v_remarks text := btrim(coalesce(p_payload->>'other_remarks', ''));
  v_comp_items jsonb := coalesce(p_payload->'complimentary_items', '[]'::jsonb);
  v_has_disc_items boolean := (p_payload ? 'discount_items') and jsonb_typeof(p_payload->'discount_items') = 'array';
  v_disc_items jsonb := '[]'::jsonb;
  v_stage2 jsonb;
  v_data jsonb;
  v_so_resets boolean := false;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object('command', 'save_registration_stage2', 'booking', p_booking, 'payload', p_payload);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.deleted_at is not null then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if b.state not in ('sm_review', 'allocated', 'bo_review') then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select m.role into caller_role
  from public.memberships m join public.staff s on s.id=m.staff_id
  where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
    and (
      m.role = 'Admin'
      or (m.role='TL' and m.team_id=b.team_id)
      or (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid())
    )
  order by case m.role when 'TL' then 1 when 'Admin' then 2 else 3 end
  limit 1;
  if caller_role is null then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select * into sub from public.sales_submissions where booking_id = b.id for update;
  if not found or sub.registration_stage1_saved_at is null then
    raise exception 'stage1_required' using errcode='22023';
  end if;

  if n_ex_showroom <= 0 then
    raise exception 'ex_showroom_required' using errcode='22023';
  end if;
  if v_existing_cust not in ('yes', 'no') then
    v_existing_cust := 'no';
  end if;
  if jsonb_typeof(v_comp_items) <> 'array' then
    v_comp_items := '[]'::jsonb;
  end if;

  if v_has_disc_items then
    v_disc_items := private.normalize_discount_items(p_payload->'discount_items');
    n_discounts_e := private.sum_discount_items(v_disc_items);
  else
    v_disc_items := coalesce(sub.discount_items, '[]'::jsonb);
  end if;

  n_total_a := n_ex_showroom + n_tcs + n_insurance + n_road_tax + n_ext_warranty + n_smiles + n_rto_fees + n_fastag + n_vtd + n_basic_acc + n_temp_fee;

  select display_name into actor_name from public.staff where id = auth.uid();

  v_stage2 := jsonb_build_object(
    'ex_showroom', n_ex_showroom,
    'tcs', n_tcs,
    'insurance', n_insurance,
    'road_tax', n_road_tax,
    'extended_warranty', n_ext_warranty,
    'smiles', n_smiles,
    'rto_fees', n_rto_fees,
    'fastag', n_fastag,
    'vtd', n_vtd,
    'basic_acc', n_basic_acc,
    'temp_fee', n_temp_fee,
    'total_a', n_total_a,
    'discounts_e', n_discounts_e,
    'discount_items', v_disc_items,
    'cash_vas_amount', n_cash_vas,
    'existing_customer', v_existing_cust,
    'no_of_vehicle', left(v_no_of_veh, 40),
    'complimentary_items', v_comp_items,
    'additional_discount', n_add_discount,
    'source_of_enquiry', left(v_source, 160),
    'referred_by', left(v_referred_by, 160),
    'taxi_pvt', left(v_taxi_pvt, 40),
    'other_remarks', left(v_remarks, 2000)
  );

  v_data := coalesce(b.data, '{}'::jsonb) || jsonb_build_object('existing_customer', v_existing_cust);
  if v_remarks <> '' then
    v_data := v_data || jsonb_build_object('discount_notes', left(v_remarks, 2000));
  end if;
  if v_has_disc_items then
    v_data := v_data || jsonb_build_object(
      'discount_items', left(v_disc_items::text, 4000),
      'requested_discount', n_discounts_e::text
    );
  end if;

  update public.bookings set
    data = v_data,
    revision = revision + 1,
    updated_at = v_now
  where id = b.id returning * into b;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  v_so_resets := (caller_role = 'SO' and sub.registration_sent_to_tl_at is not null);

  update public.sales_submissions set
    registration_stage2_data = v_stage2,
    registration_stage2_saved_at = v_now,
    registration_stage2_saved_by = auth.uid(),
    registration_stage2_saved_by_name = actor_name,
    discount_items = case when v_has_disc_items then v_disc_items else discount_items end,
    proposed_discount = case when discount_verified_at is null and v_has_disc_items then n_discounts_e else proposed_discount end,
    registration_sent_to_tl_at = case when v_so_resets then null else registration_sent_to_tl_at end,
    registration_sent_to_tl_by = case when v_so_resets then null else registration_sent_to_tl_by end,
    registration_sent_to_tl_by_name = case when v_so_resets then null else registration_sent_to_tl_by_name end,
    registration_tl_verified_at = case when v_so_resets then null else registration_tl_verified_at end,
    registration_tl_verified_by = case when v_so_resets then null else registration_tl_verified_by end,
    registration_tl_verifier_name = case when v_so_resets then null else registration_tl_verifier_name end,
    registration_sent_to_sm_at = case when v_so_resets then null else registration_sent_to_sm_at end,
    registration_sent_to_sm_by = case when v_so_resets then null else registration_sent_to_sm_by end,
    registration_sent_to_sm_by_name = case when v_so_resets then null else registration_sent_to_sm_by_name end
  where booking_id = b.id;

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'registration.stage2_saved', b.id, b.revision, 'Total (A): Rs. ' || n_total_a::text);

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- Drop previous 6-arg signature before recreating extended verify_discount_sm
drop function if exists public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text);

create or replace function public.verify_discount_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_approved_discount numeric default 0,
  p_existing_customer boolean default false,
  p_remarks text default null,
  p_tkm_share numeric default null,
  p_nippon_share numeric default null,
  p_invoice_treatment text default 'full',
  p_invoice_deduction numeric default null,
  p_discount_items jsonb default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  handoff public.sales_submissions;
  req jsonb;
  saved private.command_results;
  actor_name text;
  v_disc numeric(12,2);
  v_tkm numeric(12,2);
  v_nippon numeric(12,2);
  v_treatment text;
  v_inv_ded numeric(12,2);
  v_off_inv numeric(12,2);
  v_rem text;
  v_new_data jsonb;
  v_has_balance boolean := false;
  v_next_state text;
  v_has_items boolean := (p_discount_items is not null) and jsonb_typeof(p_discount_items) = 'array';
  v_norm_items jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or p_operation is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  v_disc := round(coalesce(p_approved_discount, 0), 2);
  if v_disc < 0 then
    raise exception 'invalid_discount' using errcode='22023';
  end if;

  if p_tkm_share is not null or p_nippon_share is not null then
    v_tkm := round(coalesce(p_tkm_share, 0), 2);
    v_nippon := round(coalesce(p_nippon_share, 0), 2);
    if v_tkm < 0 or v_nippon < 0 or abs((v_tkm + v_nippon) - v_disc) > 0.01 then
      raise exception 'discount_split_mismatch' using errcode='22023';
    end if;
  else
    -- Backward-compatible default when split params are omitted by legacy callers
    v_tkm := 0;
    v_nippon := v_disc;
  end if;

  v_treatment := lower(btrim(coalesce(p_invoice_treatment, 'full')));
  if v_treatment not in ('full', 'partial', 'none') then
    raise exception 'invalid_invoice_treatment' using errcode='22023';
  end if;

  if v_treatment = 'full' then
    v_inv_ded := v_disc;
    v_off_inv := 0;
  elsif v_treatment = 'none' then
    v_inv_ded := 0;
    v_off_inv := v_disc;
  else
    if v_disc <= 0 or coalesce(p_invoice_deduction, -1) <= 0 or p_invoice_deduction >= v_disc then
      raise exception 'invalid_partial_deduction' using errcode='22023';
    end if;
    v_inv_ded := round(p_invoice_deduction, 2);
    v_off_inv := round(v_disc - v_inv_ded, 2);
  end if;

  if v_has_items then
    v_norm_items := private.normalize_discount_items(p_discount_items);
  end if;

  v_rem := nullif(btrim(coalesce(p_remarks, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_operation::text, 0));
  req := jsonb_build_object(
    'command', 'verify_discount_sm',
    'booking', p_booking,
    'revision', p_revision,
    'discount', v_disc,
    'tkm_share', v_tkm,
    'nippon_share', v_nippon,
    'invoice_treatment', v_treatment,
    'invoice_deduction', v_inv_ded,
    'existing', coalesce(p_existing_customer, false),
    'remarks', v_rem,
    'items', case when v_has_items then v_norm_items else null end
  );
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from public.bookings where id=p_booking for update;
  if not found or b.deleted_at is not null then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if b.state <> 'sm_review' then
    raise exception 'invalid_state' using errcode='22023';
  end if;
  if b.revision is distinct from p_revision then
    raise exception 'stale_revision' using errcode='40001';
  end if;

  select * into handoff from public.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null or handoff.tl_checked_at is null then
    raise exception 'tl_approval_required' using errcode='22023';
  end if;

  select display_name into actor_name from public.staff where id=auth.uid();

  select exists(
    select 1 from public.booking_payments
    where booking_id = b.id
      and payment_type in ('balance_payment', 'margin_money', 'loan_disbursement')
      and status = 'verified'
      and receipt_no is not null
      and receipt_document_id is not null
  ) into v_has_balance;

  v_next_state := b.state;
  if b.state = 'sm_review' then
    if handoff.registration_sent_to_sm_at is not null then
      v_next_state := 'bo_review';
    elsif handoff.allocation_ref is not null then
      v_next_state := case when v_has_balance then 'bo_review' else 'allocated' end;
    end if;
  end if;

  v_new_data := jsonb_set(
    coalesce(b.data, '{}'::jsonb),
    '{existing_customer}',
    to_jsonb(case when coalesce(p_existing_customer, false) then 'yes' else 'no' end)
  );

  update public.bookings set
    state = v_next_state,
    revision = revision + 1,
    updated_at = now(),
    data = v_new_data
  where id = b.id returning * into b;

  if v_next_state = 'bo_review' then
    insert into public.bo_preparations(booking_id, branch_id) values(b.id, b.branch_id) on conflict(booking_id) do nothing;
  end if;

  insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
  values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update public.sales_submissions set
    approved_discount = v_disc,
    sm_tkm_share = v_tkm,
    sm_nippon_share = v_nippon,
    discount_invoice_treatment = v_treatment,
    discount_invoice_deduction = v_inv_ded,
    discount_off_invoice = v_off_inv,
    discount_items = case when v_has_items then v_norm_items else discount_items end,
    discount_verified_at = now(),
    discount_verified_by = auth.uid(),
    discount_verifier_name = actor_name,
    discount_remarks = v_rem,
    sm_approved_at = now(),
    sm_approved_by = auth.uid(),
    sm_approver_name = actor_name
  where booking_id = b.id;

  insert into public.finance_ledger_entries(booking_id, branch_id, dealer_discount, tkm_target, updated_by, updated_by_name)
  values(b.id, b.branch_id, v_nippon, v_tkm, auth.uid(), actor_name)
  on conflict (booking_id) do update set
    dealer_discount = case
      when public.finance_ledger_entries.month_closed_ym is null then excluded.dealer_discount
      else public.finance_ledger_entries.dealer_discount
    end,
    tkm_target = case
      when public.finance_ledger_entries.month_closed_ym is null then excluded.tkm_target
      else public.finance_ledger_entries.tkm_target
    end,
    updated_at = now();

  insert into public.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(
    b.branch_id,
    auth.uid(),
    'booking.discount_verified_by_sm',
    b.id,
    b.revision,
    'Discount Rs. ' || v_disc::text || ' (TKM: Rs. ' || v_tkm::text || ', Nippon: Rs. ' || v_nippon::text || ', Invoice: ' || v_treatment || ' Rs. ' || v_inv_ded::text || ')'
  );

  insert into private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function private.normalize_discount_items(jsonb) owner to filesdigi_commands;
alter function private.sum_discount_items(jsonb) owner to filesdigi_commands;
alter function private.valid_booking_draft(jsonb) owner to filesdigi_commands;
alter function public.save_booking_draft(uuid, uuid, jsonb, boolean, uuid, integer) owner to filesdigi_commands;
alter function public.save_registration_stage2(uuid, uuid, jsonb) owner to filesdigi_commands;
alter function public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb) owner to filesdigi_commands;

revoke all on function
  public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  public.verify_discount_sm(uuid, uuid, integer, numeric, boolean, text, numeric, numeric, text, numeric, jsonb)
to authenticated;

revoke create on schema public, private from filesdigi_commands;
