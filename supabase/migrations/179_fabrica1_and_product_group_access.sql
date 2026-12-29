-- 179: Fábrica 1 defaults are isolated; product family edits get a
-- dedicated permission. Existing OPERADOR_F1 effective grants are frozen
-- as per-user overrides before changing the template.
begin;

-- Preserve each current effective permission for every existing F1 account.
-- New template grants only menu.fabrica1, but any permission the account
-- currently has (including customized template grants) remains unchanged.
insert into public.user_permission_overrides (profile_id, permission_key, allowed)
select profile.id, candidate.permission_key, effective.allowed
  from public.profiles profile
  join public.access_profiles access on access.id = profile.access_profile_id
  join lateral (
    select permission.permission_key
      from public.access_profile_permissions permission
     where permission.access_profile_id = access.id
    union
    select override.permission_key
      from public.user_permission_overrides override
     where override.profile_id = profile.id
  ) candidate on true
  cross join lateral (
    select coalesce(
      (select override.allowed
         from public.user_permission_overrides override
        where override.profile_id = profile.id
          and override.permission_key = candidate.permission_key),
      exists (
        select 1
          from public.access_profile_permissions permission
         where permission.access_profile_id = access.id
           and permission.permission_key = candidate.permission_key
      ),
      false
    ) as allowed
  ) effective
 where profile.role = 'OPERADOR_F1'
   and effective.allowed is distinct from (candidate.permission_key = 'menu.fabrica1')
on conflict (profile_id, permission_key) do nothing;

delete from public.access_profile_permissions permission
 using public.access_profiles access
 where permission.access_profile_id = access.id
   and access.role_key = 'OPERADOR_F1'
   and permission.permission_key <> 'menu.fabrica1';

-- Admins continue to have full access; recording this in the template also
-- makes the permission visible in profile editors that inspect template rows.
insert into public.access_profile_permissions (access_profile_id, permission_key)
select id, 'product_groups.manage'
  from public.access_profiles
 where role_key = 'ADMIN'
on conflict do nothing;

-- Keep read access as-is. The dedicated permission and the legacy process
-- management grant can both create/edit families and their capacities.
do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'product_groups',
    'product_group_process_capacities',
    'product_group_items',
    'product_group_item_process_capacities'
  ]
  loop
    execute format('drop policy if exists permission_gate_insert on public.%I', v_table);
    execute format(
      'create policy permission_gate_insert on public.%I as restrictive for insert to authenticated with check (public.current_profile_has_permission(''product_groups.manage'') or public.current_profile_has_permission(''processes.manage''))',
      v_table
    );
    execute format('drop policy if exists permission_gate_update on public.%I', v_table);
    execute format(
      'create policy permission_gate_update on public.%I as restrictive for update to authenticated using (public.current_profile_has_permission(''product_groups.manage'') or public.current_profile_has_permission(''processes.manage'')) with check (public.current_profile_has_permission(''product_groups.manage'') or public.current_profile_has_permission(''processes.manage''))',
      v_table
    );
  end loop;
end;
$$;

-- Add the dedicated grant to the two save RPCs while retaining compatibility
-- for users who already had processes.manage. Deletion remains legacy-only
-- until its permission scope is explicitly decided.
do $$
declare
  v_signature text;
  v_definition text;
  v_updated text;
  v_old_check text := 'if not public.current_profile_has_permission(''processes.manage'') then';
  v_new_check text := 'if not (public.current_profile_has_permission(''product_groups.manage'') or public.current_profile_has_permission(''processes.manage'')) then';
begin
  foreach v_signature in array array[
    'public.save_product_group(bigint,text,text,jsonb)',
    'public.save_product_group_with_items(bigint,text,text,jsonb)'
  ]
  loop
    if to_regprocedure(v_signature) is null then
      continue;
    end if;
    v_definition := pg_get_functiondef(v_signature::regprocedure);
    v_updated := replace(v_definition, v_old_check, v_new_check);
    if v_updated = v_definition then
      raise exception 'A checagem de acesso esperada não existe em %.', v_signature;
    end if;
    execute v_updated;
  end loop;
end;
$$;

commit;
