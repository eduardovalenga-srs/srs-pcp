-- 160) Classifica em lote as OFs durante o salvamento do sequenciamento.
--
-- A RPC anterior chamava order_exp_concluded uma vez por OF, tanto na
-- validação da fila quanto na leitura das OFs já sequenciadas. Essa função
-- faz várias consultas por chamada; com filas grandes, o custo crescia
-- proporcionalmente ao número de OFs e podia atingir o statement_timeout.
begin;

create or replace function public.save_process_schedule(
  p_process_id uuid,
  p_anchor_date date,
  p_rows jsonb
)
returns void
language plpgsql
security invoker
set search_path = public
-- Mantém um limite finito; a otimização deve reduzir o trabalho, não ocultá-lo
-- aumentando indefinidamente o tempo de espera da requisição.
set statement_timeout = '60s'
as $$
declare
  v_omitted_order_ids uuid[];
  v_clear_order_ids uuid[];
  v_sequence_base integer := 0;
  v_has_invalid_order boolean := false;
begin
  if not public.has_role(array ['ADMIN', 'GESTOR']) then
    raise exception 'Você não tem permissão para salvar o sequenciamento.';
  end if;

  if p_process_id is not null
     and not exists (select 1 from public.processes p where p.id = p_process_id) then
    raise exception 'Processo não encontrado.';
  end if;

  if p_process_id is not null and p_anchor_date is null then
    raise exception 'Informe a data de início do sequenciamento.';
  end if;

  if jsonb_typeof(coalesce(p_rows, 'null'::jsonb)) <> 'array' then
    raise exception 'Sequência inválida.';
  end if;

  if exists (
    select r.order_id
      from jsonb_to_recordset(p_rows) as r(order_id uuid, position integer, notes text)
     group by r.order_id
    having count(*) > 1
  ) then
    raise exception 'A mesma OF não pode aparecer duas vezes na sequência.';
  end if;

  -- Uma única classificação atende tanto as validações das OFs recebidas
  -- quanto a separação entre fila ativa e histórico já numerado.
  with requested as materialized (
    select r.order_id
      from jsonb_to_recordset(p_rows) as r(order_id uuid, position integer, notes text)
  ),
  order_positions as materialized (
    select
      o.id as order_id,
      o.status,
      o.delivery_date,
      o.code,
      min(oi.seq) as old_position,
      max(oi.seq) as max_position
    from public.orders o
    join public.order_items oi on oi.order_id = o.id
    where oi.seq is not null
    group by o.id, o.status, o.delivery_date, o.code
  ),
  all_order_ids as materialized (
    select requested.order_id
      from requested
    union
    select positions.order_id
      from order_positions positions
  ),
  expedition_flags as materialized (
    select expedition.order_id, expedition.exp_concluded
      from public.order_exp_concluded_bulk(
        array(select ids.order_id from all_order_ids ids)
      ) expedition
  ),
  classified_orders as materialized (
    select
      positions.*,
      coalesce(expedition.exp_concluded, false) as exp_concluded
    from order_positions positions
    left join expedition_flags expedition on expedition.order_id = positions.order_id
  ),
  invalid_requested_order as (
    select exists (
      select 1
        from requested r
        left join expedition_flags expedition on expedition.order_id = r.order_id
       where not exists (
         select 1
           from public.orders o
          where o.id = r.order_id
            and o.status in ('PLANEJADO', 'EM_PRODUCAO')
            and not coalesce(expedition.exp_concluded, false)
            and exists (
              select 1
                from public.order_items oi
               where oi.order_id = o.id
                 and oi.parent_order_item_id is null
            )
            and (
              p_process_id is null
              or exists (
                select 1
                  from public.order_items oi
                  join public.production_processes pp on pp.order_item_id = oi.id
                 where oi.order_id = o.id
                   and pp.process_id = p_process_id
                   and pp.status in ('NAO_INICIADO', 'CONCLUIDO')
              )
            )
       )
    ) as has_invalid_order
  )
  select
    coalesce(
      array_agg(
        classified.order_id
        order by classified.old_position, classified.delivery_date nulls last, classified.code
      ) filter (
        where classified.status in ('PLANEJADO', 'EM_PRODUCAO')
          and not classified.exp_concluded
          and not exists (
            select 1
              from requested r
             where r.order_id = classified.order_id
          )
      ),
      '{}'
    ),
    coalesce(
      array_agg(classified.order_id) filter (
        where classified.status in ('PLANEJADO', 'EM_PRODUCAO')
           or classified.exp_concluded
      ),
      '{}'
    ),
    coalesce(
      max(classified.max_position) filter (
        where classified.status not in ('PLANEJADO', 'EM_PRODUCAO')
          and not classified.exp_concluded
      ),
      0
    ),
    (select invalid_requested_order.has_invalid_order from invalid_requested_order)
  into
    v_omitted_order_ids,
    v_clear_order_ids,
    v_sequence_base,
    v_has_invalid_order
  from classified_orders classified;

  if v_has_invalid_order then
    raise exception 'Uma ou mais OFs não estão ativas para o planejamento selecionado.';
  end if;

  if p_process_id is not null then
    insert into public.process_schedule_settings (process_id, anchor_date)
    values (p_process_id, p_anchor_date)
    on conflict (process_id) do update
      set anchor_date = excluded.anchor_date;
  end if;

  -- Limpa primeiro as posições existentes para não colidir com o índice
  -- exclusivo de sequência ao regravar a fila.
  update public.order_items oi
     set seq = null
   where oi.seq is not null
     and oi.order_id = any(v_clear_order_ids);

  -- Regrava as OFs enviadas e as OFs sequenciadas omitidas em lote,
  -- preservando a ordem anterior das omitidas.
  with requested as materialized (
    select
      r.order_id,
      row_number() over (order by r.position)::integer as sequence_offset
    from jsonb_to_recordset(p_rows) as r(order_id uuid, position integer, notes text)
  ),
  omitted as (
    select
      queued.order_id,
      (select count(*)::integer from requested) + queued.ordinality::integer as sequence_offset
    from unnest(v_omitted_order_ids) with ordinality as queued(order_id, ordinality)
  ),
  assignments as (
    select requested.order_id, requested.sequence_offset
      from requested
    union all
    select omitted.order_id, omitted.sequence_offset
      from omitted
  )
  update public.order_items oi
     set seq = v_sequence_base + assignments.sequence_offset
    from assignments
   where oi.order_id = assignments.order_id;

  if p_process_id is not null then
    with requested as (
      select
        r.order_id,
        r.notes,
        row_number() over (order by r.position)::integer as sequence_offset
      from jsonb_to_recordset(p_rows) as r(order_id uuid, position integer, notes text)
    )
    insert into public.order_process_schedules (order_id, process_id, position, notes)
    select
      requested.order_id,
      p_process_id,
      v_sequence_base + requested.sequence_offset,
      nullif(btrim(requested.notes), '')
    from requested
    on conflict (order_id, process_id) do update
      set position = excluded.position,
          notes = excluded.notes;
  end if;

  -- OFs com EXP concluído permanecem sem número de sequência.
end;
$$;

revoke execute on function public.save_process_schedule(uuid, date, jsonb) from public, anon;
grant execute on function public.save_process_schedule(uuid, date, jsonb) to authenticated;

commit;
