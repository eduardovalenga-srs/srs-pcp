-- =============================================================
-- 123_tax_table_excel_rate_form.sql
-- Saves the 12 Excel-style rate fields as table items. The single FGTS
-- severance rate is used for both monthly FGTS and its 13th/vacation base.
-- =============================================================
begin;

create or replace function public.save_workforce_tax_table_with_rates(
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
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.costs.manage') then
    raise exception 'Sem permissão para gerenciar tabelas tributárias.';
  end if;
  if btrim(coalesce(p_name, '')) = '' then
    raise exception 'Informe o nome da tabela tributária.';
  end if;
  if jsonb_typeof(p_rates) <> 'object' then
    raise exception 'Informe as alíquotas da tabela tributária.';
  end if;

  if p_table_id is null then
    insert into public.workforce_tax_tables (
      name, description, created_by, updated_by
    ) values (
      btrim(p_name), nullif(btrim(coalesce(p_description, '')), ''), auth.uid(), auth.uid()
    )
    returning id into v_table_id;
  else
    update public.workforce_tax_tables
       set name = btrim(p_name),
           description = nullif(btrim(coalesce(p_description, '')), ''),
           updated_by = auth.uid()
     where id = p_table_id
    returning id into v_table_id;
    if v_table_id is null then
      raise exception 'A tabela tributária não foi encontrada.';
    end if;
  end if;

  for v_formula in
    select *
      from (values
        ('CPP', 'CPP', 'INSS Patronal (CPP)', '{}'::text[], 'CONTRIBUICAO_PATRONAL'),
        ('RAT', 'RAT', 'RAT / GILRAT Ajustado (FAP)', '{}'::text[], 'CONTRIBUICAO_PATRONAL'),
        ('TERCEIROS', 'TERCEIROS', 'Terceiros (Sistema S)', '{}'::text[], 'CONTRIBUICAO_PATRONAL'),
        ('FGTS', 'FGTS', 'FGTS Mensal', '{}'::text[], 'FGTS'),
        ('PROV_13', 'PROV_13', '13º Salário (Provisão)', '{}'::text[], 'PROVISOES_13_FERIAS'),
        ('PROV_FERIAS', 'PROV_FERIAS', 'Férias (Provisão)', '{}'::text[], 'PROVISOES_13_FERIAS'),
        ('PROV_1_3', 'PROV_1_3', '1/3 Constitucional de Férias', '{}'::text[], 'PROVISOES_13_FERIAS'),
        ('INSS_PROV', 'INSS_PROV', 'INSS Patronal s/ 13º e Férias', ARRAY['PROVISOES_13_FERIAS', 'CONTRIBUICAO_PATRONAL'], null),
        ('FGTS_PROV', 'FGTS_PROV', 'FGTS s/ 13º e Férias', ARRAY['PROVISOES_13_FERIAS', 'FGTS'], null),
        ('AVISO_PREVIO', 'AVISO_PREVIO', 'Aviso Prévio Indenizado (Prov.)', '{}'::text[], 'AVISO_PREVIO'),
        ('FGTS_AVISO', 'FGTS_AVISO', 'FGTS s/ Aviso Prévio Ind.', ARRAY['AVISO_PREVIO', 'FGTS'], null),
        ('MULTA_FGTS', 'MULTA_FGTS', 'Multa Rescisória 40% FGTS', ARRAY['FGTS'], null),
        ('MULTA_FGTS', 'MULTA_FGTS_PROV', 'Multa Rescisória 40% FGTS s/ 13º e Férias', ARRAY['FGTS', 'PROVISOES_13_FERIAS'], null)
      ) as formula(rate_key, code, name, base_groups, calc_group)
  loop
    if jsonb_typeof(p_rates -> v_formula.rate_key) <> 'number' then
      raise exception 'Informe uma alíquota numérica para %.', v_formula.name;
    end if;
    v_value := (p_rates ->> v_formula.rate_key)::numeric;
    if v_value < 0 or v_value > 1000000 then
      raise exception 'A alíquota de % está fora do limite permitido.', v_formula.name;
    end if;

    insert into public.workforce_tax_table_items (
      tax_table_id,
      code,
      name,
      value_type,
      value,
      base_groups,
      calc_group,
      valid_from,
      valid_to,
      active,
      created_by,
      updated_by
    ) values (
      v_table_id,
      v_formula.code,
      v_formula.name,
      'PERCENTUAL',
      v_value,
      v_formula.base_groups,
      v_formula.calc_group,
      current_date,
      null,
      true,
      auth.uid(),
      auth.uid()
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

revoke all on function public.save_workforce_tax_table_with_rates(uuid, text, text, jsonb)
  from public, anon;
grant execute on function public.save_workforce_tax_table_with_rates(uuid, text, text, jsonb)
  to authenticated;

commit;
