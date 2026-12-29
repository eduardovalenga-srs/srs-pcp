-- 177) Reduz o escopo do cálculo global do sequenciamento.
--
-- Evidência de produção: get_all_process_scheduling() foi cancelada por
-- statement_timeout (57014). A RPC da 159 classificava todas as OFs visíveis
-- com order_exp_concluded_bulk(), que por sua vez lia todos os processos de
-- produção de cada item raiz, mesmo quando não existia EXP. Depois disso as
-- varreduras de métricas, sequência e situação de processo repetiam leituras
-- de itens/processos das mesmas OFs candidatas.
--
-- Esta migração:
--   1. faz order_exp_concluded_bulk() consultar apenas linhas do processo EXP;
--   2. limita as OFs históricas que passam pela classificação às que têm ao
--      menos um EXP aplicável (as que podem satisfazer a regra da 101);
--   3. agrega métricas de OF/itens e situações de processo em uma única
--      varredura por conjunto, tanto na RPC global quanto no bundle.
--
-- A semântica de elegibilidade, autorização, filas, ordenação, pesos e datas
-- retornadas é preservada.
begin;

create or replace function public.order_exp_concluded_bulk(p_order_ids uuid[])
returns table (order_id uuid, exp_concluded boolean)
language sql
stable
security definer
set search_path = public
as $$
  with auth_context as materialized (
    select
      auth.uid() is null
      or (
        public.current_profile_is_internal()
        and (
          public.current_profile_has_permission('orders.view')
          or public.current_profile_has_permission('production.view')
          or public.current_profile_has_permission('production.edit')
          or public.current_profile_has_permission('production.update_status')
          or public.current_profile_has_permission('menu.sequenciamento')
        )
      ) as can_read_expedition
  ),
  requested as materialized (
    select distinct requested_ids.id as order_id
      from unnest(coalesce(p_order_ids, '{}'::uuid[])) as requested_ids(id)
     where requested_ids.id is not null
  ),
  exp_process as materialized (
    select process.id
      from public.processes process
     where process.code = 'EXP'
  ),
  order_state as (
    select requested.order_id,
           count(root_item.id) as root_count,
           count(root_item.id) filter (where exp.status is not null) as roots_with_exp,
           count(exp.status) filter (where exp.status <> 'NAO_APLICAVEL') as applicable_count,
           count(exp.status) filter (where exp.status = 'CONCLUIDO') as concluded_count
      from requested
      left join public.order_items root_item
        on root_item.order_id = requested.order_id
       and root_item.parent_order_item_id is null
      left join lateral (
        select production.status
          from public.production_processes production
          join exp_process process on process.id = production.process_id
         where production.order_item_id = root_item.id
         limit 1
      ) exp on true
     group by requested.order_id
  )
  select state.order_id,
         auth_context.can_read_expedition
         and state.root_count > 0
         and state.roots_with_exp = state.root_count
         and state.applicable_count > 0
         and state.concluded_count = state.applicable_count as exp_concluded
    from order_state state
    cross join auth_context;
$$;

revoke all on function public.order_exp_concluded_bulk(uuid[]) from public, anon;
grant execute on function public.order_exp_concluded_bulk(uuid[]) to authenticated, service_role;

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
  with active_processes as materialized (
    select p.id, p.code, p.display_order
      from public.processes p
     where p.active
  ),
  active_orders as materialized (
    select o.id as order_id,
           o.code as order_code,
           o.type as order_type,
           o.customer_name,
           o.delivery_date,
           o.status as order_status,
           o.product_group_id
      from public.orders o
     where o.status in ('PLANEJADO', 'EM_PRODUCAO')
  ),
  historical_exp_candidates as materialized (
    -- Uma OF histórica só pode ser expedida se tiver ao menos um EXP
    -- aplicável. A pré-seleção usa os índices de EXP e evita classificar
    -- histórico sem EXP (ou apenas com NAO_APLICAVEL).
    select distinct o.id as order_id
      from public.orders o
      join public.order_items root
        on root.order_id = o.id
       and root.parent_order_item_id is null
      join public.production_processes production
        on production.order_item_id = root.id
      join public.processes process
        on process.id = production.process_id
       and process.code = 'EXP'
     where o.status not in ('PLANEJADO', 'EM_PRODUCAO')
       and production.status <> 'NAO_APLICAVEL'
  ),
  candidate_ids as materialized (
    select active.order_id from active_orders active
    union
    select historical.order_id from historical_exp_candidates historical
  ),
  expedition_flags as materialized (
    select flag.order_id, flag.exp_concluded
      from public.order_exp_concluded_bulk(
        array(select ids.order_id from candidate_ids ids)
      ) flag
  ),
  candidate_orders as materialized (
    select active.order_id,
           active.order_code,
           active.order_type,
           active.customer_name,
           active.delivery_date,
           active.product_group_id,
           active.order_status,
           coalesce(flag.exp_concluded, false) as exp_concluded
      from active_orders active
      left join expedition_flags flag on flag.order_id = active.order_id
    union all
    select historical.order_id,
           o.code as order_code,
           o.type as order_type,
           o.customer_name,
           o.delivery_date,
           o.product_group_id,
           o.status as order_status,
           true as exp_concluded
      from historical_exp_candidates historical
      join expedition_flags flag
        on flag.order_id = historical.order_id
       and flag.exp_concluded
      join public.orders o on o.id = historical.order_id
  ),
  order_metrics as materialized (
    select item.order_id,
           sum(item.quantity) filter (where item.parent_order_item_id is null) as quantity,
           sum(item.total_weight_kg) filter (where item.parent_order_item_id is null) as weight_kg,
           min(item.seq)::integer as position
      from candidate_orders candidate
      join public.order_items item on item.order_id = candidate.order_id
     group by item.order_id
  ),
  eligible_orders as materialized (
    select candidate.order_id,
           candidate.order_code,
           candidate.order_type,
           candidate.customer_name,
           candidate.delivery_date,
           candidate.product_group_id,
           candidate.order_status,
           candidate.exp_concluded,
           metrics.quantity,
           metrics.weight_kg,
           metrics.position
      from candidate_orders candidate
      join order_metrics metrics on metrics.order_id = candidate.order_id
     where metrics.quantity is not null
  ),
  item_process_state as materialized (
    select item.order_id,
           production.process_id,
           count(*) filter (where production.status <> 'NAO_APLICAVEL') as applicable_count,
           count(*) filter (where production.status in ('NAO_INICIADO', 'CONCLUIDO')) as queue_count,
           bool_and(production.status = 'CONCLUIDO')
             filter (where production.status <> 'NAO_APLICAVEL') as all_concluded,
           max(production.completed_at)
             filter (where production.status = 'CONCLUIDO') as completed_at,
           max(production.completed_at)
             filter (
               where production.status = 'CONCLUIDO'
                 and item.parent_order_item_id is null
                 and process.code = 'EXP'
             ) as root_exp_completed_at
      from eligible_orders eligible
      join public.order_items item on item.order_id = eligible.order_id
      join public.production_processes production on production.order_item_id = item.id
      join public.processes process on process.id = production.process_id
     where process.active or process.code = 'EXP'
     group by item.order_id, production.process_id
  ),
  process_state as materialized (
    select state.order_id,
           state.process_id,
           state.applicable_count,
           state.queue_count,
           state.all_concluded,
           state.completed_at
      from item_process_state state
      join active_processes process on process.id = state.process_id
  ),
  expedition_state as (
    select state.order_id,
           max(state.root_exp_completed_at) as completed_at
      from item_process_state state
     where state.root_exp_completed_at is not null
     group by state.order_id
  ),
  queue_rows as (
    select process.id as process_id,
           process.code as process_code,
           process.display_order as process_display_order,
           settings.anchor_date,
           order_row.order_id,
           order_row.order_code,
           order_row.delivery_date,
           order_row.product_group_id,
           case
             when coalesce(state.all_concluded, false) or order_row.exp_concluded
               then 0::numeric
             else order_row.weight_kg
           end as weight_kg,
           capacity.capacity as capacity_kg,
           order_row.position,
           coalesce(state.all_concluded, false) as process_concluded,
           state.completed_at as process_completed_at,
           order_row.exp_concluded,
           expedition.completed_at as exp_completed_at
      from active_processes process
      join eligible_orders order_row on true
      join process_state state
        on state.order_id = order_row.order_id
       and state.process_id = process.id
       and state.queue_count > 0
      left join public.process_schedule_settings settings
        on settings.process_id = process.id
      left join public.product_group_process_capacities capacity
        on capacity.product_group_id = order_row.product_group_id
       and capacity.process_id = process.id
       and capacity.unit = 'KG'
      left join expedition_state expedition
        on expedition.order_id = order_row.order_id
  )
  select row.process_id,
         row.process_code,
         row.anchor_date,
         jsonb_agg(
           jsonb_build_object(
             'order_id', row.order_id,
             'product_group_id', row.product_group_id,
             'weight_kg', row.weight_kg,
             'capacity_kg', row.capacity_kg,
             'position', row.position,
             'process_concluded', row.process_concluded,
             'process_completed_at', row.process_completed_at,
             'exp_concluded', row.exp_concluded,
             'exp_completed_at', row.exp_completed_at
           )
           order by row.position nulls last, row.delivery_date nulls last, row.order_code
         ) as rows
    from queue_rows row
   group by row.process_id, row.process_code, row.process_display_order, row.anchor_date
   order by row.process_display_order, row.process_code;
$$;

revoke execute on function public.get_all_process_scheduling() from public, anon;
grant execute on function public.get_all_process_scheduling() to authenticated;

create or replace function public.get_process_scheduling_bundle(
  p_process_id uuid,
  p_family_group_id bigint default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with active_processes as materialized (
    select p.id, p.code, p.display_order
      from public.processes p
     where p.active
  ),
  active_orders as materialized (
    select o.id as order_id,
           o.code as order_code,
           o.type as order_type,
           o.customer_name,
           o.delivery_date,
           o.status as order_status,
           o.product_group_id
      from public.orders o
     where o.status in ('PLANEJADO', 'EM_PRODUCAO')
  ),
  historical_exp_candidates as materialized (
    select distinct o.id as order_id
      from public.orders o
      join public.order_items root
        on root.order_id = o.id
       and root.parent_order_item_id is null
      join public.production_processes production
        on production.order_item_id = root.id
      join public.processes process
        on process.id = production.process_id
       and process.code = 'EXP'
     where o.status not in ('PLANEJADO', 'EM_PRODUCAO')
       and production.status <> 'NAO_APLICAVEL'
  ),
  candidate_ids as materialized (
    select active.order_id from active_orders active
    union
    select historical.order_id from historical_exp_candidates historical
  ),
  expedition_flags as materialized (
    select flag.order_id, flag.exp_concluded
      from public.order_exp_concluded_bulk(
        array(select ids.order_id from candidate_ids ids)
      ) flag
  ),
  candidate_orders as materialized (
    select active.order_id,
           active.order_code,
           active.order_type,
           active.customer_name,
           active.delivery_date,
           active.product_group_id,
           active.order_status,
           coalesce(flag.exp_concluded, false) as exp_concluded
      from active_orders active
      left join expedition_flags flag on flag.order_id = active.order_id
    union all
    select historical.order_id,
           o.code as order_code,
           o.type as order_type,
           o.customer_name,
           o.delivery_date,
           o.product_group_id,
           o.status as order_status,
           true as exp_concluded
      from historical_exp_candidates historical
      join expedition_flags flag
        on flag.order_id = historical.order_id
       and flag.exp_concluded
      join public.orders o on o.id = historical.order_id
  ),
  order_metrics as materialized (
    select item.order_id,
           sum(item.quantity) filter (where item.parent_order_item_id is null) as quantity,
           sum(item.total_weight_kg) filter (where item.parent_order_item_id is null) as weight_kg,
           min(item.seq)::integer as position
      from candidate_orders candidate
      join public.order_items item on item.order_id = candidate.order_id
     group by item.order_id
  ),
  eligible_orders as materialized (
    select candidate.order_id,
           candidate.order_code,
           candidate.order_type,
           candidate.customer_name,
           candidate.delivery_date,
           candidate.product_group_id,
           candidate.order_status,
           candidate.exp_concluded,
           metrics.quantity,
           metrics.weight_kg,
           metrics.position
      from candidate_orders candidate
      join order_metrics metrics on metrics.order_id = candidate.order_id
     where metrics.quantity is not null
  ),
  item_process_state as materialized (
    select item.order_id,
           production.process_id,
           count(*) filter (where production.status <> 'NAO_APLICAVEL') as applicable_count,
           count(*) filter (where production.status in ('NAO_INICIADO', 'CONCLUIDO')) as queue_count,
           bool_and(production.status = 'CONCLUIDO')
             filter (where production.status <> 'NAO_APLICAVEL') as all_concluded,
           max(production.completed_at)
             filter (where production.status = 'CONCLUIDO') as completed_at,
           max(production.completed_at)
             filter (
               where production.status = 'CONCLUIDO'
                 and item.parent_order_item_id is null
                 and process.code = 'EXP'
             ) as root_exp_completed_at,
           bool_or(
             production.status = 'CONCLUIDO'
             or coalesce(production.quantity_completed, 0) > 0
           ) filter (
             where process.code = 'MP'
               and production.status <> 'NAO_APLICAVEL'
           ) as has_receipt
      from eligible_orders eligible
      join public.order_items item on item.order_id = eligible.order_id
      join public.production_processes production on production.order_item_id = item.id
      join public.processes process on process.id = production.process_id
     where process.active or process.code in ('EXP', 'MP')
     group by item.order_id, production.process_id
  ),
  process_state as materialized (
    select state.order_id,
           state.process_id,
           state.applicable_count,
           state.queue_count,
           state.all_concluded,
           state.completed_at
      from item_process_state state
      join active_processes process on process.id = state.process_id
  ),
  expedition_state as (
    select state.order_id,
           max(state.root_exp_completed_at) as completed_at
      from item_process_state state
     where state.root_exp_completed_at is not null
     group by state.order_id
  ),
  mp_state as materialized (
    select state.order_id,
           state.applicable_count,
           state.all_concluded,
           state.has_receipt
      from item_process_state state
      join public.processes process
        on process.id = state.process_id
       and process.code = 'MP'
     where state.applicable_count > 0
  ),
  queue_rows as (
    select process.id as process_id,
           process.code as process_code,
           process.display_order as process_display_order,
           settings.anchor_date,
           order_row.order_id,
           order_row.order_code,
           order_row.delivery_date,
           order_row.product_group_id,
           case
             when coalesce(state.all_concluded, false) or order_row.exp_concluded
               then 0::numeric
             else order_row.weight_kg
           end as weight_kg,
           capacity.capacity as capacity_kg,
           order_row.position,
           coalesce(state.all_concluded, false) as process_concluded,
           state.completed_at as process_completed_at,
           order_row.exp_concluded,
           expedition.completed_at as exp_completed_at
      from active_processes process
      join eligible_orders order_row on true
      join process_state state
        on state.order_id = order_row.order_id
       and state.process_id = process.id
       and state.queue_count > 0
      left join public.process_schedule_settings settings
        on settings.process_id = process.id
      left join public.product_group_process_capacities capacity
        on capacity.product_group_id = order_row.product_group_id
       and capacity.process_id = process.id
       and capacity.unit = 'KG'
      left join expedition_state expedition
        on expedition.order_id = order_row.order_id
  ),
  queue_groups as (
    select queue.process_id,
           queue.process_code,
           queue.process_display_order,
           queue.anchor_date,
           jsonb_agg(
             jsonb_build_object(
               'order_id', queue.order_id,
               'product_group_id', queue.product_group_id,
               'weight_kg', queue.weight_kg,
               'capacity_kg', queue.capacity_kg,
               'position', queue.position,
               'process_concluded', queue.process_concluded,
               'process_completed_at', queue.process_completed_at,
               'exp_concluded', queue.exp_concluded,
               'exp_completed_at', queue.exp_completed_at
             )
             order by queue.position nulls last, queue.delivery_date nulls last, queue.order_code
           ) as rows
      from queue_rows queue
     group by queue.process_id,
              queue.process_code,
              queue.process_display_order,
              queue.anchor_date
  ),
  selected_rows as (
    select order_row.order_id,
           order_row.order_code,
           order_row.order_type,
           order_row.customer_name,
           order_row.delivery_date,
           order_row.order_status,
           order_row.product_group_id,
           product_group.family_description,
           product_group.family_abbreviation,
           case
             when product_group.id is null then null
             else product_group.id::text || '-' || product_group.family_abbreviation
           end as group_type,
           coalesce(order_row.quantity, 0)::numeric as quantity,
           case
             when selected_state.all_concluded then 0::numeric
             else order_row.weight_kg
           end as weight_kg,
           capacity.capacity as capacity_kg,
           order_row.position,
           schedule.notes,
           case
             when p_process_id is null or selected_state.applicable_count is null then null
             when selected_state.all_concluded then 'CONCLUIDO'
             else 'NAO_INICIADO'
           end as process_status,
           case
             when mp.applicable_count is null then null
             when mp.all_concluded then 'TOTAL'
             when mp.has_receipt then 'PARCIAL'
             else 'NONE'
           end as mp_state
      from eligible_orders order_row
      left join process_state selected_state
        on selected_state.order_id = order_row.order_id
       and selected_state.process_id = p_process_id
      left join mp_state mp on mp.order_id = order_row.order_id
      left join public.product_groups product_group
        on product_group.id = order_row.product_group_id
      left join public.product_group_process_capacities capacity
        on capacity.product_group_id = order_row.product_group_id
       and capacity.process_id = p_process_id
       and capacity.unit = 'KG'
      left join public.order_process_schedules schedule
        on schedule.order_id = order_row.order_id
       and schedule.process_id = p_process_id
     where order_row.order_status in ('PLANEJADO', 'EM_PRODUCAO')
       and not order_row.exp_concluded
       and (p_family_group_id is null or order_row.product_group_id = p_family_group_id)
       and (
         p_process_id is null
         or coalesce(selected_state.queue_count, 0) > 0
       )
  )
  select jsonb_build_object(
    'process_id', p_process_id,
    'anchor_date', (
      select settings.anchor_date
        from public.process_schedule_settings settings
       where settings.process_id = p_process_id
    ),
    'rows', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'order_id', selected.order_id,
          'order_code', selected.order_code,
          'order_type', selected.order_type,
          'customer_name', selected.customer_name,
          'delivery_date', selected.delivery_date,
          'order_status', selected.order_status,
          'product_group_id', selected.product_group_id,
          'family_description', selected.family_description,
          'family_abbreviation', selected.family_abbreviation,
          'group_type', selected.group_type,
          'quantity', selected.quantity,
          'weight_kg', selected.weight_kg,
          'capacity_kg', selected.capacity_kg,
          'position', selected.position,
          'notes', selected.notes,
          'process_status', selected.process_status,
          'mp_state', selected.mp_state
        )
        order by selected.position nulls last, selected.delivery_date nulls last, selected.order_code
      )
        from selected_rows selected
    ), '[]'::jsonb),
    'queues', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'process_id', queue.process_id,
          'process_code', queue.process_code,
          'anchor_date', queue.anchor_date,
          'rows', queue.rows
        )
        order by queue.process_display_order, queue.process_code
      )
        from queue_groups queue
    ), '[]'::jsonb)
  );
$$;

revoke execute on function public.get_process_scheduling_bundle(uuid, bigint) from public, anon;
grant execute on function public.get_process_scheduling_bundle(uuid, bigint) to authenticated;

commit;
