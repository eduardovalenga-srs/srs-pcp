-- =============================================================
-- 119_workforce_costs.sql
-- Custos de mão de obra por cliente/cargo, cargo padrão por posição da
-- árvore e parâmetros de apuração. Migração ADITIVA: nenhum cargo, vaga,
-- posição ou funcionário existente é removido ou reclassificado.
--
-- Estrutura da árvore mantida: Cliente -> Local (obra) -> Turno -> Área
-- -> Posição. Não há nível de setor nem tabela separada de obra.
-- =============================================================
begin;

-- -------------------------------------------------------------
-- 1) Cargos: dados de custo e vínculo opcional com o local (obra).
--    `client_id`, `name`, `active` e os IDs existentes são preservados.
-- -------------------------------------------------------------
alter table public.recruitment_approved_roles
  add column if not exists description text,
  add column if not exists level text,
  add column if not exists base_salary numeric(14, 2),
  add column if not exists allocation_location_id uuid
    references public.employee_allocation_nodes (id) on delete restrict;

create index if not exists idx_recruitment_approved_roles_location
  on public.recruitment_approved_roles (allocation_location_id);

alter table public.recruitment_approved_roles
  drop constraint if exists recruitment_approved_roles_level_length;
alter table public.recruitment_approved_roles
  add constraint recruitment_approved_roles_level_length
  check (level is null or char_length(btrim(level)) <= 60);

alter table public.recruitment_approved_roles
  drop constraint if exists recruitment_approved_roles_salary_non_negative;
alter table public.recruitment_approved_roles
  add constraint recruitment_approved_roles_salary_non_negative
  check (base_salary is null or base_salary >= 0);

-- O local de um cargo precisa pertencer ao mesmo cliente do cargo.
create or replace function public.validate_approved_role_location()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_location public.employee_allocation_nodes%rowtype;
begin
  if new.allocation_location_id is null then
    return new;
  end if;

  select * into v_location
    from public.employee_allocation_nodes
   where id = new.allocation_location_id;
  if not found or v_location.node_type <> 'LOCATION' then
    raise exception 'Selecione um local de trabalho válido para o cargo.';
  end if;

  if v_location.parent_id is null or v_location.parent_id <> new.client_id then
    raise exception 'O local de trabalho do cargo pertence a outro cliente.';
  end if;
  return new;
end;
$$;

drop trigger if exists recruitment_approved_roles_validate_location
  on public.recruitment_approved_roles;
create trigger recruitment_approved_roles_validate_location
  before insert or update of allocation_location_id, client_id
  on public.recruitment_approved_roles
  for each row execute function public.validate_approved_role_location();

-- A nova tela de cargos é governada pela permissão de custos; mantém acesso
-- legado para o módulo de recrutamento e a tela antiga de cargos aprovados.
drop policy if exists "recruitment_approved_roles_select"
  on public.recruitment_approved_roles;
create policy "recruitment_approved_roles_select"
  on public.recruitment_approved_roles
  for select to authenticated
  using (
    public.can_manage_recruitment()
    or (select public.current_profile_has_permission('rh.costs.view'))
    or (select public.current_profile_has_permission('rh.costs.manage'))
  );

drop policy if exists "recruitment_approved_roles_insert"
  on public.recruitment_approved_roles;
create policy "recruitment_approved_roles_insert"
  on public.recruitment_approved_roles
  for insert to authenticated
  with check (
    public.can_manage_recruitment()
    or (select public.current_profile_has_permission('rh.costs.manage'))
  );

drop policy if exists "recruitment_approved_roles_update"
  on public.recruitment_approved_roles;
create policy "recruitment_approved_roles_update"
  on public.recruitment_approved_roles
  for update to authenticated
  using (
    public.can_manage_recruitment()
    or (select public.current_profile_has_permission('rh.costs.manage'))
  )
  with check (
    public.can_manage_recruitment()
    or (select public.current_profile_has_permission('rh.costs.manage'))
  );

-- -------------------------------------------------------------
-- 2) Posição -> cargo padrão (usado no custo da vaga e no recrutamento).
-- -------------------------------------------------------------
alter table public.employee_allocation_nodes
  add column if not exists role_id uuid
    references public.recruitment_approved_roles (id) on delete set null;

create index if not exists idx_employee_allocation_nodes_role
  on public.employee_allocation_nodes (role_id);

-- Somente POSITION recebe cargo e o cargo deve ser do cliente da posição.
create or replace function public.validate_employee_allocation_role()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_role public.recruitment_approved_roles%rowtype;
  v_client_id uuid;
begin
  if new.role_id is null then
    return new;
  end if;

  if new.node_type <> 'POSITION' then
    raise exception 'Somente posições podem ter um cargo associado.';
  end if;

  select * into v_role
    from public.recruitment_approved_roles
   where id = new.role_id;
  if not found then
    raise exception 'Cargo não encontrado.';
  end if;

  with recursive ancestors(id, parent_id, node_type) as (
    select node.id, node.parent_id, node.node_type
      from public.employee_allocation_nodes node
     where node.id = new.parent_id
    union all
    select parent.id, parent.parent_id, parent.node_type
      from public.employee_allocation_nodes parent
      join ancestors child on parent.id = child.parent_id
  )
  select id into v_client_id
    from ancestors
   where node_type = 'CLIENT';

  if v_client_id is null or v_client_id <> v_role.client_id then
    raise exception 'O cargo pertence a outro cliente.';
  end if;
  return new;
end;
$$;

drop trigger if exists employee_allocation_nodes_validate_role
  on public.employee_allocation_nodes;
create trigger employee_allocation_nodes_validate_role
  before insert or update of role_id, node_type on public.employee_allocation_nodes
  for each row execute function public.validate_employee_allocation_role();

-- -------------------------------------------------------------
-- 3) Componentes de custo (tributos/encargos, benefícios e outras despesas)
--    Valores do cliente (role_id nulo) e sobrescritas por cargo.
--
--    `base_groups` reproduz as fórmulas compostas da planilha:
--      base = salário x produto dos grupos informados.
--    Ex.: FGTS sobre 13º/férias = salário x provisões x FGTS; multa de 40%
--    sobre FGTS = salário x FGTS x 40%. Sem grupos, a base é o salário.
--    `calc_group` registra o grupo que recebe o percentual do próprio item,
--    permitindo que outros itens usem esse grupo como base.
-- -------------------------------------------------------------
create table if not exists public.cost_items (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null
    references public.employee_allocation_nodes (id) on delete restrict,
  role_id uuid
    references public.recruitment_approved_roles (id) on delete cascade,
  category text not null check (category in ('TRIBUTO', 'BENEFICIO', 'OUTRA_DESPESA')),
  code text not null,
  name text not null,
  description text,
  value_type text not null check (value_type in ('FIXO', 'PERCENTUAL')),
  -- PERCENTUAL: pontos percentuais (20 = 20%). FIXO: reais por mês.
  value numeric(14, 4) not null,
  -- Grupos multiplicados pelo salário para formar a base (vazio = salário).
  base_groups text[] not null default '{}',
  -- Grupo que recebe o percentual deste item (base de itens compostos).
  calc_group text,
  valid_from date not null default current_date,
  valid_to date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  constraint cost_items_code_not_blank check (btrim(code) <> ''),
  constraint cost_items_code_length check (char_length(code) <= 60),
  constraint cost_items_name_not_blank check (btrim(name) <> ''),
  constraint cost_items_name_length check (char_length(name) <= 120),
  constraint cost_items_value_non_negative check (value >= 0),
  constraint cost_items_fixed_has_no_base check (
    value_type = 'PERCENTUAL' or cardinality(base_groups) = 0
  ),
  constraint cost_items_fixed_has_no_group check (
    value_type = 'PERCENTUAL' or calc_group is null
  ),
  constraint cost_items_validity check (valid_to is null or valid_to >= valid_from)
);

create unique index if not exists cost_items_unique_code
  on public.cost_items (
    client_id,
    coalesce(role_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(btrim(code))
  );

create index if not exists idx_cost_items_client_category
  on public.cost_items (client_id, category, active);
create index if not exists idx_cost_items_role
  on public.cost_items (role_id, active);

drop trigger if exists cost_items_set_updated_at on public.cost_items;
create trigger cost_items_set_updated_at
  before update on public.cost_items
  for each row execute function public.set_updated_at();

create or replace function public.validate_cost_item_scope()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_client public.employee_allocation_nodes%rowtype;
  v_role public.recruitment_approved_roles%rowtype;
  v_group text;
  v_seen text[] := '{}';
begin
  new.code := upper(btrim(new.code));

  select * into v_client
    from public.employee_allocation_nodes
   where id = new.client_id;
  if not found or v_client.node_type <> 'CLIENT' then
    raise exception 'Selecione um cliente válido para o componente de custo.';
  end if;

  if new.role_id is not null then
    select * into v_role
      from public.recruitment_approved_roles
     where id = new.role_id;
    if not found or v_role.client_id <> new.client_id then
      raise exception 'O cargo do componente de custo pertence a outro cliente.';
    end if;
  end if;

  foreach v_group in array new.base_groups loop
    if v_group not in (
      'CONTRIBUICAO_PATRONAL', 'FGTS', 'PROVISOES_13_FERIAS', 'AVISO_PREVIO'
    ) then
      raise exception 'Grupo de base inválido: %.', v_group;
    end if;
    if v_group = any (v_seen) then
      raise exception 'O grupo % foi informado mais de uma vez na base.', v_group;
    end if;
    v_seen := array_append(v_seen, v_group);
  end loop;

  if new.calc_group is not null and new.calc_group not in (
    'CONTRIBUICAO_PATRONAL', 'FGTS', 'PROVISOES_13_FERIAS', 'AVISO_PREVIO'
  ) then
    raise exception 'Grupo de cálculo inválido: %.', new.calc_group;
  end if;

  return new;
end;
$$;

drop trigger if exists cost_items_validate_scope on public.cost_items;
create trigger cost_items_validate_scope
  before insert or update on public.cost_items
  for each row execute function public.validate_cost_item_scope();

-- -------------------------------------------------------------
-- 4) Parâmetros de apuração por cliente (horas por mês).
-- -------------------------------------------------------------
create table if not exists public.workforce_cost_settings (
  client_id uuid primary key
    references public.employee_allocation_nodes (id) on delete cascade,
  hours_per_month numeric(6, 2) not null default 160,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  constraint workforce_cost_settings_hours_positive check (hours_per_month > 0)
);

drop trigger if exists workforce_cost_settings_set_updated_at
  on public.workforce_cost_settings;
create trigger workforce_cost_settings_set_updated_at
  before update on public.workforce_cost_settings
  for each row execute function public.set_updated_at();

-- -------------------------------------------------------------
-- 5) Recrutamento: posição e cargo podem coexistir; sem vaga aberta
--    duplicada para a mesma posição. A checagem vale para novas linhas e
--    para troca de posição — dados legados duplicados não são alterados.
-- -------------------------------------------------------------
create index if not exists idx_recruitment_vacancies_open_position
  on public.recruitment_vacancies (allocation_position_id)
  where allocation_position_id is not null;

create or replace function public.prevent_duplicate_open_position_vacancy()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.allocation_position_id is null then
    return new;
  end if;
  if new.status not in (
    'VAGAS_ABERTAS', 'TRIAGEM', 'ENTREVISTA', 'AGENDAMENTO_ASO', 'INTEGRACAO'
  ) then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.allocation_position_id = new.allocation_position_id then
    return new;
  end if;
  if exists (
    select 1
      from public.recruitment_vacancies vacancy
     where vacancy.allocation_position_id = new.allocation_position_id
       and vacancy.id <> new.id
       and vacancy.status in (
         'VAGAS_ABERTAS', 'TRIAGEM', 'ENTREVISTA', 'AGENDAMENTO_ASO', 'INTEGRACAO'
       )
  ) then
    raise exception 'Já existe uma vaga em aberto para esta posição.';
  end if;
  return new;
end;
$$;

drop trigger if exists recruitment_vacancies_prevent_duplicate_open_position
  on public.recruitment_vacancies;
create trigger recruitment_vacancies_prevent_duplicate_open_position
  before insert or update of allocation_position_id, status
  on public.recruitment_vacancies
  for each row execute function public.prevent_duplicate_open_position_vacancy();

-- -------------------------------------------------------------
-- 6) RLS das novas estruturas.
-- -------------------------------------------------------------
alter table public.cost_items enable row level security;
alter table public.workforce_cost_settings enable row level security;

drop policy if exists "cost_items_select" on public.cost_items;
create policy "cost_items_select" on public.cost_items
  for select to authenticated
  using (
    (select public.current_profile_has_permission('rh.costs.view'))
    or (select public.current_profile_has_permission('rh.costs.manage'))
  );

drop policy if exists "cost_items_write" on public.cost_items;
create policy "cost_items_write" on public.cost_items
  for all to authenticated
  using ((select public.current_profile_has_permission('rh.costs.manage')))
  with check ((select public.current_profile_has_permission('rh.costs.manage')));

drop policy if exists "workforce_cost_settings_select" on public.workforce_cost_settings;
create policy "workforce_cost_settings_select" on public.workforce_cost_settings
  for select to authenticated
  using (
    (select public.current_profile_has_permission('rh.costs.view'))
    or (select public.current_profile_has_permission('rh.costs.manage'))
  );

drop policy if exists "workforce_cost_settings_write" on public.workforce_cost_settings;
create policy "workforce_cost_settings_write" on public.workforce_cost_settings
  for all to authenticated
  using ((select public.current_profile_has_permission('rh.costs.manage')))
  with check ((select public.current_profile_has_permission('rh.costs.manage')));

grant select, insert, update, delete on public.cost_items to authenticated;
grant select, insert, update, delete on public.workforce_cost_settings to authenticated;
revoke all on public.cost_items, public.workforce_cost_settings from anon;

-- -------------------------------------------------------------
-- 7) Perfis-modelo: libera os novos menus para ADMIN e GESTOR.
--    ADMIN também recebe via código; GESTOR depende desta matriz.
-- -------------------------------------------------------------
insert into public.access_profile_permissions (access_profile_id, permission_key)
select access.id, permissions.permission_key
from public.access_profiles access
join (
  values
    ('ADMIN', 'rh.clients.view'),
    ('ADMIN', 'rh.clients.manage'),
    ('ADMIN', 'rh.costs.view'),
    ('ADMIN', 'rh.costs.manage'),
    ('ADMIN', 'gerencial.dre.view'),
    ('GESTOR', 'rh.clients.view'),
    ('GESTOR', 'rh.clients.manage'),
    ('GESTOR', 'rh.costs.view'),
    ('GESTOR', 'rh.costs.manage'),
    ('GESTOR', 'gerencial.dre.view')
) as permissions(role_key, permission_key)
  on permissions.role_key = access.role_key
on conflict (access_profile_id, permission_key) do nothing;

commit;
