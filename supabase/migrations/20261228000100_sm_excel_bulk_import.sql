-- Migration: 20261228000100_sm_excel_bulk_import.sql
-- Adds SM-only bulk Excel import RPC for monthly Model x Suffix scheme matrices.

grant create on schema public, private to filesdigi_commands;

create or replace function public.bulk_upsert_sm_scheme_matrices(
  p_branch uuid,
  p_month_ym text,
  p_rows jsonb,
  p_overwrite boolean default true
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_month text := btrim(coalesce(p_month_ym, ''));
  v_actor_name text;
  elem jsonb;
  v_model text;
  v_suffix text;
  v_so numeric(12,2);
  v_tl numeric(12,2);
  v_sm numeric(12,2);
  v_budget numeric(12,2);
  v_kitty numeric(12,2);
  v_rules jsonb;
  v_notes text;
  v_exists boolean;
  v_inserted integer := 0;
  v_updated integer := 0;
  v_skipped integer := 0;
  v_count integer := 0;
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_month !~ '^\d{4}-\d{2}$' then
    raise exception 'invalid_month' using errcode='22023';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'invalid_rows_payload' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id=m.staff_id
    where m.staff_id=auth.uid() and m.branch_id=p_branch and m.role='SM' and m.active and s.active for share of m,s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select display_name into v_actor_name from public.staff where id=auth.uid();

  for elem in select value from jsonb_array_elements(p_rows) loop
    exit when v_count >= 200;
    if jsonb_typeof(elem) <> 'object' then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    v_model := left(btrim(coalesce(elem->>'model', '')), 120);
    v_suffix := left(btrim(coalesce(elem->>'suffix', '')), 120);
    if v_model = '' then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    v_so := round(greatest(0, coalesce((elem->>'so_limit')::numeric, 10000)), 2);
    v_tl := round(greatest(0, coalesce((elem->>'tl_limit')::numeric, 20000)), 2);
    v_sm := round(greatest(0, coalesce((elem->>'sm_limit')::numeric, 30000)), 2);
    v_budget := round(greatest(0, coalesce((elem->>'management_budget')::numeric, 35000)), 2);
    v_kitty := round(greatest(0, coalesce((elem->>'kitty_allowance')::numeric, v_sm)), 2);
    v_rules := private.normalize_scheme_rules(elem->'scheme_rules');
    v_notes := nullif(left(btrim(coalesce(elem->>'notes', '')), 500), '');

    select exists(
      select 1 from public.sm_monthly_scheme_matrices
      where branch_id = p_branch
        and month_ym = v_month
        and lower(btrim(model)) = lower(v_model)
        and lower(btrim(suffix)) = lower(v_suffix)
        and active = true
    ) into v_exists;

    if v_exists and not coalesce(p_overwrite, true) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    insert into public.sm_monthly_scheme_matrices(
      branch_id, month_ym, model, suffix, so_limit, tl_limit, sm_limit,
      management_budget, kitty_allowance, scheme_rules, notes, active, updated_by, updated_by_name
    ) values (
      p_branch, v_month, v_model, v_suffix, v_so, v_tl, v_sm,
      v_budget, v_kitty, v_rules, v_notes, true, auth.uid(), v_actor_name
    )
    on conflict (branch_id, month_ym, lower(btrim(model)), lower(btrim(suffix))) do update set
      model = excluded.model,
      suffix = excluded.suffix,
      so_limit = excluded.so_limit,
      tl_limit = excluded.tl_limit,
      sm_limit = excluded.sm_limit,
      management_budget = excluded.management_budget,
      kitty_allowance = excluded.kitty_allowance,
      scheme_rules = excluded.scheme_rules,
      notes = excluded.notes,
      active = true,
      updated_by = excluded.updated_by,
      updated_by_name = excluded.updated_by_name,
      updated_at = now();

    if v_exists then
      v_updated := v_updated + 1;
    else
      v_inserted := v_inserted + 1;
    end if;
    v_count := v_count + 1;
  end loop;

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
  values(
    p_branch,
    auth.uid(),
    'sm.scheme_matrix_excel_imported',
    p_branch,
    'Imported ' || v_month || ' schemes: ' || v_inserted::text || ' added, ' || v_updated::text || ' updated, ' || v_skipped::text || ' skipped'
  );

  return jsonb_build_object(
    'inserted', v_inserted,
    'updated', v_updated,
    'skipped', v_skipped
  );
end $$;

alter function public.bulk_upsert_sm_scheme_matrices(uuid, text, jsonb, boolean) owner to filesdigi_commands;
revoke all on function public.bulk_upsert_sm_scheme_matrices(uuid, text, jsonb, boolean) from public, anon, authenticated, service_role;
grant execute on function public.bulk_upsert_sm_scheme_matrices(uuid, text, jsonb, boolean) to authenticated;

revoke create on schema public, private from filesdigi_commands;
