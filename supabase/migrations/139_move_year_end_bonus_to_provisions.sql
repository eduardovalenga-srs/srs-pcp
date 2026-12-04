-- Move the year-end bonus from benefits into provisions as a fixed monthly
-- amount. Split shared provision tables when linked sub-works have different
-- bonus amounts so each existing value remains intact.
begin;

create temporary table workforce_provision_abono_assignment_map
on commit drop
as
select assignment.id as assignment_id,
       assignment.tax_table_id as source_table_id,
       assignment.location_id,
       coalesce(benefit.abono_final_ano, 0)::numeric(14, 2) as abono_amount
  from public.workforce_tax_table_assignments assignment
  join public.workforce_tax_tables provision_table
    on provision_table.id = assignment.tax_table_id
   and provision_table.table_kind = 'PROVISOES'
  left join lateral (
    select benefit_table.abono_final_ano
      from public.workforce_benefit_table_assignments benefit_assignment
      join public.workforce_benefit_tables benefit_table
        on benefit_table.id = benefit_assignment.benefit_table_id
     where assignment.location_id is not null
       and benefit_assignment.location_id = assignment.location_id
       and benefit_assignment.valid_from <= greatest(assignment.valid_from, current_date)
       and coalesce(benefit_assignment.valid_to, 'infinity'::date)
           >= greatest(assignment.valid_from, current_date)
     order by benefit_assignment.valid_from desc
     limit 1
  ) benefit on true
 where assignment.location_id is not null
   and coalesce(assignment.valid_to, 'infinity'::date) >= current_date;

create temporary table workforce_provision_abono_split_map
on commit drop
as
with grouped_amounts as (
  select provision_table.id as source_table_id,
         coalesce(assignment_map.abono_amount, 0)::numeric(14, 2) as abono_amount
    from public.workforce_tax_tables provision_table
    left join workforce_provision_abono_assignment_map assignment_map
      on assignment_map.source_table_id = provision_table.id
   where provision_table.table_kind = 'PROVISOES'
   group by provision_table.id, coalesce(assignment_map.abono_amount, 0)
), ranked_amounts as (
  select source_table_id,
         abono_amount,
         row_number() over (
           partition by source_table_id
           order by abono_amount
         ) as amount_rank
    from grouped_amounts
)
select source_table_id,
       abono_amount,
       case when amount_rank = 1 then source_table_id else gen_random_uuid() end as destination_table_id
  from ranked_amounts;

insert into public.workforce_tax_tables (
  id, table_kind, name, description, active, created_at, updated_at, created_by, updated_by
)
select split.destination_table_id,
       'PROVISOES',
       left(source.name, 85) || ' — Abono ' ||
         replace(to_char(split.abono_amount, 'FM999999990.00'), '.', ','),
       source.description,
       source.active,
       source.created_at,
       source.updated_at,
       source.created_by,
       source.updated_by
  from workforce_provision_abono_split_map split
  join public.workforce_tax_tables source on source.id = split.source_table_id
 where split.destination_table_id <> split.source_table_id;

insert into public.workforce_tax_table_items (
  id, tax_table_id, code, name, description, value_type, value, base_groups, calc_group,
  valid_from, valid_to, active, created_at, updated_at, created_by, updated_by
)
select gen_random_uuid(),
       split.destination_table_id,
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
  from workforce_provision_abono_split_map split
  join public.workforce_tax_table_items item on item.tax_table_id = split.source_table_id
 where split.destination_table_id <> split.source_table_id;

update public.workforce_tax_table_assignments assignment
   set tax_table_id = split.destination_table_id
  from workforce_provision_abono_assignment_map assignment_map
  join workforce_provision_abono_split_map split
    on split.source_table_id = assignment_map.source_table_id
   and split.abono_amount = assignment_map.abono_amount
 where assignment.id = assignment_map.assignment_id
   and split.destination_table_id <> split.source_table_id;

insert into public.workforce_tax_table_items (
  tax_table_id, code, name, value_type, value, base_groups, calc_group,
  valid_from, valid_to, active, created_by, updated_by
)
select split.destination_table_id,
       'ABONO_FINAL_ANO',
       'Abono Final de Ano (Provisão)',
       'FIXO',
       split.abono_amount,
       '{}'::text[],
       null,
       current_date,
       null,
       true,
       auth.uid(),
       auth.uid()
  from workforce_provision_abono_split_map split
on conflict (tax_table_id, (lower(btrim(code)))) do update
  set name = excluded.name,
      value_type = 'FIXO',
      value = excluded.value,
      base_groups = '{}'::text[],
      calc_group = null,
      valid_from = excluded.valid_from,
      valid_to = null,
      active = true,
      updated_by = excluded.updated_by;

-- Save the fixed bonus atomically with the other provision rates.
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
    if jsonb_typeof(p_rates -> v_formula.rate_key) is distinct from 'number' then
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

  if p_table_kind = 'PROVISOES' then
    if jsonb_typeof(p_rates -> 'ABONO_FINAL_ANO') is distinct from 'number' then
      raise exception 'Informe um valor numérico para Abono Final de Ano.';
    end if;
    v_value := (p_rates ->> 'ABONO_FINAL_ANO')::numeric;
    if v_value < 0 or v_value > 1000000 then
      raise exception 'O valor do Abono Final de Ano está fora do limite permitido.';
    end if;

    insert into public.workforce_tax_table_items (
      tax_table_id, code, name, value_type, value, base_groups, calc_group,
      valid_from, valid_to, active, created_by, updated_by
    ) values (
      v_table_id, 'ABONO_FINAL_ANO', 'Abono Final de Ano (Provisão)',
      'FIXO', v_value, '{}'::text[], null, current_date, null, true, auth.uid(), auth.uid()
    )
    on conflict (tax_table_id, (lower(btrim(code)))) do update
      set name = excluded.name,
          value_type = 'FIXO',
          value = excluded.value,
          base_groups = '{}'::text[],
          calc_group = null,
          valid_from = excluded.valid_from,
          valid_to = null,
          active = true,
          updated_by = excluded.updated_by;
  end if;

  return v_table_id;
end;
$$;

revoke all on function public.save_workforce_tax_table_with_rates(text, uuid, text, text, jsonb)
  from public, anon;
grant execute on function public.save_workforce_tax_table_with_rates(text, uuid, text, text, jsonb)
  to authenticated;

-- Benefit tables no longer include the fixed year-end bonus field.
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
     or not (
       (
         public.current_profile_has_permission('rh.beneficios.manage')
         and public.current_profile_has_permission('rh.beneficios.view')
       )
       or public.current_profile_has_permission('rh.costs.manage')
     ) then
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
      ('OUTROS_BENEFICIOS', 'outros_beneficios')
    ) as benefit_fields(benefit_key, column_name)
  loop
    if jsonb_typeof(p_benefits -> v_key) is distinct from 'number' then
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

alter table public.workforce_benefit_tables
  drop constraint if exists workforce_benefit_tables_values_non_negative;
alter table public.workforce_benefit_tables
  drop column if exists abono_final_ano;

commit;
