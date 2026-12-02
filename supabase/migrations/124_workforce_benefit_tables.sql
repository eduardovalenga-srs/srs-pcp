-- =============================================================
-- 124_workforce_benefit_tables.sql
-- Reusable monthly benefit tables with one effective table per client.
-- Existing fixed client-level benefits are copied and archived, not deleted.
-- =============================================================
begin;

create table if not exists public.workforce_benefit_tables (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  description text,
  vale_alimentacao numeric(14, 2) not null default 0,
  vale_refeicao numeric(14, 2) not null default 0,
  vale_transporte numeric(14, 2) not null default 0,
  plano_saude numeric(14, 2) not null default 0,
  seguro_vida numeric(14, 2) not null default 0,
  bonificacao numeric(14, 2) not null default 0,
  abono_final_ano numeric(14, 2) not null default 0,
  outros_beneficios numeric(14, 2) not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  constraint workforce_benefit_tables_code_not_blank check (btrim(code) <> ''),
  constraint workforce_benefit_tables_name_not_blank check (btrim(name) <> ''),
  constraint workforce_benefit_tables_name_length check (char_length(name) <= 120),
  constraint workforce_benefit_tables_values_non_negative check (
    vale_alimentacao >= 0
    and vale_refeicao >= 0
    and vale_transporte >= 0
    and plano_saude >= 0
    and seguro_vida >= 0
    and bonificacao >= 0
    and abono_final_ano >= 0
    and outros_beneficios >= 0
  )
);

create unique index if not exists workforce_benefit_tables_code_unique
  on public.workforce_benefit_tables (lower(btrim(code)));
create index if not exists idx_workforce_benefit_tables_active
  on public.workforce_benefit_tables (active, lower(name));

create or replace function public.generate_workforce_benefit_table_code()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.code is null or btrim(new.code) = '' then
    new.code := 'AUTO-' || lpad(nextval('public.cost_items_code_seq')::text, 6, '0');
  else
    new.code := upper(btrim(new.code));
  end if;
  return new;
end;
$$;

drop trigger if exists workforce_benefit_tables_generate_code
  on public.workforce_benefit_tables;
create trigger workforce_benefit_tables_generate_code
  before insert on public.workforce_benefit_tables
  for each row execute function public.generate_workforce_benefit_table_code();

drop trigger if exists workforce_benefit_tables_set_updated_at
  on public.workforce_benefit_tables;
create trigger workforce_benefit_tables_set_updated_at
  before update on public.workforce_benefit_tables
  for each row execute function public.set_updated_at();

create table if not exists public.workforce_benefit_table_assignments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null
    references public.employee_allocation_nodes (id) on delete cascade,
  benefit_table_id uuid not null
    references public.workforce_benefit_tables (id) on delete restrict,
  valid_from date not null default current_date,
  valid_to date,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  constraint workforce_benefit_table_assignments_validity check (
    valid_to is null or valid_to >= valid_from
  )
);

create index if not exists idx_workforce_benefit_assignments_client_period
  on public.workforce_benefit_table_assignments (client_id, valid_from, valid_to);
create index if not exists idx_workforce_benefit_assignments_table
  on public.workforce_benefit_table_assignments (benefit_table_id);

drop trigger if exists workforce_benefit_assignments_set_updated_at
  on public.workforce_benefit_table_assignments;
create trigger workforce_benefit_assignments_set_updated_at
  before update on public.workforce_benefit_table_assignments
  for each row execute function public.set_updated_at();

create or replace function public.validate_workforce_benefit_assignment()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_client public.employee_allocation_nodes%rowtype;
  v_table public.workforce_benefit_tables%rowtype;
begin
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

create or replace function public.save_workforce_benefit_table(
  p_table_id uuid,
  p_name text,
  p_description text,
  p_benefits jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_table_id uuid;
  v_key text;
  v_value numeric;
  v_column text;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.costs.manage') then
    raise exception 'Sem permissão para gerenciar tabelas de benefícios.';
  end if;
  if btrim(coalesce(p_name, '')) = '' then
    raise exception 'Informe o nome da tabela de benefícios.';
  end if;
  if jsonb_typeof(p_benefits) <> 'object' then
    raise exception 'Informe os valores dos benefícios.';
  end if;

  if p_table_id is null then
    insert into public.workforce_benefit_tables (
      code, name, description, created_by, updated_by
    ) values (
      '', btrim(p_name), nullif(btrim(coalesce(p_description, '')), ''), auth.uid(), auth.uid()
    )
    returning id into v_table_id;
  else
    update public.workforce_benefit_tables
       set name = btrim(p_name),
           description = nullif(btrim(coalesce(p_description, '')), ''),
           updated_by = auth.uid()
     where id = p_table_id
    returning id into v_table_id;
    if v_table_id is null then
      raise exception 'A tabela de benefícios não foi encontrada.';
    end if;
  end if;

  for v_key, v_column in
    select * from (values
      ('VALE_ALIMENTACAO', 'vale_alimentacao'),
      ('VALE_REFEICAO', 'vale_refeicao'),
      ('VALE_TRANSPORTE', 'vale_transporte'),
      ('PLANO_SAUDE', 'plano_saude'),
      ('SEGURO_VIDA', 'seguro_vida'),
      ('BONIFICACAO', 'bonificacao'),
      ('ABONO_FINAL_ANO', 'abono_final_ano'),
      ('OUTROS_BENEFICIOS', 'outros_beneficios')
    ) as benefit_fields(benefit_key, column_name)
  loop
    if jsonb_typeof(p_benefits -> v_key) <> 'number' then
      raise exception 'Informe um valor numérico para %.', v_key;
    end if;
    v_value := (p_benefits ->> v_key)::numeric;
    if v_value < 0 or v_value > 1000000 then
      raise exception 'O valor de % está fora do limite permitido.', v_key;
    end if;
    execute format(
      'update public.workforce_benefit_tables set %I = $1 where id = $2',
      v_column
    ) using v_value, v_table_id;
  end loop;

  return v_table_id;
end;
$$;

revoke all on function public.save_workforce_benefit_table(uuid, text, text, jsonb)
  from public, anon;
grant execute on function public.save_workforce_benefit_table(uuid, text, text, jsonb)
  to authenticated;

create or replace function public.save_workforce_benefit_table_clients(
  p_benefit_table_id uuid,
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
    perform 1
      from public.employee_allocation_nodes
     where id = v_client_id
     for update;

    select * into v_existing
      from public.workforce_benefit_table_assignments assignment
     where assignment.client_id = v_client_id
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
        raise exception 'O cliente tem uma tabela futura que conflita com o período selecionado.';
      else
        update public.workforce_benefit_table_assignments
           set valid_to = p_valid_from - 1,
               updated_by = auth.uid()
         where id = v_existing.id;
      end if;
    end if;

    insert into public.workforce_benefit_table_assignments (
      client_id, benefit_table_id, valid_from, valid_to, updated_by
    ) values (
      v_client_id, p_benefit_table_id, p_valid_from, p_valid_to, auth.uid()
    );

    if found
       and v_existing.valid_from < p_valid_from
       and p_valid_to is not null
       and (v_existing.valid_to is null or v_existing.valid_to > p_valid_to)
       and v_existing.benefit_table_id <> p_benefit_table_id then
      insert into public.workforce_benefit_table_assignments (
        client_id, benefit_table_id, valid_from, valid_to, updated_by
      ) values (
        v_client_id,
        v_existing.benefit_table_id,
        p_valid_to + 1,
        v_existing.valid_to,
        auth.uid()
      );
    end if;
  end loop;

  for v_existing in
    select assignment.*
      from public.workforce_benefit_table_assignments assignment
     where assignment.benefit_table_id = p_benefit_table_id
       and not (assignment.client_id = any(coalesce(p_client_ids, '{}'::uuid[])))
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
end;
$$;

revoke all on function public.save_workforce_benefit_table_clients(uuid, uuid[], date, date)
  from public, anon;
grant execute on function public.save_workforce_benefit_table_clients(uuid, uuid[], date, date)
  to authenticated;

alter table public.workforce_benefit_tables enable row level security;
alter table public.workforce_benefit_table_assignments enable row level security;

drop policy if exists workforce_benefit_tables_select on public.workforce_benefit_tables;
create policy workforce_benefit_tables_select
  on public.workforce_benefit_tables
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
          from public.workforce_benefit_table_assignments assignment
         where assignment.benefit_table_id = workforce_benefit_tables.id
           and assignment.valid_from <= current_date
           and (assignment.valid_to is null or assignment.valid_to >= current_date)
           and (select public.current_profile_can_access_node(assignment.client_id))
      )
    )
  );

drop policy if exists workforce_benefit_tables_write on public.workforce_benefit_tables;
create policy workforce_benefit_tables_write
  on public.workforce_benefit_tables
  for all to authenticated
  using (
    (select public.current_profile_is_internal())
    and (select public.current_profile_has_permission('rh.costs.manage'))
  )
  with check (
    (select public.current_profile_is_internal())
    and (select public.current_profile_has_permission('rh.costs.manage'))
  );

drop policy if exists workforce_benefit_assignments_select
  on public.workforce_benefit_table_assignments;
create policy workforce_benefit_assignments_select
  on public.workforce_benefit_table_assignments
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

drop policy if exists workforce_benefit_assignments_write
  on public.workforce_benefit_table_assignments;
create policy workforce_benefit_assignments_write
  on public.workforce_benefit_table_assignments
  for all to authenticated
  using (
    (select public.current_profile_is_internal())
    and (select public.current_profile_has_permission('rh.costs.manage'))
  )
  with check (
    (select public.current_profile_is_internal())
    and (select public.current_profile_has_permission('rh.costs.manage'))
  );

grant select, insert, update on public.workforce_benefit_tables to authenticated;
grant select, insert, update, delete on public.workforce_benefit_table_assignments to authenticated;
revoke all on public.workforce_benefit_tables,
  public.workforce_benefit_table_assignments from anon;

-- Build a period-by-period snapshot from existing fixed client-level items.
-- All source rows remain in cost_items but are made inactive after migration.
create temporary table workforce_benefit_migration_values on commit drop as
with source_base as (
  select
    item.id,
    item.client_id,
    item.code,
    item.name,
    item.value::numeric as amount,
    item.valid_from,
    item.valid_to,
    regexp_replace(upper(item.code), '[^A-Z0-9]', '', 'g') as normalized_code,
    regexp_replace(upper(item.name), '[^A-Z0-9]', '', 'g') as normalized_name
  from public.cost_items item
  where item.category = 'BENEFICIO'
    and item.role_id is null
    and item.value_type = 'FIXO'
    and item.active
),
source_items as (
  select
    source_base.*,
    case
      when normalized_code in ('VA', 'VALEALIMENTACAO')
        or normalized_name like '%VALEALIMENTACAO%' then 'VALE_ALIMENTACAO'
      when normalized_code in ('VR', 'VALEREFEICAO')
        or normalized_name like '%VALEREFEICAO%' then 'VALE_REFEICAO'
      when normalized_code in ('VT', 'VALETRANSPORTE', 'COMBUSTIVEL')
        or normalized_name like '%VALETRANSPORTE%'
        or normalized_name like '%COMBUSTIVEL%' then 'VALE_TRANSPORTE'
      when normalized_code in ('PLANO', 'SAUDE', 'PLANOSAUDE')
        or normalized_name like '%PLANODESAUDE%'
        then 'PLANO_SAUDE'
      when normalized_code in ('SEGURO', 'SEGURODEVIDA')
        or normalized_name like '%SEGURODEVIDA%' then 'SEGURO_VIDA'
      when normalized_code in ('BONIFICACAO', 'BONUS')
        or normalized_name like '%BONIFICACAO%'
        or normalized_name like '%BONUS%' then 'BONIFICACAO'
      when normalized_code = 'ABONO' or normalized_name like '%ABONO%' then 'ABONO_FINAL_ANO'
      else 'OUTROS_BENEFICIOS'
    end as benefit_key
  from source_base
),
events as (
  select client_id, valid_from as event_date from source_items
  union
  select client_id, valid_to + 1 as event_date
    from source_items
   where valid_to is not null
),
periods as (
  select
    client_id,
    event_date as valid_from,
    lead(event_date) over (partition by client_id order by event_date) - 1 as valid_to
  from events
),
amounts as (
  select
    period.client_id,
    period.valid_from,
    period.valid_to,
    coalesce(sum(source.amount) filter (where source.benefit_key = 'VALE_ALIMENTACAO'), 0) as vale_alimentacao,
    coalesce(sum(source.amount) filter (where source.benefit_key = 'VALE_REFEICAO'), 0) as vale_refeicao,
    coalesce(sum(source.amount) filter (where source.benefit_key = 'VALE_TRANSPORTE'), 0) as vale_transporte,
    coalesce(sum(source.amount) filter (where source.benefit_key = 'PLANO_SAUDE'), 0) as plano_saude,
    coalesce(sum(source.amount) filter (where source.benefit_key = 'SEGURO_VIDA'), 0) as seguro_vida,
    coalesce(sum(source.amount) filter (where source.benefit_key = 'BONIFICACAO'), 0) as bonificacao,
    coalesce(sum(source.amount) filter (where source.benefit_key = 'ABONO_FINAL_ANO'), 0) as abono_final_ano,
    coalesce(sum(source.amount) filter (where source.benefit_key = 'OUTROS_BENEFICIOS'), 0) as outros_beneficios
  from periods period
  left join source_items source
    on source.client_id = period.client_id
   and source.valid_from <= period.valid_from
   and (source.valid_to is null or source.valid_to >= period.valid_from)
  group by period.client_id, period.valid_from, period.valid_to
)
select
  amount.*,
  gen_random_uuid() as benefit_table_id,
  client.name as client_name
from amounts amount
join public.employee_allocation_nodes client on client.id = amount.client_id;

insert into public.workforce_benefit_tables (
  id, code, name, description, vale_alimentacao, vale_refeicao, vale_transporte,
  plano_saude, seguro_vida, bonificacao, abono_final_ano, outros_beneficios,
  created_by, updated_by
)
select
  migration.benefit_table_id,
  '',
  left('Benefícios migrados — ' || migration.client_name, 120),
  'Migrada automaticamente dos benefícios fixos existentes.',
  migration.vale_alimentacao,
  migration.vale_refeicao,
  migration.vale_transporte,
  migration.plano_saude,
  migration.seguro_vida,
  migration.bonificacao,
  migration.abono_final_ano,
  migration.outros_beneficios,
  null,
  null
from workforce_benefit_migration_values migration;

insert into public.workforce_benefit_table_assignments (
  client_id, benefit_table_id, valid_from, valid_to, updated_by
)
select
  migration.client_id,
  migration.benefit_table_id,
  migration.valid_from,
  migration.valid_to,
  null
from workforce_benefit_migration_values migration;

update public.cost_items item
   set active = false
 where item.category = 'BENEFICIO'
   and item.role_id is null
   and item.value_type = 'FIXO'
   and item.active;

commit;
