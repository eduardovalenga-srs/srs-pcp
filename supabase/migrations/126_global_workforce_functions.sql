-- =============================================================
-- 126_global_workforce_functions.sql
-- Make functions/levels reusable across clients. Existing per-client rows
-- and all their IDs remain intact; new catalog functions may be global.
-- =============================================================
begin;

alter table public.recruitment_functions
  alter column client_id drop not null;
alter table public.recruitment_approved_roles
  alter column client_id drop not null;

create unique index if not exists recruitment_functions_global_name_unique
  on public.recruitment_functions (lower(btrim(name)))
  where client_id is null;

create or replace function public.create_global_workforce_function_with_levels(
  p_name text,
  p_levels jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_function_id uuid;
  v_level text;
  v_salary_text text;
  v_salary numeric;
  v_created_levels integer := 0;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.costs.manage') then
    raise exception 'Sem permissão para cadastrar funções.';
  end if;
  if btrim(coalesce(p_name, '')) = '' then
    raise exception 'Informe o nome da função.';
  end if;
  if jsonb_typeof(p_levels) <> 'object' then
    raise exception 'Informe os salários-base dos níveis.';
  end if;

  insert into public.recruitment_functions (
    client_id, name, description, created_by, updated_by
  ) values (
    null, btrim(p_name), null, auth.uid(), auth.uid()
  )
  returning id into v_function_id;

  for v_level, v_salary_text in
    select fields.level_code, p_levels ->> fields.level_code
      from (values ('I'), ('II'), ('III'), ('IV')) as fields(level_code)
  loop
    if v_salary_text is null or v_salary_text = '' then
      continue;
    end if;
    if jsonb_typeof(p_levels -> v_level) <> 'number' then
      raise exception 'Informe um salário numérico para o nível %.', v_level;
    end if;
    v_salary := v_salary_text::numeric;
    if v_salary < 0 or v_salary > 1000000 then
      raise exception 'O salário do nível % está fora do limite permitido.', v_level;
    end if;

    insert into public.recruitment_approved_roles (
      function_id, client_id, name, level, base_salary, description,
      allocation_location_id, created_by, updated_by
    ) values (
      v_function_id, null, btrim(p_name), v_level, v_salary, null,
      null, auth.uid(), auth.uid()
    );
    v_created_levels := v_created_levels + 1;
  end loop;

  if v_created_levels = 0 then
    raise exception 'Informe o salário-base de pelo menos um nível.';
  end if;
  return v_function_id;
end;
$$;

revoke all on function public.create_global_workforce_function_with_levels(text, jsonb)
  from public, anon;
grant execute on function public.create_global_workforce_function_with_levels(text, jsonb)
  to authenticated;

create or replace function public.validate_recruitment_function_client()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_client public.employee_allocation_nodes%rowtype;
begin
  new.name := btrim(new.name);
  if new.client_id is null then
    return new;
  end if;

  select * into v_client
    from public.employee_allocation_nodes
   where id = new.client_id;
  if not found or v_client.node_type <> 'CLIENT' then
    raise exception 'Selecione um cliente válido para a função.';
  end if;
  if not v_client.active then
    raise exception 'Não é possível cadastrar funções para um cliente inativo.';
  end if;
  return new;
end;
$$;

create or replace function public.validate_recruitment_approved_role_client()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_client public.employee_allocation_nodes%rowtype;
begin
  if new.client_id is null then
    return new;
  end if;

  select * into v_client
    from public.employee_allocation_nodes
   where id = new.client_id;
  if not found or v_client.node_type <> 'CLIENT' then
    raise exception 'Selecione um cliente cadastrado na árvore de alocações.';
  end if;
  if not v_client.active then
    raise exception 'Não é possível cadastrar cargos para um cliente inativo.';
  end if;
  return new;
end;
$$;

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

  if v_client_id is null then
    raise exception 'A posição precisa pertencer a um cliente.';
  end if;
  if v_role.client_id is not null and v_role.client_id <> v_client_id then
    raise exception 'O cargo pertence a outro cliente.';
  end if;
  return new;
end;
$$;

-- Global functions are readable to authorized external recruiters/cost viewers;
-- client-specific legacy rows remain restricted to linked clients.
drop policy if exists recruitment_functions_scope on public.recruitment_functions;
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
      and (
        client_id is null
        or (select public.current_profile_can_access_node(client_id))
      )
    )
  )
  with check ((select public.current_profile_is_internal()));

drop policy if exists internal_account_required on public.recruitment_approved_roles;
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
      and (
        client_id is null
        or (select public.current_profile_can_access_node(client_id))
      )
    )
  )
  with check ((select public.current_profile_is_internal()));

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
    and (
      client_id is null
      or (select public.current_profile_can_access_node(client_id))
    )
  );

-- A global role can still be priced by a client-specific component override;
-- only reject mismatched client-specific functions.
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
  if new.code is null or btrim(new.code) = '' then
    new.code := 'AUTO-' || lpad(nextval('public.cost_items_code_seq')::text, 6, '0');
  else
    new.code := upper(btrim(new.code));
  end if;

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
    if not found or (v_role.client_id is not null and v_role.client_id <> new.client_id) then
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

commit;
