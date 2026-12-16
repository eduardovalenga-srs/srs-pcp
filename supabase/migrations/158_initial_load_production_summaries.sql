-- 158) Resumos da Fábrica 1/2 no carregamento inicial
--
-- Os cards passam a usar agregações compactas no banco. A regra de atraso
-- continua usando as janelas reais do sequenciamento calculadas no servidor;
-- os ids de OF com início vencido são enviados às RPCs abaixo.

create or replace function public.get_child_items_schedule_kit_overdue_totals(
  p_search text default null,
  p_order_code text default null,
  p_customer text default null,
  p_child_item text default null,
  p_description text default null,
  p_material text default null,
  p_parent_ids uuid[] default null,
  p_delivery_from date default null,
  p_delivery_to date default null,
  p_process_id uuid default null,
  p_process_status text default null,
  p_seq integer default null,
  p_qty_min numeric default null,
  p_qty_max numeric default null,
  p_weight_min numeric default null,
  p_weight_max numeric default null,
  p_weight_unit_min numeric default null,
  p_weight_unit_max numeric default null,
  p_scheduled_order_ids uuid[] default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with candidates as materialized (
    select oi.id,
           oi.order_id,
           oi.parent_order_item_id,
           oi.parent_item,
           oi.description,
           oi.delivery_date,
           oi.seq,
           oi.quantity as planned_quantity,
           oi.unit_weight_kg as unit_weight,
           oi.total_weight_kg as planned_weight,
           o.delivery_date as order_delivery_date
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
     where oi.parent_order_item_id is not null
       and not public.order_kit_concluded(o.id)
       and (
         o.status in ('PLANEJADO', 'EM_PRODUCAO')
         or (
           p_process_status = 'CONCLUIDO'
           and exists (
             select 1
               from public.processes selected_process
              where selected_process.id = p_process_id
                and selected_process.code = 'EXP'
           )
         )
       )
       and (p_search is null
            or oi.description ilike '%' || p_search || '%'
            or coalesce(oi.parent_item, '') ilike '%' || p_search || '%')
       and (p_order_code is null or o.code ilike '%' || p_order_code || '%')
       and (p_customer is null or coalesce(o.customer_name, '') ilike '%' || p_customer || '%')
       and (p_child_item is null or coalesce(oi.parent_item, '') ilike '%' || p_child_item || '%')
       and (p_description is null or oi.description ilike '%' || p_description || '%')
       and (p_material is null or exists (
             select 1
               from public.order_item_materials m
              where m.order_item_id = oi.id
                and m.description ilike '%' || p_material || '%'))
       and (p_parent_ids is null or oi.parent_order_item_id = any (p_parent_ids))
       and (p_delivery_from is null or oi.delivery_date >= p_delivery_from)
       and (p_delivery_to is null or oi.delivery_date <= p_delivery_to)
       and (p_process_id is null or exists (
             select 1
               from public.production_processes pp
              where pp.order_item_id = oi.id
                and pp.process_id = p_process_id
                and (p_process_status is null or pp.status = p_process_status)))
       and (p_process_id is not null or p_process_status is null or exists (
             select 1
               from public.production_processes pp
              where pp.order_item_id = oi.id
                and pp.status = p_process_status))
  ),
  candidate_parents as materialized (
    select distinct parent_order_item_id as parent_id
      from candidates
  ),
  parent_balance as materialized (
    select parent.id as item_id,
           parent.quantity as planned,
           greatest(coalesce(parent.quantity, 0) - coalesce(shipped.quantity, 0), 0) as pending
      from candidate_parents cp
      join public.order_items parent
        on parent.id = cp.parent_id
       and parent.parent_order_item_id is null
      left join lateral (
        select coalesce(sum(ri.quantity), 0)::numeric as quantity
          from public.romaneio_items ri
          join public.romaneios r
            on r.id = ri.romaneio_id
           and r.status = 'CONFIRMADO'
         where ri.order_item_id = parent.id
      ) shipped on true
  ),
  filtered as materialized (
    select c.id,
           c.order_id,
           c.parent_item,
           c.description,
           c.seq,
           case when pb.planned > 0
                then c.planned_quantity * pb.pending / pb.planned
                else c.planned_quantity end as quantity,
           c.unit_weight,
           case when pb.planned > 0
                then c.planned_weight * pb.pending / pb.planned
                else c.planned_weight end as total_weight
      from candidates c
      left join parent_balance pb on pb.item_id = c.parent_order_item_id
  ),
  grouped_metrics as materialized (
    select f.order_id,
           coalesce(nullif(btrim(f.parent_item), ''), btrim(f.description)) as group_key,
           min(f.seq) as seq_min,
           coalesce(sum(coalesce(f.quantity, 0)), 0) as quantity,
           coalesce(sum(coalesce(f.total_weight, 0)), 0) as total_weight,
           max(f.unit_weight) as unit_weight_max
      from filtered f
     group by f.order_id,
              coalesce(nullif(btrim(f.parent_item), ''), btrim(f.description))
  ),
  grouped as materialized (
    select g.*
      from grouped_metrics g
     where (p_seq is null or g.seq_min = p_seq)
       and (p_qty_min is null or g.quantity >= p_qty_min)
       and (p_qty_max is null or g.quantity <= p_qty_max)
       and (p_weight_min is null or g.total_weight >= p_weight_min)
       and (p_weight_max is null or g.total_weight <= p_weight_max)
       and (p_weight_unit_min is null
            or (g.unit_weight_max is not null and g.unit_weight_max >= p_weight_unit_min))
       and (p_weight_unit_max is null
            or (g.unit_weight_max is not null and g.unit_weight_max <= p_weight_unit_max))
  ),
  kit_status as materialized (
    select f.order_id,
           coalesce(nullif(btrim(f.parent_item), ''), btrim(f.description)) as group_key,
           case
             when count(*) filter (where pp.status <> 'NAO_APLICAVEL') = 0
               then 'NAO_APLICAVEL'
             when count(*) filter (where pp.status = 'CONCLUIDO') =
                  count(*) filter (where pp.status <> 'NAO_APLICAVEL')
               then 'CONCLUIDO'
             else 'NAO_INICIADO'
           end as status
      from filtered f
      join public.production_processes pp on pp.order_item_id = f.id
      join public.processes pr
        on pr.id = pp.process_id
       and pr.code = 'KIT'
     group by f.order_id,
              coalesce(nullif(btrim(f.parent_item), ''), btrim(f.description))
  ),
  overdue_groups as (
    select g.quantity, g.total_weight
      from grouped g
      join kit_status kit
        on kit.order_id = g.order_id
       and kit.group_key = g.group_key
     where g.order_id = any(coalesce(p_scheduled_order_ids, '{}'::uuid[]))
       and kit.status not in ('CONCLUIDO', 'NAO_APLICAVEL')
  )
  select jsonb_build_object(
    'records', count(*),
    'qty', coalesce(sum(quantity), 0),
    'weight', coalesce(sum(total_weight), 0)
  )
    from overdue_groups;
$$;

revoke execute on function public.get_child_items_schedule_kit_overdue_totals(
  text, text, text, text, text, text, uuid[], date, date, uuid, text,
  integer, numeric, numeric, numeric, numeric, numeric, numeric, uuid[]
) from public, anon;
grant execute on function public.get_child_items_schedule_kit_overdue_totals(
  text, text, text, text, text, text, uuid[], date, date, uuid, text,
  integer, numeric, numeric, numeric, numeric, numeric, numeric, uuid[]
) to authenticated;

create or replace function public.get_fabrica1_expedition_totals()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with exp_items as (
    select oi.id,
           oi.quantity,
           oi.unit_weight_kg,
           oi.total_weight_kg,
           coalesce(shipped.quantity, 0) as shipped_quantity
      from public.order_items oi
      join public.production_processes pp
        on pp.order_item_id = oi.id
       and pp.status = 'CONCLUIDO'
      join public.processes pr
        on pr.id = pp.process_id
       and pr.code = 'EXP'
      left join lateral (
        select coalesce(sum(ri.quantity), 0)::numeric as quantity
          from public.romaneio_items ri
          join public.romaneios r
            on r.id = ri.romaneio_id
           and r.status = 'CONFIRMADO'
         where ri.order_item_id = oi.id
      ) shipped on true
     where oi.parent_order_item_id is null
  )
  select jsonb_build_object(
    'count', count(*),
    'qty', coalesce(sum(greatest(coalesce(quantity, 0) - shipped_quantity, 0)), 0),
    'weight', coalesce(sum(
      case
        when total_weight_kg is null then 0
        else greatest(total_weight_kg - shipped_quantity * coalesce(unit_weight_kg, 0), 0)
      end
    ), 0)
  )
    from exp_items;
$$;

revoke execute on function public.get_fabrica1_expedition_totals() from public, anon;
grant execute on function public.get_fabrica1_expedition_totals() to authenticated;

create or replace function public.get_fabrica2_filtered_summary(
  p_search text default null,
  p_order_status text default null,
  p_process_code text default null,
  p_process_status text default null,
  p_delivery_filter text default 'ALL',
  p_today date default current_date,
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
  p_order_family_abbreviation text default null,
  p_acab_overdue_order_ids uuid[] default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with root_items as materialized (
    select oi.id,
           oi.order_id,
           oi.family,
           oi.parent_item,
           oi.description,
           oi.quantity,
           oi.unit_weight_kg,
           oi.total_weight_kg,
           coalesce(oi.delivery_date, o.delivery_date) as delivery_date,
           oi.status as item_status,
           oi.op,
           oi.seq,
           o.code as order_code,
           o.customer_name,
           o.status as order_status,
           o.product_group_id,
           pg.family_abbreviation as order_family_abbreviation
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      left join public.product_groups pg on pg.id = o.product_group_id
     where oi.parent_order_item_id is null
       and (
         (p_order_status is null and o.status in ('PLANEJADO', 'EM_PRODUCAO'))
         or p_order_status = '__ALL__'
         or o.status = p_order_status
       )
       and (p_order_code is null or o.code ilike '%' || p_order_code || '%')
       and (p_customer is null or coalesce(o.customer_name, '') ilike '%' || p_customer || '%')
       and (p_order_family_abbreviation is null
            or coalesce(pg.family_abbreviation, '') ilike '%' || p_order_family_abbreviation || '%')
  ),
  root_processes as materialized (
    select pp.order_item_id as item_id,
           ri.order_id,
           pr.code,
           pp.status
      from root_items ri
      join public.production_processes pp
        on pp.order_item_id = ri.id
      join public.processes pr
        on pr.id = pp.process_id
  ),
  item_expedition as (
    select ri.id as item_id,
           ri.order_id,
           coalesce(bool_or(rp.code = 'EXP' and rp.status = 'CONCLUIDO'), false) as exp_done
      from root_items ri
      left join root_processes rp on rp.item_id = ri.id
     group by ri.id, ri.order_id
  ),
  order_expedition as (
    select rp.order_id,
           count(*) filter (where rp.status <> 'NAO_APLICAVEL') as applicable_count,
           count(*) filter (where rp.status = 'CONCLUIDO') as concluded_count
      from root_processes rp
     where rp.code = 'EXP'
     group by rp.order_id
  ),
  root_candidates as materialized (
    select ri.*,
           coalesce(ie.exp_done, false) as exp_done,
           coalesce(oe.applicable_count > 0
                    and oe.concluded_count = oe.applicable_count, false) as order_exp_concluded,
           ri.order_family_abbreviation
      from root_items ri
      left join item_expedition ie on ie.item_id = ri.id
      left join order_expedition oe on oe.order_id = ri.order_id
     where (
         (p_order_status is null and ri.order_status in ('PLANEJADO', 'EM_PRODUCAO'))
         or p_order_status = '__ALL__'
         or ri.order_status = p_order_status
       )
       and not coalesce(
         oe.applicable_count > 0
         and oe.concluded_count = oe.applicable_count,
         false
       )
       and (p_search is null
            or ri.order_code ilike '%' || p_search || '%'
            or coalesce(ri.family, '') ilike '%' || p_search || '%'
            or coalesce(ri.parent_item, '') ilike '%' || p_search || '%'
            or ri.description ilike '%' || p_search || '%')
       and (p_family is null or coalesce(ri.family, '') ilike '%' || p_family || '%')
       and (p_parent_item is null or coalesce(ri.parent_item, '') ilike '%' || p_parent_item || '%')
       and (p_description is null or ri.description ilike '%' || p_description || '%')
       and (p_delivery_from is null or ri.delivery_date >= p_delivery_from)
       and (p_delivery_to is null or ri.delivery_date <= p_delivery_to)
       and (p_seq is null or ri.seq = p_seq)
       and (p_op is null or coalesce(ri.op, '') ilike '%' || p_op || '%')
       and (
         p_process_code is null
         or exists (
           select 1
             from root_processes process_filter
            where process_filter.item_id = ri.id
              and process_filter.code = p_process_code
              and (
                (p_process_status is null and process_filter.status <> 'NAO_APLICAVEL')
                or process_filter.status = p_process_status
              )
         )
       )
       and (
         p_process_status is null
         or p_process_code is not null
         or exists (
           select 1
             from root_processes process_filter
            where process_filter.item_id = ri.id
              and process_filter.status = p_process_status
         )
       )
       and (
         case coalesce(p_delivery_filter, 'ALL')
           when 'OVERDUE' then
             ri.delivery_date is not null
             and ri.delivery_date < coalesce(p_today, current_date)
             and not coalesce(ie.exp_done, false)
           when 'TODAY' then ri.delivery_date = coalesce(p_today, current_date)
           when 'NEXT_7_DAYS' then
             ri.delivery_date >= coalesce(p_today, current_date)
             and ri.delivery_date <= (coalesce(p_today, current_date) + 7)
           when 'NEXT_30_DAYS' then
             ri.delivery_date >= coalesce(p_today, current_date)
             and ri.delivery_date <= (coalesce(p_today, current_date) + 30)
           else true
         end
       )
  ),
  pending_rows as materialized (
    select r.*,
           greatest(coalesce(r.quantity, 0) - coalesce(shipped.quantity, 0), 0) as pending_quantity,
           case when r.total_weight_kg is null then null
                else greatest(
                  r.total_weight_kg - coalesce(shipped.quantity, 0) * coalesce(r.unit_weight_kg, 0),
                  0
                )
           end as pending_weight
      from root_candidates r
      left join lateral (
        select coalesce(sum(ri.quantity), 0)::numeric as quantity
          from public.romaneio_items ri
          join public.romaneios shipment
            on shipment.id = ri.romaneio_id
           and shipment.status = 'CONFIRMADO'
         where ri.order_item_id = r.id
      ) shipped on true
  ),
  filtered_rows as materialized (
    select row.*,
           acab.status as acab_status
      from pending_rows row
      left join public.processes acab_process
        on acab_process.code = 'ACAB'
      left join public.production_processes acab
        on acab.order_item_id = row.id
       and acab.process_id = acab_process.id
     where (p_qty_min is null or row.pending_quantity >= p_qty_min)
       and (p_qty_max is null or row.pending_quantity <= p_qty_max)
       and (p_weight_min is null or row.unit_weight_kg >= p_weight_min)
       and (p_weight_max is null or row.unit_weight_kg <= p_weight_max)
  ),
  totals as (
    select count(*) filter (
             where order_id = any(coalesce(p_acab_overdue_order_ids, '{}'::uuid[]))
               and acab_status is not null
               and acab_status <> 'NAO_APLICAVEL'
               and acab_status <> 'CONCLUIDO'
           ) as overdue_records,
           coalesce(sum(pending_quantity) filter (
             where order_id = any(coalesce(p_acab_overdue_order_ids, '{}'::uuid[]))
               and acab_status is not null
               and acab_status <> 'NAO_APLICAVEL'
               and acab_status <> 'CONCLUIDO'
           ), 0) as overdue_qty,
           coalesce(sum(coalesce(pending_weight, 0)) filter (
             where order_id = any(coalesce(p_acab_overdue_order_ids, '{}'::uuid[]))
               and acab_status is not null
               and acab_status <> 'NAO_APLICAVEL'
               and acab_status <> 'CONCLUIDO'
           ), 0) as overdue_weight,
           count(*) filter (where acab_status = 'CONCLUIDO') as acabamento_records,
           coalesce(sum(pending_quantity) filter (where acab_status = 'CONCLUIDO'), 0) as acabamento_qty,
           coalesce(sum(coalesce(pending_weight, 0)) filter (where acab_status = 'CONCLUIDO'), 0) as acabamento_weight
      from filtered_rows
  )
  select jsonb_build_object(
    'overdue', jsonb_build_object(
      'records', overdue_records,
      'qty', overdue_qty,
      'weight', overdue_weight
    ),
    'acabamento', jsonb_build_object(
      'records', acabamento_records,
      'qty', acabamento_qty,
      'weight', acabamento_weight
    )
  )
    from totals;
$$;

revoke execute on function public.get_fabrica2_filtered_summary(
  text, text, text, text, text, date, text, text, text, text, text,
  numeric, numeric, numeric, numeric, date, date, integer, text, text, uuid[]
) from public, anon;
grant execute on function public.get_fabrica2_filtered_summary(
  text, text, text, text, text, date, text, text, text, text, text,
  numeric, numeric, numeric, numeric, date, date, integer, text, text, uuid[]
) to authenticated;
