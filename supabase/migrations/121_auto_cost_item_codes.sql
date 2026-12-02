-- =============================================================
-- 121_auto_cost_item_codes.sql
-- Gera automaticamente códigos para novos componentes de custo.
-- Códigos já cadastrados e os da semente de referência não são alterados.
-- =============================================================
begin;

create sequence if not exists public.cost_items_code_seq
  as bigint
  minvalue 1
  start with 1
  increment by 1
  no cycle;

-- Continua a contagem se algum código AUTO já tiver sido inserido
-- manualmente antes da aplicação desta migration.
do $$
declare
  v_max_code bigint;
begin
  select coalesce(max(substring(code from '^AUTO-([0-9]+)$')::bigint), 0)
    into v_max_code
    from public.cost_items;

  if v_max_code > 0 then
    perform setval('public.cost_items_code_seq', v_max_code, true);
  else
    perform setval('public.cost_items_code_seq', 1, false);
  end if;
end;
$$;

create or replace function public.validate_cost_item_scope()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_client public.employee_allocation_nodes%rowtype;
  v_role public.recruitment_approved_roles%rowtype;
  v_group text;
  v_seen text[] := '{}';
begin
  if new.code is null or btrim(new.code) = '' then
    new.code := 'AUTO-' || lpad(nextval('public.cost_items_code_seq')::text, 6, '0');
  else
    new.code := upper(btrim(new.code));
  end if;

  select * into v_client
    from public.employee_allocation_nodes
   where id = new.client_id;
  if not found or v_client.node_type <> 'CLIENT' then
    raise exception 'Selecione um cliente válido para o componente de custo.';
  end if;

  if new.role_id is not null then
    select * into v_role
      from public.recruitment_approved_roles
     where id = new.role_id;
    if not found or v_role.client_id <> new.client_id then
      raise exception 'O cargo do componente de custo pertence a outro cliente.';
    end if;
  end if;

  foreach v_group in array new.base_groups loop
    if v_group not in (
      'CONTRIBUICAO_PATRONAL', 'FGTS', 'PROVISOES_13_FERIAS', 'AVISO_PREVIO'
    ) then
      raise exception 'Grupo de base inválido: %.', v_group;
    end if;
    if v_group = any (v_seen) then
      raise exception 'O grupo % foi informado mais de uma vez na base.', v_group;
    end if;
    v_seen := array_append(v_seen, v_group);
  end loop;

  if new.calc_group is not null and new.calc_group not in (
    'CONTRIBUICAO_PATRONAL', 'FGTS', 'PROVISOES_13_FERIAS', 'AVISO_PREVIO'
  ) then
    raise exception 'Grupo de cálculo inválido: %.', new.calc_group;
  end if;

  return new;
end;
$$;

grant usage, select on sequence public.cost_items_code_seq to authenticated;

commit;
