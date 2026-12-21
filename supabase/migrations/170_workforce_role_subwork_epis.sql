begin;

-- =============================================================
-- 170_workforce_role_subwork_epis.sql
-- EPIs específicos por sub-obra para o cargo lógico.
--
-- A lista padrão continua em workforce_role_epis (subwork_id nulo por
-- definição da tabela). Uma sub-obra pode ter uma lista própria, que
-- substitui a lista padrão apenas para os funcionários alocados nela.
-- A tabela de overrides marca explicitamente a existência da lista
-- específica, inclusive quando ela é vazia (nenhum EPI na sub-obra).
-- =============================================================

create table if not exists public.workforce_role_subwork_epi_overrides (
  id uuid primary key default gen_random_uuid(),
  role_id uuid not null references public.workforce_allocation_roles(id) on delete cascade,
  subwork_id uuid not null references public.workforce_allocation_subworks(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_role_subwork_epi_overrides_role_subwork_key
    unique (role_id, subwork_id)
);

create index if not exists idx_workforce_role_subwork_epi_overrides_subwork
  on public.workforce_role_subwork_epi_overrides (subwork_id);

drop trigger if exists workforce_role_subwork_epi_overrides_set_updated_at
  on public.workforce_role_subwork_epi_overrides;
create trigger workforce_role_subwork_epi_overrides_set_updated_at
  before update on public.workforce_role_subwork_epi_overrides
  for each row execute function public.set_updated_at();

create table if not exists public.workforce_role_subwork_epis (
  id uuid primary key default gen_random_uuid(),
  role_id uuid not null references public.workforce_allocation_roles(id) on delete cascade,
  subwork_id uuid not null references public.workforce_allocation_subworks(id) on delete cascade,
  epi_id uuid not null references public.workforce_epis(id) on delete restrict,
  replacement_frequency text not null
    check (replacement_frequency in ('DIARIA', 'SEMANAL', 'MENSAL', 'TRIMESTRAL', 'SEMESTRAL')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_role_subwork_epis_scope_fkey
    foreign key (role_id, subwork_id)
    references public.workforce_role_subwork_epi_overrides (role_id, subwork_id)
    on delete cascade,
  constraint workforce_role_subwork_epis_role_subwork_epi_key
    unique (role_id, subwork_id, epi_id)
);

create index if not exists idx_workforce_role_subwork_epis_epi
  on public.workforce_role_subwork_epis (epi_id);
create index if not exists idx_workforce_role_subwork_epis_scope
  on public.workforce_role_subwork_epis (role_id, subwork_id);

drop trigger if exists workforce_role_subwork_epis_set_updated_at
  on public.workforce_role_subwork_epis;
create trigger workforce_role_subwork_epis_set_updated_at
  before update on public.workforce_role_subwork_epis
  for each row execute function public.set_updated_at();

create or replace function public.validate_workforce_role_subwork_epi_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role_work_id uuid;
  v_subwork_work_id uuid;
begin
  select role.work_id
    into v_role_work_id
    from public.workforce_allocation_roles role
   where role.id = new.role_id;
  if not found then
    raise exception 'Cargo não encontrado.';
  end if;

  select subwork.work_id
    into v_subwork_work_id
    from public.workforce_allocation_subworks subwork
   where subwork.id = new.subwork_id;
  if not found then
    raise exception 'Sub-obra não encontrada.';
  end if;

  if v_role_work_id <> v_subwork_work_id then
    raise exception 'A sub-obra deve pertencer à mesma obra do cargo.';
  end if;

  return new;
end;
$$;

drop trigger if exists workforce_role_subwork_epi_overrides_validate
  on public.workforce_role_subwork_epi_overrides;
create trigger workforce_role_subwork_epi_overrides_validate
  before insert or update on public.workforce_role_subwork_epi_overrides
  for each row execute function public.validate_workforce_role_subwork_epi_scope();

drop trigger if exists workforce_role_subwork_epis_validate
  on public.workforce_role_subwork_epis;
create trigger workforce_role_subwork_epis_validate
  before insert or update on public.workforce_role_subwork_epis
  for each row execute function public.validate_workforce_role_subwork_epi_scope();

-- Replica as listas específicas quando um novo nível do mesmo cargo é criado
-- (inclusive pelas funções de edição de cargo/salário já existentes).
create or replace function public.copy_workforce_role_subwork_epis_to_new_level()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reference_role_id uuid;
begin
  select role.id
    into v_reference_role_id
    from public.workforce_allocation_roles role
   where role.work_id = new.work_id
     and role.id <> new.id
     and lower(btrim(role.name)) = lower(btrim(new.name))
   order by
     case upper(btrim(role.level))
       when 'I-A' then 0
       when 'I' then 1
       else 2
     end,
     role.level,
     role.id
   limit 1;

  if v_reference_role_id is null then
    return new;
  end if;

  insert into public.workforce_role_subwork_epi_overrides (
    role_id, subwork_id, created_by, updated_by
  )
  select new.id, override.subwork_id, auth.uid(), auth.uid()
    from public.workforce_role_subwork_epi_overrides override
   where override.role_id = v_reference_role_id
  on conflict (role_id, subwork_id) do nothing;

  insert into public.workforce_role_subwork_epis (
    role_id, subwork_id, epi_id, replacement_frequency, created_by, updated_by
  )
  select new.id,
         assignment.subwork_id,
         assignment.epi_id,
         assignment.replacement_frequency,
         auth.uid(),
         auth.uid()
    from public.workforce_role_subwork_epis assignment
   where assignment.role_id = v_reference_role_id
  on conflict (role_id, subwork_id, epi_id) do nothing;

  return new;
end;
$$;

drop trigger if exists workforce_allocation_roles_copy_subwork_epis
  on public.workforce_allocation_roles;
create trigger workforce_allocation_roles_copy_subwork_epis
  after insert on public.workforce_allocation_roles
  for each row execute function public.copy_workforce_role_subwork_epis_to_new_level();

alter table public.workforce_role_subwork_epi_overrides enable row level security;
alter table public.workforce_role_subwork_epis enable row level security;

-- A tela de EPIs também lista as sub-obras para configurar overrides, então
-- rh.epis.view passa a permitir a leitura das sub-obras dentro do escopo.
drop policy if exists workforce_allocation_subworks_select on public.workforce_allocation_subworks;
create policy workforce_allocation_subworks_select on public.workforce_allocation_subworks
  for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.allocations.view'))
      or (select public.current_profile_has_permission('rh.epis.view'))
      or (
        not (select public.current_profile_is_external())
        and (
          (select public.current_profile_has_permission('gerencial.dre.view'))
          or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
        )
      )
    )
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

revoke all on public.workforce_role_subwork_epi_overrides,
  public.workforce_role_subwork_epis
  from public, anon, authenticated;
grant select, insert, update, delete on public.workforce_role_subwork_epi_overrides,
  public.workforce_role_subwork_epis to authenticated;

drop policy if exists workforce_role_subwork_epi_overrides_select
  on public.workforce_role_subwork_epi_overrides;
create policy workforce_role_subwork_epi_overrides_select
  on public.workforce_role_subwork_epi_overrides
  for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.epis.view'))
      or (
        not (select public.current_profile_is_external())
        and (select public.current_profile_has_permission('gerencial.dre_costs.view'))
      )
    )
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_subwork_epi_overrides.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  );

drop policy if exists workforce_role_subwork_epi_overrides_insert
  on public.workforce_role_subwork_epi_overrides;
create policy workforce_role_subwork_epi_overrides_insert
  on public.workforce_role_subwork_epi_overrides
  for insert to authenticated with check (
    not (select public.current_profile_is_external())
    and (select public.current_profile_has_permission('rh.epis.view'))
    and (select public.current_profile_has_permission('rh.epis.manage'))
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_subwork_epi_overrides.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  );

drop policy if exists workforce_role_subwork_epi_overrides_update
  on public.workforce_role_subwork_epi_overrides;
create policy workforce_role_subwork_epi_overrides_update
  on public.workforce_role_subwork_epi_overrides
  for update to authenticated
  using (
    not (select public.current_profile_is_external())
    and (select public.current_profile_has_permission('rh.epis.view'))
    and (select public.current_profile_has_permission('rh.epis.manage'))
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_subwork_epi_overrides.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  )
  with check (
    not (select public.current_profile_is_external())
    and (select public.current_profile_has_permission('rh.epis.view'))
    and (select public.current_profile_has_permission('rh.epis.manage'))
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_subwork_epi_overrides.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  );

drop policy if exists workforce_role_subwork_epi_overrides_delete
  on public.workforce_role_subwork_epi_overrides;
create policy workforce_role_subwork_epi_overrides_delete
  on public.workforce_role_subwork_epi_overrides
  for delete to authenticated using (
    not (select public.current_profile_is_external())
    and (select public.current_profile_has_permission('rh.epis.view'))
    and (select public.current_profile_has_permission('rh.epis.manage'))
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_subwork_epi_overrides.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  );

drop policy if exists workforce_role_subwork_epis_select
  on public.workforce_role_subwork_epis;
create policy workforce_role_subwork_epis_select
  on public.workforce_role_subwork_epis
  for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.epis.view'))
      or (
        not (select public.current_profile_is_external())
        and (select public.current_profile_has_permission('gerencial.dre_costs.view'))
      )
    )
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_subwork_epis.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  );

drop policy if exists workforce_role_subwork_epis_insert
  on public.workforce_role_subwork_epis;
create policy workforce_role_subwork_epis_insert
  on public.workforce_role_subwork_epis
  for insert to authenticated with check (
    not (select public.current_profile_is_external())
    and (select public.current_profile_has_permission('rh.epis.view'))
    and (select public.current_profile_has_permission('rh.epis.manage'))
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_subwork_epis.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  );

drop policy if exists workforce_role_subwork_epis_update
  on public.workforce_role_subwork_epis;
create policy workforce_role_subwork_epis_update
  on public.workforce_role_subwork_epis
  for update to authenticated
  using (
    not (select public.current_profile_is_external())
    and (select public.current_profile_has_permission('rh.epis.view'))
    and (select public.current_profile_has_permission('rh.epis.manage'))
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_subwork_epis.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  )
  with check (
    not (select public.current_profile_is_external())
    and (select public.current_profile_has_permission('rh.epis.view'))
    and (select public.current_profile_has_permission('rh.epis.manage'))
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_subwork_epis.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  );

drop policy if exists workforce_role_subwork_epis_delete
  on public.workforce_role_subwork_epis;
create policy workforce_role_subwork_epis_delete
  on public.workforce_role_subwork_epis
  for delete to authenticated using (
    not (select public.current_profile_is_external())
    and (select public.current_profile_has_permission('rh.epis.view'))
    and (select public.current_profile_has_permission('rh.epis.manage'))
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_subwork_epis.role_id
         and (
           (select public.current_profile_workforce_scope_all())
           or role.work_id in (select unnest((select public.current_profile_workforce_work_ids())))
         )
    )
  );

-- Substitui a lista de um único nível. p_subwork_id nulo grava a lista
-- padrão do cargo; preenchido grava/atualiza a lista específica da sub-obra.
drop function if exists public.save_workforce_role_epis(uuid, jsonb);
create or replace function public.save_workforce_role_epis(
  p_role_id uuid,
  p_items jsonb,
  p_subwork_id uuid default null
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_work_id uuid;
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.epis.view')
     or not public.current_profile_has_permission('rh.epis.manage') then
    raise exception 'Sem permissão para salvar EPIs do cargo.';
  end if;

  if p_items is not null and jsonb_typeof(p_items) <> 'array' then
    raise exception 'A lista de EPIs do cargo é inválida.';
  end if;

  select role.work_id
    into v_work_id
    from public.workforce_allocation_roles role
   where role.id = p_role_id;
  if not found then
    raise exception 'Cargo não encontrado.';
  end if;
  if not public.current_profile_can_access_workforce_work(v_work_id) then
    raise exception 'A obra está fora do seu escopo de acesso.';
  end if;

  if p_subwork_id is null then
    delete from public.workforce_role_epis
     where role_id = p_role_id;

    insert into public.workforce_role_epis (
      role_id, epi_id, replacement_frequency, created_by, updated_by
    )
    select
      p_role_id,
      item.epi_id,
      item.replacement_frequency,
      auth.uid(),
      auth.uid()
    from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb))
      as item(epi_id uuid, replacement_frequency text);
  else
    if not exists (
      select 1
        from public.workforce_allocation_subworks subwork
       where subwork.id = p_subwork_id
         and subwork.work_id = v_work_id
    ) then
      raise exception 'A sub-obra deve pertencer à mesma obra do cargo.';
    end if;

    insert into public.workforce_role_subwork_epi_overrides (
      role_id, subwork_id, created_by, updated_by
    ) values (
      p_role_id, p_subwork_id, auth.uid(), auth.uid()
    )
    on conflict (role_id, subwork_id) do update
      set updated_by = excluded.updated_by;

    delete from public.workforce_role_subwork_epis
     where role_id = p_role_id
       and subwork_id = p_subwork_id;

    insert into public.workforce_role_subwork_epis (
      role_id, subwork_id, epi_id, replacement_frequency, created_by, updated_by
    )
    select
      p_role_id,
      p_subwork_id,
      item.epi_id,
      item.replacement_frequency,
      auth.uid(),
      auth.uid()
    from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb))
      as item(epi_id uuid, replacement_frequency text);
  end if;
end;
$$;
revoke all on function public.save_workforce_role_epis(uuid, jsonb, uuid)
  from public, anon;
grant execute on function public.save_workforce_role_epis(uuid, jsonb, uuid)
  to authenticated;

-- Substitui a lista de todos os níveis do cargo lógico em uma transação.
drop function if exists public.save_workforce_allocation_role_group_epis(uuid[], jsonb);
create or replace function public.save_workforce_allocation_role_group_epis(
  p_role_ids uuid[],
  p_items jsonb,
  p_subwork_id uuid default null
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_requested integer;
  v_found integer;
  v_works integer;
  v_names integer;
  v_work_id uuid;
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.epis.view')
     or not public.current_profile_has_permission('rh.epis.manage') then
    raise exception 'Sem permissão para salvar EPIs do cargo.';
  end if;

  select count(distinct id)
    into v_requested
    from unnest(coalesce(p_role_ids, '{}'::uuid[])) as id;

  if v_requested = 0 then
    raise exception 'Selecione ao menos um nível do cargo.';
  end if;

  if p_items is not null and jsonb_typeof(p_items) <> 'array' then
    raise exception 'A lista de EPIs do cargo é inválida.';
  end if;

  select count(distinct role.id),
         count(distinct role.work_id),
         count(distinct lower(btrim(role.name)))
    into v_found, v_works, v_names
    from public.workforce_allocation_roles role
   where role.id = any(coalesce(p_role_ids, '{}'::uuid[]));

  if v_found <> v_requested then
    raise exception 'Um ou mais níveis do cargo não foram encontrados.';
  end if;

  if v_works <> 1 or v_names <> 1 then
    raise exception 'Os níveis informados não pertencem ao mesmo cargo.';
  end if;

  select role.work_id
    into v_work_id
    from public.workforce_allocation_roles role
   where role.id = any(p_role_ids)
   limit 1;

  if not public.current_profile_can_access_workforce_work(v_work_id) then
    raise exception 'A obra está fora do seu escopo de acesso.';
  end if;

  if p_subwork_id is not null and not exists (
    select 1
      from public.workforce_allocation_subworks subwork
     where subwork.id = p_subwork_id
       and subwork.work_id = v_work_id
  ) then
    raise exception 'A sub-obra deve pertencer à mesma obra do cargo.';
  end if;

  if p_subwork_id is null then
    delete from public.workforce_role_epis
     where role_id = any(p_role_ids);

    insert into public.workforce_role_epis (
      role_id, epi_id, replacement_frequency, created_by, updated_by
    )
    select
      levels.role_id,
      item.epi_id,
      item.replacement_frequency,
      auth.uid(),
      auth.uid()
    from (
      select distinct id as role_id
        from unnest(p_role_ids) as id
    ) levels
    cross join jsonb_to_recordset(coalesce(p_items, '[]'::jsonb))
      as item(epi_id uuid, replacement_frequency text);
  else
    insert into public.workforce_role_subwork_epi_overrides (
      role_id, subwork_id, created_by, updated_by
    )
    select distinct levels.role_id, p_subwork_id, auth.uid(), auth.uid()
      from unnest(p_role_ids) as levels(role_id)
    on conflict (role_id, subwork_id) do update
      set updated_by = excluded.updated_by;

    delete from public.workforce_role_subwork_epis
     where role_id = any(p_role_ids)
       and subwork_id = p_subwork_id;

    insert into public.workforce_role_subwork_epis (
      role_id, subwork_id, epi_id, replacement_frequency, created_by, updated_by
    )
    select
      levels.role_id,
      p_subwork_id,
      item.epi_id,
      item.replacement_frequency,
      auth.uid(),
      auth.uid()
    from (
      select distinct id as role_id
        from unnest(p_role_ids) as id
    ) levels
    cross join jsonb_to_recordset(coalesce(p_items, '[]'::jsonb))
      as item(epi_id uuid, replacement_frequency text);
  end if;
end;
$$;
revoke all on function public.save_workforce_allocation_role_group_epis(uuid[], jsonb, uuid)
  from public, anon;
grant execute on function public.save_workforce_allocation_role_group_epis(uuid[], jsonb, uuid)
  to authenticated;

-- Remove a lista específica da sub-obra e volta a herdar a lista padrão.
create or replace function public.clear_workforce_allocation_role_group_epi_override(
  p_role_ids uuid[],
  p_subwork_id uuid
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_requested integer;
  v_found integer;
  v_works integer;
  v_names integer;
  v_work_id uuid;
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.epis.view')
     or not public.current_profile_has_permission('rh.epis.manage') then
    raise exception 'Sem permissão para alterar EPIs do cargo.';
  end if;

  if p_subwork_id is null then
    raise exception 'Selecione uma sub-obra.';
  end if;

  select count(distinct id)
    into v_requested
    from unnest(coalesce(p_role_ids, '{}'::uuid[])) as id;

  if v_requested = 0 then
    raise exception 'Selecione ao menos um nível do cargo.';
  end if;

  select count(distinct role.id),
         count(distinct role.work_id),
         count(distinct lower(btrim(role.name)))
    into v_found, v_works, v_names
    from public.workforce_allocation_roles role
   where role.id = any(coalesce(p_role_ids, '{}'::uuid[]));

  if v_found <> v_requested then
    raise exception 'Um ou mais níveis do cargo não foram encontrados.';
  end if;

  if v_works <> 1 or v_names <> 1 then
    raise exception 'Os níveis informados não pertencem ao mesmo cargo.';
  end if;

  select role.work_id
    into v_work_id
    from public.workforce_allocation_roles role
   where role.id = any(p_role_ids)
   limit 1;

  if not public.current_profile_can_access_workforce_work(v_work_id) then
    raise exception 'A obra está fora do seu escopo de acesso.';
  end if;

  if not exists (
    select 1
      from public.workforce_allocation_subworks subwork
     where subwork.id = p_subwork_id
       and subwork.work_id = v_work_id
  ) then
    raise exception 'A sub-obra deve pertencer à mesma obra do cargo.';
  end if;

  delete from public.workforce_role_subwork_epi_overrides
   where role_id = any(p_role_ids)
     and subwork_id = p_subwork_id;
end;
$$;
revoke all on function public.clear_workforce_allocation_role_group_epi_override(uuid[], uuid)
  from public, anon;
grant execute on function public.clear_workforce_allocation_role_group_epi_override(uuid[], uuid)
  to authenticated;

commit;
