begin;

-- Despesas gerais de rateio (fora da folha). O rótulo da conta contábil é
-- derivado de name + description na aplicação; não é armazenado em duplicidade.
create table if not exists public.workforce_allocation_expenses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  value_type text not null,
  value numeric(17, 5) not null,
  all_roles boolean not null default false,
  valid_from date not null default current_date,
  valid_to date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_allocation_expenses_name_not_blank check (btrim(name) <> ''),
  constraint workforce_allocation_expenses_name_length check (char_length(name) <= 120),
  constraint workforce_allocation_expenses_description_length check (
    description is null or char_length(description) <= 2000
  ),
  constraint workforce_allocation_expenses_value_type check (
    value_type in ('FIXO', 'PERCENTUAL')
  ),
  constraint workforce_allocation_expenses_value_non_negative check (value >= 0),
  constraint workforce_allocation_expenses_percent_limit check (
    value_type <> 'PERCENTUAL' or value <= 100
  ),
  constraint workforce_allocation_expenses_validity check (
    valid_to is null or valid_to >= valid_from
  )
);

create index if not exists idx_workforce_allocation_expenses_active
  on public.workforce_allocation_expenses (active, valid_from, valid_to);
create index if not exists idx_workforce_allocation_expenses_name
  on public.workforce_allocation_expenses (name);

create table if not exists public.workforce_allocation_expense_works (
  expense_id uuid not null
    references public.workforce_allocation_expenses(id) on delete cascade,
  work_id uuid not null
    references public.workforce_allocation_works(id) on delete restrict,
  primary key (expense_id, work_id)
);

create index if not exists idx_workforce_allocation_expense_works_work
  on public.workforce_allocation_expense_works (work_id);

create table if not exists public.workforce_allocation_expense_roles (
  expense_id uuid not null
    references public.workforce_allocation_expenses(id) on delete cascade,
  role_id uuid not null
    references public.workforce_allocation_roles(id) on delete cascade,
  primary key (expense_id, role_id)
);

create index if not exists idx_workforce_allocation_expense_roles_role
  on public.workforce_allocation_expense_roles (role_id);

drop trigger if exists workforce_allocation_expenses_set_updated_at
  on public.workforce_allocation_expenses;
create trigger workforce_allocation_expenses_set_updated_at
  before update on public.workforce_allocation_expenses
  for each row execute function public.set_updated_at();

-- Permite que a tela de despesas carregue obras e cargos sem abrir dados
-- financeiros de outras telas. O escopo de obra continua aplicado.
drop policy if exists workforce_allocation_works_select on public.workforce_allocation_works;
create policy workforce_allocation_works_select on public.workforce_allocation_works
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.allocations.view')
      or public.current_profile_has_permission('rh.epis.view')
      or public.current_profile_has_permission('rh.despesas.view')
      or public.current_profile_has_permission('rh.despesas.manage')
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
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
      public.current_profile_has_permission('rh.allocations.view')
      or public.current_profile_has_permission('rh.epis.view')
      or public.current_profile_has_permission('rh.despesas.view')
      or public.current_profile_has_permission('rh.despesas.manage')
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
        )
      )
    )
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

drop policy if exists workforce_allocation_roles_select on public.workforce_allocation_roles;
create policy workforce_allocation_roles_select on public.workforce_allocation_roles
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.cargos.view')
      or public.current_profile_has_permission('rh.epis.view')
      or public.current_profile_has_permission('rh.despesas.view')
      or public.current_profile_has_permission('rh.despesas.manage')
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
        )
      )
    )
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

create or replace function public.current_profile_can_view_workforce_expenses()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.current_profile_has_permission('rh.despesas.view')
    or public.current_profile_has_permission('rh.despesas.manage')
    or (
      not public.current_profile_is_external()
      and (
        public.current_profile_has_permission('gerencial.dre.view')
        or public.current_profile_has_permission('gerencial.dre_costs.view')
      )
    );
$$;

revoke all on function public.current_profile_can_view_workforce_expenses() from public, anon;
grant execute on function public.current_profile_can_view_workforce_expenses() to authenticated;

create or replace function public.current_profile_can_access_workforce_expense(p_expense_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.workforce_allocation_expense_works expense_work
     where expense_work.expense_id = p_expense_id
       and public.current_profile_can_access_workforce_work(expense_work.work_id)
  );
$$;

revoke all on function public.current_profile_can_access_workforce_expense(uuid) from public, anon;
grant execute on function public.current_profile_can_access_workforce_expense(uuid) to authenticated;

create or replace function public.current_profile_can_access_workforce_expense_role(p_role_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.workforce_allocation_roles role
     where role.id = p_role_id
       and public.current_profile_can_access_workforce_work(role.work_id)
  );
$$;

revoke all on function public.current_profile_can_access_workforce_expense_role(uuid)
  from public, anon;
grant execute on function public.current_profile_can_access_workforce_expense_role(uuid)
  to authenticated;

alter table public.workforce_allocation_expenses enable row level security;
alter table public.workforce_allocation_expense_works enable row level security;
alter table public.workforce_allocation_expense_roles enable row level security;

revoke all on public.workforce_allocation_expenses,
  public.workforce_allocation_expense_works,
  public.workforce_allocation_expense_roles
from public, anon, authenticated;
grant select on public.workforce_allocation_expenses,
  public.workforce_allocation_expense_works,
  public.workforce_allocation_expense_roles
to authenticated;

drop policy if exists workforce_allocation_expenses_select
  on public.workforce_allocation_expenses;
create policy workforce_allocation_expenses_select
  on public.workforce_allocation_expenses
  for select to authenticated using (
    public.current_profile_can_view_workforce_expenses()
    and public.current_profile_can_access_workforce_expense(id)
  );

drop policy if exists workforce_allocation_expense_works_select
  on public.workforce_allocation_expense_works;
create policy workforce_allocation_expense_works_select
  on public.workforce_allocation_expense_works
  for select to authenticated using (
    public.current_profile_can_view_workforce_expenses()
    and public.current_profile_can_access_workforce_work(work_id)
  );

drop policy if exists workforce_allocation_expense_roles_select
  on public.workforce_allocation_expense_roles;
create policy workforce_allocation_expense_roles_select
  on public.workforce_allocation_expense_roles
  for select to authenticated using (
    public.current_profile_can_view_workforce_expenses()
    and public.current_profile_can_access_workforce_expense(expense_id)
    and public.current_profile_can_access_workforce_expense_role(role_id)
  );

-- Escrita transacional: valida permissões, escopos, aplicações e cargos e
-- substitui os vínculos somente depois de todas as validações.
create or replace function public.save_workforce_allocation_expense(
  p_id uuid,
  p_name text,
  p_description text,
  p_value_type text,
  p_value numeric,
  p_all_roles boolean,
  p_work_ids uuid[],
  p_role_ids uuid[],
  p_valid_from date,
  p_valid_to date,
  p_active boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_requested_works uuid[];
  v_requested_roles uuid[];
  v_requested_count integer;
  v_found_count integer;
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.despesas.manage')
     or not public.current_profile_has_permission('rh.despesas.view') then
    raise exception 'Sem permissão para gerenciar despesas de rateio.';
  end if;
  if p_name is null or btrim(p_name) = '' then
    raise exception 'Informe o nome da despesa.';
  end if;
  if char_length(btrim(p_name)) > 120 then
    raise exception 'O nome da despesa deve ter no máximo 120 caracteres.';
  end if;
  if p_description is not null and char_length(p_description) > 2000 then
    raise exception 'A descrição deve ter no máximo 2000 caracteres.';
  end if;
  if p_value_type not in ('FIXO', 'PERCENTUAL') then
    raise exception 'Tipo de despesa inválido.';
  end if;
  if p_value is null or p_value < 0 then
    raise exception 'Informe um valor maior ou igual a zero.';
  end if;
  if p_value_type = 'PERCENTUAL' and p_value > 100 then
    raise exception 'O percentual deve ser no máximo 100.';
  end if;
  if p_valid_from is null then
    raise exception 'Informe a data inicial de vigência.';
  end if;
  if p_valid_to is not null and p_valid_to < p_valid_from then
    raise exception 'A data final não pode ser anterior à inicial.';
  end if;

  select coalesce(array_agg(distinct requested_id), '{}'::uuid[])
    into v_requested_works
    from unnest(coalesce(p_work_ids, '{}'::uuid[])) as requested_id;
  if cardinality(v_requested_works) = 0 then
    raise exception 'Selecione pelo menos uma aplicação.';
  end if;
  if exists (
    select 1
      from unnest(v_requested_works) as requested_id
     where not exists (
       select 1
         from public.workforce_allocation_works work
        where work.id = requested_id
          and public.current_profile_can_access_workforce_work(work.id)
     )
  ) then
    raise exception 'Uma ou mais aplicações não foram encontradas ou estão fora do seu escopo.';
  end if;

  select coalesce(array_agg(distinct requested_id), '{}'::uuid[])
    into v_requested_roles
    from unnest(coalesce(p_role_ids, '{}'::uuid[])) as requested_id;

  if coalesce(p_all_roles, false) then
    if cardinality(v_requested_roles) > 0 then
      raise exception 'Todos os cargos não deve receber cargos específicos.';
    end if;
  else
    if cardinality(v_requested_roles) = 0 then
      raise exception 'Selecione pelo menos um cargo ou marque todos os cargos.';
    end if;
    select count(*)
      into v_requested_count
      from unnest(v_requested_roles) as requested_id;
    select count(*)
      into v_found_count
      from public.workforce_allocation_roles role
     where role.id = any(v_requested_roles)
       and role.work_id = any(v_requested_works)
       and public.current_profile_can_access_workforce_work(role.work_id);
    if v_found_count <> v_requested_count then
      raise exception 'Um ou mais cargos não pertencem às aplicações selecionadas.';
    end if;
  end if;

  if p_id is not null then
    select expense.id
      into v_id
      from public.workforce_allocation_expenses expense
     where expense.id = p_id
     for update;
    if v_id is null then
      raise exception 'Despesa não encontrada.';
    end if;
    if not public.current_profile_can_access_workforce_expense(v_id) then
      raise exception 'A despesa está fora do seu escopo de acesso.';
    end if;
    update public.workforce_allocation_expenses
       set name = btrim(p_name),
           description = nullif(btrim(coalesce(p_description, '')), ''),
           value_type = p_value_type,
           value = p_value,
           all_roles = coalesce(p_all_roles, false),
           valid_from = p_valid_from,
           valid_to = p_valid_to,
           active = coalesce(p_active, true),
           updated_by = auth.uid()
     where id = v_id;
  else
    insert into public.workforce_allocation_expenses (
      name, description, value_type, value, all_roles,
      valid_from, valid_to, active, created_by, updated_by
    ) values (
      btrim(p_name),
      nullif(btrim(coalesce(p_description, '')), ''),
      p_value_type,
      p_value,
      coalesce(p_all_roles, false),
      p_valid_from,
      p_valid_to,
      coalesce(p_active, true),
      auth.uid(),
      auth.uid()
    )
    returning id into v_id;
  end if;

  delete from public.workforce_allocation_expense_works where expense_id = v_id;
  insert into public.workforce_allocation_expense_works (expense_id, work_id)
  select v_id, requested_id from unnest(v_requested_works) as requested_id;

  delete from public.workforce_allocation_expense_roles where expense_id = v_id;
  if not coalesce(p_all_roles, false) then
    insert into public.workforce_allocation_expense_roles (expense_id, role_id)
    select v_id, requested_id from unnest(v_requested_roles) as requested_id;
  end if;

  return v_id;
end;
$$;

revoke all on function public.save_workforce_allocation_expense(
  uuid, text, text, text, numeric, boolean, uuid[], uuid[], date, date, boolean
) from public, anon;
grant execute on function public.save_workforce_allocation_expense(
  uuid, text, text, text, numeric, boolean, uuid[], uuid[], date, date, boolean
) to authenticated;

create or replace function public.set_workforce_allocation_expense_active(
  p_id uuid,
  p_active boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.despesas.manage')
     or not public.current_profile_has_permission('rh.despesas.view') then
    raise exception 'Sem permissão para alterar despesas de rateio.';
  end if;
  if p_id is null or p_active is null then
    raise exception 'Despesa ou situação inválida.';
  end if;
  if not exists (
    select 1
      from public.workforce_allocation_expenses expense
     where expense.id = p_id
  ) then
    raise exception 'Despesa não encontrada.';
  end if;
  if not public.current_profile_can_access_workforce_expense(p_id) then
    raise exception 'A despesa está fora do seu escopo de acesso.';
  end if;

  update public.workforce_allocation_expenses
     set active = p_active,
         updated_by = auth.uid()
   where id = p_id;
end;
$$;

revoke all on function public.set_workforce_allocation_expense_active(uuid, boolean)
  from public, anon;
grant execute on function public.set_workforce_allocation_expense_active(uuid, boolean)
  to authenticated;

create or replace function public.delete_workforce_allocation_expense(
  p_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.despesas.manage')
     or not public.current_profile_has_permission('rh.despesas.view') then
    raise exception 'Sem permissão para excluir despesas de rateio.';
  end if;
  if p_id is null or not exists (
    select 1
      from public.workforce_allocation_expenses expense
     where expense.id = p_id
  ) then
    raise exception 'Despesa não encontrada.';
  end if;
  if not public.current_profile_can_access_workforce_expense(p_id) then
    raise exception 'A despesa está fora do seu escopo de acesso.';
  end if;

  delete from public.workforce_allocation_expenses
   where id = p_id;
end;
$$;

revoke all on function public.delete_workforce_allocation_expense(uuid)
  from public, anon;
grant execute on function public.delete_workforce_allocation_expense(uuid)
  to authenticated;

commit;
