-- =============================================================
-- 120_workforce_function_levels.sql
-- Normaliza cargos como Função -> Níveis salariais.
--
-- Migração aditiva: cada cargo já cadastrado recebe sua própria função e
-- continua usando o mesmo ID como nível inicial. Vagas e posições mantêm
-- seus vínculos atuais a recruitment_approved_roles.id.
-- =============================================================
begin;

create table if not exists public.recruitment_functions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null
    references public.employee_allocation_nodes (id) on delete cascade,
  name text not null,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  constraint recruitment_functions_name_not_blank check (btrim(name) <> ''),
  constraint recruitment_functions_name_length check (char_length(name) <= 120)
);

create unique index if not exists recruitment_functions_client_name_unique
  on public.recruitment_functions (client_id, lower(btrim(name)));

drop trigger if exists recruitment_functions_set_updated_at
  on public.recruitment_functions;
create trigger recruitment_functions_set_updated_at
  before update on public.recruitment_functions
  for each row execute function public.set_updated_at();

-- Uma função por cargo existente, usando seu nome/descrição e preservando o
-- ID original do cargo como nível. Nenhuma FK de vaga/posição é regravada.
insert into public.recruitment_functions (client_id, name, description, created_by, updated_by)
select role.client_id, role.name, role.description, role.created_by, role.updated_by
  from public.recruitment_approved_roles role
 where not exists (
   select 1
     from public.recruitment_functions fn
    where fn.client_id = role.client_id
      and lower(btrim(fn.name)) = lower(btrim(role.name))
 );

alter table public.recruitment_approved_roles
  add column if not exists function_id uuid
    references public.recruitment_functions (id) on delete restrict;

update public.recruitment_approved_roles role
   set function_id = fn.id
  from public.recruitment_functions fn
 where role.function_id is null
   and role.client_id = fn.client_id
   and lower(btrim(role.name)) = lower(btrim(fn.name));

update public.recruitment_approved_roles
   set level = 'Nível inicial'
 where level is null or btrim(level) = '';

alter table public.recruitment_approved_roles
  alter column function_id set not null,
  alter column level set not null;

alter table public.recruitment_approved_roles
  drop constraint if exists recruitment_approved_roles_level_length;
alter table public.recruitment_approved_roles
  add constraint recruitment_approved_roles_level_length
  check (char_length(btrim(level)) between 1 and 60);

drop index if exists public.recruitment_approved_roles_client_name_unique;
create unique index if not exists recruitment_approved_roles_function_level_unique
  on public.recruitment_approved_roles (function_id, lower(btrim(level)));
create index if not exists idx_recruitment_approved_roles_function_active
  on public.recruitment_approved_roles (function_id, active, lower(level));

create or replace function public.validate_recruitment_function_client()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_client public.employee_allocation_nodes%rowtype;
begin
  select * into v_client
    from public.employee_allocation_nodes
   where id = new.client_id;
  if not found or v_client.node_type <> 'CLIENT' then
    raise exception 'Selecione um cliente cadastrado na árvore de alocações.';
  end if;
  if not v_client.active then
    raise exception 'Não é possível cadastrar funções para um cliente inativo.';
  end if;
  new.name := btrim(new.name);
  return new;
end;
$$;

drop trigger if exists recruitment_functions_validate_client
  on public.recruitment_functions;
create trigger recruitment_functions_validate_client
  before insert or update of client_id, name
  on public.recruitment_functions
  for each row execute function public.validate_recruitment_function_client();

create or replace function public.sync_recruitment_function_name()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.function_id is null then
    raise exception 'Selecione uma função para o nível.';
  end if;
  if new.level is null or btrim(new.level) = '' then
    raise exception 'Informe o nível da função.';
  end if;

  select fn.name, fn.client_id
    into new.name, new.client_id
    from public.recruitment_functions fn
   where fn.id = new.function_id;
  if not found then
    raise exception 'Função não encontrada.';
  end if;
  new.level := btrim(new.level);
  return new;
end;
$$;

drop trigger if exists recruitment_approved_roles_sync_function
  on public.recruitment_approved_roles;
create trigger recruitment_approved_roles_sync_function
  before insert or update of function_id, level, name, client_id
  on public.recruitment_approved_roles
  for each row execute function public.sync_recruitment_function_name();

-- Renomear uma função mantém o nome desnormalizado nos níveis, necessário
-- para compatibilidade dos fluxos antigos e dos títulos das vagas.
create or replace function public.sync_recruitment_function_name_to_levels()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.name is distinct from old.name then
    update public.recruitment_approved_roles
       set name = new.name
     where function_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists recruitment_functions_sync_name_to_levels
  on public.recruitment_functions;
create trigger recruitment_functions_sync_name_to_levels
  after update of name on public.recruitment_functions
  for each row execute function public.sync_recruitment_function_name_to_levels();

alter table public.recruitment_functions enable row level security;

drop policy if exists "recruitment_functions_select"
  on public.recruitment_functions;
create policy "recruitment_functions_select"
  on public.recruitment_functions
  for select to authenticated
  using (
    public.can_manage_recruitment()
    or (select public.current_profile_has_permission('rh.recruitment.view'))
    or (select public.current_profile_has_permission('rh.recruitment.manage'))
    or (select public.current_profile_has_permission('rh.costs.view'))
    or (select public.current_profile_has_permission('rh.costs.manage'))
  );

drop policy if exists "recruitment_functions_insert"
  on public.recruitment_functions;
create policy "recruitment_functions_insert"
  on public.recruitment_functions
  for insert to authenticated
  with check (
    public.can_manage_recruitment()
    or (select public.current_profile_has_permission('rh.costs.manage'))
  );

drop policy if exists "recruitment_functions_update"
  on public.recruitment_functions;
create policy "recruitment_functions_update"
  on public.recruitment_functions
  for update to authenticated
  using (
    public.can_manage_recruitment()
    or (select public.current_profile_has_permission('rh.costs.manage'))
  )
  with check (
    public.can_manage_recruitment()
    or (select public.current_profile_has_permission('rh.costs.manage'))
  );

-- A view permission must remain scoped to the user's linked client when the
-- account is external; salary levels are client-sensitive data.
drop policy if exists recruitment_functions_scope
  on public.recruitment_functions;
create policy recruitment_functions_scope
  on public.recruitment_functions
  as restrictive for all to authenticated
  using (
    (select public.current_profile_is_internal())
    or (
      (select public.current_profile_is_external())
      and (
        (select public.current_profile_has_permission('rh.recruitment.view'))
        or (select public.current_profile_has_permission('rh.costs.view'))
      )
      and (select public.current_profile_can_access_node(client_id))
    )
  )
  with check ((select public.current_profile_is_internal()));

drop policy if exists recruitment_functions_select_gate
  on public.recruitment_functions;
create policy recruitment_functions_select_gate
  on public.recruitment_functions
  as restrictive for select to authenticated
  using (
    (select public.current_profile_has_permission('rh.recruitment.view'))
    or (select public.current_profile_has_permission('rh.recruitment.manage'))
    or (select public.current_profile_has_permission('rh.costs.view'))
    or (select public.current_profile_has_permission('rh.costs.manage'))
  );

-- Extend existing approved-role restrictions to the cost-management screen.
drop policy if exists internal_account_required
  on public.recruitment_approved_roles;
create policy internal_account_required
  on public.recruitment_approved_roles
  as restrictive for all to authenticated
  using (
    (select public.current_profile_is_internal())
    or (
      (select public.current_profile_is_external())
      and (
        (select public.current_profile_has_permission('rh.recruitment.view'))
        or (select public.current_profile_has_permission('rh.costs.view'))
      )
      and (select public.current_profile_can_access_node(client_id))
    )
  )
  with check ((select public.current_profile_is_internal()));

drop policy if exists permission_gate_select
  on public.recruitment_approved_roles;
create policy permission_gate_select
  on public.recruitment_approved_roles
  as restrictive for select to authenticated
  using (
    (select public.current_profile_has_permission('rh.recruitment.view'))
    or (select public.current_profile_has_permission('rh.recruitment.manage'))
    or (select public.current_profile_has_permission('rh.costs.view'))
    or (select public.current_profile_has_permission('rh.costs.manage'))
  );

drop policy if exists recruitment_approved_roles_external_client_select
  on public.recruitment_approved_roles;
create policy recruitment_approved_roles_external_client_select
  on public.recruitment_approved_roles
  for select to authenticated
  using (
    (select public.current_profile_is_external())
    and (
      (select public.current_profile_has_permission('rh.recruitment.view'))
      or (select public.current_profile_has_permission('rh.costs.view'))
    )
    and (select public.current_profile_can_access_node(client_id))
  );

-- Existing cost tables also carry client-specific salaries/benefits. Keep
-- internal management intact and scope external read-only access by client.
drop policy if exists cost_items_client_scope on public.cost_items;
create policy cost_items_client_scope
  on public.cost_items
  as restrictive for all to authenticated
  using (
    (select public.current_profile_is_internal())
    or (
      (select public.current_profile_is_external())
      and (select public.current_profile_has_permission('rh.costs.view'))
      and (select public.current_profile_can_access_node(client_id))
    )
  )
  with check ((select public.current_profile_is_internal()));

drop policy if exists workforce_cost_settings_client_scope
  on public.workforce_cost_settings;
create policy workforce_cost_settings_client_scope
  on public.workforce_cost_settings
  as restrictive for all to authenticated
  using (
    (select public.current_profile_is_internal())
    or (
      (select public.current_profile_is_external())
      and (select public.current_profile_has_permission('rh.costs.view'))
      and (select public.current_profile_can_access_node(client_id))
    )
  )
  with check ((select public.current_profile_is_internal()));

grant select, insert, update on public.recruitment_functions to authenticated;
revoke all on public.recruitment_functions from anon;

commit;
