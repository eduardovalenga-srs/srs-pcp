-- =============================================================
-- 151_workforce_allocation_simulations.sql
-- Cenários compartilhados de simulação, isolados da alocação oficial.
-- Cada cenário é uma cópia editável de uma única obra da nova estrutura.
-- =============================================================
begin;

create table public.workforce_allocation_simulations (
  id uuid primary key default gen_random_uuid(),
  source_work_id uuid not null unique
    references public.workforce_allocation_works(id) on delete cascade,
  work_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_allocation_simulations_work_name_not_blank
    check (btrim(work_name) <> '')
);

create table public.workforce_allocation_simulation_subworks (
  id uuid primary key,
  simulation_id uuid not null
    references public.workforce_allocation_simulations(id) on delete cascade,
  source_subwork_id uuid,
  name text not null,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  unique (id, simulation_id),
  constraint workforce_allocation_simulation_subworks_name_not_blank
    check (btrim(name) <> ''),
  constraint workforce_allocation_simulation_subworks_name_length
    check (char_length(name) <= 120)
);

create unique index workforce_allocation_simulation_subworks_name_key
  on public.workforce_allocation_simulation_subworks (simulation_id, lower(btrim(name)));

create table public.workforce_allocation_simulation_nodes (
  id uuid primary key,
  simulation_id uuid not null
    references public.workforce_allocation_simulations(id) on delete cascade,
  source_node_id uuid,
  subwork_id uuid not null,
  parent_id uuid,
  node_type text not null check (node_type in ('AREA', 'SHIFT', 'WORK_CENTER', 'POSITION')),
  name text not null,
  leader text,
  supervisor text,
  role_name text,
  role_level text,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  unique (id, simulation_id),
  foreign key (subwork_id, simulation_id)
    references public.workforce_allocation_simulation_subworks(id, simulation_id)
    on delete cascade,
  foreign key (parent_id, simulation_id)
    references public.workforce_allocation_simulation_nodes(id, simulation_id)
    on delete cascade,
  constraint workforce_allocation_simulation_nodes_name_not_blank
    check (btrim(name) <> ''),
  constraint workforce_allocation_simulation_nodes_name_length
    check (char_length(name) <= 120),
  constraint workforce_allocation_simulation_nodes_leader_length
    check (leader is null or char_length(leader) <= 150),
  constraint workforce_allocation_simulation_nodes_supervisor_length
    check (supervisor is null or char_length(supervisor) <= 150),
  constraint workforce_allocation_simulation_nodes_role_only_position
    check ((role_name is null and role_level is null) or node_type = 'POSITION'),
  constraint workforce_allocation_simulation_nodes_area_shape
    check ((node_type = 'AREA' and parent_id is null) or (node_type <> 'AREA' and parent_id is not null))
);

create unique index workforce_allocation_simulation_nodes_sibling_name_key
  on public.workforce_allocation_simulation_nodes (
    simulation_id,
    coalesce(parent_id, subwork_id),
    lower(btrim(name))
  )
  where node_type <> 'POSITION';
create index workforce_allocation_simulation_nodes_parent_idx
  on public.workforce_allocation_simulation_nodes (simulation_id, parent_id, sort_order, name);

create table public.workforce_allocation_simulation_assignments (
  id uuid primary key default gen_random_uuid(),
  simulation_id uuid not null
    references public.workforce_allocation_simulations(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  position_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  unique (simulation_id, employee_id),
  unique (simulation_id, position_id),
  foreign key (position_id, simulation_id)
    references public.workforce_allocation_simulation_nodes(id, simulation_id)
    on delete cascade
);

create index workforce_allocation_simulation_assignments_employee_idx
  on public.workforce_allocation_simulation_assignments (employee_id, simulation_id);

create trigger workforce_allocation_simulations_set_updated_at
  before update on public.workforce_allocation_simulations
  for each row execute function public.set_updated_at();
create trigger workforce_allocation_simulation_subworks_set_updated_at
  before update on public.workforce_allocation_simulation_subworks
  for each row execute function public.set_updated_at();
create trigger workforce_allocation_simulation_nodes_set_updated_at
  before update on public.workforce_allocation_simulation_nodes
  for each row execute function public.set_updated_at();
create trigger workforce_allocation_simulation_assignments_set_updated_at
  before update on public.workforce_allocation_simulation_assignments
  for each row execute function public.set_updated_at();

-- A cópia mantém a árvore e os cargos como estavam no momento da geração.
-- IDs dos itens copiados são preservados para manter parent_id e posição
-- facilmente rastreáveis; todas as gravações ocorrem em tabelas próprias.
create or replace function public.create_workforce_allocation_simulation(p_work_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_work public.workforce_allocation_works%rowtype;
  v_simulation_id uuid;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.allocations.view')
     or not public.current_profile_has_permission('rh.allocations.assign') then
    raise exception 'Sem permissão para gerar uma simulação de alocação.';
  end if;

  select * into v_work
    from public.workforce_allocation_works
   where id = p_work_id
     and active
   for update;
  if not found then
    raise exception 'Selecione uma obra ativa da nova estrutura.';
  end if;

  delete from public.workforce_allocation_simulations
   where source_work_id = p_work_id;

  insert into public.workforce_allocation_simulations
    (source_work_id, work_name, created_by, updated_by)
  values
    (v_work.id, v_work.name, auth.uid(), auth.uid())
  returning id into v_simulation_id;

  insert into public.workforce_allocation_simulation_subworks
    (id, simulation_id, source_subwork_id, name, active, sort_order, created_by, updated_by)
  select subwork.id, v_simulation_id, subwork.id, subwork.name, subwork.active,
         subwork.sort_order, auth.uid(), auth.uid()
    from public.workforce_allocation_subworks subwork
   where subwork.work_id = p_work_id;

  insert into public.workforce_allocation_simulation_nodes
    (id, simulation_id, source_node_id, subwork_id, parent_id, node_type, name,
     leader, supervisor, role_name, role_level, active, sort_order, created_by, updated_by)
  select node.id,
         v_simulation_id,
         node.id,
         node.subwork_id,
         node.parent_id,
         node.node_type,
         node.name,
         node.leader,
         node.supervisor,
         role.name,
         role.level,
         node.active,
         node.sort_order,
         auth.uid(),
         auth.uid()
    from public.workforce_allocation_nodes node
    left join public.workforce_allocation_roles role
      on role.id = node.workforce_role_id
   where node.work_id = p_work_id;

  insert into public.workforce_allocation_simulation_assignments
    (simulation_id, employee_id, position_id, created_by, updated_by)
  select v_simulation_id, link.employee_id, link.position_id, auth.uid(), auth.uid()
    from public.workforce_allocation_links link
    join public.workforce_allocation_nodes position
      on position.id = link.position_id
   where link.ended_at is null
     and position.work_id = p_work_id
     and position.node_type = 'POSITION'
     and public.current_profile_can_view_employee(link.employee_id);

  return v_simulation_id;
end;
$$;

create or replace function public.create_workforce_allocation_simulation_subwork(
  p_simulation_id uuid,
  p_name text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.allocations.view')
     or not (
       public.current_profile_has_permission('rh.allocations.create_location')
       or public.current_profile_has_permission('rh.subobras.manage')
     ) then
    raise exception 'Sem permissão para criar sub-obras na simulação.';
  end if;
  if not exists (
    select 1 from public.workforce_allocation_simulations
     where id = p_simulation_id for update
  ) then
    raise exception 'Simulação não encontrada.';
  end if;
  if btrim(coalesce(p_name, '')) = '' or char_length(btrim(p_name)) > 120 then
    raise exception 'Informe o nome da sub-obra (até 120 caracteres).';
  end if;

  insert into public.workforce_allocation_simulation_subworks
    (simulation_id, name, created_by, updated_by)
  values (p_simulation_id, btrim(p_name), auth.uid(), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.update_workforce_allocation_simulation_subwork(
  p_subwork_id uuid,
  p_name text,
  p_active boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_subwork public.workforce_allocation_simulation_subworks%rowtype;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.allocations.view')
     or not (
       public.current_profile_has_permission('rh.allocations.edit')
       or public.current_profile_has_permission('rh.allocations.deactivate')
       or public.current_profile_has_permission('rh.subobras.manage')
     ) then
    raise exception 'Sem permissão para editar sub-obras da simulação.';
  end if;
  select * into v_subwork
    from public.workforce_allocation_simulation_subworks
   where id = p_subwork_id
   for update;
  if not found then raise exception 'Sub-obra simulada não encontrada.'; end if;
  if btrim(coalesce(p_name, '')) = '' or char_length(btrim(p_name)) > 120 then
    raise exception 'Informe o nome da sub-obra (até 120 caracteres).';
  end if;
  if v_subwork.active is distinct from p_active
     and not (
       public.current_profile_has_permission('rh.allocations.deactivate')
       or public.current_profile_has_permission('rh.subobras.manage')
     ) then
    raise exception 'Sem permissão para alterar o status da sub-obra.';
  end if;
  if v_subwork.name is distinct from btrim(p_name)
     and not (
       public.current_profile_has_permission('rh.allocations.edit')
       or public.current_profile_has_permission('rh.subobras.manage')
     ) then
    raise exception 'Sem permissão para editar a sub-obra.';
  end if;
  if v_subwork.active and not p_active and exists (
    select 1
      from public.workforce_allocation_simulation_assignments assignment
      join public.workforce_allocation_simulation_nodes position
        on position.id = assignment.position_id
       and position.simulation_id = assignment.simulation_id
     where position.subwork_id = p_subwork_id
  ) then
    raise exception 'Desaloque os funcionários da simulação antes de inativar esta sub-obra.';
  end if;
  update public.workforce_allocation_simulation_subworks
     set name = btrim(p_name),
         active = p_active,
         updated_by = auth.uid()
   where id = p_subwork_id;
end;
$$;

create or replace function public.delete_workforce_allocation_simulation_subwork(p_subwork_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.allocations.view')
     or not (
       public.current_profile_has_permission('rh.allocations.delete')
       or public.current_profile_has_permission('rh.subobras.manage')
     ) then
    raise exception 'Sem permissão para excluir sub-obras da simulação.';
  end if;
  if exists (
    select 1 from public.workforce_allocation_simulation_nodes
     where subwork_id = p_subwork_id
  ) then
    raise exception 'Exclua primeiro a estrutura desta sub-obra.';
  end if;
  delete from public.workforce_allocation_simulation_subworks where id = p_subwork_id;
  if not found then raise exception 'Sub-obra simulada não encontrada.'; end if;
end;
$$;

create or replace function public.create_workforce_allocation_simulation_node(
  p_simulation_id uuid,
  p_subwork_id uuid,
  p_parent_id uuid,
  p_node_type text,
  p_name text,
  p_leader text default null,
  p_supervisor text default null,
  p_role_name text default null,
  p_role_level text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_parent public.workforce_allocation_simulation_nodes%rowtype;
  v_id uuid;
  v_permission text;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.allocations.view') then
    raise exception 'Sem permissão para alterar estrutura de simulação.';
  end if;
  v_permission := case p_node_type
    when 'AREA' then 'rh.allocations.create_area'
    when 'SHIFT' then 'rh.allocations.create_shift'
    when 'WORK_CENTER' then 'rh.allocations.create_work_center'
    when 'POSITION' then 'rh.allocations.create_position'
    else null
  end;
  if v_permission is null or not public.current_profile_has_permission(v_permission) then
    raise exception 'Sem permissão para criar este nível da estrutura.';
  end if;
  if btrim(coalesce(p_name, '')) = '' or char_length(btrim(p_name)) > 120 then
    raise exception 'Informe um nome com até 120 caracteres.';
  end if;
  if not exists (
    select 1
      from public.workforce_allocation_simulation_subworks
     where id = p_subwork_id
       and simulation_id = p_simulation_id
       and active
  ) then
    raise exception 'Selecione uma sub-obra ativa da simulação.';
  end if;

  if p_node_type = 'AREA' then
    if p_parent_id is not null then
      raise exception 'A área deve ser criada diretamente sob a sub-obra.';
    end if;
  else
    select * into v_parent
      from public.workforce_allocation_simulation_nodes
     where id = p_parent_id
       and simulation_id = p_simulation_id
       and subwork_id = p_subwork_id
     for update;
    if not found or not v_parent.active then
      raise exception 'Selecione um item superior ativo da simulação.';
    end if;
    if not (
      (v_parent.node_type = 'AREA' and p_node_type = 'SHIFT')
      or (v_parent.node_type = 'SHIFT' and p_node_type = 'WORK_CENTER')
      or (v_parent.node_type = 'WORK_CENTER' and p_node_type = 'POSITION')
    ) then
      raise exception 'Este nível não pode ser criado abaixo do item selecionado.';
    end if;
  end if;

  insert into public.workforce_allocation_simulation_nodes
    (simulation_id, subwork_id, parent_id, node_type, name, leader, supervisor,
     role_name, role_level, created_by, updated_by)
  values
    (p_simulation_id, p_subwork_id, p_parent_id, p_node_type, btrim(p_name),
     case when p_node_type = 'AREA' then nullif(btrim(coalesce(p_leader, '')), '') end,
     case when p_node_type = 'AREA' then nullif(btrim(coalesce(p_supervisor, '')), '') end,
     case when p_node_type = 'POSITION' then nullif(btrim(coalesce(p_role_name, '')), '') end,
     case when p_node_type = 'POSITION' then nullif(btrim(coalesce(p_role_level, '')), '') end,
     auth.uid(), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.update_workforce_allocation_simulation_node(
  p_node_id uuid,
  p_name text,
  p_active boolean,
  p_leader text default null,
  p_supervisor text default null,
  p_role_name text default null,
  p_role_level text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_node public.workforce_allocation_simulation_nodes%rowtype;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.allocations.view')
     or not (
       public.current_profile_has_permission('rh.allocations.edit')
       or public.current_profile_has_permission('rh.allocations.deactivate')
     ) then
    raise exception 'Sem permissão para editar itens da simulação.';
  end if;
  select * into v_node
    from public.workforce_allocation_simulation_nodes
   where id = p_node_id
   for update;
  if not found then raise exception 'Item simulado não encontrado.'; end if;
  if btrim(coalesce(p_name, '')) = '' or char_length(btrim(p_name)) > 120 then
    raise exception 'Informe um nome com até 120 caracteres.';
  end if;
  if v_node.name is distinct from btrim(p_name)
     or v_node.leader is distinct from nullif(btrim(coalesce(p_leader, '')), '')
     or v_node.supervisor is distinct from nullif(btrim(coalesce(p_supervisor, '')), '')
     or v_node.role_name is distinct from nullif(btrim(coalesce(p_role_name, '')), '')
     or v_node.role_level is distinct from nullif(btrim(coalesce(p_role_level, '')), '') then
    if not public.current_profile_has_permission('rh.allocations.edit') then
      raise exception 'Sem permissão para editar este item da simulação.';
    end if;
  end if;
  if v_node.active is distinct from p_active
     and not public.current_profile_has_permission('rh.allocations.deactivate') then
    raise exception 'Sem permissão para alterar o status deste item da simulação.';
  end if;
  if v_node.active and not p_active and exists (
    with recursive descendants(id) as (
      select p_node_id
      union all
      select child.id
        from public.workforce_allocation_simulation_nodes child
        join descendants parent on child.parent_id = parent.id
    )
    select 1
      from public.workforce_allocation_simulation_assignments assignment
      join descendants on descendants.id = assignment.position_id
     where assignment.simulation_id = v_node.simulation_id
  ) then
    raise exception 'Desaloque os funcionários da simulação antes de inativar esta estrutura.';
  end if;
  update public.workforce_allocation_simulation_nodes
     set name = btrim(p_name),
         active = p_active,
         leader = case when v_node.node_type = 'AREA' then nullif(btrim(coalesce(p_leader, '')), '') else null end,
         supervisor = case when v_node.node_type = 'AREA' then nullif(btrim(coalesce(p_supervisor, '')), '') else null end,
         role_name = case when v_node.node_type = 'POSITION' then nullif(btrim(coalesce(p_role_name, '')), '') else null end,
         role_level = case when v_node.node_type = 'POSITION' then nullif(btrim(coalesce(p_role_level, '')), '') else null end,
         updated_by = auth.uid()
   where id = p_node_id;
end;
$$;

create or replace function public.delete_workforce_allocation_simulation_subtree(p_node_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_simulation_id uuid;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.allocations.view')
     or not public.current_profile_has_permission('rh.allocations.delete') then
    raise exception 'Sem permissão para excluir estrutura da simulação.';
  end if;
  select simulation_id into v_simulation_id
    from public.workforce_allocation_simulation_nodes
   where id = p_node_id
   for update;
  if v_simulation_id is null then raise exception 'Item simulado não encontrado.'; end if;
  if exists (
    with recursive descendants(id) as (
      select p_node_id
      union all
      select child.id
        from public.workforce_allocation_simulation_nodes child
        join descendants parent on child.parent_id = parent.id
    )
    select 1
      from public.workforce_allocation_simulation_assignments assignment
      join descendants on descendants.id = assignment.position_id
     where assignment.simulation_id = v_simulation_id
  ) then
    raise exception 'Desaloque os funcionários da simulação antes de excluir esta estrutura.';
  end if;
  delete from public.workforce_allocation_simulation_nodes where id = p_node_id;
end;
$$;

create or replace function public.assign_employee_workforce_allocation_simulation(
  p_simulation_id uuid,
  p_employee_id uuid,
  p_position_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee public.employees%rowtype;
  v_position public.workforce_allocation_simulation_nodes%rowtype;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.allocations.view')
     or not public.current_profile_has_permission('rh.allocations.assign') then
    raise exception 'Sem permissão para alocar funcionários na simulação.';
  end if;
  perform 1 from public.workforce_allocation_simulations
   where id = p_simulation_id for update;
  if not found then raise exception 'Simulação não encontrada.'; end if;

  select * into v_employee from public.employees where id = p_employee_id for update;
  if not found or v_employee.dismissal_date is not null then
    raise exception 'Selecione um funcionário ativo.';
  end if;
  if not public.current_profile_can_view_employee(p_employee_id) then
    raise exception 'O funcionário está fora do seu escopo de acesso.';
  end if;
  select * into v_position
    from public.workforce_allocation_simulation_nodes
   where id = p_position_id
     and simulation_id = p_simulation_id
     and node_type = 'POSITION'
   for update;
  if not found then raise exception 'Selecione uma posição válida da simulação.'; end if;
  if not v_position.active then raise exception 'A posição simulada está inativa.'; end if;

  if exists (
    with recursive ancestors(id, parent_id, active) as (
      select id, parent_id, active
        from public.workforce_allocation_simulation_nodes
       where id = p_position_id
      union all
      select parent.id, parent.parent_id, parent.active
        from public.workforce_allocation_simulation_nodes parent
        join ancestors child on parent.id = child.parent_id
    )
    select 1 from ancestors where not active
  ) or not exists (
    select 1
      from public.workforce_allocation_simulation_nodes node
      join public.workforce_allocation_simulation_subworks subwork
        on subwork.id = node.subwork_id
       and subwork.simulation_id = node.simulation_id
     where node.id = p_position_id
       and node.simulation_id = p_simulation_id
       and subwork.active
  ) then
    raise exception 'A posição ou sua estrutura superior está inativa.';
  end if;

  -- A troca de ocupante é permitida somente dentro deste cenário. A UI pede
  -- confirmação antes de desalocar o ocupante anterior.
  delete from public.workforce_allocation_simulation_assignments
   where simulation_id = p_simulation_id
     and position_id = p_position_id
     and employee_id <> p_employee_id;
  delete from public.workforce_allocation_simulation_assignments
   where simulation_id = p_simulation_id
     and employee_id = p_employee_id;
  insert into public.workforce_allocation_simulation_assignments
    (simulation_id, employee_id, position_id, created_by, updated_by)
  values (p_simulation_id, p_employee_id, p_position_id, auth.uid(), auth.uid());
end;
$$;

create or replace function public.end_employee_workforce_allocation_simulation(
  p_simulation_id uuid,
  p_employee_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.allocations.view')
     or not public.current_profile_has_permission('rh.allocations.assign') then
    raise exception 'Sem permissão para desalocar funcionários da simulação.';
  end if;
  if not public.current_profile_can_view_employee(p_employee_id) then
    raise exception 'O funcionário está fora do seu escopo de acesso.';
  end if;
  delete from public.workforce_allocation_simulation_assignments
   where simulation_id = p_simulation_id
     and employee_id = p_employee_id;
  if not found then raise exception 'O funcionário não está alocado nesta simulação.'; end if;
end;
$$;

alter table public.workforce_allocation_simulations enable row level security;
alter table public.workforce_allocation_simulation_subworks enable row level security;
alter table public.workforce_allocation_simulation_nodes enable row level security;
alter table public.workforce_allocation_simulation_assignments enable row level security;

revoke all on public.workforce_allocation_simulations,
  public.workforce_allocation_simulation_subworks,
  public.workforce_allocation_simulation_nodes,
  public.workforce_allocation_simulation_assignments
from public, anon, authenticated;
grant select on public.workforce_allocation_simulations,
  public.workforce_allocation_simulation_subworks,
  public.workforce_allocation_simulation_nodes,
  public.workforce_allocation_simulation_assignments
to authenticated;

create policy workforce_allocation_simulations_select
  on public.workforce_allocation_simulations
  for select to authenticated
  using (
    public.current_profile_is_internal()
    and public.current_profile_has_permission('rh.allocations.view')
  );
create policy workforce_allocation_simulation_subworks_select
  on public.workforce_allocation_simulation_subworks
  for select to authenticated
  using (
    public.current_profile_is_internal()
    and public.current_profile_has_permission('rh.allocations.view')
  );
create policy workforce_allocation_simulation_nodes_select
  on public.workforce_allocation_simulation_nodes
  for select to authenticated
  using (
    public.current_profile_is_internal()
    and public.current_profile_has_permission('rh.allocations.view')
  );
create policy workforce_allocation_simulation_assignments_select
  on public.workforce_allocation_simulation_assignments
  for select to authenticated
  using (
    public.current_profile_is_internal()
    and public.current_profile_has_permission('rh.allocations.view')
    and public.current_profile_can_view_employee(employee_id)
  );

revoke all on function public.create_workforce_allocation_simulation(uuid) from public, anon;
revoke all on function public.create_workforce_allocation_simulation_subwork(uuid, text) from public, anon;
revoke all on function public.update_workforce_allocation_simulation_subwork(uuid, text, boolean) from public, anon;
revoke all on function public.delete_workforce_allocation_simulation_subwork(uuid) from public, anon;
revoke all on function public.create_workforce_allocation_simulation_node(uuid, uuid, uuid, text, text, text, text, text, text) from public, anon;
revoke all on function public.update_workforce_allocation_simulation_node(uuid, text, boolean, text, text, text, text) from public, anon;
revoke all on function public.delete_workforce_allocation_simulation_subtree(uuid) from public, anon;
revoke all on function public.assign_employee_workforce_allocation_simulation(uuid, uuid, uuid) from public, anon;
revoke all on function public.end_employee_workforce_allocation_simulation(uuid, uuid) from public, anon;
grant execute on function public.create_workforce_allocation_simulation(uuid) to authenticated;
grant execute on function public.create_workforce_allocation_simulation_subwork(uuid, text) to authenticated;
grant execute on function public.update_workforce_allocation_simulation_subwork(uuid, text, boolean) to authenticated;
grant execute on function public.delete_workforce_allocation_simulation_subwork(uuid) to authenticated;
grant execute on function public.create_workforce_allocation_simulation_node(uuid, uuid, uuid, text, text, text, text, text, text) to authenticated;
grant execute on function public.update_workforce_allocation_simulation_node(uuid, text, boolean, text, text, text, text) to authenticated;
grant execute on function public.delete_workforce_allocation_simulation_subtree(uuid) to authenticated;
grant execute on function public.assign_employee_workforce_allocation_simulation(uuid, uuid, uuid) to authenticated;
grant execute on function public.end_employee_workforce_allocation_simulation(uuid, uuid) to authenticated;

commit;
