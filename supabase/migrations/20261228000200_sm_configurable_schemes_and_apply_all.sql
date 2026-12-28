-- Migration: 20261228000200_sm_configurable_schemes_and_apply_all.sql
-- Adds rich scheme configuration fields (description, pinned_to_so, enabled),
-- safe branch-scoped discount catalog RPC for SO/TL/SM, and month-wide SM scheme propagation RPC.

grant create on schema public, private to filesdigi_commands;

create or replace function private.normalize_scheme_rules(p_rules jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  elem jsonb;
  v_out jsonb := '[]'::jsonb;
  v_key text;
  v_label text;
  v_desc text;
  v_max numeric(12,2);
  v_tkm numeric(5,2);
  v_dealer numeric(5,2);
  v_req_proof boolean;
  v_proof_label text;
  v_all_units boolean;
  v_pinned boolean;
  v_enabled boolean;
  v_cnt integer := 0;
begin
  if p_rules is null or jsonb_typeof(p_rules) <> 'array' then
    return '[]'::jsonb;
  end if;
  for elem in select value from jsonb_array_elements(p_rules) loop
    exit when v_cnt >= 35;
    if jsonb_typeof(elem) = 'object' then
      v_label := left(btrim(coalesce(elem->>'label', elem->>'key', '')), 80);
      v_key := left(lower(regexp_replace(coalesce(nullif(btrim(elem->>'key'), ''), v_label), '[^a-z0-9_]+', '_', 'g')), 60);
      v_desc := left(btrim(coalesce(elem->>'description', '')), 200);
      begin
        v_max := round(greatest(0, coalesce((elem->>'max_amount')::numeric, 0)), 2);
      exception when others then
        v_max := 0;
      end;
      begin
        v_tkm := least(100, greatest(0, coalesce((elem->>'tkm_pct')::numeric, 0)));
      exception when others then
        v_tkm := 0;
      end;
      v_dealer := round(greatest(0, 100 - v_tkm), 2);
      v_req_proof := coalesce((elem->>'requires_proof')::boolean, false);
      v_proof_label := left(btrim(coalesce(elem->>'proof_label', '')), 80);
      v_all_units := coalesce((elem->>'auto_apply_all_units')::boolean, false);
      v_pinned := coalesce((elem->>'pinned_to_so')::boolean, v_key in ('ntl', 'exchange_bonus', 'loyalty_bonus'));
      v_enabled := coalesce((elem->>'enabled')::boolean, true);
      if v_label <> '' and v_key <> '' then
        v_out := v_out || jsonb_build_array(
          jsonb_build_object(
            'key', v_key,
            'label', v_label,
            'description', v_desc,
            'max_amount', v_max,
            'tkm_pct', v_tkm,
            'dealer_pct', v_dealer,
            'requires_proof', v_req_proof,
            'proof_label', v_proof_label,
            'auto_apply_all_units', v_all_units,
            'pinned_to_so', v_pinned,
            'enabled', v_enabled
          )
        );
        v_cnt := v_cnt + 1;
      end if;
    end if;
  end loop;
  return v_out;
end $$;

create or replace function public.get_branch_discount_catalog(
  p_branch uuid,
  p_month_ym text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_month text := nullif(btrim(coalesce(p_month_ym, '')), '');
  v_out jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or p_branch is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid()
      and m.branch_id = p_branch
      and m.active
      and s.active;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'branch_id', m.branch_id,
        'month_ym', m.month_ym,
        'model', m.model,
        'suffix', m.suffix,
        'so_limit', m.so_limit,
        'tl_limit', m.tl_limit,
        'scheme_rules', private.normalize_scheme_rules(m.scheme_rules),
        'active', m.active,
        'updated_at', m.updated_at
      )
      order by m.month_ym desc, m.model asc, m.suffix asc
    ),
    '[]'::jsonb
  )
  into v_out
  from public.sm_monthly_scheme_matrices m
  where m.branch_id = p_branch
    and m.active = true
    and (v_month is null or m.month_ym = v_month);

  return v_out;
end $$;

create or replace function public.apply_sm_schemes_everywhere_month(
  p_branch uuid,
  p_month_ym text,
  p_scheme_rules jsonb,
  p_source_model text default '',
  p_source_suffix text default '',
  p_overwrite_caps boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_month text := btrim(coalesce(p_month_ym, ''));
  v_src_model text := lower(btrim(coalesce(p_source_model, '')));
  v_src_suffix text := lower(btrim(coalesce(p_source_suffix, '')));
  v_rules jsonb := private.normalize_scheme_rules(p_scheme_rules);
  v_actor_name text;
  r_row record;
  v_existing_caps jsonb;
  v_merged jsonb;
  v_rule jsonb;
  v_rule_key text;
  v_cap numeric(12,2);
  v_updated integer := 0;
begin
  if auth.uid() is null or not private.is_active() then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if v_month !~ '^\d{4}-\d{2}$' then
    raise exception 'invalid_month' using errcode='22023';
  end if;

  perform 1 from public.memberships m join public.staff s on s.id = m.staff_id
    where m.staff_id = auth.uid() and m.branch_id = p_branch and m.role = 'SM' and m.active and s.active for share of m, s;
  if not found then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select display_name into v_actor_name from public.staff where id = auth.uid();

  for r_row in
    select id, model, suffix, scheme_rules
    from public.sm_monthly_scheme_matrices
    where branch_id = p_branch
      and month_ym = v_month
      and active = true
      and not (lower(btrim(model)) = v_src_model and lower(btrim(suffix)) = v_src_suffix)
    for update
  loop
    select coalesce(
      jsonb_object_agg(elem->>'key', (elem->>'max_amount')::numeric),
      '{}'::jsonb
    )
    into v_existing_caps
    from jsonb_array_elements(coalesce(r_row.scheme_rules, '[]'::jsonb)) elem
    where coalesce(elem->>'key', '') <> '';

    v_merged := '[]'::jsonb;
    for v_rule in select value from jsonb_array_elements(v_rules) loop
      v_rule_key := v_rule->>'key';
      if coalesce(p_overwrite_caps, false) then
        v_cap := round(greatest(0, coalesce((v_rule->>'max_amount')::numeric, 0)), 2);
      elsif v_existing_caps ? v_rule_key then
        v_cap := round(greatest(0, coalesce((v_existing_caps->>v_rule_key)::numeric, 0)), 2);
      else
        v_cap := round(greatest(0, coalesce((v_rule->>'max_amount')::numeric, 0)), 2);
      end if;
      v_merged := v_merged || jsonb_build_array(v_rule || jsonb_build_object('max_amount', v_cap));
    end loop;

    update public.sm_monthly_scheme_matrices set
      scheme_rules = v_merged,
      updated_by = auth.uid(),
      updated_by_name = v_actor_name,
      updated_at = now()
    where id = r_row.id;

    v_updated := v_updated + 1;
  end loop;

  insert into public.audit_events(branch_id, actor_id, action, target_id, reason)
  values(
    p_branch,
    auth.uid(),
    'sm.scheme_catalog_applied_everywhere',
    p_branch,
    'Propagated scheme configuration across ' || v_updated::text || ' active rules in ' || v_month ||
      case when coalesce(p_overwrite_caps, false) then ' (with max caps)' else ' (preserving model caps)' end
  );

  return jsonb_build_object('updated_rules', v_updated);
end $$;

alter function private.normalize_scheme_rules(jsonb) owner to filesdigi_commands;
alter function public.get_branch_discount_catalog(uuid, text) owner to filesdigi_commands;
alter function public.apply_sm_schemes_everywhere_month(uuid, text, jsonb, text, text, boolean) owner to filesdigi_commands;

revoke all on function public.get_branch_discount_catalog(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.apply_sm_schemes_everywhere_month(uuid, text, jsonb, text, text, boolean) from public, anon, authenticated, service_role;

grant execute on function public.get_branch_discount_catalog(uuid, text) to authenticated;
grant execute on function public.apply_sm_schemes_everywhere_month(uuid, text, jsonb, text, text, boolean) to authenticated;

revoke create on schema public, private from filesdigi_commands;
