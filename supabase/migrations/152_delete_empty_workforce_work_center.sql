-- Permite excluir um centro de trabalho vazio, removendo suas posições e
-- respectivos vínculos históricos. Vínculos ativos continuam bloqueando a
-- exclusão para evitar que funcionários fiquem sem alocação.
begin;

create or replace function public.delete_workforce_allocation_subtree(p_node_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_node public.workforce_allocation_nodes%rowtype;
  v_descendant record;
begin
  if not (
    public.current_profile_has_permission('rh.allocations.delete')
    and public.current_profile_has_permission('rh.allocations.view')
  ) then
    raise exception 'Você não tem permissão para excluir estrutura de alocação.';
  end if;
  if public.current_profile_is_external() then
    raise exception 'Usuários externos não podem excluir estrutura de alocação.';
  end if;

  select * into v_node
    from public.workforce_allocation_nodes
   where id = p_node_id
   for update;
  if not found then
    raise exception 'Item da estrutura não encontrado.';
  end if;

  -- Trava toda a subárvore para evitar uma alocação concorrente durante a
  -- validação e a exclusão.
  for v_descendant in
    with recursive subtree(id, depth) as (
      select p_node_id, 0
      union all
      select child.id, parent.depth + 1
        from public.workforce_allocation_nodes child
        join subtree parent on child.parent_id = parent.id
    )
    select id from subtree order by depth desc, id
  loop
    perform 1
      from public.workforce_allocation_nodes
     where id = v_descendant.id
     for update;
  end loop;

  if v_node.node_type = 'WORK_CENTER' then
    if exists (
      with recursive subtree(id) as (
        select p_node_id
        union all
        select child.id
          from public.workforce_allocation_nodes child
          join subtree parent on child.parent_id = parent.id
      )
      select 1
        from public.workforce_allocation_links link
        join subtree on subtree.id = link.position_id
       where link.ended_at is null
    ) then
      raise exception 'Este centro de trabalho possui funcionário(s) alocado(s). Desvincule todos os funcionários antes de excluir.';
    end if;

    -- O usuário confirmou a exclusão: remove apenas vínculos já encerrados
    -- pertencentes às posições deste centro, preservando outros históricos.
    delete from public.workforce_allocation_links
     where ended_at is not null
       and position_id in (
         with recursive subtree(id, node_type) as (
           select id, node_type
             from public.workforce_allocation_nodes
            where id = p_node_id
           union all
           select child.id, child.node_type
             from public.workforce_allocation_nodes child
             join subtree parent on child.parent_id = parent.id
         )
         select id from subtree where node_type = 'POSITION'
       );
  elsif exists (
    with recursive subtree(id) as (
      select p_node_id
      union all
      select child.id
        from public.workforce_allocation_nodes child
        join subtree parent on child.parent_id = parent.id
    )
    select 1
      from public.workforce_allocation_links link
      join subtree on subtree.id = link.position_id
  ) then
    raise exception 'Esta estrutura possui histórico de alocação e não pode ser excluída. Inative-a para preservar o histórico.';
  end if;

  for v_descendant in
    with recursive subtree(id, depth) as (
      select p_node_id, 0
      union all
      select child.id, parent.depth + 1
        from public.workforce_allocation_nodes child
        join subtree parent on child.parent_id = parent.id
    )
    select id from subtree order by depth desc
  loop
    delete from public.workforce_allocation_nodes where id = v_descendant.id;
  end loop;
end;
$$;

revoke all on function public.delete_workforce_allocation_subtree(uuid)
  from public, anon;
grant execute on function public.delete_workforce_allocation_subtree(uuid)
  to authenticated;

commit;
