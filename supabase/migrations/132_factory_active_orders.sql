-- -------------------------------------------------------------
-- 132) Fábricas: restringe o conjunto padrão às OFs operacionais
--
-- A Fábrica 2 pode solicitar explicitamente todas as situações com
-- p_order_status = '__ALL__'. NULL passa a significar somente PLANEJADO e
-- EM_PRODUCAO. Os filtros de situação específicos continuam funcionando.
--
-- Na Fábrica 1, as RPCs de grupos/totais e os dois caminhos de atraso usam
-- a mesma regra operacional. O pg_get_functiondef permite reaplicar os
-- corpos atuais sem duplicar aqui as RPCs extensas; a migration falha se
-- os predicados principais não forem encontrados. As restrições em CTEs
-- auxiliares são oportunistas para compatibilidade entre versões.
-- -------------------------------------------------------------
do $migration$
declare
  v_function record;
  v_definition text;
  v_updated text;
  v_replaced text;
  v_explicit_history text;
begin
  for v_function in
    select p.oid, p.proname
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in (
         'get_production_rows',
         'get_child_item_groups',
         'get_child_items_totals',
         'get_child_item_groups_page',
         'get_child_items_kit_overdue_totals'
       )
  loop
    v_definition := pg_get_functiondef(v_function.oid);

    if v_function.proname = 'get_production_rows' then
      v_replaced := 'and ($2 is null or o.status = $2)';
      v_updated := replace(
        v_definition,
        v_replaced,
        'and (($2 is null and o.status in (''PLANEJADO'', ''EM_PRODUCAO''))'
          || ' or $2 = ''__ALL__'' or o.status = $2)'
      );
      if v_updated = v_definition then
        raise exception 'Filtro de situação não encontrado em public.%', v_function.proname;
      end if;

      -- Limita também a agregação de processos, que alimenta cada linha,
      -- antes de agrupar os estados de itens encerrados.
      v_replaced := v_updated;
      v_updated := regexp_replace(
        v_updated,
        'from public[.]production_processes pp[[:space:]]+join public[.]processes pr on pr[.]id = pp[.]process_id',
        'from public.production_processes pp '
          || 'join public.processes pr on pr.id = pp.process_id '
          || 'join public.order_items scope_oi on scope_oi.id = pp.order_item_id '
          || 'join public.orders scope_o on scope_o.id = scope_oi.order_id '
          || 'where (($2 is null and scope_o.status in (''PLANEJADO'', ''EM_PRODUCAO''))'
          || ' or $2 = ''__ALL__'' or scope_o.status = $2)',
        'g'
      );
      if v_updated = v_replaced then
        raise notice 'Agregação auxiliar de processos não alterada em public.%; o filtro final mantém o escopo operacional.',
          v_function.proname;
      end if;

      -- Calcula a baixa de expedição somente para as raízes que ainda entram
      -- nesta consulta, em vez de agregar todos os romaneios do banco.
      v_replaced := v_updated;
      v_updated := regexp_replace(
        v_updated,
        'left join public[.]romaneio_shipped_by_item[(][)] s on s[.]item_id = oi[.]id[[:space:]]+where oi[.]parent_order_item_id is null',
        'join public.orders scope_ship_o on scope_ship_o.id = oi.order_id '
          || 'left join lateral ('
          || 'select coalesce(sum(ri.quantity), 0)::numeric as shipped '
          || 'from public.romaneio_items ri '
          || 'join public.romaneios r on r.id = ri.romaneio_id '
          || 'where ri.order_item_id = oi.id and r.status = ''CONFIRMADO'''
          || ') s on true '
          || 'where oi.parent_order_item_id is null '
          || 'and (($2 is null and scope_ship_o.status in (''PLANEJADO'', ''EM_PRODUCAO''))'
          || ' or $2 = ''__ALL__'' or scope_ship_o.status = $2)',
        'g'
      );
      if v_updated = v_replaced then
        raise notice 'Agregado auxiliar de expedição não alterado em public.%; o filtro final mantém o escopo operacional.',
          v_function.proname;
      end if;

      -- O KIT também é agregado por filho; restringe essa leitura ao mesmo
      -- escopo de OFs da listagem.
      v_replaced := 'where oi.parent_order_item_id is not null';
      v_updated := replace(
        v_updated,
        v_replaced,
        v_replaced
          || E'\n        and exists (select 1 from public.orders scope_kit_o'
          || E'\n                     where scope_kit_o.id = oi.order_id'
          || E'\n                       and (($2 is null and scope_kit_o.status in (''PLANEJADO'', ''EM_PRODUCAO''))'
          || E'\n                            or $2 = ''__ALL__'' or scope_kit_o.status = $2))'
      );
    else
      if v_function.proname in ('get_child_item_groups', 'get_child_item_groups_page') then
        v_explicit_history :=
          ' or ($11::text = ''CONCLUIDO'' and exists ('
            || 'select 1 from public.processes selected_process'
            || ' where selected_process.id = $10::uuid and selected_process.code = ''EXP''))';
      else
        v_explicit_history :=
          ' or (p_process_status = ''CONCLUIDO'' and exists ('
            || 'select 1 from public.processes selected_process'
            || ' where selected_process.id = p_process_id and selected_process.code = ''EXP''))';
      end if;

      v_replaced := 'where oi.parent_order_item_id is not null';
      v_updated := replace(
        v_definition,
        v_replaced,
        'where oi.parent_order_item_id is not null'
          || ' and (o.status in (''PLANEJADO'', ''EM_PRODUCAO'')'
          || v_explicit_history || ')'
      );

      if v_function.proname in ('get_child_item_groups', 'get_child_items_totals') then
        v_replaced := v_updated;
        v_updated := regexp_replace(
          v_updated,
          'left join public[.]romaneio_shipped_by_item[(][)] s on s[.]item_id = oi[.]id[[:space:]]+where oi[.]parent_order_item_id is null',
          'join public.orders scope_parent_o on scope_parent_o.id = oi.order_id '
            || 'left join public.romaneio_shipped_by_item() s on s.item_id = oi.id '
            || 'where oi.parent_order_item_id is null '
            || 'and (scope_parent_o.status in (''PLANEJADO'', ''EM_PRODUCAO'')'
            || v_explicit_history || ')',
          'g'
        );
        if v_updated = v_replaced then
          raise notice 'Agregado auxiliar de expedição não alterado em public.%; os candidatos de OF já estão limitados ao escopo operacional.',
            v_function.proname;
        end if;
      end if;
    end if;

    if v_updated = v_definition then
      raise exception 'Trecho de escopo operacional não encontrado em public.%', v_function.proname;
    end if;

    execute v_updated;
  end loop;
end
$migration$;
