begin;

-- =============================================================
-- 144_workforce_role_group_manage.sql
-- Edição e exclusão de um cargo da nova estrutura com todos os níveis.
--
-- A nova estrutura representa cada nível como uma linha em
-- workforce_allocation_roles. Estas funções tratam o cargo lógico
-- (obra + nome normalizado) de forma atômica: ou todos os níveis são
-- atualizados, ou nenhum é; o mesmo vale para a exclusão.
-- =============================================================

-- Atualiza nome, sub-obra, descrição e salários dos níveis do cargo.
-- Níveis não informados são removidos (somente se não houver posições
-- vinculadas) e níveis novos recebem os EPIs já configurados no cargo.
create or replace function public.update_workforce_allocation_role_group(
  p_role_ids uuid[],
  p_subwork_id uuid,
  p_name text,
  p_description text,
  p_levels jsonb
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
  v_level_count integer;
  v_work_id uuid;
  v_reference_role_id uuid;
  v_existing_id uuid;
  v_existing_name text;
  v_existing_subwork_id uuid;
  v_existing_description text;
  v_new_id uuid;
  v_item record;
  v_remove_ids uuid[];
  v_used_levels text;
begin
  select count(distinct id)
    into v_requested
    from unnest(coalesce(p_role_ids, '{}'::uuid[])) as id;

  if v_requested = 0 then
    raise exception 'Selecione ao menos um nível do cargo.';
  end if;

  if p_name is null or btrim(p_name) = '' then
    raise exception 'Informe o nome do cargo.';
  end if;

  if char_length(btrim(p_name)) > 120 then
    raise exception 'O nome do cargo deve ter no máximo 120 caracteres.';
  end if;

  if p_levels is null or jsonb_typeof(p_levels) <> 'array' then
    raise exception 'Os níveis do cargo são inválidos.';
  end if;

  select count(*)
    into v_level_count
    from jsonb_to_recordset(p_levels) as item(level text, base_salary numeric);

  if v_level_count = 0 then
    raise exception 'Informe o salário-base de pelo menos um nível.';
  end if;

  if exists (
    select 1
      from jsonb_to_recordset(p_levels) as item(level text, base_salary numeric)
     where item.level is null
        or btrim(item.level) = ''
        or char_length(btrim(item.level)) > 60
  ) then
    raise exception 'Informe um nível válido para o cargo.';
  end if;

  if exists (
    select 1
      from jsonb_to_recordset(p_levels) as item(level text, base_salary numeric)
     where item.base_salary is null
        or item.base_salary < 0
  ) then
    raise exception 'O salário-base não pode ser negativo.';
  end if;

  if (
    select count(distinct lower(btrim(item.level)))
      from jsonb_to_recordset(p_levels) as item(level text, base_salary numeric)
  ) <> v_level_count then
    raise exception 'Os níveis do cargo não podem ser repetidos.';
  end if;

  select count(distinct role.id),
         count(distinct role.work_id),
         count(distinct lower(btrim(role.name)))
    into v_found, v_works, v_names
    from public.workforce_allocation_roles role
   where role.id = any(p_role_ids);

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

  if exists (
    select 1
      from public.workforce_allocation_roles role
     where role.work_id = v_work_id
       and role.id <> all(p_role_ids)
       and lower(btrim(role.name)) = lower(btrim(p_name))
  ) then
    raise exception 'Já existe um cargo com esse nome nesta obra.';
  end if;

  -- Níveis que deixarão de existir com esta edição.
  select coalesce(array_agg(role.id), '{}'::uuid[])
    into v_remove_ids
    from public.workforce_allocation_roles role
   where role.id = any(p_role_ids)
     and not exists (
       select 1
         from jsonb_to_recordset(p_levels) as item(level text, base_salary numeric)
        where lower(btrim(item.level)) = lower(btrim(role.level))
     );

  if cardinality(v_remove_ids) > 0 then
    select string_agg(distinct node_role.level, ', ' order by node_role.level)
      into v_used_levels
      from public.workforce_allocation_nodes node
      join public.workforce_allocation_roles node_role
        on node_role.id = node.workforce_role_id
     where node.workforce_role_id = any(v_remove_ids);

    if v_used_levels is not null then
      raise exception
        'Não é possível remover os níveis % do cargo: há posições vinculadas a eles.',
        v_used_levels;
    end if;
  end if;

  -- Referência para replicar EPIs aos níveis novos. Prioriza um nível que
  -- continuará existindo; se todos forem substituídos, usa qualquer um
  -- antes de removê-lo.
  select role.id
    into v_reference_role_id
    from public.workforce_allocation_roles role
   where role.id = any(p_role_ids)
   order by
     case
       when exists (
         select 1
           from jsonb_to_recordset(p_levels) as item(level text, base_salary numeric)
          where lower(btrim(item.level)) = lower(btrim(role.level))
       ) then 0
       else 1
     end,
     role.level
   limit 1;

  for v_item in
    select btrim(item.level) as level, item.base_salary as base_salary
      from jsonb_to_recordset(p_levels) as item(level text, base_salary numeric)
  loop
    select role.id,
           role.name,
           role.subwork_id,
           role.description
      into v_existing_id, v_existing_name, v_existing_subwork_id, v_existing_description
      from public.workforce_allocation_roles role
     where role.id = any(p_role_ids)
       and lower(btrim(role.level)) = lower(v_item.level)
     limit 1;

    if v_existing_id is not null then
      if v_existing_name is distinct from p_name
         or v_existing_subwork_id is distinct from p_subwork_id then
        update public.workforce_allocation_roles
           set name = p_name,
               subwork_id = p_subwork_id,
               description = p_description,
               base_salary = v_item.base_salary,
               updated_by = auth.uid()
         where id = v_existing_id;
      else
        update public.workforce_allocation_roles
           set description = p_description,
               base_salary = v_item.base_salary,
               updated_by = auth.uid()
         where id = v_existing_id;
      end if;
    else
      insert into public.workforce_allocation_roles (
        work_id, subwork_id, name, level, description, base_salary, created_by, updated_by
      ) values (
        v_work_id,
        p_subwork_id,
        p_name,
        v_item.level,
        p_description,
        v_item.base_salary,
        auth.uid(),
        auth.uid()
      )
      returning id into v_new_id;

      if v_reference_role_id is not null then
        insert into public.workforce_role_epis (
          role_id, epi_id, replacement_frequency, created_by, updated_by
        )
        select v_new_id, assignment.epi_id, assignment.replacement_frequency, auth.uid(), auth.uid()
          from public.workforce_role_epis assignment
         where assignment.role_id = v_reference_role_id;
      end if;
    end if;
  end loop;

  -- Remove por último, para preservar a referência usada na cópia dos EPIs.
  if cardinality(v_remove_ids) > 0 then
    delete from public.workforce_allocation_roles
     where id = any(v_remove_ids);
  end if;
end;
$$;

revoke all on function public.update_workforce_allocation_role_group(uuid[], uuid, text, text, jsonb)
  from public, anon;
grant execute on function public.update_workforce_allocation_role_group(uuid[], uuid, text, text, jsonb)
  to authenticated;

-- Exclui todos os níveis do cargo de uma só vez, recusando quando algum
-- nível ainda está vinculado a uma posição da nova estrutura.
create or replace function public.delete_workforce_allocation_role_group(
  p_role_ids uuid[]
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
  v_used_levels text;
begin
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
   where role.id = any(p_role_ids);

  if v_found <> v_requested then
    raise exception 'Um ou mais níveis do cargo não foram encontrados.';
  end if;

  if v_works <> 1 or v_names <> 1 then
    raise exception 'Os níveis informados não pertencem ao mesmo cargo.';
  end if;

  select string_agg(distinct node_role.level, ', ' order by node_role.level)
    into v_used_levels
    from public.workforce_allocation_nodes node
    join public.workforce_allocation_roles node_role
      on node_role.id = node.workforce_role_id
   where node.workforce_role_id = any(p_role_ids);

  if v_used_levels is not null then
    raise exception
      'Não é possível excluir o cargo: há posições vinculadas aos níveis %.',
      v_used_levels;
  end if;

  delete from public.workforce_allocation_roles
   where id = any(p_role_ids);
end;
$$;

revoke all on function public.delete_workforce_allocation_role_group(uuid[])
  from public, anon;
grant execute on function public.delete_workforce_allocation_role_group(uuid[])
  to authenticated;

commit;
