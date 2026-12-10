-- Expose only the payroll basis to internal employee-list viewers.
-- The remuneration amount remains protected by its dedicated permission/RLS.
begin;

create or replace function public.get_employee_payroll_bases()
returns table (employee_id uuid, basis text)
language sql
stable
security definer
set search_path = public
as $$
  select remuneration.employee_id, remuneration.basis
    from public.employee_remunerations remuneration
    join public.employees employee
      on employee.id = remuneration.employee_id
   where public.current_profile_has_permission('rh.employees.view')
     and not public.current_profile_is_external()
     and public.current_profile_company_allowed(employee.company_code)
     and public.current_profile_can_view_employee(employee.id);
$$;

revoke all on function public.get_employee_payroll_bases() from public, anon;
grant execute on function public.get_employee_payroll_bases() to authenticated;

commit;
