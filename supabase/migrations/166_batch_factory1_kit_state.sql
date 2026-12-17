-- 166) Batch KIT conclusion once per distinct order in Factory 1 RPCs.
-- Complete function definitions replace historical catalog-text patching.
begin;

create or replace function public.order_kit_concluded_bulk(p_order_ids uuid[])
returns table (order_id uuid, kit_concluded boolean)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with auth_context as materialized (
    select auth.uid() is null or (
      public.current_profile_is_internal()
      and (
        public.current_profile_has_permission('orders.view')
        or public.current_profile_has_permission('production.view')
        or public.current_profile_has_permission('production.edit')
        or public.current_profile_has_permission('production.update_status')
      )
    ) as can_read_kit
  ),
  requested as materialized (
    select distinct requested_ids.id as order_id
      from unnest(coalesce(p_order_ids, '{}'::uuid[])) as requested_ids(id)
     where requested_ids.id is not null
  ),
  kit_state as (
    select requested.order_id,
           count(production.id) filter (
             where process.id is not null and production.status <> 'NAO_APLICAVEL'
           ) as applicable_count,
           count(production.id) filter (
             where process.id is not null
               and production.status <> 'NAO_APLICAVEL'
               and production.status <> 'CONCLUIDO'
           ) as pending_count
      from requested
      left join public.order_items item
        on item.order_id = requested.order_id
       and item.parent_order_item_id is not null
      left join public.production_processes production
        on production.order_item_id = item.id
      left join public.processes process
        on process.id = production.process_id
       and process.code = 'KIT'
     group by requested.order_id
  )
  select state.order_id,
         auth_context.can_read_kit
         and state.applicable_count > 0
         and state.pending_count = 0
    from kit_state state
    cross join auth_context;
$$;

revoke all on function public.order_kit_concluded_bulk(uuid[]) from public, anon;
grant execute on function public.order_kit_concluded_bulk(uuid[]) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_child_item_groups_page(p_search text DEFAULT NULL::text, p_order_code text DEFAULT NULL::text, p_customer text DEFAULT NULL::text, p_child_item text DEFAULT NULL::text, p_description text DEFAULT NULL::text, p_material text DEFAULT NULL::text, p_parent_ids uuid[] DEFAULT NULL::uuid[], p_delivery_from date DEFAULT NULL::date, p_delivery_to date DEFAULT NULL::date, p_process_id uuid DEFAULT NULL::uuid, p_process_status text DEFAULT NULL::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50, p_seq integer DEFAULT NULL::integer, p_qty_min numeric DEFAULT NULL::numeric, p_qty_max numeric DEFAULT NULL::numeric, p_weight_min numeric DEFAULT NULL::numeric, p_weight_max numeric DEFAULT NULL::numeric, p_weight_unit_min numeric DEFAULT NULL::numeric, p_weight_unit_max numeric DEFAULT NULL::numeric, p_sort text DEFAULT 'seq'::text, p_sort_dir text DEFAULT 'asc'::text, p_kit_overdue boolean DEFAULT false, p_process_overdue boolean DEFAULT false, p_process_code text DEFAULT 'ALL'::text, p_today date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  v_sort_expr text;
  v_sort_dir text;
  v_order text;
  v_sql text;
  v_result jsonb;
begin
  v_sort_dir := case when lower(coalesce(p_sort_dir, 'asc')) = 'desc' then 'desc' else 'asc' end;

  v_sort_expr := case p_sort
    when 'seq'            then 'g.seq_min asc nulls last, g.delivery_key'
    when 'order_code'     then 'g.ord_code'
    when 'customer'       then 'g.cust'
    when 'child_item'     then 'g.gkey'
    when 'materials'      then 'g.mat_desc'
    when 'quantity'       then 'g.qty'
    when 'unit_weight_kg' then 'g.uw_max'
    when 'weight_total'   then 'g.weight'
    when 'delivery_date'  then 'g.delivery_key'
    else null
  end;

  if v_sort_expr is null then
    if p_sort = 'MP' then
      v_sort_expr := '(select coalesce(gp.worst_rank, 3) from group_parent_mp gp '
        || 'where gp.ord_id = g.order_id and gp.gkey = g.gkey limit 1)';
    elsif exists (select 1 from public.processes pr where pr.code = p_sort) then
      v_sort_expr := '(select coalesce(gr.worst_rank, 3) from group_proc_rank gr '
        || 'where gr.ord_id = g.order_id and gr.gkey = g.gkey '
        || 'and gr.pcode = ' || quote_literal(p_sort) || ' limit 1)';
    end if;
  end if;

  v_order := case
    when v_sort_expr is null then 'g.seq_min nulls last, g.delivery_key nulls last, g.gkey'
    when p_sort = 'seq' then v_sort_expr || ' ' || v_sort_dir || ' nulls last, g.ord_code asc, g.gkey asc'
    else v_sort_expr || ' ' || v_sort_dir || ' nulls last, g.ord_code asc, g.gkey asc'
  end;

  v_sql := $q$
    with
    candidates as materialized (
      select oi.id, oi.order_id, oi.parent_item, oi.parent_order_item_id,
             oi.description, oi.delivery_date, oi.seq,
             oi.quantity as planned_quantity,
             oi.unit_weight_kg as unit_w,
             oi.total_weight_kg as planned_total_w,
             o.delivery_date as order_delivery_date,
             o.code as ord_code,
             coalesce(o.customer_name, '') as cust,
             coalesce((select min(btrim(m.description))
                         from public.order_item_materials m
                        where m.order_item_id = oi.id), '') as mat_desc
        from public.order_items oi
        join public.orders o on o.id = oi.order_id
       where oi.parent_order_item_id is not null and (o.status in ('PLANEJADO', 'EM_PRODUCAO') or ($11::text = 'CONCLUIDO' and exists (select 1 from public.processes selected_process where selected_process.id = $10::uuid and selected_process.code = 'EXP')))
         and ($1::text is null or oi.description ilike '%' || $1::text || '%'
              or coalesce(oi.parent_item, '') ilike '%' || $1::text || '%')
         and ($2::text is null or o.code ilike '%' || $2::text || '%')
         and ($3::text is null or coalesce(o.customer_name, '') ilike '%' || $3::text || '%')
         and ($4::text is null or coalesce(oi.parent_item, '') ilike '%' || $4::text || '%')
         and ($5::text is null or oi.description ilike '%' || $5::text || '%')
         and ($6::text is null or exists (
               select 1 from public.order_item_materials m
                where m.order_item_id = oi.id
                  and m.description ilike '%' || $6::text || '%'))
         and ($7::uuid[] is null or oi.parent_order_item_id = any ($7::uuid[]))
         and ($8::date is null or oi.delivery_date >= $8::date)
         and ($9::date is null or oi.delivery_date <= $9::date)
         and ($10::uuid is null or exists (
               select 1 from public.production_processes pp
                where pp.order_item_id = oi.id and pp.process_id = $10::uuid
                  and ($11::text is null or pp.status = $11::text)))
         and ($10::uuid is not null or $11::text is null or exists (
               select 1 from public.production_processes pp
                where pp.order_item_id = oi.id and pp.status = $11::text))
    ),
    kit_flags as materialized (
      select flag.order_id, flag.kit_concluded
        from public.order_kit_concluded_bulk(
          array(select distinct candidate.order_id from candidates candidate)
        ) flag
    ),
    eligible_candidates as materialized (
      select candidate.*
        from candidates candidate
        join kit_flags kit on kit.order_id = candidate.order_id
       where not coalesce(kit.kit_concluded, false)
    ),
    candidate_parents as materialized (
      select distinct parent_order_item_id as parent_id from eligible_candidates
    ),
    parent_balance as materialized (
      select parent.id as item_id,
             parent.quantity as planned,
             greatest(coalesce(parent.quantity, 0) - coalesce(shipped.quantity, 0), 0) as qty
        from candidate_parents cp
        join public.order_items parent
          on parent.id = cp.parent_id
         and parent.parent_order_item_id is null
        left join lateral (
          select coalesce(sum(ri.quantity), 0)::numeric as quantity
            from public.romaneio_items ri
            join public.romaneios r on r.id = ri.romaneio_id and r.status = 'CONFIRMADO'
           where ri.order_item_id = parent.id
        ) shipped on true
    ),
    filtered as materialized (
      select c.id, c.order_id, c.parent_item, c.parent_order_item_id,
             c.description, c.delivery_date, c.seq,
             case when pb.planned > 0 then c.planned_quantity * pb.qty / pb.planned
                  else c.planned_quantity end as quantity,
             c.unit_w,
             case when pb.planned > 0 then round(c.planned_total_w * pb.qty / pb.planned, 2)
                  else c.planned_total_w end as total_w,
             c.order_delivery_date, c.ord_code, c.cust, c.mat_desc
        from eligible_candidates c
        left join parent_balance pb on pb.item_id = c.parent_order_item_id
    ),
     group_process_status as (
      select f.order_id as ord_id,
             coalesce(nullif(btrim(f.parent_item), ''), btrim(f.description)) as gkey,
             pr.code as pcode,
             case
               when count(*) filter (where pp.status <> 'NAO_APLICAVEL') = 0 then 'NAO_APLICAVEL'
               when count(*) filter (where pp.status = 'CONCLUIDO') =
                    count(*) filter (where pp.status <> 'NAO_APLICAVEL') then 'CONCLUIDO'
               else 'NAO_INICIADO'
             end as status
        from filtered f
        join public.production_processes pp on pp.order_item_id = f.id
        join public.processes pr on pr.id = pp.process_id
       group by f.order_id, coalesce(nullif(btrim(f.parent_item), ''), btrim(f.description)), pr.code
     ),
     kit_catalog as materialized (
       select id, code, display_order
         from public.processes
        where code = 'KIT' and active
     ),
     kit_total_duration as materialized (
       select kit.id as kit_process_id,
              sum(case when scheduled.duration_days is null or scheduled.duration_days < 1
                       then 1 else floor(scheduled.duration_days)::integer end)::integer as business_days
         from kit_catalog kit
         join public.processes scheduled
           on scheduled.active
          and (scheduled.display_order > kit.display_order
               or (scheduled.display_order = kit.display_order and scheduled.code >= kit.code))
        group by kit.id
     ),
     group_kit_skipped_duration as materialized (
       select status.ord_id,
              status.gkey,
              sum(case when scheduled.duration_days is null or scheduled.duration_days < 1
                       then 1 else floor(scheduled.duration_days)::integer end)::integer as skipped_days
         from group_process_status status
         join public.processes scheduled
           on scheduled.code = status.pcode and scheduled.active
         join kit_catalog kit
           on (scheduled.display_order > kit.display_order
               or (scheduled.display_order = kit.display_order and scheduled.code >= kit.code))
        where status.status = 'NAO_APLICAVEL'
        group by status.ord_id, status.gkey
     ),
     grouped as (
      select order_id,
             coalesce(nullif(btrim(parent_item), ''), btrim(description)) as gkey,
             min(coalesce(delivery_date, order_delivery_date)) as delivery_key,
             min(seq) as seq_min,
             min(ord_code) as ord_code,
             min(cust) as cust,
             min(mat_desc) as mat_desc,
             coalesce(sum(coalesce(quantity, 0)), 0) as qty,
             coalesce(sum(coalesce(total_w, 0)), 0) as weight,
             min(unit_w) as uw_min,
             max(unit_w) as uw_max
        from filtered
       group by order_id, coalesce(nullif(btrim(parent_item), ''), btrim(description))
      having ($14::integer is null or min(seq) = $14::integer)
         and ($15::numeric is null or coalesce(sum(coalesce(quantity, 0)), 0) >= $15::numeric)
         and ($16::numeric is null or coalesce(sum(coalesce(quantity, 0)), 0) <= $16::numeric)
         and ($17::numeric is null or coalesce(sum(coalesce(total_w, 0)), 0) >= $17::numeric)
         and ($18::numeric is null or coalesce(sum(coalesce(total_w, 0)), 0) <= $18::numeric)
         and ($19::numeric is null or (max(unit_w) is not null
                                         and max(unit_w) >= $19::numeric))
         and ($20::numeric is null or (max(unit_w) is not null
                                         and max(unit_w) <= $20::numeric))
    ),
    proc_ranks as (
      select f.order_id as ord_id,
             coalesce(nullif(btrim(f.parent_item), ''), btrim(f.description)) as gkey,
             pr.code as pcode,
             case pp.status when 'CONCLUIDO' then 1 when 'NAO_INICIADO' then 2 else 3 end as rank
        from filtered f
        join public.production_processes pp on pp.order_item_id = f.id
        join public.processes pr on pr.id = pp.process_id
    ),
    group_proc_rank as (
      select ord_id, gkey, pcode,
             case when count(*) filter (where rank = 2) > 0 then 2
                  when count(*) filter (where rank = 1) > 0 then 1 else 3 end as worst_rank
        from proc_ranks
       group by ord_id, gkey, pcode
    ),
    parent_mp_rank as (
      select f.order_id as ord_id,
             coalesce(nullif(btrim(f.parent_item), ''), btrim(f.description)) as gkey,
             case pp.status when 'CONCLUIDO' then 1 when 'NAO_INICIADO' then 2 else 3 end as rank
        from filtered f
        join public.production_processes pp on pp.order_item_id = f.parent_order_item_id
        join public.processes pr on pr.id = pp.process_id and pr.code = 'MP'
       where f.parent_order_item_id is not null
    ),
    group_parent_mp as (
      select ord_id, gkey,
             case when count(*) filter (where rank = 2) > 0 then 2
                  when count(*) filter (where rank = 1) > 0 then 1 else 3 end as worst_rank
        from parent_mp_rank
       group by ord_id, gkey
    ),
     group_kit_schedule as (
       select g.*,
              kit_catalog.id as kit_process_id,
              kit.status as kit_status,
              greatest(
                coalesce(kit_total_duration.business_days, 0) - coalesce(kit_skipped.skipped_days, 0),
                0
              ) as kit_business_days
         from grouped g
         left join kit_catalog on true
         left join group_process_status kit
           on kit.ord_id = g.order_id and kit.gkey = g.gkey and kit.pcode = 'KIT'
         left join kit_total_duration
           on kit_total_duration.kit_process_id = kit_catalog.id
         left join group_kit_skipped_duration kit_skipped
           on kit_skipped.ord_id = g.order_id and kit_skipped.gkey = g.gkey
     ),
     due_groups as (
       select g.*,
              case
                when g.delivery_key is null or g.kit_process_id is null or g.kit_status is null
                  or g.kit_status in ('CONCLUIDO', 'NAO_APLICAVEL') then false
                else public.sub_business_days(
                       g.delivery_key,
                       g.kit_business_days
                     ) < coalesce($26::date, current_date)
              end as kit_is_overdue,
             case when not coalesce($24::boolean, false) or g.delivery_key is null then false else exists (
               select 1
                 from group_process_status target_status
                 join public.processes target on target.code = target_status.pcode and target.active
                where target_status.ord_id = g.order_id and target_status.gkey = g.gkey
                  and target_status.status not in ('CONCLUIDO', 'NAO_APLICAVEL')
                  and (($25::text = 'ALL' and target.code <> 'MP') or target.code = $25::text)
                  and public.sub_business_days(
                         g.delivery_key,
                         coalesce((
                           select sum(case when scheduled.duration_days is null or scheduled.duration_days < 1
                                           then 1 else floor(scheduled.duration_days)::integer end)
                             from public.processes scheduled
                             left join group_process_status scheduled_status
                               on scheduled_status.ord_id = g.order_id
                              and scheduled_status.gkey = g.gkey
                              and scheduled_status.pcode = scheduled.code
                            where scheduled.active
                             and (scheduled.display_order > target.display_order
                                  or (scheduled.display_order = target.display_order and scheduled.code >= target.code))
                             and coalesce(scheduled_status.status, 'NAO_INICIADO') <> 'NAO_APLICAVEL'
                        ), 0)::integer
                      ) < coalesce($26::date, current_date)
             ) end as process_is_overdue
         from group_kit_schedule g
     ),
    eligible as (
      select * from due_groups
       where (not coalesce($23::boolean, false) or kit_is_overdue)
         and (not coalesce($24::boolean, false) or process_is_overdue)
    ),
    page_base as (
      select * from eligible g
       order by $ORDER$
       limit greatest(coalesce($13::integer, 50), 0)
       offset greatest(coalesce($12::integer, 0), 0)
    ),
    page as (
      select g.*,
             (select array_agg(f.id order by coalesce(nullif(btrim(f.parent_item), ''), btrim(f.description)), f.id)
                from filtered f
               where f.order_id = g.order_id
                 and coalesce(nullif(btrim(f.parent_item), ''), btrim(f.description)) = g.gkey) as item_ids
        from page_base g
    ),
    totals as (
      select count(*) as total,
             coalesce(sum(qty), 0) as qty_total,
             coalesce(sum(weight), 0) as weight_total,
             count(*) filter (where kit_is_overdue) as overdue_records,
             coalesce(sum(qty) filter (where kit_is_overdue), 0) as overdue_qty,
             coalesce(sum(weight) filter (where kit_is_overdue), 0) as overdue_weight
        from eligible
    )
    select jsonb_build_object(
      'total', totals.total,
      'qtyTotal', totals.qty_total,
      'weightTotal', totals.weight_total,
      'kitOverdue', jsonb_build_object(
        'records', totals.overdue_records,
        'qty', totals.overdue_qty,
        'weight', totals.overdue_weight
      ),
      'groups', coalesce((
        select jsonb_agg(jsonb_build_object(
          'orderId', g.order_id,
          'key', g.gkey,
          'itemIds', g.item_ids
        ) order by $ORDER$)
        from page g
      ), '[]'::jsonb)
    )
      from totals
  $q$;

  v_sql := replace(v_sql, '$ORDER$', v_order);
  execute v_sql into v_result using
    p_search, p_order_code, p_customer, p_child_item, p_description, p_material,
    p_parent_ids, p_delivery_from, p_delivery_to, p_process_id, p_process_status,
    greatest(coalesce(p_offset, 0), 0), greatest(coalesce(p_limit, 50), 0),
    p_seq, p_qty_min, p_qty_max, p_weight_min, p_weight_max,
    p_weight_unit_min, p_weight_unit_max, p_sort, p_sort_dir,
    p_kit_overdue, p_process_overdue, coalesce(p_process_code, 'ALL'), p_today;

  return v_result;
end;
$function$;


CREATE OR REPLACE FUNCTION public.get_child_items_schedule_kit_overdue_totals(p_search text DEFAULT NULL::text, p_order_code text DEFAULT NULL::text, p_customer text DEFAULT NULL::text, p_child_item text DEFAULT NULL::text, p_description text DEFAULT NULL::text, p_material text DEFAULT NULL::text, p_parent_ids uuid[] DEFAULT NULL::uuid[], p_delivery_from date DEFAULT NULL::date, p_delivery_to date DEFAULT NULL::date, p_process_id uuid DEFAULT NULL::uuid, p_process_status text DEFAULT NULL::text, p_seq integer DEFAULT NULL::integer, p_qty_min numeric DEFAULT NULL::numeric, p_qty_max numeric DEFAULT NULL::numeric, p_weight_min numeric DEFAULT NULL::numeric, p_weight_max numeric DEFAULT NULL::numeric, p_weight_unit_min numeric DEFAULT NULL::numeric, p_weight_unit_max numeric DEFAULT NULL::numeric, p_scheduled_order_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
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
     where oi.parent_order_item_id is not null and oi.order_id = any(coalesce(p_scheduled_order_ids, '{}'::uuid[]))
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
  kit_flags as materialized (
    select flag.order_id, flag.kit_concluded
      from public.order_kit_concluded_bulk(
        array(select distinct candidate.order_id from candidates candidate)
      ) flag
  ),
  eligible_candidates as materialized (
    select candidate.*
      from candidates candidate
      join kit_flags kit on kit.order_id = candidate.order_id
     where not coalesce(kit.kit_concluded, false)
  ),
  candidate_parents as materialized (
    select distinct parent_order_item_id as parent_id
      from eligible_candidates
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
      from eligible_candidates c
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
$function$;


commit;
