-- =============================================================
-- 122_workforce_tax_tables.sql
-- Reusable tax tables: one current table per client, one table may serve
-- many clients. Existing client-level TRIBUTO components are copied into
-- one table per client and archived in cost_items (not deleted).
-- =============================================================
begin;

create table if not exists public.workforce_tax_tables (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  constraint workforce_tax_tables_name_not_blank check (btrim(name) <> ''),
  constraint workforce_tax_tables_name_length check (char_length(name) <= 120)
);

create index if not exists idx_workforce_tax_tables_active
  on public.workforce_tax_tables (active, lower(name));

drop trigger if exists workforce_tax_tables_set_updated_at
  on public.workforce_tax_tables;
create trigger workforce_tax_tables_set_updated_at
  before update on public.workforce_tax_tables
  for each row execute function public.set_updated_at();

create table if not exists public.workforce_tax_table_items (
  id uuid primary key default gen_random_uuid(),
  tax_table_id uuid not null
    references public.workforce_tax_tables (id) on delete restrict,
  code text not null,
  name text not null,
  description text,
  value_type text not null check (value_type in ('FIXO', 'PERCENTUAL')),
  -- Percentual em pontos percentuais; FIXO em reais por mês.
  value numeric(14, 4) not null,
  base_groups text[] not null default '{}',
  calc_group text,
  valid_from date not null default current_date,
  valid_to date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  constraint workforce_tax_table_items_code_not_blank check (btrim(code) <> ''),
  constraint workforce_tax_table_items_code_length check (char_length(code) <= 60),
  constraint workforce_tax_table_items_name_not_blank check (btrim(name) <> ''),
  constraint workforce_tax_table_items_name_length check (char_length(name) <= 120),
  constraint workforce_tax_table_items_value_non_negative check (value >= 0),
  constraint workforce_tax_table_items_fixed_has_no_base check (
    value_type = 'PERCENTUAL' or cardinality(base_groups) = 0
  ),
  constraint workforce_tax_table_items_fixed_has_no_group check (
    value_type = 'PERCENTUAL' or calc_group is null
  ),
  constraint workforce_tax_table_items_validity check (
    valid_to is null or valid_to >= valid_from
  )
);

create unique index if not exists workforce_tax_table_items_unique_code
  on public.workforce_tax_table_items (tax_table_id, lower(btrim(code)));
create index if not exists idx_workforce_tax_table_items_active
  on public.workforce_tax_table_items (tax_table_id, active, valid_from);

drop trigger if exists workforce_tax_table_items_set_updated_at
  on public.workforce_tax_table_items;
create trigger workforce_tax_table_items_set_updated_at
  before update on public.workforce_tax_table_items
  for each row execute function public.set_updated_at();

create table if not exists public.workforce_tax_table_assignments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null
    references public.employee_allocation_nodes (id) on delete cascade,
  tax_table_id uuid not null
    references public.workforce_tax_tables (id) on delete restrict,
  valid_from date not null default current_date,
  valid_to date,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  constraint workforce_tax_table_assignments_validity check (
    valid_to is null or valid_to >= valid_from
  )
);

create index if not exists idx_workforce_tax_table_assignments_table
  on public.workforce_tax_table_assignments (tax_table_id);
create index if not exists idx_workforce_tax_table_assignments_client_period
  on public.workforce_tax_table_assignments (client_id, valid_from, valid_to);

drop trigger if exists workforce_tax_table_assignments_set_updated_at
  on public.workforce_tax_table_assignments;
create trigger workforce_tax_table_assignments_set_updated_at
  before update on public.workforce_tax_table_assignments
  for each row execute function public.set_updated_at();

create or replace function public.validate_workforce_tax_table_item()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_group text;
  v_seen text[] := '{}';
begin
  if new.code is null or btrim(new.code) = '' then
    new.code := 'AUTO-' || lpad(nextval('public.cost_items_code_seq')::text, 6, '0');
  else
    new.code := upper(btrim(new.code));
  end if;

  new.name := btrim(new.name);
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

drop trigger if exists workforce_tax_table_items_validate
  on public.workforce_tax_table_items;
create trigger workforce_tax_table_items_validate
  before insert or update on public.workforce_tax_table_items
  for each row execute function public.validate_workforce_tax_table_item();

create or replace function public.validate_workforce_tax_table_assignment()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_client public.employee_allocation_nodes%rowtype;
  v_table public.workforce_tax_tables%rowtype;
begin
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

-- Safe batch association with effective dates. Overlapping links are ended at
-- the day before the new assignment; prior periods remain available for audit.
create or replace function public.save_workforce_tax_table_clients(
  p_tax_table_id uuid,
  p_client_ids uuid[],
  p_valid_from date,
  p_valid_to date default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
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

  for v_client_id in
    select distinct selected.client_id
      from unnest(coalesce(p_client_ids, '{}'::uuid[])) as selected(client_id)
  loop
    if not exists (
      select 1 from public.employee_allocation_nodes
       where id = v_client_id and node_type = 'CLIENT' and active
    ) then
      raise exception 'Um ou mais clientes selecionados não estão ativos.';
    end if;

    -- Lock the client root so concurrent requests cannot create overlapping
    -- assignments for that client.
    perform 1
      from public.employee_allocation_nodes
     where id = v_client_id
     for update;

    select * into v_existing
      from public.workforce_tax_table_assignments assignment
     where assignment.client_id = v_client_id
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
        raise exception 'O cliente tem uma tabela futura que conflita com o período selecionado.';
      else
        update public.workforce_tax_table_assignments
           set valid_to = p_valid_from - 1,
               updated_by = auth.uid()
         where id = v_existing.id;
      end if;
    end if;

    insert into public.workforce_tax_table_assignments (
      client_id, tax_table_id, valid_from, valid_to, updated_by
    ) values (
      v_client_id, p_tax_table_id, p_valid_from, p_valid_to, auth.uid()
    );

    -- If this is a temporary reassignment, resume the previous table after
    -- the requested end date instead of dropping its later validity.
    if found
       and v_existing.valid_from < p_valid_from
       and p_valid_to is not null
       and (v_existing.valid_to is null or v_existing.valid_to > p_valid_to)
       and v_existing.tax_table_id <> p_tax_table_id then
      insert into public.workforce_tax_table_assignments (
        client_id, tax_table_id, valid_from, valid_to, updated_by
      ) values (
        v_client_id,
        v_existing.tax_table_id,
        p_valid_to + 1,
        v_existing.valid_to,
        auth.uid()
      );
    end if;
  end loop;

  -- Unchecked clients leave this table from the requested effective date.
  for v_existing in
    select assignment.*
      from public.workforce_tax_table_assignments assignment
     where assignment.tax_table_id = p_tax_table_id
       and not (assignment.client_id = any(coalesce(p_client_ids, '{}'::uuid[])))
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
end;
$$;

revoke all on function public.save_workforce_tax_table_clients(uuid, uuid[], date, date)
  from public, anon;
grant execute on function public.save_workforce_tax_table_clients(uuid, uuid[], date, date)
  to authenticated;

alter table public.workforce_tax_tables enable row level security;
alter table public.workforce_tax_table_items enable row level security;
alter table public.workforce_tax_table_assignments enable row level security;

drop policy if exists workforce_tax_tables_select on public.workforce_tax_tables;
create policy workforce_tax_tables_select
  on public.workforce_tax_tables
  for select to authenticated
  using (
    (
      (select public.current_profile_is_internal())
      and (
        (select public.current_profile_has_permission('rh.costs.view'))
        or (select public.current_profile_has_permission('rh.costs.manage'))
      )
    )
    or (
      (select public.current_profile_is_external())
      and (select public.current_profile_has_permission('rh.costs.view'))
      and exists (
        select 1
          from public.workforce_tax_table_assignments assignment
         where assignment.tax_table_id = workforce_tax_tables.id
           and (select public.current_profile_can_access_node(assignment.client_id))
      )
    )
  );

drop policy if exists workforce_tax_tables_write on public.workforce_tax_tables;
create policy workforce_tax_tables_write
  on public.workforce_tax_tables
  for all to authenticated
  using (
    (select public.current_profile_is_internal())
    and (select public.current_profile_has_permission('rh.costs.manage'))
  )
  with check (
    (select public.current_profile_is_internal())
    and (select public.current_profile_has_permission('rh.costs.manage'))
  );

drop policy if exists workforce_tax_table_items_select on public.workforce_tax_table_items;
create policy workforce_tax_table_items_select
  on public.workforce_tax_table_items
  for select to authenticated
  using (
    (
      (select public.current_profile_is_internal())
      and (
        (select public.current_profile_has_permission('rh.costs.view'))
        or (select public.current_profile_has_permission('rh.costs.manage'))
      )
    )
    or (
      (select public.current_profile_is_external())
      and (select public.current_profile_has_permission('rh.costs.view'))
      and exists (
        select 1
          from public.workforce_tax_table_assignments assignment
          join public.workforce_tax_tables tax_table
            on tax_table.id = assignment.tax_table_id
         where assignment.tax_table_id = workforce_tax_table_items.tax_table_id
           and tax_table.active
           and (select public.current_profile_can_access_node(assignment.client_id))
      )
    )
  );

drop policy if exists workforce_tax_table_items_write on public.workforce_tax_table_items;
create policy workforce_tax_table_items_write
  on public.workforce_tax_table_items
  for all to authenticated
  using (
    (select public.current_profile_is_internal())
    and (select public.current_profile_has_permission('rh.costs.manage'))
  )
  with check (
    (select public.current_profile_is_internal())
    and (select public.current_profile_has_permission('rh.costs.manage'))
  );

drop policy if exists workforce_tax_table_assignments_select
  on public.workforce_tax_table_assignments;
create policy workforce_tax_table_assignments_select
  on public.workforce_tax_table_assignments
  for select to authenticated
  using (
    (
      (select public.current_profile_is_internal())
      and (
        (select public.current_profile_has_permission('rh.costs.view'))
        or (select public.current_profile_has_permission('rh.costs.manage'))
      )
    )
    or (
      (select public.current_profile_is_external())
      and (select public.current_profile_has_permission('rh.costs.view'))
      and (select public.current_profile_can_access_node(client_id))
    )
  );

drop policy if exists workforce_tax_table_assignments_write
  on public.workforce_tax_table_assignments;
create policy workforce_tax_table_assignments_write
  on public.workforce_tax_table_assignments
  for all to authenticated
  using (
    (select public.current_profile_is_internal())
    and (select public.current_profile_has_permission('rh.costs.manage'))
  )
  with check (
    (select public.current_profile_is_internal())
    and (select public.current_profile_has_permission('rh.costs.manage'))
  );

grant select, insert, update on public.workforce_tax_tables to authenticated;
grant select, insert, update, delete on public.workforce_tax_table_items to authenticated;
grant select, insert, update, delete on public.workforce_tax_table_assignments to authenticated;
revoke all on public.workforce_tax_tables, public.workforce_tax_table_items,
  public.workforce_tax_table_assignments from anon;

-- Migrate only client-level tax entries. Per-role tax exceptions are left in
-- cost_items and continue to override the assigned table by code.
create temporary table workforce_tax_migration_map on commit drop as
select
  legacy.client_id,
  gen_random_uuid() as tax_table_id,
  client.name as client_name,
  min(legacy.valid_from) as valid_from
from public.cost_items legacy
join public.employee_allocation_nodes client on client.id = legacy.client_id
where legacy.category = 'TRIBUTO'
  and legacy.role_id is null
group by legacy.client_id, client.name;

insert into public.workforce_tax_tables (id, name, description, active, created_by, updated_by)
select
  migration.tax_table_id,
  left('Encargos patronais — ' || migration.client_name, 120),
  'Migrada automaticamente dos encargos existentes deste cliente.',
  true,
  null,
  null
from workforce_tax_migration_map migration;

insert into public.workforce_tax_table_items (
  id, tax_table_id, code, name, description, value_type, value, base_groups,
  calc_group, valid_from, valid_to, active, created_at, updated_at, created_by, updated_by
)
select
  legacy.id,
  migration.tax_table_id,
  legacy.code,
  legacy.name,
  legacy.description,
  legacy.value_type,
  legacy.value,
  legacy.base_groups,
  legacy.calc_group,
  legacy.valid_from,
  legacy.valid_to,
  legacy.active,
  legacy.created_at,
  legacy.updated_at,
  legacy.created_by,
  legacy.updated_by
from public.cost_items legacy
join workforce_tax_migration_map migration on migration.client_id = legacy.client_id
where legacy.category = 'TRIBUTO'
  and legacy.role_id is null;

insert into public.workforce_tax_table_assignments (client_id, tax_table_id, valid_from, updated_by)
select migration.client_id, migration.tax_table_id, migration.valid_from, null
  from workforce_tax_migration_map migration;

update public.cost_items legacy
   set active = false
  from workforce_tax_migration_map migration
 where legacy.client_id = migration.client_id
   and legacy.category = 'TRIBUTO'
   and legacy.role_id is null
   and legacy.active;

commit;
