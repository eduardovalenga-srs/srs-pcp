-- =============================================================
-- 156_workforce_allocation_simulation_scope_copy.sql
-- Permite copiar sub-obras e ramos da árvore oficial para a simulação.
-- =============================================================
begin;

create or replace function public.copy_workforce_allocation_simulation_scope(
  p_work_id uuid,
  p_scope_type text,
  p_source_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_work public.workforce_allocation_works%rowtype;
  v_subwork public.workforce_allocation_subworks%rowtype;
  v_source_node public.workforce_allocation_nodes%rowtype;
  v_node public.workforce_allocation_nodes%rowtype;
  v_simulation_id uuid;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.allocations.view')
     or not public.current_profile_has_permission('rh.allocations.assign') then
    raise exception 'Sem permissão para copiar itens para a simulação.';
  end if;

  if p_scope_type is null or p_scope_type not in ('SUBWORK', 'NODE') then
    raise exception 'Nível de cópia inválido.';
  end if;

  select * into v_work
    from public.workforce_allocation_works
   where id = p_work_id
   for update;
  if not found then
    raise exception 'Obra não encontrada.';
  end if;

  if p_scope_type = 'SUBWORK' then
    select * into v_subwork
      from public.workforce_allocation_subworks
     where id = p_source_id
       and work_id = p_work_id;
    if not found then
      raise exception 'A sub-obra não pertence à obra selecionada.';
    end if;
  else
    select * into v_source_node
      from public.workforce_allocation_nodes
     where id = p_source_id
       and work_id = p_work_id;
    if not found then
      raise exception 'O item não pertence à obra selecionada.';
    end if;
    select * into v_subwork
      from public.workforce_allocation_subworks
     where id = v_source_node.subwork_id
       and work_id = p_work_id;
    if not found then
      raise exception 'A sub-obra do item não foi encontrada.';
    end if;
  end if;

  select id into v_simulation_id
    from public.workforce_allocation_simulations
   where source_work_id = p_work_id
   for update;

  if v_simulation_id is null then
    insert into public.workforce_allocation_simulations
      (source_work_id, work_name, created_by, updated_by)
    values
      (v_work.id, v_work.name, auth.uid(), auth.uid())
    returning id into v_simulation_id;
  end if;

  if p_scope_type = 'SUBWORK' then
    -- Substitui somente a sub-obra escolhida; as demais alterações simuladas
    -- permanecem intactas.
    delete from public.workforce_allocation_simulation_subworks
     where simulation_id = v_simulation_id
       and source_subwork_id = v_subwork.id;
  else
    -- Substitui o ramo escolhido, preservando os ancestrais e os outros ramos.
    with recursive source_subtree(id) as (
      select id
        from public.workforce_allocation_nodes
       where id = v_source_node.id
      union all
      select child.id
        from public.workforce_allocation_nodes child
        join source_subtree parent on child.parent_id = parent.id
    )
    delete from public.workforce_allocation_simulation_nodes copied
     using source_subtree
     where copied.simulation_id = v_simulation_id
       and copied.source_node_id = source_subtree.id;
  end if;

  -- Uma cópia parcial de nível inferior inclui o caminho de ancestrais
  -- necessário para que a estrutura resultante continue navegável.
  insert into public.workforce_allocation_simulation_subworks
    (id, simulation_id, source_subwork_id, name, active, sort_order, created_by, updated_by)
  select v_subwork.id, v_simulation_id, v_subwork.id, v_subwork.name,
         v_subwork.active, v_subwork.sort_order, auth.uid(), auth.uid()
   where not exists (
     select 1
       from public.workforce_allocation_simulation_subworks copied
      where copied.simulation_id = v_simulation_id
        and copied.source_subwork_id = v_subwork.id
   );

  if p_scope_type = 'NODE' then
    for v_node in
      with recursive ancestors(id, depth) as (
        select parent.id, 0
          from public.workforce_allocation_nodes selected
          join public.workforce_allocation_nodes parent on parent.id = selected.parent_id
         where selected.id = v_source_node.id
        union all
        select parent.id, ancestors.depth + 1
          from ancestors
          join public.workforce_allocation_nodes child on child.id = ancestors.id
          join public.workforce_allocation_nodes parent on parent.id = child.parent_id
      )
      select source_node.*
        from ancestors
        join public.workforce_allocation_nodes source_node on source_node.id = ancestors.id
       order by ancestors.depth desc
    loop
      if not exists (
        select 1
          from public.workforce_allocation_simulation_nodes copied
         where copied.simulation_id = v_simulation_id
           and copied.source_node_id = v_node.id
      ) then
        insert into public.workforce_allocation_simulation_nodes
          (id, simulation_id, source_node_id, subwork_id, parent_id, node_type, name,
           leader, supervisor, role_name, role_level, active, sort_order, created_by, updated_by)
        select v_node.id,
               v_simulation_id,
               v_node.id,
               v_node.subwork_id,
               v_node.parent_id,
               v_node.node_type,
               v_node.name,
               v_node.leader,
               v_node.supervisor,
               role.name,
               role.level,
               v_node.active,
               v_node.sort_order,
               auth.uid(),
               auth.uid()
          from (select 1) seed
          left join public.workforce_allocation_roles role
            on role.id = v_node.workforce_role_id;
      end if;
    end loop;
  end if;

  for v_node in
    with recursive selected_tree(id, depth) as (
      select id, 0
        from public.workforce_allocation_nodes
       where (p_scope_type = 'SUBWORK'
              and subwork_id = v_subwork.id
              and parent_id is null)
          or (p_scope_type = 'NODE' and id = v_source_node.id)
      union all
      select child.id, parent.depth + 1
        from public.workforce_allocation_nodes child
        join selected_tree parent on child.parent_id = parent.id
    )
    select source_node.*
      from selected_tree
      join public.workforce_allocation_nodes source_node on source_node.id = selected_tree.id
     order by selected_tree.depth, source_node.sort_order, source_node.name
  loop
    insert into public.workforce_allocation_simulation_nodes
      (id, simulation_id, source_node_id, subwork_id, parent_id, node_type, name,
       leader, supervisor, role_name, role_level, active, sort_order, created_by, updated_by)
    select v_node.id,
           v_simulation_id,
           v_node.id,
           v_node.subwork_id,
           v_node.parent_id,
           v_node.node_type,
           v_node.name,
           v_node.leader,
           v_node.supervisor,
           role.name,
           role.level,
           v_node.active,
           v_node.sort_order,
           auth.uid(),
           auth.uid()
      from (select 1) seed
      left join public.workforce_allocation_roles role
        on role.id = v_node.workforce_role_id;
  end loop;

  -- Copia os ocupantes oficiais das posições deste ramo, sem deslocar alguém
  -- que já tenha sido alocado em outra posição no cenário.
  insert into public.workforce_allocation_simulation_assignments
    (simulation_id, employee_id, position_id, created_by, updated_by)
  select v_simulation_id, link.employee_id, copied_position.id, auth.uid(), auth.uid()
    from public.workforce_allocation_links link
    join public.workforce_allocation_nodes source_position
      on source_position.id = link.position_id
    join public.workforce_allocation_simulation_nodes copied_position
      on copied_position.simulation_id = v_simulation_id
     and copied_position.source_node_id = source_position.id
   where link.ended_at is null
     and source_position.node_type = 'POSITION'
     and source_position.work_id = p_work_id
     and (
       (p_scope_type = 'SUBWORK' and source_position.subwork_id = v_subwork.id)
       or (p_scope_type = 'NODE' and exists (
         with recursive selected_tree(id) as (
           select v_source_node.id
           union all
           select child.id
             from public.workforce_allocation_nodes child
             join selected_tree parent on child.parent_id = parent.id
         )
         select 1 from selected_tree where id = source_position.id
       ))
     )
     and public.current_profile_can_view_employee(link.employee_id)
     and not exists (
       select 1
         from public.workforce_allocation_simulation_assignments assigned
        where assigned.simulation_id = v_simulation_id
          and assigned.employee_id = link.employee_id
     )
   on conflict do nothing;

  return v_simulation_id;
end;
$$;

revoke all on function public.copy_workforce_allocation_simulation_scope(uuid, text, uuid)
  from public, anon;
grant execute on function public.copy_workforce_allocation_simulation_scope(uuid, text, uuid)
  to authenticated;

commit;
