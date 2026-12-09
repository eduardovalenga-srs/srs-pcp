-- =============================================================
-- 141_independent_workforce_allocation.sql
-- A nova estrutura possui Obras/Sub-obras, cargos e custos próprios.
-- Nada nesta migration altera employee_allocation_nodes ou seus registros.
-- =============================================================
begin;

create table if not exists public.workforce_allocation_works (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_allocation_works_name_not_blank check (btrim(name) <> ''),
  constraint workforce_allocation_works_name_length check (char_length(name) <= 120)
);

create unique index if not exists workforce_allocation_works_name_key
  on public.workforce_allocation_works (lower(btrim(name)));

create table if not exists public.workforce_allocation_subworks (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references public.workforce_allocation_works(id) on delete restrict,
  name text not null,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_allocation_subworks_name_not_blank check (btrim(name) <> ''),
  constraint workforce_allocation_subworks_name_length check (char_length(name) <= 120)
);

create unique index if not exists workforce_allocation_subworks_name_key
  on public.workforce_allocation_subworks (work_id, lower(btrim(name)));
create index if not exists idx_workforce_allocation_subworks_work
  on public.workforce_allocation_subworks (work_id, active, sort_order, name);

drop trigger if exists workforce_allocation_works_set_updated_at
  on public.workforce_allocation_works;
create trigger workforce_allocation_works_set_updated_at
  before update on public.workforce_allocation_works
  for each row execute function public.set_updated_at();

drop trigger if exists workforce_allocation_subworks_set_updated_at
  on public.workforce_allocation_subworks;
create trigger workforce_allocation_subworks_set_updated_at
  before update on public.workforce_allocation_subworks
  for each row execute function public.set_updated_at();

-- External accounts receive explicit access to new works. This scope is
-- independent from profile_client_access and the legacy allocation tree.
create table if not exists public.profile_workforce_allocation_work_access (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  work_id uuid not null references public.workforce_allocation_works(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (profile_id, work_id)
);

create or replace function public.current_profile_can_access_workforce_work(p_work_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    not public.current_profile_is_external()
    or exists (
      select 1
        from public.profile_workforce_allocation_work_access access
       where access.profile_id = auth.uid()
         and access.work_id = p_work_id
    );
$$;
revoke all on function public.current_profile_can_access_workforce_work(uuid) from public, anon;
grant execute on function public.current_profile_can_access_workforce_work(uuid) to authenticated;

alter table public.workforce_allocation_nodes
  alter column client_id drop not null,
  alter column location_id drop not null,
  add column if not exists work_id uuid
    references public.workforce_allocation_works(id) on delete restrict,
  add column if not exists subwork_id uuid
    references public.workforce_allocation_subworks(id) on delete restrict,
  add column if not exists workforce_role_id uuid,
  add constraint workforce_allocation_nodes_new_scope_shape check (
    (work_id is null and subwork_id is null)
    or (work_id is not null and subwork_id is not null)
  );

-- New hierarchy roles are separate from recruitment_approved_roles, whose
-- client_id continues to refer only to the legacy tree.
create table if not exists public.workforce_allocation_roles (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references public.workforce_allocation_works(id) on delete restrict,
  subwork_id uuid references public.workforce_allocation_subworks(id) on delete restrict,
  name text not null,
  level text not null,
  description text,
  base_salary numeric(14, 2),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_allocation_roles_name_not_blank check (btrim(name) <> ''),
  constraint workforce_allocation_roles_level_not_blank check (btrim(level) <> ''),
  constraint workforce_allocation_roles_name_length check (char_length(name) <= 120),
  constraint workforce_allocation_roles_level_length check (char_length(level) <= 60),
  constraint workforce_allocation_roles_salary_non_negative check (base_salary is null or base_salary >= 0)
);
alter table public.workforce_allocation_nodes
  add constraint workforce_allocation_nodes_workforce_role_fkey
  foreign key (workforce_role_id)
  references public.workforce_allocation_roles(id) on delete restrict;
create unique index if not exists workforce_allocation_roles_work_name_level_key
  on public.workforce_allocation_roles (work_id, lower(btrim(name)), lower(btrim(level)));
create index if not exists idx_workforce_allocation_roles_work_active
  on public.workforce_allocation_roles (work_id, active, lower(name), lower(level));
drop trigger if exists workforce_allocation_roles_set_updated_at
  on public.workforce_allocation_roles;
create trigger workforce_allocation_roles_set_updated_at
  before update on public.workforce_allocation_roles
  for each row execute function public.set_updated_at();

create or replace function public.validate_workforce_allocation_role_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.workforce_allocation_works
     where id = new.work_id and active
  ) then
    raise exception 'Selecione uma obra ativa da nova estrutura.';
  end if;
  if new.subwork_id is not null and not exists (
    select 1 from public.workforce_allocation_subworks
     where id = new.subwork_id and work_id = new.work_id and active
  ) then
    raise exception 'A sub-obra do cargo deve pertencer à mesma obra e estar ativa.';
  end if;
  new.name := btrim(new.name);
  new.level := btrim(new.level);
  return new;
end;
$$;
drop trigger if exists workforce_allocation_roles_validate_scope on public.workforce_allocation_roles;
create trigger workforce_allocation_roles_validate_scope
  before insert or update of work_id, subwork_id, name, level
  on public.workforce_allocation_roles
  for each row execute function public.validate_workforce_allocation_role_scope();

-- Re-registerable cost components for the new hierarchy. Tax and benefit
-- table definitions remain reusable catalogs; their assignments below are
-- new and independent per new sub-work.
create table if not exists public.workforce_allocation_cost_items (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references public.workforce_allocation_works(id) on delete restrict,
  subwork_id uuid references public.workforce_allocation_subworks(id) on delete restrict,
  role_id uuid references public.workforce_allocation_roles(id) on delete cascade,
  category text not null check (category in ('TRIBUTO', 'BENEFICIO', 'OUTRA_DESPESA')),
  code text not null,
  name text not null,
  description text,
  value_type text not null check (value_type in ('FIXO', 'PERCENTUAL')),
  value numeric(14, 4) not null,
  base_groups text[] not null default '{}',
  calc_group text,
  valid_from date not null default current_date,
  valid_to date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_allocation_cost_items_code_not_blank check (btrim(code) <> ''),
  constraint workforce_allocation_cost_items_name_not_blank check (btrim(name) <> ''),
  constraint workforce_allocation_cost_items_value_non_negative check (value >= 0),
  constraint workforce_allocation_cost_items_fixed_has_no_base check (
    value_type = 'PERCENTUAL' or cardinality(base_groups) = 0
  ),
  constraint workforce_allocation_cost_items_validity check (
    valid_to is null or valid_to >= valid_from
  )
);
create unique index if not exists workforce_allocation_cost_items_scope_code_key
  on public.workforce_allocation_cost_items (
    work_id,
    coalesce(subwork_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(role_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(btrim(code))
  );
drop trigger if exists workforce_allocation_cost_items_set_updated_at
  on public.workforce_allocation_cost_items;
create trigger workforce_allocation_cost_items_set_updated_at
  before update on public.workforce_allocation_cost_items
  for each row execute function public.set_updated_at();

create or replace function public.validate_workforce_allocation_cost_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.subwork_id is not null and not exists (
    select 1 from public.workforce_allocation_subworks
     where id = new.subwork_id and work_id = new.work_id
  ) then
    raise exception 'A sub-obra do custo deve pertencer à mesma obra.';
  end if;
  if new.role_id is not null and not exists (
    select 1 from public.workforce_allocation_roles
     where id = new.role_id and work_id = new.work_id
  ) then
    raise exception 'O cargo do custo pertence a outra obra.';
  end if;
  new.code := upper(btrim(new.code));
  return new;
end;
$$;
drop trigger if exists workforce_allocation_cost_items_validate_scope
  on public.workforce_allocation_cost_items;
create trigger workforce_allocation_cost_items_validate_scope
  before insert or update on public.workforce_allocation_cost_items
  for each row execute function public.validate_workforce_allocation_cost_scope();

create table if not exists public.workforce_allocation_cost_settings (
  work_id uuid primary key references public.workforce_allocation_works(id) on delete cascade,
  hours_per_month numeric(6, 2) not null default 160,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_allocation_cost_settings_hours_positive check (hours_per_month > 0)
);
drop trigger if exists workforce_allocation_cost_settings_set_updated_at
  on public.workforce_allocation_cost_settings;
create trigger workforce_allocation_cost_settings_set_updated_at
  before update on public.workforce_allocation_cost_settings
  for each row execute function public.set_updated_at();

create table if not exists public.workforce_allocation_tax_assignments (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references public.workforce_allocation_works(id) on delete restrict,
  subwork_id uuid not null references public.workforce_allocation_subworks(id) on delete restrict,
  tax_table_id uuid not null references public.workforce_tax_tables(id) on delete restrict,
  valid_from date not null default current_date,
  valid_to date,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_allocation_tax_assignments_validity check (
    valid_to is null or valid_to >= valid_from
  )
);
create index if not exists idx_workforce_allocation_tax_assignments_subwork
  on public.workforce_allocation_tax_assignments(subwork_id, valid_from, valid_to);

create table if not exists public.workforce_allocation_benefit_assignments (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references public.workforce_allocation_works(id) on delete restrict,
  subwork_id uuid not null references public.workforce_allocation_subworks(id) on delete restrict,
  benefit_table_id uuid not null references public.workforce_benefit_tables(id) on delete restrict,
  valid_from date not null default current_date,
  valid_to date,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_allocation_benefit_assignments_validity check (
    valid_to is null or valid_to >= valid_from
  )
);
create index if not exists idx_workforce_allocation_benefit_assignments_subwork
  on public.workforce_allocation_benefit_assignments(subwork_id, valid_from, valid_to);

create or replace function public.validate_workforce_allocation_cost_assignment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.workforce_allocation_subworks
     where id = new.subwork_id and work_id = new.work_id
  ) then
    raise exception 'A sub-obra precisa pertencer à obra selecionada.';
  end if;
  if tg_table_name = 'workforce_allocation_tax_assignments'
     and not exists (select 1 from public.workforce_tax_tables
                      where id = (to_jsonb(new)->>'tax_table_id')::uuid and active) then
    raise exception 'Selecione uma tabela tributária ativa.';
  end if;
  if tg_table_name = 'workforce_allocation_benefit_assignments'
     and not exists (select 1 from public.workforce_benefit_tables
                      where id = (to_jsonb(new)->>'benefit_table_id')::uuid and active) then
    raise exception 'Selecione uma tabela de benefícios ativa.';
  end if;
  return new;
end;
$$;
drop trigger if exists workforce_allocation_tax_assignments_validate
  on public.workforce_allocation_tax_assignments;
create trigger workforce_allocation_tax_assignments_validate
  before insert or update on public.workforce_allocation_tax_assignments
  for each row execute function public.validate_workforce_allocation_cost_assignment();
drop trigger if exists workforce_allocation_benefit_assignments_validate
  on public.workforce_allocation_benefit_assignments;
create trigger workforce_allocation_benefit_assignments_validate
  before insert or update on public.workforce_allocation_benefit_assignments
  for each row execute function public.validate_workforce_allocation_cost_assignment();

-- Replace the validator with a dual-path version. Legacy-shaped rows retain
-- their previous rules; new rows derive scope only from new work/sub-work IDs.
create or replace function public.validate_workforce_allocation_node()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_parent public.workforce_allocation_nodes%rowtype;
  v_location public.employee_allocation_nodes%rowtype;
  v_client public.employee_allocation_nodes%rowtype;
  v_role public.recruitment_approved_roles%rowtype;
  v_work public.workforce_allocation_works%rowtype;
  v_subwork public.workforce_allocation_subworks%rowtype;
  v_new_role public.workforce_allocation_roles%rowtype;
begin
  new.name := btrim(new.name);
  new.leader := nullif(btrim(coalesce(new.leader, '')), '');
  new.supervisor := nullif(btrim(coalesce(new.supervisor, '')), '');
  if new.name = '' or char_length(new.name) > 120 then
    raise exception 'Informe um nome de até 120 caracteres.';
  end if;

  if new.work_id is not null then
    if tg_op = 'UPDATE' and (
      old.parent_id is distinct from new.parent_id
      or old.node_type is distinct from new.node_type
      or old.work_id is distinct from new.work_id
      or old.subwork_id is distinct from new.subwork_id
    ) then
      raise exception 'A estrutura de um item existente não pode ser alterada.';
    end if;
    select * into v_work from public.workforce_allocation_works where id = new.work_id;
    select * into v_subwork from public.workforce_allocation_subworks where id = new.subwork_id;
    if not found or v_subwork.work_id <> v_work.id then
      raise exception 'Selecione uma sub-obra válida da obra escolhida.';
    end if;
    if not v_work.active or not v_subwork.active then
      if tg_op = 'INSERT' then
        raise exception 'Não é possível adicionar itens sob uma estrutura inativa.';
      end if;
    end if;

    if new.node_type = 'AREA' then
      if new.parent_id is not null then
        raise exception 'A área deve ser criada diretamente sob a sub-obra.';
      end if;
    else
      if new.parent_id is null then
        raise exception 'Somente áreas podem ser criadas diretamente sob a sub-obra.';
      end if;
      select * into v_parent
        from public.workforce_allocation_nodes
       where id = new.parent_id;
      if not found or v_parent.work_id is distinct from new.work_id
         or v_parent.subwork_id is distinct from new.subwork_id then
        raise exception 'O item superior não pertence à mesma obra e sub-obra.';
      end if;
      if tg_op = 'INSERT' and not v_parent.active then
        raise exception 'Não é possível adicionar um item sob uma estrutura inativa.';
      end if;
      if not (
        (v_parent.node_type = 'AREA' and new.node_type = 'SHIFT')
        or (v_parent.node_type = 'SHIFT' and new.node_type = 'WORK_CENTER')
        or (v_parent.node_type = 'WORK_CENTER' and new.node_type = 'POSITION')
      ) then
        raise exception 'O nível informado não pode ser criado sob este item.';
      end if;
    end if;

    new.client_id := null;
    new.location_id := null;
    new.role_id := null;
    if new.node_type = 'AREA' then
      new.leader := nullif(btrim(coalesce(new.leader, '')), '');
      new.supervisor := nullif(btrim(coalesce(new.supervisor, '')), '');
    else
      new.leader := null;
      new.supervisor := null;
    end if;
    if new.node_type = 'POSITION' then
      if new.workforce_role_id is null then
        raise exception 'Selecione o cargo cadastrado para esta obra.';
      end if;
      select * into v_new_role
        from public.workforce_allocation_roles
       where id = new.workforce_role_id;
      if not found or v_new_role.work_id <> new.work_id then
        raise exception 'O cargo pertence a outra obra.';
      end if;
      if v_new_role.subwork_id is not null and v_new_role.subwork_id <> new.subwork_id then
        raise exception 'O cargo está vinculado a outra sub-obra.';
      end if;
      if not v_new_role.active and (tg_op = 'INSERT' or old.workforce_role_id is distinct from new.workforce_role_id) then
        raise exception 'O cargo selecionado está inativo.';
      end if;
    else
      new.workforce_role_id := null;
    end if;
    return new;
  end if;

  -- Original 140 validation for legacy-shaped rows.
  if tg_op = 'UPDATE' and (
    old.parent_id is distinct from new.parent_id
    or old.node_type is distinct from new.node_type
    or old.client_id is distinct from new.client_id
    or old.location_id is distinct from new.location_id
  ) then
    raise exception 'A estrutura de um item existente não pode ser alterada.';
  end if;
  if new.node_type = 'AREA' then
    if new.parent_id is not null or new.location_id is null then
      raise exception 'A área deve ser criada diretamente sob a sub-obra.';
    end if;
    select * into v_location from public.employee_allocation_nodes where id = new.location_id;
    if not found or v_location.node_type <> 'LOCATION' or v_location.parent_id is null then
      raise exception 'A área deve ser vinculada a uma sub-obra.';
    end if;
    if tg_op = 'INSERT' and not v_location.active then
      raise exception 'Não é possível criar uma área em uma sub-obra inativa.';
    end if;
    select * into v_client from public.employee_allocation_nodes where id = v_location.parent_id;
    if not found or v_client.node_type <> 'CLIENT' then
      raise exception 'A sub-obra informada não pertence a uma obra.';
    end if;
    if tg_op = 'INSERT' and not v_client.active then
      raise exception 'Não é possível criar uma área em uma obra inativa.';
    end if;
    new.client_id := v_client.id;
    new.role_id := null;
  else
    if new.parent_id is null then
      raise exception 'Somente áreas podem ser criadas diretamente sob a sub-obra.';
    end if;
    select * into v_parent from public.workforce_allocation_nodes where id = new.parent_id;
    if not found then raise exception 'O item superior não existe.'; end if;
    if tg_op = 'INSERT' and not v_parent.active then
      raise exception 'Não é possível adicionar um item sob uma estrutura inativa.';
    end if;
    if not (
      (v_parent.node_type = 'AREA' and new.node_type = 'SHIFT')
      or (v_parent.node_type = 'SHIFT' and new.node_type = 'WORK_CENTER')
      or (v_parent.node_type = 'WORK_CENTER' and new.node_type = 'POSITION')
    ) then
      raise exception 'O nível informado não pode ser criado sob este item.';
    end if;
    new.client_id := v_parent.client_id;
    new.location_id := v_parent.location_id;
    new.leader := null;
    new.supervisor := null;
    if new.node_type <> 'POSITION' then new.role_id := null; end if;
  end if;
  if new.node_type = 'POSITION' then
    if new.role_id is null then raise exception 'Selecione o cargo da posição.'; end if;
    select * into v_role from public.recruitment_approved_roles where id = new.role_id;
    if not found or v_role.client_id is distinct from new.client_id then
      raise exception 'O cargo pertence a outra obra.';
    end if;
    if not v_role.active and (tg_op = 'INSERT' or old.role_id is distinct from new.role_id) then
      raise exception 'O cargo selecionado está inativo.';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.validate_workforce_allocation_subwork()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.workforce_allocation_works
     where id = new.work_id and active
  ) and (tg_op = 'INSERT' or old.work_id is distinct from new.work_id) then
    raise exception 'Selecione uma obra ativa.';
  end if;
  return new;
end;
$$;
drop trigger if exists workforce_allocation_subworks_validate
  on public.workforce_allocation_subworks;
create trigger workforce_allocation_subworks_validate
  before insert or update of work_id on public.workforce_allocation_subworks
  for each row execute function public.validate_workforce_allocation_subwork();

-- Guard deletion/inactivation for works and sub-works that have structure or
-- cost history; users may deactivate them instead.
create or replace function public.guard_workforce_allocation_scope_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_table_name = 'workforce_allocation_works' then
    if exists (select 1 from public.workforce_allocation_subworks where work_id = old.id)
       or exists (select 1 from public.workforce_allocation_roles where work_id = old.id)
       or exists (select 1 from public.workforce_allocation_nodes where work_id = old.id)
       or exists (select 1 from public.workforce_allocation_links link
                   join public.workforce_allocation_nodes node on node.id = link.position_id
                  where node.work_id = old.id) then
      raise exception 'A obra possui sub-obras, cargos ou histórico; inative-a para preservar os dados.';
    end if;
  else
    if exists (select 1 from public.workforce_allocation_nodes where subwork_id = old.id)
       or exists (select 1 from public.workforce_allocation_tax_assignments where subwork_id = old.id)
       or exists (select 1 from public.workforce_allocation_benefit_assignments where subwork_id = old.id)
       or exists (select 1 from public.workforce_allocation_cost_items where subwork_id = old.id) then
      raise exception 'A sub-obra possui estrutura ou custos; inative-a para preservar os dados.';
    end if;
  end if;
  return old;
end;
$$;

drop trigger if exists workforce_allocation_works_guard_delete on public.workforce_allocation_works;
create trigger workforce_allocation_works_guard_delete
  before delete on public.workforce_allocation_works
  for each row execute function public.guard_workforce_allocation_scope_delete();
drop trigger if exists workforce_allocation_subworks_guard_delete on public.workforce_allocation_subworks;
create trigger workforce_allocation_subworks_guard_delete
  before delete on public.workforce_allocation_subworks
  for each row execute function public.guard_workforce_allocation_scope_delete();

create or replace function public.guard_workforce_allocation_scope_deactivation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.active and not new.active then
    if tg_table_name = 'workforce_allocation_works' and exists (
      select 1
        from public.workforce_allocation_links link
        join public.workforce_allocation_nodes position on position.id = link.position_id
       where position.work_id = old.id and link.ended_at is null
    ) then
      raise exception 'Transfira ou desaloque os funcionários antes de inativar esta obra.';
    end if;
    if tg_table_name = 'workforce_allocation_subworks' and exists (
      select 1
        from public.workforce_allocation_links link
        join public.workforce_allocation_nodes position on position.id = link.position_id
       where position.subwork_id = old.id and link.ended_at is null
    ) then
      raise exception 'Transfira ou desaloque os funcionários antes de inativar esta sub-obra.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists workforce_allocation_works_guard_deactivation
  on public.workforce_allocation_works;
create trigger workforce_allocation_works_guard_deactivation
  before update of active on public.workforce_allocation_works
  for each row execute function public.guard_workforce_allocation_scope_deactivation();
drop trigger if exists workforce_allocation_subworks_guard_deactivation
  on public.workforce_allocation_subworks;
create trigger workforce_allocation_subworks_guard_deactivation
  before update of active on public.workforce_allocation_subworks
  for each row execute function public.guard_workforce_allocation_scope_deactivation();

create or replace function public.enforce_workforce_allocation_update_permission()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_edit_changed boolean;
  v_active_changed boolean;
begin
  v_edit_changed :=
    old.name is distinct from new.name
    or old.leader is distinct from new.leader
    or old.supervisor is distinct from new.supervisor
    or old.role_id is distinct from new.role_id
    or old.workforce_role_id is distinct from new.workforce_role_id
    or old.sort_order is distinct from new.sort_order;
  v_active_changed := old.active is distinct from new.active;
  if v_edit_changed and not (
    public.current_profile_has_permission('rh.allocations.edit')
    and public.current_profile_has_permission('rh.allocations.view')
  ) then
    raise exception 'Você não tem permissão para editar este item da estrutura.';
  end if;
  if v_active_changed and not (
    public.current_profile_has_permission('rh.allocations.deactivate')
    and public.current_profile_has_permission('rh.allocations.view')
  ) then
    raise exception 'Você não tem permissão para alterar o status deste item da estrutura.';
  end if;
  return new;
end;
$$;

drop view if exists public.workforce_allocation_role_options;
create view public.workforce_allocation_role_options as
  select role.id, role.work_id, role.subwork_id, role.name, role.level, role.active
    from public.workforce_allocation_roles role
   where public.current_profile_has_permission('rh.allocations.view')
     and public.current_profile_can_access_workforce_work(role.work_id)
  union all
  select role.id, role.client_id as work_id,
         role.allocation_location_id as subwork_id,
         role.name, role.level, role.active
    from public.recruitment_approved_roles role
   where role.client_id is not null
     and public.current_profile_has_permission('rh.allocations.view')
     and (
       not public.current_profile_is_external()
       or public.current_profile_can_access_node(role.client_id)
     );
  -- The legacy side of the allocation screen remains available in its own tab.
  -- Keep its safe role projection during the transition; the new board filters
  -- by the independent work IDs it receives.

revoke all on public.workforce_allocation_role_options from public, anon;
grant select on public.workforce_allocation_role_options to authenticated;

-- The new allocation work hierarchy is independent of the legacy CLIENT and
-- LOCATION nodes. Existing values remain available only in the legacy tab.
alter table public.workforce_allocation_works enable row level security;
alter table public.workforce_allocation_subworks enable row level security;
alter table public.profile_workforce_allocation_work_access enable row level security;
alter table public.workforce_allocation_roles enable row level security;
alter table public.workforce_allocation_cost_items enable row level security;
alter table public.workforce_allocation_cost_settings enable row level security;
alter table public.workforce_allocation_tax_assignments enable row level security;
alter table public.workforce_allocation_benefit_assignments enable row level security;

revoke all on public.workforce_allocation_works, public.workforce_allocation_subworks,
  public.profile_workforce_allocation_work_access, public.workforce_allocation_roles,
  public.workforce_allocation_cost_items, public.workforce_allocation_cost_settings,
  public.workforce_allocation_tax_assignments, public.workforce_allocation_benefit_assignments
from public, anon, authenticated;

grant select, insert, update, delete on public.workforce_allocation_works,
  public.workforce_allocation_subworks, public.workforce_allocation_roles,
  public.workforce_allocation_cost_items, public.workforce_allocation_cost_settings,
  public.workforce_allocation_tax_assignments, public.workforce_allocation_benefit_assignments
to authenticated;
grant select, insert, delete on public.profile_workforce_allocation_work_access to authenticated;

create policy workforce_allocation_works_select on public.workforce_allocation_works
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.allocations.view')
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
        )
      )
    )
    and public.current_profile_can_access_workforce_work(id)
  );
create policy workforce_allocation_works_insert on public.workforce_allocation_works
  for insert to authenticated with check (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.obras.manage')
    and public.current_profile_has_permission('rh.allocations.view')
  );
create policy workforce_allocation_works_update on public.workforce_allocation_works
  for update to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.obras.manage')
    and public.current_profile_has_permission('rh.allocations.view')
  ) with check (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.obras.manage')
    and public.current_profile_has_permission('rh.allocations.view')
  );
create policy workforce_allocation_works_delete on public.workforce_allocation_works
  for delete to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.obras.manage')
    and public.current_profile_has_permission('rh.allocations.view')
  );

create policy workforce_allocation_subworks_select on public.workforce_allocation_subworks
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.allocations.view')
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
        )
      )
    )
    and public.current_profile_can_access_workforce_work(work_id)
  );
create policy workforce_allocation_subworks_insert on public.workforce_allocation_subworks
  for insert to authenticated with check (
    (
      public.current_profile_has_permission('rh.subobras.manage')
      or public.current_profile_has_permission('rh.allocations.create_location')
    )
    and public.current_profile_has_permission('rh.allocations.view')
    and public.current_profile_can_access_workforce_work(work_id)
  );
create policy workforce_allocation_subworks_update on public.workforce_allocation_subworks
  for update to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.subobras.manage')
    and public.current_profile_has_permission('rh.allocations.view')
  ) with check (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.subobras.manage')
    and public.current_profile_has_permission('rh.allocations.view')
  );
create policy workforce_allocation_subworks_delete on public.workforce_allocation_subworks
  for delete to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.subobras.manage')
    and public.current_profile_has_permission('rh.allocations.view')
  );

create policy profile_workforce_allocation_work_access_select
  on public.profile_workforce_allocation_work_access
  for select to authenticated using (
    profile_id = auth.uid()
    or (not public.current_profile_is_external() and public.is_admin())
  );
create policy profile_workforce_allocation_work_access_manage
  on public.profile_workforce_allocation_work_access
  for all to authenticated using (
    not public.current_profile_is_external() and public.is_admin()
  ) with check (
    not public.current_profile_is_external() and public.is_admin()
  );

create policy workforce_allocation_roles_select on public.workforce_allocation_roles
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.cargos.view')
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
        )
      )
    )
    and public.current_profile_can_access_workforce_work(work_id)
  );
create policy workforce_allocation_roles_insert on public.workforce_allocation_roles
  for insert to authenticated with check (
    public.current_profile_has_permission('rh.cargos.manage')
    and public.current_profile_can_access_workforce_work(work_id)
  );
create policy workforce_allocation_roles_update on public.workforce_allocation_roles
  for update to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.cargos.manage')
  ) with check (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.cargos.manage')
  );
create policy workforce_allocation_roles_delete on public.workforce_allocation_roles
  for delete to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.cargos.manage')
  );

create policy workforce_allocation_cost_items_read on public.workforce_allocation_cost_items
  for select to authenticated using (
    (
      case category
        when 'TRIBUTO' then public.current_profile_has_permission('rh.tributos.view')
        when 'BENEFICIO' then public.current_profile_has_permission('rh.beneficios.view')
        when 'OUTRA_DESPESA' then public.current_profile_has_permission('rh.despesas.view')
        else false
      end
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
        )
      )
    )
    and public.current_profile_can_access_workforce_work(work_id)
  );
create policy workforce_allocation_cost_items_write on public.workforce_allocation_cost_items
  for all to authenticated using (
    not public.current_profile_is_external()
    and case category
      when 'TRIBUTO' then public.current_profile_has_permission('rh.tributos.manage')
      when 'BENEFICIO' then public.current_profile_has_permission('rh.beneficios.manage')
      when 'OUTRA_DESPESA' then public.current_profile_has_permission('rh.despesas.manage')
      else false
    end
  ) with check (
    not public.current_profile_is_external()
    and case category
      when 'TRIBUTO' then public.current_profile_has_permission('rh.tributos.manage')
      when 'BENEFICIO' then public.current_profile_has_permission('rh.beneficios.manage')
      when 'OUTRA_DESPESA' then public.current_profile_has_permission('rh.despesas.manage')
      else false
    end
  );

create policy workforce_allocation_cost_settings_read on public.workforce_allocation_cost_settings
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.costs.view')
      or public.current_profile_has_permission('rh.cargos.view')
      or public.current_profile_has_permission('gerencial.dre.view')
      or public.current_profile_has_permission('gerencial.dre_costs.view')
    )
    and public.current_profile_can_access_workforce_work(work_id)
  );
create policy workforce_allocation_cost_settings_write on public.workforce_allocation_cost_settings
  for all to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.costs.manage')
  ) with check (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.costs.manage')
  );

create policy workforce_allocation_tax_assignments_read on public.workforce_allocation_tax_assignments
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.costs.view')
      or public.current_profile_has_permission('rh.tributos.view')
      or (
        public.current_profile_has_permission('rh.encargos.view')
        and public.current_profile_has_permission('rh.provisoes.view')
      )
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
        )
      )
    )
    and public.current_profile_can_access_workforce_work(work_id)
  );
create policy workforce_allocation_tax_assignments_write on public.workforce_allocation_tax_assignments
  for all to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.costs.manage')
  ) with check (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.costs.manage')
  );

create policy workforce_allocation_benefit_assignments_read on public.workforce_allocation_benefit_assignments
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.costs.view')
      or public.current_profile_has_permission('rh.beneficios.view')
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
        )
      )
    )
    and public.current_profile_can_access_workforce_work(work_id)
  );
create policy workforce_allocation_benefit_assignments_write on public.workforce_allocation_benefit_assignments
  for all to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.costs.manage')
  ) with check (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.costs.manage')
  );

-- New allocation nodes use independent work/sub-work scope.
drop policy if exists workforce_allocation_nodes_select on public.workforce_allocation_nodes;
create policy workforce_allocation_nodes_select on public.workforce_allocation_nodes
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.allocations.view')
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
        )
      )
    )
    and (
      (work_id is not null and public.current_profile_can_access_workforce_work(work_id))
      or (work_id is null and (
        not public.current_profile_is_external()
        or public.current_profile_can_access_node(client_id)
      ))
    )
  );
drop policy if exists workforce_allocation_nodes_insert on public.workforce_allocation_nodes;
create policy workforce_allocation_nodes_insert on public.workforce_allocation_nodes
  for insert to authenticated with check (
    public.current_profile_has_permission('rh.allocations.view')
    and case node_type
      when 'AREA' then public.current_profile_has_permission('rh.allocations.create_area')
      when 'SHIFT' then public.current_profile_has_permission('rh.allocations.create_shift')
      when 'WORK_CENTER' then public.current_profile_has_permission('rh.allocations.create_work_center')
      when 'POSITION' then public.current_profile_has_permission('rh.allocations.create_position')
      else false
    end
    and (
      (work_id is not null and public.current_profile_can_access_workforce_work(work_id))
      or (work_id is null and (
        not public.current_profile_is_external()
        or public.current_profile_can_access_node(client_id)
      ))
    )
  );

-- External employee visibility follows new work grants after transfer.
create or replace function public.current_profile_can_view_employee(p_employee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.employees employee
     where employee.id = p_employee_id
       and (
         (
           not public.current_profile_is_external()
           and (
             public.is_admin()
             or public.current_profile_company_allowed(employee.company_code)
           )
         )
         or (
           public.current_profile_is_external()
           and (
             (
               employee.allocation_position_id is not null
               and public.current_profile_can_access_node(employee.allocation_position_id)
             )
             or exists (
               select 1
                 from public.workforce_allocation_links link
                 join public.workforce_allocation_nodes position
                   on position.id = link.position_id
                where link.employee_id = employee.id
                  and link.ended_at is null
                  and public.current_profile_can_access_workforce_work(position.work_id)
             )
             or exists (
               select 1
                 from public.profile_client_access access
                 join public.employee_allocation_nodes client
                   on client.id = access.client_node_id
                  and client.node_type = 'CLIENT'
                  and client.parent_id is null
                 cross join lateral (
                   select
                     public.normalize_client_reference(client.name) as full_name,
                     public.normalize_client_reference(regexp_replace(
                       client.name, '[[:space:]]*[-–—/|,;][[:space:]]*.*$', ''
                     )) as brand_name
                 ) client_ref
                where access.profile_id = auth.uid()
                  and employee.registered_client is not null
                  and (
                    (client_ref.full_name <> '' and position(
                      client_ref.full_name in public.normalize_client_reference(employee.registered_client)
                    ) > 0)
                    or (length(client_ref.brand_name) >= 3 and position(
                      client_ref.brand_name in public.normalize_client_reference(employee.registered_client)
                    ) > 0)
                  )
             )
           )
         )
       )
  );
$$;
revoke all on function public.current_profile_can_view_employee(uuid) from public, anon;
grant execute on function public.current_profile_can_view_employee(uuid) to authenticated;

create or replace function public.save_workforce_allocation_subwork_cost_tables(
  p_subwork_id uuid,
  p_charge_table_id uuid,
  p_provision_table_id uuid,
  p_benefit_table_id uuid,
  p_valid_from date
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_work_id uuid;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.allocations.view')
     or not public.current_profile_has_permission('rh.beneficios.manage')
     or not public.current_profile_has_permission('rh.beneficios.view')
     or not (
       (
         public.current_profile_has_permission('rh.encargos.manage')
         and public.current_profile_has_permission('rh.encargos.view')
         and public.current_profile_has_permission('rh.provisoes.manage')
         and public.current_profile_has_permission('rh.provisoes.view')
       )
       or (
         public.current_profile_has_permission('rh.tributos.manage')
         and public.current_profile_has_permission('rh.tributos.view')
       )
       or public.current_profile_has_permission('rh.costs.manage')
     ) then
    raise exception 'Sem permissão para vincular custos à nova sub-obra.';
  end if;
  if p_valid_from is null then raise exception 'Informe a data de vigência.'; end if;
  select work_id into v_work_id
    from public.workforce_allocation_subworks
   where id = p_subwork_id and active
   for update;
  if not found then raise exception 'Selecione uma sub-obra ativa da nova estrutura.'; end if;
  if not exists (
    select 1 from public.workforce_tax_tables
     where id = p_charge_table_id and table_kind = 'ENCARGOS' and active
  ) then raise exception 'Selecione uma tabela ativa de Encargos.'; end if;
  if not exists (
    select 1 from public.workforce_tax_tables
     where id = p_provision_table_id and table_kind = 'PROVISOES' and active
  ) then raise exception 'Selecione uma tabela ativa de Provisões.'; end if;
  if not exists (
    select 1 from public.workforce_benefit_tables
     where id = p_benefit_table_id and active
  ) then raise exception 'Selecione uma tabela de Benefícios ativa.'; end if;

  if exists (
    select 1 from public.workforce_allocation_tax_assignments
     where subwork_id = p_subwork_id and valid_to is null and valid_from > p_valid_from
  ) or exists (
    select 1 from public.workforce_allocation_benefit_assignments
     where subwork_id = p_subwork_id and valid_to is null and valid_from > p_valid_from
  ) then
    raise exception 'A data informada não pode anteceder uma vigência futura já cadastrada.';
  end if;

  update public.workforce_allocation_tax_assignments
     set valid_to = p_valid_from - 1, updated_at = now(), updated_by = auth.uid()
   where subwork_id = p_subwork_id and valid_to is null and valid_from < p_valid_from;
  update public.workforce_allocation_benefit_assignments
     set valid_to = p_valid_from - 1, updated_at = now(), updated_by = auth.uid()
   where subwork_id = p_subwork_id and valid_to is null and valid_from < p_valid_from;

  update public.workforce_allocation_tax_assignments assignment
     set tax_table_id = case table_row.table_kind
           when 'ENCARGOS' then p_charge_table_id
           when 'PROVISOES' then p_provision_table_id
         end,
         updated_at = now(),
         updated_by = auth.uid()
    from public.workforce_tax_tables table_row
   where assignment.tax_table_id = table_row.id
     and assignment.subwork_id = p_subwork_id
     and assignment.valid_from = p_valid_from
     and assignment.valid_to is null;
  update public.workforce_allocation_benefit_assignments
     set benefit_table_id = p_benefit_table_id,
         updated_at = now(),
         updated_by = auth.uid()
   where subwork_id = p_subwork_id
     and valid_from = p_valid_from
     and valid_to is null;

  insert into public.workforce_allocation_tax_assignments
    (work_id, subwork_id, tax_table_id, valid_from, updated_by)
  select v_work_id, p_subwork_id, new_table_id, p_valid_from, auth.uid()
    from (values (p_charge_table_id), (p_provision_table_id)) selected(new_table_id)
   where not exists (
     select 1
       from public.workforce_allocation_tax_assignments existing
       join public.workforce_tax_tables existing_table on existing_table.id = existing.tax_table_id
      where existing.subwork_id = p_subwork_id
        and existing.valid_from = p_valid_from
        and existing.valid_to is null
        and existing_table.table_kind = (
          select chosen.table_kind
            from public.workforce_tax_tables chosen
           where chosen.id = selected.new_table_id
        )
   );
  insert into public.workforce_allocation_benefit_assignments
    (work_id, subwork_id, benefit_table_id, valid_from, updated_by)
  select v_work_id, p_subwork_id, p_benefit_table_id, p_valid_from, auth.uid()
   where not exists (
     select 1 from public.workforce_allocation_benefit_assignments
      where subwork_id = p_subwork_id
        and valid_from = p_valid_from
        and valid_to is null
   );
end;
$$;
revoke all on function public.save_workforce_allocation_subwork_cost_tables(uuid, uuid, uuid, uuid, date)
  from public, anon;
grant execute on function public.save_workforce_allocation_subwork_cost_tables(uuid, uuid, uuid, uuid, date)
  to authenticated;

commit;
