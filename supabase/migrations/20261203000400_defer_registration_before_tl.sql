-- Migration: 20261203000400_defer_registration_before_tl.sql
-- Allows booking drafts to defer Registration details until later while still
-- letting SO attach KYC documents (Aadhaar/PAN) and Send to TL using Booking Customer fallback.

grant create on schema public, private to filesdigi_commands;

create or replace function private.registration_subject(p_data jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_object(
    'name', coalesce(nullif(btrim(p_data->>'registration_name'), ''), coalesce(p_data->>'customer_name', '')),
    'address', coalesce(nullif(btrim(p_data->>'registration_address'), ''), coalesce(p_data->>'communication_address', '')),
    'pin', coalesce(nullif(btrim(p_data->>'registration_pin'), ''), coalesce(p_data->>'pin', ''))
  )
$$;

create or replace function public.reserve_booking_document(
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
  b public.bookings;
  d uuid;
  n integer;
  req jsonb;
  saved private.command_results;
begin
  if auth.uid() is null or p_operation is null then raise exception 'forbidden' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_operation::text,0));
  b := private.lock_booking_for_document(p_booking, p_kind);
  req := jsonb_build_object('command','reserve_document','booking',p_booking,'revision',p_revision,'kind',p_kind,'filename',p_filename,'mime',p_mime,'size',p_size,'sha256',p_sha256);
  select * into saved from private.command_results where actor_id=auth.uid() and operation_id=p_operation;
  if found then
    if saved.input<>req then raise exception 'operation_reused' using errcode='22023'; end if;
    return saved.result;
  end if;
  if p_revision is distinct from b.revision then raise exception 'stale_revision' using errcode='40001'; end if;
  if nullif(btrim(coalesce(nullif(btrim(b.data->>'registration_name'), ''), b.data->>'customer_name')), '') is null then
    raise exception 'registered_owner_required' using errcode='22023';
  end if;
  select coalesce(max(version),0)+1 into n from public.booking_documents where booking_id=b.id and kind=p_kind;
  insert into public.booking_documents(booking_id,kind,version,owner_snapshot,filename,mime_type,byte_size,sha256,uploaded_by)
  values(b.id,p_kind,n,private.registration_subject(b.data),p_filename,p_mime,p_size,p_sha256,auth.uid()) returning id into d;
  insert into public.audit_events(branch_id,actor_id,action,target_id,revision) values(b.branch_id,auth.uid(),'document.reserved',d,b.revision);
  insert into private.command_results values(auth.uid(),p_operation,req,d);
  return d;
end $$;

alter function private.registration_subject(jsonb) owner to filesdigi_commands;
alter function public.reserve_booking_document(uuid,uuid,integer,text,text,text,integer,text) owner to filesdigi_commands;
revoke all on function private.registration_subject(jsonb) from public,anon,authenticated,service_role;
revoke all on function public.reserve_booking_document(uuid,uuid,integer,text,text,text,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.reserve_booking_document(uuid,uuid,integer,text,text,text,integer,text) to authenticated;

revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
