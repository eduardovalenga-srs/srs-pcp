-- =============================================================
-- 129_edit_client_cost_tables_together.sql
-- Atomic edit of an Obra's name and mandatory cost-table assignments.
-- =============================================================
begin;

create or replace function public.update_workforce_client_and_tables(
  p_client_id uuid,
  p_name text,
  p_update_cost_tables boolean,
  p_tax_table_id uuid default null,
  p_benefit_table_id uuid default null,
  p_valid_from date default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.clients.manage') then
    raise exception 'Sem permissão para editar obras.';
  end if;
  if btrim(coalesce(p_name, '')) = '' then
    raise exception 'Informe o nome da obra.';
  end if;

  update public.employee_allocation_nodes
     set name = btrim(p_name),
         updated_by = auth.uid()
   where id = p_client_id
     and node_type = 'CLIENT';
  if not found then
    raise exception 'A obra não foi encontrada.';
  end if;

  if p_update_cost_tables then
    if not public.current_profile_has_permission('rh.costs.manage') then
      raise exception 'Sem permissão para alterar as tabelas de custos.';
    end if;
    if p_tax_table_id is null or p_benefit_table_id is null or p_valid_from is null then
      raise exception 'Selecione as tabelas de tributos e benefícios e informe a vigência.';
    end if;

    perform public.save_workforce_tax_table_clients(
      p_tax_table_id, array[p_client_id], p_valid_from, null
    );
    perform public.save_workforce_benefit_table_clients(
      p_benefit_table_id, array[p_client_id], p_valid_from, null
    );
  end if;
end;
$$;

revoke all on function public.update_workforce_client_and_tables(uuid, text, boolean, uuid, uuid, date)
  from public, anon;
grant execute on function public.update_workforce_client_and_tables(uuid, text, boolean, uuid, uuid, date)
  to authenticated;

commit;
