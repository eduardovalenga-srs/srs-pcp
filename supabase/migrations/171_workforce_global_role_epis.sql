begin;

-- Normalização compartilhada com normalizeWorkforceRoleName no TypeScript.
create or replace function public.normalize_workforce_role_name(p_name text)
returns text
language sql
immutable
set search_path = public
as $$
  select replace(
    regexp_replace(
      translate(
        lower(btrim(coalesce(p_name, ''))),
        'áàãâäéèêëíìîïóòõôöúùûüçñ',
        'aaaaaeeeeiiiiooooouuuucn'
      ),
      '[[:space:]]+',
      ' ',
      'g'
    ),
    'eletrecista de manutencao',
    'eletricista de manutencao'
  );
$$;

-- Une as listas padrão e as antigas listas específicas por sub-obra.
-- Em caso de frequências divergentes, fica o maior intervalo entre trocas.
create temporary table workforce_global_role_epi_merge
on commit drop
as
with legacy_assignments as (
  select
    public.normalize_workforce_role_name(role.name) as role_key,
    assignment.epi_id,
    assignment.replacement_frequency
  from public.workforce_role_epis assignment
  join public.workforce_allocation_roles role on role.id = assignment.role_id

  union all

  select
    public.normalize_workforce_role_name(role.name) as role_key,
    assignment.epi_id,
    assignment.replacement_frequency
  from public.workforce_role_subwork_epis assignment
  join public.workforce_allocation_roles role on role.id = assignment.role_id
),
merged_assignments as (
  select
    role_key,
    epi_id,
    (array_agg(
      replacement_frequency
      order by case replacement_frequency
        when 'DIARIA' then 1
        when 'SEMANAL' then 2
        when 'MENSAL' then 3
        when 'TRIMESTRAL' then 4
        when 'SEMESTRAL' then 5
      end desc
    ))[1] as replacement_frequency
  from legacy_assignments
  group by role_key, epi_id
)
select * from merged_assignments;

delete from public.workforce_role_epis;

insert into public.workforce_role_epis (
  role_id, epi_id, replacement_frequency, created_by, updated_by
)
select role.id, merged.epi_id, merged.replacement_frequency, null, null
  from public.workforce_allocation_roles role
  join workforce_global_role_epi_merge merged
    on merged.role_key = public.normalize_workforce_role_name(role.name)
on conflict (role_id, epi_id) do update
  set replacement_frequency = excluded.replacement_frequency,
      updated_by = excluded.updated_by;

-- Salva uma única lista global e replica para todos os níveis/obras com o cargo.
create or replace function public.save_workforce_global_role_epis(
  p_role_name text,
  p_items jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role_key text;
  v_role_count integer;
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.epis.view')
     or not public.current_profile_has_permission('rh.epis.manage') then
    raise exception 'Sem permissão para salvar EPIs do cargo.';
  end if;

  v_role_key := public.normalize_workforce_role_name(p_role_name);
  if v_role_key = '' then
    raise exception 'Informe um cargo válido.';
  end if;

  select count(*)
    into v_role_count
    from public.workforce_allocation_roles role
   where public.normalize_workforce_role_name(role.name) = v_role_key;
  if v_role_count = 0 then
    raise exception 'Cargo não encontrado.';
  end if;

  if p_items is not null and jsonb_typeof(p_items) <> 'array' then
    raise exception 'A lista de EPIs do cargo é inválida.';
  end if;

  if exists (
    select 1
      from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb))
        as item(epi_id uuid, replacement_frequency text)
     where item.epi_id is null
        or item.replacement_frequency not in
          ('DIARIA', 'SEMANAL', 'MENSAL', 'TRIMESTRAL', 'SEMESTRAL')
  ) then
    raise exception 'Um ou mais EPIs ou frequências são inválidos.';
  end if;

  if exists (
    select 1
      from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb))
        as item(epi_id uuid, replacement_frequency text)
      left join public.workforce_epis epi on epi.id = item.epi_id
     where epi.id is null
        or (
          not epi.active
          and not exists (
            select 1
              from public.workforce_role_epis existing
              join public.workforce_allocation_roles role
                on role.id = existing.role_id
             where existing.epi_id = item.epi_id
               and public.normalize_workforce_role_name(role.name) = v_role_key
          )
        )
  ) then
    raise exception 'Selecione somente EPIs ativos ou já vinculados a este cargo.';
  end if;

  delete from public.workforce_role_epis assignment
   using public.workforce_allocation_roles role
   where assignment.role_id = role.id
     and public.normalize_workforce_role_name(role.name) = v_role_key;

  insert into public.workforce_role_epis (
    role_id, epi_id, replacement_frequency, created_by, updated_by
  )
  select role.id,
         item.epi_id,
         item.replacement_frequency,
         auth.uid(),
         auth.uid()
    from public.workforce_allocation_roles role
    cross join jsonb_to_recordset(coalesce(p_items, '[]'::jsonb))
      as item(epi_id uuid, replacement_frequency text)
   where public.normalize_workforce_role_name(role.name) = v_role_key;
end;
$$;

revoke all on function public.save_workforce_global_role_epis(text, jsonb)
  from public, anon;
grant execute on function public.save_workforce_global_role_epis(text, jsonb)
  to authenticated;

-- Novos níveis/cargos em outras obras herdam a configuração global existente.
create or replace function public.copy_workforce_global_role_epis_to_new_role()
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
   where role.id <> new.id
     and public.normalize_workforce_role_name(role.name) =
         public.normalize_workforce_role_name(new.name)
     and exists (
       select 1
         from public.workforce_role_epis assignment
        where assignment.role_id = role.id
     )
   order by role.created_at, role.id
   limit 1;

  if v_reference_role_id is null then
    return new;
  end if;

  delete from public.workforce_role_epis
   where role_id = new.id;

  insert into public.workforce_role_epis (
    role_id, epi_id, replacement_frequency, created_by, updated_by
  )
  select new.id, assignment.epi_id, assignment.replacement_frequency, auth.uid(), auth.uid()
    from public.workforce_role_epis assignment
   where assignment.role_id = v_reference_role_id
  on conflict (role_id, epi_id) do nothing;

  return new;
end;
$$;

drop trigger if exists workforce_allocation_roles_copy_global_epis
  on public.workforce_allocation_roles;
create trigger workforce_allocation_roles_copy_global_epis
  after insert on public.workforce_allocation_roles
  for each row execute function public.copy_workforce_global_role_epis_to_new_role();

drop trigger if exists workforce_allocation_roles_sync_global_epis_on_rename
  on public.workforce_allocation_roles;
create trigger workforce_allocation_roles_sync_global_epis_on_rename
  after update of name on public.workforce_allocation_roles
  for each row execute function public.copy_workforce_global_role_epis_to_new_role();

revoke all on function public.copy_workforce_global_role_epis_to_new_role()
  from public, anon, authenticated;

-- A gestão por sub-obra deixa de existir; os dados já foram consolidados acima.
drop trigger if exists workforce_allocation_roles_copy_subwork_epis
  on public.workforce_allocation_roles;
drop trigger if exists workforce_role_subwork_epi_overrides_validate
  on public.workforce_role_subwork_epi_overrides;
drop trigger if exists workforce_role_subwork_epis_validate
  on public.workforce_role_subwork_epis;
drop function if exists public.copy_workforce_role_subwork_epis_to_new_level();
drop function if exists public.validate_workforce_role_subwork_epi_scope();
drop function if exists public.clear_workforce_allocation_role_group_epi_override(uuid[], uuid);
drop function if exists public.save_workforce_allocation_role_group_epis(uuid[], jsonb, uuid);
drop function if exists public.save_workforce_allocation_role_group_epis(uuid[], jsonb);
drop function if exists public.save_workforce_role_epis(uuid, jsonb, uuid);
drop function if exists public.save_workforce_role_epis(uuid, jsonb);
drop table if exists public.workforce_role_subwork_epis;
drop table if exists public.workforce_role_subwork_epi_overrides;

commit;
