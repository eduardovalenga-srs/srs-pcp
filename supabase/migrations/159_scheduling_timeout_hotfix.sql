-- 159) Remove repeated per-OF scheduling work and keep EXP completion writes short.
--
-- The sequencing page used to run get_process_scheduling and
-- get_all_process_scheduling concurrently. Both repeatedly evaluated
-- order_exp_concluded and scanned per-OF item/process state. The EXP trigger
-- also rewrote the whole sequence one OF at a time in the status transaction.

-- Set-based equivalent of order_exp_concluded for a requested set of OFs.
-- It preserves the authorization gate of order_exp_concluded (101) while
-- evaluating the root-item/EXP rule in one aggregate pass.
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
  root_exp_state as materialized (
    select requested.order_id,
           item.id as item_id,
           count(production.id) filter (where process.id is not null) as exp_rows,
           count(production.id) filter (
             where process.id is not null and production.status <> 'NAO_APLICAVEL'
           ) as applicable_count,
           count(production.id) filter (
             where process.id is not null and production.status = 'CONCLUIDO'
           ) as concluded_count
      from requested
      left join public.order_items item
        on item.order_id = requested.order_id
       and item.parent_order_item_id is null
      left join public.production_processes production
        on production.order_item_id = item.id
      left join public.processes process
        on process.id = production.process_id
       and process.code = 'EXP'
     group by requested.order_id, item.id
  ),
  order_state as (
    select requested.order_id,
           count(root.item_id) as root_count,
           count(root.item_id) filter (where root.exp_rows > 0) as roots_with_exp,
           coalesce(sum(root.applicable_count), 0) as applicable_count,
           coalesce(sum(root.concluded_count), 0) as concluded_count
      from requested
      left join root_exp_state root on root.order_id = requested.order_id
     group by requested.order_id
  )
  select state.order_id,
         auth_context.can_read_expedition
         and state.root_count > 0
         and state.roots_with_exp = state.root_count
         and state.applicable_count > 0
         and state.concluded_count = state.applicable_count
    from order_state state
    cross join auth_context;
$$;

revoke all on function public.order_exp_concluded_bulk(uuid[]) from public, anon;
grant execute on function public.order_exp_concluded_bulk(uuid[]) to authenticated, service_role;

-- A Fábrica 1 precisa somar somente OFs cuja janela KIT está vencida. Limitar
-- os candidatos antes dos agregados evita recalcular grupos de toda a fábrica
-- para produzir um card de poucas OFs.
do $migration$
declare
  v_oid oid;
  v_definition text;
  v_updated text;
begin
  v_oid := to_regprocedure(
    'public.get_child_items_schedule_kit_overdue_totals(text,text,text,text,text,text,uuid[],date,date,uuid,text,integer,numeric,numeric,numeric,numeric,numeric,numeric,uuid[])'
  );
  if v_oid is null then
    raise exception 'RPC de resumo KIT por janela de sequenciamento não encontrada.';
  end if;

  v_definition := pg_get_functiondef(v_oid);
  v_updated := regexp_replace(
    v_definition,
    'where oi[.]parent_order_item_id is not null[[:space:]]+and not public[.]order_kit_concluded[(]o[.]id[)]',
    'where oi.parent_order_item_id is not null and oi.order_id = any(coalesce(p_scheduled_order_ids, ''{}''::uuid[])) and not public.order_kit_concluded(o.id)',
    'gi'
  );
  if v_updated = v_definition then
    raise exception 'Não foi possível restringir o resumo KIT às OFs vencidas.';
  end if;
  execute v_updated;
end
$migration$;

-- Single-process scheduling rows using grouped aggregates instead of four
-- correlated lateral scans for every OF.
create or replace function public.get_process_scheduling(
  p_process_id uuid,
  p_family_group_id bigint default null
)
returns table (
  order_id uuid,
  order_code text,
  order_type text,
  customer_name text,
  delivery_date date,
  order_status text,
  product_group_id bigint,
  family_description text,
  family_abbreviation text,
  group_type text,
  quantity numeric,
  weight_kg numeric,
  capacity_kg numeric,
  "position" integer,
  notes text,
  process_status text,
  mp_state text
)
language sql
stable
security invoker
set search_path = public
as $$
  with active_orders as materialized (
    select o.id as order_id,
           o.code as order_code,
           o.type as order_type,
           o.customer_name,
           o.delivery_date,
           o.status as order_status,
           o.product_group_id
      from public.orders o
     where o.status in ('PLANEJADO', 'EM_PRODUCAO')
       and (p_family_group_id is null or o.product_group_id = p_family_group_id)
  ),
  expedition_flags as materialized (
    select flag.order_id, flag.exp_concluded
      from public.order_exp_concluded_bulk(
        array(select active.order_id from active_orders active)
      ) flag
  ),
  eligible_orders as materialized (
    select active.*
      from active_orders active
      left join expedition_flags expedition on expedition.order_id = active.order_id
     where not coalesce(expedition.exp_concluded, false)
  ),
  root_metrics as (
    select oi.order_id,
           sum(oi.quantity) as quantity,
           sum(oi.total_weight_kg) as weight_kg
      from eligible_orders eligible
      join public.order_items oi on oi.order_id = eligible.order_id
     where oi.parent_order_item_id is null
     group by oi.order_id
  ),
  global_sequence as (
    select oi.order_id,
           min(oi.seq)::integer as position
      from eligible_orders eligible
      join public.order_items oi on oi.order_id = eligible.order_id
     group by oi.order_id
  ),
  selected_process_state as (
    select oi.order_id,
           count(*) as applicable_count,
           count(*) filter (where pp.status in ('NAO_INICIADO', 'CONCLUIDO')) as queue_count,
           bool_and(pp.status = 'CONCLUIDO') as all_concluded,
           max(pp.completed_at) filter (where pp.status = 'CONCLUIDO') as completed_at
      from eligible_orders eligible
      join public.order_items oi on oi.order_id = eligible.order_id
      join public.production_processes pp
        on pp.order_item_id = oi.id
       and pp.process_id = p_process_id
       and pp.status <> 'NAO_APLICAVEL'
     where p_process_id is not null
     group by oi.order_id
  ),
  mp_state as (
    select oi.order_id,
           count(*) as applicable_count,
           bool_and(pp.status = 'CONCLUIDO') as all_concluded,
           bool_or(
             pp.status = 'CONCLUIDO'
             or coalesce(pp.quantity_completed, 0) > 0
           ) as has_receipt
      from eligible_orders eligible
      join public.order_items oi on oi.order_id = eligible.order_id
      join public.production_processes pp on pp.order_item_id = oi.id
      join public.processes process
        on process.id = pp.process_id
       and process.code = 'MP'
     where pp.status <> 'NAO_APLICAVEL'
     group by oi.order_id
  )
  select o.order_id,
         o.order_code,
         o.order_type,
         o.customer_name,
         o.delivery_date,
         o.order_status,
         o.product_group_id,
         pg.family_description,
         pg.family_abbreviation,
         case
           when pg.id is null then null
           else pg.id::text || '-' || pg.family_abbreviation
         end as group_type,
         coalesce(metrics.quantity, 0)::numeric as quantity,
         case
           when process_state.all_concluded then 0::numeric
           else metrics.weight_kg
         end as weight_kg,
         capacity.capacity as capacity_kg,
         sequence.position,
         schedule.notes,
         case
           when p_process_id is null or process_state.applicable_count is null then null
           when process_state.all_concluded then 'CONCLUIDO'
           else 'NAO_INICIADO'
         end as process_status,
         case
           when mp.applicable_count is null then null
           when mp.all_concluded then 'TOTAL'
           when mp.has_receipt then 'PARCIAL'
           else 'NONE'
         end as mp_state
    from eligible_orders o
    join root_metrics metrics on metrics.order_id = o.order_id
    left join global_sequence sequence on sequence.order_id = o.order_id
    left join selected_process_state process_state on process_state.order_id = o.order_id
    left join mp_state mp on mp.order_id = o.order_id
    left join public.product_groups pg on pg.id = o.product_group_id
    left join public.product_group_process_capacities capacity
      on capacity.product_group_id = o.product_group_id
     and capacity.process_id = p_process_id
     and capacity.unit = 'KG'
    left join public.order_process_schedules schedule
      on schedule.order_id = o.order_id
     and schedule.process_id = p_process_id
   where metrics.quantity is not null
     and (
       p_process_id is null
       or coalesce(process_state.queue_count, 0) > 0
     )
   order by sequence.position nulls last, o.delivery_date nulls last, o.order_code;
$$;

revoke execute on function public.get_process_scheduling(uuid, bigint) from public, anon;
grant execute on function public.get_process_scheduling(uuid, bigint) to authenticated;

-- Rebuild the global queues from the same grouped source. Only active process
-- states are aggregated; inactive catalog entries no longer scan every item.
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
  visible_orders as materialized (
    select o.id as order_id,
           o.code as order_code,
           o.delivery_date,
           o.product_group_id,
           o.status as order_status
      from public.orders o
  ),
  expedition_flags as materialized (
    select flag.order_id, flag.exp_concluded
      from public.order_exp_concluded_bulk(
        array(select o.order_id from visible_orders o)
      ) flag
  ),
  candidate_orders as materialized (
    select o.*,
           coalesce(expedition.exp_concluded, false) as exp_concluded
      from visible_orders o
      left join expedition_flags expedition on expedition.order_id = o.order_id
     where o.order_status in ('PLANEJADO', 'EM_PRODUCAO')
        or coalesce(expedition.exp_concluded, false)
  ),
  root_metrics as (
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
       and oi.parent_order_item_id is null
      join public.production_processes pp on pp.order_item_id = oi.id
      join public.processes process
        on process.id = pp.process_id
       and process.code = 'EXP'
     group by oi.order_id
  ),
  eligible_orders as (
    select o.*,
           metrics.quantity,
           metrics.weight_kg,
           sequence.position,
           expedition.completed_at as exp_completed_at
      from candidate_orders o
      join root_metrics metrics on metrics.order_id = o.order_id
      left join order_sequence sequence on sequence.order_id = o.order_id
      left join expedition_state expedition on expedition.order_id = o.order_id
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
      join public.order_items oi on oi.order_id = eligible.order_id
      join public.production_processes pp on pp.order_item_id = oi.id
      join active_processes active on active.id = pp.process_id
     group by oi.order_id, pp.process_id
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
           order_row.exp_completed_at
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

-- The Sequenciamento route previously issued get_process_scheduling and
-- get_all_process_scheduling concurrently. This bundle computes their shared
-- order/process aggregates once and returns both payloads in one RPC.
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
  visible_orders as materialized (
    select o.id as order_id,
           o.code as order_code,
           o.type as order_type,
           o.customer_name,
           o.delivery_date,
           o.status as order_status,
           o.product_group_id
      from public.orders o
  ),
  expedition_flags as materialized (
    select flag.order_id, flag.exp_concluded
      from public.order_exp_concluded_bulk(
        array(select o.order_id from visible_orders o)
      ) flag
  ),
  candidate_orders as materialized (
    select o.*,
           coalesce(expedition.exp_concluded, false) as exp_concluded
      from visible_orders o
      left join expedition_flags expedition on expedition.order_id = o.order_id
     where o.order_status in ('PLANEJADO', 'EM_PRODUCAO')
        or coalesce(expedition.exp_concluded, false)
  ),
  root_metrics as (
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
       and oi.parent_order_item_id is null
      join public.production_processes pp on pp.order_item_id = oi.id
      join public.processes process
        on process.id = pp.process_id
       and process.code = 'EXP'
     group by oi.order_id
  ),
  eligible_orders as (
    select o.*,
           metrics.quantity,
           metrics.weight_kg,
           sequence.position,
           expedition.completed_at as exp_completed_at
      from candidate_orders o
      join root_metrics metrics on metrics.order_id = o.order_id
      left join order_sequence sequence on sequence.order_id = o.order_id
      left join expedition_state expedition on expedition.order_id = o.order_id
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
      join public.order_items oi on oi.order_id = eligible.order_id
      join public.production_processes pp on pp.order_item_id = oi.id
      join active_processes active on active.id = pp.process_id
     group by oi.order_id, pp.process_id
  ),
  mp_state as (
    select oi.order_id,
           count(*) as applicable_count,
           bool_and(pp.status = 'CONCLUIDO') as all_concluded,
           bool_or(
             pp.status = 'CONCLUIDO'
             or coalesce(pp.quantity_completed, 0) > 0
           ) as has_receipt
      from eligible_orders eligible
      join public.order_items oi on oi.order_id = eligible.order_id
      join public.production_processes pp on pp.order_item_id = oi.id
      join public.processes process
        on process.id = pp.process_id
       and process.code = 'MP'
     where pp.status <> 'NAO_APLICAVEL'
     group by oi.order_id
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
           order_row.exp_completed_at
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

-- EXP completion used to compact and rewrite every active OF inside the
-- production_processes UPDATE transaction. The status/sequence is independent
-- of relative active priority: preserve active seq values (gaps are valid),
-- and clear only the sequence of OFs that have just become fully expedited.
-- A manual save_process_schedule still compacts the active queue.
drop trigger if exists production_processes_resequence_expedition
  on public.production_processes;
drop function if exists public.production_process_expedition_resequence();

create function public.production_process_expedition_clear_sequence()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_changed_order_ids uuid[];
  v_newly_expedited_order_ids uuid[];
begin
  select array_agg(distinct item.order_id)
    into v_changed_order_ids
    from new_rows new_process
    join old_rows old_process on old_process.id = new_process.id
    join public.processes process on process.id = new_process.process_id
    join public.order_items item on item.id = new_process.order_item_id
   where process.code = 'EXP'
     and old_process.status = 'NAO_INICIADO'
     and new_process.status = 'CONCLUIDO';

  if coalesce(cardinality(v_changed_order_ids), 0) = 0 then
    return null;
  end if;

  select array_agg(expedition.order_id)
    into v_newly_expedited_order_ids
    from public.order_exp_concluded_bulk(v_changed_order_ids) expedition
   where expedition.exp_concluded;

  if coalesce(cardinality(v_newly_expedited_order_ids), 0) > 0 then
    update public.order_items item
       set seq = null
     where item.order_id = any(v_newly_expedited_order_ids)
       and item.seq is not null;
  end if;

  return null;
end;
$$;

revoke execute on function public.production_process_expedition_clear_sequence()
  from public, anon, authenticated;

create trigger production_processes_clear_expedited_sequence
  after update on public.production_processes
  referencing old table as old_rows new table as new_rows
  for each statement
  execute function public.production_process_expedition_clear_sequence();
