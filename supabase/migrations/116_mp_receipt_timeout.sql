-- -------------------------------------------------------------
-- 116) Recebimento de MP sem timeout (statement_timeout / 57014)
--
-- O log de produção mostrou a RPC `save_mp_receipt` cancelada por
-- `statement_timeout` (SQLSTATE 57014). O trabalho interno crescia
-- de forma desnecessária com o tamanho da OF:
--
--   1. `mp_order_material_plan(p_order_id)` era reconstruído PARA
--      CADA material da nota (até 500 vezes) só para validar se a
--      matéria-prima pertence à OF — o mesmo defeito existia em
--      `update_mp_receipt`;
--   2. `mp_order_material_plan` tinha subconsultas correlacionadas
--      por item (parent_code e group_seq), custo quadrático;
--   3. `mp_receipt_sync_order` reconstruía o plano mais duas vezes
--      (alocação e datas efetivas) e aplicava o espelho item a item,
--      com um SELECT + UPDATE/INSERT por item.
--
-- Correções (sem mudar contrato, regras ou mensagens):
--   * plano de material em UMA passada (group_seq por agregação);
--   * save/update validam todos os materiais com o plano carregado
--     uma única vez (mapa de chaves em jsonb);
--   * o espelho da OF é recalculado com o plano carregado uma vez,
--     aplicado em lote (INSERT/UPDATE por fase) e serializado por
--     OF com advisory lock transacional — duas notas concorrentes
--     na mesma OF não calculam o espelho sobre snapshots
--     diferentes.
--
-- A ordem das fases do espelho continua a da 059: primeiro os
-- itens elegíveis (espelho do material) e depois os pais (agregado
-- dos filhos), que sobrescrevem o próprio item. Assim um item de
-- nível intermediário (tem pai e filhos) mantém exatamente o mesmo
-- estado e o mesmo histórico de eventos.
-- -------------------------------------------------------------

-- -------------------------------------------------------------
-- 1) Plano de material da OF — mesma saída, uma passada.
--
--    `group_seq` era um `min(seq)` correlacionado por item; vira
--    uma agregação única por grupo (id do pai ou o próprio item).
--    `parent_code` vira LEFT JOIN (era subconsulta por item).
--    A ordenação de `fill_seq` é a MESMA da 075/059 — é ela que
--    define a cobertura sequencial dos itens.
-- -------------------------------------------------------------
create or replace function public.mp_order_material_plan(p_order_id uuid)
returns table (
  order_item_id uuid,
  material_key text,
  description text,
  unit text,
  need_kg numeric,
  fill_seq bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with group_seqs as (
    select coalesce(oi.parent_order_item_id, oi.id) as group_id,
           min(oi.seq) as group_seq
      from public.order_items oi
     where oi.order_id = p_order_id
     group by 1
  ),
  eligible as (
    select oi.id,
           oi.description,
           oi.parent_item,
           oi.seq,
           oi.parent_order_item_id,
           coalesce(oi.total_weight_kg, oi.quantity * oi.unit_weight_kg) as item_weight
      from public.order_items oi
     where oi.order_id = p_order_id
       and (oi.parent_order_item_id is not null
            or not exists (
                 select 1 from public.order_items c
                  where c.parent_order_item_id = oi.id
               ))
  ),
  grouped as (
    select e.id,
           e.description,
           e.parent_item,
           e.seq,
           e.parent_order_item_id,
           e.item_weight,
           p.parent_item as parent_code,
           gs.group_seq
      from eligible e
      left join public.order_items p on p.id = e.parent_order_item_id
      left join group_seqs gs
        on gs.group_id = coalesce(e.parent_order_item_id, e.id)
  ),
  weighed as (
    select g.id as order_item_id,
           g.parent_code,
           g.parent_item,
           g.seq,
           g.group_seq,
           g.item_weight,
           m.description,
           m.unit,
           public.mp_material_key(m.description, m.unit) as material_key,
           public.mp_material_weight_kg(m.unit, m.quantity) as need_kg
      from grouped g
      join public.order_item_materials m on m.order_item_id = g.id
  ),
  real_rows as (
    select w.* from weighed w where w.need_kg is not null and w.need_kg > 0
  ),
  fallback_rows as (
    select g.id as order_item_id,
           g.parent_code,
           g.parent_item,
           g.seq,
           g.group_seq,
           g.item_weight,
           g.description,
           'KG'::text as unit,
           public.mp_material_key(g.description, 'KG') as material_key,
           coalesce(g.item_weight, 1) as need_kg
      from grouped g
     where not exists (
             select 1 from public.order_item_materials m
              where m.order_item_id = g.id
                and public.mp_material_weight_kg(m.unit, m.quantity) > 0
           )
  ),
  all_rows as (
    select * from real_rows
    union all
    select * from fallback_rows
  )
  select a.order_item_id,
         a.material_key,
         a.description,
         a.unit,
         trim_scale(round(a.need_kg, 2)) as need_kg,
         row_number() over (
           order by a.group_seq asc nulls last,
                    a.seq asc nulls last,
                    a.parent_code asc nulls last,
                    a.parent_item asc nulls last,
                    a.order_item_id asc
         ) as fill_seq
    from all_rows a
$$;

revoke execute on function public.mp_order_material_plan(uuid) from anon;
grant execute on function public.mp_order_material_plan(uuid) to authenticated;

-- -------------------------------------------------------------
-- 2) Espelho da OF em lote.
--
--    Plano carregado UMA vez e reutilizado para:
--      * alocação (preenchimento sequencial, 075);
--      * data efetiva (a nota que cobre o material, 059).
--
--    A aplicação replica `mp_receipt_apply` (080):
--      * cria a linha de MP ausente;
--      * atualiza somente o que divergiu (status, planejado,
--        recebido, completed_at);
--      * grava production_events apenas quando status/quantidade
--        mudaram — nunca quando só o planejado mudou.
--
--    O advisory lock no início serializa o recálculo da OF: a
--    segunda nota concorrente espera a primeira commitar e enxerga
--    o recebimento dela (READ COMMITTED). O lock é transacional e
--    não exige privilégio de UPDATE em `orders`.
-- -------------------------------------------------------------
create or replace function public.mp_receipt_sync_order(p_order_id uuid, p_user_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_phase smallint;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_order_id::text, 0));

  -- 2.1) Plano da OF (uma única construção).
  drop table if exists _mp_sync_plan;
  create temporary table _mp_sync_plan on commit drop as
    select p.*,
           sum(p.need_kg) over (
             partition by p.material_key order by p.fill_seq
           ) as cum_need
      from public.mp_order_material_plan(p_order_id) p;
  create index on _mp_sync_plan (order_item_id);
  create index on _mp_sync_plan (material_key, fill_seq);

  -- 2.2) Recebido por material e as notas (para a data efetiva).
  drop table if exists _mp_sync_received;
  create temporary table _mp_sync_received on commit drop as
    select rm.material_key, sum(rm.quantity_kg) as received_kg
      from public.mp_receipt_materials rm
      join public.mp_receipts r on r.id = rm.mp_receipt_id
     where r.order_id = p_order_id
     group by rm.material_key;

  drop table if exists _mp_sync_notes;
  create temporary table _mp_sync_notes on commit drop as
    select r.id as receipt_id,
           r.entry_date,
           rm.material_key,
           sum(rm.quantity_kg) over (
             partition by rm.material_key order by r.entry_date, r.id
           ) as cum_qty,
           row_number() over (
             partition by rm.material_key order by r.entry_date, r.id
           ) as note_rank
      from public.mp_receipts r
      join public.mp_receipt_materials rm on rm.mp_receipt_id = r.id
     where r.order_id = p_order_id;
  create index on _mp_sync_notes (material_key, note_rank);

  -- 2.3) Cobertura: preenchimento sequencial do material (075).
  drop table if exists _mp_sync_alloc;
  create temporary table _mp_sync_alloc on commit drop as
    select p.order_item_id,
           oi.parent_order_item_id as parent_id,
           p.material_key,
           p.need_kg,
           trim_scale(round(
             least(
               p.need_kg,
               greatest(
                 coalesce(rv.received_kg, 0) - coalesce(
                   sum(p.need_kg) over (
                     partition by p.material_key order by p.fill_seq
                     rows between unbounded preceding and 1 preceding
                   ),
                   0
                 ),
                 0
               )
             ),
             2
           )) as allocated_kg
      from _mp_sync_plan p
      left join public.order_items oi on oi.id = p.order_item_id
      left join _mp_sync_received rv on rv.material_key = p.material_key;
  create index on _mp_sync_alloc (order_item_id);
  create index on _mp_sync_alloc (parent_id);

  -- 2.4) Data efetiva: data da nota que cobre o material do item.
  drop table if exists _mp_sync_dates;
  create temporary table _mp_sync_dates on commit drop as
    select c.order_item_id, max(c.entry_date) as entry_date
      from (
        select p.order_item_id,
               (select n.entry_date
                  from _mp_sync_notes n
                 where n.material_key = p.material_key
                   and n.cum_qty >= p.cum_need
                 order by n.note_rank
                 limit 1) as entry_date
          from _mp_sync_plan p
      ) c
     where c.entry_date is not null
     group by c.order_item_id;
  create index on _mp_sync_dates (order_item_id);

  -- 2.5) Alvo do espelho em duas fases (mesma ordem da 059).
  drop table if exists _mp_sync_target;
  create temporary table _mp_sync_target (
    order_item_id uuid not null,
    phase smallint not null,
    planned_kg numeric,
    received_kg numeric,
    state text not null,
    effective_date date
  ) on commit drop;

  -- Fase 1: itens elegíveis = espelho do material.
  insert into _mp_sync_target (
    order_item_id, phase, planned_kg, received_kg, state, effective_date
  )
  select a.order_item_id,
         1,
         sum(a.need_kg) as planned_kg,
         sum(a.allocated_kg) as received_kg,
         case
           when sum(a.allocated_kg) <= 0 then 'NONE'
           when sum(a.need_kg) is null or sum(a.need_kg) <= 0 then 'TOTAL'
           when sum(a.allocated_kg) >= sum(a.need_kg) then 'TOTAL'
           else 'PARCIAL'
         end,
         (select d.entry_date
            from _mp_sync_dates d
           where d.order_item_id = a.order_item_id)
    from _mp_sync_alloc a
   group by a.order_item_id;

  -- Fase 2: pais = agregado dos filhos (pior caso + soma dos kg).
  insert into _mp_sync_target (
    order_item_id, phase, planned_kg, received_kg, state, effective_date
  )
  select r.parent_id,
         2,
         r.planned_kg,
         r.received_kg,
         case
           when r.not_received = 0 and r.partial = 0 then 'TOTAL'
           when r.received_kg > 0 then 'PARCIAL'
           else 'NONE'
         end,
         r.effective_date
    from (
      select c.parent_id,
             sum(c.planned_kg) as planned_kg,
             sum(c.received_kg) as received_kg,
             count(*) filter (where c.received_kg <= 0) as not_received,
             count(*) filter (
               where c.received_kg > 0 and c.received_kg < c.planned_kg
             ) as partial,
             (select max(d.entry_date)
                from _mp_sync_alloc c2
                join _mp_sync_dates d on d.order_item_id = c2.order_item_id
               where c2.parent_id = c.parent_id) as effective_date
        from (
          select a.order_item_id,
                 a.parent_id,
                 sum(a.need_kg) as planned_kg,
                 sum(a.allocated_kg) as received_kg
            from _mp_sync_alloc a
           where a.parent_id is not null
           group by a.order_item_id, a.parent_id
        ) c
       group by c.parent_id
    ) r;

  -- 2.6) Aplica cada fase em lote.
  for v_phase in 1..2 loop
    -- Cria as linhas de MP ausentes (e o evento de quem já entrou com kg).
    with ins as (
      insert into public.production_processes (
        order_item_id, process_id, status,
        quantity_planned, quantity_completed, started_at, completed_at
      )
      select t.order_item_id,
             pr.id,
             case when t.state = 'TOTAL' then 'CONCLUIDO' else 'NAO_INICIADO' end,
             t.planned_kg,
             t.received_kg,
             case when t.state = 'TOTAL'
                  then coalesce((t.effective_date + time '12:00') at time zone 'UTC', now())
             end,
             case when t.state = 'TOTAL'
                  then coalesce((t.effective_date + time '12:00') at time zone 'UTC', now())
             end
        from _mp_sync_target t
        join public.processes pr on pr.code = 'MP'
       where t.phase = v_phase
         and not exists (
               select 1
                 from public.production_processes pp
                where pp.order_item_id = t.order_item_id
                  and pp.process_id = pr.id
             )
      on conflict (order_item_id, process_id) do nothing
      returning id, status, quantity_completed
    )
    insert into public.production_events (
      production_process_id, user_id, event_type,
      old_status, new_status, old_quantity, new_quantity, notes
    )
    select i.id,
           p_user_id,
           'STATUS_CHANGE',
           null,
           i.status,
           null,
           i.quantity_completed,
           'Espelho do recebimento de MP (059)'
      from ins i
     where i.quantity_completed > 0;

    -- Atualiza somente as linhas que divergem do alvo.
    drop table if exists _mp_sync_changed;
    create temporary table _mp_sync_changed on commit drop as
      select pp.id as pp_id,
             pp.status as old_status,
             pp.quantity_completed as old_completed,
             case when t.state = 'TOTAL' then 'CONCLUIDO' else 'NAO_INICIADO' end as new_status,
             t.planned_kg as new_planned,
             t.received_kg as new_completed,
             coalesce((t.effective_date + time '12:00') at time zone 'UTC', now()) as at
        from _mp_sync_target t
        join public.production_processes pp on pp.order_item_id = t.order_item_id
        join public.processes pr on pr.id = pp.process_id and pr.code = 'MP'
       where t.phase = v_phase
         and (
              pp.status is distinct from (
                case when t.state = 'TOTAL' then 'CONCLUIDO' else 'NAO_INICIADO' end
              )
           or pp.quantity_planned is distinct from t.planned_kg
           or pp.quantity_completed is distinct from t.received_kg
           or (t.state = 'TOTAL' and pp.completed_at is null)
           or (t.state <> 'TOTAL' and pp.completed_at is not null)
         );

    with upd as (
      update public.production_processes pp
         set status = c.new_status,
             quantity_planned = c.new_planned,
             quantity_completed = c.new_completed,
             completed_at = case
                              when c.new_status = 'CONCLUIDO'
                                then coalesce(pp.completed_at, c.at)
                              else null
                            end
        from _mp_sync_changed c
       where pp.id = c.pp_id
      returning pp.id
    )
    insert into public.production_events (
      production_process_id, user_id, event_type,
      old_status, new_status, old_quantity, new_quantity, notes
    )
    select c.pp_id,
           p_user_id,
           case when c.old_status is distinct from c.new_status
                then 'STATUS_CHANGE'
                else 'DATA_CHANGE'
           end,
           c.old_status,
           c.new_status,
           c.old_completed,
           c.new_completed,
           'Espelho do recebimento de MP (059)'
      from _mp_sync_changed c
      join upd u on u.id = c.pp_id
     where c.old_status is distinct from c.new_status
        or c.old_completed is distinct from c.new_completed;
  end loop;
end;
$$;

revoke execute on function public.mp_receipt_sync_order(uuid, uuid) from anon;
grant execute on function public.mp_receipt_sync_order(uuid, uuid) to authenticated;

-- -------------------------------------------------------------
-- 3) Gravar a nota de entrada com o plano carregado UMA vez.
--
--    Antes, cada material da nota chamava `mp_order_material_plan`
--    para validar a chave. Agora o plano é carregado uma vez num
--    mapa jsonb e a validação por linha é uma busca O(1). As
--    mensagens e a ordem das validações continuam as mesmas.
-- -------------------------------------------------------------
create or replace function public.save_mp_receipt(
  p_order_id uuid,
  p_entry_number text,
  p_entry_date date,
  p_notes text,
  p_materials jsonb,
  p_free_items jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id      uuid := auth.uid();
  v_order_status text;
  v_id           uuid;
  v_number       bigint;
  v_entry_number text;
  v_entry_date   date;
  v_materials    jsonb := coalesce(p_materials, '[]'::jsonb);
  v_free_items   jsonb := coalesce(p_free_items, '[]'::jsonb);
  v_plan         jsonb;
  v_line         jsonb;
  v_desc         text;
  v_unit         text;
  v_key          text;
  v_qty          numeric;
begin
  if v_user_id is null then
    raise exception 'Sessão expirada. Entre novamente.';
  end if;

  if p_order_id is null then
    raise exception 'Pedido inválido.';
  end if;

  select o.status into v_order_status from public.orders o where o.id = p_order_id;
  if v_order_status is null then
    raise exception 'Pedido não encontrado.';
  end if;
  if v_order_status = 'CANCELADO' then
    raise exception 'Não é possível registrar recebimento de uma OF cancelada.';
  end if;

  v_entry_number := nullif(trim(coalesce(p_entry_number, '')), '');
  if v_entry_number is null then
    raise exception 'Informe o número da nota de entrada.';
  end if;

  v_entry_date := coalesce(p_entry_date, current_date);

  if jsonb_typeof(v_materials) <> 'array' then
    raise exception 'Lista de materiais inválida';
  end if;
  if jsonb_typeof(v_free_items) <> 'array' then
    raise exception 'Lista de materiais fora da OF inválida';
  end if;
  if jsonb_array_length(v_materials) = 0 and jsonb_array_length(v_free_items) = 0 then
    raise exception 'Informe ao menos um material';
  end if;
  if jsonb_array_length(v_materials) > 500 then
    raise exception 'Máximo de 500 materiais por nota de entrada';
  end if;
  if jsonb_array_length(v_free_items) > 200 then
    raise exception 'Máximo de 200 materiais fora da OF por nota de entrada';
  end if;

  -- Plano da OF uma única vez (só quando há material da OF na nota).
  if jsonb_array_length(v_materials) > 0 then
    select coalesce(jsonb_object_agg(p.material_key, true), '{}'::jsonb)
      into v_plan
      from public.mp_order_material_plan(p_order_id) p;
  else
    v_plan := '{}'::jsonb;
  end if;

  insert into public.mp_receipts (order_id, entry_number, entry_date, notes, created_by)
  values (
    p_order_id,
    v_entry_number,
    v_entry_date,
    nullif(trim(coalesce(p_notes, '')), ''),
    v_user_id
  )
  returning id, number into v_id, v_number;

  -- Materiais DA OF (grão MATERIAL desde a 059).
  for v_line in select value from jsonb_array_elements(v_materials)
  loop
    v_key := nullif(trim(coalesce(v_line ->> 'materialKey', '')), '');
    v_desc := nullif(trim(coalesce(v_line ->> 'description', '')), '');
    v_unit := nullif(trim(coalesce(v_line ->> 'unit', '')), '');
    if v_key is null or v_desc is null or v_unit is null then
      raise exception 'Material inválido na nota de entrada';
    end if;

    begin
      v_qty := (v_line ->> 'quantityKg')::numeric;
    exception when invalid_text_representation then
      raise exception 'Quantidade inválida no material %', v_desc;
    end;
    if coalesce(v_qty, 0) <= 0 then
      raise exception 'Quantidade inválida no material %', v_desc;
    end if;

    if not (v_plan ? v_key) then
      raise exception 'Matéria-prima % não pertence a esta OF', v_desc;
    end if;

    if exists (
      select 1 from public.mp_receipt_materials rm
       where rm.mp_receipt_id = v_id
         and rm.material_key = v_key
    ) then
      raise exception 'Material repetido na nota de entrada: %', v_desc;
    end if;

    insert into public.mp_receipt_materials (
      mp_receipt_id, material_key, material_description, material_unit, quantity_kg
    )
    values (v_id, v_key, v_desc, v_unit, v_qty);
  end loop;

  -- Materiais FORA DA OF (só registro — não alimentam saldo/espelho).
  for v_line in select value from jsonb_array_elements(v_free_items)
  loop
    v_desc := nullif(btrim(coalesce(v_line ->> 'description', '')), '');
    if v_desc is null then
      raise exception 'Informe a descrição do material fora da OF.';
    end if;
    if length(v_desc) > 200 then
      raise exception 'Descrição do material fora da OF muito longa (máx. 200 caracteres).';
    end if;

    v_unit := upper(nullif(btrim(coalesce(v_line ->> 'unit', '')), ''));
    if v_unit is null then
      raise exception 'Informe a unidade de medida do material %', v_desc;
    end if;
    if v_unit not in ('KG', 'G', 'M', 'M2', 'M3', 'L', 'UN', 'CX', 'SC') then
      raise exception 'Unidade de medida inválida no material fora da OF: %', v_desc;
    end if;

    begin
      v_qty := (v_line ->> 'quantity')::numeric;
    exception when invalid_text_representation then
      raise exception 'Quantidade inválida no material fora da OF %', v_desc;
    end;

    if coalesce(v_qty, 0) <= 0 then
      raise exception 'Quantidade inválida no material fora da OF %', v_desc;
    end if;

    v_key := public.mp_material_key(v_desc, v_unit);

    if exists (
      select 1 from public.mp_receipt_free_items fi
       where fi.mp_receipt_id = v_id
         and fi.material_key = v_key
    ) then
      raise exception 'Material repetido fora da OF: %', v_desc;
    end if;

    insert into public.mp_receipt_free_items (
      mp_receipt_id, material_key, description, unit, quantity
    )
    values (v_id, v_key, v_desc, v_unit, v_qty);
  end loop;

  -- Só os materiais DA OF mexem no espelho (os livres não entram).
  perform public.mp_receipt_sync_order(p_order_id, v_user_id);

  return jsonb_build_object(
    'id', v_id,
    'number', v_number,
    'entryNumber', v_entry_number,
    'entryDate', v_entry_date,
    'freeItems', jsonb_array_length(v_free_items)
  );
end;
$$;

revoke execute on function public.save_mp_receipt(uuid, text, date, text, jsonb, jsonb) from anon;
grant execute on function public.save_mp_receipt(uuid, text, date, text, jsonb, jsonb) to authenticated;

-- -------------------------------------------------------------
-- 4) Editar a nota de entrada — mesmo defeito do save: o plano era
--    reconstruído por material. Carrega uma vez e valida no mapa.
-- -------------------------------------------------------------
create or replace function public.update_mp_receipt(
  p_receipt_id uuid,
  p_entry_number text,
  p_entry_date date,
  p_notes text,
  p_materials jsonb,
  p_free_items jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id      uuid := auth.uid();
  v_order_id     uuid;
  v_entry_number text;
  v_entry_date   date;
  v_materials    jsonb := coalesce(p_materials, '[]'::jsonb);
  v_free_items   jsonb := coalesce(p_free_items, '[]'::jsonb);
  v_plan         jsonb;
  v_line         jsonb;
  v_desc         text;
  v_unit         text;
  v_key          text;
  v_qty          numeric;
begin
  if v_user_id is null then
    raise exception 'Sessão expirada. Entre novamente.';
  end if;

  if p_receipt_id is null then
    raise exception 'Nota de entrada inválida.';
  end if;

  select r.order_id into v_order_id
    from public.mp_receipts r
   where r.id = p_receipt_id
   for update;
  if v_order_id is null then
    raise exception 'Nota de entrada não encontrada.';
  end if;

  v_entry_number := nullif(trim(coalesce(p_entry_number, '')), '');
  if v_entry_number is null then
    raise exception 'Informe o número da nota de entrada.';
  end if;
  v_entry_date := coalesce(p_entry_date, current_date);

  if jsonb_typeof(v_materials) <> 'array' then
    raise exception 'Lista de materiais inválida';
  end if;
  if jsonb_typeof(v_free_items) <> 'array' then
    raise exception 'Lista de materiais fora da OF inválida';
  end if;
  if jsonb_array_length(v_materials) = 0 and jsonb_array_length(v_free_items) = 0 then
    raise exception 'Informe ao menos um material';
  end if;
  if jsonb_array_length(v_materials) > 500 then
    raise exception 'Máximo de 500 materiais por nota de entrada';
  end if;
  if jsonb_array_length(v_free_items) > 200 then
    raise exception 'Máximo de 200 materiais fora da OF por nota de entrada';
  end if;

  -- Plano da OF uma única vez (só quando há material da OF na nota).
  if jsonb_array_length(v_materials) > 0 then
    select coalesce(jsonb_object_agg(p.material_key, true), '{}'::jsonb)
      into v_plan
      from public.mp_order_material_plan(v_order_id) p;
  else
    v_plan := '{}'::jsonb;
  end if;

  update public.mp_receipts
     set entry_number = v_entry_number,
         entry_date = v_entry_date,
         notes = nullif(trim(coalesce(p_notes, '')), '')
   where id = p_receipt_id;

  delete from public.mp_receipt_materials where mp_receipt_id = p_receipt_id;
  delete from public.mp_receipt_free_items where mp_receipt_id = p_receipt_id;

  -- Materiais da OF: cada chave precisa continuar pertencendo ao plano da OF.
  for v_line in select value from jsonb_array_elements(v_materials)
  loop
    v_key := nullif(trim(coalesce(v_line ->> 'materialKey', '')), '');
    v_desc := nullif(trim(coalesce(v_line ->> 'description', '')), '');
    v_unit := nullif(trim(coalesce(v_line ->> 'unit', '')), '');
    if v_key is null or v_desc is null or v_unit is null then
      raise exception 'Material inválido na nota de entrada';
    end if;

    begin
      v_qty := (v_line ->> 'quantityKg')::numeric;
    exception when invalid_text_representation then
      raise exception 'Quantidade inválida no material %', v_desc;
    end;
    if coalesce(v_qty, 0) <= 0 then
      raise exception 'Quantidade inválida no material %', v_desc;
    end if;

    if not (v_plan ? v_key) then
      raise exception 'Matéria-prima % não pertence a esta OF', v_desc;
    end if;

    if exists (
      select 1 from public.mp_receipt_materials rm
       where rm.mp_receipt_id = p_receipt_id
         and rm.material_key = v_key
    ) then
      raise exception 'Material repetido na nota de entrada: %', v_desc;
    end if;

    insert into public.mp_receipt_materials (
      mp_receipt_id, material_key, material_description, material_unit, quantity_kg
    )
    values (p_receipt_id, v_key, v_desc, v_unit, v_qty);
  end loop;

  -- Itens fora da OF são apenas informativos e não alteram o espelho.
  for v_line in select value from jsonb_array_elements(v_free_items)
  loop
    v_desc := nullif(btrim(coalesce(v_line ->> 'description', '')), '');
    if v_desc is null then
      raise exception 'Informe a descrição do material fora da OF.';
    end if;
    if length(v_desc) > 200 then
      raise exception 'Descrição do material fora da OF muito longa (máx. 200 caracteres).';
    end if;

    v_unit := upper(nullif(btrim(coalesce(v_line ->> 'unit', '')), ''));
    if v_unit is null then
      raise exception 'Informe a unidade de medida do material %', v_desc;
    end if;
    if v_unit not in ('KG', 'G', 'M', 'M2', 'M3', 'L', 'UN', 'CX', 'SC') then
      raise exception 'Unidade de medida inválida no material fora da OF: %', v_desc;
    end if;

    begin
      v_qty := (v_line ->> 'quantity')::numeric;
    exception when invalid_text_representation then
      raise exception 'Quantidade inválida no material fora da OF %', v_desc;
    end;

    if coalesce(v_qty, 0) <= 0 then
      raise exception 'Quantidade inválida no material fora da OF %', v_desc;
    end if;

    v_key := public.mp_material_key(v_desc, v_unit);
    if exists (
      select 1 from public.mp_receipt_free_items fi
       where fi.mp_receipt_id = p_receipt_id
         and fi.material_key = v_key
    ) then
      raise exception 'Material repetido fora da OF: %', v_desc;
    end if;

    insert into public.mp_receipt_free_items (
      mp_receipt_id, material_key, description, unit, quantity
    )
    values (p_receipt_id, v_key, v_desc, v_unit, v_qty);
  end loop;

  perform public.mp_receipt_sync_order(v_order_id, v_user_id);

  return jsonb_build_object(
    'id', p_receipt_id,
    'orderId', v_order_id,
    'entryNumber', v_entry_number,
    'entryDate', v_entry_date,
    'freeItems', jsonb_array_length(v_free_items)
  );
end;
$$;

revoke execute on function public.update_mp_receipt(uuid, text, date, text, jsonb, jsonb) from anon;
grant execute on function public.update_mp_receipt(uuid, text, date, text, jsonb, jsonb) to authenticated;
