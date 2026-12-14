begin;

-- Tabela de referência da planilha "ATUALIZACAO DE CARGOS E SALARIOS 10-12-26".
-- A planilha contém 49 blocos, mas o cargo OPERADOR DE MAQUINAS E EQUIPAMENTOS
-- aparece duas vezes com os mesmos valores: mantemos uma única referência.
create or replace function public.normalize_workforce_salary_role_name(p_name text)
returns text
language sql
immutable
set search_path = public
as $$
  select replace(
    translate(
      lower(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g')),
      'áàâãäéèêëíìîïóòôõöúùûüç',
      'aaaaaeeeeiiiiooooouuuuc'
    ),
    'eletrecista de manutencao',
    'eletricista de manutencao'
  );
$$;

create table if not exists public.workforce_salary_reference (
  cargo_name text primary key,
  level_i_a numeric(14, 5) not null check (level_i_a >= 0),
  created_at timestamptz not null default now()
);

alter table public.workforce_salary_reference enable row level security;
revoke all on public.workforce_salary_reference from public, anon, authenticated;

insert into public.workforce_salary_reference (cargo_name, level_i_a)
values
  ('ASSISTENTE ADMINISTRATIVO', 2438.37318),
  ('AUXILIAR DE ALMOXARIFADO', 2557.74000),
  ('ASSISTENTE COMERCIAL', 2998.23000),
  ('AUXILIAR DE EXPEDIÇÃO', 2255.88000),
  ('ASSISTENTE DEPARTAMENTO PESSOAL', 2971.33000),
  ('AUXILIAR DE MANUTENÇÃO', 2807.93000),
  ('ASSISTENTE DE LOGISTICA', 3410.32000),
  ('AUXILIAR DE PINTOR', 2532.91000),
  ('ASSISTENTE FINANCEIRO', 2971.33000),
  ('AUXILIAR DE PRODUÇÃO', 2324.86000),
  ('AUXILIAR DE MONTAGEM', 2557.74000),
  ('AUXILIAR DE RECURSOS HUMANOS', 2438.37000),
  ('AUXILIAR DE ACABAMENTO', 2557.74000),
  ('AUXILIAR DE SERVIÇOS GERAIS', 2557.74000),
  ('CALDEIREIRO', 3119.32000),
  ('CARPINTEIRO', 2935.63000),
  ('CONFERENTE', 2898.56000),
  ('ELETRECISTA DE MANUTENÇÃO', 3412.23000),
  ('ENCARREGADO DEPARTAMENTO PESSOAL', 5492.29000),
  ('ENCARREGADO EXPEDIÇÃO', 2976.40000),
  ('ENCARREGADO DE SOLDA', 5651.57000),
  ('INSPETOR DE QUALIDADE', 2557.74000),
  ('LIDER EXPEDIÇÃO', 3826.88000),
  ('LIDER MONTAGEM', 3637.67000),
  ('LIDER DE PRODUÇÃO', 3637.67000),
  ('LIDER DE SOLDA', 3826.88000),
  ('LIDER DE OPERACIONAL DE OBRAS', 3182.96000),
  ('MECANICO MANUTENÇÃO', 3410.32000),
  ('MEIO OFICIAL', 2532.91000),
  ('MESTRE DE OBRAS', 5683.86000),
  ('METALIZADOR', 2854.33000),
  ('MONTADOR DE CARGA', 3016.23000),
  ('MONTADOR', 2976.40000),
  ('OPERADOR DE GALVANIZAÇÃO', 2898.56000),
  ('MONTADOR MECANICO', 3410.32000),
  ('OPERADOR DE PRODUÇÃO', 2691.22000),
  ('OPERADOR DE MAQUINAS E EQUIPAMENTOS', 3167.72000),
  ('OPERADOR DE MOVIMENTAÇÃO', 2807.90000),
  ('OPERADOR DE PONTE ROLANTE', 3073.38000),
  ('OPERADOR LOGISTICO', 3129.24000),
  ('OPERADOR MULTIFUNCIONAL', 2691.22000),
  ('PEDREIRO', 2937.20000),
  ('PINTOR', 2937.20000),
  ('SERRALHEIRO', 3119.62000),
  ('SERVENTE DE OBRAS', 2500.90000),
  ('SOLDADOR MONTADOR', 3714.15000),
  ('OPERADOR DE EMPILHADEIRA E MANUTENÇÃO', 3200.00000),
  ('TECNICO EM SEGURANÇA DO TRABALHO', 3477.96000)
on conflict (cargo_name) do update
set level_i_a = excluded.level_i_a;

-- Mantém cinco casas para o I-A original da planilha. Os demais valores são
-- derivados dessa base e o sistema continua exibindo moeda com duas casas.
alter table public.workforce_allocation_roles
  alter column base_salary type numeric(17, 5)
  using base_salary::numeric(17, 5);

create or replace function public.workforce_salary_for_level(
  p_base_salary numeric,
  p_level text
)
returns numeric
language plpgsql
immutable
set search_path = public
as $$
declare
  v_steps integer;
  v_salary numeric;
  v_step integer;
begin
  if p_base_salary is null then
    return null;
  end if;

  v_steps := case upper(btrim(p_level))
    when 'I-A' then 0
    when 'I-B' then 1
    when 'I-C' then 2
    when 'II-A' then 3
    when 'II-B' then 4
    when 'II-C' then 5
    when 'III-A' then 6
    when 'III-B' then 7
    when 'III-C' then 7
    else null
  end;
  if v_steps is null then
    return null;
  end if;

  v_salary := p_base_salary;
  if v_steps > 0 then
    for v_step in 1..v_steps loop
      v_salary := v_salary * 1.03;
    end loop;
  end if;
  if upper(btrim(p_level)) = 'III-C' then
    v_salary := v_salary * 1.04;
  end if;
  return round(v_salary, 5);
end;
$$;

create or replace function public.enforce_workforce_role_salary_formula()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base_salary numeric;
begin
  if upper(btrim(new.level)) in (
    'I-A', 'I-B', 'I-C', 'II-A', 'II-B', 'II-C', 'III-A', 'III-B', 'III-C'
  ) then
    new.level := upper(btrim(new.level));
  end if;

  if upper(btrim(new.level)) = 'I-A' then
    return new;
  end if;

  if upper(btrim(new.level)) not in (
    'I-B', 'I-C', 'II-A', 'II-B', 'II-C', 'III-A', 'III-B', 'III-C'
  ) then
    return new;
  end if;

  select role.base_salary
    into v_base_salary
    from public.workforce_allocation_roles role
   where role.work_id = new.work_id
     and lower(btrim(role.name)) = lower(btrim(new.name))
     and upper(btrim(role.level)) = 'I-A'
     and role.id is distinct from new.id
   limit 1;

  if not found then
    raise exception 'O salário I-A do cargo deve existir antes dos demais subníveis.';
  end if;

  new.base_salary := public.workforce_salary_for_level(v_base_salary, new.level);
  return new;
end;
$$;

create or replace function public.recalculate_workforce_role_salaries()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.level = 'I-A'
     and new.base_salary is distinct from old.base_salary then
    update public.workforce_allocation_roles role
       set base_salary = public.workforce_salary_for_level(new.base_salary, role.level)
     where role.work_id = new.work_id
       and lower(btrim(role.name)) = lower(btrim(new.name))
       and role.id <> new.id
       and upper(btrim(role.level)) in (
         'I-B', 'I-C', 'II-A', 'II-B', 'II-C', 'III-A', 'III-B', 'III-C'
       )
       and role.base_salary is distinct from
           public.workforce_salary_for_level(new.base_salary, role.level);
  end if;
  return new;
end;
$$;

drop trigger if exists workforce_allocation_roles_salary_formula
  on public.workforce_allocation_roles;
create trigger workforce_allocation_roles_salary_formula
  before insert or update of level, base_salary
  on public.workforce_allocation_roles
  for each row execute function public.enforce_workforce_role_salary_formula();

drop trigger if exists workforce_allocation_roles_salary_recalculate
  on public.workforce_allocation_roles;
create trigger workforce_allocation_roles_salary_recalculate
  after update of base_salary
  on public.workforce_allocation_roles
  for each row execute function public.recalculate_workforce_role_salaries();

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

  -- Obra recém-criada: carrega a tabela completa em uma única instrução.
  -- As referências de níveis e seus vínculos de EPI só são tratados no
  -- caminho de reconciliação abaixo, quando já existem cargos na obra.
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

    -- Garante a base antes de converter II/III: o trigger de salário exige
    -- I-A ao atualizar qualquer subnível derivado. Se houver I legado e não
    -- houver I-A, reaproveita o ID existente para preservar as posições.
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

    -- Converte I, II e III para a faixa A preservando os IDs que podem estar
    -- referenciados por posições. Em caso de colisão, conserva ambos os IDs e
    -- mantém o registro antigo como nível histórico.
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

-- Atualiza metadados e I-A sem apagar subníveis nem mudar as referências de
-- workforce_allocation_nodes. A função é a única via autorizada para editar
-- salários existentes; o trigger recalcula os oito registros derivados.
create or replace function public.update_workforce_allocation_role_salary_group(
  p_role_ids uuid[],
  p_subwork_id uuid,
  p_name text,
  p_description text,
  p_base_salary numeric
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_requested integer;
  v_found integer;
  v_work_count integer;
  v_name_count integer;
  v_work_id uuid;
  v_reference_role_id uuid;
  v_active boolean;
  v_role_id uuid;
  v_existing_base_salary numeric;
  v_level text;
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.cargos.manage') then
    raise exception 'Sem permissão para editar cargos e salários.';
  end if;
  if p_name is null or btrim(p_name) = '' or char_length(btrim(p_name)) > 120 then
    raise exception 'Informe um nome de cargo válido, com até 120 caracteres.';
  end if;
  if p_base_salary is not null and p_base_salary < 0 then
    raise exception 'O salário I-A não pode ser negativo.';
  end if;

  select count(distinct role_id)
    into v_requested
    from unnest(coalesce(p_role_ids, '{}'::uuid[])) as role_id;
  select count(distinct role.id),
         count(distinct role.work_id),
         count(distinct public.normalize_workforce_salary_role_name(role.name))
    into v_found, v_work_count, v_name_count
    from public.workforce_allocation_roles role
   where role.id = any(coalesce(p_role_ids, '{}'::uuid[]));

  if v_requested = 0 or v_found <> v_requested then
    raise exception 'Um ou mais níveis do cargo não foram encontrados.';
  end if;
  if v_work_count <> 1 or v_name_count <> 1 then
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

  if exists (
    select 1
      from public.workforce_allocation_roles role
     where role.work_id = v_work_id
       and role.id <> all(p_role_ids)
       and public.normalize_workforce_salary_role_name(role.name) =
           public.normalize_workforce_salary_role_name(p_name)
  ) then
    raise exception 'Já existe um cargo com esse nome nesta obra.';
  end if;

  select role.id
    into v_reference_role_id
    from public.workforce_allocation_roles role
   where role.id = any(p_role_ids)
   order by
     case upper(btrim(role.level))
       when 'I-A' then 0
       when 'I' then 1
       else 2
     end,
     role.level,
     role.id
   limit 1;
  select coalesce(bool_or(role.active), true)
    into v_active
    from public.workforce_allocation_roles role
   where role.id = any(p_role_ids);

  update public.workforce_allocation_roles
     set name = btrim(p_name),
         subwork_id = p_subwork_id,
         description = nullif(btrim(coalesce(p_description, '')), ''),
         updated_by = auth.uid()
   where id = any(p_role_ids);

  select role.id, role.base_salary
    into v_role_id, v_existing_base_salary
    from public.workforce_allocation_roles role
   where role.work_id = v_work_id
     and lower(btrim(role.name)) = lower(btrim(p_name))
     and upper(btrim(role.level)) = 'I-A'
   limit 1;

  if v_role_id is not null
     and v_existing_base_salary is not null
     and p_base_salary is null then
    raise exception 'Informe o salário I-A para recalcular os subníveis.';
  end if;

  if p_base_salary is not null or v_role_id is not null then
    if v_role_id is null then
      insert into public.workforce_allocation_roles (
        work_id, subwork_id, name, level, description, base_salary, active,
        created_by, updated_by
      ) values (
        v_work_id, p_subwork_id, btrim(p_name), 'I-A',
        nullif(btrim(coalesce(p_description, '')), ''),
        p_base_salary, v_active, auth.uid(), auth.uid()
      )
      returning id into v_role_id;

      insert into public.workforce_role_epis (
        role_id, epi_id, replacement_frequency, created_by, updated_by
      )
      select v_role_id, assignment.epi_id, assignment.replacement_frequency,
             auth.uid(), auth.uid()
        from public.workforce_role_epis assignment
       where assignment.role_id = v_reference_role_id
      on conflict (role_id, epi_id) do nothing;
    else
      update public.workforce_allocation_roles
         set base_salary = p_base_salary,
             updated_by = auth.uid()
       where id = v_role_id;
    end if;

    foreach v_level in array array[
      'I-A', 'I-B', 'I-C', 'II-A', 'II-B', 'II-C', 'III-A', 'III-B', 'III-C'
    ]::text[]
    loop
      select role.id
        into v_role_id
        from public.workforce_allocation_roles role
       where role.work_id = v_work_id
         and lower(btrim(role.name)) = lower(btrim(p_name))
         and upper(btrim(role.level)) = v_level
       limit 1;
      if v_role_id is null then
        insert into public.workforce_allocation_roles (
          work_id, subwork_id, name, level, description, base_salary, active,
          created_by, updated_by
        ) values (
          v_work_id, p_subwork_id, btrim(p_name), v_level,
          nullif(btrim(coalesce(p_description, '')), ''),
          public.workforce_salary_for_level(p_base_salary, v_level),
          v_active, auth.uid(), auth.uid()
        )
        returning id into v_role_id;

        insert into public.workforce_role_epis (
          role_id, epi_id, replacement_frequency, created_by, updated_by
        )
        select v_role_id, assignment.epi_id, assignment.replacement_frequency,
               auth.uid(), auth.uid()
          from public.workforce_role_epis assignment
         where assignment.role_id = v_reference_role_id
        on conflict (role_id, epi_id) do nothing;
      end if;
      v_role_id := null;
    end loop;
  end if;
end;
$$;

revoke all on function public.update_workforce_allocation_role_group(uuid[], uuid, text, text, jsonb)
  from public, anon, authenticated;
revoke all on function public.update_workforce_allocation_role_salary_group(uuid[], uuid, text, text, numeric)
  from public, anon;
grant execute on function public.update_workforce_allocation_role_salary_group(uuid[], uuid, text, text, numeric)
  to authenticated;

-- As gravações diretas continuam permitidas para os metadados e ativação já
-- existentes, mas salário/nível só são alterados pela função validada acima.
revoke update on public.workforce_allocation_roles from authenticated;
grant update (name, subwork_id, description, active, updated_by)
  on public.workforce_allocation_roles to authenticated;

create or replace function public.seed_workforce_salary_reference_for_work()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.active and (
    tg_op = 'INSERT'
    or (tg_op = 'UPDATE' and not old.active)
  ) then
    perform public.ensure_workforce_salary_reference_for_work(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists workforce_allocation_works_seed_salary_reference
  on public.workforce_allocation_works;
create trigger workforce_allocation_works_seed_salary_reference
  after insert or update of active
  on public.workforce_allocation_works
  for each row execute function public.seed_workforce_salary_reference_for_work();

do $$
declare
  v_work record;
begin
  for v_work in
    select work.id from public.workforce_allocation_works work where work.active
  loop
    perform public.ensure_workforce_salary_reference_for_work(v_work.id);
  end loop;
end;
$$;

revoke all on function public.normalize_workforce_salary_role_name(text)
  from public, anon;
revoke all on function public.workforce_salary_for_level(numeric, text)
  from public, anon, authenticated;
revoke all on function public.ensure_workforce_salary_reference_for_work(uuid)
  from public, anon, authenticated;
revoke all on function public.seed_workforce_salary_reference_for_work()
  from public, anon, authenticated;
revoke all on function public.enforce_workforce_role_salary_formula()
  from public, anon, authenticated;
revoke all on function public.recalculate_workforce_role_salaries()
  from public, anon, authenticated;

commit;
