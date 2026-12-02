-- =============================================================
-- 130_workforce_costs_per_location.sql
-- Tributos, benefícios e outras despesas passam a ser configurados por
-- sub-obra (nó LOCATION), e não mais por obra (nó CLIENT).
--
-- Registros antigos vinculados à obra são preservados para auditoria, mas
-- deixam de participar do cálculo. Cada sub-obra deve ser configurada
-- manualmente.
-- =============================================================
begin;

-- -------------------------------------------------------------
-- 1) Vínculos de tabelas tributárias por sub-obra.
-- -------------------------------------------------------------
alter table public.workforce_tax_table_assignments
  add column if not exists location_id uuid
    references public.employee_allocation_nodes (id) on delete cascade;

create index if not exists idx_workforce_tax_table_assignments_location_period
  on public.workforce_tax_table_assignments (location_id, valid_from, valid_to);

create or replace function public.validate_workforce_tax_table_assignment()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_client public.employee_allocation_nodes%rowtype;
  v_location public.employee_allocation_nodes%rowtype;
  v_table public.workforce_tax_tables%rowtype;
begin
  if new.location_id is not null then
    select * into v_location
      from public.employee_allocation_nodes
     where id = new.location_id
     for update;
    if not found or v_location.node_type <> 'LOCATION' or not v_location.active then
      raise exception 'Selecione uma sub-obra ativa válida.';
    end if;

    select * into v_client
      from public.employee_allocation_nodes
     where id = v_location.parent_id;
    if not found or v_client.node_type <> 'CLIENT' or not v_client.active then
      raise exception 'A sub-obra pertence a uma obra inativa.';
    end if;
    new.client_id := v_client.id;

    select * into v_table
      from public.workforce_tax_tables
     where id = new.tax_table_id;
    if not found or not v_table.active then
      raise exception 'Selecione uma tabela tributária ativa.';
    end if;

    if exists (
      select 1
        from public.workforce_tax_table_assignments existing
       where existing.location_id = new.location_id
         and existing.id <> new.id
         and existing.valid_from <= coalesce(new.valid_to, 'infinity'::date)
         and coalesce(existing.valid_to, 'infinity'::date) >= new.valid_from
    ) then
      raise exception 'A sub-obra já possui uma tabela tributária vigente nesse período.';
    end if;
    return new;
  end if;

  -- Linha legada: vínculo por obra. Mantida apenas para auditoria.
  select * into v_client
    from public.employee_allocation_nodes
   where id = new.client_id
   for update;
  if not found or v_client.node_type <> 'CLIENT' or not v_client.active then
    raise exception 'Selecione um cliente ativo válido.';
  end if;

  select * into v_table
    from public.workforce_tax_tables
   where id = new.tax_table_id;
  if not found or not v_table.active then
    raise exception 'Selecione uma tabela tributária ativa.';
  end if;

  if exists (
    select 1
      from public.workforce_tax_table_assignments existing
     where existing.client_id = new.client_id
       and existing.location_id is null
       and existing.id <> new.id
       and existing.valid_from <= coalesce(new.valid_to, 'infinity'::date)
       and coalesce(existing.valid_to, 'infinity'::date) >= new.valid_from
  ) then
    raise exception 'O cliente já possui uma tabela tributária vigente nesse período.';
  end if;
  return new;
end;
$$;

drop trigger if exists workforce_tax_table_assignments_validate
  on public.workforce_tax_table_assignments;
create trigger workforce_tax_table_assignments_validate
  before insert or update on public.workforce_tax_table_assignments
  for each row execute function public.validate_workforce_tax_table_assignment();

create or replace function public.save_workforce_tax_table_locations(
  p_tax_table_id uuid,
  p_location_ids uuid[],
  p_valid_from date,
  p_valid_to date default null,
  p_sync_assignments boolean default true
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_location_id uuid;
  v_client_id uuid;
  v_existing public.workforce_tax_table_assignments%rowtype;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.costs.manage') then
    raise exception 'Sem permissão para vincular tabelas tributárias.';
  end if;
  if p_valid_from is null or (p_valid_to is not null and p_valid_to < p_valid_from) then
    raise exception 'Informe um período de vigência válido.';
  end if;

  if not exists (
    select 1 from public.workforce_tax_tables
     where id = p_tax_table_id and active
  ) then
    raise exception 'Selecione uma tabela tributária ativa.';
  end if;

  for v_location_id in
    select distinct selected.location_id
      from unnest(coalesce(p_location_ids, '{}'::uuid[])) as selected(location_id)
  loop
    select location.parent_id into v_client_id
      from public.employee_allocation_nodes location
      join public.employee_allocation_nodes client
        on client.id = location.parent_id
     where location.id = v_location_id
       and location.node_type = 'LOCATION'
       and location.active
       and client.node_type = 'CLIENT'
       and client.active;
    if v_client_id is null then
      raise exception 'Uma ou mais sub-obras selecionadas não estão ativas.';
    end if;

    -- Lock the sub-obra so concurrent requests cannot create overlapping
    -- assignments for the same location.
    perform 1
      from public.employee_allocation_nodes
     where id = v_location_id
     for update;

    select * into v_existing
      from public.workforce_tax_table_assignments assignment
     where assignment.location_id = v_location_id
       and assignment.valid_from <= coalesce(p_valid_to, 'infinity'::date)
       and coalesce(assignment.valid_to, 'infinity'::date) >= p_valid_from
     order by assignment.valid_from desc
     limit 1
     for update;

    if found then
      if v_existing.tax_table_id = p_tax_table_id
         and v_existing.valid_from <= p_valid_from
         and (v_existing.valid_to is null or (
           p_valid_to is not null and v_existing.valid_to >= p_valid_to
         )) then
        continue;
      end if;

      if v_existing.valid_from = p_valid_from then
        if v_existing.tax_table_id = p_tax_table_id then
          update public.workforce_tax_table_assignments
             set valid_to = p_valid_to,
                 updated_by = auth.uid()
           where id = v_existing.id;
          continue;
        end if;
        delete from public.workforce_tax_table_assignments where id = v_existing.id;
      elsif v_existing.valid_from > p_valid_from then
        raise exception 'A sub-obra tem uma tabela futura que conflita com o período selecionado.';
      else
        update public.workforce_tax_table_assignments
           set valid_to = p_valid_from - 1,
               updated_by = auth.uid()
         where id = v_existing.id;
      end if;
    end if;

    insert into public.workforce_tax_table_assignments (
      client_id, location_id, tax_table_id, valid_from, valid_to, updated_by
    ) values (
      v_client_id, v_location_id, p_tax_table_id, p_valid_from, p_valid_to, auth.uid()
    );

    -- If this is a temporary reassignment, resume the previous table after
    -- the requested end date instead of dropping its later validity.
    if found
       and v_existing.valid_from < p_valid_from
       and p_valid_to is not null
       and (v_existing.valid_to is null or v_existing.valid_to > p_valid_to)
       and v_existing.tax_table_id <> p_tax_table_id then
      insert into public.workforce_tax_table_assignments (
        client_id, location_id, tax_table_id, valid_from, valid_to, updated_by
      ) values (
        v_client_id,
        v_location_id,
        v_existing.tax_table_id,
        p_valid_to + 1,
        v_existing.valid_to,
        auth.uid()
      );
    end if;
  end loop;

  if p_sync_assignments then
    -- Unchecked sub-obras leave this table from the requested effective date.
    for v_existing in
      select assignment.*
        from public.workforce_tax_table_assignments assignment
       where assignment.tax_table_id = p_tax_table_id
         and assignment.location_id is not null
         and not (assignment.location_id = any(coalesce(p_location_ids, '{}'::uuid[])))
         and assignment.valid_from <= p_valid_from
         and coalesce(assignment.valid_to, 'infinity'::date) >= p_valid_from
       for update
    loop
      if v_existing.valid_from = p_valid_from then
        delete from public.workforce_tax_table_assignments where id = v_existing.id;
      else
        update public.workforce_tax_table_assignments
           set valid_to = p_valid_from - 1,
               updated_by = auth.uid()
         where id = v_existing.id;
      end if;
    end loop;
  end if;
end;
$$;

revoke all on function public.save_workforce_tax_table_locations(uuid, uuid[], date, date, boolean)
  from public, anon;
grant execute on function public.save_workforce_tax_table_locations(uuid, uuid[], date, date, boolean)
  to authenticated;

-- -------------------------------------------------------------
-- 2) Vínculos de tabelas de benefícios por sub-obra.
-- -------------------------------------------------------------
alter table public.workforce_benefit_table_assignments
  add column if not exists location_id uuid
    references public.employee_allocation_nodes (id) on delete cascade;

create index if not exists idx_workforce_benefit_assignments_location_period
  on public.workforce_benefit_table_assignments (location_id, valid_from, valid_to);

create or replace function public.validate_workforce_benefit_assignment()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_client public.employee_allocation_nodes%rowtype;
  v_location public.employee_allocation_nodes%rowtype;
  v_table public.workforce_benefit_tables%rowtype;
begin
  if new.location_id is not null then
    select * into v_location
      from public.employee_allocation_nodes
     where id = new.location_id
     for update;
    if not found or v_location.node_type <> 'LOCATION' or not v_location.active then
      raise exception 'Selecione uma sub-obra ativa válida.';
    end if;

    select * into v_client
      from public.employee_allocation_nodes
     where id = v_location.parent_id;
    if not found or v_client.node_type <> 'CLIENT' or not v_client.active then
      raise exception 'A sub-obra pertence a uma obra inativa.';
    end if;
    new.client_id := v_client.id;

    select * into v_table
      from public.workforce_benefit_tables
     where id = new.benefit_table_id;
    if not found or not v_table.active then
      raise exception 'Selecione uma tabela de benefícios ativa.';
    end if;

    if exists (
      select 1
        from public.workforce_benefit_table_assignments existing
       where existing.location_id = new.location_id
         and existing.id <> new.id
         and existing.valid_from <= coalesce(new.valid_to, 'infinity'::date)
         and coalesce(existing.valid_to, 'infinity'::date) >= new.valid_from
    ) then
      raise exception 'A sub-obra já possui uma tabela de benefícios vigente nesse período.';
    end if;
    return new;
  end if;

  -- Linha legada: vínculo por obra. Mantida apenas para auditoria.
  select * into v_client
    from public.employee_allocation_nodes
   where id = new.client_id
   for update;
  if not found or v_client.node_type <> 'CLIENT' or not v_client.active then
    raise exception 'Selecione um cliente ativo válido.';
  end if;

  select * into v_table
    from public.workforce_benefit_tables
   where id = new.benefit_table_id;
  if not found or not v_table.active then
    raise exception 'Selecione uma tabela de benefícios ativa.';
  end if;

  if exists (
    select 1
      from public.workforce_benefit_table_assignments existing
     where existing.client_id = new.client_id
       and existing.location_id is null
       and existing.id <> new.id
       and existing.valid_from <= coalesce(new.valid_to, 'infinity'::date)
       and coalesce(existing.valid_to, 'infinity'::date) >= new.valid_from
  ) then
    raise exception 'O cliente já possui uma tabela de benefícios vigente nesse período.';
  end if;
  return new;
end;
$$;

drop trigger if exists workforce_benefit_assignments_validate
  on public.workforce_benefit_table_assignments;
create trigger workforce_benefit_assignments_validate
  before insert or update on public.workforce_benefit_table_assignments
  for each row execute function public.validate_workforce_benefit_assignment();

create or replace function public.save_workforce_benefit_table_locations(
  p_benefit_table_id uuid,
  p_location_ids uuid[],
  p_valid_from date,
  p_valid_to date default null,
  p_sync_assignments boolean default true
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_location_id uuid;
  v_client_id uuid;
  v_existing public.workforce_benefit_table_assignments%rowtype;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.costs.manage') then
    raise exception 'Sem permissão para vincular tabelas de benefícios.';
  end if;
  if p_valid_from is null or (p_valid_to is not null and p_valid_to < p_valid_from) then
    raise exception 'Informe um período de vigência válido.';
  end if;

  if not exists (
    select 1 from public.workforce_benefit_tables
     where id = p_benefit_table_id and active
  ) then
    raise exception 'Selecione uma tabela de benefícios ativa.';
  end if;

  for v_location_id in
    select distinct selected.location_id
      from unnest(coalesce(p_location_ids, '{}'::uuid[])) as selected(location_id)
  loop
    select location.parent_id into v_client_id
      from public.employee_allocation_nodes location
      join public.employee_allocation_nodes client
        on client.id = location.parent_id
     where location.id = v_location_id
       and location.node_type = 'LOCATION'
       and location.active
       and client.node_type = 'CLIENT'
       and client.active;
    if v_client_id is null then
      raise exception 'Uma ou mais sub-obras selecionadas não estão ativas.';
    end if;

    perform 1
      from public.employee_allocation_nodes
     where id = v_location_id
     for update;

    select * into v_existing
      from public.workforce_benefit_table_assignments assignment
     where assignment.location_id = v_location_id
       and assignment.valid_from <= coalesce(p_valid_to, 'infinity'::date)
       and coalesce(assignment.valid_to, 'infinity'::date) >= p_valid_from
     order by assignment.valid_from desc
     limit 1
     for update;

    if found then
      if v_existing.benefit_table_id = p_benefit_table_id
         and v_existing.valid_from <= p_valid_from
         and (v_existing.valid_to is null or (
           p_valid_to is not null and v_existing.valid_to >= p_valid_to
         )) then
        continue;
      end if;
      if v_existing.valid_from = p_valid_from then
        if v_existing.benefit_table_id = p_benefit_table_id then
          update public.workforce_benefit_table_assignments
             set valid_to = p_valid_to,
                 updated_by = auth.uid()
           where id = v_existing.id;
          continue;
        end if;
        delete from public.workforce_benefit_table_assignments where id = v_existing.id;
      elsif v_existing.valid_from > p_valid_from then
        raise exception 'A sub-obra tem uma tabela futura que conflita com o período selecionado.';
      else
        update public.workforce_benefit_table_assignments
           set valid_to = p_valid_from - 1,
               updated_by = auth.uid()
         where id = v_existing.id;
      end if;
    end if;

    insert into public.workforce_benefit_table_assignments (
      client_id, location_id, benefit_table_id, valid_from, valid_to, updated_by
    ) values (
      v_client_id, v_location_id, p_benefit_table_id, p_valid_from, p_valid_to, auth.uid()
    );

    if found
       and v_existing.valid_from < p_valid_from
       and p_valid_to is not null
       and (v_existing.valid_to is null or v_existing.valid_to > p_valid_to)
       and v_existing.benefit_table_id <> p_benefit_table_id then
      insert into public.workforce_benefit_table_assignments (
        client_id, location_id, benefit_table_id, valid_from, valid_to, updated_by
      ) values (
        v_client_id,
        v_location_id,
        v_existing.benefit_table_id,
        p_valid_to + 1,
        v_existing.valid_to,
        auth.uid()
      );
    end if;
  end loop;

  if p_sync_assignments then
    for v_existing in
      select assignment.*
        from public.workforce_benefit_table_assignments assignment
       where assignment.benefit_table_id = p_benefit_table_id
         and assignment.location_id is not null
         and not (assignment.location_id = any(coalesce(p_location_ids, '{}'::uuid[])))
         and assignment.valid_from <= p_valid_from
         and coalesce(assignment.valid_to, 'infinity'::date) >= p_valid_from
       for update
    loop
      if v_existing.valid_from = p_valid_from then
        delete from public.workforce_benefit_table_assignments where id = v_existing.id;
      else
        update public.workforce_benefit_table_assignments
           set valid_to = p_valid_from - 1,
               updated_by = auth.uid()
         where id = v_existing.id;
      end if;
    end loop;
  end if;
end;
$$;

revoke all on function public.save_workforce_benefit_table_locations(uuid, uuid[], date, date, boolean)
  from public, anon;
grant execute on function public.save_workforce_benefit_table_locations(uuid, uuid[], date, date, boolean)
  to authenticated;

-- -------------------------------------------------------------
-- 3) Configuração conjunta (tributos + benefícios) de uma sub-obra.
-- -------------------------------------------------------------
create or replace function public.save_workforce_location_cost_tables(
  p_location_id uuid,
  p_tax_table_id uuid,
  p_benefit_table_id uuid,
  p_valid_from date
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.costs.manage') then
    raise exception 'Sem permissão para alterar as tabelas de custos.';
  end if;
  if p_valid_from is null then
    raise exception 'Informe a data de vigência.';
  end if;

  perform public.save_workforce_tax_table_locations(
    p_tax_table_id, array[p_location_id], p_valid_from, null, false
  );
  perform public.save_workforce_benefit_table_locations(
    p_benefit_table_id, array[p_location_id], p_valid_from, null, false
  );
end;
$$;

revoke all on function public.save_workforce_location_cost_tables(uuid, uuid, uuid, date)
  from public, anon;
grant execute on function public.save_workforce_location_cost_tables(uuid, uuid, uuid, date)
  to authenticated;

-- -------------------------------------------------------------
-- 4) Componentes de custo (outras despesas) por sub-obra.
-- -------------------------------------------------------------
alter table public.cost_items
  add column if not exists location_id uuid
    references public.employee_allocation_nodes (id) on delete cascade;

drop index if exists public.cost_items_unique_code;
create unique index cost_items_unique_code
  on public.cost_items (
    coalesce(location_id, client_id),
    coalesce(role_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(btrim(code))
  );

create index if not exists idx_cost_items_location_category
  on public.cost_items (location_id, category, active);

create or replace function public.validate_cost_item_scope()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_client public.employee_allocation_nodes%rowtype;
  v_location public.employee_allocation_nodes%rowtype;
  v_role public.recruitment_approved_roles%rowtype;
  v_group text;
  v_seen text[] := '{}';
begin
  if new.code is null or btrim(new.code) = '' then
    new.code := 'AUTO-' || lpad(nextval('public.cost_items_code_seq')::text, 6, '0');
  else
    new.code := upper(btrim(new.code));
  end if;

  if new.location_id is not null then
    select * into v_location
      from public.employee_allocation_nodes
     where id = new.location_id;
    if not found or v_location.node_type <> 'LOCATION' then
      raise exception 'Selecione uma sub-obra válida para o componente de custo.';
    end if;

    select * into v_client
      from public.employee_allocation_nodes
     where id = v_location.parent_id;
    if not found or v_client.node_type <> 'CLIENT' then
      raise exception 'A sub-obra do componente de custo não pertence a uma obra válida.';
    end if;
    new.client_id := v_client.id;
  else
    -- Linha legada: componente vinculado apenas à obra.
    select * into v_client
      from public.employee_allocation_nodes
     where id = new.client_id;
    if not found or v_client.node_type <> 'CLIENT' then
      raise exception 'Selecione um cliente válido para o componente de custo.';
    end if;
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

drop trigger if exists cost_items_validate_scope on public.cost_items;
create trigger cost_items_validate_scope
  before insert or update on public.cost_items
  for each row execute function public.validate_cost_item_scope();

-- -------------------------------------------------------------
-- 5) Funções substituídas pela configuração por sub-obra.
-- -------------------------------------------------------------
drop function if exists public.create_workforce_cost_client_with_tables(text, uuid, uuid);
drop function if exists public.save_workforce_client_cost_tables(uuid, uuid, uuid, date);
drop function if exists public.update_workforce_client_and_tables(uuid, text, boolean, uuid, uuid, date);
drop function if exists public.save_workforce_tax_table_clients(uuid, uuid[], date, date);
drop function if exists public.save_workforce_benefit_table_clients(uuid, uuid[], date, date);

commit;
