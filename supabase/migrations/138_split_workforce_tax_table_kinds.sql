-- Separa o cadastro combinado em Encargos e Provisões, preservando tabelas,
-- valores e períodos de vínculo existentes.
begin;

alter table public.workforce_tax_tables
  add column if not exists table_kind text not null default 'ENCARGOS';

alter table public.workforce_tax_tables
  drop constraint if exists workforce_tax_tables_table_kind_check;
alter table public.workforce_tax_tables
  add constraint workforce_tax_tables_table_kind_check
  check (table_kind in ('ENCARGOS', 'PROVISOES'));

create temporary table workforce_tax_table_split_map (
  source_table_id uuid primary key,
  provision_table_id uuid not null unique
) on commit drop;

insert into workforce_tax_table_split_map (source_table_id, provision_table_id)
select id, gen_random_uuid()
  from public.workforce_tax_tables
 where table_kind = 'ENCARGOS';

insert into public.workforce_tax_tables (
  id, table_kind, name, description, active, created_at, updated_at, created_by, updated_by
)
select mapping.provision_table_id,
       'PROVISOES',
       source.name,
       source.description,
       source.active,
       source.created_at,
       source.updated_at,
       source.created_by,
       source.updated_by
  from workforce_tax_table_split_map mapping
  join public.workforce_tax_tables source on source.id = mapping.source_table_id;

insert into public.workforce_tax_table_items (
  id, tax_table_id, code, name, description, value_type, value, base_groups, calc_group,
  valid_from, valid_to, active, created_at, updated_at, created_by, updated_by
)
select gen_random_uuid(),
       mapping.provision_table_id,
       item.code,
       item.name,
       item.description,
       item.value_type,
       item.value,
       item.base_groups,
       item.calc_group,
       item.valid_from,
       item.valid_to,
       item.active,
       item.created_at,
       item.updated_at,
       item.created_by,
       item.updated_by
  from workforce_tax_table_split_map mapping
  join public.workforce_tax_table_items item on item.tax_table_id = mapping.source_table_id
 where item.code in (
         'PROV_13', 'PROV_FERIAS', 'PROV_1_3', 'INSS_PROV', 'FGTS_PROV',
         'AVISO_PREVIO', 'FGTS_AVISO', 'MULTA_FGTS', 'MULTA_FGTS_PROV'
       )
    or item.calc_group in ('PROVISOES_13_FERIAS', 'AVISO_PREVIO')
    or 'PROVISOES_13_FERIAS' = any(item.base_groups)
    or 'AVISO_PREVIO' = any(item.base_groups);

alter table public.workforce_tax_table_assignments
  disable trigger workforce_tax_table_assignments_validate;

insert into public.workforce_tax_table_assignments (
  id, client_id, location_id, tax_table_id, valid_from, valid_to, updated_at, updated_by
)
select gen_random_uuid(),
       assignment.client_id,
       assignment.location_id,
       mapping.provision_table_id,
       assignment.valid_from,
       assignment.valid_to,
       assignment.updated_at,
       assignment.updated_by
  from workforce_tax_table_split_map mapping
  join public.workforce_tax_table_assignments assignment
    on assignment.tax_table_id = mapping.source_table_id;

alter table public.workforce_tax_table_assignments
  enable trigger workforce_tax_table_assignments_validate;

delete from public.workforce_tax_table_items item
 using workforce_tax_table_split_map mapping
 where item.tax_table_id = mapping.source_table_id
   and (
     item.code in (
       'PROV_13', 'PROV_FERIAS', 'PROV_1_3', 'INSS_PROV', 'FGTS_PROV',
       'AVISO_PREVIO', 'FGTS_AVISO', 'MULTA_FGTS', 'MULTA_FGTS_PROV'
     )
     or item.calc_group in ('PROVISOES_13_FERIAS', 'AVISO_PREVIO')
     or 'PROVISOES_13_FERIAS' = any(item.base_groups)
     or 'AVISO_PREVIO' = any(item.base_groups)
   );

-- Permite que uma sub-obra tenha uma tabela de Encargos e outra de Provisões
-- simultaneamente, mas mantém a regra de não sobrepor períodos dentro do mesmo tipo.
do $migration$
declare
  definition text;
begin
  select pg_get_functiondef('public.validate_workforce_tax_table_assignment()'::regprocedure)
    into definition;
  definition := replace(
    definition,
    'where existing.location_id = new.location_id',
    'where existing.location_id = new.location_id
          and existing.tax_table_id in (
            select id from public.workforce_tax_tables where table_kind = v_table.table_kind
          )'
  );
  execute definition;

  select pg_get_functiondef(
    'public.save_workforce_tax_table_locations(uuid,uuid[],date,date,boolean)'::regprocedure
  ) into definition;
  definition := replace(
    definition,
    'where assignment.location_id = v_location_id',
    'where assignment.location_id = v_location_id
        and assignment.tax_table_id in (
          select id
            from public.workforce_tax_tables
           where table_kind = (
             select table_kind from public.workforce_tax_tables where id = p_tax_table_id
           )
        )'
  );

  definition := replace(
    definition,
    '((public.current_profile_has_permission(''rh.tributos.manage'') and public.current_profile_has_permission(''rh.tributos.view'')) or public.current_profile_has_permission(''rh.costs.manage''))',
    '(
      public.current_profile_has_permission(''rh.costs.manage'')
      or (
        exists (
          select 1 from public.workforce_tax_tables
           where id = p_tax_table_id and table_kind = ''ENCARGOS''
        )
        and public.current_profile_has_permission(''rh.encargos.manage'')
        and public.current_profile_has_permission(''rh.encargos.view'')
      )
      or (
        exists (
          select 1 from public.workforce_tax_tables
           where id = p_tax_table_id and table_kind = ''PROVISOES''
        )
        and public.current_profile_has_permission(''rh.provisoes.manage'')
        and public.current_profile_has_permission(''rh.provisoes.view'')
      )
      or (
        public.current_profile_has_permission(''rh.tributos.manage'')
        and public.current_profile_has_permission(''rh.tributos.view'')
      )
    )'
  );
  execute definition;
end
$migration$;

drop function if exists public.save_workforce_location_cost_tables(uuid, uuid, uuid, date);
create or replace function public.save_workforce_location_cost_tables(
  p_location_id uuid,
  p_charge_table_id uuid,
  p_provision_table_id uuid,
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
     or not public.current_profile_has_permission('rh.subobras.manage')
     or not public.current_profile_has_permission('rh.subobras.view')
     or not (
       (
         public.current_profile_has_permission('rh.encargos.manage')
         and public.current_profile_has_permission('rh.encargos.view')
         and public.current_profile_has_permission('rh.provisoes.manage')
         and public.current_profile_has_permission('rh.provisoes.view')
       )
       or (
         public.current_profile_has_permission('rh.tributos.manage')
         and public.current_profile_has_permission('rh.tributos.view')
       )
       or public.current_profile_has_permission('rh.costs.manage')
     )
     or not public.current_profile_has_permission('rh.beneficios.manage')
     or not public.current_profile_has_permission('rh.beneficios.view') then
    raise exception 'Sem permissão para alterar as tabelas de custos da sub-obra.';
  end if;
  if p_valid_from is null then
    raise exception 'Informe a data de vigência.';
  end if;
  if not exists (
    select 1 from public.workforce_tax_tables
     where id = p_charge_table_id and table_kind = 'ENCARGOS' and active
  ) then
    raise exception 'Selecione uma tabela ativa de Encargos.';
  end if;
  if not exists (
    select 1 from public.workforce_tax_tables
     where id = p_provision_table_id and table_kind = 'PROVISOES' and active
  ) then
    raise exception 'Selecione uma tabela ativa de Provisões.';
  end if;
  if not exists (
    select 1 from public.workforce_benefit_tables
     where id = p_benefit_table_id and active
  ) then
    raise exception 'Selecione uma tabela de benefícios ativa.';
  end if;

  perform public.save_workforce_tax_table_locations(
    p_charge_table_id, array[p_location_id], p_valid_from, null, false
  );
  perform public.save_workforce_tax_table_locations(
    p_provision_table_id, array[p_location_id], p_valid_from, null, false
  );
  perform public.save_workforce_benefit_table_locations(
    p_benefit_table_id, array[p_location_id], p_valid_from, null, false
  );
end;
$$;

revoke all on function public.save_workforce_location_cost_tables(uuid, uuid, uuid, uuid, date)
  from public, anon;
grant execute on function public.save_workforce_location_cost_tables(uuid, uuid, uuid, uuid, date)
  to authenticated;

drop function if exists public.save_workforce_tax_table_with_rates(uuid, text, text, jsonb);

create or replace function public.save_workforce_tax_table_with_rates(
  p_table_kind text,
  p_table_id uuid,
  p_name text,
  p_description text,
  p_rates jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_table_id uuid;
  v_formula record;
  v_value numeric;
  v_manage_permission text;
  v_view_permission text;
begin
  if p_table_kind is null or p_table_kind not in ('ENCARGOS', 'PROVISOES') then
    raise exception 'Tipo de tabela inválido.';
  end if;
  v_manage_permission := case p_table_kind
    when 'ENCARGOS' then 'rh.encargos.manage'
    else 'rh.provisoes.manage'
  end;
  v_view_permission := case p_table_kind
    when 'ENCARGOS' then 'rh.encargos.view'
    else 'rh.provisoes.view'
  end;
  if not public.current_profile_is_internal()
     or not (
       (
         public.current_profile_has_permission(v_manage_permission)
         and public.current_profile_has_permission(v_view_permission)
       )
       or (
         public.current_profile_has_permission('rh.tributos.manage')
         and public.current_profile_has_permission('rh.tributos.view')
       )
       or public.current_profile_has_permission('rh.costs.manage')
     ) then
    raise exception 'Sem permissão para gerenciar esta tabela.';
  end if;
  if btrim(coalesce(p_name, '')) = '' then
    raise exception 'Informe o nome da tabela.';
  end if;
  if jsonb_typeof(p_rates) <> 'object' then
    raise exception 'Informe os percentuais da tabela.';
  end if;

  if p_table_id is null then
    insert into public.workforce_tax_tables (
      table_kind, name, description, created_by, updated_by
    ) values (
      p_table_kind,
      btrim(p_name),
      nullif(btrim(coalesce(p_description, '')), ''),
      auth.uid(),
      auth.uid()
    )
    returning id into v_table_id;
  else
    update public.workforce_tax_tables
       set name = btrim(p_name),
           description = nullif(btrim(coalesce(p_description, '')), ''),
           updated_by = auth.uid()
     where id = p_table_id
       and table_kind = p_table_kind
    returning id into v_table_id;
    if v_table_id is null then
      raise exception 'A tabela não foi encontrada no cadastro selecionado.';
    end if;
  end if;

  for v_formula in
    select *
      from (values
        ('ENCARGOS', 'CPP', 'CPP', 'INSS Patronal (CPP)', '{}'::text[], 'CONTRIBUICAO_PATRONAL'),
        ('ENCARGOS', 'RAT', 'RAT', 'RAT / GILRAT Ajustado (FAP)', '{}'::text[], 'CONTRIBUICAO_PATRONAL'),
        ('ENCARGOS', 'TERCEIROS', 'TERCEIROS', 'Terceiros (Sistema S)', '{}'::text[], 'CONTRIBUICAO_PATRONAL'),
        ('ENCARGOS', 'FGTS', 'FGTS', 'FGTS Mensal', '{}'::text[], 'FGTS'),
        ('PROVISOES', 'PROV_13', 'PROV_13', '13º Salário (Provisão)', '{}'::text[], 'PROVISOES_13_FERIAS'),
        ('PROVISOES', 'PROV_FERIAS', 'PROV_FERIAS', 'Férias (Provisão)', '{}'::text[], 'PROVISOES_13_FERIAS'),
        ('PROVISOES', 'PROV_1_3', 'PROV_1_3', '1/3 Constitucional de Férias', '{}'::text[], 'PROVISOES_13_FERIAS'),
        ('PROVISOES', 'INSS_PROV', 'INSS_PROV', 'INSS Patronal s/ 13º e Férias', ARRAY['PROVISOES_13_FERIAS', 'CONTRIBUICAO_PATRONAL'], null),
        ('PROVISOES', 'FGTS_PROV', 'FGTS_PROV', 'FGTS s/ 13º e Férias', ARRAY['PROVISOES_13_FERIAS', 'FGTS'], null),
        ('PROVISOES', 'AVISO_PREVIO', 'AVISO_PREVIO', 'Aviso Prévio Indenizado (Prov.)', '{}'::text[], 'AVISO_PREVIO'),
        ('PROVISOES', 'FGTS_AVISO', 'FGTS_AVISO', 'FGTS s/ Aviso Prévio Ind.', ARRAY['AVISO_PREVIO', 'FGTS'], null),
        ('PROVISOES', 'MULTA_FGTS', 'MULTA_FGTS', 'Multa Rescisória 40% FGTS', ARRAY['FGTS'], null),
        ('PROVISOES', 'MULTA_FGTS', 'MULTA_FGTS_PROV', 'Multa Rescisória 40% FGTS s/ 13º e Férias', ARRAY['FGTS', 'PROVISOES_13_FERIAS'], null)
      ) as formula(table_kind, rate_key, code, name, base_groups, calc_group)
     where formula.table_kind = p_table_kind
  loop
    if jsonb_typeof(p_rates -> v_formula.rate_key) <> 'number' then
      raise exception 'Informe um percentual numérico para %.', v_formula.name;
    end if;
    v_value := (p_rates ->> v_formula.rate_key)::numeric;
    if v_value < 0 or v_value > 1000000 then
      raise exception 'O percentual de % está fora do limite permitido.', v_formula.name;
    end if;

    insert into public.workforce_tax_table_items (
      tax_table_id, code, name, value_type, value, base_groups, calc_group,
      valid_from, valid_to, active, created_by, updated_by
    ) values (
      v_table_id, v_formula.code, v_formula.name, 'PERCENTUAL', v_value,
      v_formula.base_groups, v_formula.calc_group, current_date, null, true, auth.uid(), auth.uid()
    )
    on conflict (tax_table_id, (lower(btrim(code)))) do update
      set name = excluded.name,
          value_type = excluded.value_type,
          value = excluded.value,
          base_groups = excluded.base_groups,
          calc_group = excluded.calc_group,
          valid_from = excluded.valid_from,
          valid_to = null,
          active = true,
          updated_by = excluded.updated_by;
  end loop;

  return v_table_id;
end;
$$;

revoke all on function public.save_workforce_tax_table_with_rates(text, uuid, text, text, jsonb)
  from public, anon;
grant execute on function public.save_workforce_tax_table_with_rates(text, uuid, text, text, jsonb)
  to authenticated;

drop function if exists public.delete_workforce_tax_table(uuid);
create or replace function public.delete_workforce_tax_table(
  p_table_id uuid,
  p_table_kind text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_table_kind text;
  v_manage_permission text;
  v_view_permission text;
begin
  if p_table_kind is null or p_table_kind not in ('ENCARGOS', 'PROVISOES') then
    raise exception 'Tipo de tabela inválido.';
  end if;
  v_manage_permission := case p_table_kind
    when 'ENCARGOS' then 'rh.encargos.manage'
    else 'rh.provisoes.manage'
  end;
  v_view_permission := case p_table_kind
    when 'ENCARGOS' then 'rh.encargos.view'
    else 'rh.provisoes.view'
  end;
  if not public.current_profile_is_internal()
     or not (
       (
         public.current_profile_has_permission(v_manage_permission)
         and public.current_profile_has_permission(v_view_permission)
       )
       or (
         public.current_profile_has_permission('rh.tributos.manage')
         and public.current_profile_has_permission('rh.tributos.view')
       )
       or public.current_profile_has_permission('rh.costs.manage')
     ) then
    raise exception 'Sem permissão para excluir tabelas deste cadastro.';
  end if;

  select table_kind into v_table_kind
    from public.workforce_tax_tables
   where id = p_table_id
   for update;
  if not found or v_table_kind is distinct from p_table_kind then
    raise exception 'A tabela não foi encontrada no cadastro selecionado.';
  end if;

  if exists (
    select 1
      from public.workforce_tax_table_assignments
     where tax_table_id = p_table_id
       and location_id is not null
       and (valid_to is null or valid_to >= current_date)
  ) then
    raise exception
      'Não é possível excluir esta tabela porque há sub-obras vinculadas no período atual ou futuro. Remova os vínculos e tente novamente.';
  end if;

  -- Os vínculos históricos não bloqueiam a exclusão: sem a tabela não existe
  -- cadastro ao qual preservar esse histórico, então eles são removidos aqui.
  delete from public.workforce_tax_table_assignments where tax_table_id = p_table_id;
  delete from public.workforce_tax_table_items where tax_table_id = p_table_id;
  delete from public.workforce_tax_tables where id = p_table_id;
end;
$$;

revoke all on function public.delete_workforce_tax_table(uuid, text) from public, anon;
grant execute on function public.delete_workforce_tax_table(uuid, text) to authenticated;

-- Novas permissões independentes; usuários já autorizados no menu antigo
-- recebem acesso equivalente nos dois novos menus.
insert into public.access_profile_permissions (access_profile_id, permission_key)
select access.id, permission.permission_key
  from public.access_profiles access
  join (
    values
      ('ADMIN', 'rh.encargos.view'),
      ('ADMIN', 'rh.encargos.manage'),
      ('ADMIN', 'rh.provisoes.view'),
      ('ADMIN', 'rh.provisoes.manage'),
      ('GESTOR', 'rh.encargos.view'),
      ('GESTOR', 'rh.encargos.manage'),
      ('GESTOR', 'rh.provisoes.view'),
      ('GESTOR', 'rh.provisoes.manage')
  ) as permission(role_key, permission_key) on permission.role_key = access.role_key
on conflict (access_profile_id, permission_key) do nothing;

with old_access as (
  select profile.id,
         coalesce(
           (select override.allowed
              from public.user_permission_overrides override
             where override.profile_id = profile.id
               and override.permission_key = 'rh.tributos.view'),
           exists (
             select 1 from public.access_profile_permissions permission
              where permission.access_profile_id = profile.access_profile_id
                and permission.permission_key = 'rh.tributos.view'
           ),
           false
         ) as can_view,
         coalesce(
           (select override.allowed
              from public.user_permission_overrides override
             where override.profile_id = profile.id
               and override.permission_key = 'rh.tributos.manage'),
           exists (
             select 1 from public.access_profile_permissions permission
              where permission.access_profile_id = profile.access_profile_id
                and permission.permission_key = 'rh.tributos.manage'
           ),
           false
         ) as can_manage
    from public.profiles profile
   where profile.role <> 'ADMIN'
), desired as (
  select id, 'rh.encargos.view'::text as permission_key, can_view as allowed from old_access
  union all
  select id, 'rh.encargos.manage', can_manage from old_access
  union all
  select id, 'rh.provisoes.view', can_view from old_access
  union all
  select id, 'rh.provisoes.manage', can_manage from old_access
)
insert into public.user_permission_overrides (profile_id, permission_key, allowed)
select desired.id, desired.permission_key, desired.allowed
  from desired
  join public.profiles profile on profile.id = desired.id
 where desired.allowed is distinct from exists (
   select 1
     from public.access_profile_permissions permission
    where permission.access_profile_id = profile.access_profile_id
      and permission.permission_key = desired.permission_key
 )
on conflict (profile_id, permission_key)
do update set allowed = excluded.allowed;

-- Acesso de leitura filtrado por tipo de cadastro. A DRE continua podendo
-- consultar ambos os tipos, sem abrir os dados para os menus do RH.
drop policy if exists workforce_tax_tables_allocation_nodes_select
  on public.employee_allocation_nodes;
create policy workforce_tax_tables_allocation_nodes_select
  on public.employee_allocation_nodes
  for select to authenticated
  using (
    node_type in ('CLIENT', 'LOCATION')
    and (
      public.current_profile_has_permission('rh.encargos.view')
      or public.current_profile_has_permission('rh.encargos.manage')
      or public.current_profile_has_permission('rh.provisoes.view')
      or public.current_profile_has_permission('rh.provisoes.manage')
    )
  );

drop policy if exists workforce_tax_tables_select on public.workforce_tax_tables;
create policy workforce_tax_tables_select on public.workforce_tax_tables
  for select to authenticated
  using (
    (
      public.current_profile_has_permission('gerencial.dre_costs.view')
      and not public.current_profile_is_external()
    )
    or public.current_profile_has_permission('rh.costs.view')
    or public.current_profile_has_permission('rh.costs.manage')
    or public.current_profile_has_permission('rh.tributos.view')
    or public.current_profile_has_permission('rh.tributos.manage')
    or (
      table_kind = 'ENCARGOS'
      and (
        public.current_profile_has_permission('rh.encargos.view')
        or public.current_profile_has_permission('rh.encargos.manage')
      )
    )
    or (
      table_kind = 'PROVISOES'
      and (
        public.current_profile_has_permission('rh.provisoes.view')
        or public.current_profile_has_permission('rh.provisoes.manage')
      )
    )
  );

drop policy if exists workforce_tax_tables_write on public.workforce_tax_tables;
create policy workforce_tax_tables_write on public.workforce_tax_tables
  for all to authenticated
  using (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      table_kind = 'ENCARGOS'
      and public.current_profile_has_permission('rh.encargos.manage')
      and public.current_profile_has_permission('rh.encargos.view')
    )
    or (
      table_kind = 'PROVISOES'
      and public.current_profile_has_permission('rh.provisoes.manage')
      and public.current_profile_has_permission('rh.provisoes.view')
    )
    or (
      public.current_profile_has_permission('rh.tributos.manage')
      and public.current_profile_has_permission('rh.tributos.view')
    )
  )
  with check (
    public.current_profile_has_permission('rh.costs.manage')
    or (
      table_kind = 'ENCARGOS'
      and public.current_profile_has_permission('rh.encargos.manage')
      and public.current_profile_has_permission('rh.encargos.view')
    )
    or (
      table_kind = 'PROVISOES'
      and public.current_profile_has_permission('rh.provisoes.manage')
      and public.current_profile_has_permission('rh.provisoes.view')
    )
    or (
      public.current_profile_has_permission('rh.tributos.manage')
      and public.current_profile_has_permission('rh.tributos.view')
    )
  );

drop policy if exists workforce_tax_table_items_select on public.workforce_tax_table_items;
create policy workforce_tax_table_items_select on public.workforce_tax_table_items
  for select to authenticated
  using (
    exists (
      select 1
        from public.workforce_tax_tables table_row
       where table_row.id = tax_table_id
         and (
           public.current_profile_has_permission('gerencial.dre_costs.view')
           or public.current_profile_has_permission('rh.costs.view')
           or public.current_profile_has_permission('rh.costs.manage')
           or public.current_profile_has_permission('rh.tributos.view')
           or public.current_profile_has_permission('rh.tributos.manage')
           or (
             table_row.table_kind = 'ENCARGOS'
             and (
               public.current_profile_has_permission('rh.encargos.view')
               or public.current_profile_has_permission('rh.encargos.manage')
             )
           )
           or (
             table_row.table_kind = 'PROVISOES'
             and (
               public.current_profile_has_permission('rh.provisoes.view')
               or public.current_profile_has_permission('rh.provisoes.manage')
             )
           )
         )
    )
  );

drop policy if exists workforce_tax_table_items_write on public.workforce_tax_table_items;
create policy workforce_tax_table_items_write on public.workforce_tax_table_items
  for all to authenticated
  using (
    exists (
      select 1 from public.workforce_tax_tables table_row
       where table_row.id = tax_table_id
         and (
           public.current_profile_has_permission('rh.costs.manage')
           or (
             table_row.table_kind = 'ENCARGOS'
             and public.current_profile_has_permission('rh.encargos.manage')
             and public.current_profile_has_permission('rh.encargos.view')
           )
           or (
             table_row.table_kind = 'PROVISOES'
             and public.current_profile_has_permission('rh.provisoes.manage')
             and public.current_profile_has_permission('rh.provisoes.view')
           )
           or (
             public.current_profile_has_permission('rh.tributos.manage')
             and public.current_profile_has_permission('rh.tributos.view')
           )
         )
    )
  )
  with check (
    exists (
      select 1 from public.workforce_tax_tables table_row
       where table_row.id = tax_table_id
         and (
           public.current_profile_has_permission('rh.costs.manage')
           or (
             table_row.table_kind = 'ENCARGOS'
             and public.current_profile_has_permission('rh.encargos.manage')
             and public.current_profile_has_permission('rh.encargos.view')
           )
           or (
             table_row.table_kind = 'PROVISOES'
             and public.current_profile_has_permission('rh.provisoes.manage')
             and public.current_profile_has_permission('rh.provisoes.view')
           )
           or (
             public.current_profile_has_permission('rh.tributos.manage')
             and public.current_profile_has_permission('rh.tributos.view')
           )
         )
    )
  );

drop policy if exists workforce_tax_table_assignments_select
  on public.workforce_tax_table_assignments;
create policy workforce_tax_table_assignments_select
  on public.workforce_tax_table_assignments
  for select to authenticated
  using (
    exists (
      select 1 from public.workforce_tax_tables table_row
       where table_row.id = tax_table_id
         and (
           public.current_profile_has_permission('gerencial.dre_costs.view')
           or public.current_profile_has_permission('rh.costs.view')
           or public.current_profile_has_permission('rh.costs.manage')
           or public.current_profile_has_permission('rh.tributos.view')
           or public.current_profile_has_permission('rh.tributos.manage')
           or (
             table_row.table_kind = 'ENCARGOS'
             and (
               public.current_profile_has_permission('rh.encargos.view')
               or public.current_profile_has_permission('rh.encargos.manage')
             )
           )
           or (
             table_row.table_kind = 'PROVISOES'
             and (
               public.current_profile_has_permission('rh.provisoes.view')
               or public.current_profile_has_permission('rh.provisoes.manage')
             )
           )
         )
    )
  );

drop policy if exists workforce_tax_table_assignments_write
  on public.workforce_tax_table_assignments;
create policy workforce_tax_table_assignments_write
  on public.workforce_tax_table_assignments
  for all to authenticated
  using (
    exists (
      select 1 from public.workforce_tax_tables table_row
       where table_row.id = tax_table_id
         and (
           public.current_profile_has_permission('rh.costs.manage')
           or (
             table_row.table_kind = 'ENCARGOS'
             and public.current_profile_has_permission('rh.encargos.manage')
             and public.current_profile_has_permission('rh.encargos.view')
           )
           or (
             table_row.table_kind = 'PROVISOES'
             and public.current_profile_has_permission('rh.provisoes.manage')
             and public.current_profile_has_permission('rh.provisoes.view')
           )
           or (
             public.current_profile_has_permission('rh.tributos.manage')
             and public.current_profile_has_permission('rh.tributos.view')
           )
         )
    )
  )
  with check (
    exists (
      select 1 from public.workforce_tax_tables table_row
       where table_row.id = tax_table_id
         and (
           public.current_profile_has_permission('rh.costs.manage')
           or (
             table_row.table_kind = 'ENCARGOS'
             and public.current_profile_has_permission('rh.encargos.manage')
             and public.current_profile_has_permission('rh.encargos.view')
           )
           or (
             table_row.table_kind = 'PROVISOES'
             and public.current_profile_has_permission('rh.provisoes.manage')
             and public.current_profile_has_permission('rh.provisoes.view')
           )
           or (
             public.current_profile_has_permission('rh.tributos.manage')
             and public.current_profile_has_permission('rh.tributos.view')
           )
         )
    )
  );

commit;
