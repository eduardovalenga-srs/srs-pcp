-- =============================================================
-- 178) Reduz o escopo de get_production_rows_by_order
--
-- A definição herdada das migrações 025/054/084 agregava todos os
-- itens raiz, todos os processos de produção e todos os romaneios
-- confirmados antes de aplicar os filtros da Gestão de OF. Também
-- chamava order_fully_shipped() por OF durante o filtro.
--
-- Esta migração preserva a assinatura, os filtros, a ordenação, os
-- totalizadores, os cards e as regras de negócio, mas:
--   1. aplica primeiro os filtros que dependem apenas da OF e da
--      busca em itens;
--   2. calcula a baixa confirmada somente para itens raiz das OFs
--      candidatas e exclui as OFs totalmente baixadas antes das
--      agregações de processos;
--   3. calcula métricas de raiz, EXP e processos apenas para as OFs
--      candidatas/filtradas.
--
-- O índice único (order_item_id, process_id) existente em
-- production_processes já cobre os acessos por item. Não criamos outro
-- índice concorrente sem planos reais que justifiquem o custo adicional
-- de armazenamento e escrita.
-- =============================================================
begin;

create or replace function public.get_production_rows_by_order(
  p_search text default null,
  p_order_status text default null,
  p_process_code text default null,
  p_process_status text default null,
  p_delivery_filter text default 'ALL',
  p_today date default null,
  p_sort text default 'delivery_date',
  p_sort_dir text default 'asc',
  p_offset integer default 0,
  p_limit integer default 50,
  -- filtros por coluna
  p_order_code text default null,
  p_customer text default null,
  p_qty_min numeric default null,
  p_qty_max numeric default null,
  p_weight_min numeric default null,
  p_weight_max numeric default null,
  -- período de entrega (inclusivo, lados opcionais)
  p_delivery_from date default null,
  p_delivery_to date default null,
  -- 038: seq da OF por igualdade (menor seq entre os itens raiz)
  p_seq integer default null
)
returns table (
  total_count bigint,
  weight_total numeric,
  qty_total numeric,
  -- 041: cards "Atrasados"/"Expedição" sobre as OFs FILTRADAS,
  -- contando ITENS RAIZ (mesma unidade dos cards de antes).
  overdue_count bigint,
  overdue_qty numeric,
  overdue_weight numeric,
  expedition_count bigint,
  expedition_qty numeric,
  expedition_weight numeric,
  order_id uuid,
  order_code text,
  order_type text,
  customer_name text,
  order_status text,
  delivery_date date,
  quantity numeric,
  weight_kg numeric,
  overdue boolean,
  processes jsonb,
  -- 036: menor seq entre os itens raiz da OF (null = sem número)
  seq integer,
  -- 037: quebra por família dos itens raiz das OFs filtradas
  family_totals jsonb
)
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_today date := coalesce(p_today, current_date);
  v_sort_expr text;
  v_sort_dir text;
  v_sql text;
begin
  v_sort_dir := case when lower(coalesce(p_sort_dir, 'asc')) = 'desc' then 'desc' else 'asc' end;

  v_sort_expr := case p_sort
    -- 036: ordem do planejamento com desempate na entrega (ver 035/F2).
    when 'seq'           then 'j.seq_min asc nulls last, j.deliv'
    when 'delivery_date' then 'j.deliv'
    when 'order_code'    then 'j.ord_code'
    when 'order_type'    then 'j.ord_type'
    when 'order_status'  then 'j.ord_status'
    -- 043: coluna "Cli." da gestão.
    when 'customer'      then 'j.cust'
    when 'quantity'      then 'j.qty'
    when 'weight_total'  then 'j.wt'
    when 'overdue'       then 'j.overdue'
    -- 043: DP (data de proposta) — espelho de orderProposalDate.
    when 'proposal_date' then
      '(case'
      || ' when coalesce((select ma.applicable from proc_agg ma'
      || '                 where ma.ord_id = j.ord_id and ma.pcode = ''MP''), 0) > 0'
      || '  and coalesce((select ma.worst_rank from proc_agg ma'
      || '                 where ma.ord_id = j.ord_id and ma.pcode = ''MP''), 2) <> 1'
      || ' then public.add_business_days($6::date,'
      || '   (select coalesce(sum(case when pr.duration_days is null or pr.duration_days < 1'
      || '                             then 1 else floor(pr.duration_days) end), 0)'
      || '    from proc_agg pa'
      || '    join public.processes pr on pr.code = pa.pcode'
      || '    where pa.ord_id = j.ord_id and pa.pcode <> ''MP'' and pa.applicable > 0)::integer)'
      || ' else null end)'
    else null
  end;

  -- Ordenação por coluna de processo (código existente no catálogo):
  -- usa o pior rank agregado da OF (1 = tudo concluído … 5 = nada
  -- aplicável, que vai por último).
  if v_sort_expr is null then
    if exists (select 1 from public.processes pr where pr.code = p_sort) then
      v_sort_expr :=
        '(select coalesce(s.worst_rank, 5) '
        || 'from proc_agg s '
        || 'where s.ord_id = j.ord_id and s.pcode = ' || quote_literal(p_sort) || ' limit 1)';
    else
      v_sort_expr := 'j.deliv';
    end if;
  end if;

  v_sql := $q$
    with
    auth_context as materialized (
      select (
        auth.uid() is null
        or (
          public.current_profile_is_internal()
          and (
            public.current_profile_has_permission('orders.view')
            or public.current_profile_has_permission('romaneio.view')
            or public.current_profile_has_permission('romaneio.edit')
          )
        )
      ) as can_read_fully_shipped
    ),
    base_orders as materialized (
      select o.id as ord_id,
             o.code as ord_code,
             o.type as ord_type,
             o.status as ord_status,
             coalesce(o.customer_name, '') as cust,
             o.delivery_date as deliv
        from public.orders o
       where ($2 is null or o.status = $2)
         and (
           $1 is null
           or o.code ilike '%' || $1 || '%'
           or coalesce(o.customer_name, '') ilike '%' || $1 || '%'
           or exists (
             select 1 from public.order_items si
              where si.order_id = o.id
                and (coalesce(si.family, '') ilike '%' || $1 || '%'
                     or coalesce(si.parent_item, '') ilike '%' || $1 || '%'
                     or si.description ilike '%' || $1 || '%')
           )
         )
         and (
           ($5 <> 'OVERDUE' or (o.delivery_date is not null and o.delivery_date < $6::date))
           and case $5
             when 'TODAY' then o.delivery_date = $6::date
             when 'NEXT_7_DAYS' then
               o.delivery_date >= $6::date and o.delivery_date <= ($6::date + 7)
             when 'NEXT_30_DAYS' then
               o.delivery_date >= $6::date and o.delivery_date <= ($6::date + 30)
             else true
           end
         )
         and ($9 is null or o.code ilike '%' || $9 || '%')
         and ($10 is null or coalesce(o.customer_name, '') ilike '%' || $10 || '%')
         and ($15 is null or (o.delivery_date is not null and o.delivery_date >= $15))
         and ($16 is null or (o.delivery_date is not null and o.delivery_date <= $16))
         and exists (
           select 1 from public.order_items root
            where root.order_id = o.id
              and root.parent_order_item_id is null
         )
    ),
    candidate_roots as materialized (
      select oi.id as pid,
             oi.order_id as ord_id,
             oi.quantity as planned_qty,
             oi.total_weight_kg as planned_wt,
             oi.unit_weight_kg,
             oi.seq,
             oi.family,
             oi.delivery_date as item_delivery
        from base_orders bo
        join public.order_items oi on oi.order_id = bo.ord_id
       where oi.parent_order_item_id is null
    ),
    confirmed_shipped as materialized (
      select ri.order_item_id as item_id,
             sum(ri.quantity)::numeric as shipped
        from candidate_roots cr
        join public.romaneio_items ri on ri.order_item_id = cr.pid
        join public.romaneios r on r.id = ri.romaneio_id
       where r.status = 'CONFIRMADO'
       group by ri.order_item_id
    ),
    fully_shipped_orders as materialized (
      select cr.ord_id,
             auth.can_read_fully_shipped
             and not bool_or(coalesce(sh.shipped, 0) < cr.planned_qty) as fully_shipped
        from candidate_roots cr
        cross join auth_context auth
        left join confirmed_shipped sh on sh.item_id = cr.pid
       group by cr.ord_id, auth.can_read_fully_shipped
    ),
    candidate_orders as materialized (
      select bo.ord_id, bo.ord_code, bo.ord_type, bo.ord_status, bo.cust, bo.deliv
        from base_orders bo
        left join fully_shipped_orders fs on fs.ord_id = bo.ord_id
       where not coalesce(fs.fully_shipped, false)
    ),
    root_items as materialized (
      select cr.pid,
             cr.ord_id,
             -- 054: a OF soma o SALDO (planejado − expedido) por item.
             greatest(coalesce(cr.planned_qty, 0) - coalesce(sh.shipped, 0), 0) as qty,
             case when cr.planned_wt is null then null
                  else round(greatest(
                    cr.planned_wt - coalesce(sh.shipped, 0) * coalesce(cr.unit_weight_kg, 0),
                    0
                  ), 2)
             end as wt,
             cr.seq,
             cr.family,
             cr.item_delivery
        from candidate_orders co
        join candidate_roots cr on cr.ord_id = co.ord_id
        left join confirmed_shipped sh on sh.item_id = cr.pid
    ),
    order_agg as materialized (
      select ri.ord_id,
             coalesce(sum(ri.qty), 0) as qty,
             coalesce(sum(ri.wt), 0) as wt,
             -- 036: seq da OF = menor seq entre os itens raiz.
             min(ri.seq) as seq_min
        from root_items ri
       group by ri.ord_id
    ),
    exp_done_items as materialized (
      select distinct ri.pid
        from root_items ri
        join public.production_processes pp on pp.order_item_id = ri.pid
        join public.processes pr on pr.id = pp.process_id
       where pr.code = 'EXP'
         and pp.status = 'CONCLUIDO'
    ),
    exp_by_order as materialized (
      select ri.ord_id,
             bool_and(coalesce(e.pid is not null, false)) as exp_done
        from root_items ri
        left join exp_done_items e on e.pid = ri.pid
       group by ri.ord_id
    ),
    item_kpi as materialized (
      select ri.ord_id,
             count(*) filter (
               where coalesce(ri.item_delivery, co.deliv) is not null
                 and coalesce(ri.item_delivery, co.deliv) < $6::date
                 and not coalesce(e.pid is not null, false)
             ) as overdue_count,
             coalesce(sum(coalesce(ri.qty, 0)) filter (
               where coalesce(ri.item_delivery, co.deliv) is not null
                 and coalesce(ri.item_delivery, co.deliv) < $6::date
                 and not coalesce(e.pid is not null, false)
             ), 0) as overdue_qty,
             coalesce(sum(coalesce(ri.wt, 0)) filter (
               where coalesce(ri.item_delivery, co.deliv) is not null
                 and coalesce(ri.item_delivery, co.deliv) < $6::date
                 and not coalesce(e.pid is not null, false)
             ), 0) as overdue_weight,
             count(*) filter (where coalesce(e.pid is not null, false)) as expedition_count,
             coalesce(sum(coalesce(ri.qty, 0)) filter (
               where coalesce(e.pid is not null, false)
             ), 0) as expedition_qty,
             coalesce(sum(coalesce(ri.wt, 0)) filter (
               where coalesce(e.pid is not null, false)
             ), 0) as expedition_weight
        from root_items ri
        join candidate_orders co on co.ord_id = ri.ord_id
        left join exp_done_items e on e.pid = ri.pid
       group by ri.ord_id
    ),
    pre_filtered as materialized (
      select co.ord_id,
             co.ord_code,
             co.ord_type,
             co.ord_status,
             co.cust,
             co.deliv,
             a.qty,
             coalesce(a.wt, 0) as wt,
             a.seq_min,
             coalesce(e.exp_done, false) as exp_done,
             (co.deliv is not null
              and co.deliv < $6::date
              and not coalesce(e.exp_done, false)) as overdue
        from candidate_orders co
        join order_agg a on a.ord_id = co.ord_id
        left join exp_by_order e on e.ord_id = co.ord_id
       where ($11 is null or a.qty >= $11)
         and ($12 is null or a.qty <= $12)
         and ($13 is null or (a.wt is not null and a.wt >= $13))
         and ($14 is null or (a.wt is not null and a.wt <= $14))
         and ($17 is null or a.seq_min = $17)
         and ($5 <> 'OVERDUE' or not coalesce(e.exp_done, false))
    ),
    scoped_rows as materialized (
      select oi.order_id as ord_id,
             (oi.parent_order_item_id is null) as is_root,
             pr.code as pcode,
             pp.status as pstatus,
             pp.quantity_planned as pq_planned,
             pp.quantity_completed as pq_done,
             pp.completed_at as p_completed
        from pre_filtered pf
        join public.order_items oi on oi.order_id = pf.ord_id
        join public.production_processes pp on pp.order_item_id = oi.id
        join public.processes pr on pr.id = pp.process_id
       -- 025 + 039: cadeia F1 e KIT leem os FILHOS; os demais
       -- processos (MP, PRÉ-MTG…EXP) vêm dos itens RAIZ.
       where (oi.parent_order_item_id is null)
         <> (pr.code in ('LASER', 'DB_CH', 'SERRA', 'DB_TB', 'PUNC', 'METALEIRA', 'FICEP', 'KIT'))
    ),
    filtered as materialized (
      select pf.*
        from pre_filtered pf
       where (
         $3 is null
         or exists (
           select 1 from scoped_rows x
            where x.ord_id = pf.ord_id
              and x.pcode = $3
              and (case when $4 is null then x.pstatus <> 'NAO_APLICAVEL' else x.pstatus = $4 end)
         )
       )
         and (
           $4 is null or $3 is not null
           or exists (
             select 1 from scoped_rows x
              where x.ord_id = pf.ord_id
                and x.pstatus = $4
           )
         )
    ),
    proc_agg as materialized (
      select s.ord_id,
             s.pcode,
             max(case s.pstatus
                   when 'CONCLUIDO' then 1
                   when 'NAO_INICIADO' then 2
                 end) as worst_rank,
             count(*) filter (where s.pstatus = 'CONCLUIDO') as done,
             count(*) filter (where s.pstatus <> 'NAO_APLICAVEL') as applicable,
             coalesce(sum(coalesce(s.pq_planned, 0)) filter (where s.pstatus <> 'NAO_APLICAVEL'), 0) as planned,
             coalesce(sum(coalesce(s.pq_done, 0)) filter (where s.pstatus <> 'NAO_APLICAVEL'), 0) as completed,
             max(s.p_completed) filter (where s.pstatus = 'CONCLUIDO') as p_completed
        from scoped_rows s
        join filtered f on f.ord_id = s.ord_id
       group by s.ord_id, s.pcode
    ),
    proc_json as materialized (
      select a.ord_id,
             coalesce(
               jsonb_object_agg(
                 a.pcode,
                 jsonb_build_object(
                   'status', case a.worst_rank
                               when 1 then 'CONCLUIDO'
                               when 2 then 'NAO_INICIADO'
                               else 'NAO_APLICAVEL'
                             end,
                   'done', a.done,
                   'applicable', a.applicable,
                   'quantityPlanned', a.planned,
                   'quantityCompleted', a.completed,
                   'completedAt', case when a.worst_rank = 1 then a.p_completed end
                 ) order by a.pcode
               ),
               '{}'::jsonb
             ) as processes
        from proc_agg a
       group by a.ord_id
    )
    select
      count(*) over() as total_count,
      coalesce(sum(j.wt) over(), 0) as weight_total,
      coalesce(sum(j.qty) over(), 0) as qty_total,
      coalesce(sum(ik.overdue_count) over(), 0)::bigint as overdue_count,
      coalesce(sum(ik.overdue_qty) over(), 0) as overdue_qty,
      coalesce(sum(ik.overdue_weight) over(), 0) as overdue_weight,
      coalesce(sum(ik.expedition_count) over(), 0)::bigint as expedition_count,
      coalesce(sum(ik.expedition_qty) over(), 0) as expedition_qty,
      coalesce(sum(ik.expedition_weight) over(), 0) as expedition_weight,
      j.ord_id, j.ord_code, j.ord_type, j.cust, j.ord_status, j.deliv,
      j.qty, j.wt, j.overdue,
      coalesce(p.processes, '{}'::jsonb) as processes,
      j.seq_min,
      coalesce(
        (
          select jsonb_agg(
            jsonb_build_object('family', g.family, 'qty', g.qty, 'weight', g.weight)
            order by g.qty desc, g.family asc
          )
          from (
            select nullif(btrim(ri.family), '') as family,
                   sum(coalesce(ri.qty, 0)) as qty,
                   sum(coalesce(ri.wt, 0)) as weight
            from root_items ri
            join filtered j2 on j2.ord_id = ri.ord_id
            group by nullif(btrim(ri.family), '')
          ) g
        ),
        '[]'::jsonb
      ) as family_totals
    from filtered j
    left join proc_json p on p.ord_id = j.ord_id
    left join item_kpi ik on ik.ord_id = j.ord_id
  $q$;

  v_sql := v_sql
    || ' order by ' || v_sort_expr || ' ' || v_sort_dir
    || ' nulls last, j.ord_code asc, j.ord_id asc'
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
      p_qty_min,
      p_qty_max,
      p_weight_min,
      p_weight_max,
      p_delivery_from,
      p_delivery_to,
      p_seq;
end;
$$;

revoke all on function public.get_production_rows_by_order(
  text, text, text, text, text, date, text, text, integer, integer,
  text, text, numeric, numeric, numeric, numeric, date, date, integer
) from public, anon;
grant execute on function public.get_production_rows_by_order(
  text, text, text, text, text, date, text, text, integer, integer,
  text, text, numeric, numeric, numeric, numeric, date, date, integer
) to authenticated;

commit;
