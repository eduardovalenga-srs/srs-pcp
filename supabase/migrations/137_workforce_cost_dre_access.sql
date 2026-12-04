-- A nova DRE combina folha individual, alocação e tabelas de custo.
-- Concede leitura somente quando a permissão específica da DRE está ativa,
-- preservando o escopo de empresa já aplicado aos funcionários.
begin;

drop policy if exists "employees_select" on public.employees;
create policy "employees_select" on public.employees
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.employees.view')
      or public.current_profile_has_permission('gerencial.dre_costs.view')
    )
    and public.current_profile_can_view_employee(id)
  );

drop policy if exists "employee_remunerations_select"
  on public.employee_remunerations;
create policy "employee_remunerations_select"
  on public.employee_remunerations
  for select to authenticated
  using (
    (
      public.current_profile_has_permission('rh.employees.remuneration.view')
      or public.current_profile_has_permission('gerencial.dre_costs.view')
    )
    and not public.current_profile_is_external()
    and public.current_profile_can_view_employee(employee_id)
  );

drop policy if exists "employee_allocation_nodes_select"
  on public.employee_allocation_nodes;
create policy "employee_allocation_nodes_select"
  on public.employee_allocation_nodes
  for select to authenticated
  using (
    (
      (
        public.current_profile_has_permission('gerencial.dre_costs.view')
        and not public.current_profile_is_external()
      )
      or public.current_profile_has_permission('rh.allocations.view')
      or (
        node_type = 'CLIENT'
        and (
          public.current_profile_has_permission('rh.obras.view')
          or public.current_profile_has_permission('rh.obras.manage')
          or public.current_profile_has_permission('rh.subobras.view')
          or public.current_profile_has_permission('rh.subobras.manage')
          or public.current_profile_has_permission('rh.cargos.view')
          or public.current_profile_has_permission('rh.cargos.manage')
          or public.current_profile_has_permission('rh.tributos.view')
          or public.current_profile_has_permission('rh.tributos.manage')
          or public.current_profile_has_permission('rh.beneficios.view')
          or public.current_profile_has_permission('rh.beneficios.manage')
          or public.current_profile_has_permission('rh.despesas.view')
          or public.current_profile_has_permission('rh.despesas.manage')
          or public.current_profile_has_permission('rh.clients.view')
          or public.current_profile_has_permission('rh.clients.manage')
        )
      )
      or (
        node_type = 'LOCATION'
        and (
          public.current_profile_has_permission('rh.subobras.view')
          or public.current_profile_has_permission('rh.subobras.manage')
          or public.current_profile_has_permission('rh.cargos.view')
          or public.current_profile_has_permission('rh.cargos.manage')
          or public.current_profile_has_permission('rh.tributos.view')
          or public.current_profile_has_permission('rh.tributos.manage')
          or public.current_profile_has_permission('rh.beneficios.view')
          or public.current_profile_has_permission('rh.beneficios.manage')
          or public.current_profile_has_permission('rh.despesas.view')
          or public.current_profile_has_permission('rh.despesas.manage')
          or public.current_profile_has_permission('rh.clients.view')
          or public.current_profile_has_permission('rh.clients.manage')
        )
      )
    )
    and (
      not public.current_profile_is_external()
      or public.current_profile_can_access_node(id)
    )
  );

drop policy if exists workforce_tax_tables_select on public.workforce_tax_tables;
create policy workforce_tax_tables_select on public.workforce_tax_tables
  for select to authenticated
  using (
    (
      public.current_profile_has_permission('gerencial.dre_costs.view')
      and not public.current_profile_is_external()
    )
    or public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or public.current_profile_has_permission('rh.tributos.view')
    or public.current_profile_has_permission('rh.tributos.manage')
  );

drop policy if exists workforce_tax_table_items_select
  on public.workforce_tax_table_items;
create policy workforce_tax_table_items_select
  on public.workforce_tax_table_items
  for select to authenticated
  using (
    (
      public.current_profile_has_permission('gerencial.dre_costs.view')
      and not public.current_profile_is_external()
    )
    or public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or public.current_profile_has_permission('rh.tributos.view')
    or public.current_profile_has_permission('rh.tributos.manage')
  );

drop policy if exists workforce_tax_table_assignments_select
  on public.workforce_tax_table_assignments;
create policy workforce_tax_table_assignments_select
  on public.workforce_tax_table_assignments
  for select to authenticated
  using (
    (
      public.current_profile_has_permission('gerencial.dre_costs.view')
      and not public.current_profile_is_external()
    )
    or public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or public.current_profile_has_permission('rh.tributos.view')
    or public.current_profile_has_permission('rh.tributos.manage')
  );

drop policy if exists workforce_benefit_tables_select
  on public.workforce_benefit_tables;
create policy workforce_benefit_tables_select
  on public.workforce_benefit_tables
  for select to authenticated
  using (
    (
      public.current_profile_has_permission('gerencial.dre_costs.view')
      and not public.current_profile_is_external()
    )
    or public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or public.current_profile_has_permission('rh.beneficios.view')
    or public.current_profile_has_permission('rh.beneficios.manage')
  );

drop policy if exists workforce_benefit_assignments_select
  on public.workforce_benefit_table_assignments;
create policy workforce_benefit_assignments_select
  on public.workforce_benefit_table_assignments
  for select to authenticated
  using (
    (
      public.current_profile_has_permission('gerencial.dre_costs.view')
      and not public.current_profile_is_external()
    )
    or public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or public.current_profile_has_permission('rh.beneficios.view')
    or public.current_profile_has_permission('rh.beneficios.manage')
  );

drop policy if exists "workforce_cost_settings_select"
  on public.workforce_cost_settings;
create policy "workforce_cost_settings_select"
  on public.workforce_cost_settings
  for select to authenticated
  using (
    (
      public.current_profile_has_permission('gerencial.dre_costs.view')
      and not public.current_profile_is_external()
    )
    or public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or public.current_profile_has_permission('rh.cargos.view')
    or public.current_profile_has_permission('rh.cargos.manage')
  );

commit;
