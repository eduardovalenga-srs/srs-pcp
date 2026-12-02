-- =============================================================
-- 127_create_client_with_cost_tables.sql
-- A new Obra (CLIENT root) must be created with both tax and benefit tables.
-- The insert and assignments are atomic to prevent partially configured roots.
-- =============================================================
begin;

create or replace function public.create_workforce_cost_client_with_tables(
  p_name text,
  p_tax_table_id uuid,
  p_benefit_table_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client_id uuid;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.clients.manage')
     or not public.current_profile_has_permission('rh.costs.manage') then
    raise exception 'É necessário ter permissão para gerenciar obras e tabelas de custos.';
  end if;

  if btrim(coalesce(p_name, '')) = '' then
    raise exception 'Informe o nome da obra.';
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

  insert into public.employee_allocation_nodes (
    company_code,
    company_name,
    parent_id,
    node_type,
    name,
    created_by,
    updated_by
  ) values (
    'CLIENTES',
    'Clientes',
    null,
    'CLIENT',
    btrim(p_name),
    auth.uid(),
    auth.uid()
  )
  returning id into v_client_id;

  insert into public.workforce_tax_table_assignments (
    client_id, tax_table_id, valid_from, updated_by
  ) values (
    v_client_id, p_tax_table_id, current_date, auth.uid()
  );

  insert into public.workforce_benefit_table_assignments (
    client_id, benefit_table_id, valid_from, updated_by
  ) values (
    v_client_id, p_benefit_table_id, current_date, auth.uid()
  );

  return v_client_id;
end;
$$;

revoke all on function public.create_workforce_cost_client_with_tables(text, uuid, uuid)
  from public, anon;
grant execute on function public.create_workforce_cost_client_with_tables(text, uuid, uuid)
  to authenticated;

commit;
