-- 168) Apply sequenced-schedule overdue cuts in SQL before paging.
-- The regular production RPC is evaluated once per full filtered set, rather
-- than being re-run for every page collected by the application.
begin;

create or replace function public.get_production_rows_scheduled(
  p_search text default null,
  p_order_status text default null,
  p_process_code text default null,
  p_process_status text default null,
  p_delivery_filter text default 'ALL',
  p_today date default current_date,
  p_sort text default 'delivery_date',
  p_sort_dir text default 'asc',
  p_offset integer default 0,
  p_limit integer default 50,
  p_order_code text default null,
  p_customer text default null,
  p_family text default null,
  p_parent_item text default null,
  p_description text default null,
  p_qty_min numeric default null,
  p_qty_max numeric default null,
  p_weight_min numeric default null,
  p_weight_max numeric default null,
  p_delivery_from date default null,
  p_delivery_to date default null,
  p_seq integer default null,
  p_op text default null,
  p_filter_acab_overdue boolean default false,
  p_filter_process_overdue boolean default false,
  p_acab_overdue_order_ids uuid[] default null,
  p_process_overdue_by_code jsonb default null
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, public
as $function$
  with all_rows as materialized (
    select to_jsonb(row_data) - 'ordinality' as row_data,
           row_data.ordinality
      from public.get_production_rows(
        p_search => p_search,
        p_order_status => p_order_status,
        p_process_code => p_process_code,
        p_process_status => p_process_status,
        p_delivery_filter => coalesce(p_delivery_filter, 'ALL'),
        p_today => p_today,
        p_sort => p_sort,
        p_sort_dir => p_sort_dir,
        p_offset => 0,
        p_limit => 2147483647,
        p_order_code => p_order_code,
        p_customer => p_customer,
        p_family => p_family,
        p_parent_item => p_parent_item,
        p_description => p_description,
        p_qty_min => p_qty_min,
        p_qty_max => p_qty_max,
        p_weight_min => p_weight_min,
        p_weight_max => p_weight_max,
        p_delivery_from => p_delivery_from,
        p_delivery_to => p_delivery_to,
        p_seq => p_seq,
        p_op => p_op
      ) with ordinality as row_data
  ),
  selected as materialized (
    select all_rows.*,
           (all_rows.row_data -> 'processes' -> 'ACAB' ->> 'status') as acab_status
      from all_rows
     where (
       not coalesce(p_filter_acab_overdue, false)
       or (
         (all_rows.row_data ->> 'order_id')::uuid =
           any(coalesce(p_acab_overdue_order_ids, '{}'::uuid[]))
         and all_rows.row_data -> 'processes' -> 'ACAB' ->> 'status'
             not in ('NAO_APLICAVEL', 'CONCLUIDO')
       )
     )
       and (
        not coalesce(p_filter_process_overdue, false)
        or (
          exists (
            select 1
              from jsonb_each(coalesce(p_process_overdue_by_code, '{}'::jsonb)) scheduled
              join jsonb_each(coalesce(all_rows.row_data -> 'processes', '{}'::jsonb)) process
                on process.key = scheduled.key
             where (all_rows.row_data ->> 'order_id')::uuid =
                     any(array(
                       select jsonb_array_elements_text(scheduled.value)::uuid
                     ))
               and process.value ->> 'status' not in ('NAO_APLICAVEL', 'CONCLUIDO')
          )
        )
       )
  ),
  metrics as (
    select count(*) as total,
           coalesce(sum(coalesce((row_data ->> 'quantity')::numeric, 0)), 0) as qty_total,
           coalesce(sum(
             case
               when row_data ->> 'unit_weight_kg' is null then 0
               else round(
                 coalesce((row_data ->> 'quantity')::numeric, 0)
                 * round((row_data ->> 'unit_weight_kg')::numeric, 2),
                 2
               )
             end
           ), 0) as weight_total,
           count(*) filter (
             where (row_data ->> 'order_id')::uuid =
                     any(coalesce(p_acab_overdue_order_ids, '{}'::uuid[]))
               and acab_status not in ('NAO_APLICAVEL', 'CONCLUIDO')
           ) as overdue_records,
           coalesce(sum(coalesce((row_data ->> 'quantity')::numeric, 0)) filter (
             where (row_data ->> 'order_id')::uuid =
                     any(coalesce(p_acab_overdue_order_ids, '{}'::uuid[]))
               and acab_status not in ('NAO_APLICAVEL', 'CONCLUIDO')
           ), 0) as overdue_qty,
           coalesce(sum(
             case
               when row_data ->> 'unit_weight_kg' is null then 0
               else round(
                 coalesce((row_data ->> 'quantity')::numeric, 0)
                 * round((row_data ->> 'unit_weight_kg')::numeric, 2),
                 2
               )
             end
           ) filter (
             where (row_data ->> 'order_id')::uuid =
                     any(coalesce(p_acab_overdue_order_ids, '{}'::uuid[]))
               and acab_status not in ('NAO_APLICAVEL', 'CONCLUIDO')
           ), 0) as overdue_weight,
           count(*) filter (where acab_status = 'CONCLUIDO') as acabamento_records,
           coalesce(sum(coalesce((row_data ->> 'quantity')::numeric, 0))
             filter (where acab_status = 'CONCLUIDO'), 0) as acabamento_qty,
           coalesce(sum(
             case
               when row_data ->> 'unit_weight_kg' is null then 0
               else round(
                 coalesce((row_data ->> 'quantity')::numeric, 0)
                 * round((row_data ->> 'unit_weight_kg')::numeric, 2),
                 2
               )
             end
           ) filter (where acab_status = 'CONCLUIDO'), 0) as acabamento_weight,
           count(*) filter (
             where row_data -> 'processes' -> 'EXP' ->> 'status' = 'CONCLUIDO'
           ) as expedition_records,
           coalesce(sum(coalesce((row_data ->> 'quantity')::numeric, 0)) filter (
             where row_data -> 'processes' -> 'EXP' ->> 'status' = 'CONCLUIDO'
           ), 0) as expedition_qty,
           coalesce(sum(
             case
               when row_data ->> 'unit_weight_kg' is null then 0
               else round(
                 coalesce((row_data ->> 'quantity')::numeric, 0)
                 * round((row_data ->> 'unit_weight_kg')::numeric, 2),
                 2
               )
             end
           ) filter (
             where row_data -> 'processes' -> 'EXP' ->> 'status' = 'CONCLUIDO'
           ), 0) as expedition_weight
      from selected
  ),
  page as (
    select row_data, ordinality
      from selected
     order by ordinality
     limit greatest(coalesce(p_limit, 50), 1)
    offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'total', metrics.total,
    'qtyTotal', metrics.qty_total,
    'weightTotal', metrics.weight_total,
    'overdue', jsonb_build_object(
      'records', metrics.overdue_records,
      'qty', metrics.overdue_qty,
      'weight', metrics.overdue_weight
    ),
    'acabamento', jsonb_build_object(
      'records', metrics.acabamento_records,
      'qty', metrics.acabamento_qty,
      'weight', metrics.acabamento_weight
    ),
    'expedition', jsonb_build_object(
      'records', metrics.expedition_records,
      'qty', metrics.expedition_qty,
      'weight', metrics.expedition_weight
    ),
    'rows', coalesce(
      (select jsonb_agg(page.row_data order by page.ordinality) from page),
      '[]'::jsonb
    )
  )
    from metrics;
$function$;

revoke all on function public.get_production_rows_scheduled(
  text, text, text, text, text, date, text, text, integer, integer, text, text,
  text, text, text, numeric, numeric, numeric, numeric, date, date, integer, text,
  boolean, boolean, uuid[], jsonb
) from public, anon;
grant execute on function public.get_production_rows_scheduled(
  text, text, text, text, text, date, text, text, integer, integer, text, text,
  text, text, text, numeric, numeric, numeric, numeric, date, date, integer, text,
  boolean, boolean, uuid[], jsonb
) to authenticated;

commit;
