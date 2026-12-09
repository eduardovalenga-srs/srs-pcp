-- Mantém as verificações de permissão constantes como InitPlans, evitando
-- executá-las novamente para cada funcionário lido pela política de RLS.
-- A checagem de visibilidade continua por funcionário para preservar o escopo.
begin;

drop policy if exists "employees_select" on public.employees;
create policy "employees_select" on public.employees
  for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.employees.view'))
      or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
    )
    and public.current_profile_can_view_employee(id)
  );

-- A lista da tela pagina por nome e usa id como desempate estável.
create index if not exists idx_employees_name_id
  on public.employees (name, id);

commit;
