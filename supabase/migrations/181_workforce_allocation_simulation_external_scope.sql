-- =============================================================
-- 181_workforce_allocation_simulation_external_scope.sql
-- Permite que usuários externos com rh.allocations.view leiam as
-- simulações das obras vinculadas ao seu perfil, além de criarem
-- sub-obras/nós na simulação com as mesmas permissões de criação
-- já usadas na Estrutura Atual. Edição, inativação, exclusão,
-- alocação e geração/recriação continuam internas.
-- =============================================================
begin;

-- Novas sub-obras criadas na simulação precisam de IDs próprios, assim como
-- os nós (migration 180). Sub-obras copiadas continuam informando o ID.
alter table public.workforce_allocation_simulation_subworks
  alter column id set default gen_random_uuid();

-- Escopo de leitura das simulações: internos enxergam todas; externos
-- enxergam apenas simulações cuja obra de origem está no seu vínculo.
create or replace function public.current_profile_visible_workforce_simulation_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_simulation_ids uuid[];
begin
  if not public.current_profile_has_permission('rh.allocations.view') then
    return '{}'::uuid[];
  end if;

  if public.current_profile_workforce_scope_all() then
    select coalesce(array_agg(simulation.id), '{}'::uuid[])
      into v_simulation_ids
      from public.workforce_allocation_simulations simulation;
    return v_simulation_ids;
  end if;

  select coalesce(array_agg(simulation.id), '{}'::uuid[])
    into v_simulation_ids
    from public.workforce_allocation_simulations simulation
   where simulation.source_work_id in (
     select unnest(public.current_profile_workforce_work_ids())
   );
  return v_simulation_ids;
end;
$$;

revoke all on function public.current_profile_visible_workforce_simulation_ids() from public, anon;
grant execute on function public.current_profile_visible_workforce_simulation_ids()
  to authenticated, service_role;

drop policy if exists workforce_allocation_simulations_select
  on public.workforce_allocation_simulations;
create policy workforce_allocation_simulations_select
  on public.workforce_allocation_simulations
  for select to authenticated
  using (
    (select public.current_profile_has_permission('rh.allocations.view'))
    and id in (
      select unnest((select public.current_profile_visible_workforce_simulation_ids()))
    )
  );

drop policy if exists workforce_allocation_simulation_subworks_select
  on public.workforce_allocation_simulation_subworks;
create policy workforce_allocation_simulation_subworks_select
  on public.workforce_allocation_simulation_subworks
  for select to authenticated
  using (
    (select public.current_profile_has_permission('rh.allocations.view'))
    and simulation_id in (
      select unnest((select public.current_profile_visible_workforce_simulation_ids()))
    )
  );

drop policy if exists workforce_allocation_simulation_nodes_select
  on public.workforce_allocation_simulation_nodes;
create policy workforce_allocation_simulation_nodes_select
  on public.workforce_allocation_simulation_nodes
  for select to authenticated
  using (
    (select public.current_profile_has_permission('rh.allocations.view'))
    and simulation_id in (
      select unnest((select public.current_profile_visible_workforce_simulation_ids()))
    )
  );

drop policy if exists workforce_allocation_simulation_assignments_select
  on public.workforce_allocation_simulation_assignments;
create policy workforce_allocation_simulation_assignments_select
  on public.workforce_allocation_simulation_assignments
  for select to authenticated
  using (
    (select public.current_profile_has_permission('rh.allocations.view'))
    and simulation_id in (
      select unnest((select public.current_profile_visible_workforce_simulation_ids()))
    )
    and (
      (select public.current_profile_employee_scope_all())
      or employee_id in (
        select unnest((select public.current_profile_visible_employee_ids()))
      )
      or employee_id in (
        select unnest((select public.current_profile_visible_external_employee_ids()))
      )
    )
  );

-- Criação de sub-obra na simulação: mesmas permissões da Estrutura Atual,
-- limitada às simulações das obras visíveis ao perfil.
create or replace function public.create_workforce_allocation_simulation_subwork(
  p_simulation_id uuid,
  p_name text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_work_id uuid;
begin
  if not public.current_profile_has_permission('rh.allocations.view')
     or not (
       public.current_profile_has_permission('rh.allocations.create_location')
       or public.current_profile_has_permission('rh.subobras.manage')
     ) then
    raise exception 'Sem permissão para criar sub-obras na simulação.';
  end if;

  select simulation.source_work_id
    into v_work_id
    from public.workforce_allocation_simulations simulation
   where simulation.id = p_simulation_id
   for update;
  if v_work_id is null then
    raise exception 'Simulação não encontrada.';
  end if;
  if not public.current_profile_can_access_workforce_work(v_work_id) then
    raise exception 'A simulação está fora do seu escopo de acesso.';
  end if;

  if btrim(coalesce(p_name, '')) = '' or char_length(btrim(p_name)) > 120 then
    raise exception 'Informe o nome da sub-obra (até 120 caracteres).';
  end if;

  insert into public.workforce_allocation_simulation_subworks
    (simulation_id, name, created_by, updated_by)
  values (p_simulation_id, btrim(p_name), auth.uid(), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Criação de nós na simulação: mesmas permissões específicas da Estrutura
-- Atual, limitada às simulações das obras visíveis ao perfil.
create or replace function public.create_workforce_allocation_simulation_node(
  p_simulation_id uuid,
  p_subwork_id uuid,
  p_parent_id uuid,
  p_node_type text,
  p_name text,
  p_leader text default null,
  p_supervisor text default null,
  p_role_name text default null,
  p_role_level text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_parent public.workforce_allocation_simulation_nodes%rowtype;
  v_id uuid;
  v_permission text;
  v_work_id uuid;
begin
  if not public.current_profile_has_permission('rh.allocations.view') then
    raise exception 'Sem permissão para alterar estrutura de simulação.';
  end if;
  v_permission := case p_node_type
    when 'AREA' then 'rh.allocations.create_area'
    when 'SHIFT' then 'rh.allocations.create_shift'
    when 'WORK_CENTER' then 'rh.allocations.create_work_center'
    when 'POSITION' then 'rh.allocations.create_position'
    else null
  end;
  if v_permission is null or not public.current_profile_has_permission(v_permission) then
    raise exception 'Sem permissão para criar este nível da estrutura.';
  end if;

  select simulation.source_work_id
    into v_work_id
    from public.workforce_allocation_simulations simulation
   where simulation.id = p_simulation_id
   for update;
  if v_work_id is null then
    raise exception 'Simulação não encontrada.';
  end if;
  if not public.current_profile_can_access_workforce_work(v_work_id) then
    raise exception 'A simulação está fora do seu escopo de acesso.';
  end if;

  if btrim(coalesce(p_name, '')) = '' or char_length(btrim(p_name)) > 120 then
    raise exception 'Informe um nome com até 120 caracteres.';
  end if;
  if not exists (
    select 1
      from public.workforce_allocation_simulation_subworks
     where id = p_subwork_id
       and simulation_id = p_simulation_id
       and active
  ) then
    raise exception 'Selecione uma sub-obra ativa da simulação.';
  end if;

  if p_node_type = 'AREA' then
    if p_parent_id is not null then
      raise exception 'A área deve ser criada diretamente sob a sub-obra.';
    end if;
  else
    select * into v_parent
      from public.workforce_allocation_simulation_nodes
     where id = p_parent_id
       and simulation_id = p_simulation_id
       and subwork_id = p_subwork_id
     for update;
    if not found or not v_parent.active then
      raise exception 'Selecione um item superior ativo da simulação.';
    end if;
    if not (
      (v_parent.node_type = 'AREA' and p_node_type = 'SHIFT')
      or (v_parent.node_type = 'SHIFT' and p_node_type = 'WORK_CENTER')
      or (v_parent.node_type = 'WORK_CENTER' and p_node_type = 'POSITION')
    ) then
      raise exception 'Este nível não pode ser criado abaixo do item selecionado.';
    end if;
  end if;

  insert into public.workforce_allocation_simulation_nodes
    (simulation_id, subwork_id, parent_id, node_type, name, leader, supervisor,
     role_name, role_level, created_by, updated_by)
  values
    (p_simulation_id, p_subwork_id, p_parent_id, p_node_type, btrim(p_name),
     case when p_node_type = 'AREA' then nullif(btrim(coalesce(p_leader, '')), '') end,
     case when p_node_type = 'AREA' then nullif(btrim(coalesce(p_supervisor, '')), '') end,
     case when p_node_type = 'POSITION' then nullif(btrim(coalesce(p_role_name, '')), '') end,
     case when p_node_type = 'POSITION' then nullif(btrim(coalesce(p_role_level, '')), '') end,
     auth.uid(), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.create_workforce_allocation_simulation_subwork(uuid, text)
  from public, anon;
revoke all on function public.create_workforce_allocation_simulation_node(
  uuid, uuid, uuid, text, text, text, text, text, text
) from public, anon;
grant execute on function public.create_workforce_allocation_simulation_subwork(uuid, text)
  to authenticated;
grant execute on function public.create_workforce_allocation_simulation_node(
  uuid, uuid, uuid, text, text, text, text, text, text
) to authenticated;

commit;
