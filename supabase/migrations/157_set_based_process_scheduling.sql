-- 157) Sequenciamento global: agregações set-based
--
-- A implementação anterior executava várias agregações laterais para cada
-- combinação processo × OF e chamava order_exp_concluded repetidamente.
-- Pré-agrega itens e processos uma vez e monta as filas a partir desses
-- resultados, mantendo a mesma forma da RPC usada pelas telas.
create or replace function public.get_all_process_scheduling()
returns table (
  process_id uuid,
  process_code text,
  anchor_date date,
  rows jsonb
)
language sql
stable
security invoker
set search_path = public
as $$
  with active_processes as (
    select p.id, p.code, p.display_order
      from public.processes p
     where p.active
  ),
  candidate_orders as materialized (
    -- Chama a mesma SECURITY DEFINER regra da RPC anterior uma vez por OF
    -- candidata, nunca uma vez por processo × OF.
    select o.id as order_id,
           o.code as order_code,
           o.delivery_date,
           o.product_group_id,
           o.status as order_status,
           public.order_exp_concluded(o.id) as exp_concluded
      from public.orders o
     where o.status in ('PLANEJADO', 'EM_PRODUCAO')
    union all
    select o.id as order_id,
           o.code as order_code,
           o.delivery_date,
           o.product_group_id,
           o.status as order_status,
           true as exp_concluded
      from public.orders o
     where o.status not in ('PLANEJADO', 'EM_PRODUCAO')
       and public.order_exp_concluded(o.id)
  ),
  root_order_metrics as (
    select oi.order_id,
           sum(oi.quantity) as quantity,
           sum(oi.total_weight_kg) as weight_kg
      from candidate_orders eligible
      join public.order_items oi on oi.order_id = eligible.order_id
     where oi.parent_order_item_id is null
     group by oi.order_id
  ),
  order_sequence as (
    select oi.order_id,
           min(oi.seq)::integer as position
      from candidate_orders eligible
      join public.order_items oi on oi.order_id = eligible.order_id
     group by oi.order_id
  ),
  expedition_state as (
    select oi.order_id,
           max(pp.completed_at)
             filter (where pp.status = 'CONCLUIDO') as completed_at
      from candidate_orders eligible
      join public.order_items oi
        on oi.order_id = eligible.order_id
      join public.production_processes pp
        on pp.order_item_id = oi.id
      join public.processes pr
        on pr.id = pp.process_id
       and pr.code = 'EXP'
     where oi.parent_order_item_id is null
     group by oi.order_id
  ),
  eligible_orders as (
    select o.order_id,
           o.order_code,
           o.delivery_date,
           o.product_group_id,
           o.order_status,
           metrics.weight_kg,
           sequence.position,
           o.exp_concluded,
           expedition.completed_at as exp_completed_at
      from candidate_orders o
      join root_order_metrics metrics
        on metrics.order_id = o.order_id
      left join order_sequence sequence
        on sequence.order_id = o.order_id
      left join expedition_state expedition
        on expedition.order_id = o.order_id
     where metrics.quantity is not null
  ),
  process_state as (
    select oi.order_id,
           pp.process_id,
           count(*) filter (where pp.status <> 'NAO_APLICAVEL') as applicable_count,
           count(*) filter (where pp.status in ('NAO_INICIADO', 'CONCLUIDO')) as queue_count,
           bool_and(pp.status = 'CONCLUIDO')
             filter (where pp.status <> 'NAO_APLICAVEL') as all_concluded,
           max(pp.completed_at)
             filter (where pp.status = 'CONCLUIDO') as completed_at
      from eligible_orders eligible
      join public.order_items oi
        on oi.order_id = eligible.order_id
      join public.production_processes pp
        on pp.order_item_id = oi.id
     group by oi.order_id, pp.process_id
  ),
  queue_rows as (
    select p.id as process_id,
           p.code as process_code,
           p.display_order as process_display_order,
           settings.anchor_date,
           o.order_id,
           o.order_code,
           o.delivery_date,
           o.product_group_id,
           case
             when coalesce(state.all_concluded, false) or o.exp_concluded then 0::numeric
             else o.weight_kg
           end as weight_kg,
           capacity.capacity as capacity_kg,
           o.position,
           coalesce(state.all_concluded, false) as process_concluded,
           state.completed_at as process_completed_at,
           o.exp_concluded,
           o.exp_completed_at
      from active_processes p
      join eligible_orders o
        on true
      join process_state state
        on state.order_id = o.order_id
       and state.process_id = p.id
       and state.queue_count > 0
      left join public.process_schedule_settings settings
        on settings.process_id = p.id
      left join public.product_group_process_capacities capacity
        on capacity.product_group_id = o.product_group_id
       and capacity.process_id = p.id
       and capacity.unit = 'KG'
  )
  select q.process_id,
         q.process_code,
         q.anchor_date,
         jsonb_agg(
           jsonb_build_object(
             'order_id', q.order_id,
             'product_group_id', q.product_group_id,
             'weight_kg', q.weight_kg,
             'capacity_kg', q.capacity_kg,
             'position', q.position,
             'process_concluded', q.process_concluded,
             'process_completed_at', q.process_completed_at,
             'exp_concluded', q.exp_concluded,
             'exp_completed_at', q.exp_completed_at
           )
           order by q.position nulls last, q.delivery_date nulls last, q.order_code
         ) as rows
    from queue_rows q
   group by q.process_id, q.process_code, q.process_display_order, q.anchor_date
   order by q.process_display_order, q.process_code;
$$;

revoke execute on function public.get_all_process_scheduling() from public, anon;
grant execute on function public.get_all_process_scheduling() to authenticated;
