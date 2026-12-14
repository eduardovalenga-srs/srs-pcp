-- Na simulação, excluir uma estrutura também remove seus níveis inferiores
-- e as alocações simuladas associadas. A estrutura oficial mantém suas regras.
begin;

create or replace function public.delete_workforce_allocation_simulation_subtree(p_node_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_simulation_id uuid;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.allocations.view')
     or not public.current_profile_has_permission('rh.allocations.delete') then
    raise exception 'Sem permissão para excluir estrutura da simulação.';
  end if;

  select simulation_id into v_simulation_id
    from public.workforce_allocation_simulation_nodes
   where id = p_node_id;
  if v_simulation_id is null then
    raise exception 'Item simulado não encontrado.';
  end if;

  -- Serializa a exclusão com alterações de alocação, que também bloqueiam
  -- a linha da simulação antes de modificar os vínculos.
  perform 1
    from public.workforce_allocation_simulations
   where id = v_simulation_id
   for update;
  if not found then
    raise exception 'Simulação não encontrada.';
  end if;

  perform 1
    from public.workforce_allocation_simulation_nodes
   where id = p_node_id
     and simulation_id = v_simulation_id
   for update;
  if not found then
    raise exception 'Item simulado não encontrado.';
  end if;

  -- As FKs ON DELETE CASCADE removem níveis inferiores e alocações simuladas.
  delete from public.workforce_allocation_simulation_nodes
   where id = p_node_id
     and simulation_id = v_simulation_id;
end;
$$;

revoke all on function public.delete_workforce_allocation_simulation_subtree(uuid)
  from public, anon;
grant execute on function public.delete_workforce_allocation_simulation_subtree(uuid)
  to authenticated;

commit;
