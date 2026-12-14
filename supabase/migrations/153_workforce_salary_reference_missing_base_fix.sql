begin;

-- Reaplica a reconciliação de cargos de 152 com I-A garantido antes de
-- converter níveis legados II/III. Necessário também para ambientes onde a
-- migration 152 já foi registrada antes desta correção.
create or replace function public.ensure_workforce_salary_reference_for_work(p_work_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reference record;
  v_legacy record;
  v_level text;
  v_target_level text;
  v_work_role_name text;
  v_subwork_id uuid;
  v_description text;
  v_active boolean;
  v_reference_role_id uuid;
  v_role_id uuid;
begin
  if not exists (
    select 1
      from public.workforce_allocation_works work
     where work.id = p_work_id and work.active
  ) then
    return;
  end if;

  if not exists (
    select 1
      from public.workforce_allocation_roles role
     where role.work_id = p_work_id
  ) then
    insert into public.workforce_allocation_roles (
      work_id, subwork_id, name, level, description, base_salary, active,
      created_by, updated_by
    )
    select
      p_work_id,
      null,
      reference.cargo_name,
      levels.level,
      null,
      public.workforce_salary_for_level(reference.level_i_a, levels.level),
      true,
      auth.uid(),
      auth.uid()
    from public.workforce_salary_reference reference
    cross join (
      values
        ('I-A', 1), ('I-B', 2), ('I-C', 3),
        ('II-A', 4), ('II-B', 5), ('II-C', 6),
        ('III-A', 7), ('III-B', 8), ('III-C', 9)
    ) as levels(level, sort_order)
    order by reference.cargo_name, levels.sort_order;
    return;
  end if;

  for v_reference in
    select reference.cargo_name, reference.level_i_a
      from public.workforce_salary_reference reference
     order by reference.cargo_name
  loop
    v_work_role_name := v_reference.cargo_name;
    v_subwork_id := null;
    v_description := null;
    v_active := true;
    v_reference_role_id := null;

    select role.name, role.subwork_id, role.description, role.active, role.id
      into v_work_role_name, v_subwork_id, v_description, v_active, v_reference_role_id
      from public.workforce_allocation_roles role
     where role.work_id = p_work_id
       and public.normalize_workforce_salary_role_name(role.name) =
           public.normalize_workforce_salary_role_name(v_reference.cargo_name)
     order by
       case
         when lower(btrim(role.name)) = lower(btrim(v_reference.cargo_name)) then 0
         else 1
       end,
       case upper(btrim(role.level))
         when 'I-A' then 0
         when 'I' then 1
         when 'II-A' then 2
         when 'II' then 3
         when 'III-A' then 4
         when 'III' then 5
         else 6
       end,
       role.created_at,
       role.id
     limit 1;

    if not found then
      v_work_role_name := v_reference.cargo_name;
      v_subwork_id := null;
      v_description := null;
      v_active := true;
      v_reference_role_id := null;
    end if;

    select coalesce(bool_or(role.active), true)
      into v_active
      from public.workforce_allocation_roles role
     where role.work_id = p_work_id
       and lower(btrim(role.name)) = lower(btrim(v_work_role_name));

    -- Cria ou reaproveita I-A antes de renomear níveis derivados. Isso
    -- satisfaz workforce_allocation_roles_salary_formula para cargos legados
    -- que só possuam II e/ou III, mantendo os IDs de I quando disponíveis.
    select role.id
      into v_role_id
      from public.workforce_allocation_roles role
     where role.work_id = p_work_id
       and lower(btrim(role.name)) = lower(btrim(v_work_role_name))
       and upper(btrim(role.level)) = 'I-A'
     limit 1;

    if found then
      update public.workforce_allocation_roles
         set base_salary = v_reference.level_i_a
       where id = v_role_id;
    else
      select role.id
        into v_role_id
        from public.workforce_allocation_roles role
       where role.work_id = p_work_id
         and lower(btrim(role.name)) = lower(btrim(v_work_role_name))
         and upper(btrim(role.level)) = 'I'
       limit 1;

      if found then
        update public.workforce_allocation_roles
           set level = 'I-A',
               base_salary = v_reference.level_i_a
         where id = v_role_id;
      else
        insert into public.workforce_allocation_roles (
          work_id, subwork_id, name, level, description, base_salary, active,
          created_by, updated_by
        ) values (
          p_work_id, v_subwork_id, v_work_role_name, 'I-A',
          v_description, v_reference.level_i_a, v_active, auth.uid(), auth.uid()
        )
        returning id into v_role_id;

        if v_reference_role_id is not null then
          insert into public.workforce_role_epis (
            role_id, epi_id, replacement_frequency, created_by, updated_by
          )
          select v_role_id, assignment.epi_id, assignment.replacement_frequency,
                 auth.uid(), auth.uid()
            from public.workforce_role_epis assignment
           where assignment.role_id = v_reference_role_id
          on conflict (role_id, epi_id) do nothing;
        end if;
      end if;
    end if;
    v_reference_role_id := v_role_id;

    for v_legacy in
      select role.id, upper(btrim(role.level)) as old_level
        from public.workforce_allocation_roles role
       where role.work_id = p_work_id
         and lower(btrim(role.name)) = lower(btrim(v_work_role_name))
         and upper(btrim(role.level)) in ('I', 'II', 'III')
       order by case upper(btrim(role.level)) when 'I' then 1 when 'II' then 2 else 3 end
    loop
      v_target_level := v_legacy.old_level || '-A';
      if exists (
        select 1
          from public.workforce_allocation_roles role
         where role.work_id = p_work_id
           and lower(btrim(role.name)) = lower(btrim(v_work_role_name))
           and upper(btrim(role.level)) = v_target_level
           and role.id <> v_legacy.id
      ) then
        update public.workforce_allocation_roles
           set level = 'LEGADO ' || v_legacy.old_level,
               base_salary = public.workforce_salary_for_level(
                 v_reference.level_i_a,
                 v_target_level
               )
         where id = v_legacy.id;
      else
        update public.workforce_allocation_roles
           set level = v_target_level
         where id = v_legacy.id;
      end if;
    end loop;

    for v_level in
      select unnest(array[
        'I-A', 'I-B', 'I-C', 'II-A', 'II-B', 'II-C', 'III-A', 'III-B', 'III-C'
      ]::text[])
    loop
      select role.id
        into v_role_id
        from public.workforce_allocation_roles role
       where role.work_id = p_work_id
         and lower(btrim(role.name)) = lower(btrim(v_work_role_name))
         and upper(btrim(role.level)) = v_level
       limit 1;

      if v_role_id is null then
        insert into public.workforce_allocation_roles (
          work_id, subwork_id, name, level, description, base_salary, active,
          created_by, updated_by
        ) values (
          p_work_id,
          v_subwork_id,
          v_work_role_name,
          v_level,
          v_description,
          public.workforce_salary_for_level(v_reference.level_i_a, v_level),
          v_active,
          auth.uid(),
          auth.uid()
        )
        returning id into v_role_id;

        if v_reference_role_id is not null then
          insert into public.workforce_role_epis (
            role_id, epi_id, replacement_frequency, created_by, updated_by
          )
          select v_role_id, assignment.epi_id, assignment.replacement_frequency,
                 auth.uid(), auth.uid()
            from public.workforce_role_epis assignment
           where assignment.role_id = v_reference_role_id
          on conflict (role_id, epi_id) do nothing;
        end if;
      else
        update public.workforce_allocation_roles
           set base_salary = public.workforce_salary_for_level(v_reference.level_i_a, v_level)
         where id = v_role_id;
      end if;

      v_role_id := null;
    end loop;
  end loop;
end;
$$;

do $$
declare
  v_work record;
begin
  for v_work in
    select work.id
      from public.workforce_allocation_works work
     where work.active
  loop
    perform public.ensure_workforce_salary_reference_for_work(v_work.id);
  end loop;
end;
$$;

commit;
