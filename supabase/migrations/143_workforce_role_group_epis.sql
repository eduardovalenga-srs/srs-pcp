begin;

-- =============================================================
-- 143_workforce_role_group_epis.sql
-- Configura EPIs por cargo (todos os níveis) na nova estrutura.
--
-- A nova estrutura grava um registro por nível salarial. Na tela de EPIs o
-- usuário escolhe o cargo e informa a lista uma única vez; esta migração
-- replica a mesma lista para todos os níveis em uma transação.
-- =============================================================

-- Níveis inativos continuam pertencendo ao cargo e devem receber a lista,
-- para que não percam a configuração ao serem reativados.
drop policy if exists workforce_role_epis_insert on public.workforce_role_epis;
create policy workforce_role_epis_insert on public.workforce_role_epis
  for insert to authenticated with check (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.epis.view')
    and public.current_profile_has_permission('rh.epis.manage')
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_epis.role_id
         and public.current_profile_can_access_workforce_work(role.work_id)
    )
  );

drop policy if exists workforce_role_epis_update on public.workforce_role_epis;
create policy workforce_role_epis_update on public.workforce_role_epis
  for update to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.epis.view')
    and public.current_profile_has_permission('rh.epis.manage')
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_epis.role_id
         and public.current_profile_can_access_workforce_work(role.work_id)
    )
  ) with check (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.epis.view')
    and public.current_profile_has_permission('rh.epis.manage')
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_epis.role_id
         and public.current_profile_can_access_workforce_work(role.work_id)
    )
  );

-- Substitui a lista de EPIs de todos os níveis do cargo de uma só vez.
-- Os IDs recebidos precisam ser do mesmo cargo (obra + nome normalizado),
-- impedindo que uma chamada misture cargos diferentes por engano.
create or replace function public.save_workforce_allocation_role_group_epis(
  p_role_ids uuid[],
  p_items jsonb
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_requested integer;
  v_found integer;
  v_works integer;
  v_names integer;
begin
  select count(distinct id)
    into v_requested
    from unnest(coalesce(p_role_ids, '{}'::uuid[])) as id;

  if v_requested = 0 then
    raise exception 'Selecione ao menos um nível do cargo.';
  end if;

  if p_items is not null and jsonb_typeof(p_items) <> 'array' then
    raise exception 'A lista de EPIs do cargo é inválida.';
  end if;

  select count(distinct role.id),
         count(distinct role.work_id),
         count(distinct lower(btrim(role.name)))
    into v_found, v_works, v_names
    from public.workforce_allocation_roles role
   where role.id = any(p_role_ids);

  if v_found <> v_requested then
    raise exception 'Um ou mais níveis do cargo não foram encontrados.';
  end if;

  if v_works <> 1 or v_names <> 1 then
    raise exception 'Os níveis informados não pertencem ao mesmo cargo.';
  end if;

  delete from public.workforce_role_epis
   where role_id = any(p_role_ids);

  insert into public.workforce_role_epis (
    role_id, epi_id, replacement_frequency, created_by, updated_by
  )
  select
    levels.role_id,
    item.epi_id,
    item.replacement_frequency,
    auth.uid(),
    auth.uid()
  from (
    select distinct id as role_id
      from unnest(p_role_ids) as id
  ) levels
  cross join jsonb_to_recordset(coalesce(p_items, '[]'::jsonb))
    as item(epi_id uuid, replacement_frequency text);
end;
$$;

revoke all on function public.save_workforce_allocation_role_group_epis(uuid[], jsonb)
  from public, anon;
grant execute on function public.save_workforce_allocation_role_group_epis(uuid[], jsonb)
  to authenticated;

commit;
