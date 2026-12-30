-- ==========================================
-- NIPPON TOYOTA FILE MOVEMENT - FIX DOCUMENT RESERVE / FINALIZE FOR DEFERRED REGISTRATION
-- Applies migration 20261203000400_defer_registration_before_tl.sql + latest finalize_booking_document
-- to schemas: file_mov, file_mov_private (which was skipped by build-file-mov-sql cutoff `>`).
-- Safe & idempotent: CREATE OR REPLACE FUNCTION only.
-- ==========================================

begin;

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

alter function file_mov_private.registration_subject(jsonb) owner to filesdigi_commands;
alter function file_mov.reserve_booking_document(uuid,uuid,integer,text,text,text,integer,text) owner to filesdigi_commands;
alter function file_mov.finalize_booking_document(uuid,integer,text) owner to filesdigi_commands;

revoke all on function file_mov_private.registration_subject(jsonb) from public,anon,authenticated,service_role;
revoke all on function file_mov.reserve_booking_document(uuid,uuid,integer,text,text,text,integer,text) from public,anon,authenticated,service_role;
grant execute on function file_mov.reserve_booking_document(uuid,uuid,integer,text,text,text,integer,text) to authenticated;
revoke all on function file_mov.finalize_booking_document(uuid,integer,text) from public,anon,authenticated,service_role;
grant execute on function file_mov.finalize_booking_document(uuid,integer,text) to authenticated;

revoke create on schema file_mov, file_mov_private from filesdigi_commands;

commit;

notify pgrst, 'reload schema';
