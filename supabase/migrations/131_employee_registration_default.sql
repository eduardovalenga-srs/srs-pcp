-- Matrícula automática para cadastros manuais.
--
-- As matrículas importadas da folha são numéricas e continuam sendo enviadas
-- explicitamente por `import_employees` (o valor da planilha é preservado).
-- Para cadastros feitos pela aplicação, o identificador usa o prefixo `SIS-`
-- seguido de um UUID hexadecimal completo, o que evita colisão com a numeração
-- da folha e mantém a restrição única por empresa como última proteção.

create or replace function public.generate_employee_registration()
returns text
language sql
volatile
set search_path = public
as $$
  select 'SIS-' || upper(replace(gen_random_uuid()::text, '-', ''));
$$;

alter table public.employees
  alter column registration set default public.generate_employee_registration();

revoke all on function public.generate_employee_registration() from public, anon;
grant execute on function public.generate_employee_registration() to authenticated, service_role;

-- A criação pela aplicação exige a mesma permissão efetiva verificada pela
-- Server Action e mantém as restrições de perfil interno e escopo empresarial.
drop policy if exists "employees_insert_admin" on public.employees;
create policy "employees_insert_admin" on public.employees
  for insert to authenticated
  with check (
    public.current_profile_has_permission('rh.employees.create')
    and not public.current_profile_is_external()
    and public.current_profile_company_allowed(company_code)
  );
