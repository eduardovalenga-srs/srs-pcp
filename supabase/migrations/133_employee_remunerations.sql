-- =============================================================
-- 133_employee_remunerations.sql
-- Remuneração dos funcionários importada da folha.
--
-- Regras de negócio:
--   * tabela separada de `employees` (um-para-um) para que o salário
--     tenha RLS e permissões próprias, sem expor o valor a quem só
--     pode consultar/editar o cadastro funcional;
--   * a importação apenas atualiza a remuneração: nunca cria
--     funcionários nem altera datas, status ou alocação;
--   * a data de vigência em branco não apaga a data já registrada;
--   * a base de pagamento da folha (MENSAL / SALARIO HORA) é
--     preservada e não se confunde com `employees.billing_model`.
-- =============================================================
begin;

create table if not exists public.employee_remunerations (
  employee_id    uuid primary key references public.employees (id) on delete cascade,
  amount         numeric(14, 2) not null,
  basis          text not null,
  effective_date date,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references public.profiles (id) on delete set null,
  updated_by     uuid references public.profiles (id) on delete set null,
  constraint employee_remunerations_amount_non_negative check (amount >= 0),
  constraint employee_remunerations_basis_not_blank check (btrim(basis) <> '')
);

drop trigger if exists employee_remunerations_set_updated_at on public.employee_remunerations;
create trigger employee_remunerations_set_updated_at
  before update on public.employee_remunerations
  for each row execute function public.set_updated_at();

alter table public.employee_remunerations enable row level security;

-- Leitura: permissão dedicada, somente contas internas e funcionários
-- dentro do escopo de empresa do usuário. A função de escopo é security
-- definer e não depende de `rh.employees.view`.
drop policy if exists "employee_remunerations_select" on public.employee_remunerations;
create policy "employee_remunerations_select" on public.employee_remunerations
  for select to authenticated
  using (
    public.current_profile_has_permission('rh.employees.remuneration.view')
    and not public.current_profile_is_external()
    and public.current_profile_can_view_employee(employee_id)
  );

-- Escrita somente pela RPC abaixo (security definer). Não há policy de
-- INSERT/UPDATE/DELETE para o cliente autenticado.
revoke all on public.employee_remunerations from public, anon, authenticated;
grant select on public.employee_remunerations to authenticated;

-- O retorno passou de integer para jsonb (updated + skipped). O DROP garante
-- que a migration possa ser reaplicada sobre uma versão anterior da função,
-- já que o PostgreSQL não altera o tipo de retorno com CREATE OR REPLACE.
drop function if exists public.import_employee_remunerations(jsonb);

create or replace function public.import_employee_remunerations(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_row record;
  v_employee record;
begin
  if not public.current_profile_has_permission('rh.employees.remuneration.import') then
    raise exception 'Você não tem permissão para importar remunerações.';
  end if;

  if public.current_profile_is_external() then
    raise exception 'Usuários externos não podem importar remunerações.';
  end if;

  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'A lista de remunerações para importação é inválida.';
  end if;

  if jsonb_array_length(p_rows) = 0 then
    raise exception 'Nenhuma remuneração válida para importar.';
  end if;

  -- Duplicidade de matrícula no próprio lote bloqueia a importação inteira:
  -- não há como decidir com segurança qual linha vale para o funcionário.
  if exists (
    select 1
      from jsonb_to_recordset(p_rows) as row_data(company_code text, registration text)
     group by btrim(coalesce(row_data.company_code, '')), btrim(coalesce(row_data.registration, ''))
    having count(*) > 1
  ) then
    raise exception 'A importação contém matrículas duplicadas; corrija o arquivo e tente novamente.';
  end if;

  for v_row in
    select
      btrim(coalesce(row_data.company_code, '')) as company_code,
      btrim(coalesce(row_data.registration, '')) as registration,
      btrim(coalesce(row_data.name, '')) as name,
      row_data.amount,
      btrim(coalesce(row_data.basis, '')) as basis,
      nullif(btrim(coalesce(row_data.effective_date, '')), '') as effective_date
    from jsonb_to_recordset(p_rows) as row_data (
      company_code text,
      registration text,
      name text,
      amount numeric,
      basis text,
      effective_date text
    )
  loop
    if v_row.company_code = '' or v_row.registration = '' or v_row.name = '' then
      raise exception 'A importação contém um registro sem empresa, matrícula ou nome.';
    end if;

    if v_row.amount is null or v_row.amount < 0 then
      raise exception 'A importação contém uma remuneração inválida.';
    end if;

    if v_row.basis = '' then
      raise exception 'A importação contém um registro sem base de pagamento.';
    end if;

    if not public.current_profile_company_allowed(v_row.company_code) then
      raise exception 'A importação contém empresa fora do escopo autorizado.';
    end if;

    select employee.id, employee.name
      into v_employee
      from public.employees employee
     where employee.company_code = v_row.company_code
       and employee.registration = v_row.registration;

    -- Funcionário ainda não cadastrado: não criamos cadastro pela
    -- remuneração. A linha é ignorada e devolvida no relatório para o
    -- usuário importar o cadastro e repetir a importação.
    if not found then
      v_skipped := v_skipped || jsonb_build_object(
        'company_code', v_row.company_code,
        'registration', v_row.registration,
        'name', v_row.name,
        'reason', 'NAO_ENCONTRADO'
      );
      continue;
    end if;

    -- Confirmação do nome: evita aplicar salário na pessoa errada quando a
    -- matrícula foi reaproveitada. A comparação ignora caixa, acentos e
    -- espaços repetidos.
    if public.normalize_client_reference(v_employee.name)
       <> public.normalize_client_reference(v_row.name) then
      v_skipped := v_skipped || jsonb_build_object(
        'company_code', v_row.company_code,
        'registration', v_row.registration,
        'name', v_row.name,
        'reason', 'NOME_DIVERGENTE'
      );
      continue;
    end if;

    insert into public.employee_remunerations (
      employee_id, amount, basis, effective_date, created_by, updated_by
    ) values (
      v_employee.id, v_row.amount, v_row.basis, v_row.effective_date::date, auth.uid(), auth.uid()
    )
    on conflict (employee_id) do update set
      amount = excluded.amount,
      basis = excluded.basis,
      -- Data em branco preserva a vigência já registrada.
      effective_date = coalesce(excluded.effective_date, public.employee_remunerations.effective_date),
      updated_at = now(),
      updated_by = auth.uid();

    v_count := v_count + 1;
  end loop;

  return jsonb_build_object(
    'updated', v_count,
    'skipped', v_skipped
  );
end;
$$;

revoke all on function public.import_employee_remunerations(jsonb) from public, anon;
grant execute on function public.import_employee_remunerations(jsonb) to authenticated;

-- Padrão: somente ADMIN. Os demais perfis recebem a permissão pela tela de
-- configuração de acesso (perfil-modelo ou override individual).
insert into public.access_profile_permissions (access_profile_id, permission_key)
select access.id, permissions.permission_key
from public.access_profiles access
join (
  values
    ('ADMIN', 'rh.employees.remuneration.view'),
    ('ADMIN', 'rh.employees.remuneration.import')
) as permissions(role_key, permission_key)
  on permissions.role_key = access.role_key
on conflict (access_profile_id, permission_key) do nothing;

commit;
