-- 164) Calculate RH row-visibility scopes once per statement.
--
-- The previous policies called SECURITY DEFINER authorization functions with
-- a table column as an argument. PostgreSQL cannot inline those functions, so
-- the nested profile/company/work checks were repeated for every returned
-- row. These helpers preserve the same scopes while returning a statement-
-- level set that policies can consume through an InitPlan.
begin;

create or replace function public.current_profile_employee_scope_all()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select public.current_profile_is_internal()
     and (
       public.is_admin()
       or not exists (
         select 1
           from public.profile_company_access access
          where access.profile_id = auth.uid()
       )
     );
$$;

create or replace function public.current_profile_company_codes()
returns text[]
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(array_agg(access.company_code), '{}'::text[])
    from public.profile_company_access access
   where access.profile_id = auth.uid();
$$;

create or replace function public.current_profile_workforce_scope_all()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select public.current_profile_is_internal();
$$;

create or replace function public.current_profile_workforce_work_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_work_ids uuid[];
begin
  if not public.current_profile_is_external() then
    return '{}'::uuid[];
  end if;

  select coalesce(array_agg(access.work_id), '{}'::uuid[])
    into v_work_ids
    from public.profile_workforce_allocation_work_access access
   where access.profile_id = auth.uid();

  return v_work_ids;
end;
$function$;

-- Internal users without an all-company grant receive only explicitly
-- granted companies. External users receive only employees with an active
-- assignment in a work granted to their profile.
create or replace function public.current_profile_visible_employee_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_employee_ids uuid[];
  v_company_codes text[];
begin
  if not public.current_profile_is_internal()
     or public.current_profile_employee_scope_all() then
    return '{}'::uuid[];
  end if;

  v_company_codes := public.current_profile_company_codes();
  select coalesce(array_agg(employee.id), '{}'::uuid[])
    into v_employee_ids
    from public.employees employee
   where employee.company_code = any(v_company_codes);

  return v_employee_ids;
end;
$function$;

create or replace function public.current_profile_visible_external_employee_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_employee_ids uuid[];
  v_work_ids uuid[];
begin
  if not public.current_profile_is_external() then
    return '{}'::uuid[];
  end if;

  v_work_ids := public.current_profile_workforce_work_ids();
  select coalesce(array_agg(employee.id), '{}'::uuid[])
    into v_employee_ids
    from public.employees employee
   where exists (
     select 1
       from public.workforce_allocation_links link
       join public.workforce_allocation_nodes position
         on position.id = link.position_id
      where link.employee_id = employee.id
        and link.ended_at is null
        and position.work_id = any(v_work_ids)
   );

  return v_employee_ids;
end;
$function$;

create or replace function public.current_profile_visible_recruitment_vacancy_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_vacancy_ids uuid[];
  v_work_ids uuid[];
begin
  if not public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.recruitment.view') then
    return '{}'::uuid[];
  end if;

  v_work_ids := public.current_profile_workforce_work_ids();
  select coalesce(array_agg(vacancy.id), '{}'::uuid[])
    into v_vacancy_ids
    from public.recruitment_vacancies vacancy
   where vacancy.workforce_work_id = any(v_work_ids);

  return v_vacancy_ids;
end;
$function$;

revoke all on function public.current_profile_employee_scope_all() from public, anon;
revoke all on function public.current_profile_company_codes() from public, anon;
revoke all on function public.current_profile_workforce_scope_all() from public, anon;
revoke all on function public.current_profile_workforce_work_ids() from public, anon;
revoke all on function public.current_profile_visible_employee_ids() from public, anon;
revoke all on function public.current_profile_visible_external_employee_ids() from public, anon;
revoke all on function public.current_profile_visible_recruitment_vacancy_ids() from public, anon;
grant execute on function public.current_profile_employee_scope_all() to authenticated, service_role;
grant execute on function public.current_profile_company_codes() to authenticated, service_role;
grant execute on function public.current_profile_workforce_scope_all() to authenticated, service_role;
grant execute on function public.current_profile_workforce_work_ids() to authenticated, service_role;
grant execute on function public.current_profile_visible_employee_ids() to authenticated, service_role;
grant execute on function public.current_profile_visible_external_employee_ids() to authenticated, service_role;
grant execute on function public.current_profile_visible_recruitment_vacancy_ids() to authenticated, service_role;

-- Employee rows: company scope for internal users, active linked assignments
-- for external users. Keep the module permission checks separate and cached
-- as InitPlans.
drop policy if exists employees_select on public.employees;
create policy employees_select on public.employees
  for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.employees.view'))
      or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
    )
    and (
      (select public.current_profile_employee_scope_all())
      or array_position((select public.current_profile_company_codes()), company_code) is not null
      or array_position((select public.current_profile_visible_external_employee_ids()), id) is not null
    )
  );

drop policy if exists employees_insert_admin on public.employees;
create policy employees_insert_admin on public.employees
  for insert to authenticated with check (
    (
      (
        (select public.current_profile_has_permission('rh.employees.create'))
        and (select public.current_profile_has_permission('rh.employees.view'))
      )
      or (select public.current_profile_has_permission('rh.employees.import'))
    )
    and not (select public.current_profile_is_external())
    and (
      (select public.current_profile_employee_scope_all())
      or company_code in (select unnest((select public.current_profile_company_codes())))
    )
  );

drop policy if exists employees_update_admin on public.employees;
create policy employees_update_admin on public.employees
  for update to authenticated
  using (
    (
      (
        (select public.current_profile_has_permission('rh.employees.edit'))
        and (select public.current_profile_has_permission('rh.employees.view'))
      )
      or (select public.current_profile_has_permission('rh.employees.import'))
    )
    and not (select public.current_profile_is_external())
    and (
      (select public.current_profile_employee_scope_all())
      or company_code in (select unnest((select public.current_profile_company_codes())))
    )
  )
  with check (
    (
      (
        (select public.current_profile_has_permission('rh.employees.edit'))
        and (select public.current_profile_has_permission('rh.employees.view'))
      )
      or (select public.current_profile_has_permission('rh.employees.import'))
    )
    and not (select public.current_profile_is_external())
    and (
      (select public.current_profile_employee_scope_all())
      or company_code in (select unnest((select public.current_profile_company_codes())))
    )
  );

drop policy if exists employees_delete_admin on public.employees;
create policy employees_delete_admin on public.employees
  for delete to authenticated using (
    (select public.current_profile_has_permission('rh.employees.edit'))
    and (select public.current_profile_has_permission('rh.employees.view'))
    and not (select public.current_profile_is_external())
    and (
      (select public.current_profile_employee_scope_all())
      or company_code in (select unnest((select public.current_profile_company_codes())))
    )
  );

drop policy if exists employee_remunerations_select on public.employee_remunerations;
create policy employee_remunerations_select on public.employee_remunerations
  for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.employees.remuneration.view'))
      or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
    )
    and not (select public.current_profile_is_external())
    and (
      (select public.current_profile_employee_scope_all())
      or employee_id in (select unnest((select public.current_profile_visible_employee_ids())))
    )
  );

drop policy if exists employee_dismissal_plans_select on public.employee_dismissal_plans;
create policy employee_dismissal_plans_select on public.employee_dismissal_plans
  for select to authenticated using (
    (select public.current_profile_has_permission('rh.employees.view'))
    and not (select public.current_profile_is_external())
    and (
      (select public.current_profile_employee_scope_all())
      or employee_id in (select unnest((select public.current_profile_visible_employee_ids())))
    )
  );

drop policy if exists employee_dismissal_plan_events_select on public.employee_dismissal_plan_events;
create policy employee_dismissal_plan_events_select on public.employee_dismissal_plan_events
  for select to authenticated using (
    (select public.current_profile_has_permission('rh.employees.view'))
    and not (select public.current_profile_is_external())
    and (
      (select public.current_profile_employee_scope_all())
      or employee_id in (select unnest((select public.current_profile_visible_employee_ids())))
    )
  );

-- Workforce access is unrestricted for internal profiles and limited to
-- profile_workforce_allocation_work_access for external profiles.
drop policy if exists workforce_allocation_works_select on public.workforce_allocation_works;
create policy workforce_allocation_works_select on public.workforce_allocation_works
  for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.allocations.view'))
      or (select public.current_profile_has_permission('rh.epis.view'))
      or (
        not (select public.current_profile_is_external())
        and (
          (select public.current_profile_has_permission('gerencial.dre.view'))
          or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
        )
      )
    )
    and (
      (select public.current_profile_workforce_scope_all())
      or id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

drop policy if exists workforce_allocation_subworks_select on public.workforce_allocation_subworks;
create policy workforce_allocation_subworks_select on public.workforce_allocation_subworks
  for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.allocations.view'))
      or (
        not (select public.current_profile_is_external())
        and (
          (select public.current_profile_has_permission('gerencial.dre.view'))
          or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
        )
      )
    )
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

drop policy if exists workforce_allocation_subworks_insert on public.workforce_allocation_subworks;
create policy workforce_allocation_subworks_insert on public.workforce_allocation_subworks
  for insert to authenticated with check (
    (
      (select public.current_profile_has_permission('rh.subobras.manage'))
      or (select public.current_profile_has_permission('rh.allocations.create_location'))
    )
    and (select public.current_profile_has_permission('rh.allocations.view'))
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

drop policy if exists workforce_allocation_roles_select on public.workforce_allocation_roles;
create policy workforce_allocation_roles_select on public.workforce_allocation_roles
  for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.cargos.view'))
      or (select public.current_profile_has_permission('rh.epis.view'))
      or (
        not (select public.current_profile_is_external())
        and (
          (select public.current_profile_has_permission('gerencial.dre.view'))
          or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
        )
      )
    )
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

drop policy if exists workforce_allocation_roles_insert on public.workforce_allocation_roles;
create policy workforce_allocation_roles_insert on public.workforce_allocation_roles
  for insert to authenticated with check (
    (select public.current_profile_has_permission('rh.cargos.manage'))
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

drop policy if exists workforce_allocation_nodes_select on public.workforce_allocation_nodes;
create policy workforce_allocation_nodes_select on public.workforce_allocation_nodes
  for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.allocations.view'))
      or (
        not (select public.current_profile_is_external())
        and (
          (select public.current_profile_has_permission('gerencial.dre.view'))
          or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
        )
      )
    )
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

drop policy if exists workforce_allocation_nodes_insert on public.workforce_allocation_nodes;
create policy workforce_allocation_nodes_insert on public.workforce_allocation_nodes
  for insert to authenticated with check (
    (select public.current_profile_has_permission('rh.allocations.view'))
    and case node_type
      when 'AREA' then (select public.current_profile_has_permission('rh.allocations.create_area'))
      when 'SHIFT' then (select public.current_profile_has_permission('rh.allocations.create_shift'))
      when 'WORK_CENTER' then (select public.current_profile_has_permission('rh.allocations.create_work_center'))
      when 'POSITION' then (select public.current_profile_has_permission('rh.allocations.create_position'))
      else false
    end
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

drop policy if exists workforce_allocation_links_select on public.workforce_allocation_links;
create policy workforce_allocation_links_select on public.workforce_allocation_links
  for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.allocations.view'))
      or (
        not (select public.current_profile_is_external())
        and (
          (select public.current_profile_has_permission('gerencial.dre.view'))
          or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
        )
      )
    )
    and (
      (select public.current_profile_workforce_scope_all())
      or employee_id in (select unnest((select public.current_profile_visible_external_employee_ids())))
    )
  );

drop policy if exists workforce_allocation_simulation_assignments_select
  on public.workforce_allocation_simulation_assignments;
create policy workforce_allocation_simulation_assignments_select
  on public.workforce_allocation_simulation_assignments for select to authenticated using (
    (select public.current_profile_is_internal())
    and (select public.current_profile_has_permission('rh.allocations.view'))
    and (
      (select public.current_profile_employee_scope_all())
      or employee_id in (select unnest((select public.current_profile_visible_employee_ids())))
    )
  );

drop policy if exists workforce_allocation_benefit_assignments_read
  on public.workforce_allocation_benefit_assignments;
create policy workforce_allocation_benefit_assignments_read
  on public.workforce_allocation_benefit_assignments for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.costs.view'))
      or (select public.current_profile_has_permission('rh.beneficios.view'))
      or (
        not (select public.current_profile_is_external())
        and (
          (select public.current_profile_has_permission('gerencial.dre.view'))
          or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
        )
      )
    )
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

drop policy if exists workforce_allocation_cost_items_read on public.workforce_allocation_cost_items;
create policy workforce_allocation_cost_items_read on public.workforce_allocation_cost_items
  for select to authenticated using (
    (
      case category
        when 'TRIBUTO' then (select public.current_profile_has_permission('rh.tributos.view'))
        when 'BENEFICIO' then (select public.current_profile_has_permission('rh.beneficios.view'))
        when 'OUTRA_DESPESA' then (select public.current_profile_has_permission('rh.despesas.view'))
        else false
      end
      or (
        not (select public.current_profile_is_external())
        and (
          (select public.current_profile_has_permission('gerencial.dre.view'))
          or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
        )
      )
    )
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

drop policy if exists workforce_allocation_cost_settings_read on public.workforce_allocation_cost_settings;
create policy workforce_allocation_cost_settings_read
  on public.workforce_allocation_cost_settings for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.costs.view'))
      or (select public.current_profile_has_permission('rh.cargos.view'))
      or (select public.current_profile_has_permission('gerencial.dre.view'))
      or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
    )
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

drop policy if exists workforce_allocation_tax_assignments_read
  on public.workforce_allocation_tax_assignments;
create policy workforce_allocation_tax_assignments_read
  on public.workforce_allocation_tax_assignments for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.costs.view'))
      or (select public.current_profile_has_permission('rh.tributos.view'))
      or (
        (select public.current_profile_has_permission('rh.encargos.view'))
        and (select public.current_profile_has_permission('rh.provisoes.view'))
      )
      or (
        not (select public.current_profile_is_external())
        and (
          (select public.current_profile_has_permission('gerencial.dre.view'))
          or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
        )
      )
    )
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

drop policy if exists workforce_role_epis_select on public.workforce_role_epis;
create policy workforce_role_epis_select on public.workforce_role_epis
  for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.epis.view'))
      or (
        not (select public.current_profile_is_external())
        and (select public.current_profile_has_permission('gerencial.dre_costs.view'))
      )
    )
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_epis.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  );

drop policy if exists workforce_role_epis_insert on public.workforce_role_epis;
create policy workforce_role_epis_insert on public.workforce_role_epis
  for insert to authenticated with check (
    not (select public.current_profile_is_external())
    and (select public.current_profile_has_permission('rh.epis.view'))
    and (select public.current_profile_has_permission('rh.epis.manage'))
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_epis.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  );

drop policy if exists workforce_role_epis_update on public.workforce_role_epis;
create policy workforce_role_epis_update on public.workforce_role_epis
  for update to authenticated
  using (
    not (select public.current_profile_is_external())
    and (select public.current_profile_has_permission('rh.epis.view'))
    and (select public.current_profile_has_permission('rh.epis.manage'))
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_epis.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  )
  with check (
    not (select public.current_profile_is_external())
    and (select public.current_profile_has_permission('rh.epis.view'))
    and (select public.current_profile_has_permission('rh.epis.manage'))
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_epis.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  );

drop policy if exists workforce_role_epis_delete on public.workforce_role_epis;
create policy workforce_role_epis_delete on public.workforce_role_epis
  for delete to authenticated using (
    not (select public.current_profile_is_external())
    and (select public.current_profile_has_permission('rh.epis.view'))
    and (select public.current_profile_has_permission('rh.epis.manage'))
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_epis.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  );

-- External recruitment remains read-only and scoped to current work grants.
drop policy if exists internal_account_required on public.recruitment_vacancies;
create policy internal_account_required on public.recruitment_vacancies
  as restrictive for all to authenticated
  using (
    (select public.current_profile_is_internal())
    or (
      (select public.current_profile_is_external())
      and (select public.current_profile_has_permission('rh.recruitment.view'))
      and workforce_work_id is not null
      and workforce_work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  )
  with check ((select public.current_profile_is_internal()));

drop policy if exists recruitment_vacancies_external_current_work_select
  on public.recruitment_vacancies;
create policy recruitment_vacancies_external_current_work_select
  on public.recruitment_vacancies for select to authenticated using (
    (select public.current_profile_is_external())
    and (select public.current_profile_has_permission('rh.recruitment.view'))
    and workforce_work_id is not null
    and workforce_work_id in (select unnest((select public.current_profile_workforce_work_ids())))
  );

drop policy if exists internal_account_required on public.recruitment_candidates;
create policy internal_account_required on public.recruitment_candidates
  as restrictive for all to authenticated
  using (
    (select public.current_profile_is_internal())
    or (
      (select public.current_profile_is_external())
      and vacancy_id in (select unnest((select public.current_profile_visible_recruitment_vacancy_ids())))
    )
  )
  with check ((select public.current_profile_is_internal()));

drop policy if exists recruitment_candidates_external_current_work_select
  on public.recruitment_candidates;
create policy recruitment_candidates_external_current_work_select
  on public.recruitment_candidates for select to authenticated using (
    (select public.current_profile_is_external())
    and vacancy_id in (select unnest((select public.current_profile_visible_recruitment_vacancy_ids())))
  );

-- The SECURITY DEFINER role-options RPC bypasses table RLS, so its work scope
-- must be explicit and use the same statement-level set.
create or replace function public.workforce_allocation_role_options_for_current_profile()
returns table (
  id uuid,
  work_id uuid,
  subwork_id uuid,
  name text,
  level text,
  active boolean
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select role.id, role.work_id, role.subwork_id, role.name, role.level, role.active
    from public.workforce_allocation_roles role
   where (select public.current_profile_has_permission('rh.allocations.view'))
     and (
       (select public.current_profile_workforce_scope_all())
       or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
     );
$$;

-- Payroll-basis reads are likewise set-based; no salary amount is exposed.
create or replace function public.get_employee_payroll_bases()
returns table (employee_id uuid, basis text)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select remuneration.employee_id, remuneration.basis
    from public.employee_remunerations remuneration
    join public.employees employee on employee.id = remuneration.employee_id
   where (select public.current_profile_has_permission('rh.employees.view'))
     and not (select public.current_profile_is_external())
     and (
       (select public.current_profile_employee_scope_all())
       or employee.id in (select unnest((select public.current_profile_visible_employee_ids())))
     );
$$;

-- Preserve the existing role ordering while allowing an ordered index scan.
create index if not exists idx_workforce_allocation_roles_name_level_work_id
  on public.workforce_allocation_roles (name, level, work_id, id);

-- Current photo reads do not need an employees lookup per storage object.
-- Photo mutation policies intentionally retain their ownership checks.
do $migration$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists "employee_photos_select" on storage.objects';
    execute $policy$
      create policy "employee_photos_select" on storage.objects
        for select to authenticated using (
          bucket_id = 'employee-photos'
          and not (select public.current_profile_is_external())
          and (select public.current_profile_has_permission('rh.employees.view'))
          and (
            (select public.current_profile_employee_scope_all())
            or split_part(storage.objects.name, '/', 1) = any (
              array(
                select visible.id::text
                  from unnest((select public.current_profile_visible_employee_ids())) visible(id)
              )
            )
          )
        )
    $policy$;
  end if;
end
$migration$;

commit;
