-- =============================================================
-- 134_screen_scoped_rh_access.sql
-- RH: permissões independentes por tela e operação.
--
-- As chaves amplas antigas permanecem como compatibilidade para usuários
-- ainda não reconfigurados. As novas telas usam chaves próprias; ao salvar
-- um acesso personalizado, os overrides antigos são negados e substituídos
-- pelas permissões granulares escolhidas.
-- =============================================================
begin;

-- Novas chaves de autorização por item do menu.
insert into public.access_profile_permissions (access_profile_id, permission_key)
select access.id, permission.permission_key
  from public.access_profiles access
  join (
    values
      ('ADMIN', 'rh.obras.view'),
      ('ADMIN', 'rh.obras.manage'),
      ('ADMIN', 'rh.subobras.view'),
      ('ADMIN', 'rh.subobras.manage'),
      ('ADMIN', 'rh.cargos.view'),
      ('ADMIN', 'rh.cargos.manage'),
      ('ADMIN', 'rh.tributos.view'),
      ('ADMIN', 'rh.tributos.manage'),
      ('ADMIN', 'rh.beneficios.view'),
      ('ADMIN', 'rh.beneficios.manage'),
      ('ADMIN', 'rh.despesas.view'),
      ('ADMIN', 'rh.despesas.manage'),
      ('GESTOR', 'rh.obras.view'),
      ('GESTOR', 'rh.obras.manage'),
      ('GESTOR', 'rh.subobras.view'),
      ('GESTOR', 'rh.subobras.manage'),
      ('GESTOR', 'rh.cargos.view'),
      ('GESTOR', 'rh.cargos.manage'),
      ('GESTOR', 'rh.tributos.view'),
      ('GESTOR', 'rh.tributos.manage'),
      ('GESTOR', 'rh.beneficios.view'),
      ('GESTOR', 'rh.beneficios.manage'),
      ('GESTOR', 'rh.despesas.view'),
      ('GESTOR', 'rh.despesas.manage')
  ) as permission(role_key, permission_key)
    on permission.role_key = access.role_key
on conflict (access_profile_id, permission_key) do nothing;

-- Preserva o acesso efetivo dos usuários que já têm overrides individuais
-- sobre as permissões amplas, inclusive negações explícitas. As permissões
-- específicas recém-semeadas no perfil não podem sobrepor esses overrides.
with legacy_effective as (
  select
    profile.id,
    profile.role,
    coalesce(
      (select override.allowed
         from public.user_permission_overrides override
        where override.profile_id = profile.id
          and override.permission_key = 'rh.clients.view'),
      exists (
        select 1 from public.access_profile_permissions permission
         where permission.access_profile_id = profile.access_profile_id
           and permission.permission_key = 'rh.clients.view'
      ),
      false
    ) as clients_view,
    coalesce(
      (select override.allowed
         from public.user_permission_overrides override
        where override.profile_id = profile.id
          and override.permission_key = 'rh.clients.manage'),
      exists (
        select 1 from public.access_profile_permissions permission
         where permission.access_profile_id = profile.access_profile_id
           and permission.permission_key = 'rh.clients.manage'
      ),
      false
    ) as clients_manage,
    coalesce(
      (select override.allowed
         from public.user_permission_overrides override
        where override.profile_id = profile.id
          and override.permission_key = 'rh.costs.view'),
      exists (
        select 1 from public.access_profile_permissions permission
         where permission.access_profile_id = profile.access_profile_id
           and permission.permission_key = 'rh.costs.view'
      ),
      false
    ) as costs_view,
    coalesce(
      (select override.allowed
         from public.user_permission_overrides override
        where override.profile_id = profile.id
          and override.permission_key = 'rh.costs.manage'),
      exists (
        select 1 from public.access_profile_permissions permission
         where permission.access_profile_id = profile.access_profile_id
           and permission.permission_key = 'rh.costs.manage'
      ),
      false
    ) as costs_manage,
    coalesce(
      (select override.allowed
         from public.user_permission_overrides override
        where override.profile_id = profile.id
          and override.permission_key = 'rh.recruitment.view'),
      exists (
        select 1 from public.access_profile_permissions permission
         where permission.access_profile_id = profile.access_profile_id
           and permission.permission_key = 'rh.recruitment.view'
      ),
      false
    ) as recruitment_view,
    coalesce(
      (select override.allowed
         from public.user_permission_overrides override
        where override.profile_id = profile.id
          and override.permission_key = 'rh.recruitment.manage'),
      exists (
        select 1 from public.access_profile_permissions permission
         where permission.access_profile_id = profile.access_profile_id
           and permission.permission_key = 'rh.recruitment.manage'
      ),
      false
    ) as recruitment_manage
  from public.profiles profile
  where profile.role <> 'ADMIN'
),
desired_permissions as (
  select id, 'rh.obras.view'::text as permission_key,
         (clients_view or clients_manage) as allowed
    from legacy_effective
  union all
  select id, 'rh.obras.manage', clients_manage from legacy_effective
  union all
  select id, 'rh.subobras.view', (clients_view or clients_manage) from legacy_effective
  union all
  select id, 'rh.subobras.manage', clients_manage from legacy_effective
  union all
  select id, 'rh.cargos.view',
         (costs_view or costs_manage)
    from legacy_effective
  union all
  select id, 'rh.cargos.manage', costs_manage
    from legacy_effective
  union all
  select id, 'rh.tributos.view', (costs_view or costs_manage)
    from legacy_effective
  union all
  select id, 'rh.tributos.manage', costs_manage from legacy_effective
  union all
  select id, 'rh.beneficios.view', (costs_view or costs_manage)
    from legacy_effective
  union all
  select id, 'rh.beneficios.manage', costs_manage from legacy_effective
  union all
  select id, 'rh.despesas.view', (costs_view or costs_manage)
    from legacy_effective
  union all
  select id, 'rh.despesas.manage', costs_manage from legacy_effective
)
insert into public.user_permission_overrides (profile_id, permission_key, allowed)
select desired.id, desired.permission_key, desired.allowed
  from desired_permissions desired
  join public.profiles profile on profile.id = desired.id
 where desired.allowed is distinct from exists (
   select 1
     from public.access_profile_permissions permission
    where permission.access_profile_id = profile.access_profile_id
      and permission.permission_key = desired.permission_key
 )
on conflict (profile_id, permission_key)
do update set allowed = excluded.allowed;

-- Permissões antigas e novos menus continuam interoperáveis no banco:
-- tela específica OU permissão ampla legada explicitamente concedida.
create or replace function public.current_profile_has_permission(p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select
      (
        profile.role = 'ADMIN'
        or coalesce(
          (select override.allowed
             from public.user_permission_overrides override
            where override.profile_id = profile.id
              and override.permission_key = p_key),
          exists (
            select 1
              from public.access_profile_permissions permission
             where permission.access_profile_id = profile.access_profile_id
               and permission.permission_key = p_key
          ),
          false
        )
      )
      and (p_key not in ('users.manage', 'settings.manage') or profile.role = 'ADMIN')
    from public.profiles profile
    where profile.id = auth.uid()
      and profile.active
  ), false)
  and (
    not public.current_profile_is_external()
    or p_key in (
      'rh.employees.view',
      'rh.allocations.view',
      'rh.allocations.create_location',
      'rh.allocations.create_shift',
      'rh.allocations.create_area',
      'rh.allocations.create_position',
      'rh.recruitment.view'
    )
  );
$$;

revoke all on function public.current_profile_has_permission(text) from public, anon;
grant execute on function public.current_profile_has_permission(text) to authenticated;

-- Clients and locations share a table, but authorization follows node type.
drop policy if exists "employee_allocation_nodes_select" on public.employee_allocation_nodes;
create policy "employee_allocation_nodes_select" on public.employee_allocation_nodes
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.allocations.view')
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

drop policy if exists "employee_allocation_nodes_insert" on public.employee_allocation_nodes;
create policy "employee_allocation_nodes_insert" on public.employee_allocation_nodes
  for insert to authenticated
  with check (
    (
    (
      case node_type
        when 'CLIENT' then
          public.current_profile_has_permission('rh.obras.manage')
          and public.current_profile_has_permission('rh.obras.view')
        when 'LOCATION' then
          (
            public.current_profile_has_permission('rh.subobras.manage')
            and public.current_profile_has_permission('rh.subobras.view')
          )
          or (
            public.current_profile_has_permission('rh.allocations.create_location')
            and public.current_profile_has_permission('rh.allocations.view')
          )
        when 'SHIFT' then
          public.current_profile_has_permission('rh.allocations.create_shift')
          and public.current_profile_has_permission('rh.allocations.view')
        when 'AREA' then
          public.current_profile_has_permission('rh.allocations.create_area')
          and public.current_profile_has_permission('rh.allocations.view')
        when 'POSITION' then
          public.current_profile_has_permission('rh.allocations.create_position')
          and public.current_profile_has_permission('rh.allocations.view')
        else
          public.current_profile_has_permission('rh.allocations.create_client')
          and public.current_profile_has_permission('rh.allocations.view')
      end
    )
    or (
      node_type in ('CLIENT', 'LOCATION')
      and public.current_profile_has_permission('rh.clients.manage')
    )
    )
    and (
      node_type = 'CLIENT'
      or public.current_profile_can_access_node(parent_id)
      or not public.current_profile_is_external()
    )
    and (
      node_type <> 'CLIENT'
      or not public.current_profile_is_external()
    )
  );

drop policy if exists "employee_allocation_nodes_update" on public.employee_allocation_nodes;
create policy "employee_allocation_nodes_update" on public.employee_allocation_nodes
  for update to authenticated
  using (
    (
      case node_type
        when 'CLIENT' then
          (
            public.current_profile_has_permission('rh.obras.manage')
            and public.current_profile_has_permission('rh.obras.view')
          )
          or public.current_profile_has_permission('rh.clients.manage')
        when 'LOCATION' then
          (
            public.current_profile_has_permission('rh.subobras.manage')
            and public.current_profile_has_permission('rh.subobras.view')
          )
          or public.current_profile_has_permission('rh.clients.manage')
        else
          (
            public.current_profile_has_permission('rh.allocations.edit')
            or public.current_profile_has_permission('rh.allocations.deactivate')
          )
          and public.current_profile_has_permission('rh.allocations.view')
      end
    )
    and (
      not public.current_profile_is_external()
      or public.current_profile_can_access_node(id)
    )
  )
  with check (
    case node_type
      when 'CLIENT' then
        (
          public.current_profile_has_permission('rh.obras.manage')
          and public.current_profile_has_permission('rh.obras.view')
        )
        or public.current_profile_has_permission('rh.clients.manage')
      when 'LOCATION' then
        (
          public.current_profile_has_permission('rh.subobras.manage')
          and public.current_profile_has_permission('rh.subobras.view')
        )
        or public.current_profile_has_permission('rh.clients.manage')
      else
        (
          public.current_profile_has_permission('rh.allocations.edit')
          or public.current_profile_has_permission('rh.allocations.deactivate')
        )
        and public.current_profile_has_permission('rh.allocations.view')
    end
  );

-- RLS não diferencia colunas em UPDATE. A trigger também passa a verificar
-- a permissão granular apropriada ao tipo do nó.
create or replace function public.enforce_employee_allocation_update_permission()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_edit_changed boolean;
  v_active_changed boolean;
  v_can_edit boolean;
  v_can_deactivate boolean;
begin
  v_edit_changed :=
    old.company_code is distinct from new.company_code
    or old.company_name is distinct from new.company_name
    or old.parent_id is distinct from new.parent_id
    or old.node_type is distinct from new.node_type
    or old.name is distinct from new.name
    or old.location_leader is distinct from new.location_leader
    or old.location_supervisor is distinct from new.location_supervisor
    or old.sort_order is distinct from new.sort_order;
  v_active_changed := old.active is distinct from new.active;

  v_can_edit := case old.node_type
    when 'CLIENT' then
      (
        public.current_profile_has_permission('rh.obras.manage')
        and public.current_profile_has_permission('rh.obras.view')
      )
      or public.current_profile_has_permission('rh.clients.manage')
    when 'LOCATION' then
      (
        public.current_profile_has_permission('rh.subobras.manage')
        and public.current_profile_has_permission('rh.subobras.view')
      )
      or public.current_profile_has_permission('rh.clients.manage')
    else
      public.current_profile_has_permission('rh.allocations.edit')
      and public.current_profile_has_permission('rh.allocations.view')
  end;
  v_can_deactivate := case old.node_type
    when 'CLIENT' then
      (
        public.current_profile_has_permission('rh.obras.manage')
        and public.current_profile_has_permission('rh.obras.view')
      )
      or public.current_profile_has_permission('rh.clients.manage')
    when 'LOCATION' then
      (
        public.current_profile_has_permission('rh.subobras.manage')
        and public.current_profile_has_permission('rh.subobras.view')
      )
      or public.current_profile_has_permission('rh.clients.manage')
    else
      public.current_profile_has_permission('rh.allocations.deactivate')
      and public.current_profile_has_permission('rh.allocations.view')
  end;

  if v_edit_changed and not v_can_edit then
    raise exception 'Você não tem permissão para editar este item da árvore.';
  end if;
  if v_active_changed and not v_can_deactivate then
    raise exception 'Você não tem permissão para alterar o status deste item da árvore.';
  end if;
  return new;
end;
$$;

-- Ações de cadastro/edição exigem também acesso à lista. A importação
-- permanece uma operação independente, pois tem uma tela e uma permissão
-- próprias.
drop policy if exists "employees_insert_admin" on public.employees;
create policy "employees_insert_admin" on public.employees
  for insert to authenticated
  with check (
    (
      (
        public.current_profile_has_permission('rh.employees.create')
        and public.current_profile_has_permission('rh.employees.view')
      )
      or public.current_profile_has_permission('rh.employees.import')
    )
    and not public.current_profile_is_external()
    and public.current_profile_company_allowed(company_code)
  );

drop policy if exists "employees_update_admin" on public.employees;
create policy "employees_update_admin" on public.employees
  for update to authenticated
  using (
    (
      (
        public.current_profile_has_permission('rh.employees.edit')
        and public.current_profile_has_permission('rh.employees.view')
      )
      or public.current_profile_has_permission('rh.employees.import')
    )
    and not public.current_profile_is_external()
    and public.current_profile_company_allowed(company_code)
  )
  with check (
    (
      (
        public.current_profile_has_permission('rh.employees.edit')
        and public.current_profile_has_permission('rh.employees.view')
      )
      or public.current_profile_has_permission('rh.employees.import')
    )
    and not public.current_profile_is_external()
    and public.current_profile_company_allowed(company_code)
  );

drop policy if exists "employees_delete_admin" on public.employees;
create policy "employees_delete_admin" on public.employees
  for delete to authenticated
  using (
    public.current_profile_has_permission('rh.employees.edit')
    and public.current_profile_has_permission('rh.employees.view')
    and not public.current_profile_is_external()
    and public.current_profile_company_allowed(company_code)
  );

-- Custos gerais são lidos apenas por permissão legada ampla. As telas
-- granulares leem linhas por categoria/tabela, sem abrir as demais categorias.
drop policy if exists "cost_items_select" on public.cost_items;
create policy "cost_items_select" on public.cost_items
  for select to authenticated
  using (
    public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or case category
      when 'TRIBUTO' then
        public.current_profile_has_permission('rh.tributos.view')
        or public.current_profile_has_permission('rh.tributos.manage')
      when 'BENEFICIO' then
        public.current_profile_has_permission('rh.beneficios.view')
        or public.current_profile_has_permission('rh.beneficios.manage')
      else
        public.current_profile_has_permission('rh.despesas.view')
        or public.current_profile_has_permission('rh.despesas.manage')
    end
  );

drop policy if exists "cost_items_write" on public.cost_items;
create policy "cost_items_write" on public.cost_items
  for all to authenticated
  using (
    public.current_profile_has_permission('rh.costs.manage')
    or case category
      when 'TRIBUTO' then
        public.current_profile_has_permission('rh.tributos.manage')
        and public.current_profile_has_permission('rh.tributos.view')
      when 'BENEFICIO' then
        public.current_profile_has_permission('rh.beneficios.manage')
        and public.current_profile_has_permission('rh.beneficios.view')
      else
        public.current_profile_has_permission('rh.despesas.manage')
        and public.current_profile_has_permission('rh.despesas.view')
    end
  )
  with check (
    public.current_profile_has_permission('rh.costs.manage')
    or case category
      when 'TRIBUTO' then
        public.current_profile_has_permission('rh.tributos.manage')
        and public.current_profile_has_permission('rh.tributos.view')
      when 'BENEFICIO' then
        public.current_profile_has_permission('rh.beneficios.manage')
        and public.current_profile_has_permission('rh.beneficios.view')
      else
        public.current_profile_has_permission('rh.despesas.manage')
        and public.current_profile_has_permission('rh.despesas.view')
    end
  );

drop policy if exists "workforce_cost_settings_select" on public.workforce_cost_settings;
create policy "workforce_cost_settings_select" on public.workforce_cost_settings
  for select to authenticated
  using (
    public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or public.current_profile_has_permission('rh.cargos.view')
    or public.current_profile_has_permission('rh.cargos.manage')
  );

drop policy if exists "workforce_cost_settings_write" on public.workforce_cost_settings;
create policy "workforce_cost_settings_write" on public.workforce_cost_settings
  for all to authenticated
  using (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      public.current_profile_has_permission('rh.cargos.manage')
      and public.current_profile_has_permission('rh.cargos.view')
    )
  )
  with check (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      public.current_profile_has_permission('rh.cargos.manage')
      and public.current_profile_has_permission('rh.cargos.view')
    )
  );

-- Vagas e cargos aprovados usam tabelas compartilhadas; os guards distinguem
-- os módulos, preservando a permissão antiga de recrutamento/custos.
drop policy if exists "recruitment_approved_roles_select"
  on public.recruitment_approved_roles;
create policy "recruitment_approved_roles_select"
  on public.recruitment_approved_roles
  for select to authenticated
  using (
    public.can_manage_recruitment()
    or public.current_profile_has_permission('rh.cargos.view')
    or public.current_profile_has_permission('rh.cargos.manage')
    or public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
  );

drop policy if exists "recruitment_approved_roles_insert"
  on public.recruitment_approved_roles;
create policy "recruitment_approved_roles_insert"
  on public.recruitment_approved_roles
  for insert to authenticated
  with check (
    (
      public.current_profile_has_permission('rh.cargos.manage')
      and public.current_profile_has_permission('rh.cargos.view')
    )
    or public.current_profile_has_permission('rh.costs.manage')
  );

drop policy if exists "recruitment_approved_roles_update"
  on public.recruitment_approved_roles;
create policy "recruitment_approved_roles_update"
  on public.recruitment_approved_roles
  for update to authenticated
  using (
    (
      public.current_profile_has_permission('rh.cargos.manage')
      and public.current_profile_has_permission('rh.cargos.view')
    )
    or public.current_profile_has_permission('rh.costs.manage')
  )
  with check (
    (
      public.current_profile_has_permission('rh.cargos.manage')
      and public.current_profile_has_permission('rh.cargos.view')
    )
    or public.current_profile_has_permission('rh.costs.manage')
  );

drop policy if exists "recruitment_functions_select"
  on public.recruitment_functions;
create policy "recruitment_functions_select"
  on public.recruitment_functions
  for select to authenticated
  using (
    public.can_manage_recruitment()
    or public.current_profile_has_permission('rh.cargos.view')
    or public.current_profile_has_permission('rh.cargos.manage')
    or public.current_profile_has_permission('rh.recruitment.view')
    or public.current_profile_has_permission('rh.recruitment.manage')
    or public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
  );

drop policy if exists "recruitment_functions_insert"
  on public.recruitment_functions;
create policy "recruitment_functions_insert"
  on public.recruitment_functions
  for insert to authenticated
  with check (
    (
      public.current_profile_has_permission('rh.cargos.manage')
      and public.current_profile_has_permission('rh.cargos.view')
    )
    or public.current_profile_has_permission('rh.costs.manage')
  );

drop policy if exists "recruitment_functions_update"
  on public.recruitment_functions;
create policy "recruitment_functions_update"
  on public.recruitment_functions
  for update to authenticated
  using (
    (
      public.current_profile_has_permission('rh.cargos.manage')
      and public.current_profile_has_permission('rh.cargos.view')
    )
    or public.current_profile_has_permission('rh.costs.manage')
  )
  with check (
    (
      public.current_profile_has_permission('rh.cargos.manage')
      and public.current_profile_has_permission('rh.cargos.view')
    )
    or public.current_profile_has_permission('rh.costs.manage')
  );

drop policy if exists recruitment_functions_select_gate
  on public.recruitment_functions;
create policy recruitment_functions_select_gate
  on public.recruitment_functions
  as restrictive for select to authenticated
  using (
    public.current_profile_has_permission('rh.cargos.view')
    or public.current_profile_has_permission('rh.cargos.manage')
    or public.current_profile_has_permission('rh.recruitment.view')
    or public.current_profile_has_permission('rh.recruitment.manage')
    or public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
  );

drop policy if exists permission_gate_select
  on public.recruitment_approved_roles;
create policy permission_gate_select
  on public.recruitment_approved_roles
  as restrictive for select to authenticated
  using (
    public.current_profile_has_permission('rh.cargos.view')
    or public.current_profile_has_permission('rh.cargos.manage')
    or public.current_profile_has_permission('rh.recruitment.view')
    or public.current_profile_has_permission('rh.recruitment.manage')
    or public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
  );

-- Tabelas tributárias: visualização e escrita independentes dos demais menus.
drop policy if exists workforce_tax_tables_select on public.workforce_tax_tables;
create policy workforce_tax_tables_select on public.workforce_tax_tables
  for select to authenticated
  using (
    public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or public.current_profile_has_permission('rh.tributos.view')
    or public.current_profile_has_permission('rh.tributos.manage')
  );
drop policy if exists workforce_tax_tables_write on public.workforce_tax_tables;
create policy workforce_tax_tables_write on public.workforce_tax_tables
  for all to authenticated
  using (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      public.current_profile_has_permission('rh.tributos.manage')
      and public.current_profile_has_permission('rh.tributos.view')
    )
  )
  with check (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      public.current_profile_has_permission('rh.tributos.manage')
      and public.current_profile_has_permission('rh.tributos.view')
    )
  );

drop policy if exists workforce_tax_table_items_select on public.workforce_tax_table_items;
create policy workforce_tax_table_items_select on public.workforce_tax_table_items
  for select to authenticated
  using (
    public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or public.current_profile_has_permission('rh.tributos.view')
    or public.current_profile_has_permission('rh.tributos.manage')
  );
drop policy if exists workforce_tax_table_items_write on public.workforce_tax_table_items;
create policy workforce_tax_table_items_write on public.workforce_tax_table_items
  for all to authenticated
  using (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      public.current_profile_has_permission('rh.tributos.manage')
      and public.current_profile_has_permission('rh.tributos.view')
    )
  )
  with check (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      public.current_profile_has_permission('rh.tributos.manage')
      and public.current_profile_has_permission('rh.tributos.view')
    )
  );

drop policy if exists workforce_tax_table_assignments_select
  on public.workforce_tax_table_assignments;
create policy workforce_tax_table_assignments_select
  on public.workforce_tax_table_assignments
  for select to authenticated
  using (
    public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or public.current_profile_has_permission('rh.tributos.view')
    or public.current_profile_has_permission('rh.tributos.manage')
  );
drop policy if exists workforce_tax_table_assignments_write
  on public.workforce_tax_table_assignments;
create policy workforce_tax_table_assignments_write
  on public.workforce_tax_table_assignments
  for all to authenticated
  using (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      public.current_profile_has_permission('rh.tributos.manage')
      and public.current_profile_has_permission('rh.tributos.view')
    )
  )
  with check (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      public.current_profile_has_permission('rh.tributos.manage')
      and public.current_profile_has_permission('rh.tributos.view')
    )
  );

-- Tabelas de benefícios.
drop policy if exists workforce_benefit_tables_select on public.workforce_benefit_tables;
create policy workforce_benefit_tables_select on public.workforce_benefit_tables
  for select to authenticated
  using (
    public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or public.current_profile_has_permission('rh.beneficios.view')
    or public.current_profile_has_permission('rh.beneficios.manage')
  );
drop policy if exists workforce_benefit_tables_write on public.workforce_benefit_tables;
create policy workforce_benefit_tables_write on public.workforce_benefit_tables
  for all to authenticated
  using (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      public.current_profile_has_permission('rh.beneficios.manage')
      and public.current_profile_has_permission('rh.beneficios.view')
    )
  )
  with check (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      public.current_profile_has_permission('rh.beneficios.manage')
      and public.current_profile_has_permission('rh.beneficios.view')
    )
  );

drop policy if exists workforce_benefit_assignments_select
  on public.workforce_benefit_table_assignments;
create policy workforce_benefit_assignments_select
  on public.workforce_benefit_table_assignments
  for select to authenticated
  using (
    public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or public.current_profile_has_permission('rh.beneficios.view')
    or public.current_profile_has_permission('rh.beneficios.manage')
  );
drop policy if exists workforce_benefit_assignments_write
  on public.workforce_benefit_table_assignments;
create policy workforce_benefit_assignments_write
  on public.workforce_benefit_table_assignments
  for all to authenticated
  using (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      public.current_profile_has_permission('rh.beneficios.manage')
      and public.current_profile_has_permission('rh.beneficios.view')
    )
  )
  with check (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      public.current_profile_has_permission('rh.beneficios.manage')
      and public.current_profile_has_permission('rh.beneficios.view')
    )
  );

-- Reescreve verificações em funções SECURITY DEFINER existentes, mantendo
-- seus corpos e trocando apenas o gate amplo pelo gate específico + legado.
do $migration$
declare
  item record;
  definition text;
  old_clients text := 'public.current_profile_has_permission(''rh.clients.manage'')';
  old_costs text := 'public.current_profile_has_permission(''rh.costs.manage'')';
  new_clients text;
  new_costs text;
begin
  for item in
    select proc.oid, proc.proname
      from pg_proc proc
      join pg_namespace ns on ns.oid = proc.pronamespace
     where ns.nspname = 'public'
       and proc.proname = any (array[
         'save_workforce_tax_table_clients',
         'save_workforce_tax_table_with_rates',
         'save_workforce_tax_table_locations',
         'save_workforce_benefit_table',
         'save_workforce_benefit_table_clients',
         'save_workforce_benefit_table_locations',
         'save_workforce_function_with_levels',
         'create_global_workforce_function_with_levels',
         'save_workforce_cost_settings',
         'create_workforce_cost_client_with_tables',
         'save_workforce_client_cost_tables',
         'update_workforce_client_and_tables',
         'save_workforce_location_cost_tables'
       ])
  loop
    definition := pg_get_functiondef(item.oid);
    new_clients := case
      when item.proname = 'save_workforce_location_cost_tables'
        then '((public.current_profile_has_permission(''rh.subobras.manage'') and public.current_profile_has_permission(''rh.subobras.view'')) or public.current_profile_has_permission(''rh.clients.manage''))'
      else '((public.current_profile_has_permission(''rh.obras.manage'') and public.current_profile_has_permission(''rh.obras.view'')) or public.current_profile_has_permission(''rh.clients.manage''))'
    end;
    new_costs := case
      when item.proname in (
        'save_workforce_tax_table_clients',
        'save_workforce_tax_table_with_rates',
        'save_workforce_tax_table_locations'
      ) then '((public.current_profile_has_permission(''rh.tributos.manage'') and public.current_profile_has_permission(''rh.tributos.view'')) or public.current_profile_has_permission(''rh.costs.manage''))'
      when item.proname in (
        'save_workforce_benefit_table',
        'save_workforce_benefit_table_clients',
        'save_workforce_benefit_table_locations'
      ) then '((public.current_profile_has_permission(''rh.beneficios.manage'') and public.current_profile_has_permission(''rh.beneficios.view'')) or public.current_profile_has_permission(''rh.costs.manage''))'
      when item.proname in (
        'create_workforce_cost_client_with_tables',
        'save_workforce_client_cost_tables',
        'update_workforce_client_and_tables',
        'save_workforce_location_cost_tables'
      ) then '((public.current_profile_has_permission(''rh.tributos.manage'') and public.current_profile_has_permission(''rh.tributos.view'') and public.current_profile_has_permission(''rh.beneficios.manage'') and public.current_profile_has_permission(''rh.beneficios.view'')) or public.current_profile_has_permission(''rh.costs.manage''))'
      else '((public.current_profile_has_permission(''rh.cargos.manage'') and public.current_profile_has_permission(''rh.cargos.view'')) or public.current_profile_has_permission(''rh.costs.manage''))'
    end;
    definition := replace(definition, old_clients, new_clients);
    definition := replace(definition, old_costs, new_costs);
    execute definition;
  end loop;
end
$migration$;

do $migration$
declare
  item record;
  definition text;
  old_permission text;
  new_permission text;
begin
  for item in
    select proc.oid, proc.proname
      from pg_proc proc
      join pg_namespace ns on ns.oid = proc.pronamespace
     where ns.nspname = 'public'
       and proc.proname = any (array[
         'assign_employee_allocation',
         'delete_employee_allocation_subtree'
       ])
  loop
    old_permission := case item.proname
      when 'assign_employee_allocation'
        then 'public.current_profile_has_permission(''rh.allocations.assign'')'
      else 'public.current_profile_has_permission(''rh.allocations.delete'')'
    end;
    new_permission := case item.proname
      when 'assign_employee_allocation'
        then '(public.current_profile_has_permission(''rh.allocations.assign'') and public.current_profile_has_permission(''rh.allocations.view''))'
      else '(public.current_profile_has_permission(''rh.allocations.delete'') and public.current_profile_has_permission(''rh.allocations.view''))'
    end;
    definition := replace(pg_get_functiondef(item.oid), old_permission, new_permission);
    execute definition;
  end loop;
end
$migration$;

commit;
