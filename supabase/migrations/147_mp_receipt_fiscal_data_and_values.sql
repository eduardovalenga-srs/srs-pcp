-- Dados fiscais da NF de entrada e valor total informado por linha recebida.

alter table public.mp_receipts
  add column if not exists series text,
  add column if not exists operation_nature text,
  add column if not exists cfop text,
  add column if not exists ncm text,
  add column if not exists cst text,
  add column if not exists cfop_return text,
  add column if not exists cfop_billing text,
  add column if not exists access_key text;

alter table public.mp_receipts
  add constraint mp_receipts_access_key_format
  check (access_key is null or access_key ~ '^[0-9]{44}$');

alter table public.mp_receipt_materials
  add column if not exists line_value numeric(14, 2)
  check (line_value is null or line_value >= 0);

alter table public.mp_receipt_free_items
  add column if not exists line_value numeric(14, 2)
  check (line_value is null or line_value >= 0);

grant update (
  series, operation_nature, cfop, ncm, cst, cfop_return, cfop_billing, access_key
) on table public.mp_receipts to authenticated;

grant update (line_value) on table public.mp_receipt_materials to authenticated;
grant update (line_value) on table public.mp_receipt_free_items to authenticated;

drop policy if exists "mp_receipt_materials_update" on public.mp_receipt_materials;
create policy "mp_receipt_materials_update" on public.mp_receipt_materials
  for update to authenticated
  using (public.has_role(array ['ADMIN', 'GESTOR', 'OPERADOR_F1']))
  with check (public.has_role(array ['ADMIN', 'GESTOR', 'OPERADOR_F1']));

drop policy if exists "mp_receipt_free_items_update" on public.mp_receipt_free_items;
create policy "mp_receipt_free_items_update" on public.mp_receipt_free_items
  for update to authenticated
  using (public.has_role(array ['ADMIN', 'GESTOR', 'OPERADOR_F1']))
  with check (public.has_role(array ['ADMIN', 'GESTOR', 'OPERADOR_F1']));

-- Mantém a implementação otimizada da migração 116 como núcleo transacional;
-- os wrappers abaixo estendem os dados do cabeçalho e das linhas sem recalcular
-- o plano da OF nem alterar o espelho do recebimento.
alter function public.save_mp_receipt(uuid, text, date, text, jsonb, jsonb)
  rename to save_mp_receipt_base_116;
alter function public.update_mp_receipt(uuid, text, date, text, jsonb, jsonb)
  rename to update_mp_receipt_base_116;

create or replace function public.save_mp_receipt(
  p_order_id uuid,
  p_entry_number text,
  p_entry_date date,
  p_notes text,
  p_materials jsonb,
  p_free_items jsonb default '[]'::jsonb,
  p_header jsonb default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_result jsonb;
  v_id uuid;
  v_line jsonb;
  v_line_value numeric;
begin
  v_result := public.save_mp_receipt_base_116(
    p_order_id, p_entry_number, p_entry_date, p_notes, p_materials, p_free_items
  );
  v_id := (v_result ->> 'id')::uuid;

  if p_header is not null then
    update public.mp_receipts
       set series = nullif(btrim(coalesce(p_header ->> 'series', '')), ''),
           operation_nature = nullif(btrim(coalesce(p_header ->> 'operationNature', '')), ''),
           cfop = nullif(btrim(coalesce(p_header ->> 'cfop', '')), ''),
           ncm = nullif(btrim(coalesce(p_header ->> 'ncm', '')), ''),
           cst = nullif(btrim(coalesce(p_header ->> 'cst', '')), ''),
           cfop_return = nullif(btrim(coalesce(p_header ->> 'cfopReturn', '')), ''),
           cfop_billing = nullif(btrim(coalesce(p_header ->> 'cfopBilling', '')), ''),
           access_key = nullif(btrim(coalesce(p_header ->> 'accessKey', '')), '')
     where id = v_id;
  end if;

  for v_line in select value from jsonb_array_elements(coalesce(p_materials, '[]'::jsonb))
  loop
    v_line_value := nullif(v_line ->> 'lineValue', '')::numeric;
    update public.mp_receipt_materials
       set line_value = v_line_value
     where mp_receipt_id = v_id
       and material_key = nullif(btrim(coalesce(v_line ->> 'materialKey', '')), '');
  end loop;

  for v_line in select value from jsonb_array_elements(coalesce(p_free_items, '[]'::jsonb))
  loop
    v_line_value := nullif(v_line ->> 'lineValue', '')::numeric;
    update public.mp_receipt_free_items
       set line_value = v_line_value
     where mp_receipt_id = v_id
       and material_key = public.mp_material_key(
         nullif(btrim(coalesce(v_line ->> 'description', '')), ''),
         upper(nullif(btrim(coalesce(v_line ->> 'unit', '')), ''))
       );
  end loop;

  return v_result;
end;
$$;

create or replace function public.update_mp_receipt(
  p_receipt_id uuid,
  p_entry_number text,
  p_entry_date date,
  p_notes text,
  p_materials jsonb,
  p_free_items jsonb default '[]'::jsonb,
  p_header jsonb default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_result jsonb;
  v_line jsonb;
  v_line_value numeric;
begin
  v_result := public.update_mp_receipt_base_116(
    p_receipt_id, p_entry_number, p_entry_date, p_notes, p_materials, p_free_items
  );

  if p_header is not null then
    update public.mp_receipts
       set series = nullif(btrim(coalesce(p_header ->> 'series', '')), ''),
           operation_nature = nullif(btrim(coalesce(p_header ->> 'operationNature', '')), ''),
           cfop = nullif(btrim(coalesce(p_header ->> 'cfop', '')), ''),
           ncm = nullif(btrim(coalesce(p_header ->> 'ncm', '')), ''),
           cst = nullif(btrim(coalesce(p_header ->> 'cst', '')), ''),
           cfop_return = nullif(btrim(coalesce(p_header ->> 'cfopReturn', '')), ''),
           cfop_billing = nullif(btrim(coalesce(p_header ->> 'cfopBilling', '')), ''),
           access_key = nullif(btrim(coalesce(p_header ->> 'accessKey', '')), '')
     where id = p_receipt_id;
  end if;

  for v_line in select value from jsonb_array_elements(coalesce(p_materials, '[]'::jsonb))
  loop
    v_line_value := nullif(v_line ->> 'lineValue', '')::numeric;
    update public.mp_receipt_materials
       set line_value = v_line_value
     where mp_receipt_id = p_receipt_id
       and material_key = nullif(btrim(coalesce(v_line ->> 'materialKey', '')), '');
  end loop;

  for v_line in select value from jsonb_array_elements(coalesce(p_free_items, '[]'::jsonb))
  loop
    v_line_value := nullif(v_line ->> 'lineValue', '')::numeric;
    update public.mp_receipt_free_items
       set line_value = v_line_value
     where mp_receipt_id = p_receipt_id
       and material_key = public.mp_material_key(
         nullif(btrim(coalesce(v_line ->> 'description', '')), ''),
         upper(nullif(btrim(coalesce(v_line ->> 'unit', '')), ''))
       );
  end loop;

  return v_result;
end;
$$;

revoke execute on function public.save_mp_receipt(uuid, text, date, text, jsonb, jsonb, jsonb)
  from anon;
grant execute on function public.save_mp_receipt(uuid, text, date, text, jsonb, jsonb, jsonb)
  to authenticated;

revoke execute on function public.update_mp_receipt(uuid, text, date, text, jsonb, jsonb, jsonb)
  from anon;
grant execute on function public.update_mp_receipt(uuid, text, date, text, jsonb, jsonb, jsonb)
  to authenticated;
