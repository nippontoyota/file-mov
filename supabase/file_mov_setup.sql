
-- ==========================================
-- NIPPON TOYOTA FILE MOVEMENT - CONSOLIDATED SCHEMA SETUP
-- Schema: file_mov
-- ==========================================

create schema if not exists file_mov;
create schema if not exists file_mov_private;

-- Ensure required extensions
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- Grant schema usage
grant usage on schema file_mov, file_mov_private to postgres, anon, authenticated, service_role;
grant all on schema file_mov, file_mov_private to postgres, service_role;
alter default privileges in schema file_mov grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges in schema file_mov grant all on routines to postgres, anon, authenticated, service_role;
alter default privileges in schema file_mov grant all on sequences to postgres, anon, authenticated, service_role;


-- ===== Migration: supabase/migrations/20261110000100_foundation.sql =====
-- M1 / R-02, R-19, R-22, R-23. Synthetic scope defaults, not Q-03 sign-off.
create schema if not exists file_mov_private;
revoke all on schema file_mov_private from public, anon, authenticated;
do $$ begin
  if not exists(select 1 from pg_roles where rolname = 'filesdigi_commands') then
    create role filesdigi_commands nologin noinherit;
  end if;
end $$;
-- Supabase reasserts auth schema ACLs during bootstrap; inherit its stable API role usage.
-- This is one-way: API roles never inherit the command owner.
grant authenticated to filesdigi_commands with inherit true;
grant filesdigi_commands to postgres;
grant create on schema file_mov, file_mov_private to filesdigi_commands;
grant usage on schema file_mov, file_mov_private, auth to filesdigi_commands;
revoke all on auth.users from filesdigi_commands;
grant execute on function auth.uid(), auth.jwt() to filesdigi_commands;

create type file_mov.staff_role as enum ('SO', 'TL', 'SM', 'BO', 'Insurance', 'Accounts', 'Cashier', 'Accessories', 'Security', 'Admin');
create table file_mov.branches (
  id uuid primary key default gen_random_uuid(), name text not null check (length(name) between 1 and 100)
);
create table file_mov.teams (
  id uuid primary key default gen_random_uuid(), branch_id uuid not null references file_mov.branches,
  name text not null check (length(name) between 1 and 100), unique(id, branch_id)
);
create table file_mov.staff (
  id uuid primary key references auth.users on delete restrict,
  display_name text not null check (length(display_name) between 1 and 100),
  active boolean not null default true
);
create table file_mov.memberships (
  id uuid primary key default gen_random_uuid(), staff_id uuid not null references file_mov.staff,
  branch_id uuid not null references file_mov.branches, team_id uuid,
  role file_mov.staff_role not null, active boolean not null default true,
  revision integer not null default 1 check (revision > 0),
  foreign key(team_id, branch_id) references file_mov.teams(id, branch_id),
  check ((role in ('SO', 'TL') and team_id is not null) or (role not in ('SO', 'TL') and team_id is null)),
  unique nulls not distinct (staff_id, branch_id, team_id, role)
);
create index on file_mov.memberships (staff_id, branch_id) where active;
create table file_mov.staff_invitations (
  id uuid primary key default gen_random_uuid(), branch_id uuid not null references file_mov.branches,
  team_id uuid, role file_mov.staff_role not null check (role <> 'Admin'),
  email text not null check (email = lower(email) and length(email) between 3 and 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  display_name text not null check (length(display_name) between 1 and 100),
  invited_by uuid not null references file_mov.staff, created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_by uuid references file_mov.staff, accepted_at timestamptz,
  foreign key(team_id, branch_id) references file_mov.teams(id, branch_id),
  check ((role in ('SO', 'TL') and team_id is not null) or (role not in ('SO', 'TL') and team_id is null)),
  check ((accepted_by is null) = (accepted_at is null))
);
create table file_mov.audit_events (
  id bigint generated always as identity primary key, branch_id uuid not null references file_mov.branches,
  actor_id uuid not null references file_mov.staff, action text not null, target_id uuid not null,
  revision integer, reason text, occurred_at timestamptz not null default now()
);
create table file_mov_private.command_results (
  actor_id uuid not null references file_mov.staff, operation_id uuid not null,
  input jsonb not null, result uuid not null, primary key(actor_id, operation_id)
);

-- These helpers never accept an actor from the caller.
-- Auth owns/RLS-protects auth.users. Keep one scalar, no-argument identity read
-- under the migration owner; the command role gets no direct Auth-table access.
create function file_mov_private.confirmed_email() returns text language sql stable security definer set search_path = '' as $$
  select lower(email) from auth.users where id = auth.uid() and email_confirmed_at is not null
$$;
create function file_mov_private.is_active() returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from file_mov.staff s where s.id = auth.uid() and s.active)
$$;
create function file_mov_private.has_branch(p_branch uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select file_mov_private.is_active() and exists(select 1 from file_mov.memberships m where m.staff_id = auth.uid() and m.branch_id = p_branch and m.active)
$$;
create function file_mov_private.is_admin(p_branch uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select file_mov_private.is_active() and exists(select 1 from file_mov.memberships m where m.staff_id = auth.uid() and m.branch_id = p_branch and m.role = 'Admin' and m.active)
$$;
create function file_mov_private.can_view_staff(p_staff uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select file_mov_private.is_active() and (p_staff = auth.uid() or exists(
    select 1 from file_mov.memberships m where m.staff_id = p_staff and file_mov_private.is_admin(m.branch_id)))
$$;
create function file_mov_private.can_view_team(p_team uuid, p_branch uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select file_mov_private.is_active() and exists(select 1 from file_mov.memberships m
    where m.staff_id = auth.uid() and m.active and m.branch_id = p_branch
    and (m.team_id = p_team or m.role in ('SM', 'Admin')))
$$;

alter table file_mov.branches enable row level security;
alter table file_mov.teams enable row level security;
alter table file_mov.staff enable row level security;
alter table file_mov.memberships enable row level security;
alter table file_mov.staff_invitations enable row level security;
alter table file_mov.audit_events enable row level security;
alter table file_mov_private.command_results enable row level security;
create policy branch_read on file_mov.branches for select to authenticated using (file_mov_private.has_branch(id));
create policy team_read on file_mov.teams for select to authenticated using (file_mov_private.can_view_team(id, branch_id));
create policy staff_read on file_mov.staff for select to authenticated using (file_mov_private.can_view_staff(id));
create policy membership_read on file_mov.memberships for select to authenticated using (
  file_mov_private.is_active() and ((staff_id = auth.uid() and active) or file_mov_private.is_admin(branch_id)));
create policy invitation_read on file_mov.staff_invitations for select to authenticated using (file_mov_private.is_admin(branch_id));
create policy audit_read on file_mov.audit_events for select to authenticated using (file_mov_private.is_admin(branch_id));

create function file_mov.create_staff_invitation(
  p_operation uuid, p_branch uuid, p_role file_mov.staff_role, p_email text, p_name text, p_team uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_input jsonb; v_saved file_mov_private.command_results;
begin
  if not file_mov_private.is_admin(p_branch) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_operation is null or p_role = 'Admin' or p_role is null or p_email is null or p_name is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- Lock the actor's operation key before checking the recorded outcome, including concurrent retries.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_input := jsonb_build_object('command', 'invite', 'branch', p_branch, 'team', p_team, 'role', p_role, 'email', lower(trim(p_email)), 'name', trim(p_name));
  select * into v_saved from file_mov_private.command_results where actor_id = auth.uid() and operation_id = p_operation;
  if found then
    if v_saved.input <> v_input then raise exception 'operation_reused' using errcode = '22023'; end if;
    return v_saved.result;
  end if;
  insert into file_mov.staff_invitations(branch_id, team_id, role, email, display_name, invited_by)
    values (p_branch, p_team, p_role, lower(trim(p_email)), trim(p_name), auth.uid()) returning id into v_id;
  insert into file_mov.audit_events(branch_id, actor_id, action, target_id) values(p_branch, auth.uid(), 'staff.invited', v_id);
  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_input, v_id);
  return v_id;
end $$;

create function file_mov.accept_staff_invitation(p_invitation uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_inv file_mov.staff_invitations; v_email text; v_id uuid;
begin
  v_email := file_mov_private.confirmed_email();
  if v_email is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into v_inv from file_mov.staff_invitations where id = p_invitation for update;
  if not found or v_inv.email <> v_email then raise exception 'forbidden' using errcode = '42501'; end if;
  if exists(select 1 from file_mov.staff where id = auth.uid() and not active) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_inv.accepted_by = auth.uid() then return v_inv.id; end if;
  if v_inv.accepted_by is not null or v_inv.expires_at <= now() or not exists(
    select 1 from file_mov.memberships m join file_mov.staff s on s.id = m.staff_id
    where m.staff_id = v_inv.invited_by and s.active and m.active and m.role = 'Admin' and m.branch_id = v_inv.branch_id
  ) then raise exception 'invitation_unavailable' using errcode = '42501'; end if;
  insert into file_mov.staff(id, display_name) values(auth.uid(), v_inv.display_name) on conflict(id) do nothing;
  -- Existing assignments, including revoked ones, cannot be silently reactivated by an invitation.
  insert into file_mov.memberships(staff_id, branch_id, team_id, role)
    values(auth.uid(), v_inv.branch_id, v_inv.team_id, v_inv.role) returning id into v_id;
  update file_mov.staff_invitations set accepted_by = auth.uid(), accepted_at = now() where id = v_inv.id;
  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision)
    values(v_inv.branch_id, auth.uid(), 'staff.invitation_accepted', v_id, 1);
  return v_inv.id;
end $$;

create function file_mov.set_membership_active(p_operation uuid, p_membership uuid, p_revision integer, p_active boolean, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_m file_mov.memberships; v_saved file_mov_private.command_results; v_input jsonb;
begin
  if auth.uid() is null or not file_mov_private.is_active() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_operation is null or p_active is null or p_revision is null or p_reason is null or length(trim(p_reason)) not between 1 and 500 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || p_operation::text, 0));
  select * into v_m from file_mov.memberships where id = p_membership for update;
  if not found or not file_mov_private.is_admin(v_m.branch_id) or v_m.staff_id = auth.uid() or v_m.role = 'Admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_input := jsonb_build_object('command', 'membership', 'id', p_membership, 'revision', p_revision, 'active', p_active, 'reason', trim(p_reason));
  select * into v_saved from file_mov_private.command_results where actor_id = auth.uid() and operation_id = p_operation;
  if found then
    if v_saved.input <> v_input then raise exception 'operation_reused' using errcode = '22023'; end if;
    return v_saved.result;
  end if;
  if v_m.revision <> p_revision then raise exception 'stale_revision' using errcode = '40001'; end if;
  if v_m.active = p_active then raise exception 'invalid_transition' using errcode = '22023'; end if;
  update file_mov.memberships set active = p_active, revision = revision + 1 where id = v_m.id;
  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(v_m.branch_id, auth.uid(), case when p_active then 'membership.activated' else 'membership.deactivated' end, v_m.id, v_m.revision + 1, trim(p_reason));
  insert into file_mov_private.command_results values(auth.uid(), p_operation, v_input, v_m.id);
  return v_m.id;
end $$;

-- Deny routine table mutations and hidden bookkeeping reads, including service-role business writes.
revoke all on file_mov.branches, file_mov.teams, file_mov.staff, file_mov.memberships, file_mov.staff_invitations, file_mov.audit_events from public, anon, authenticated, service_role;
grant select on file_mov.branches, file_mov.teams, file_mov.staff, file_mov.memberships, file_mov.staff_invitations, file_mov.audit_events to authenticated;
grant usage on schema file_mov_private to authenticated;
revoke all on all functions in schema file_mov_private from public, anon, authenticated, service_role;
grant execute on function file_mov_private.confirmed_email() to filesdigi_commands;
grant execute on function file_mov_private.is_active(), file_mov_private.has_branch(uuid), file_mov_private.is_admin(uuid), file_mov_private.can_view_staff(uuid), file_mov_private.can_view_team(uuid, uuid) to authenticated;
revoke all on function file_mov.create_staff_invitation(uuid,uuid,file_mov.staff_role,text,text,uuid), file_mov.accept_staff_invitation(uuid), file_mov.set_membership_active(uuid,uuid,integer,boolean,text) from public, anon, authenticated, service_role;
grant execute on function file_mov.create_staff_invitation(uuid,uuid,file_mov.staff_role,text,text,uuid), file_mov.accept_staff_invitation(uuid), file_mov.set_membership_active(uuid,uuid,integer,boolean,text) to authenticated;

-- Limited non-login owner; no membership in this role is granted to API roles.
alter table file_mov.branches owner to filesdigi_commands;
alter table file_mov.teams owner to filesdigi_commands;
alter table file_mov.staff owner to filesdigi_commands;
alter table file_mov.memberships owner to filesdigi_commands;
alter table file_mov.staff_invitations owner to filesdigi_commands;
alter table file_mov.audit_events owner to filesdigi_commands;
alter table file_mov_private.command_results owner to filesdigi_commands;
alter function file_mov_private.is_active() owner to filesdigi_commands;
alter function file_mov_private.has_branch(uuid) owner to filesdigi_commands;
alter function file_mov_private.is_admin(uuid) owner to filesdigi_commands;
alter function file_mov_private.can_view_staff(uuid) owner to filesdigi_commands;
alter function file_mov_private.can_view_team(uuid,uuid) owner to filesdigi_commands;
alter function file_mov.create_staff_invitation(uuid,uuid,file_mov.staff_role,text,text,uuid) owner to filesdigi_commands;
alter function file_mov.accept_staff_invitation(uuid) owner to filesdigi_commands;
alter function file_mov.set_membership_active(uuid,uuid,integer,boolean,text) owner to filesdigi_commands;
revoke create on schema file_mov, file_mov_private from filesdigi_commands;

-- No upload/read policies until Q-02/Q-03 define document permissions. Private, fail closed.
insert into storage.buckets(id, name, public) values('booking-documents', 'booking-documents', false) on conflict (id) do nothing;


-- ===== Migration: supabase/migrations/20261110000200_admin_accounts.sql =====
-- CHG-02: admin-set initial credentials. Auth creation stays server-only;
-- scope, membership and history are committed under the initiating admin JWT.
grant create on schema file_mov to filesdigi_commands;
create function file_mov_private.provisioned_identity(p_invitation uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id from auth.users u join file_mov.staff_invitations i
    on lower(u.email) = i.email
  where i.id = p_invitation and u.email_confirmed_at is not null
    and u.raw_app_meta_data ->> 'filesdigi_invitation' = p_invitation::text
$$;
revoke all on function file_mov_private.provisioned_identity(uuid) from public, anon, authenticated, service_role;
grant execute on function file_mov_private.provisioned_identity(uuid) to filesdigi_commands;

create function file_mov.complete_staff_account(p_invitation uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_inv file_mov.staff_invitations; v_user uuid; v_membership uuid;
begin
  select * into v_inv from file_mov.staff_invitations where id = p_invitation for update;
  if not found or not file_mov_private.is_admin(v_inv.branch_id) or v_inv.invited_by <> auth.uid() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_inv.accepted_by is not null then return v_inv.accepted_by; end if;
  if v_inv.expires_at <= now() then raise exception 'invitation_unavailable' using errcode = '42501'; end if;
  v_user := file_mov_private.provisioned_identity(v_inv.id);
  if v_user is null then raise exception 'account_not_prepared' using errcode = '22023'; end if;
  -- Only the identity created for this request may be enrolled. Never adopt an
  -- existing staff account or reactivate a revoked assignment through this path.
  if exists(select 1 from file_mov.staff where id = v_user) then
    raise exception 'account_already_assigned' using errcode = '22023';
  end if;
  insert into file_mov.staff(id, display_name) values(v_user, v_inv.display_name);
  insert into file_mov.memberships(staff_id, branch_id, team_id, role)
    values(v_user, v_inv.branch_id, v_inv.team_id, v_inv.role) returning id into v_membership;
  update file_mov.staff_invitations set accepted_by = v_user, accepted_at = now() where id = v_inv.id;
  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision)
    values(v_inv.branch_id, auth.uid(), 'staff.account_created', v_membership, 1);
  return v_user;
end $$;
alter function file_mov.complete_staff_account(uuid) owner to filesdigi_commands;
revoke all on function file_mov.complete_staff_account(uuid) from public, anon, authenticated, service_role;
grant execute on function file_mov.complete_staff_account(uuid) to authenticated;

create unique index teams_branch_name_unique on file_mov.teams(branch_id, lower(name));
create function file_mov.create_staff_team(p_operation uuid, p_branch uuid, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_input jsonb; v_saved file_mov_private.command_results;
begin
  if not file_mov_private.is_admin(p_branch) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_operation is null or p_name is null or length(trim(p_name)) not between 1 and 100 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || p_operation::text, 0));
  v_input := jsonb_build_object('command','team','branch',p_branch,'name',trim(p_name));
  select * into v_saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if v_saved.input <> v_input then raise exception 'operation_reused' using errcode = '22023'; end if;
    return v_saved.result;
  end if;
  insert into file_mov.teams(branch_id,name) values(p_branch,trim(p_name)) returning id into v_id;
  insert into file_mov.audit_events(branch_id,actor_id,action,target_id) values(p_branch,auth.uid(),'staff.team_created',v_id);
  insert into file_mov_private.command_results values(auth.uid(),p_operation,v_input,v_id);
  return v_id;
end $$;
alter function file_mov.create_staff_team(uuid,uuid,text) owner to filesdigi_commands;
revoke all on function file_mov.create_staff_team(uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function file_mov.create_staff_team(uuid,uuid,text) to authenticated;

revoke create on schema file_mov from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261110000300_booking_drafts.sql =====
-- CHG-05: SO enters the customer-file header and Booking Details as a saved draft.
-- This slice creates no approval, signature, document or handover facts.
grant create on schema file_mov, file_mov_private to filesdigi_commands;

create function file_mov_private.valid_booking_draft(p_data jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare item record; value text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 16000 then return false; end if;
  for item in select * from jsonb_each(p_data) loop
    if item.key <> all(array['customer_code','booking_number','enquiry_number','booking_date','tl_name','gst_billing','registration_type','customer_name','communication_address','contact_person','pin','model','suffix_1','suffix_2','colour_1','colour_2','interior_colour','special_request']) or jsonb_typeof(item.value) <> 'string' then return false; end if;
    value := item.value #>> '{}';
    if length(value) > (case when item.key in ('communication_address','special_request') then 2000 else 200 end) then return false; end if;
  end loop;
  if coalesce(p_data->>'gst_billing','') not in ('','yes','no') or coalesce(p_data->>'registration_type','') not in ('','permanent','temporary') then return false; end if;
  if coalesce(p_data->>'booking_date','') <> '' then
    if p_data->>'booking_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
    perform (p_data->>'booking_date')::date;
  end if;
  return true;
exception when datetime_field_overflow or invalid_datetime_format then return false;
end $$;

create table file_mov.bookings (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references file_mov.branches,
  team_id uuid not null,
  so_id uuid not null references file_mov.staff,
  so_name text not null,
  state text not null default 'draft' check(state='draft'),
  form_version integer not null default 1 check(form_version=1),
  revision integer not null default 1 check(revision>0),
  data jsonb not null check(file_mov_private.valid_booking_draft(data)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(team_id,branch_id) references file_mov.teams(id,branch_id)
);
create index bookings_scope on file_mov.bookings(branch_id,team_id,so_id);
create table file_mov.booking_versions (
  booking_id uuid not null references file_mov.bookings,
  revision integer not null,
  form_version integer not null default 1 check(form_version=1),
  data jsonb not null check(file_mov_private.valid_booking_draft(data)),
  actor_id uuid not null references file_mov.staff,
  actor_name text not null,
  recorded_at timestamptz not null default now(),
  primary key(booking_id,revision)
);

create function file_mov_private.can_read_booking(p_branch uuid,p_team uuid,p_so uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select file_mov_private.is_active() and exists(select 1 from file_mov.memberships m
    where m.staff_id=auth.uid() and m.active and m.branch_id=p_branch and
      ((m.role='SO' and p_so=auth.uid() and m.team_id=p_team)
        or (m.role='TL' and m.team_id=p_team) or m.role='SM'))
$$;
create function file_mov_private.can_read_booking_id(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from file_mov.bookings b where b.id=p_booking and file_mov_private.can_read_booking(b.branch_id,b.team_id,b.so_id))
$$;
alter table file_mov.bookings enable row level security;
alter table file_mov.booking_versions enable row level security;
create policy booking_read on file_mov.bookings for select to authenticated using(file_mov_private.can_read_booking(branch_id,team_id,so_id));
create policy booking_version_read on file_mov.booking_versions for select to authenticated using(file_mov_private.can_read_booking_id(booking_id));

create function file_mov.save_booking_draft(p_operation uuid,p_membership uuid,p_data jsonb,p_confirmed boolean,p_booking uuid default null,p_revision integer default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare scope file_mov.memberships; booking file_mov.bookings; saved file_mov_private.command_results; request jsonb; actor_name text;
begin
  if auth.uid() is null or not file_mov_private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  -- Lock the active SO scope so revocation cannot race a write under that scope.
  select * into scope from file_mov.memberships where id=p_membership and staff_id=auth.uid() and role='SO' and active for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  select display_name into actor_name from file_mov.staff where id=auth.uid() and active for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  if p_operation is null or p_confirmed is distinct from true or not file_mov_private.valid_booking_draft(p_data) or (p_booking is null and p_revision is not null) or (p_booking is not null and (p_revision is null or p_revision<1)) then
    raise exception 'invalid_input' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text||p_operation::text,0));
  request := jsonb_build_object('command','save_booking_draft','membership',p_membership,'booking',p_booking,'revision',p_revision,'data',p_data,'confirmed',p_confirmed);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input<>request then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;
  if p_booking is null then
    insert into file_mov.bookings(branch_id,team_id,so_id,so_name,data) values(scope.branch_id,scope.team_id,auth.uid(),actor_name,p_data) returning * into booking;
  else
    select * into booking from file_mov.bookings where id=p_booking for update;
    if not found or booking.so_id<>auth.uid() or booking.branch_id<>scope.branch_id or booking.team_id<>scope.team_id then raise exception 'forbidden' using errcode='42501'; end if;
    if booking.revision<>p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
    if booking.state<>'draft' then raise exception 'invalid_transition' using errcode='22023'; end if;
    update file_mov.bookings set data=p_data,revision=revision+1,updated_at=now() where id=booking.id returning * into booking;
  end if;
  insert into file_mov.booking_versions(booking_id,revision,data,actor_id,actor_name) values(booking.id,booking.revision,booking.data,auth.uid(),actor_name);
  insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision) values(scope.branch_id,auth.uid(),case when p_booking is null then 'booking.draft_created' else 'booking.draft_updated' end,booking.id,booking.revision);
  insert into file_mov_private.command_results values(auth.uid(),p_operation,request,booking.id);
  return booking.id;
end $$;

revoke all on file_mov.bookings,file_mov.booking_versions from public,anon,authenticated,service_role;
grant select on file_mov.bookings,file_mov.booking_versions to authenticated;
revoke all on function file_mov_private.valid_booking_draft(jsonb),file_mov_private.can_read_booking(uuid,uuid,uuid),file_mov_private.can_read_booking_id(uuid) from public,anon,authenticated,service_role;
grant execute on function file_mov_private.can_read_booking(uuid,uuid,uuid),file_mov_private.can_read_booking_id(uuid) to authenticated;
revoke all on function file_mov.save_booking_draft(uuid,uuid,jsonb,boolean,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function file_mov.save_booking_draft(uuid,uuid,jsonb,boolean,uuid,integer) to authenticated;
alter table file_mov.bookings owner to filesdigi_commands;
alter table file_mov.booking_versions owner to filesdigi_commands;
alter function file_mov_private.valid_booking_draft(jsonb) owner to filesdigi_commands;
alter function file_mov_private.can_read_booking(uuid,uuid,uuid) owner to filesdigi_commands;
alter function file_mov_private.can_read_booking_id(uuid) owner to filesdigi_commands;
alter function file_mov.save_booking_draft(uuid,uuid,jsonb,boolean,uuid,integer) owner to filesdigi_commands;
revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261110000400_customer_identity.sql =====
-- CHG-06: Customer ID identifies a customer globally, not a single booking.
grant create on schema file_mov, file_mov_private to filesdigi_commands;
create table file_mov.customers (
  customer_id text primary key check(length(customer_id) between 1 and 200 and customer_id=btrim(customer_id))
);
alter table file_mov.bookings add column customer_id text references file_mov.customers(customer_id);
insert into file_mov.customers(customer_id)
  select distinct btrim(data->>'customer_code') from file_mov.bookings where nullif(btrim(data->>'customer_code'),'') is not null;
update file_mov.bookings set customer_id=nullif(btrim(data->>'customer_code'),'');
alter table file_mov.bookings add constraint booking_customer_matches_snapshot
  check(customer_id is not distinct from nullif(btrim(data->>'customer_code'),''));
create index bookings_customer_id on file_mov.bookings(customer_id);

-- Runs inside the existing authorized save transaction, including its audit/version rollback.
-- Only the identifier is shared; customer details remain scoped booking snapshots.
create function file_mov_private.link_booking_customer() returns trigger
language plpgsql set search_path='' as $$
begin
  new.customer_id := nullif(btrim(new.data->>'customer_code'),'');
  if new.customer_id is not null then
    insert into file_mov.customers(customer_id) values(new.customer_id) on conflict(customer_id) do nothing;
  end if;
  return new;
end $$;
create trigger booking_customer_link before insert or update of data,customer_id on file_mov.bookings
  for each row execute function file_mov_private.link_booking_customer();
alter table file_mov.customers enable row level security;
create policy customer_read on file_mov.customers for select to authenticated using(
  exists(select 1 from file_mov.bookings b where b.customer_id=customers.customer_id)
);
revoke all on file_mov.customers from public,anon,authenticated,service_role;
grant select on file_mov.customers to authenticated;
revoke all on function file_mov_private.link_booking_customer() from public,anon,authenticated,service_role;
alter table file_mov.customers owner to filesdigi_commands;
alter function file_mov_private.link_booking_customer() owner to filesdigi_commands;
revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261110000500_registration_details.sql =====
-- CHG-07: explicit registration identity choice; existing v1 snapshots remain intact.
alter table file_mov.bookings drop constraint bookings_form_version_check;
alter table file_mov.bookings add constraint bookings_form_version_check check(form_version in (1,2));
alter table file_mov.booking_versions drop constraint booking_versions_form_version_check;
alter table file_mov.booking_versions add constraint booking_versions_form_version_check check(form_version in (1,2));

create or replace function file_mov_private.valid_booking_draft(p_data jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare item record; value text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 16000 then return false; end if;
  for item in select * from jsonb_each(p_data) loop
    if item.key <> all(array['customer_code','booking_number','enquiry_number','booking_date','tl_name','gst_billing','registration_type','customer_name','communication_address','contact_person','pin','model','suffix_1','suffix_2','colour_1','colour_2','interior_colour','special_request','registration_same','registration_name','registration_address','registration_pin','registration_model','registration_suffix','registration_colour']) or jsonb_typeof(item.value) <> 'string' then return false; end if;
    value := item.value #>> '{}';
    if length(value) > (case when item.key in ('communication_address','special_request','registration_address') then 2000 else 200 end) then return false; end if;
  end loop;
  if coalesce(p_data->>'gst_billing','') not in ('','yes','no') or coalesce(p_data->>'registration_type','') not in ('','permanent','temporary') then return false; end if;
  if coalesce(p_data->>'booking_date','') <> '' then
    if p_data->>'booking_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
    perform (p_data->>'booking_date')::date;
  end if;
  if coalesce(p_data->>'registration_same','no') not in ('yes','no') then return false; end if;
  if p_data->>'registration_same'='yes' and (coalesce(p_data->>'registration_name','')<>coalesce(p_data->>'customer_name','') or coalesce(p_data->>'registration_address','')<>coalesce(p_data->>'communication_address','') or coalesce(p_data->>'registration_pin','')<>coalesce(p_data->>'pin','') or coalesce(p_data->>'registration_model','')<>coalesce(p_data->>'model','') or coalesce(p_data->>'registration_suffix','')<>coalesce(p_data->>'suffix_1','') or coalesce(p_data->>'registration_colour','')<>coalesce(p_data->>'colour_1','')) then return false; end if;
  return true;
exception when datetime_field_overflow or invalid_datetime_format then return false;
end $$;

create or replace function file_mov.save_booking_draft(p_operation uuid,p_membership uuid,p_data jsonb,p_confirmed boolean,p_booking uuid default null,p_revision integer default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare scope file_mov.memberships; booking file_mov.bookings; saved file_mov_private.command_results; request jsonb; actor_name text;
begin
  if auth.uid() is null or not file_mov_private.is_active() then raise exception 'forbidden' using errcode='42501'; end if;
  -- Lock the active SO scope so revocation cannot race a write under that scope.
  select * into scope from file_mov.memberships where id=p_membership and staff_id=auth.uid() and role='SO' and active for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  select display_name into actor_name from file_mov.staff where id=auth.uid() and active for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  if p_operation is null or p_confirmed is distinct from true or not file_mov_private.valid_booking_draft(p_data) or (p_booking is null and p_revision is not null) or (p_booking is not null and (p_revision is null or p_revision<1)) then
    raise exception 'invalid_input' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text||p_operation::text,0));
  request := jsonb_build_object('command','save_booking_draft','membership',p_membership,'booking',p_booking,'revision',p_revision,'data',p_data,'confirmed',p_confirmed);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input<>request then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;
  if p_booking is null then
    insert into file_mov.bookings(branch_id,team_id,so_id,so_name,data,form_version) values(scope.branch_id,scope.team_id,auth.uid(),actor_name,p_data,2) returning * into booking;
  else
    select * into booking from file_mov.bookings where id=p_booking for update;
    if not found or booking.so_id<>auth.uid() or booking.branch_id<>scope.branch_id or booking.team_id<>scope.team_id then raise exception 'forbidden' using errcode='42501'; end if;
    if booking.revision<>p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
    if booking.state<>'draft' then raise exception 'invalid_transition' using errcode='22023'; end if;
    update file_mov.bookings set data=p_data,form_version=2,revision=revision+1,updated_at=now() where id=booking.id returning * into booking;
  end if;
  insert into file_mov.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version) values(booking.id,booking.revision,booking.data,auth.uid(),actor_name,booking.form_version);
  insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision) values(scope.branch_id,auth.uid(),case when p_booking is null then 'booking.draft_created' else 'booking.draft_updated' end,booking.id,booking.revision);
  insert into file_mov_private.command_results values(auth.uid(),p_operation,request,booking.id);
  return booking.id;
end $$;


-- ===== Migration: supabase/migrations/20261110000600_booking_documents.sql =====
-- CHG-08: private registered-owner Aadhaar/PAN versions in the booking file.
grant create on schema file_mov, file_mov_private to filesdigi_commands;
create table file_mov_private.document_verifier (
  singleton boolean primary key default true check(singleton), secret text not null
);
insert into file_mov_private.document_verifier values(true,encode(extensions.gen_random_bytes(32),'hex'));
revoke all on file_mov_private.document_verifier from public,anon,authenticated,service_role;
alter table file_mov_private.document_verifier owner to filesdigi_commands;

create table file_mov.booking_documents (
  id uuid primary key default gen_random_uuid(), booking_id uuid not null references file_mov.bookings,
  kind text not null check(kind in ('aadhaar','pan')), version integer not null check(version>0),
  owner_snapshot jsonb not null, filename text not null check(length(filename) between 1 and 200),
  mime_type text not null check(mime_type in ('application/pdf','image/jpeg')),
  byte_size integer not null check(byte_size between 1 and 10485760),
  sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'pending' check(status in ('pending','ready')),
  uploaded_by uuid not null references file_mov.staff, uploaded_at timestamptz not null default now(),
  finalized_at timestamptz, unique(booking_id,kind,version),
  check((status='ready')=(finalized_at is not null))
);
create index on file_mov.booking_documents(booking_id,status);
alter table file_mov.booking_versions add column document_ids uuid[] not null default '{}';

create function file_mov_private.registration_subject(p_data jsonb) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('name',coalesce(p_data->>'registration_name',''),'address',coalesce(p_data->>'registration_address',''),'pin',coalesce(p_data->>'registration_pin',''))
$$;
create function file_mov_private.can_edit_booking(p_booking uuid) returns boolean language sql stable security definer set search_path='' as $$
 select file_mov_private.is_active() and exists(select 1 from file_mov.bookings b join file_mov.memberships m on m.branch_id=b.branch_id and m.team_id=b.team_id
 where b.id=p_booking and b.so_id=auth.uid() and b.state='draft' and m.staff_id=auth.uid() and m.role='SO' and m.active)
$$;
create function file_mov_private.lock_owned_draft(p_booking uuid) returns file_mov.bookings language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
 select * into b from file_mov.bookings where id=p_booking;
 if not found or not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
 perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
 if not found then raise exception 'forbidden' using errcode='42501'; end if;
 select * into b from file_mov.bookings where id=p_booking for update;
 if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;
 return b;
end $$;
create function file_mov_private.can_read_document(p_document uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from file_mov.booking_documents d where d.id=p_document and file_mov_private.can_read_booking_id(d.booking_id) and (d.status='ready' or d.uploaded_by=auth.uid()))
$$;
create function file_mov_private.document_object_read(p_name text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from file_mov.booking_documents d where d.id::text=p_name and file_mov_private.can_read_document(d.id))
$$;
create function file_mov_private.document_object_insert(p_name text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from file_mov.booking_documents d where d.id::text=p_name and d.status='pending' and d.uploaded_by=auth.uid() and file_mov_private.can_edit_booking(d.booking_id))
$$;
-- Scalar metadata check only; command owner gets no unrestricted storage-table access.
create function file_mov_private.document_object_matches(p_document uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from file_mov.booking_documents d join storage.objects o on o.bucket_id='booking-documents' and o.name=d.id::text
 where d.id=p_document and (o.metadata->>'size')::bigint=d.byte_size and o.metadata->>'mimetype'=d.mime_type)
$$;
revoke all on function file_mov_private.document_object_matches(uuid) from public,anon,authenticated,service_role;
grant execute on function file_mov_private.document_object_matches(uuid) to filesdigi_commands;

create function file_mov_private.snapshot_document_ids() returns trigger language plpgsql set search_path='' as $$
begin
 new.document_ids := array(select d.id from (select distinct on(kind) id,kind from file_mov.booking_documents where booking_id=new.booking_id and status='ready' order by kind,version desc) d order by d.kind);
 return new;
end $$;
create trigger snapshot_documents before insert on file_mov.booking_versions for each row execute function file_mov_private.snapshot_document_ids();

create function file_mov.reserve_booking_document(p_operation uuid,p_booking uuid,p_revision integer,p_kind text,p_filename text,p_mime text,p_size integer,p_sha256 text) returns uuid
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; d uuid; n integer; req jsonb; saved file_mov_private.command_results;
begin
 if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
 b := file_mov_private.lock_owned_draft(p_booking);
 req:=jsonb_build_object('command','reserve_document','booking',p_booking,'revision',p_revision,'kind',p_kind,'filename',p_filename,'mime',p_mime,'size',p_size,'sha256',p_sha256);
 select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
 if found then
   if saved.input<>req then raise exception 'operation_reused' using errcode='22023'; end if;
   return saved.result;
 end if;
 if p_revision is distinct from b.revision then raise exception 'stale_revision' using errcode='40001'; end if;
 if nullif(btrim(b.data->>'registration_name'),'') is null then raise exception 'registered_owner_required' using errcode='22023'; end if;
 select coalesce(max(version),0)+1 into n from file_mov.booking_documents where booking_id=b.id and kind=p_kind;
 insert into file_mov.booking_documents(booking_id,kind,version,owner_snapshot,filename,mime_type,byte_size,sha256,uploaded_by)
 values(b.id,p_kind,n,file_mov_private.registration_subject(b.data),p_filename,p_mime,p_size,p_sha256,auth.uid()) returning id into d;
 insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'document.reserved',d,b.revision);
 insert into file_mov_private.command_results values(auth.uid(),p_operation,req,d);
 return d;
end $$;

create function file_mov.finalize_booking_document(p_document uuid,p_revision integer,p_attestation text) returns uuid
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; d file_mov.booking_documents; signature text; actor_name text;
begin
 select * into d from file_mov.booking_documents where id=p_document;
 if not found or d.uploaded_by<>auth.uid() or auth.uid() is null then raise exception 'forbidden' using errcode='42501'; end if;
 b:=file_mov_private.lock_owned_draft(d.booking_id);
 select * into d from file_mov.booking_documents where id=p_document for update;
 if d.status='ready' then return d.id; end if;
 if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
 select encode(extensions.hmac(d.id::text||':'||d.sha256,secret,'sha256'),'hex') into signature from file_mov_private.document_verifier where singleton;
 if p_attestation is distinct from signature or not file_mov_private.document_object_matches(d.id) or d.owner_snapshot<>file_mov_private.registration_subject(b.data) then raise exception 'invalid_document' using errcode='22023'; end if;
 update file_mov.booking_documents set status='ready',finalized_at=now() where id=d.id;
 update file_mov.bookings set revision=revision+1,updated_at=now() where id=b.id returning * into b;
 select display_name into actor_name from file_mov.staff where id=auth.uid();
 insert into file_mov.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version) values(b.id,b.revision,b.data,auth.uid(),actor_name,b.form_version);
 insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'document.attached',d.id,b.revision);
 return d.id;
end $$;
create function file_mov.record_document_download(p_document uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare d file_mov.booking_documents; branch uuid;
begin
 if not file_mov_private.can_read_document(p_document) then raise exception 'forbidden' using errcode='42501'; end if;
 select * into d from file_mov.booking_documents where id=p_document;
 if d.status<>'ready' then raise exception 'forbidden' using errcode='42501'; end if;
 select branch_id into branch from file_mov.bookings where id=d.booking_id;
 insert into file_mov.audit_events(branch_id,actor_id,action,target_id) values(branch,auth.uid(),'document.downloaded',d.id);
 return d.id;
end $$;

alter table file_mov.booking_documents enable row level security;
create policy document_read on file_mov.booking_documents for select to authenticated using(file_mov_private.can_read_document(id));
revoke all on file_mov.booking_documents from public,anon,authenticated,service_role;
grant select on file_mov.booking_documents to authenticated;
update storage.buckets set file_size_limit=10485760,allowed_mime_types=array['application/pdf','image/jpeg'] where id='booking-documents';
drop policy if exists booking_object_insert on storage.objects;
create policy booking_object_insert on storage.objects for insert to authenticated with check(bucket_id='booking-documents' and file_mov_private.document_object_insert(name));
drop policy if exists booking_object_read on storage.objects;
create policy booking_object_read on storage.objects for select to authenticated using(bucket_id='booking-documents' and storage.allow_any_operation(array['object.get_authenticated','object.get_authenticated_info']) and file_mov_private.document_object_read(name));

revoke all on function file_mov_private.registration_subject(jsonb),file_mov_private.can_edit_booking(uuid),file_mov_private.lock_owned_draft(uuid),file_mov_private.can_read_document(uuid),file_mov_private.document_object_read(text),file_mov_private.document_object_insert(text),file_mov_private.snapshot_document_ids() from public,anon,authenticated,service_role;
grant execute on function file_mov_private.can_read_document(uuid),file_mov_private.document_object_read(text),file_mov_private.document_object_insert(text) to authenticated;
revoke all on function file_mov.reserve_booking_document(uuid,uuid,integer,text,text,text,integer,text),file_mov.finalize_booking_document(uuid,integer,text),file_mov.record_document_download(uuid) from public,anon,authenticated,service_role;
grant execute on function file_mov.reserve_booking_document(uuid,uuid,integer,text,text,text,integer,text),file_mov.finalize_booking_document(uuid,integer,text),file_mov.record_document_download(uuid) to authenticated;
alter table file_mov.booking_documents owner to filesdigi_commands;
alter function file_mov_private.registration_subject(jsonb) owner to filesdigi_commands;
alter function file_mov_private.can_edit_booking(uuid) owner to filesdigi_commands;
alter function file_mov_private.lock_owned_draft(uuid) owner to filesdigi_commands;
alter function file_mov_private.can_read_document(uuid) owner to filesdigi_commands;
alter function file_mov_private.document_object_read(text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov_private.snapshot_document_ids() owner to filesdigi_commands;
alter function file_mov.reserve_booking_document(uuid,uuid,integer,text,text,text,integer,text) owner to filesdigi_commands;
alter function file_mov.finalize_booking_document(uuid,integer,text) owner to filesdigi_commands;
alter function file_mov.record_document_download(uuid) owner to filesdigi_commands;
revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261110000700_sales_submission.sql =====
-- CHG-08: first digital file handoff, not an approval or physical transfer.
grant create on schema file_mov, file_mov_private to filesdigi_commands;
alter table file_mov.bookings drop constraint bookings_state_check;
alter table file_mov.bookings add constraint bookings_state_check check(state in ('draft','tl_review'));
create table file_mov.sales_submissions (
 booking_id uuid primary key references file_mov.bookings,
 file_revision integer not null,
 sent_by uuid not null references file_mov.staff, sent_at timestamptz not null default now(),
 received_by uuid references file_mov.staff, received_at timestamptz,
 foreign key(booking_id,file_revision) references file_mov.booking_versions(booking_id,revision),
 check((received_by is null)=(received_at is null))
);
alter table file_mov.sales_submissions enable row level security;
create policy submission_read on file_mov.sales_submissions for select to authenticated using(file_mov_private.can_read_booking_id(booking_id));
revoke all on file_mov.sales_submissions from public,anon,authenticated,service_role;
grant select on file_mov.sales_submissions to authenticated;
create function file_mov.send_booking_to_tl(p_operation uuid,p_booking uuid,p_revision integer) returns uuid language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; req jsonb; saved file_mov_private.command_results; actor_name text;
begin
 if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
 req:=jsonb_build_object('command','send_to_tl','booking',p_booking,'revision',p_revision);
 select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
 if found then
  if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
  if saved.input<>req then raise exception 'operation_reused' using errcode='22023'; end if;
  return saved.result;
 end if;
 b:=file_mov_private.lock_owned_draft(p_booking);
 if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
 if exists(select 1 from unnest(array['customer_code','booking_number','booking_date','enquiry_number','customer_name','communication_address','contact_person','pin','model','suffix_1','colour_1']) k where nullif(btrim(b.data->>k),'') is null) then raise exception 'booking_details_required' using errcode='22023'; end if;
 if exists(select 1 from unnest(array['aadhaar','pan']) k where not exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind=k and d.status='ready' and d.owner_snapshot=file_mov_private.registration_subject(b.data) and d.version=(select max(x.version) from file_mov.booking_documents x where x.booking_id=b.id and x.kind=k and x.status='ready'))) then raise exception 'owner_documents_required' using errcode='22023'; end if;
 -- A send needs an active recipient; the queue remains team-scoped, receipt is attributed.
 perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id where m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
 if not found then raise exception 'team_leader_required' using errcode='22023'; end if;
 update file_mov.bookings set state='tl_review',revision=revision+1,updated_at=now() where id=b.id returning * into b;
 select display_name into actor_name from file_mov.staff where id=auth.uid();
 insert into file_mov.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version) values(b.id,b.revision,b.data,auth.uid(),actor_name,b.form_version);
 insert into file_mov.sales_submissions(booking_id,file_revision,sent_by) values(b.id,b.revision,auth.uid());
 insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'booking.sent_to_tl',b.id,b.revision);
 insert into file_mov_private.command_results values(auth.uid(),p_operation,req,b.id);
 return b.id;
end $$;
create function file_mov.receive_sales_file(p_booking uuid,p_revision integer) returns uuid language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; handoff file_mov.sales_submissions;
begin
 select * into b from file_mov.bookings where id=p_booking;
 if not found then raise exception 'forbidden' using errcode='42501'; end if;
 perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
 if not found then raise exception 'forbidden' using errcode='42501'; end if;
 select * into b from file_mov.bookings where id=p_booking for update;
 if b.state<>'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
 if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
 select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
 if not found then raise exception 'forbidden' using errcode='42501'; end if;
 if handoff.received_at is not null then return b.id; end if;
 update file_mov.sales_submissions set received_by=auth.uid(),received_at=now() where booking_id=b.id;
 insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'booking.received_by_tl',b.id,b.revision);
 return b.id;
end $$;
alter table file_mov.sales_submissions owner to filesdigi_commands;
alter function file_mov.send_booking_to_tl(uuid,uuid,integer) owner to filesdigi_commands;
alter function file_mov.receive_sales_file(uuid,integer) owner to filesdigi_commands;
revoke all on function file_mov.send_booking_to_tl(uuid,uuid,integer),file_mov.receive_sales_file(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function file_mov.send_booking_to_tl(uuid,uuid,integer),file_mov.receive_sales_file(uuid,integer) to authenticated;
revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261110000800_submission_evidence.sql =====
-- Preserve the applied CHG-08 gate and actor labels without exposing a staff directory.
grant create on schema file_mov_private to filesdigi_commands;
alter table file_mov.sales_submissions add column requirements_version integer not null default 1 check(requirements_version=1),
 add column sender_name text, add column receiver_name text;
update file_mov.sales_submissions h set sender_name=s.display_name from file_mov.staff s where s.id=h.sent_by;
update file_mov.sales_submissions h set receiver_name=s.display_name from file_mov.staff s where s.id=h.received_by;
alter table file_mov.sales_submissions alter column sender_name set not null;
create function file_mov_private.submission_evidence() returns trigger language plpgsql set search_path='' as $$
begin
 if TG_OP='INSERT' then select display_name into new.sender_name from file_mov.staff where id=new.sent_by; end if;
 if new.received_by is not null then select display_name into new.receiver_name from file_mov.staff where id=new.received_by; end if;
 return new;
end $$;
revoke all on function file_mov_private.submission_evidence() from public,anon,authenticated,service_role;
alter function file_mov_private.submission_evidence() owner to filesdigi_commands;
create trigger submission_evidence before insert or update on file_mov.sales_submissions for each row execute function file_mov_private.submission_evidence();
revoke create on schema file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261120000100_sales_approvals.sql =====
-- CHG-09 / M2 Phase 1: Team Leader approval, Sales Manager approval, and allocation.
-- D-14: TL approves first, then SM; both are required before BO receives approved work.
grant create on schema file_mov, file_mov_private to filesdigi_commands;

alter table file_mov.bookings drop constraint bookings_state_check;
alter table file_mov.bookings add constraint bookings_state_check check(state in ('draft','tl_review','sm_review','bo_review'));

alter table file_mov.sales_submissions
  add column if not exists tl_approved_by uuid references file_mov.staff,
  add column if not exists tl_approved_at timestamptz,
  add column if not exists tl_approver_name text,
  add column if not exists sm_approved_by uuid references file_mov.staff,
  add column if not exists sm_approved_at timestamptz,
  add column if not exists sm_approver_name text,
  add column if not exists allocation_ref text check(allocation_ref is null or length(allocation_ref) between 1 and 100);

create or replace function file_mov_private.submission_evidence() returns trigger language plpgsql set search_path='' as $$
begin
  if TG_OP='INSERT' then select display_name into new.sender_name from file_mov.staff where id=new.sent_by; end if;
  if new.received_by is not null and (TG_OP='INSERT' or old.received_by is distinct from new.received_by) then
    select display_name into new.receiver_name from file_mov.staff where id=new.received_by;
  end if;
  if new.tl_approved_by is not null and (TG_OP='INSERT' or old.tl_approved_by is distinct from new.tl_approved_by) then
    select display_name into new.tl_approver_name from file_mov.staff where id=new.tl_approved_by;
  end if;
  if new.sm_approved_by is not null and (TG_OP='INSERT' or old.sm_approved_by is distinct from new.sm_approved_by) then
    select display_name into new.sm_approver_name from file_mov.staff where id=new.sm_approved_by;
  end if;
  return new;
end $$;

create or replace function file_mov.approve_booking_tl(p_operation uuid, p_booking uuid, p_revision integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; handoff file_mov.sales_submissions; req jsonb; saved file_mov_private.command_results; actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','approve_tl','booking',p_booking,'revision',p_revision);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.received_at is null then raise exception 'receipt_required' using errcode='22023'; end if;
  if handoff.tl_approved_at is not null then return b.id; end if;
  update file_mov.bookings set state='sm_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);
  update file_mov.sales_submissions set tl_approved_by=auth.uid(), tl_approved_at=now() where booking_id=b.id;
  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision)
    values(b.branch_id, auth.uid(), 'booking.approved_by_tl', b.id, b.revision);
  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov.approve_booking_sm(p_operation uuid, p_booking uuid, p_revision integer, p_allocation_ref text) returns uuid
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; handoff file_mov.sales_submissions; req jsonb; saved file_mov_private.command_results; actor_name text; alloc text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  alloc := nullif(btrim(p_allocation_ref),'');
  if alloc is null or length(alloc) > 100 then raise exception 'allocation_ref_required' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','approve_sm','booking',p_booking,'revision',p_revision,'allocation',alloc);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'sm_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;
  if handoff.sm_approved_at is not null then return b.id; end if;
  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);
  update file_mov.sales_submissions set sm_approved_by=auth.uid(), sm_approved_at=now(), allocation_ref=alloc where booking_id=b.id;
  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.approved_by_sm', b.id, b.revision, alloc);
  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov_private.can_read_booking(p_branch uuid,p_team uuid,p_so uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select file_mov_private.is_active() and exists(select 1 from file_mov.memberships m
    where m.staff_id=auth.uid() and m.active and m.branch_id=p_branch and
      ((m.role='SO' and p_so=auth.uid() and m.team_id=p_team)
        or (m.role='TL' and m.team_id=p_team) or m.role='SM'))
$$;

create or replace function file_mov_private.can_read_booking_id(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from file_mov.bookings b
    where b.id=p_booking and (
      file_mov_private.can_read_booking(b.branch_id,b.team_id,b.so_id)
      or (b.state='bo_review' and exists(select 1 from file_mov.memberships m where m.staff_id=auth.uid() and m.active and m.branch_id=b.branch_id and m.role='BO'))
    )
  )
$$;

drop policy if exists booking_read on file_mov.bookings;
create policy booking_read on file_mov.bookings for select to authenticated using(
  file_mov_private.can_read_booking(branch_id,team_id,so_id)
  or (state='bo_review' and exists(select 1 from file_mov.memberships m where m.staff_id=auth.uid() and m.active and m.branch_id=bookings.branch_id and m.role='BO'))
);

drop policy if exists version_read on file_mov.booking_versions;
create policy version_read on file_mov.booking_versions for select to authenticated using(
  file_mov_private.can_read_booking_id(booking_id)
);

alter function file_mov.approve_booking_tl(uuid,uuid,integer) owner to filesdigi_commands;
alter function file_mov.approve_booking_sm(uuid,uuid,integer,text) owner to filesdigi_commands;
revoke all on function file_mov.approve_booking_tl(uuid,uuid,integer),file_mov.approve_booking_sm(uuid,uuid,integer,text) from public,anon,authenticated,service_role;
grant execute on function file_mov.approve_booking_tl(uuid,uuid,integer),file_mov.approve_booking_sm(uuid,uuid,integer,text) to authenticated;
revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261120000200_back_office_prep.sql =====
-- CHG-10 / M3 Phase 2: Back Office preparation, PDI, VAHAN staging, Form 20/disclaimer ink signatures, and departmental dispatches.
-- R-08 / SRC-B01 to SRC-B05: BO coordinates preparation, statutory tracking, and dispatches to Insurance, Accounts, and Accessories.
grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. Table: bo_preparations
create table if not exists file_mov.bo_preparations (
  booking_id uuid primary key references file_mov.bookings(id) on delete cascade,
  branch_id uuid not null references file_mov.branches(id),

  -- PDI verification
  pdi_status text not null default 'pending' check(pdi_status in ('pending','passed','rework','failed')),
  pdi_completed_by uuid references file_mov.staff(id),
  pdi_completed_at timestamptz,
  pdi_inspector_name text,
  pdi_notes text,

  -- VAHAN Staging
  vahan_app_no text check(vahan_app_no is null or length(vahan_app_no) between 1 and 64),
  vahan_entered_by uuid references file_mov.staff(id),
  vahan_entered_at timestamptz,

  -- Statutory documents ink signature tracking
  form20_signed boolean not null default false,
  disclaimer_signed boolean not null default false,
  documents_completed_by uuid references file_mov.staff(id),
  documents_completed_at timestamptz,

  -- Departmental dispatches
  insurance_dispatched_at timestamptz,
  insurance_dispatched_by uuid references file_mov.staff(id),

  accounts_dispatched_at timestamptz,
  accounts_dispatched_by uuid references file_mov.staff(id),

  accessories_dispatched_at timestamptz,
  accessories_dispatched_by uuid references file_mov.staff(id),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Initialize rows for existing bookings in bo_review
insert into file_mov.bo_preparations(booking_id, branch_id)
select id, branch_id from file_mov.bookings where state in ('bo_review')
on conflict (booking_id) do nothing;

-- 2. Document kinds expansion
alter table file_mov.booking_documents drop constraint if exists booking_documents_kind_check;
alter table file_mov.booking_documents add constraint booking_documents_kind_check
  check(kind in ('aadhaar','pan','form20','disclaimer','vahan_ack'));

-- 3. Document locking and insertion for SO drafts & BO bo_review
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  if p_kind in ('aadhaar','pan') then
    if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;
  elsif p_kind in ('form20','disclaimer','vahan_ack') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='BO' and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'bo_review' then raise exception 'forbidden' using errcode='42501'; end if;
  else
    raise exception 'invalid_kind' using errcode='22023';
  end if;
  return b;
end $$;

create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'bo_review' and m.role = 'BO' and d.kind in ('form20','disclaimer','vahan_ack'))
      )
  )
$$;

create or replace function file_mov.reserve_booking_document(p_operation uuid,p_booking uuid,p_revision integer,p_kind text,p_filename text,p_mime text,p_size integer,p_sha256 text) returns uuid
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; d uuid; n integer; req jsonb; saved file_mov_private.command_results;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  b := file_mov_private.lock_booking_for_document(p_booking, p_kind);
  req:=jsonb_build_object('command','reserve_document','booking',p_booking,'revision',p_revision,'kind',p_kind,'filename',p_filename,'mime',p_mime,'size',p_size,'sha256',p_sha256);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input<>req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;
  if p_revision is distinct from b.revision then raise exception 'stale_revision' using errcode='40001'; end if;
  if nullif(btrim(b.data->>'registration_name'),'') is null then raise exception 'registered_owner_required' using errcode='22023'; end if;
  select coalesce(max(version),0)+1 into n from file_mov.booking_documents where booking_id=b.id and kind=p_kind;
  insert into file_mov.booking_documents(booking_id,kind,version,owner_snapshot,filename,mime_type,byte_size,sha256,uploaded_by)
  values(b.id,p_kind,n,file_mov_private.registration_subject(b.data),p_filename,p_mime,p_size,p_sha256,auth.uid()) returning id into d;
  insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'document.reserved',d,b.revision);
  insert into file_mov_private.command_results values(auth.uid(),p_operation,req,d);
  return d;
end $$;

create or replace function file_mov.finalize_booking_document(p_document uuid,p_revision integer,p_attestation text) returns uuid
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; d file_mov.booking_documents; signature text; actor_name text;
begin
  select * into d from file_mov.booking_documents where id=p_document;
  if not found or d.uploaded_by<>auth.uid() or auth.uid() is null then raise exception 'forbidden' using errcode='42501'; end if;
  b := file_mov_private.lock_booking_for_document(d.booking_id, d.kind);
  select * into d from file_mov.booking_documents where id=p_document for update;
  if d.status='ready' then return d.id; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
  select encode(extensions.hmac(d.id::text||':'||d.sha256,secret,'sha256'),'hex') into signature from file_mov_private.document_verifier where singleton;
  if p_attestation is distinct from signature or not file_mov_private.document_object_matches(d.id) or d.owner_snapshot<>file_mov_private.registration_subject(b.data) then raise exception 'invalid_document' using errcode='22023'; end if;
  update file_mov.booking_documents set status='ready',finalized_at=now() where id=d.id;
  update file_mov.bookings set revision=revision+1,updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version) values(b.id,b.revision,b.data,auth.uid(),actor_name,b.form_version);
  insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'document.attached',d.id,b.revision);
  return d.id;
end $$;

-- 4. Scope and Read Permissions
create or replace function file_mov_private.can_read_booking_id(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from file_mov.bookings b
    where b.id=p_booking and (
      file_mov_private.can_read_booking(b.branch_id,b.team_id,b.so_id)
      or (
        b.state not in ('draft','tl_review','sm_review') and exists(
          select 1 from file_mov.memberships m where m.staff_id=auth.uid() and m.active and m.branch_id=b.branch_id and (
            m.role='BO'
            or (m.role='Insurance' and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.insurance_dispatched_at is not null))
            or (m.role in ('Accounts','Cashier') and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.accounts_dispatched_at is not null))
            or (m.role='Accessories' and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.accessories_dispatched_at is not null))
          )
        )
      )
    )
  )
$$;

drop policy if exists booking_read on file_mov.bookings;
create policy booking_read on file_mov.bookings for select to authenticated using(
  file_mov_private.can_read_booking_id(id)
);

alter table file_mov.bo_preparations enable row level security;
drop policy if exists bo_preparations_read on file_mov.bo_preparations;
create policy bo_preparations_read on file_mov.bo_preparations for select to authenticated using(
  file_mov_private.can_read_booking_id(booking_id)
);
grant select on file_mov.bo_preparations to authenticated;

-- 5. Stored Procedures: PDI, VAHAN & Statutory, Departmental Dispatches
create or replace function file_mov.record_bo_pdi(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_status text,
  p_inspector text,
  p_notes text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_status text;
  v_inspector text;
  v_notes text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_status := btrim(lower(coalesce(p_status, '')));
  if v_status not in ('passed', 'rework', 'failed') then
    raise exception 'invalid_pdi_status' using errcode='22023';
  end if;
  v_inspector := nullif(btrim(coalesce(p_inspector, '')), '');
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_bo_pdi',
    'booking', p_booking,
    'revision', p_revision,
    'status', v_status,
    'inspector', v_inspector,
    'notes', v_notes
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='BO' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'bo_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.bo_preparations(booking_id, branch_id, pdi_status, pdi_completed_by, pdi_completed_at, pdi_inspector_name, pdi_notes, updated_at)
    values(b.id, b.branch_id, v_status, auth.uid(), now(), v_inspector, v_notes, now())
  on conflict (booking_id) do update set
    pdi_status=excluded.pdi_status,
    pdi_completed_by=excluded.pdi_completed_by,
    pdi_completed_at=excluded.pdi_completed_at,
    pdi_inspector_name=excluded.pdi_inspector_name,
    pdi_notes=excluded.pdi_notes,
    updated_at=now();

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.pdi_recorded', b.id, b.revision, v_status);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov.record_bo_vahan_and_statutory(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_vahan_app_no text,
  p_form20_signed boolean,
  p_disclaimer_signed boolean
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_vahan text;
  v_f20 boolean;
  v_disc boolean;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_vahan := nullif(btrim(coalesce(p_vahan_app_no, '')), '');
  v_f20 := coalesce(p_form20_signed, false);
  v_disc := coalesce(p_disclaimer_signed, false);

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_bo_vahan_and_statutory',
    'booking', p_booking,
    'revision', p_revision,
    'vahan_app_no', v_vahan,
    'form20_signed', v_f20,
    'disclaimer_signed', v_disc
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='BO' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'bo_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.bo_preparations(
    booking_id, branch_id, vahan_app_no, vahan_entered_by, vahan_entered_at,
    form20_signed, disclaimer_signed, documents_completed_by, documents_completed_at, updated_at
  ) values (
    b.id, b.branch_id, v_vahan, auth.uid(), now(),
    v_f20, v_disc, auth.uid(), now(), now()
  )
  on conflict (booking_id) do update set
    vahan_app_no=coalesce(excluded.vahan_app_no, bo_preparations.vahan_app_no),
    vahan_entered_by=case when excluded.vahan_app_no is not null then excluded.vahan_entered_by else bo_preparations.vahan_entered_by end,
    vahan_entered_at=case when excluded.vahan_app_no is not null then excluded.vahan_entered_at else bo_preparations.vahan_entered_at end,
    form20_signed=excluded.form20_signed,
    disclaimer_signed=excluded.disclaimer_signed,
    documents_completed_by=auth.uid(),
    documents_completed_at=now(),
    updated_at=now();

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.vahan_and_statutory_recorded', b.id, b.revision, coalesce(v_vahan, ''));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

create or replace function file_mov.dispatch_bo_department(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_target_dept text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_dept text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_dept := btrim(lower(coalesce(p_target_dept, '')));
  if v_dept not in ('insurance', 'accounts', 'accessories') then
    raise exception 'invalid_target_department' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'dispatch_bo_department',
    'booking', p_booking,
    'revision', p_revision,
    'target_dept', v_dept
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='BO' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'bo_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;

  if v_dept = 'insurance' then
    if prep.insurance_dispatched_at is not null then return b.id; end if;
    update file_mov.bo_preparations set insurance_dispatched_at=now(), insurance_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;
  elsif v_dept = 'accounts' then
    if prep.accounts_dispatched_at is not null then return b.id; end if;
    update file_mov.bo_preparations set accounts_dispatched_at=now(), accounts_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;
  elsif v_dept = 'accessories' then
    if prep.accessories_dispatched_at is not null then return b.id; end if;
    update file_mov.bo_preparations set accessories_dispatched_at=now(), accessories_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;
  end if;

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.dispatched_' || v_dept, b.id, b.revision, v_dept);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- Update approve_booking_sm to auto-initialize bo_preparations row on handoff to BO
create or replace function file_mov.approve_booking_sm(p_operation uuid, p_booking uuid, p_revision integer, p_allocation_ref text) returns uuid
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; handoff file_mov.sales_submissions; req jsonb; saved file_mov_private.command_results; actor_name text; alloc text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  alloc := nullif(btrim(p_allocation_ref),'');
  if alloc is null or length(alloc) > 100 then raise exception 'allocation_ref_required' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','approve_sm','booking',p_booking,'revision',p_revision,'allocation',alloc);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'sm_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;
  if handoff.sm_approved_at is not null then return b.id; end if;
  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;
  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);
  update file_mov.sales_submissions set sm_approved_by=auth.uid(), sm_approved_at=now(), allocation_ref=alloc where booking_id=b.id;
  insert into file_mov.bo_preparations(booking_id, branch_id) values(b.id, b.branch_id) on conflict (booking_id) do nothing;
  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.approved_by_sm', b.id, b.revision, alloc);
  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- Ownership & Privileges
alter table file_mov.bo_preparations owner to filesdigi_commands;
alter function file_mov_private.lock_booking_for_document(uuid,text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov.reserve_booking_document(uuid,uuid,integer,text,text,text,integer,text) owner to filesdigi_commands;
alter function file_mov.finalize_booking_document(uuid,integer,text) owner to filesdigi_commands;
alter function file_mov.record_bo_pdi(uuid,uuid,integer,text,text,text) owner to filesdigi_commands;
alter function file_mov.record_bo_vahan_and_statutory(uuid,uuid,integer,text,boolean,boolean) owner to filesdigi_commands;
alter function file_mov.dispatch_bo_department(uuid,uuid,integer,text) owner to filesdigi_commands;
alter function file_mov.approve_booking_sm(uuid,uuid,integer,text) owner to filesdigi_commands;

revoke all on function file_mov.record_bo_pdi(uuid,uuid,integer,text,text,text),
  file_mov.record_bo_vahan_and_statutory(uuid,uuid,integer,text,boolean,boolean),
  file_mov.dispatch_bo_department(uuid,uuid,integer,text)
from public,anon,authenticated,service_role;

grant execute on function file_mov.record_bo_pdi(uuid,uuid,integer,text,text,text),
  file_mov.record_bo_vahan_and_statutory(uuid,uuid,integer,text,boolean,boolean),
  file_mov.dispatch_bo_department(uuid,uuid,integer,text)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261120000300_cashier_payments.sql =====
-- CHG-11: Cashier payments counter, booking advance verification, and 4 payment modes.
-- D-17: Cashier handles collection evidence, verification, and receipt issuance.
grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. Expand booking_documents kind check to include 'payment_receipt'
alter table file_mov.booking_documents drop constraint if exists booking_documents_kind_check;
alter table file_mov.booking_documents add constraint booking_documents_kind_check
  check(kind in ('aadhaar','pan','form20','disclaimer','vahan_ack','payment_receipt'));

-- 2. Update document locking to allow SO (in draft) and Cashier (for payment_receipt)
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  if p_kind in ('aadhaar','pan') then
    if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;
  elsif p_kind in ('form20','disclaimer','vahan_ack') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='BO' and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'bo_review' then raise exception 'forbidden' using errcode='42501'; end if;
  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state='draft')
        or m.role='Cashier'
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
  else
    raise exception 'invalid_kind' using errcode='22023';
  end if;
  return b;
end $$;

-- 3. Update storage insert check for payment_receipt
create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan','payment_receipt'))
        or (b.state = 'bo_review' and m.role = 'BO' and d.kind in ('form20','disclaimer','vahan_ack'))
        or (m.role = 'Cashier' and d.kind = 'payment_receipt')
      )
  )
$$;

-- 4. Table: file_mov.booking_payments
create table if not exists file_mov.booking_payments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references file_mov.bookings(id) on delete cascade,
  branch_id uuid not null references file_mov.branches(id),
  payment_type text not null default 'booking_advance' check(payment_type in ('booking_advance', 'accessories', 'margin_money')),
  amount numeric(12,2) not null check(amount > 0),
  payment_method text not null check(payment_method in ('card', 'upi', 'cheque', 'cash')),
  reference_no text not null check(length(reference_no) between 1 and 100),
  proof_document_id uuid references file_mov.booking_documents(id),
  status text not null default 'pending_verification' check(status in ('pending_verification', 'verified', 'rejected')),
  receipt_no text check(receipt_no is null or length(receipt_no) between 1 and 50),
  verified_by uuid references file_mov.staff(id),
  verified_at timestamptz,
  created_by uuid not null references file_mov.staff(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists booking_payments_branch_status on file_mov.booking_payments(branch_id, status);
create index if not exists booking_payments_booking_idx on file_mov.booking_payments(booking_id);

-- 5. Scope & RLS for booking_payments
alter table file_mov.booking_payments enable row level security;

create or replace function file_mov_private.can_read_payment(p_branch uuid, p_booking uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.memberships m
    where m.staff_id=auth.uid() and m.active and m.branch_id=p_branch and (
      m.role='Cashier' or file_mov_private.can_read_booking_id(p_booking)
    )
  )
$$;

drop policy if exists payment_read on file_mov.booking_payments;
create policy payment_read on file_mov.booking_payments for select to authenticated using(
  file_mov_private.can_read_payment(branch_id, booking_id)
);
grant select on file_mov.booking_payments to authenticated;

-- 6. Stored procedure: record_booking_payment
create or replace function file_mov.record_booking_payment(
  p_operation uuid,
  p_booking uuid,
  p_amount numeric,
  p_method text,
  p_reference text,
  p_proof_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_method text;
  v_ref text;
  v_id uuid;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount' using errcode='22023'; end if;
  v_method := btrim(lower(coalesce(p_method, '')));
  if v_method not in ('card', 'upi', 'cheque', 'cash') then raise exception 'invalid_payment_method' using errcode='22023'; end if;
  v_ref := nullif(btrim(coalesce(p_reference, '')), '');
  if v_ref is null or length(v_ref) > 100 then raise exception 'invalid_reference' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_booking_payment',
    'booking', p_booking,
    'amount', p_amount,
    'method', v_method,
    'reference', v_ref,
    'proof_document', p_proof_document
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Must be SO in draft or Cashier in branch
  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
      (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state='draft')
      or m.role='Cashier'
    ) for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  insert into file_mov.booking_payments(
    booking_id, branch_id, payment_type, amount, payment_method, reference_no, proof_document_id, created_by
  ) values (
    b.id, b.branch_id, 'booking_advance', p_amount, v_method, v_ref, p_proof_document, auth.uid()
  ) returning id into v_id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(b.branch_id, auth.uid(), 'cashier.payment_recorded', v_id, v_method || ':' || p_amount::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

-- 7. Stored procedure: verify_booking_payment
create or replace function file_mov.verify_booking_payment(
  p_operation uuid,
  p_payment_id uuid,
  p_receipt_no text,
  p_proof_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  pay file_mov.booking_payments;
  req jsonb;
  saved file_mov_private.command_results;
  v_receipt text;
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

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into pay from file_mov.booking_payments where id=p_payment_id for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Must be Cashier in branch
  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=pay.branch_id and m.role='Cashier' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if pay.status = 'verified' then return pay.id; end if;

  update file_mov.booking_payments set
    status = 'verified',
    receipt_no = v_receipt,
    proof_document_id = coalesce(p_proof_document, pay.proof_document_id),
    verified_by = auth.uid(),
    verified_at = now(),
    updated_at = now()
  where id = pay.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(pay.branch_id, auth.uid(), 'cashier.payment_verified', pay.id, v_receipt);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, pay.id);
  return pay.id;
end $$;

-- 8. Ownership & Permissions
alter table file_mov.booking_payments owner to filesdigi_commands;
alter function file_mov_private.can_read_payment(uuid, uuid) owner to filesdigi_commands;
alter function file_mov.record_booking_payment(uuid, uuid, numeric, text, text, uuid) owner to filesdigi_commands;
alter function file_mov.verify_booking_payment(uuid, uuid, text, uuid) owner to filesdigi_commands;

revoke all on function file_mov.record_booking_payment(uuid, uuid, numeric, text, text, uuid),
  file_mov.verify_booking_payment(uuid, uuid, text, uuid)
from public, anon, authenticated, service_role;

grant execute on function file_mov.record_booking_payment(uuid, uuid, numeric, text, text, uuid),
  file_mov.verify_booking_payment(uuid, uuid, text, uuid)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261120000400_payment_proof_and_tl_gate.sql =====
-- Migration: 20261120000400_payment_proof_and_tl_gate.sql
-- Enforces:
-- 1. Cashier can only approve payments after proof document is attached (coalesce(p_proof_document, pay.proof_document_id) is not null).
-- 2. Sales Officer cannot send file to Team Leader (send_booking_to_tl) while any advance payment is unverified.
-- 3. Payment receipt documents can be uploaded by SO (draft) and Cashier (for the branch).

grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. Document locking: allow SO and Cashier to upload payment_receipt
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','disclaimer','vahan_ack') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='BO' and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'bo_review' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state='draft')
          or (m.role='Cashier')
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_kind' using errcode='22023';
  end if;
  return b;
end $$;

-- 2. Storage insert policy for payment_receipt
create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'bo_review' and m.role = 'BO' and d.kind in ('form20','disclaimer','vahan_ack'))
        or (d.kind = 'payment_receipt' and (
          (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role = 'Cashier')
        ))
      )
  )
$$;

-- 3. Stored procedure: verify_booking_payment (strictly requires proof document)
create or replace function file_mov.verify_booking_payment(
  p_operation uuid,
  p_payment_id uuid,
  p_receipt_no text,
  p_proof_document uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  pay file_mov.booking_payments;
  req jsonb;
  saved file_mov_private.command_results;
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

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into pay from file_mov.booking_payments where id=p_payment_id for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Must be Cashier in branch
  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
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
    select 1 from file_mov.booking_documents d
    where d.id = v_proof and d.booking_id = pay.booking_id and d.status = 'ready'
  ) then
    raise exception 'invalid_proof_document' using errcode='22023';
  end if;

  update file_mov.booking_payments set
    status = 'verified',
    receipt_no = v_receipt,
    proof_document_id = v_proof,
    verified_by = auth.uid(),
    verified_at = now(),
    updated_at = now()
  where id = pay.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(pay.branch_id, auth.uid(), 'cashier.payment_verified', pay.id, v_receipt);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, pay.id);
  return pay.id;
end $$;

-- 4. Stored procedure: send_booking_to_tl (strictly enforces advance payment verification gate)
create or replace function file_mov.send_booking_to_tl(p_operation uuid,p_booking uuid,p_revision integer) returns uuid language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings; req jsonb; saved file_mov_private.command_results; actor_name text;
begin
 if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
 req:=jsonb_build_object('command','send_to_tl','booking',p_booking,'revision',p_revision);
 select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
 if found then
  if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
  if saved.input<>req then raise exception 'operation_reused' using errcode='22023'; end if;
  return saved.result;
 end if;
 b:=file_mov_private.lock_owned_draft(p_booking);
 if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;
 if exists(select 1 from unnest(array['customer_code','booking_number','booking_date','enquiry_number','customer_name','communication_address','contact_person','pin','model','suffix_1','colour_1']) k where nullif(btrim(b.data->>k),'') is null) then raise exception 'booking_details_required' using errcode='22023'; end if;
 if exists(select 1 from unnest(array['aadhaar','pan']) k where not exists(select 1 from file_mov.booking_documents d where d.booking_id=b.id and d.kind=k and d.status='ready' and d.owner_snapshot=file_mov_private.registration_subject(b.data) and d.version=(select max(x.version) from file_mov.booking_documents x where x.booking_id=b.id and x.kind=k and x.status='ready'))) then raise exception 'owner_documents_required' using errcode='22023'; end if;

 -- Advance payment verification gate: every payment on this booking must be verified by Cashier with receipt
 if exists(
   select 1 from file_mov.booking_payments
   where booking_id=b.id and status<>'verified'
 ) then
   raise exception 'pending_payment_verification' using errcode='22023';
 end if;

 -- A send needs an active recipient; the queue remains team-scoped, receipt is attributed.
 perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id where m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
 if not found then raise exception 'team_leader_required' using errcode='22023'; end if;
 update file_mov.bookings set state='tl_review',revision=revision+1,updated_at=now() where id=b.id returning * into b;
 select display_name into actor_name from file_mov.staff where id=auth.uid();
 insert into file_mov.booking_versions(booking_id,revision,data,actor_id,actor_name,form_version) values(b.id,b.revision,b.data,auth.uid(),actor_name,b.form_version);
 insert into file_mov.sales_submissions(booking_id,file_revision,sent_by) values(b.id,b.revision,auth.uid());
 insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'booking.sent_to_tl',b.id,b.revision);
 insert into file_mov_private.command_results values(auth.uid(),p_operation,req,b.id);
 return b.id;
end $$;

-- 5. Ownership & Permissions
alter function file_mov_private.lock_booking_for_document(uuid, text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov.verify_booking_payment(uuid, uuid, text, uuid) owner to filesdigi_commands;
alter function file_mov.send_booking_to_tl(uuid, uuid, integer) owner to filesdigi_commands;

revoke all on function file_mov.verify_booking_payment(uuid, uuid, text, uuid),
  file_mov.send_booking_to_tl(uuid, uuid, integer)
from public, anon, authenticated, service_role;

grant execute on function file_mov.verify_booking_payment(uuid, uuid, text, uuid),
  file_mov.send_booking_to_tl(uuid, uuid, integer)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261120000500_tl_return_and_checklist.sql =====
-- Migration: 20261120000500_tl_return_and_checklist.sql
-- Implements:
-- 1. return_booking_tl stored procedure for Team Leaders to return files for rework with mandatory reason.
-- 2. Audit event logging for 'booking.returned_by_tl'.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.return_booking_tl(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_reason text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  v_reason text;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or length(v_reason) < 3 or length(v_reason) > 500 then
    raise exception 'reason_required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','return_tl','booking',p_booking,'revision',p_revision,'reason',v_reason);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Must be active TL in booking's branch and team
  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.team_id=b.team_id and m.role='TL' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'tl_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Revert booking state back to draft so SO can edit and correct
  update file_mov.bookings set
    state = 'draft',
    revision = revision + 1,
    updated_at = now()
  where id = b.id returning * into b;

  -- Clean up active submission so SO can resubmit anew
  delete from file_mov.sales_submissions where booking_id = b.id;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.returned_by_tl', b.id, b.revision, v_reason);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.return_booking_tl(uuid, uuid, integer, text) owner to filesdigi_commands;

revoke all on function file_mov.return_booking_tl(uuid, uuid, integer, text)
from public, anon, authenticated, service_role;

grant execute on function file_mov.return_booking_tl(uuid, uuid, integer, text)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261120000600_vehicle_allocation_and_balance_flow.sql =====
-- Migration: 20261120000600_vehicle_allocation_and_balance_flow.sql
-- Implements:
-- 1. Expanded booking state check to include 'allocated' (vehicle allocated, awaiting full balance payment).
-- 2. Expanded booking_payments payment_type check to include 'balance_payment'.
-- 3. Additional tracking columns on sales_submissions: allocated_at, allocated_by, allocator_name, customer_intimated_at, customer_intimated_by, customer_intimation_notes.
-- 4. allocate_vehicle_sm stored procedure for SM to assign VIN/Chassis and move to 'allocated' status.
-- 5. record_customer_intimation stored procedure for SO to log customer call after allocation.
-- 6. Updated record_booking_payment to support recording balance_payment.
-- 7. handover_to_bo_sm stored procedure for SM to hand over to Back Office once balance payment is verified.
-- 8. Updated approve_booking_sm for backward compatibility.

grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. State check constraint
alter table file_mov.bookings drop constraint if exists bookings_state_check;
alter table file_mov.bookings add constraint bookings_state_check check(state in ('draft','tl_review','sm_review','allocated','bo_review'));

-- 2. Payment type check constraint
alter table file_mov.booking_payments drop constraint if exists booking_payments_payment_type_check;
alter table file_mov.booking_payments add constraint booking_payments_payment_type_check
  check(payment_type in ('booking_advance', 'balance_payment', 'margin_money', 'accessories'));

-- 3. Columns on sales_submissions
alter table file_mov.sales_submissions
  add column if not exists allocated_at timestamptz,
  add column if not exists allocated_by uuid references file_mov.staff(id),
  add column if not exists allocator_name text,
  add column if not exists customer_intimated_at timestamptz,
  add column if not exists customer_intimated_by uuid references file_mov.staff(id),
  add column if not exists customer_intimation_notes text;

-- 4. Update document locking to allow SO to upload payment slips in 'allocated' state
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  if p_kind in ('aadhaar','pan') then
    if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;
  elsif p_kind in ('form20','disclaimer','vahan_ack') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='BO' and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'bo_review' then raise exception 'forbidden' using errcode='42501'; end if;
  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
        or m.role='Cashier'
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
  else
    raise exception 'invalid_kind' using errcode='22023';
  end if;
  return b;
end $$;

-- 5. Update storage insert check
create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan','payment_receipt'))
        or (b.state = 'bo_review' and m.role = 'BO' and d.kind in ('form20','disclaimer','vahan_ack'))
        or (m.role = 'Cashier' and d.kind = 'payment_receipt')
      )
  )
$$;

-- 6. Stored procedure: allocate_vehicle_sm
create or replace function file_mov.allocate_vehicle_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_allocation_ref text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  alloc text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  alloc := nullif(btrim(p_allocation_ref),'');
  if alloc is null or length(alloc) > 100 then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','allocate_vehicle_sm','booking',p_booking,'revision',p_revision,'allocation',alloc);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'sm_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;

  update file_mov.bookings set state='allocated', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    allocation_ref = alloc,
    allocated_at = now(),
    allocated_by = auth.uid(),
    allocator_name = actor_name
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.vehicle_allocated', b.id, b.revision, alloc);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 7. Stored procedure: record_customer_intimation
create or replace function file_mov.record_customer_intimation(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_notes text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_notes text;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_notes := nullif(btrim(coalesce(p_notes,'')),'');
  if v_notes is null or length(v_notes) > 1000 then raise exception 'notes_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','record_customer_intimation','booking',p_booking,'revision',p_revision,'notes',v_notes);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Must be assigned SO or TL/SM
  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
      (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id)
      or (m.role='TL' and m.team_id=b.team_id)
      or m.role='SM'
    ) for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'allocated' then raise exception 'invalid_state' using errcode='22023'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    customer_intimated_at = now(),
    customer_intimated_by = auth.uid(),
    customer_intimation_notes = v_notes
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.customer_intimated', b.id, b.revision, v_notes);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 8. Stored procedure: record_booking_payment (updated to support balance_payment)
drop function if exists file_mov.record_booking_payment(uuid, uuid, numeric, text, text, uuid);

create or replace function file_mov.record_booking_payment(
  p_operation uuid,
  p_booking uuid,
  p_amount numeric,
  p_method text,
  p_reference text,
  p_proof_document uuid default null,
  p_payment_type text default 'booking_advance'
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  v_method text;
  v_ref text;
  v_type text;
  v_id uuid;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount' using errcode='22023'; end if;

  v_method := lower(btrim(coalesce(p_method, '')));
  if v_method not in ('card', 'upi', 'cheque', 'cash') then raise exception 'invalid_payment_method' using errcode='22023'; end if;

  v_ref := nullif(btrim(coalesce(p_reference, '')), '');
  if v_ref is null or length(v_ref) > 100 then raise exception 'invalid_reference' using errcode='22023'; end if;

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

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Verify permissions based on payment type and state:
  -- booking_advance: SO when draft, or Cashier
  -- balance_payment: SO when allocated, or Cashier
  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
      (m.role='SO' and b.so_id=auth.uid() and m.team_id=b.team_id and (
        (v_type = 'booking_advance' and b.state = 'draft') or
        (v_type = 'balance_payment' and b.state in ('allocated', 'sm_review'))
      ))
      or m.role='Cashier'
    ) for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Validate proof document if provided
  if p_proof_document is not null then
    perform 1 from file_mov.booking_documents
      where id=p_proof_document and booking_id=b.id and status='ready' and kind='payment_receipt';
    if not found then raise exception 'invalid_proof_document' using errcode='22023'; end if;
  end if;

  insert into file_mov.booking_payments(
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

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, reason)
    values(b.branch_id, auth.uid(), 'cashier.payment_recorded', v_id, v_method || ':' || p_amount::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, v_id);
  return v_id;
end $$;

-- 9. Stored procedure: handover_to_bo_sm
create or replace function file_mov.handover_to_bo_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','handover_to_bo_sm','booking',p_booking,'revision',p_revision);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state not in ('allocated', 'sm_review') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.allocation_ref is null then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  -- Ensure balance payment is verified
  perform 1 from file_mov.booking_payments
    where booking_id = b.id and payment_type in ('balance_payment', 'margin_money') and status = 'verified';
  if not found then
    raise exception 'balance_payment_required' using errcode='22023';
  end if;

  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    sm_approved_by=auth.uid(),
    sm_approved_at=now(),
    sm_approver_name=actor_name
  where booking_id=b.id;

  -- Auto-initialize bo_preparations if not already existing
  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
    on conflict(booking_id) do nothing;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.approved_by_sm', b.id, b.revision, handoff.allocation_ref);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 10. Update approve_booking_sm for backward compatibility
create or replace function file_mov.approve_booking_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_allocation_ref text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  alloc text;
  has_balance boolean;
begin
  alloc := nullif(btrim(p_allocation_ref),'');
  if alloc is null or length(alloc) > 100 then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Check if balance payment is already verified (e.g. In automated test scripts)
  select exists(
    select 1 from file_mov.booking_payments
    where booking_id = b.id and payment_type in ('balance_payment', 'margin_money') and status = 'verified'
  ) into has_balance;

  if has_balance then
    -- Record allocation and immediately transition to bo_review
    perform file_mov.allocate_vehicle_sm(p_operation, p_booking, p_revision, alloc);
    select revision into p_revision from file_mov.bookings where id=p_booking;
    return file_mov.handover_to_bo_sm(gen_random_uuid(), p_booking, p_revision);
  else
    -- Allocate vehicle and transition to 'allocated' (awaiting customer balance payment)
    return file_mov.allocate_vehicle_sm(p_operation, p_booking, p_revision, alloc);
  end if;
end $$;

-- Permissions
alter function file_mov.allocate_vehicle_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function file_mov.record_customer_intimation(uuid, uuid, integer, text) owner to filesdigi_commands;
alter function file_mov.record_booking_payment(uuid, uuid, numeric, text, text, uuid, text) owner to filesdigi_commands;
alter function file_mov.handover_to_bo_sm(uuid, uuid, integer) owner to filesdigi_commands;

revoke all on function file_mov.allocate_vehicle_sm(uuid, uuid, integer, text),
  file_mov.record_customer_intimation(uuid, uuid, integer, text),
  file_mov.record_booking_payment(uuid, uuid, numeric, text, text, uuid, text),
  file_mov.handover_to_bo_sm(uuid, uuid, integer)
from public, anon, authenticated, service_role;

grant execute on function file_mov.allocate_vehicle_sm(uuid, uuid, integer, text),
  file_mov.record_customer_intimation(uuid, uuid, integer, text),
  file_mov.record_booking_payment(uuid, uuid, numeric, text, text, uuid, text),
  file_mov.handover_to_bo_sm(uuid, uuid, integer)
to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261124000100_insurance_workflow.sql =====
-- Migration: 20261124000100_insurance_workflow.sql
-- Implements Insurance desk (SRC-I01 to SRC-I11):
-- 1. Table file_mov.insurance_policies
-- 2. Expand booking_documents constraint to include insurance_policy
-- 3. Document locking and object insert policies for Insurance role
-- 4. Stored procedure record_insurance_policy
-- 5. bo_preparations tracking for insurance completion

grant create on schema file_mov, file_mov_private to filesdigi_commands;

-- 1. Table: insurance_policies
create table if not exists file_mov.insurance_policies (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references file_mov.bookings(id) on delete cascade,
  branch_id uuid not null references file_mov.branches(id),
  status text not null default 'pending' check(status in ('pending', 'issued', 'rejected')),
  policy_type text not null default 'comprehensive_1_3' check(policy_type in ('comprehensive_1_3', 'comprehensive_1_1', 'standalone_tp', 'own_damage_only')),
  company_name text,
  policy_number text,
  idv_amount numeric(12,2),
  premium_amount numeric(12,2),
  policy_start_date date,
  policy_end_date date,
  nominee_name text,
  nominee_relation text,
  nominee_age integer,
  hypothecation_bank text,
  add_ons jsonb not null default '[]'::jsonb,
  document_id uuid references file_mov.booking_documents(id) on delete set null,
  issued_by uuid references file_mov.staff(id),
  issued_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(booking_id)
);

-- Ensure foreign keys on insurance_policies support cascade/set null cleanup
alter table file_mov.insurance_policies drop constraint if exists insurance_policies_document_id_fkey;
alter table file_mov.insurance_policies add constraint insurance_policies_document_id_fkey
  foreign key (document_id) references file_mov.booking_documents(id) on delete set null;

-- Track completion in bo_preparations
alter table file_mov.bo_preparations add column if not exists insurance_completed_at timestamptz;
alter table file_mov.bo_preparations add column if not exists insurance_completed_by uuid references file_mov.staff(id);

-- 2. Document kinds expansion for insurance_policy
alter table file_mov.booking_documents drop constraint if exists booking_documents_kind_check;
alter table file_mov.booking_documents add constraint booking_documents_kind_check
  check(kind in ('aadhaar','pan','form20','disclaimer','vahan_ack','payment_receipt','insurance_policy'));

-- 3. Update document locking to support insurance_policy
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','disclaimer','vahan_ack') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='BO' and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'bo_review' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
          or (m.role='Cashier')
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role='Insurance' for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_kind' using errcode='22023';
  end if;
  return b;
end $$;

-- 4. Document object insert policy for insurance_policy
create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'bo_review' and m.role = 'BO' and d.kind in ('form20','disclaimer','vahan_ack'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role = 'Cashier')
        ))
        or (d.kind = 'insurance_policy' and m.role = 'Insurance' and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
      )
  )
$$;

-- 5. Stored Procedure: record_insurance_policy
drop function if exists file_mov.record_insurance_policy(uuid,uuid,integer,text,text,text,numeric,numeric,date,date,text,text,integer,text,jsonb,uuid);
drop function if exists file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid);

create or replace function file_mov.record_insurance_policy(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_company_name text,
  p_policy_number text,
  p_idv numeric,
  p_premium numeric,
  p_policy_type text default 'comprehensive_1_3',
  p_start_date date default null,
  p_end_date date default null,
  p_nominee_name text default null,
  p_nominee_relation text default null,
  p_nominee_age integer default null,
  p_hypothecation_bank text default null,
  p_add_ons jsonb default '[]'::jsonb,
  p_document_id uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  req jsonb;
  saved file_mov_private.command_results;
  v_company text;
  v_policy_no text;
  v_type text;
  v_idv numeric;
  v_premium numeric;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;

  v_company := nullif(btrim(coalesce(p_company_name, '')), '');
  v_policy_no := nullif(btrim(coalesce(p_policy_number, '')), '');
  v_type := coalesce(nullif(btrim(p_policy_type), ''), 'comprehensive_1_3');
  v_idv := coalesce(p_idv, 0);
  v_premium := coalesce(p_premium, 0);

  if v_company is null then raise exception 'company_name_required' using errcode='22023'; end if;
  if v_policy_no is null then raise exception 'policy_number_required' using errcode='22023'; end if;
  if v_type not in ('comprehensive_1_3', 'comprehensive_1_1', 'standalone_tp', 'own_damage_only') then
    raise exception 'invalid_policy_type' using errcode='22023';
  end if;
  if v_idv <= 0 then raise exception 'idv_amount_positive' using errcode='22023'; end if;
  if v_premium <= 0 then raise exception 'premium_amount_positive' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_insurance_policy',
    'booking', p_booking,
    'revision', p_revision,
    'company', v_company,
    'policy_number', v_policy_no,
    'type', v_type,
    'idv', v_idv,
    'premium', v_premium
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Insurance' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  -- Insert or update policy
  insert into file_mov.insurance_policies (
    booking_id, branch_id, status, policy_type, company_name, policy_number,
    idv_amount, premium_amount, policy_start_date, policy_end_date,
    nominee_name, nominee_relation, nominee_age, hypothecation_bank,
    add_ons, document_id, issued_by, issued_at, updated_at
  ) values (
    b.id, b.branch_id, 'issued', v_type,
    v_company, v_policy_no, v_idv, v_premium, p_start_date, p_end_date,
    p_nominee_name, p_nominee_relation, p_nominee_age, p_hypothecation_bank,
    coalesce(p_add_ons, '[]'::jsonb), p_document_id, auth.uid(), now(), now()
  )
  on conflict (booking_id) do update set
    status = 'issued',
    policy_type = excluded.policy_type,
    company_name = excluded.company_name,
    policy_number = excluded.policy_number,
    idv_amount = excluded.idv_amount,
    premium_amount = excluded.premium_amount,
    policy_start_date = excluded.policy_start_date,
    policy_end_date = excluded.policy_end_date,
    nominee_name = excluded.nominee_name,
    nominee_relation = excluded.nominee_relation,
    nominee_age = excluded.nominee_age,
    hypothecation_bank = excluded.hypothecation_bank,
    add_ons = excluded.add_ons,
    document_id = coalesce(excluded.document_id, insurance_policies.document_id),
    issued_by = auth.uid(),
    issued_at = now(),
    updated_at = now();

  -- Mark completed in bo_preparations
  update file_mov.bo_preparations set
    insurance_completed_at = now(),
    insurance_completed_by = auth.uid(),
    updated_at = now()
  where booking_id = b.id;

  update file_mov.bookings set revision = revision + 1, updated_at = now() where id = b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'insurance.policy_issued', b.id, b.revision, v_policy_no || ' (' || v_company || ')');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 6. RLS and Grants
alter table file_mov.insurance_policies enable row level security;
drop policy if exists insurance_policies_read on file_mov.insurance_policies;
create policy insurance_policies_read on file_mov.insurance_policies for select to authenticated using(
  file_mov_private.can_read_booking_id(booking_id)
);

grant select on file_mov.insurance_policies to authenticated;

alter table file_mov.insurance_policies owner to filesdigi_commands;
alter function file_mov_private.lock_booking_for_document(uuid,text) owner to filesdigi_commands;
alter function file_mov_private.document_object_insert(text) owner to filesdigi_commands;
alter function file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid) owner to filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261124000200_accounts_workflow.sql =====
-- Migration: 20261124000200_accounts_workflow.sql
-- Accounts Department Workflow (SRC-A01 to SRC-A07, SRC-C01, SRC-H05 to SRC-H09)
-- Invariant D-16: Insurance precedes vehicle commercial invoicing
-- Invariant D-17: Accounts owns FASTag issuance; Cashier handles collection/handover

-- 1. Table: accounts_records
create table if not exists file_mov.accounts_records (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references file_mov.bookings(id) on delete cascade,
  branch_id uuid not null references file_mov.branches(id) on delete cascade,

  -- Commercial Vehicle Tax Invoicing (SRC-A03, SRC-A06, Rule D-16)
  invoice_number text check(invoice_number is null or length(invoice_number) between 1 and 64),
  invoice_date date,
  ex_showroom_amount numeric(12,2) check(ex_showroom_amount is null or ex_showroom_amount > 0),
  tcs_amount numeric(12,2) default 0 check(tcs_amount is null or tcs_amount >= 0),
  total_invoice_amount numeric(12,2) check(total_invoice_amount is null or total_invoice_amount > 0),
  invoice_document_id uuid references file_mov.booking_documents(id) on delete set null,
  invoiced_by uuid references file_mov.staff(id),
  invoiced_at timestamptz,

  -- FASTag RFID Processing (SRC-A04, SRC-A06) & Cashier Handover (SRC-C01, SRC-H09)
  fastag_tag_id text check(fastag_tag_id is null or length(fastag_tag_id) between 1 and 64),
  fastag_bank text check(fastag_bank is null or length(fastag_bank) between 1 and 64),
  fastag_security_deposit numeric(12,2) default 200 check(fastag_security_deposit is null or fastag_security_deposit >= 0),
  fastag_wallet_balance numeric(12,2) default 300 check(fastag_wallet_balance is null or fastag_wallet_balance >= 0),
  fastag_issued_by uuid references file_mov.staff(id),
  fastag_issued_at timestamptz,
  fastag_handover_status text not null default 'pending_handover' check(fastag_handover_status in ('pending_handover','handed_over')),
  fastag_handover_by uuid references file_mov.staff(id),
  fastag_handover_at timestamptz,
  fastag_handover_notes text,

  -- Kerala Road Tax & Statutory Statutory Payment (SRC-A05, SRC-A06, SRC-H07)
  road_tax_receipt_no text check(road_tax_receipt_no is null or length(road_tax_receipt_no) between 1 and 64),
  road_tax_amount numeric(12,2) check(road_tax_amount is null or road_tax_amount > 0),
  road_tax_payment_mode text check(road_tax_payment_mode is null or road_tax_payment_mode in ('e_treasury_netbanking','vahan_challan','dd')),
  road_tax_paid_date date,
  road_tax_document_id uuid references file_mov.booking_documents(id) on delete set null,
  road_tax_recorded_by uuid references file_mov.staff(id),
  road_tax_recorded_at timestamptz,

  -- Status tracking
  status text not null default 'pending' check(status in ('pending','invoiced','fastag_ready','road_tax_paid','cleared')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Add completion tracking to bo_preparations
alter table file_mov.bo_preparations
  add column if not exists accounts_completed_at timestamptz,
  add column if not exists accounts_completed_by uuid references file_mov.staff(id);

-- 2. Update booking_documents check constraint to include accounts documents
alter table file_mov.booking_documents drop constraint if exists booking_documents_kind_check;
alter table file_mov.booking_documents add constraint booking_documents_kind_check
  check(kind in (
    'aadhaar',
    'pan',
    'form20',
    'disclaimer',
    'vahan_ack',
    'payment_receipt',
    'insurance_policy',
    'vehicle_invoice',
    'road_tax_receipt',
    'fastag_document'
  ));

-- 3. Update document locking to support Accounts documents
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','disclaimer','vahan_ack') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='BO' and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'bo_review' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
          or (m.role='Cashier')
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role='Insurance' for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role='Accounts' for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    -- Rule D-16: Vehicle invoice requires insurance policy issued
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_kind' using errcode='22023';
  end if;
  return b;
end $$;

-- 4. Document object insert policy
create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'bo_review' and m.role = 'BO' and d.kind in ('form20','disclaimer','vahan_ack'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role = 'Cashier')
        ))
        or (d.kind = 'insurance_policy' and m.role = 'Insurance' and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role = 'Accounts' and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
      )
  )
$$;

-- 5. Stored Procedures

-- 5A. record_vehicle_invoice (SRC-A03, SRC-A06, Rule D-16)
create or replace function file_mov.record_vehicle_invoice(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_invoice_number text,
  p_invoice_date date,
  p_ex_showroom numeric,
  p_total_amount numeric,
  p_tcs numeric default 0,
  p_document_id uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_rec file_mov.accounts_records;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  -- Role check: Accounts or Admin in branch
  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Lock row and check revision
  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  -- BO Dispatch check
  if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
    raise exception 'accounts_not_dispatched' using errcode='42501';
  end if;

  -- Rule D-16 invariant check: Motor insurance policy must be issued before generating vehicle invoice
  if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
    raise exception 'Rule D-16 violation: Motor insurance policy must be issued before generating commercial vehicle tax invoice' using errcode='22023';
  end if;

  -- Input validations
  if p_invoice_number is null or length(btrim(p_invoice_number)) = 0 then
    raise exception 'missing_invoice_number' using errcode='22023';
  end if;
  if p_invoice_date is null then
    raise exception 'missing_invoice_date' using errcode='22023';
  end if;
  if p_ex_showroom is null or p_ex_showroom <= 0 then
    raise exception 'invalid_ex_showroom_amount' using errcode='22023';
  end if;
  if p_total_amount is null or p_total_amount <= 0 then
    raise exception 'invalid_total_invoice_amount' using errcode='22023';
  end if;

  -- If document_id provided, verify it exists and is ready/finalized vehicle_invoice
  if p_document_id is not null then
    perform 1 from file_mov.booking_documents
      where id=p_document_id and booking_id=b.id and kind='vehicle_invoice' and status in ('ready', 'finalized');
    if not found then raise exception 'invalid_invoice_document' using errcode='22023'; end if;
  end if;

  insert into file_mov.accounts_records(
    booking_id, branch_id,
    invoice_number, invoice_date, ex_showroom_amount, tcs_amount, total_invoice_amount,
    invoice_document_id, invoiced_by, invoiced_at, status, updated_at
  ) values (
    b.id, v_branch,
    btrim(p_invoice_number), p_invoice_date, p_ex_showroom, coalesce(p_tcs, 0), p_total_amount,
    p_document_id, auth.uid(), now(), 'invoiced', now()
  )
  on conflict (booking_id) do update set
    invoice_number=excluded.invoice_number,
    invoice_date=excluded.invoice_date,
    ex_showroom_amount=excluded.ex_showroom_amount,
    tcs_amount=excluded.tcs_amount,
    total_invoice_amount=excluded.total_invoice_amount,
    invoice_document_id=coalesce(excluded.invoice_document_id, accounts_records.invoice_document_id),
    invoiced_by=auth.uid(),
    invoiced_at=now(),
    status=case when accounts_records.status='pending' then 'invoiced' else accounts_records.status end,
    updated_at=now();

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.invoice_recorded', b.id, b.revision,
    'Commercial vehicle tax invoice ' || btrim(p_invoice_number) || ' recorded for Rs. ' || p_total_amount::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_vehicle_invoice','booking',b.id,'invoice',btrim(p_invoice_number)), b.id);

  return b.id;
end $$;

-- 5B. record_fastag_issuance (SRC-A04, SRC-A06)
create or replace function file_mov.record_fastag_issuance(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_fastag_tag_id text,
  p_fastag_bank text,
  p_security_deposit numeric default 200,
  p_wallet_balance numeric default 300
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
    raise exception 'accounts_not_dispatched' using errcode='42501';
  end if;

  if p_fastag_tag_id is null or length(btrim(p_fastag_tag_id)) = 0 then
    raise exception 'missing_fastag_id' using errcode='22023';
  end if;
  if p_fastag_bank is null or length(btrim(p_fastag_bank)) = 0 then
    raise exception 'missing_fastag_bank' using errcode='22023';
  end if;

  insert into file_mov.accounts_records(
    booking_id, branch_id,
    fastag_tag_id, fastag_bank, fastag_security_deposit, fastag_wallet_balance,
    fastag_issued_by, fastag_issued_at, fastag_handover_status, status, updated_at
  ) values (
    b.id, v_branch,
    btrim(p_fastag_tag_id), btrim(p_fastag_bank), coalesce(p_security_deposit, 200), coalesce(p_wallet_balance, 300),
    auth.uid(), now(), 'pending_handover', 'fastag_ready', now()
  )
  on conflict (booking_id) do update set
    fastag_tag_id=excluded.fastag_tag_id,
    fastag_bank=excluded.fastag_bank,
    fastag_security_deposit=excluded.fastag_security_deposit,
    fastag_wallet_balance=excluded.fastag_wallet_balance,
    fastag_issued_by=auth.uid(),
    fastag_issued_at=now(),
    status=case when accounts_records.status='pending' then 'fastag_ready' else accounts_records.status end,
    updated_at=now();

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.fastag_issued', b.id, b.revision,
    'FASTag issued: ' || btrim(p_fastag_tag_id) || ' (' || btrim(p_fastag_bank) || ')');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_fastag_issuance','booking',b.id,'tag',btrim(p_fastag_tag_id)), b.id);

  return b.id;
end $$;

-- 5C. acknowledge_fastag_handover (SRC-C01, SRC-H09)
create or replace function file_mov.acknowledge_fastag_handover(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Cashier','Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if not exists (select 1 from file_mov.accounts_records ar where ar.booking_id=b.id and ar.fastag_tag_id is not null) then
    raise exception 'fastag_not_issued' using errcode='22023';
  end if;

  update file_mov.accounts_records set
    fastag_handover_status='handed_over',
    fastag_handover_by=auth.uid(),
    fastag_handover_at=now(),
    fastag_handover_notes=p_notes,
    updated_at=now()
  where booking_id=b.id;

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'cashier.fastag_handed_over', b.id, b.revision,
    'Cash Counter completed physical FASTag collection/handover');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','acknowledge_fastag_handover','booking',b.id), b.id);

  return b.id;
end $$;

-- 5D. record_road_tax_payment (SRC-A05, SRC-A06, SRC-H07)
create or replace function file_mov.record_road_tax_payment(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_receipt_no text,
  p_amount numeric,
  p_payment_mode text,
  p_paid_date date,
  p_document_id uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
    raise exception 'accounts_not_dispatched' using errcode='42501';
  end if;

  if p_receipt_no is null or length(btrim(p_receipt_no)) = 0 then
    raise exception 'missing_receipt_no' using errcode='22023';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_tax_amount' using errcode='22023';
  end if;
  if p_paid_date is null then
    raise exception 'missing_paid_date' using errcode='22023';
  end if;
  if p_payment_mode is null or p_payment_mode not in ('e_treasury_netbanking','vahan_challan','dd') then
    raise exception 'invalid_payment_mode' using errcode='22023';
  end if;

  if p_document_id is not null then
    perform 1 from file_mov.booking_documents
      where id=p_document_id and booking_id=b.id and kind='road_tax_receipt' and status in ('ready', 'finalized');
    if not found then raise exception 'invalid_tax_document' using errcode='22023'; end if;
  end if;

  insert into file_mov.accounts_records(
    booking_id, branch_id,
    road_tax_receipt_no, road_tax_amount, road_tax_payment_mode, road_tax_paid_date,
    road_tax_document_id, road_tax_recorded_by, road_tax_recorded_at, status, updated_at
  ) values (
    b.id, v_branch,
    btrim(p_receipt_no), p_amount, p_payment_mode, p_paid_date,
    p_document_id, auth.uid(), now(), 'road_tax_paid', now()
  )
  on conflict (booking_id) do update set
    road_tax_receipt_no=excluded.road_tax_receipt_no,
    road_tax_amount=excluded.road_tax_amount,
    road_tax_payment_mode=excluded.road_tax_payment_mode,
    road_tax_paid_date=excluded.road_tax_paid_date,
    road_tax_document_id=coalesce(excluded.road_tax_document_id, accounts_records.road_tax_document_id),
    road_tax_recorded_by=auth.uid(),
    road_tax_recorded_at=now(),
    status=case when accounts_records.status='pending' then 'road_tax_paid' else accounts_records.status end,
    updated_at=now();

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.road_tax_recorded', b.id, b.revision,
    'Kerala road tax payment challan ' || btrim(p_receipt_no) || ' recorded for Rs. ' || p_amount::text);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_road_tax_payment','booking',b.id,'receipt',btrim(p_receipt_no)), b.id);

  return b.id;
end $$;

-- 5E. complete_accounts_clearance (SRC-A06, SRC-H06, SRC-T04)
create or replace function file_mov.complete_accounts_clearance(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_rec file_mov.accounts_records;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into v_rec from file_mov.accounts_records where booking_id=b.id;
  if not found or v_rec.invoice_number is null then
    raise exception 'invoice_missing' using errcode='22023';
  end if;
  if v_rec.fastag_tag_id is null then
    raise exception 'fastag_missing' using errcode='22023';
  end if;
  if v_rec.road_tax_receipt_no is null then
    raise exception 'road_tax_missing' using errcode='22023';
  end if;

  update file_mov.accounts_records set
    status='cleared',
    updated_at=now()
  where booking_id=b.id;

  update file_mov.bo_preparations set
    accounts_completed_at=now(),
    accounts_completed_by=auth.uid(),
    updated_at=now()
  where booking_id=b.id;

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(b.branch_id, auth.uid(), 'accounts.clearance_completed', b.id, b.revision,
    'Accounts clearance completed (Commercial Invoice, FASTag, and Road Tax finalized)');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','complete_accounts_clearance','booking',b.id), b.id);

  return b.id;
end $$;

-- 6. RLS Policies on accounts_records
alter table file_mov.accounts_records enable row level security;
drop policy if exists accounts_records_read on file_mov.accounts_records;

create policy accounts_records_read on file_mov.accounts_records for select to authenticated using(
  exists(
    select 1 from file_mov.memberships m
    join file_mov.bookings b on b.id = accounts_records.booking_id
    where m.branch_id = accounts_records.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and (
        m.role in ('Accounts','Cashier','BO','SM','Admin')
        or (m.role in ('SO','TL') and b.team_id = m.team_id)
      )
  )
);

grant select on file_mov.accounts_records to authenticated;
grant execute on function file_mov.record_vehicle_invoice to authenticated;
grant execute on function file_mov.record_fastag_issuance to authenticated;
grant execute on function file_mov.acknowledge_fastag_handover to authenticated;
grant execute on function file_mov.record_road_tax_payment to authenticated;
grant execute on function file_mov.complete_accounts_clearance to authenticated;

alter table file_mov.accounts_records owner to filesdigi_commands;


-- ===== Migration: supabase/migrations/20261124000300_accessories_and_registration.sql =====
-- Migration: 20261124000300_accessories_and_registration.sql
-- Accessories Department Workflow (SRC-X01 to SRC-X08, SRC-H10, SRC-H11)
-- RTO Registration Completion (SRC-B06, SRC-H08)

-- 1. Table: accessories_records
create table if not exists file_mov.accessories_records (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references file_mov.bookings(id) on delete cascade,
  branch_id uuid not null references file_mov.branches(id) on delete cascade,

  -- Item checklist & stock check (SRC-X01, SRC-X02, SRC-X03)
  items jsonb not null default '[]'::jsonb,
  stock_status text not null default 'pending' check(stock_status in ('pending', 'full_stock', 'partial_stock')),

  -- Accessory Commercial Billing (SRC-X04, SRC-X05)
  bill_number text check(bill_number is null or length(bill_number) between 1 and 64),
  bill_date date,
  parts_amount numeric(12,2) default 0 check(parts_amount is null or parts_amount >= 0),
  labour_amount numeric(12,2) default 0 check(labour_amount is null or labour_amount >= 0),
  total_bill_amount numeric(12,2) default 0 check(total_bill_amount is null or total_bill_amount >= 0),
  bill_document_id uuid references file_mov.booking_documents(id) on delete set null,
  billed_by uuid references file_mov.staff(id),
  billed_at timestamptz,

  -- Profit / Loss & Margin Signature (SRC-X06)
  cost_amount numeric(12,2) default 0 check(cost_amount is null or cost_amount >= 0),
  profit_loss_amount numeric(12,2),
  margin_percentage numeric(5,2),
  margin_signed boolean not null default false,
  margin_signed_by uuid references file_mov.staff(id),
  margin_signed_at timestamptz,

  -- Payment & Handoff Tracking (SRC-X04, SRC-X07, SRC-X08)
  payment_status text not null default 'pending' check(payment_status in ('pending', 'collected', 'foc_scheme')),
  status text not null default 'pending' check(status in ('pending', 'in_progress', 'fitted', 'billed', 'submitted_so', 'forwarded_bo', 'completed')),
  so_collected_at timestamptz,
  so_collected_by uuid references file_mov.staff(id),
  bo_forwarded_at timestamptz,
  bo_forwarded_by uuid references file_mov.staff(id),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Add RTO Registration & Accessories Completion to bo_preparations
alter table file_mov.bo_preparations
  add column if not exists rto_registration_no text check(rto_registration_no is null or length(rto_registration_no) between 1 and 32),
  add column if not exists rto_registration_date date,
  add column if not exists rto_location text check(rto_location is null or length(rto_location) between 1 and 64),
  add column if not exists hsrp_status text not null default 'pending' check(hsrp_status in ('pending', 'received', 'fitted')),
  add column if not exists rc_status text not null default 'pending' check(rc_status in ('pending', 'generated', 'dispatched', 'received')),
  add column if not exists rto_completed_at timestamptz,
  add column if not exists rto_completed_by uuid references file_mov.staff(id),
  add column if not exists accessories_completed_at timestamptz,
  add column if not exists accessories_completed_by uuid references file_mov.staff(id);

-- 3. Update booking_documents check constraint to include accessories bill and RTO documents
alter table file_mov.booking_documents drop constraint if exists booking_documents_kind_check;
alter table file_mov.booking_documents add constraint booking_documents_kind_check
  check(kind in (
    'aadhaar',
    'pan',
    'form20',
    'disclaimer',
    'vahan_ack',
    'payment_receipt',
    'insurance_policy',
    'vehicle_invoice',
    'road_tax_receipt',
    'fastag_document',
    'accessories_bill',
    'rto_rc_copy'
  ));

-- 4. Update document locking to support Accessories & RTO documents
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='BO' and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'bo_review' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
          or (m.role in ('Cashier', 'Accessories'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role='Insurance' for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role='Accounts' for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_kind' using errcode='22023';
  end if;
  return b;
end $$;

-- 5. Document object insert policy
create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'bo_review' and m.role = 'BO' and d.kind in ('form20','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Accessories'))
        ))
        or (d.kind = 'insurance_policy' and m.role = 'Insurance' and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role = 'Accounts' and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
      )
  )
$$;

-- 6. Stored Procedures for Accessories & RTO Registration

-- 6A. record_accessories_work (SRC-X01, SRC-X02, SRC-X03)
create or replace function file_mov.record_accessories_work(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_items jsonb,
  p_stock_status text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accessories','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
    raise exception 'accessories_not_dispatched' using errcode='42501';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if p_stock_status is null or p_stock_status not in ('full_stock', 'partial_stock') then
    raise exception 'invalid_stock_status' using errcode='22023';
  end if;

  insert into file_mov.accessories_records(
    booking_id, branch_id, items, stock_status, status, updated_at
  ) values (
    b.id, v_branch, coalesce(p_items, '[]'::jsonb), p_stock_status,
    case when p_stock_status = 'full_stock' then 'fitted' else 'in_progress' end, now()
  )
  on conflict (booking_id) do update set
    items=excluded.items,
    stock_status=excluded.stock_status,
    status=case when accessories_records.status in ('billed','submitted_so','forwarded_bo','completed') then accessories_records.status
                when excluded.stock_status = 'full_stock' then 'fitted' else 'in_progress' end,
    updated_at=now();

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'accessories.work_recorded', b.id, b.revision,
    'Accessory preparation updated (Stock status: ' || p_stock_status || ')');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_accessories_work','booking',b.id), b.id);

  return b.id;
end $$;



-- 6B. record_accessories_bill (SRC-X05, SRC-X06)
create or replace function file_mov.record_accessories_bill(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_bill_number text,
  p_bill_date date,
  p_parts_amount numeric,
  p_labour_amount numeric,
  p_total_amount numeric,
  p_cost_amount numeric default 0,
  p_document_id uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
  v_profit numeric(12,2);
  v_margin numeric(5,2);
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accessories','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
    raise exception 'accessories_not_dispatched' using errcode='42501';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if p_bill_number is null or length(btrim(p_bill_number)) = 0 then
    raise exception 'missing_bill_number' using errcode='22023';
  end if;
  if p_bill_date is null then
    raise exception 'missing_bill_date' using errcode='22023';
  end if;
  if p_total_amount is null or p_total_amount < 0 then
    raise exception 'invalid_total_amount' using errcode='22023';
  end if;

  if p_document_id is not null then
    perform 1 from file_mov.booking_documents
      where id=p_document_id and booking_id=b.id and kind='accessories_bill' and status in ('ready','finalized');
    if not found then raise exception 'invalid_bill_document' using errcode='22023'; end if;
  end if;

  v_profit := p_total_amount - coalesce(p_cost_amount, 0);
  if p_total_amount > 0 then
    v_margin := round(((p_total_amount - coalesce(p_cost_amount, 0)) / p_total_amount) * 100, 2);
  else
    v_margin := 0;
  end if;

  insert into file_mov.accessories_records(
    booking_id, branch_id,
    bill_number, bill_date, parts_amount, labour_amount, total_bill_amount,
    bill_document_id, billed_by, billed_at,
    cost_amount, profit_loss_amount, margin_percentage,
    payment_status, status, updated_at
  ) values (
    b.id, v_branch,
    btrim(p_bill_number), p_bill_date, coalesce(p_parts_amount, 0), coalesce(p_labour_amount, 0), p_total_amount,
    p_document_id, auth.uid(), now(),
    coalesce(p_cost_amount, 0), v_profit, v_margin,
    'collected', 'billed', now()
  )
  on conflict (booking_id) do update set
    bill_number=excluded.bill_number,
    bill_date=excluded.bill_date,
    parts_amount=excluded.parts_amount,
    labour_amount=excluded.labour_amount,
    total_bill_amount=excluded.total_bill_amount,
    bill_document_id=coalesce(excluded.bill_document_id, accessories_records.bill_document_id),
    billed_by=auth.uid(),
    billed_at=now(),
    cost_amount=excluded.cost_amount,
    profit_loss_amount=excluded.profit_loss_amount,
    margin_percentage=excluded.margin_percentage,
    payment_status='collected',
    status=case when accessories_records.status in ('submitted_so','forwarded_bo','completed') then accessories_records.status else 'billed' end,
    updated_at=now();

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'accessories.bill_recorded', b.id, b.revision,
    'Accessory bill ' || btrim(p_bill_number) || ' recorded for Rs. ' || p_total_amount::text || ' (Margin: ' || v_margin::text || '%)');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_accessories_bill','booking',b.id,'bill',btrim(p_bill_number)), b.id);

  return b.id;
end $$;

-- 6C. sign_accessories_margin (SRC-X06)
create or replace function file_mov.sign_accessories_margin(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_rec file_mov.accessories_records;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accessories','SM','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into v_rec from file_mov.accessories_records where booking_id=b.id;
  if not found or v_rec.bill_number is null then
    raise exception 'bill_not_recorded' using errcode='22023';
  end if;

  update file_mov.accessories_records set
    margin_signed=true,
    margin_signed_by=auth.uid(),
    margin_signed_at=now(),
    updated_at=now()
  where booking_id=b.id;

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'accessories.margin_signed', b.id, b.revision,
    'Accessory profit/loss and margin details confirmed and signed prior to delivery');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','sign_accessories_margin','booking',b.id), b.id);

  return b.id;
end $$;

-- 6D. submit_accessories_to_bo (SRC-X07)
create or replace function file_mov.submit_accessories_to_bo(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_rec file_mov.accessories_records;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('SO','Admin') and (m.role='Admin' or m.team_id=b.team_id) for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into v_rec from file_mov.accessories_records where booking_id=b.id;
  if not found or v_rec.bill_number is null then
    raise exception 'bill_missing' using errcode='22023';
  end if;
  if not v_rec.margin_signed then
    raise exception 'margin_signature_required' using errcode='22023';
  end if;

  update file_mov.accessories_records set
    status='submitted_so',
    so_collected_at=now(),
    so_collected_by=auth.uid(),
    updated_at=now()
  where booking_id=b.id;

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'accessories.submitted_to_bo', b.id, b.revision,
    'SO collected accessory bills and handed over file to Back Office');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','submit_accessories_to_bo','booking',b.id), b.id);

  return b.id;
end $$;

-- 6E. forward_accessories_to_accounts (SRC-X08)
create or replace function file_mov.forward_accessories_to_accounts(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_rec file_mov.accessories_records;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('BO','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into v_rec from file_mov.accessories_records where booking_id=b.id;
  if not found or v_rec.status not in ('submitted_so', 'billed') then
    raise exception 'invalid_submission_state' using errcode='22023';
  end if;

  update file_mov.accessories_records set
    status='forwarded_bo',
    bo_forwarded_at=now(),
    bo_forwarded_by=auth.uid(),
    updated_at=now()
  where booking_id=b.id;

  update file_mov.bo_preparations set
    accessories_completed_at=now(),
    accessories_completed_by=auth.uid(),
    updated_at=now()
  where booking_id=b.id;

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'accessories.forwarded_to_accounts', b.id, b.revision,
    'Back Office forwarded accessory bills to Accounts for final review & closure');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','forward_accessories_to_accounts','booking',b.id), b.id);

  return b.id;
end $$;

-- 6F. record_rto_registration (SRC-B06, SRC-H08)
create or replace function file_mov.record_rto_registration(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_registration_no text,
  p_registration_date date,
  p_location text,
  p_hsrp_status text default 'fitted',
  p_rc_status text default 'generated'
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('BO','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Road tax must be paid before RTO registration (SRC-H08)
  if not exists (select 1 from file_mov.accounts_records ar where ar.booking_id=b.id and ar.road_tax_receipt_no is not null) then
    raise exception 'road_tax_required_for_rto' using errcode='22023';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  if p_registration_no is null or length(btrim(p_registration_no)) = 0 then
    raise exception 'missing_registration_no' using errcode='22023';
  end if;

  update file_mov.bo_preparations set
    rto_registration_no=btrim(p_registration_no),
    rto_registration_date=coalesce(p_registration_date, current_date),
    rto_location=btrim(p_location),
    hsrp_status=coalesce(p_hsrp_status, 'fitted'),
    rc_status=coalesce(p_rc_status, 'generated'),
    rto_completed_at=now(),
    rto_completed_by=auth.uid(),
    updated_at=now()
  where booking_id=b.id;

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'rto.registration_recorded', b.id, b.revision,
    'Official RTO registration number recorded: ' || btrim(p_registration_no) || ' (HSRP: ' || coalesce(p_hsrp_status,'fitted') || ')');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_rto_registration','booking',b.id,'reg',btrim(p_registration_no)), b.id);

  return b.id;
end $$;

-- 7. RLS Policies on accessories_records
alter table file_mov.accessories_records enable row level security;
drop policy if exists accessories_records_read on file_mov.accessories_records;

create policy accessories_records_read on file_mov.accessories_records for select to authenticated using(
  exists(
    select 1 from file_mov.memberships m
    join file_mov.bookings b on b.id = accessories_records.booking_id
    where m.branch_id = accessories_records.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and (
        m.role in ('Accessories','BO','SM','Accounts','Cashier','Admin')
        or (m.role in ('SO','TL') and b.team_id = m.team_id)
      )
  )
);

grant select on file_mov.accessories_records to authenticated;
grant execute on function file_mov.record_accessories_work to authenticated;
grant execute on function file_mov.record_accessories_bill to authenticated;
grant execute on function file_mov.sign_accessories_margin to authenticated;
grant execute on function file_mov.submit_accessories_to_bo to authenticated;
grant execute on function file_mov.forward_accessories_to_accounts to authenticated;
grant execute on function file_mov.record_rto_registration to authenticated;

alter table file_mov.accessories_records owner to filesdigi_commands;


-- ===== Migration: supabase/migrations/20261124000400_delivery_and_archive.sql =====
-- Migration: 20261124000400_delivery_and_archive.sql
-- Accounts Financial Closure (SRC-X09)
-- Security Gate Pass & Vehicle Delivery (SRC-X10, SRC-T07, R-15)
-- Physical File Return to Accounts & Final Archive Storage (SRC-A07, SRC-T07, R-15)

-- 1. Table: delivery_records
create table if not exists file_mov.delivery_records (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references file_mov.bookings(id) on delete cascade,
  branch_id uuid not null references file_mov.branches(id) on delete cascade,

  -- Financial Closure by Accounts (SRC-X09)
  financial_closure_at timestamptz,
  financial_closure_by uuid references file_mov.staff(id),
  financial_closure_notes text,

  -- Gate Pass Issuance by Security (SRC-X10, SRC-T07)
  gate_pass_no text check(gate_pass_no is null or length(gate_pass_no) between 1 and 64),
  gate_pass_issued_at timestamptz,
  gate_pass_issued_by uuid references file_mov.staff(id),
  security_officer_name text,
  odometer_reading integer check(odometer_reading is null or odometer_reading >= 0),
  gate_pass_document_id uuid references file_mov.booking_documents(id) on delete set null,

  -- Actual Physical Delivery Handover (R-15, Q-10 - distinct fact from gate pass)
  delivered_at timestamptz,
  delivered_by uuid references file_mov.staff(id),
  recipient_name text,
  recipient_relationship text,
  keys_handed_over boolean not null default false,
  delivery_document_id uuid references file_mov.booking_documents(id) on delete set null,
  delivery_notes text,

  -- Physical File Return to Accounts (SRC-T07)
  security_file_returned_at timestamptz,
  security_file_returned_by uuid references file_mov.staff(id),

  -- Final Archive Storage by Accounts (SRC-A07, R-15)
  archived_at timestamptz,
  archived_by uuid references file_mov.staff(id),
  archive_location text check(archive_location is null or length(archive_location) between 1 and 128),
  archive_physical_audit jsonb not null default '{}'::jsonb,

  -- Workflow lifecycle stage
  status text not null default 'pending' check(status in ('pending', 'financial_closed', 'gate_pass_issued', 'delivered', 'file_returned', 'archived')),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Expand bookings_state_check to permit 'archived'
alter table file_mov.bookings drop constraint if exists bookings_state_check;
alter table file_mov.bookings add constraint bookings_state_check
  check(state in ('draft', 'tl_review', 'sm_review', 'allocated', 'bo_review', 'archived'));

-- 3. Expand booking_documents_kind_check to include gate_pass and delivery_acknowledgment
alter table file_mov.booking_documents drop constraint if exists booking_documents_kind_check;
alter table file_mov.booking_documents add constraint booking_documents_kind_check
  check(kind in (
    'aadhaar',
    'pan',
    'form20',
    'disclaimer',
    'vahan_ack',
    'payment_receipt',
    'insurance_policy',
    'vehicle_invoice',
    'road_tax_receipt',
    'fastag_document',
    'accessories_bill',
    'rto_rc_copy',
    'gate_pass',
    'delivery_acknowledgment'
  ));

-- 4. Update document locking to support Gate Pass & Delivery documents
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_kind in ('aadhaar','pan') then
    if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind in ('form20','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO','Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'bo_review' then raise exception 'forbidden' using errcode='42501'; end if;

  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active
        and (
          (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
          or (m.role in ('Cashier', 'Accessories', 'Admin'))
        ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'insurance_policy' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Insurance','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null) then
      raise exception 'insurance_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind in ('vehicle_invoice','road_tax_receipt','fastag_document') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accounts','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null) then
      raise exception 'accounts_not_dispatched' using errcode='42501';
    end if;
    if p_kind = 'vehicle_invoice' then
      if not exists (select 1 from file_mov.insurance_policies ip where ip.booking_id=b.id and ip.status='issued') then
        raise exception 'Rule D-16 violation: Motor insurance policy must be issued before attaching vehicle commercial invoice' using errcode='22023';
      end if;
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'accessories_bill' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Accessories','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null) then
      raise exception 'accessories_not_dispatched' using errcode='42501';
    end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'gate_pass' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  elsif p_kind = 'delivery_acknowledgment' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and m.role in ('SO','BO','Security','Admin') for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;

  else
    raise exception 'invalid_kind' using errcode='22023';
  end if;
  return b;
end $$;

-- 5. Document object insert policy
create or replace function file_mov_private.document_object_insert(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from file_mov.booking_documents d
    join file_mov.bookings b on b.id = d.booking_id
    join file_mov.memberships m on m.branch_id = b.branch_id and m.staff_id = auth.uid() and m.active
    where d.id::text = p_name and d.status = 'pending' and d.uploaded_by = auth.uid()
      and (
        (b.state = 'draft' and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id and d.kind in ('aadhaar','pan'))
        or (b.state = 'bo_review' and m.role in ('BO','Admin') and d.kind in ('form20','disclaimer','vahan_ack','rto_rc_copy'))
        or (d.kind = 'payment_receipt' and (
          (b.state in ('draft', 'allocated') and b.so_id = auth.uid() and m.role = 'SO' and m.team_id = b.team_id)
          or (m.role in ('Cashier', 'Accessories', 'Admin'))
        ))
        or (d.kind = 'insurance_policy' and m.role in ('Insurance','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.insurance_dispatched_at is not null
        ))
        or (d.kind in ('vehicle_invoice','road_tax_receipt','fastag_document') and m.role in ('Accounts','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_dispatched_at is not null
        ))
        or (d.kind = 'accessories_bill' and m.role in ('Accessories','Admin') and exists (
          select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accessories_dispatched_at is not null
        ))
        or (d.kind = 'gate_pass' and m.role in ('Security','Admin'))
        or (d.kind = 'delivery_acknowledgment' and m.role in ('SO','BO','Security','Admin'))
      )
  )
$$;

-- 6. Stored Procedures

-- 6A. record_financial_closure (SRC-X09)
create or replace function file_mov.record_financial_closure(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Prerequisite: Accounts clearance must be completed
  if not exists (select 1 from file_mov.bo_preparations prep where prep.booking_id=b.id and prep.accounts_completed_at is not null) then
    raise exception 'accounts_clearance_required' using errcode='22023';
  end if;

  -- Prerequisite: If accessories record exists, it must have margin signed
  if exists (select 1 from file_mov.accessories_records ar where ar.booking_id=b.id and ar.bill_number is not null and not ar.margin_signed) then
    raise exception 'accessories_margin_sign_required' using errcode='22023';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  insert into file_mov.delivery_records(
    booking_id, branch_id, financial_closure_at, financial_closure_by, financial_closure_notes, status, updated_at
  ) values (
    b.id, v_branch, now(), auth.uid(), btrim(p_notes), 'financial_closed', now()
  )
  on conflict (booking_id) do update set
    financial_closure_at=now(),
    financial_closure_by=auth.uid(),
    financial_closure_notes=coalesce(btrim(p_notes), delivery_records.financial_closure_notes),
    status=case when delivery_records.status in ('gate_pass_issued','delivered','file_returned','archived') then delivery_records.status else 'financial_closed' end,
    updated_at=now();

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'accounts.financial_closure', b.id, b.revision,
    'Accounts verified all commercial invoices, accessory bills, and customer payments; file cleared for showroom delivery release');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_financial_closure','booking',b.id), b.id);

  return b.id;
end $$;

-- 6B. issue_gate_pass (SRC-X10, SRC-T07, R-15)
create or replace function file_mov.issue_gate_pass(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_gate_pass_no text,
  p_officer_name text,
  p_odometer integer,
  p_document_id uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Security','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Prerequisite: Financial closure required before Security releases vehicle
  if not exists (select 1 from file_mov.delivery_records dr where dr.booking_id=b.id and dr.financial_closure_at is not null) then
    raise exception 'financial_closure_required_for_gate_pass' using errcode='22023';
  end if;

  if p_gate_pass_no is null or length(btrim(p_gate_pass_no)) = 0 then
    raise exception 'missing_gate_pass_no' using errcode='22023';
  end if;

  if p_document_id is not null then
    perform 1 from file_mov.booking_documents
      where id=p_document_id and booking_id=b.id and kind='gate_pass' and status in ('ready','finalized');
    if not found then raise exception 'invalid_gate_pass_document' using errcode='22023'; end if;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update file_mov.delivery_records set
    gate_pass_no=btrim(p_gate_pass_no),
    gate_pass_issued_at=now(),
    gate_pass_issued_by=auth.uid(),
    security_officer_name=btrim(p_officer_name),
    odometer_reading=coalesce(p_odometer, 15),
    gate_pass_document_id=coalesce(p_document_id, delivery_records.gate_pass_document_id),
    status=case when delivery_records.status in ('delivered','file_returned','archived') then delivery_records.status else 'gate_pass_issued' end,
    updated_at=now()
  where booking_id=b.id;

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'security.gate_pass_issued', b.id, b.revision,
    'Showroom security gate pass #' || btrim(p_gate_pass_no) || ' issued for vehicle release (Odometer: ' || coalesce(p_odometer, 15)::text || ' km)');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','issue_gate_pass','booking',b.id,'pass',btrim(p_gate_pass_no)), b.id);

  return b.id;
end $$;

-- 6C. record_vehicle_delivery (R-15, Q-10 - actual handover to customer)
create or replace function file_mov.record_vehicle_delivery(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_recipient_name text,
  p_relationship text default 'Self',
  p_keys_handed_over boolean default true,
  p_notes text default null,
  p_document_id uuid default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('SO','BO','Security','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Gate pass must precede actual showroom delivery release
  if not exists (select 1 from file_mov.delivery_records dr where dr.booking_id=b.id and dr.gate_pass_issued_at is not null) then
    raise exception 'gate_pass_required_before_delivery' using errcode='22023';
  end if;

  if p_recipient_name is null or length(btrim(p_recipient_name)) = 0 then
    raise exception 'missing_recipient_name' using errcode='22023';
  end if;

  if p_document_id is not null then
    perform 1 from file_mov.booking_documents
      where id=p_document_id and booking_id=b.id and kind='delivery_acknowledgment' and status in ('ready','finalized');
    if not found then raise exception 'invalid_delivery_document' using errcode='22023'; end if;
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update file_mov.delivery_records set
    delivered_at=now(),
    delivered_by=auth.uid(),
    recipient_name=btrim(p_recipient_name),
    recipient_relationship=coalesce(btrim(p_relationship), 'Self'),
    keys_handed_over=coalesce(p_keys_handed_over, true),
    delivery_document_id=coalesce(p_document_id, delivery_records.delivery_document_id),
    delivery_notes=btrim(p_notes),
    status=case when delivery_records.status in ('file_returned','archived') then delivery_records.status else 'delivered' end,
    updated_at=now()
  where booking_id=b.id;

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'delivery.vehicle_delivered', b.id, b.revision,
    'Vehicle handed over to customer (' || btrim(p_recipient_name) || '); keys and delivery kit presented');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_vehicle_delivery','booking',b.id,'recipient',btrim(p_recipient_name)), b.id);

  return b.id;
end $$;

-- 6D. return_file_to_accounts (SRC-T07: Security returns physical customer file back to Accounts)
create or replace function file_mov.return_file_to_accounts(
  p_operation uuid,
  p_booking uuid,
  p_revision integer
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Security','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if not exists (select 1 from file_mov.delivery_records dr where dr.booking_id=b.id and dr.gate_pass_issued_at is not null) then
    raise exception 'gate_pass_not_issued' using errcode='22023';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update file_mov.delivery_records set
    security_file_returned_at=now(),
    security_file_returned_by=auth.uid(),
    status=case when delivery_records.status = 'archived' then 'archived' else 'file_returned' end,
    updated_at=now()
  where booking_id=b.id;

  update file_mov.bookings set revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'security.file_returned_to_accounts', b.id, b.revision,
    'Physical customer file returned by Security back to Accounts for final audit & record archiving');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','return_file_to_accounts','booking',b.id), b.id);

  return b.id;
end $$;

-- 6E. record_final_archive (SRC-A07, R-15: Accounts audits physical originals and archives file)
create or replace function file_mov.record_final_archive(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_location text,
  p_physical_audit jsonb default '{}'::jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  v_branch uuid;
begin
  if p_operation is null then raise exception 'missing_operation' using errcode='22023'; end if;
  if exists (select 1 from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation) then
    select result into b.id from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
    return b.id;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  v_branch := b.branch_id;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=v_branch and m.active and s.active
      and m.role in ('Accounts','Admin') for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  -- Prerequisite: Security must have returned the file back to Accounts
  if not exists (select 1 from file_mov.delivery_records dr where dr.booking_id=b.id and dr.security_file_returned_at is not null) then
    raise exception 'file_must_be_returned_from_security_first' using errcode='22023';
  end if;

  if p_location is null or length(btrim(p_location)) = 0 then
    raise exception 'missing_archive_location' using errcode='22023';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision <> p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update file_mov.delivery_records set
    archived_at=now(),
    archived_by=auth.uid(),
    archive_location=btrim(p_location),
    archive_physical_audit=coalesce(p_physical_audit, '{}'::jsonb),
    status='archived',
    updated_at=now()
  where booking_id=b.id;

  -- Booking reaches full lifecycle completion ('archived')
  update file_mov.bookings set
    state='archived',
    revision=revision+1,
    updated_at=now()
  where id=b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
  values(v_branch, auth.uid(), 'accounts.file_archived', b.id, b.revision,
    'Customer file audit verified; physical folder archived at location: ' || btrim(p_location));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, jsonb_build_object('cmd','record_final_archive','booking',b.id,'loc',btrim(p_location)), b.id);

  return b.id;
end $$;

-- 7. Scope and Read Permissions: Include Admin and Security after sales review
create or replace function file_mov_private.can_read_booking_id(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from file_mov.bookings b
    where b.id=p_booking and (
      file_mov_private.can_read_booking(b.branch_id,b.team_id,b.so_id)
      or (
        b.state not in ('draft','tl_review','sm_review') and exists(
          select 1 from file_mov.memberships m where m.staff_id=auth.uid() and m.active and m.branch_id=b.branch_id and (
            m.role in ('Admin','BO')
            or (m.role='Insurance' and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.insurance_dispatched_at is not null))
            or (m.role in ('Accounts','Cashier') and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.accounts_dispatched_at is not null))
            or (m.role='Accessories' and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.accessories_dispatched_at is not null))
            or (m.role='Security' and (
              exists(select 1 from file_mov.delivery_records d where d.booking_id=b.id and d.financial_closure_at is not null)
              or b.state in ('bo_review', 'archived')
            ))
          )
        )
      )
    )
  )
$$;

-- 8. RLS on accessories_records and delivery_records
drop policy if exists accessories_records_read on file_mov.accessories_records;
create policy accessories_records_read on file_mov.accessories_records for select to authenticated using(
  exists(
    select 1 from file_mov.memberships m
    where m.branch_id = accessories_records.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and (
        m.role in ('Accessories','BO','SM','Accounts','Cashier','Admin','Security')
        or exists (select 1 from file_mov.bookings b where b.id = accessories_records.booking_id and b.team_id = m.team_id)
      )
  )
);

alter table file_mov.delivery_records enable row level security;
drop policy if exists delivery_records_read on file_mov.delivery_records;

create policy delivery_records_read on file_mov.delivery_records for select to authenticated using(
  exists(
    select 1 from file_mov.memberships m
    where m.branch_id = delivery_records.branch_id
      and m.staff_id = auth.uid()
      and m.active
      and (
        m.role in ('Security','Accounts','Cashier','BO','SM','Admin','Accessories')
        or exists (select 1 from file_mov.bookings b where b.id = delivery_records.booking_id and b.team_id = m.team_id)
      )
  )
);

grant select on file_mov.delivery_records to authenticated;
grant execute on function file_mov.record_financial_closure to authenticated;
grant execute on function file_mov.issue_gate_pass to authenticated;
grant execute on function file_mov.record_vehicle_delivery to authenticated;
grant execute on function file_mov.return_file_to_accounts to authenticated;
grant execute on function file_mov.record_final_archive to authenticated;

-- 9. Public Gate Pass Verification (Zero-Login phone camera scan)
create or replace function file_mov.verify_public_gate_pass(p_booking_id uuid)
returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  dr file_mov.delivery_records;
  bp file_mov.bo_preparations;
  sub file_mov.sales_submissions;
begin
  select * into dr from file_mov.delivery_records where booking_id=p_booking_id;
  if not found or dr.gate_pass_issued_at is null then
    return jsonb_build_object('valid', false, 'reason', 'gate_pass_not_found');
  end if;

  select * into b from file_mov.bookings where id=p_booking_id;
  select * into bp from file_mov.bo_preparations where booking_id=p_booking_id;
  select * into sub from file_mov.sales_submissions where booking_id=p_booking_id;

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

grant execute on function file_mov.verify_public_gate_pass to anon, authenticated;

alter table file_mov.delivery_records owner to filesdigi_commands;


-- ===== Migration: supabase/migrations/20261124000500_soft_delete_booking.sql =====
-- Soft deletion for bookings (append-only database compliance)
alter table file_mov.bookings
  add column if not exists deleted_at timestamptz default null,
  add column if not exists deleted_by uuid references file_mov.staff(id) default null,
  add column if not exists deleted_reason text default null;

create index if not exists bookings_active_idx on file_mov.bookings(branch_id, team_id, updated_at desc)
  where deleted_at is null;

create or replace function file_mov.soft_delete_booking(
  p_booking_id uuid,
  p_reason text default 'Removed from active workspace'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b record;
  caller_id uuid;
begin
  caller_id := auth.uid();
  if caller_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select * into b from file_mov.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  -- Verify caller has access to the booking
  if not file_mov_private.can_read_booking_id(p_booking_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;

  -- Idempotent check
  if b.deleted_at is not null then
    return jsonb_build_object('success', true, 'booking_id', p_booking_id, 'message', 'Already removed');
  end if;

  -- Mark soft deleted (row is never dropped)
  update file_mov.bookings
  set deleted_at = now(),
      deleted_by = caller_id,
      deleted_reason = coalesce(p_reason, 'Removed from active workspace')
  where id = p_booking_id;

  -- Insert immutable audit record
  insert into file_mov.audit_events (
    branch_id,
    actor_id,
    action,
    target_id,
    revision,
    reason,
    occurred_at
  ) values (
    b.branch_id,
    caller_id,
    'booking_soft_deleted',
    p_booking_id,
    b.revision,
    coalesce(p_reason, 'Removed from active workspace'),
    now()
  );

  return jsonb_build_object(
    'success', true,
    'booking_id', p_booking_id,
    'message', 'Booking removed from active application view'
  );
end;
$$;

grant execute on function file_mov.soft_delete_booking(uuid, text) to authenticated;


-- ===== Migration: supabase/migrations/20261127000100_cashier_booking_read.sql =====
-- Allow Cashier in the booking branch to read booking metadata (for customer name, booking number, vehicle)
create or replace function file_mov_private.can_read_booking_id(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from file_mov.bookings b
    where b.id=p_booking and (
      file_mov_private.can_read_booking(b.branch_id,b.team_id,b.so_id)
      or exists(
        select 1 from file_mov.memberships m where m.staff_id=auth.uid() and m.active and m.branch_id=b.branch_id and m.role in ('Admin','BO','Cashier')
      )
      or (
        b.state not in ('draft','tl_review','sm_review') and exists(
          select 1 from file_mov.memberships m where m.staff_id=auth.uid() and m.active and m.branch_id=b.branch_id and (
            m.role in ('Admin','BO')
            or (m.role='Insurance' and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.insurance_dispatched_at is not null))
            or (m.role in ('Accounts','Cashier') and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.accounts_dispatched_at is not null))
            or (m.role='Accessories' and exists(select 1 from file_mov.bo_preparations p where p.booking_id=b.id and p.accessories_dispatched_at is not null))
            or (m.role='Security' and (
              exists(select 1 from file_mov.delivery_records d where d.booking_id=b.id and d.financial_closure_at is not null)
              or b.state in ('bo_review', 'archived')
            ))
          )
        )
      )
    )
  )
$$;


-- ===== Migration: supabase/migrations/20261127000200_sm_sign_and_allocate.sql =====
-- Combined SM Digital Signature & Vehicle Allocation
-- When Sales Manager allocates a vehicle (VIN / Chassis number),
-- this simultaneously records the SM digital signature timestamp,
-- signer identity, updates sales_submissions with both allocation and approval,
-- and stamps booking data with sm_signed_at and sm_signer_name.

create or replace function file_mov.allocate_vehicle_sm(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_allocation_ref text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  handoff file_mov.sales_submissions;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  alloc text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  alloc := nullif(btrim(p_allocation_ref),'');
  if alloc is null or length(alloc) > 100 then raise exception 'allocation_ref_required' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object('command','allocate_vehicle_sm','booking',p_booking,'revision',p_revision,'allocation',alloc);

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='SM' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state <> 'sm_review' then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  select * into handoff from file_mov.sales_submissions where booking_id=b.id for update;
  if not found or handoff.tl_approved_at is null then raise exception 'tl_approval_required' using errcode='22023'; end if;

  select display_name into actor_name from file_mov.staff where id=auth.uid();

  update file_mov.bookings set
    state='allocated',
    revision=revision+1,
    updated_at=now(),
    data = jsonb_set(
      jsonb_set(
        jsonb_set(coalesce(data, '{}'::jsonb), '{sm_signed_at}', to_jsonb(now()::text)),
        '{sm_signer_name}', to_jsonb(actor_name)
      ),
      '{sm_signature_type}', '"digital_verified_stamp"'
    )
  where id=b.id returning * into b;

  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  update file_mov.sales_submissions set
    allocation_ref = alloc,
    allocated_at = now(),
    allocated_by = auth.uid(),
    allocator_name = actor_name,
    sm_approved_at = coalesce(sm_approved_at, now()),
    sm_approved_by = coalesce(sm_approved_by, auth.uid()),
    sm_approver_name = coalesce(sm_approver_name, actor_name)
  where booking_id = b.id;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'booking.vehicle_allocated', b.id, b.revision, alloc);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end;
$$;

alter function file_mov.allocate_vehicle_sm(uuid, uuid, integer, text) owner to filesdigi_commands;
revoke all on function file_mov.allocate_vehicle_sm(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.allocate_vehicle_sm(uuid, uuid, integer, text) to authenticated;


-- ===== Migration: supabase/migrations/20261130000100_bo_dispatch_gates.sql =====
-- Migration: 20261130000100_bo_dispatch_gates.sql
-- Enforces Back Office departmental handover unlocking sequence:
-- 1. Insurance dispatch requires BO preparation complete (PDI passed, VAHAN entered).
-- 2. Accounts dispatch strictly requires insurance completion (Rule D-16: insurance precedes invoicing).
-- 3. Accessories dispatch requires accounts dispatch.
-- Also ensures BO actions can be performed when booking is allocated or in bo_review, transitioning to bo_review.

-- 1. Document locking for BO in allocated or bo_review
create or replace function file_mov_private.lock_booking_for_document(p_booking uuid, p_kind text) returns file_mov.bookings
language plpgsql security definer set search_path='' as $$
declare b file_mov.bookings;
begin
  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  if p_kind in ('aadhaar','pan') then
    if not file_mov_private.can_edit_booking(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role='SO' and m.branch_id=b.branch_id and m.team_id=b.team_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state<>'draft' then raise exception 'forbidden' using errcode='42501'; end if;
  elsif p_kind in ('form20','disclaimer','vahan_ack','rto_rc_copy') then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.role in ('BO', 'Admin') and m.branch_id=b.branch_id and m.active and s.active for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
    if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  elsif p_kind = 'payment_receipt' then
    perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
      where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.active and s.active and (
        (m.role='SO' and m.team_id=b.team_id and b.so_id=auth.uid() and b.state in ('draft', 'allocated'))
        or m.role='Cashier'
      ) for share of m,s;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    select * into b from file_mov.bookings where id=p_booking for update;
  else
    raise exception 'invalid_document_kind' using errcode='22023';
  end if;
  return b;
end $$;

-- 2. record_bo_pdi
create or replace function file_mov.record_bo_pdi(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_status text,
  p_inspector text,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_status text;
  v_inspector text;
  v_notes text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_status := btrim(lower(coalesce(p_status, '')));
  if v_status not in ('passed', 'rework', 'pending') then raise exception 'invalid_pdi_status' using errcode='22023'; end if;
  v_inspector := btrim(coalesce(p_inspector, ''));
  if length(v_inspector) < 2 or length(v_inspector) > 100 then raise exception 'inspector_name_required' using errcode='22023'; end if;
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');
  if length(coalesce(v_notes, '')) > 1000 then raise exception 'notes_too_long' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_bo_pdi',
    'booking', p_booking,
    'revision', p_revision,
    'status', v_status,
    'inspector', v_inspector,
    'notes', v_notes
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.bo_preparations(booking_id, branch_id, pdi_status, pdi_completed_by, pdi_completed_at, pdi_inspector_name, pdi_notes, updated_at)
    values(b.id, b.branch_id, v_status, auth.uid(), now(), v_inspector, v_notes, now())
  on conflict (booking_id) do update set
    pdi_status=excluded.pdi_status,
    pdi_completed_by=excluded.pdi_completed_by,
    pdi_completed_at=excluded.pdi_completed_at,
    pdi_inspector_name=excluded.pdi_inspector_name,
    pdi_notes=excluded.pdi_notes,
    updated_at=now();

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.pdi_recorded', b.id, b.revision, v_status);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 3. record_bo_vahan_and_statutory
create or replace function file_mov.record_bo_vahan_and_statutory(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_vahan_app_no text default null,
  p_form20_signed boolean default false,
  p_disclaimer_signed boolean default false
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_vahan text;
  v_f20 boolean;
  v_disc boolean;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_vahan := nullif(btrim(coalesce(p_vahan_app_no, '')), '');
  if v_vahan is not null and (length(v_vahan) < 3 or length(v_vahan) > 100) then
    raise exception 'invalid_vahan_app_no' using errcode='22023';
  end if;
  v_f20 := coalesce(p_form20_signed, false);
  v_disc := coalesce(p_disclaimer_signed, false);

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_bo_vahan_and_statutory',
    'booking', p_booking,
    'revision', p_revision,
    'vahan_app_no', v_vahan,
    'form20_signed', v_f20,
    'disclaimer_signed', v_disc
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  insert into file_mov.bo_preparations(
    booking_id, branch_id, vahan_app_no, vahan_entered_by, vahan_entered_at,
    form20_signed, disclaimer_signed, documents_completed_by, documents_completed_at, updated_at
  ) values (
    b.id, b.branch_id, v_vahan, auth.uid(), now(),
    v_f20, v_disc, auth.uid(), now(), now()
  )
  on conflict (booking_id) do update set
    vahan_app_no=coalesce(excluded.vahan_app_no, bo_preparations.vahan_app_no),
    vahan_entered_by=case when excluded.vahan_app_no is not null then excluded.vahan_entered_by else bo_preparations.vahan_entered_by end,
    vahan_entered_at=case when excluded.vahan_app_no is not null then excluded.vahan_entered_at else bo_preparations.vahan_entered_at end,
    form20_signed=excluded.form20_signed,
    disclaimer_signed=excluded.disclaimer_signed,
    documents_completed_by=auth.uid(),
    documents_completed_at=now(),
    updated_at=now();

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.vahan_and_statutory_recorded', b.id, b.revision, coalesce(v_vahan, ''));

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

-- 4. dispatch_bo_department
create or replace function file_mov.dispatch_bo_department(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_target_dept text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_dept text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_dept := btrim(lower(coalesce(p_target_dept, '')));
  if v_dept not in ('insurance', 'accounts', 'accessories') then
    raise exception 'invalid_target_department' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'dispatch_bo_department',
    'booking', p_booking,
    'revision', p_revision,
    'target_dept', v_dept
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;

  if v_dept = 'insurance' then
    if prep.insurance_dispatched_at is not null then return b.id; end if;
    if prep.pdi_status is distinct from 'passed' then
      raise exception 'pdi_passed_required_for_insurance' using errcode='22023';
    end if;
    if nullif(btrim(coalesce(prep.vahan_app_no, '')), '') is null then
      raise exception 'vahan_entry_required_for_insurance' using errcode='22023';
    end if;
    update file_mov.bo_preparations set insurance_dispatched_at=now(), insurance_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accounts' then
    if prep.accounts_dispatched_at is not null then return b.id; end if;
    if prep.insurance_dispatched_at is null then
      raise exception 'insurance_dispatch_required_before_accounts' using errcode='22023';
    end if;
    if prep.insurance_completed_at is null then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
    end if;
    update file_mov.bo_preparations set accounts_dispatched_at=now(), accounts_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accessories' then
    if prep.accessories_dispatched_at is not null then return b.id; end if;
    update file_mov.bo_preparations set accessories_dispatched_at=now(), accessories_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;
  end if;

  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.dispatched_' || v_dept, b.id, b.revision, v_dept);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.record_bo_pdi(uuid, uuid, integer, text, text, text) owner to filesdigi_commands;
grant execute on function file_mov.record_bo_pdi(uuid, uuid, integer, text, text, text) to authenticated;

alter function file_mov.record_bo_vahan_and_statutory(uuid, uuid, integer, text, boolean, boolean) owner to filesdigi_commands;
grant execute on function file_mov.record_bo_vahan_and_statutory(uuid, uuid, integer, text, boolean, boolean) to authenticated;

alter function file_mov.dispatch_bo_department(uuid, uuid, integer, text) owner to filesdigi_commands;
revoke all on function file_mov.dispatch_bo_department(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.dispatch_bo_department(uuid, uuid, integer, text) to authenticated;



-- Storage bucket setup for booking documents
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('booking-documents', 'booking-documents', false, 52428800, null)
on conflict (id) do nothing;

drop policy if exists "Allow authenticated read booking-documents" on storage.objects;
create policy "Allow authenticated read booking-documents"
on storage.objects for select to authenticated
using (bucket_id = 'booking-documents');

drop policy if exists "Allow authenticated insert booking-documents" on storage.objects;
create policy "Allow authenticated insert booking-documents"
on storage.objects for insert to authenticated
with check (bucket_id = 'booking-documents');

drop policy if exists "Allow authenticated update booking-documents" on storage.objects;
create policy "Allow authenticated update booking-documents"
on storage.objects for update to authenticated
using (bucket_id = 'booking-documents');


-- ===== Seed Branches =====
-- Public location names verified against https://www.nippontoyota.co.in/contact on 2026-11-10.
-- Catalog only: no dummy identities or invented teams. Scope assignments are explicit.
insert into file_mov.branches(id, name) values
('b1000000-0000-0000-0000-000000000001', 'Kalamassery (Showroom & Service Centre)'),
('b1000000-0000-0000-0000-000000000002', 'Nettoor (Showroom & Service Centre)'),
('b1000000-0000-0000-0000-000000000003', 'Thiruvananthapuram (Showroom & Service Centre)'),
('b1000000-0000-0000-0000-000000000004', 'Thiruvananthapuram (Service Centre)'),
('b1000000-0000-0000-0000-000000000005', 'Thiruvananthapuram (Showroom)'),
('b1000000-0000-0000-0000-000000000006', 'Thiruvananthapuram (Service & Body & Paint)'),
('b1000000-0000-0000-0000-000000000007', 'Thrissur (Showroom & Service Centre)'),
('b1000000-0000-0000-0000-000000000008', 'Nadathara (Service Centre)'),
('b1000000-0000-0000-0000-000000000009', 'Arthat (Service Centre)'),
('b1000000-0000-0000-0000-000000000010', 'Kottayam (Showroom & Service Centre)'),
('b1000000-0000-0000-0000-000000000011', 'Kottayam (Service Centre)'),
('b1000000-0000-0000-0000-000000000012', 'Kottayam (Showroom)'),
('b1000000-0000-0000-0000-000000000013', 'Kollam (Showroom & Service Centre)'),
('b1000000-0000-0000-0000-000000000014', 'Kollam (Service Centre)'),
('b1000000-0000-0000-0000-000000000015', 'Thiruvalla (Showroom & Service Centre)'),
('b1000000-0000-0000-0000-000000000016', 'Irinjalkuda (Showroom & Service Centre)'),
('b1000000-0000-0000-0000-000000000017', 'Muvattupuzha (Showroom & Service Centre)'),
('b1000000-0000-0000-0000-000000000018', 'Kayamkullam (Showroom & Service Centre)'),
('b1000000-0000-0000-0000-000000000019', 'Pathanamthitta (Showroom & Service Centre)'),
('b1000000-0000-0000-0000-000000000020', 'Ernakulam (Service Centre)')
on conflict (id) do update set name=excluded.name;



-- ===== Demo Staff Logins (Password: test) =====
do $$
declare
  v_role text;
  v_id uuid;
  v_branch uuid := 'b1000000-0000-0000-0000-000000000001'; -- Kalamassery
  v_team uuid := gen_random_uuid();
  v_email text;
  v_name text;
begin
  -- Ensure a default sales team exists
  insert into file_mov.teams(id, branch_id, name)
  values(v_team, v_branch, 'Sales Team Alpha')
  on conflict do nothing;

  -- Create roles and staff
  for v_role, v_email, v_name in values
    ('SO', 'so@test.com', 'Sales Officer'),
    ('TL', 'tl@test.com', 'Team Leader'),
    ('SM', 'sm@test.com', 'Sales Manager'),
    ('BO', 'bo@test.com', 'Back Office'),
    ('Insurance', 'ins@test.com', 'Insurance'),
    ('Accounts', 'acc@test.com', 'Accounts'),
    ('Finance', 'fin@test.com', 'Finance Officer'),
    ('Cashier', 'cashier@test.com', 'Cashier'),
    ('Accessories', 'accessories@test.com', 'Accessories'),
    ('Security', 'security@test.com', 'Security'),
    ('Admin', 'admin@test.com', 'Administrator')
  loop
    -- Check if user already exists in auth.users
    select id into v_id from auth.users where email = v_email;
    if v_id is null then
      v_id := gen_random_uuid();
      insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token,
        email_change, email_change_token_new, recovery_token
      ) values (
        '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
        v_email, extensions.crypt('test', extensions.gen_salt('bf')), now(),
        '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
      );
      insert into auth.identities (
        id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
      ) values (
        gen_random_uuid(), v_id, v_id::text, jsonb_build_object('sub', v_id, 'email', v_email), 'email', now(), now(), now()
      );
    end if;

    -- Staff profile
    insert into file_mov.staff(id, display_name, active)
    values(v_id, v_name, true)
    on conflict (id) do update set display_name = excluded.display_name, active = true;

    -- Membership
    insert into file_mov.memberships(staff_id, branch_id, team_id, role, active)
    values(
      v_id, v_branch,
      case when v_role in ('SO', 'TL') then v_team else null end,
      v_role::file_mov.staff_role,
      true
    )
    on conflict do nothing;
  end loop;
end $$;


-- ===== Migration: 20261202000300_save_bo_form20_rpc.sql =====
grant create on schema file_mov to filesdigi_commands;

alter table file_mov.bo_preparations
  add column if not exists form20_data jsonb;

create or replace function file_mov.save_bo_form20_data(
  p_booking uuid,
  p_form20 jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into b from file_mov.bookings where id = p_booking;
  if not found or b.deleted_at is not null then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;

  perform 1
  from file_mov.memberships m
  join file_mov.staff s on s.id = m.staff_id
  where m.staff_id = auth.uid()
    and m.branch_id = b.branch_id
    and m.role in ('BO', 'SM', 'Admin')
    and m.active
    and s.active
  for share of m, s;

  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into prep from file_mov.bo_preparations where booking_id = b.id for update;
  if prep.pdi_status is distinct from 'passed' then
    raise exception 'pdi_passed_required' using errcode = '22023';
  end if;

  update file_mov.bo_preparations
  set form20_data = coalesce(p_form20, '{}'::jsonb),
      updated_at = now()
  where booking_id = b.id;

  return b.id;
end $$;

alter function file_mov.save_bo_form20_data(uuid, jsonb) owner to filesdigi_commands;
revoke all on function file_mov.save_bo_form20_data(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function file_mov.save_bo_form20_data(uuid, jsonb) to authenticated;
revoke create on schema file_mov from filesdigi_commands;


-- ===== Migration: supabase/migrations/20261203000100_insurance_enhancements.sql =====
grant create on schema file_mov to filesdigi_commands;

alter table file_mov.insurance_policies
  add column if not exists tally_ref text;

drop function if exists file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid);
drop function if exists file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text);

create or replace function file_mov.record_insurance_policy(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_company_name text,
  p_policy_number text,
  p_idv numeric,
  p_premium numeric,
  p_policy_type text default 'comprehensive_1_3',
  p_start_date date default null,
  p_end_date date default null,
  p_nominee_name text default null,
  p_nominee_relation text default null,
  p_nominee_age integer default null,
  p_hypothecation_bank text default null,
  p_add_ons jsonb default '[]'::jsonb,
  p_document_id uuid default null,
  p_tally_ref text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  req jsonb;
  saved file_mov_private.command_results;
  v_company text;
  v_policy_no text;
  v_type text;
  v_idv numeric;
  v_premium numeric;
  v_tally_ref text;
  v_start_date date;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;

  v_company := nullif(btrim(coalesce(p_company_name, '')), '');
  v_policy_no := nullif(btrim(coalesce(p_policy_number, '')), '');
  v_type := coalesce(nullif(btrim(p_policy_type), ''), 'comprehensive_1_3');
  v_idv := coalesce(p_idv, 0);
  v_premium := coalesce(p_premium, 0);
  v_tally_ref := nullif(btrim(coalesce(p_tally_ref, '')), '');
  v_start_date := coalesce(p_start_date, current_date);

  if v_company is null then raise exception 'company_name_required' using errcode='22023'; end if;
  if v_policy_no is null then raise exception 'policy_number_required' using errcode='22023'; end if;
  if v_type not in ('comprehensive_1_3', 'comprehensive_1_1', 'standalone_tp', 'own_damage_only') then
    raise exception 'invalid_policy_type' using errcode='22023';
  end if;
  if v_idv <= 0 then raise exception 'idv_amount_positive' using errcode='22023'; end if;
  if v_premium <= 0 then raise exception 'premium_amount_positive' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'record_insurance_policy',
    'booking', p_booking,
    'revision', p_revision,
    'company', v_company,
    'policy_number', v_policy_no,
    'type', v_type,
    'idv', v_idv,
    'premium', v_premium,
    'tally_ref', coalesce(v_tally_ref, '')
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role='Insurance' and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;
  if not found or prep.insurance_dispatched_at is null then
    raise exception 'insurance_not_dispatched' using errcode='42501';
  end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  insert into file_mov.insurance_policies (
    booking_id, branch_id, status, policy_type, company_name, policy_number,
    idv_amount, premium_amount, policy_start_date, policy_end_date,
    nominee_name, nominee_relation, nominee_age, hypothecation_bank,
    add_ons, document_id, tally_ref, issued_by, issued_at, updated_at
  ) values (
    b.id, b.branch_id, 'issued', v_type,
    v_company, v_policy_no, v_idv, v_premium, v_start_date, p_end_date,
    nullif(btrim(coalesce(p_nominee_name, '')), ''),
    nullif(btrim(coalesce(p_nominee_relation, '')), ''),
    p_nominee_age,
    nullif(btrim(coalesce(p_hypothecation_bank, '')), ''),
    coalesce(p_add_ons, '[]'::jsonb), p_document_id, v_tally_ref, auth.uid(), now(), now()
  )
  on conflict (booking_id) do update set
    status = 'issued',
    policy_type = excluded.policy_type,
    company_name = excluded.company_name,
    policy_number = excluded.policy_number,
    idv_amount = excluded.idv_amount,
    premium_amount = excluded.premium_amount,
    policy_start_date = excluded.policy_start_date,
    policy_end_date = excluded.policy_end_date,
    nominee_name = excluded.nominee_name,
    nominee_relation = excluded.nominee_relation,
    nominee_age = excluded.nominee_age,
    hypothecation_bank = excluded.hypothecation_bank,
    add_ons = excluded.add_ons,
    document_id = coalesce(excluded.document_id, insurance_policies.document_id),
    tally_ref = coalesce(excluded.tally_ref, insurance_policies.tally_ref),
    issued_by = auth.uid(),
    issued_at = now(),
    updated_at = now();

  update file_mov.bo_preparations set
    insurance_completed_at = now(),
    insurance_completed_by = auth.uid(),
    form20_data = coalesce(form20_data, '{}'::jsonb)
      || jsonb_build_object(
        'insurance_cert_cover_no', v_policy_no,
        'insurance_company', v_company,
        'insurance_date', to_char(v_start_date, 'DD/MM/YYYY'),
        'insurance_valid_from', to_char(v_start_date, 'DD/MM/YYYY'),
        'insurance_exempted', 'No'
      )
      || case
           when p_end_date is not null then jsonb_build_object('insurance_valid_to', to_char(p_end_date, 'DD/MM/YYYY'))
           else '{}'::jsonb
         end,
    updated_at = now()
  where booking_id = b.id;

  update file_mov.bookings set revision = revision + 1, updated_at = now() where id = b.id returning * into b;

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'insurance.policy_issued', b.id, b.revision, v_policy_no || ' (' || v_company || ')');

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text) owner to filesdigi_commands;
revoke all on function file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text) from public, anon, authenticated, service_role;
grant execute on function file_mov.record_insurance_policy(uuid,uuid,integer,text,text,numeric,numeric,text,date,date,text,text,integer,text,jsonb,uuid,text) to authenticated;

revoke create on schema file_mov from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261203000200_bo_remove_vahan_gate_for_now.sql =====
grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov.dispatch_bo_department(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_target_dept text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  prep file_mov.bo_preparations;
  req jsonb;
  saved file_mov_private.command_results;
  actor_name text;
  v_dept text;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  v_dept := btrim(lower(coalesce(p_target_dept, '')));
  if v_dept not in ('insurance', 'accounts', 'accessories') then
    raise exception 'invalid_target_department' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  req := jsonb_build_object(
    'command', 'dispatch_bo_department',
    'booking', p_booking,
    'revision', p_revision,
    'target_dept', v_dept
  );

  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if not file_mov_private.can_read_booking_id(p_booking) then raise exception 'forbidden' using errcode='42501'; end if;
    if saved.input <> req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;

  select * into b from file_mov.bookings where id=p_booking;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  perform 1 from file_mov.memberships m join file_mov.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=b.branch_id and m.role in ('BO', 'Admin') and m.active and s.active for share of m,s;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  select * into b from file_mov.bookings where id=p_booking for update;
  if b.state not in ('bo_review', 'allocated') then raise exception 'forbidden' using errcode='42501'; end if;
  if b.revision is distinct from p_revision then raise exception 'stale_revision' using errcode='40001'; end if;

  insert into file_mov.bo_preparations(booking_id, branch_id)
    values(b.id, b.branch_id)
  on conflict (booking_id) do nothing;

  select * into prep from file_mov.bo_preparations where booking_id=b.id for update;

  if v_dept = 'insurance' then
    if prep.insurance_dispatched_at is not null then return b.id; end if;
    if prep.pdi_status is distinct from 'passed' then
      raise exception 'pdi_passed_required_for_insurance' using errcode='22023';
    end if;
    update file_mov.bo_preparations set insurance_dispatched_at=now(), insurance_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accounts' then
    if prep.accounts_dispatched_at is not null then return b.id; end if;
    if prep.insurance_dispatched_at is null then
      raise exception 'insurance_dispatch_required_before_accounts' using errcode='22023';
    end if;
    if prep.insurance_completed_at is null then
      raise exception 'insurance_must_precede_invoicing' using errcode='22023';
    end if;
    update file_mov.bo_preparations set accounts_dispatched_at=now(), accounts_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;

  elsif v_dept = 'accessories' then
    if prep.accessories_dispatched_at is not null then return b.id; end if;
    update file_mov.bo_preparations set accessories_dispatched_at=now(), accessories_dispatched_by=auth.uid(), updated_at=now() where booking_id=b.id;
  end if;

  update file_mov.bookings set state='bo_review', revision=revision+1, updated_at=now() where id=b.id returning * into b;

  select display_name into actor_name from file_mov.staff where id=auth.uid();
  insert into file_mov.booking_versions(booking_id, revision, data, actor_id, actor_name, form_version)
    values(b.id, b.revision, b.data, auth.uid(), actor_name, b.form_version);

  insert into file_mov.audit_events(branch_id, actor_id, action, target_id, revision, reason)
    values(b.branch_id, auth.uid(), 'bo.dispatched_' || v_dept, b.id, b.revision, v_dept);

  insert into file_mov_private.command_results values(auth.uid(), p_operation, req, b.id);
  return b.id;
end $$;

alter function file_mov.dispatch_bo_department(uuid, uuid, integer, text) owner to filesdigi_commands;
revoke all on function file_mov.dispatch_bo_department(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function file_mov.dispatch_bo_department(uuid, uuid, integer, text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261203000300_soft_delete_verify_gate.sql =====
grant create on schema file_mov to filesdigi_commands;

create or replace function file_mov.verify_public_gate_pass(p_booking_id uuid)
returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  dr file_mov.delivery_records;
  bp file_mov.bo_preparations;
  sub file_mov.sales_submissions;
begin
  select * into dr from file_mov.delivery_records where booking_id=p_booking_id;
  if not found or dr.gate_pass_issued_at is null then
    return jsonb_build_object('valid', false, 'reason', 'gate_pass_not_found');
  end if;

  select * into b from file_mov.bookings where id=p_booking_id;
  if not found or b.deleted_at is not null then
    return jsonb_build_object('valid', false, 'reason', 'booking_deleted');
  end if;

  select * into bp from file_mov.bo_preparations where booking_id=p_booking_id;
  select * into sub from file_mov.sales_submissions where booking_id=p_booking_id;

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

alter function file_mov.verify_public_gate_pass(uuid) owner to filesdigi_commands;
revoke all on function file_mov.verify_public_gate_pass(uuid) from public, anon, authenticated, service_role;
grant execute on function file_mov.verify_public_gate_pass(uuid) to anon, authenticated;

revoke create on schema file_mov from filesdigi_commands;

notify pgrst, 'reload schema';


-- ===== Migration: supabase/migrations/20261203000400_defer_registration_before_tl.sql =====
grant create on schema file_mov, file_mov_private to filesdigi_commands;

create or replace function file_mov_private.registration_subject(p_data jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_object(
    'name', coalesce(nullif(btrim(p_data->>'registration_name'), ''), coalesce(p_data->>'customer_name', '')),
    'address', coalesce(nullif(btrim(p_data->>'registration_address'), ''), coalesce(p_data->>'communication_address', '')),
    'pin', coalesce(nullif(btrim(p_data->>'registration_pin'), ''), coalesce(p_data->>'pin', ''))
  )
$$;

create or replace function file_mov.reserve_booking_document(
  p_operation uuid,
  p_booking uuid,
  p_revision integer,
  p_kind text,
  p_filename text,
  p_mime text,
  p_size integer,
  p_sha256 text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  b file_mov.bookings;
  d uuid;
  n integer;
  req jsonb;
  saved file_mov_private.command_results;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  b := file_mov_private.lock_booking_for_document(p_booking, p_kind);
  req := jsonb_build_object('command','reserve_document','booking',p_booking,'revision',p_revision,'kind',p_kind,'filename',p_filename,'mime',p_mime,'size',p_size,'sha256',p_sha256);
  select * into saved from file_mov_private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input<>req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;
  if p_revision is distinct from b.revision then raise exception 'stale_revision' using errcode='40001'; end if;
  if nullif(btrim(coalesce(nullif(btrim(b.data->>'registration_name'), ''), b.data->>'customer_name')), '') is null then
    raise exception 'registered_owner_required' using errcode='22023';
  end if;
  select coalesce(max(version),0)+1 into n from file_mov.booking_documents where booking_id=b.id and kind=p_kind;
  insert into file_mov.booking_documents(booking_id,kind,version,owner_snapshot,filename,mime_type,byte_size,sha256,uploaded_by)
  values(b.id,p_kind,n,file_mov_private.registration_subject(b.data),p_filename,p_mime,p_size,p_sha256,auth.uid()) returning id into d;
  insert into file_mov.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'document.reserved',d,b.revision);
  insert into file_mov_private.command_results values(auth.uid(),p_operation,req,d);
  return d;
end $$;

alter function file_mov_private.registration_subject(jsonb) owner to filesdigi_commands;
alter function file_mov.reserve_booking_document(uuid,uuid,integer,text,text,text,integer,text) owner to filesdigi_commands;
revoke all on function file_mov_private.registration_subject(jsonb) from public,anon,authenticated,service_role;
revoke all on function file_mov.reserve_booking_document(uuid,uuid,integer,text,text,text,integer,text) from public,anon,authenticated,service_role;
grant execute on function file_mov.reserve_booking_document(uuid,uuid,integer,text,text,text,integer,text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

notify pgrst, 'reload schema';
