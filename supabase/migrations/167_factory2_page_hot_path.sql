-- 167) Reduce F?brica 2 page work: limit process aggregation to roots and
-- replace one order_exp_concluded() invocation per row with one set-based call
-- over the filtered candidate orders. Signatures and result shape stay intact.
begin;

CREATE OR REPLACE FUNCTION public.get_production_rows(p_search text DEFAULT NULL::text, p_order_status text DEFAULT NULL::text, p_process_code text DEFAULT NULL::text, p_process_status text DEFAULT NULL::text, p_delivery_filter text DEFAULT 'ALL'::text, p_today date DEFAULT NULL::date, p_sort text DEFAULT 'delivery_date'::text, p_sort_dir text DEFAULT 'asc'::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50, p_order_code text DEFAULT NULL::text, p_customer text DEFAULT NULL::text, p_family text DEFAULT NULL::text, p_parent_item text DEFAULT NULL::text, p_description text DEFAULT NULL::text, p_qty_min numeric DEFAULT NULL::numeric, p_qty_max numeric DEFAULT NULL::numeric, p_weight_min numeric DEFAULT NULL::numeric, p_weight_max numeric DEFAULT NULL::numeric, p_delivery_from date DEFAULT NULL::date, p_delivery_to date DEFAULT NULL::date, p_seq integer DEFAULT NULL::integer, p_op text DEFAULT NULL::text)
 RETURNS TABLE(total_count bigint, weight_total numeric, qty_total numeric, overdue_count bigint, overdue_qty numeric, overdue_weight numeric, expedition_count bigint, expedition_qty numeric, expedition_weight numeric, order_item_id uuid, order_id uuid, order_code text, order_type text, customer_name text, order_status text, family text, parent_item text, description text, quantity numeric, unit_weight_kg numeric, delivery_date date, item_status text, op text, overdue boolean, processes jsonb, family_totals jsonb, seq integer)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  v_today date := coalesce(p_today, current_date);
  v_sort_expr text;
  v_sort_dir text;
  v_sql text;
begin
  v_sort_dir := case when lower(coalesce(p_sort_dir, 'asc')) = 'desc' then 'desc' else 'asc' end;

  v_sort_expr := case p_sort
    when 'seq'            then 'j.seq asc nulls last, j.deliv'
    when 'delivery_date'  then 'j.deliv'
    when 'order_code'     then 'j.ord_code'
    when 'order_type'     then 'j.ord_type'
    when 'order_status'   then 'j.ord_status'
    -- 043: coluna "Cli." (o header já mandava ?ordem=customer).
    when 'customer'       then 'j.cust'
    when 'family'         then 'j.family'
    when 'parent_item'    then 'j.parent_item'
    when 'description'    then 'j.descr'
    when 'quantity'       then 'j.qty'
    when 'unit_weight_kg' then 'j.unit_w'
    when 'item_status'    then 'j.item_status'
    when 'op'             then 'j.op'
    when 'overdue'        then 'j.overdue'
    else null
  end;

  -- Ordenação por coluna de processo (código existente no catálogo)
  if v_sort_expr is null then
    if exists (select 1 from public.processes pr where pr.code = p_sort) then
      v_sort_expr :=
        '(select case xp.pstatus '
        || 'when ''CONCLUIDO'' then 1 '
        || 'when ''NAO_INICIADO'' then 2 '
        || 'else 3 end '
        || 'from process_rows xp '
        || 'where xp.pid = j.item_id and xp.pcode = ' || quote_literal(p_sort) || ' limit 1)';
    else
      v_sort_expr := 'j.deliv';
    end if;
  end if;

  v_sql := $q$
    with process_rows as (
      select
        pp.order_item_id as pid,
        pr.code as pcode,
        pp.id as pp_id,
        pp.status as pstatus,
        pp.quantity_planned as pq_planned,
        pp.quantity_completed as pq_done,
        pp.notes as pnotes,
        pp.completed_at as p_completed
      from public.production_processes pp join public.processes pr on pr.id = pp.process_id join public.order_items scope_oi on scope_oi.id = pp.order_item_id join public.orders scope_o on scope_o.id = scope_oi.order_id where (($2 is null and scope_o.status in ('PLANEJADO', 'EM_PRODUCAO')) or $2 = '__ALL__' or scope_o.status = $2)
        and scope_oi.parent_order_item_id is null
    ),
    -- 024: agregação UMA vez por item.
    proc_agg as (
      select
        r.pid,
        coalesce(
          jsonb_object_agg(
            r.pcode,
            jsonb_build_object(
              'id', r.pp_id,
              'status', r.pstatus,
              'quantityPlanned', r.pq_planned,
              'quantityCompleted', r.pq_done,
              'notes', r.pnotes,
              'completedAt', r.p_completed
            ) order by r.pcode
          ),
          '{}'::jsonb
        ) as processes,
        bool_or(r.pcode = 'EXP' and r.pstatus = 'CONCLUIDO') as exp_done
      from process_rows r
      group by r.pid
    ),
    -- 039: KIT agregado dos FILHOS do item raiz. Um único registro por
    -- item raiz (left join em filtered); null = sem filho com KIT.
    kit_children as (
      select
        oi.parent_order_item_id as root_id,
        pp.status as pstatus,
        pp.quantity_planned as pq_planned,
        pp.quantity_completed as pq_done,
        pp.completed_at as p_completed
      from public.order_items oi
      join public.production_processes pp on pp.order_item_id = oi.id
      join public.processes pr on pr.id = pp.process_id and pr.code = 'KIT'
      where oi.parent_order_item_id is not null
        and exists (select 1 from public.orders scope_kit_o
                     where scope_kit_o.id = oi.order_id
                       and (($2 is null and scope_kit_o.status in ('PLANEJADO', 'EM_PRODUCAO'))
                            or $2 = '__ALL__' or scope_kit_o.status = $2))
    ),
    kit_agg as (
      select
        kc.root_id as root_id,
        -- pior situação entre os APLICÁVEIS: 1 = CONCLUIDO, 2 = NAO_INICIADO;
        -- NAO_APLICAVEL fica de fora (max null => nenhum aplicável).
        max(case kc.pstatus
              when 'CONCLUIDO' then 1
              when 'NAO_INICIADO' then 2
            end) as worst_rank,
        count(*) filter (where kc.pstatus <> 'NAO_APLICAVEL') as applicable,
        coalesce(sum(coalesce(kc.pq_planned, 0)) filter (where kc.pstatus <> 'NAO_APLICAVEL'), 0) as planned,
        coalesce(sum(coalesce(kc.pq_done, 0)) filter (where kc.pstatus <> 'NAO_APLICAVEL'), 0) as completed,
        max(kc.p_completed) filter (where kc.pstatus = 'CONCLUIDO') as p_completed
      from kit_children kc
      group by kc.root_id
    ),
    -- 054: SALDO derivado da expedição por item raiz — Σ das cargas dos
    -- romaneios CONFIRMADOS (qtd expedida × peso unitário). Nada é
    -- gravado: cancelar o romaneio restaura o planejado sozinho.
    shipped as (
      select
        oi.id as item_id,
        greatest(coalesce(oi.quantity, 0) - coalesce(s.shipped, 0), 0) as qty,
        case when oi.total_weight_kg is null then null
             else round(greatest(oi.total_weight_kg - coalesce(s.shipped, 0) * coalesce(oi.unit_weight_kg, 0), 0), 2)
        end as total_w
      from public.order_items oi
      join public.orders scope_ship_o on scope_ship_o.id = oi.order_id left join lateral (select coalesce(sum(ri.quantity), 0)::numeric as shipped from public.romaneio_items ri join public.romaneios r on r.id = ri.romaneio_id where ri.order_item_id = oi.id and r.status = 'CONFIRMADO') s on true where oi.parent_order_item_id is null and (($2 is null and scope_ship_o.status in ('PLANEJADO', 'EM_PRODUCAO')) or $2 = '__ALL__' or scope_ship_o.status = $2)
    ),
    candidate_rows as materialized (
      select
        oi.id as item_id,
        oi.order_id as ord_id,
        coalesce(oi.family, '') as family,
        coalesce(oi.parent_item, '') as parent_item,
        oi.description as descr,
        -- 054: a linha passa a somar o SALDO (o 023 continua a base do peso).
        sh.qty as qty,
        oi.unit_weight_kg as unit_w,
        sh.total_w as total_w,
        coalesce(oi.delivery_date, o.delivery_date) as deliv,
        oi.status as item_status,
        oi.op as op,
        oi.seq as seq,
        o.code as ord_code,
        o.type as ord_type,
        o.status as ord_status,
        coalesce(o.customer_name, '') as cust,
        coalesce(p.exp_done, false) as exp_done,
        -- 039: processos do raiz COM o KIT sobrescrito pelo agregado dos
        -- filhos quando houver filho com KIT aplicável (senão, o KIT do
        -- raiz — normalmente NAO_APLICAVEL — continua como estava).
        case
          when ka.applicable > 0 then
            coalesce(p.processes, '{}'::jsonb) || jsonb_build_object(
              'KIT',
              jsonb_build_object(
                'id', null,
                -- 039: sinaliza ao frontend que a célula é SOMENTE LEITURA
                -- (agregada dos filhos — a marcação acontece na Fábrica 1).
                'aggregated', true,
                'status', case ka.worst_rank
                            when 1 then 'CONCLUIDO'
                            when 2 then 'NAO_INICIADO'
                            else 'NAO_APLICAVEL'
                          end,
                'quantityPlanned', ka.planned,
                'quantityCompleted', ka.completed,
                'notes', null,
                'completedAt', case when ka.worst_rank = 1 then ka.p_completed end
              )
            )
          else coalesce(p.processes, '{}'::jsonb)
        end as processes
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      left join proc_agg p on p.pid = oi.id
      left join kit_agg ka on ka.root_id = oi.id
      left join shipped sh on sh.item_id = oi.id
      where oi.parent_order_item_id is null
        and (($2 is null and o.status in ('PLANEJADO', 'EM_PRODUCAO')) or $2 = '__ALL__' or o.status = $2)
        and (
          $1 is null
          or o.code ilike '%' || $1 || '%'
          or coalesce(oi.family, '') ilike '%' || $1 || '%'
          or coalesce(oi.parent_item, '') ilike '%' || $1 || '%'
          or oi.description ilike '%' || $1 || '%'
        )
        and (
          $3 is null
          or exists (
            select 1 from process_rows x
            where x.pid = oi.id
              and x.pcode = $3
              and (case when $4 is null then x.pstatus <> 'NAO_APLICAVEL' else x.pstatus = $4 end)
          )
        )
        and ($4 is null or $3 is not null
          or exists (select 1 from process_rows x where x.pid = oi.id and x.pstatus = $4))
        and (
          case $5
            when 'OVERDUE' then
              coalesce(oi.delivery_date, o.delivery_date) is not null
              and coalesce(oi.delivery_date, o.delivery_date) < $6::date
              and not coalesce(p.exp_done, false)
            when 'TODAY' then coalesce(oi.delivery_date, o.delivery_date) = $6::date
            when 'NEXT_7_DAYS' then
              coalesce(oi.delivery_date, o.delivery_date) >= $6::date
              and coalesce(oi.delivery_date, o.delivery_date) <= (($6::date + 7))
            when 'NEXT_30_DAYS' then
              coalesce(oi.delivery_date, o.delivery_date) >= $6::date
              and coalesce(oi.delivery_date, o.delivery_date) <= (($6::date + 30))
            else true
          end
        )
        and ($9 is null or o.code ilike '%' || $9 || '%')
        and ($10 is null or coalesce(o.customer_name, '') ilike '%' || $10 || '%')
        and ($11 is null or coalesce(oi.family, '') ilike '%' || $11 || '%')
        and ($12 is null or coalesce(oi.parent_item, '') ilike '%' || $12 || '%')
        and ($13 is null or oi.description ilike '%' || $13 || '%')
        and ($14 is null or sh.qty >= $14)
        and ($15 is null or sh.qty <= $15)
        and ($16 is null or (oi.unit_weight_kg is not null and oi.unit_weight_kg >= $16))
        and ($17 is null or (oi.unit_weight_kg is not null and oi.unit_weight_kg <= $17))
        and ($18 is null or (coalesce(oi.delivery_date, o.delivery_date) is not null
                             and coalesce(oi.delivery_date, o.delivery_date) >= $18))
        and ($19 is null or (coalesce(oi.delivery_date, o.delivery_date) is not null
                             and coalesce(oi.delivery_date, o.delivery_date) <= $19))
        and ($20 is null or (oi.seq is not null and oi.seq = $20))
        and ($21 is null or coalesce(oi.op, '') ilike '%' || $21 || '%')
    ),
    exp_flags as materialized (
      select flag.order_id, flag.exp_concluded
        from public.order_exp_concluded_bulk(
          array(select distinct candidate.ord_id from candidate_rows candidate)
        ) flag
    ),
    filtered as materialized (
      select candidate.*
        from candidate_rows candidate
        join exp_flags exp on exp.order_id = candidate.ord_id
       where not coalesce(exp.exp_concluded, false)
    )
    select
      count(*) over() as total_count,
      coalesce(sum(coalesce(j.total_w, 0)) over(), 0) as weight_total,
      coalesce(sum(coalesce(j.qty, 0)) over(), 0) as qty_total,
      -- 041: cards "Atrasados"/"Expedição" sobre o FILTRADO inteiro.
      -- Mesma regra da coluna `overdue` por linha (entrega vencida +
      -- EXPEDIÇÃO pendente); janela computada antes do limit.
      count(*) filter (where j.deliv is not null and j.deliv < $6::date and not j.exp_done) over() as overdue_count,
      coalesce(sum(coalesce(j.qty, 0)) filter (where j.deliv is not null and j.deliv < $6::date and not j.exp_done) over(), 0) as overdue_qty,
      coalesce(sum(coalesce(j.total_w, 0)) filter (where j.deliv is not null and j.deliv < $6::date and not j.exp_done) over(), 0) as overdue_weight,
      count(*) filter (where j.exp_done) over() as expedition_count,
      coalesce(sum(coalesce(j.qty, 0)) filter (where j.exp_done) over(), 0) as expedition_qty,
      coalesce(sum(coalesce(j.total_w, 0)) filter (where j.exp_done) over(), 0) as expedition_weight,
      j.item_id, j.ord_id, j.ord_code, j.ord_type, j.cust, j.ord_status,
      j.family, j.parent_item, j.descr, j.qty, j.unit_w, j.deliv, j.item_status,
      j.op,
      (j.deliv is not null and j.deliv < $6::date and not j.exp_done) as overdue,
      coalesce(j.processes, '{}'::jsonb) as processes,
      coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'family', g.family,
              'qty', g.qty,
              'weight', g.weight
            )
            order by g.qty desc, g.family asc
          )
          from (
            select nullif(btrim(j2.family), '') as family,
                   sum(coalesce(j2.qty, 0)) as qty,
                   sum(coalesce(j2.total_w, 0)) as weight
            from filtered j2
            group by nullif(btrim(j2.family), '')
          ) g
        ),
        '[]'::jsonb
      ) as family_totals,
      j.seq
    from filtered j
  $q$;

  v_sql := v_sql
    || ' order by ' || v_sort_expr || ' ' || v_sort_dir
    || ' nulls last, j.ord_code asc, j.parent_item asc nulls last, j.item_id asc'
    || ' limit $7 offset $8';

  return query execute v_sql
    using
      nullif(p_search, ''),
      nullif(p_order_status, ''),
      nullif(p_process_code, ''),
      nullif(p_process_status, ''),
      coalesce(p_delivery_filter, 'ALL'),
      v_today,
      greatest(coalesce(p_limit, 50), 1),
      greatest(coalesce(p_offset, 0), 0),
      nullif(p_order_code, ''),
      nullif(p_customer, ''),
      nullif(p_family, ''),
      nullif(p_parent_item, ''),
      nullif(p_description, ''),
      p_qty_min,
      p_qty_max,
      p_weight_min,
      p_weight_max,
      p_delivery_from,
      p_delivery_to,
      p_seq,
      nullif(p_op, '');
end;
$function$
;

commit;
