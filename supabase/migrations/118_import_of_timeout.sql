-- -------------------------------------------------------------
-- 118) Importação de OF grande sem timeout (statement_timeout / 57014)
--
-- A RPC `apply_of_import` aplicava o plano item a item: para cada pai,
-- filho e material executava SELECT/INSERT/UPDATE/DELETE próprios e
-- recriava a cadeia de `production_processes` por item. Em OFs grandes
-- (centenas de itens) o custo por linha estourava o `statement_timeout`
-- do Postgres (SQLSTATE 57014) e a importação inteira era revertida.
--
-- A 118 mantém a MESMA assinatura, o MESMO formato de plano e o MESMO
-- resultado (contadores, hierarquia, materiais e regras de processo por
-- prefixo de matéria-prima da 028/030/032/034/040), mas troca os laços
-- por operações em lote:
--
--   - pais: INSERT ... SELECT (só os ausentes) + UPDATE ... FROM;
--   - filhos: o mesmo, casando pelo pai resolvido em um mapa JSON;
--   - processos: um único INSERT ... SELECT por OF, com o status
--     calculado pelo prefixo da matéria-prima de cada item;
--   - materiais: DELETE em lote + INSERT ... SELECT;
--   - itens que sumiram do arquivo: um único DELETE final (como antes).
--
-- O que já existe continua intocado (processos já criados, progresso,
-- materiais de outros itens), exatamente como na versão da 071.
--
-- A gravação da MESMA OF é serializada com `pg_advisory_xact_lock`
-- (mesma estratégia da 116): duas importações concorrentes não criam
-- itens duplicados — não existe unique em (order_id, parent_item).
--
-- A função também fixa `statement_timeout = '60s'` SÓ para ela (recurso
-- documentado pelo Supabase): a role `authenticated` corta qualquer
-- statement em 8 s, e a gravação inteira é um único comando em lote.
-- As demais consultas continuam com o limite normal.
--
-- Código de item vazio passa a ser recusado: antes cada reimportação
-- INSERIA outra linha com `parent_item` nulo (o "=" nunca casa com
-- NULL), gerando lixo a cada execução. Os parsers (planilha e PDF)
-- sempre trazem código; o erro só aparece em plano inválido.
-- -------------------------------------------------------------
create or replace function public.apply_of_import(p_plan jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
-- Supabase corta a role `authenticated` em 8 s por statement. A gravação
-- da OF inteira é UM comando em lote; o timeout próprio (só desta função,
-- documentado pelo Supabase) evita o 57014 sem afetar as demais consultas.
set statement_timeout = '60s'
as $$
declare
  v_user_id uuid := auth.uid();
  v_op jsonb;
  v_parents jsonb;
  v_children jsonb;
  v_items jsonb;
  v_item_ids uuid[];
  v_parent_map jsonb;
  v_parent_existing uuid[];
  v_children_existing uuid[];
  v_action text;
  v_order_code text;
  v_order_id uuid;
  v_status text;
  v_n integer;
  v_bad_material text;
  v_orders_created integer := 0;
  v_orders_updated integer := 0;
  v_orders_skipped integer := 0;
  v_parents_created integer := 0;
  v_parents_updated integer := 0;
  v_children_created integer := 0;
  v_children_updated integer := 0;
  v_items_removed integer := 0;
begin
  if v_user_id is null then
    raise exception 'Sessão expirada. Entre novamente.';
  end if;

  if p_plan is null or jsonb_typeof(p_plan -> 'operations') <> 'array' then
    raise exception 'Plano de importação inválido.';
  end if;

  for v_op in select value from jsonb_array_elements(p_plan -> 'operations') as t(value)
  loop
    v_action := v_op ->> 'action';

    -- Decisão explícita do usuário na prévia: não mexe em nada.
    if v_action is null or v_action not in ('CREATE', 'UPDATE') then
      v_orders_skipped := v_orders_skipped + 1;
      continue;
    end if;

    v_order_code := nullif(v_op #>> '{order,code}', '');

    -- Serializa a importação da MESMA OF (116): a segunda execução
    -- concorrente espera a primeira commitar e enxerga os itens criados.
    if v_order_code is not null then
      perform pg_advisory_xact_lock(hashtextextended('apply_of_import:' || v_order_code, 0));
    end if;

    -- -------------------------------------------------------
    -- Pedido (chave: code) — mesma semântica da 071
    -- -------------------------------------------------------
    select o.id into v_order_id
      from public.orders o
     where o.code = v_order_code;

    if v_order_id is null then
      insert into public.orders (
        code, type, customer_name, description, order_date, delivery_date,
        status, product_group_id, created_by, updated_by
      )
      values (
        v_order_code,
        coalesce(nullif(v_op #>> '{order,type}', ''), 'OF'),
        nullif(v_op #>> '{order,customerName}', ''),
        nullif(v_op #>> '{order,description}', ''),
        null,
        public.parse_date(nullif(v_op #>> '{order,deliveryDate}', '')),
        'PLANEJADO',
        nullif(v_op #>> '{order,productGroupId}', '')::bigint,
        v_user_id,
        v_user_id
      )
      on conflict (code) do nothing
      returning id into v_order_id;

      if v_order_id is null then
        -- corrida com outra inserção: reutiliza o pedido existente
        select o.id into v_order_id from public.orders o where o.code = v_order_code;
        v_orders_updated := v_orders_updated + 1;
      else
        v_orders_created := v_orders_created + 1;
      end if;
    else
      update public.orders
         set customer_name = coalesce(nullif(v_op #>> '{order,customerName}', ''), customer_name),
             description = coalesce(nullif(v_op #>> '{order,description}', ''), description),
             delivery_date = coalesce(public.parse_date(nullif(v_op #>> '{order,deliveryDate}', '')), delivery_date),
             type = coalesce(nullif(v_op #>> '{order,type}', ''), type),
             product_group_id = coalesce(
               nullif(v_op #>> '{order,productGroupId}', '')::bigint,
               product_group_id
             ),
             updated_by = v_user_id
       where id = v_order_id;

      v_orders_updated := v_orders_updated + 1;
    end if;

    if v_order_id is null then
      raise exception 'Pedido não encontrado: %', v_order_code;
    end if;

    -- -------------------------------------------------------
    -- Normalização do plano (uma vez por OF)
    -- -------------------------------------------------------
    if exists (
      select 1
        from jsonb_array_elements(coalesce(v_op -> 'parents', '[]'::jsonb)) as t(value)
       where nullif(t.value ->> 'code', '') is null
    ) then
      raise exception 'Item pai sem código no plano da OF %.', coalesce(v_order_code, '?');
    end if;

    if exists (
      select 1
        from jsonb_array_elements(coalesce(v_op -> 'parents', '[]'::jsonb)) as p(value)
        cross join lateral jsonb_array_elements(coalesce(p.value -> 'children', '[]'::jsonb)) as c(value)
       where nullif(c.value ->> 'code', '') is null
    ) then
      raise exception 'Item filho sem código no plano da OF %.', coalesce(v_order_code, '?');
    end if;

    -- Pais deduplicados: a última ocorrência vence (o laço antigo
    -- atualizava o item já criado). A ordem do arquivo é preservada.
    select coalesce(jsonb_agg(p.value order by p.ord), '[]'::jsonb)
      into v_parents
      from (
        select distinct on (nullif(t.value ->> 'code', ''))
               t.value, t.ord
          from jsonb_array_elements(coalesce(v_op -> 'parents', '[]'::jsonb))
               with ordinality as t(value, ord)
         order by nullif(t.value ->> 'code', ''), t.ord desc
      ) p;

    -- Contadores: itens que JÁ existiam antes desta importação. Guardamos
    -- os ids para atualizar SOMENTE eles — o que nasce agora já entra com
    -- os valores do arquivo (mesmo comportamento do laço antigo).
    select coalesce(array_agg(oi.id), array[]::uuid[])
      into v_parent_existing
      from public.order_items oi
     where oi.order_id = v_order_id
       and oi.parent_order_item_id is null
       and oi.parent_item in (
         select p.value ->> 'code' from jsonb_array_elements(v_parents) as p(value)
       );
    v_parents_updated := v_parents_updated + coalesce(cardinality(v_parent_existing), 0);

    -- -------------------------------------------------------
    -- Itens pai: cria só os ausentes, atualiza todos em lote
    -- -------------------------------------------------------
    insert into public.order_items (
      order_id, family, parent_item, description, quantity, unit_weight_kg,
      total_weight_kg, delivery_date, status, parent_order_item_id,
      created_by, updated_by
    )
    select
      v_order_id,
      nullif(p.value ->> 'family', ''),
      nullif(p.value ->> 'code', ''),
      nullif(p.value ->> 'description', ''),
      coalesce(public.parse_numeric(nullif(p.value ->> 'quantity', '')), 1),
      public.parse_numeric(nullif(p.value ->> 'unitWeightKg', '')),
      public.parse_numeric(nullif(p.value ->> 'totalWeightKg', '')),
      coalesce(
        public.parse_date(nullif(p.value ->> 'deliveryDate', '')),
        public.parse_date(nullif(v_op #>> '{order,deliveryDate}', ''))
      ),
      'PLANEJADO',
      null,
      v_user_id,
      v_user_id
      from jsonb_array_elements(v_parents) as p(value)
     where not exists (
       select 1
         from public.order_items oi
        where oi.order_id = v_order_id
          and oi.parent_order_item_id is null
          and oi.parent_item = (p.value ->> 'code')
     );
    get diagnostics v_n = row_count;
    v_parents_created := v_parents_created + v_n;

    update public.order_items oi
       set family = coalesce(nullif(p.value ->> 'family', ''), oi.family),
           description = coalesce(nullif(p.value ->> 'description', ''), oi.description),
           quantity = coalesce(public.parse_numeric(nullif(p.value ->> 'quantity', '')), oi.quantity),
           unit_weight_kg = coalesce(public.parse_numeric(nullif(p.value ->> 'unitWeightKg', '')), oi.unit_weight_kg),
           total_weight_kg = coalesce(public.parse_numeric(nullif(p.value ->> 'totalWeightKg', '')), oi.total_weight_kg),
           delivery_date = coalesce(
             public.parse_date(nullif(p.value ->> 'deliveryDate', '')),
             public.parse_date(nullif(v_op #>> '{order,deliveryDate}', '')),
             oi.delivery_date
           ),
           updated_by = v_user_id
      from jsonb_array_elements(v_parents) as p(value)
     where oi.order_id = v_order_id
       and oi.parent_order_item_id is null
       and oi.id = any (v_parent_existing)
       and oi.parent_item = (p.value ->> 'code');

    -- Mapa código do pai -> id (um id por código, escolha estável).
    select coalesce(jsonb_object_agg(s.parent_item, s.id), '{}'::jsonb)
      into v_parent_map
      from (
        select oi.parent_item,
               (array_agg(oi.id order by oi.created_at, oi.id))[1] as id
          from public.order_items oi
         where oi.order_id = v_order_id
           and oi.parent_order_item_id is null
           and oi.parent_item is not null
           and oi.parent_item in (
             select p.value ->> 'code' from jsonb_array_elements(v_parents) as p(value)
           )
         group by oi.parent_item
      ) s;

    -- -------------------------------------------------------
    -- Itens filhos: normalizados com o pai já resolvido
    -- -------------------------------------------------------
    select coalesce(jsonb_agg(c.item order by c.ord), '[]'::jsonb)
      into v_children
      from (
        select distinct on (pm.parent_id, nullif(t.value ->> 'code', ''))
               jsonb_build_object(
                 'parentId', pm.parent_id,
                 'code', nullif(t.value ->> 'code', ''),
                 'family', nullif(t.value ->> 'family', ''),
                 'description', nullif(t.value ->> 'description', ''),
                 'quantity', nullif(t.value ->> 'quantity', ''),
                 'unitWeightKg', nullif(t.value ->> 'unitWeightKg', ''),
                 'totalWeightKg', nullif(t.value ->> 'totalWeightKg', ''),
                 'deliveryDate', nullif(t.value ->> 'deliveryDate', ''),
                 'materials', coalesce(t.value -> 'materials', '[]'::jsonb),
                 -- Guarda a posição para o lote de processos/materiais
                 -- manter a ordem do arquivo.
                 'ord', (p.ord * 1000 + t.ord)
               ) as item,
               (p.ord * 1000 + t.ord) as ord
          from jsonb_array_elements(v_parents) with ordinality as p(value, ord)
          join lateral (
            select (v_parent_map ->> (p.value ->> 'code'))::uuid as parent_id
          ) pm on pm.parent_id is not null
          cross join lateral jsonb_array_elements(coalesce(p.value -> 'children', '[]'::jsonb))
               with ordinality as t(value, ord)
         order by pm.parent_id, nullif(t.value ->> 'code', ''), (p.ord * 1000 + t.ord) desc
      ) c;

    select coalesce(array_agg(oi.id), array[]::uuid[])
      into v_children_existing
      from jsonb_array_elements(v_children) as c(value)
      join public.order_items oi
        on oi.order_id = v_order_id
       and oi.parent_order_item_id = (c.value ->> 'parentId')::uuid
       and oi.parent_item = (c.value ->> 'code');
    v_children_updated := v_children_updated + coalesce(cardinality(v_children_existing), 0);

    insert into public.order_items (
      order_id, family, parent_item, description, quantity, unit_weight_kg,
      total_weight_kg, delivery_date, status, parent_order_item_id,
      created_by, updated_by
    )
    select
      v_order_id,
      (c.value ->> 'family'),
      (c.value ->> 'code'),
      (c.value ->> 'description'),
      coalesce(public.parse_numeric(nullif(c.value ->> 'quantity', '')), 1),
      public.parse_numeric(nullif(c.value ->> 'unitWeightKg', '')),
      public.parse_numeric(nullif(c.value ->> 'totalWeightKg', '')),
      coalesce(
        public.parse_date(nullif(c.value ->> 'deliveryDate', '')),
        public.parse_date(nullif(v_op #>> '{order,deliveryDate}', ''))
      ),
      'PLANEJADO',
      (c.value ->> 'parentId')::uuid,
      v_user_id,
      v_user_id
      from jsonb_array_elements(v_children) as c(value)
     where not exists (
       select 1
         from public.order_items oi
        where oi.order_id = v_order_id
          and oi.parent_order_item_id = (c.value ->> 'parentId')::uuid
          and oi.parent_item = (c.value ->> 'code')
     );
    get diagnostics v_n = row_count;
    v_children_created := v_children_created + v_n;

    update public.order_items oi
       set family = coalesce((c.value ->> 'family'), oi.family),
           description = coalesce((c.value ->> 'description'), oi.description),
           quantity = coalesce(public.parse_numeric(nullif(c.value ->> 'quantity', '')), oi.quantity),
           unit_weight_kg = coalesce(public.parse_numeric(nullif(c.value ->> 'unitWeightKg', '')), oi.unit_weight_kg),
           total_weight_kg = coalesce(public.parse_numeric(nullif(c.value ->> 'totalWeightKg', '')), oi.total_weight_kg),
           delivery_date = coalesce(
             public.parse_date(nullif(c.value ->> 'deliveryDate', '')),
             public.parse_date(nullif(v_op #>> '{order,deliveryDate}', '')),
             oi.delivery_date
           ),
           updated_by = v_user_id
      from jsonb_array_elements(v_children) as c(value)
     where oi.order_id = v_order_id
       and oi.id = any (v_children_existing)
       and oi.parent_order_item_id = (c.value ->> 'parentId')::uuid
       and oi.parent_item = (c.value ->> 'code');

    -- -------------------------------------------------------
    -- Itens que o arquivo manda (pais + filhos), com os materiais
    -- de cada um — base do lote de processos e de materiais.
    -- -------------------------------------------------------
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'id', d.item_id,
               'isChild', d.is_child,
               'materials', d.materials,
               -- 028/030/034/040: prefixo da matéria-prima decide o
               -- nascer das linhas de processo.
               'hasTb', exists (
                 select 1 from jsonb_array_elements(d.materials) as m(value)
                  where upper(left(btrim(coalesce(m.value ->> 'description', '')), 2)) = 'TB'
               ),
               'hasCh', exists (
                 select 1 from jsonb_array_elements(d.materials) as m(value)
                  where upper(left(btrim(coalesce(m.value ->> 'description', '')), 2)) = 'CH'
               ),
               'hasSerra', exists (
                 select 1 from jsonb_array_elements(d.materials) as m(value)
                  where upper(left(btrim(coalesce(m.value ->> 'description', '')), 1)) in ('L', 'F', 'P', 'T', 'B')
               ),
               'hasC', exists (
                 select 1 from jsonb_array_elements(d.materials) as m(value)
                  where upper(left(btrim(coalesce(m.value ->> 'description', '')), 1)) = 'C'
               )
             ) order by d.item_seq
           ), '[]'::jsonb)
      into v_items
      from (
        select distinct on (b.item_id) b.item_id, b.is_child, b.item_seq, b.materials
          from (
            select (v_parent_map ->> (p.value ->> 'code'))::uuid as item_id,
                   false as is_child,
                   (p.ord * 1000) as item_seq,
                   coalesce(p.value -> 'materials', '[]'::jsonb) as materials
              from jsonb_array_elements(v_parents) with ordinality as p(value, ord)
             where (v_parent_map ->> (p.value ->> 'code')) is not null
            union all
            select oi.id,
                   true,
                   (c.value ->> 'ord')::int,
                   coalesce(c.value -> 'materials', '[]'::jsonb)
              from jsonb_array_elements(v_children) as c(value)
              join lateral (
                select (array_agg(oi.id order by oi.created_at, oi.id))[1] as id
                  from public.order_items oi
                 where oi.order_id = v_order_id
                   and oi.parent_order_item_id = (c.value ->> 'parentId')::uuid
                   and oi.parent_item = (c.value ->> 'code')
              ) oi on oi.id is not null
          ) b
         order by b.item_id, b.item_seq desc
      ) d;

    select coalesce(array_agg((i.value ->> 'id')::uuid), array[]::uuid[])
      into v_item_ids
      from jsonb_array_elements(v_items) as i(value);

    -- -------------------------------------------------------
    -- Processos: um lote por OF. O que já existe não é tocado; a
    -- cadeia do kit montado (032) e as regras de material valem como
    -- antes. ON CONFLICT é defensivo contra código repetido no plano.
    -- -------------------------------------------------------
    insert into public.production_processes (order_item_id, process_id, status)
    select i.item_id, pr.id,
           case
             when pr.code = 'MP' then 'NAO_INICIADO'
             when pr.code in ('SERRA', 'DB_TB') and i.has_tb then 'NAO_INICIADO'
             when pr.code = 'SERRA' and i.has_serra then 'NAO_INICIADO'
             when pr.code in ('DB_CH', 'LASER') and i.has_ch then 'NAO_INICIADO'
             when pr.code = 'LASER' and i.has_c then 'NAO_INICIADO'
             -- 032: no pai, a cadeia do kit montado nasce marcada para
             -- participar da previsão de datas.
             when not i.is_child and pr.code in ('PRE_MTG', 'SOLDA', 'ACAB', 'QUALITY', 'EXP') then 'NAO_INICIADO'
             -- 032: no filho, o KIT encerra a cadeia da Fábrica 1.
             when i.is_child and pr.code = 'KIT' then 'NAO_INICIADO'
             else 'NAO_APLICAVEL'
           end
      from (
        select (d.value ->> 'id')::uuid as item_id,
               (d.value ->> 'isChild')::boolean as is_child,
               (d.value ->> 'hasTb')::boolean as has_tb,
               (d.value ->> 'hasCh')::boolean as has_ch,
               (d.value ->> 'hasSerra')::boolean as has_serra,
               (d.value ->> 'hasC')::boolean as has_c
          from jsonb_array_elements(v_items) as d(value)
      ) i
      cross join public.processes pr
     where pr.active
       and not exists (
         select 1
           from public.production_processes pp
          where pp.order_item_id = i.item_id
            and pp.process_id = pr.id
       )
    on conflict (order_item_id, process_id) do nothing;

    -- -------------------------------------------------------
    -- Materiais: substituídos pelos do arquivo, em lote
    -- -------------------------------------------------------
    if exists (
      select 1
        from jsonb_array_elements(v_items) as i(value)
        cross join lateral jsonb_array_elements(coalesce(i.value -> 'materials', '[]'::jsonb)) as m(value)
       where nullif(m.value ->> 'description', '') is not null
         and coalesce(public.parse_numeric(nullif(m.value ->> 'quantity', '')), 0) <= 0
    ) then
      select m.value ->> 'description'
        into v_bad_material
        from jsonb_array_elements(v_items) as i(value)
        cross join lateral jsonb_array_elements(coalesce(i.value -> 'materials', '[]'::jsonb)) as m(value)
       where nullif(m.value ->> 'description', '') is not null
         and coalesce(public.parse_numeric(nullif(m.value ->> 'quantity', '')), 0) <= 0
       limit 1;
      raise exception 'Quantidade inválida no material %', v_bad_material;
    end if;

    delete from public.order_item_materials
     where order_item_id = any (v_item_ids);

    insert into public.order_item_materials (order_item_id, description, quantity, unit, notes)
    select (i.value ->> 'id')::uuid,
           nullif(m.value ->> 'description', ''),
           public.parse_numeric(nullif(m.value ->> 'quantity', '')),
           case
             when upper(nullif(btrim(m.value ->> 'unit'), '')) in ('KG', 'G', 'M', 'M2', 'M3', 'L', 'UN', 'CX', 'SC')
               then upper(nullif(btrim(m.value ->> 'unit'), ''))
             else 'UN'
           end,
           nullif(m.value ->> 'notes', '')
      from jsonb_array_elements(v_items) with ordinality as i(value, ord)
      cross join lateral jsonb_array_elements(coalesce(i.value -> 'materials', '[]'::jsonb))
           with ordinality as m(value, ord)
     where nullif(m.value ->> 'description', '') is not null
     order by i.ord, m.ord;

    -- -------------------------------------------------------
    -- Estrutura do arquivo é a fonte da verdade: o que não veio
    -- mais é removido (a prévia já avisou quem tinha progresso).
    -- -------------------------------------------------------
    delete from public.order_items oi
     where oi.order_id = v_order_id
       and not (oi.id = any (v_item_ids));
    get diagnostics v_n = row_count;
    v_items_removed := v_items_removed + v_n;

    -- -------------------------------------------------------
    -- Status da OF re-derivado (precedência de refresh_order_statuses)
    -- -------------------------------------------------------
    select o.status into v_status from public.orders o where o.id = v_order_id;

    if v_status is distinct from 'CANCELADO' then
      update public.orders o
         set status = sub.next_status,
             updated_at = now(),
             updated_by = v_user_id
        from (
          select case
                   when count(*) = 0 then 'PLANEJADO'
                   when bool_and(oi.status = 'CONCLUIDO') then 'CONCLUIDO'
                   when bool_or(oi.status = 'EM_PRODUCAO') then 'EM_PRODUCAO'
                   else 'PLANEJADO'
                 end as next_status
            from public.order_items oi
           where oi.order_id = v_order_id
        ) sub
       where o.id = v_order_id;
    end if;
  end loop;

  return jsonb_build_object(
    'ordersCreated', v_orders_created,
    'ordersUpdated', v_orders_updated,
    'ordersSkipped', v_orders_skipped,
    'parentsCreated', v_parents_created,
    'parentsUpdated', v_parents_updated,
    'childrenCreated', v_children_created,
    'childrenUpdated', v_children_updated,
    'itemsRemoved', v_items_removed
  );
end;
$$;

revoke execute on function public.apply_of_import(jsonb) from anon;
grant execute on function public.apply_of_import(jsonb) to authenticated;
