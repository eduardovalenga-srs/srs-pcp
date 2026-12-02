-- =============================================================
-- 128_save_client_cost_tables.sql
-- Atomically update an existing Obra's tax and benefit table assignments.
-- =============================================================
begin;

create or replace function public.save_workforce_client_cost_tables(
  p_client_id uuid,
  p_tax_table_id uuid,
  p_benefit_table_id uuid,
  p_valid_from date
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.clients.manage')
     or not public.current_profile_has_permission('rh.costs.manage') then
    raise exception 'É necessário ter permissão para gerenciar obras e tabelas de custos.';
  end if;
  if p_valid_from is null then
    raise exception 'Informe a data de vigência.';
  end if;
  if not exists (
    select 1 from public.employee_allocation_nodes
     where id = p_client_id and node_type = 'CLIENT' and active
  ) then
    raise exception 'Selecione uma obra ativa.';
  end if;
  if not exists (
    select 1 from public.workforce_tax_tables where id = p_tax_table_id and active
  ) then
    raise exception 'Selecione uma tabela de tributos ativa.';
  end if;
  if not exists (
    select 1 from public.workforce_benefit_tables where id = p_benefit_table_id and active
  ) then
    raise exception 'Selecione uma tabela de benefícios ativa.';
  end if;

  perform public.save_workforce_tax_table_clients(
    p_tax_table_id, array[p_client_id], p_valid_from, null
  );
  perform public.save_workforce_benefit_table_clients(
    p_benefit_table_id, array[p_client_id], p_valid_from, null
  );
end;
$$;

revoke all on function public.save_workforce_client_cost_tables(uuid, uuid, uuid, date)
  from public, anon;
grant execute on function public.save_workforce_client_cost_tables(uuid, uuid, uuid, date)
  to authenticated;

commit;
