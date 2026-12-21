import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

/**
 * Base de regressão: ~10 mil itens. O orçamento legado de 3,5 s cobre RPCs
 * gerais; os caminhos críticos de página, sequenciamento e cards devem ficar
 * abaixo de 2 s:
 *
 *  - get_production_rows   -> gestão de entregas / atrasados (paginação + cards)
 *  - get_production_stats  -> cards do dashboard
 *  - get_dashboard_orders  -> top clientes + envelhecimento
 *  - get_child_item_groups_page -> página, totais e card da Fábrica 1
 *  - get_all_process_scheduling -> filas do índice de datas compartilhado
 *  - resumos compactos da Fábrica 1/2 -> cards no carregamento inicial
 *
 * Os limites são generosos para CI lento; o ponto é pegar regressão de
 * ordem de grandeza (ex.: voltar a varrer tudo no JavaScript).
 */

const BUDGET_MS = 3500;
const PAGE_RPC_BUDGET_MS = 2000;
const PROCESS_SCHEDULING_BUDGET_MS = 2000;
const EXPEDITION_RESEQUENCE_BUDGET_MS = 2000;
const ORDER_COUNT = 200;
const PARENTS_PER_ORDER = 6;
const CHILDREN_PER_PARENT = 7;

let db: PGlite;
let close: () => Promise<void>;
let perfAdminId: string;

async function seed(): Promise<void> {
  // Seed em SQL puro: 200 OFs × 6 pais × (1 linha própria + 7 filhos)
  // = 1200 pais + 8400 filhos = 9600 itens.

  await db.query(`
    insert into public.orders (code, type, customer_name, status, order_date, delivery_date)
    select
      'OF-PERF-' || lpad(n::text, 5, '0'),
      case when n % 3 = 0 then 'OS' else 'OF' end,
      'Cliente ' || (n % 50),
      case when n % 4 = 0 then 'CONCLUIDO' else 'EM_PRODUCAO' end,
      current_date - (n % 90),
      current_date + ((n % 60) - 30)
    from generate_series(1, ${ORDER_COUNT}) as n
  `);

  // Itens pai (raiz) — metade atrasada (entrega no passado, EXP pendente).
  await db.query(`
    insert into public.order_items (order_id, parent_item, description, quantity, unit_weight_kg, delivery_date, status)
    select o.id,
           'P-' || p.n || '-' || o.code,
           'Peça pai ' || p.n || ' da ' || o.code,
           1 + (p.n % 7),
           round((0.5 + (p.n % 9))::numeric, 2),
           coalesce(o.delivery_date, current_date) - p.n,
           'EM_PRODUCAO'
      from public.orders o
      cross join generate_series(1, ${PARENTS_PER_ORDER}) as p(n)
     where o.code like 'OF-PERF-%'
  `);

  // Itens filhos (o que a Fábrica 1 lista).
  await db.query(`
    insert into public.order_items (order_id, parent_order_item_id, parent_item, description, quantity, unit_weight_kg, delivery_date, status)
    select oi.order_id,
           oi.id,
           'F-' || c.n || '-' || oi.parent_item,
           'Componente ' || c.n || ' de ' || oi.parent_item,
           1 + (c.n % 5),
           round((0.25 + (c.n % 4))::numeric, 2),
           oi.delivery_date,
           'EM_PRODUCAO'
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      cross join generate_series(1, ${CHILDREN_PER_PARENT}) as c(n)
      where oi.parent_order_item_id is null
        and o.code like 'OF-PERF-%'
  `);

  // KIT nos filhos para que o resumo percorra o caminho real de status e
  // janela (os demais processos sem linha seguem aplicáveis, como na UI).
  await db.query(`
    insert into public.production_processes (order_item_id, process_id, status, quantity_planned, quantity_completed)
    select oi.id, p.id, 'NAO_INICIADO', oi.quantity, 0
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      cross join public.processes p
     where oi.parent_order_item_id is not null
       and o.code like 'OF-PERF-%'
       and p.code = 'KIT'
  `);

  // Processos de produção (EXP concluído em 10% dos pais, para a regra de atraso).
  await db.query(`
    insert into public.production_processes (order_item_id, process_id, status, quantity_planned, quantity_completed)
    select oi.id, p.id, 'NAO_INICIADO', oi.quantity, 0
      from public.order_items oi
      cross join public.processes p
     where oi.parent_order_item_id is null
       and oi.parent_item like 'P-%-%'
       and p.code in ('LASER', 'SERRA', 'EXP')
  `);
  await db.query(`
    update public.production_processes pp
       set status = 'CONCLUIDO', quantity_completed = pp.quantity_planned
      from public.processes p
     where pp.process_id = p.id
       and p.code = 'EXP'
       and pp.order_item_id in (
         select oi.id from public.order_items oi
          where oi.parent_order_item_id is null
            and oi.parent_item like 'P-1-%'
       )
  `);
  await db.query(`analyze`);
}

async function timed<T>(run: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = performance.now();
  const value = await run();
  return { value, ms: performance.now() - start };
}

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = created.close;
  await asSuperUser(db);
  perfAdminId = await createUser(db, "perf-admin@example.test", "ADMIN");
  await asSuperUser(db);
  await seed();
}, 300_000);

afterAll(async () => {
  await close();
});

describe(`performance com base grande (${ORDER_COUNT} OFs)`, () => {
  it("semeou ~10 mil itens", async () => {
    const { rows } = await db.query<{ count: string }>(
      `select count(*)::text as count from public.order_items`,
    );
    expect(Number(rows[0]?.count)).toBeGreaterThanOrEqual(9_000);
  });

  it("get_production_rows (gestão de entregas) responde dentro do orçamento", async () => {
    const { value, ms } = await timed(() =>
      db.query<{ n: number }>(
        `select count(*) as n from public.get_production_rows(
           p_search => null, p_order_status => null, p_process_code => null,
           p_process_status => null, p_delivery_filter => 'OVERDUE',
           p_today => current_date, p_sort => 'delivery_date', p_sort_dir => 'asc',
           p_offset => 0, p_limit => 50)`,
      ),
    );
    expect(Number(value.rows[0]?.n)).toBeGreaterThan(0);
    expect(ms).toBeLessThan(PAGE_RPC_BUDGET_MS);
  });

  it("get_production_rows ordenado por coluna de processo responde dentro do orçamento", async () => {
    const { ms } = await timed(() =>
      db.query(
        `select count(*) as n from public.get_production_rows(
           p_sort => 'EXP', p_sort_dir => 'asc', p_offset => 0, p_limit => 50)`,
      ),
    );
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("get_production_rows_scheduled filtra antes da página sem reexecutar a RPC por lote", async () => {
    const { value, ms } = await timed(() =>
      db.query<{ data: { total: number } }>(
        `select public.get_production_rows_scheduled(
           p_process_code => 'LASER',
           p_process_overdue_by_code => jsonb_build_object(
             'LASER', (
               select jsonb_agg(id::text) from public.orders
                where code like 'OF-PERF-%'
             )
           ),
           p_filter_process_overdue => true,
           p_today => current_date,
           p_offset => 0,
           p_limit => 50
         ) as data`,
      ),
    );
    expect(Number(value.rows[0]?.data.total)).toBeGreaterThan(0);
    expect(ms).toBeLessThan(PAGE_RPC_BUDGET_MS);
  });

  it("get_production_rows_by_order (gestão consolidada por OF) responde dentro do orçamento", async () => {
    // Uma linha por OF com TODAS as etapas agregadas — o volume de linhas
    // do banco é o mesmo, mas a consolinação varre itens + processos.
    const { value, ms } = await timed(() =>
      db.query<{ n: number }>(
        `select count(*) as n from public.get_production_rows_by_order(
           p_search => null, p_order_status => null, p_process_code => null,
           p_process_status => null, p_delivery_filter => 'OVERDUE',
           p_today => current_date, p_sort => 'weight_total', p_sort_dir => 'asc',
           p_offset => 0, p_limit => 50)`,
      ),
    );
    expect(Number(value.rows[0]?.n)).toBeGreaterThan(0);
    expect(ms).toBeLessThan(PAGE_RPC_BUDGET_MS);
  });

  it("get_all_process_scheduling monta as filas globais em até 2 segundos", async () => {
    await asUser(db, "authenticated", perfAdminId);
    const { value, ms } = await timed(() =>
      db.query<{ process_count: number; queue_rows: number }>(
        `select count(*)::int as process_count,
                coalesce(sum(jsonb_array_length(s.rows)), 0)::int as queue_rows
           from public.get_all_process_scheduling() s`,
      ),
    );

    expect(Number(value.rows[0]?.process_count)).toBeGreaterThan(0);
    expect(Number(value.rows[0]?.queue_rows)).toBeGreaterThan(0);
    expect(ms).toBeLessThan(PROCESS_SCHEDULING_BUDGET_MS);
    await asSuperUser(db);
  });

  it("get_process_scheduling monta a fila selecionada em até 2 segundos", async () => {
    const { rows: processRows } = await db.query<{ id: string }>(
      `select id from public.processes where code = 'LASER'`,
    );
    const processId = processRows[0]?.id;
    expect(processId).toBeTruthy();

    await asUser(db, "authenticated", perfAdminId);
    const { value, ms } = await timed(() =>
      db.query<{ row_count: number }>(
        `select count(*)::int as row_count
           from public.get_process_scheduling($1::uuid, null)`,
        [processId],
      ),
    );
    expect(Number(value.rows[0]?.row_count)).toBeGreaterThan(0);
    expect(ms).toBeLessThan(PROCESS_SCHEDULING_BUDGET_MS);
    await asSuperUser(db);
  });

  it("o bundle do Sequenciamento carrega detalhes e todas as filas em até 2 segundos", async () => {
    const { rows: processRows } = await db.query<{ id: string }>(
      `select id from public.processes where code = 'LASER'`,
    );
    const processId = processRows[0]?.id;
    expect(processId).toBeTruthy();

    await asUser(db, "authenticated", perfAdminId);
    const { value, ms } = await timed(() =>
      db.query<{
        bundle: {
          rows: unknown[];
          queues: { rows: unknown[] }[];
        };
      }>(
        `select public.get_process_scheduling_bundle($1::uuid, null) as bundle`,
        [processId],
      ),
    );
    expect(value.rows[0]?.bundle.rows.length).toBeGreaterThan(0);
    expect(value.rows[0]?.bundle.queues.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(PROCESS_SCHEDULING_BUDGET_MS);
    await asSuperUser(db);
  });

  it("os resumos compactos das fábricas respondem em até 2 segundos", async () => {
    const { rows: orderRows } = await db.query<{ id: string }>(
      `select id
         from public.orders
        where code = 'OF-PERF-00002'`,
    );
    const orderId = orderRows[0]?.id;
    expect(orderId).toBeTruthy();

    await asUser(db, "authenticated", perfAdminId);
    const { value: childSummaryResult, ms: childMs } = await timed(() =>
      db.query<{ summary: { records: number; qty: number; weight: number } }>(
        `select public.get_child_items_schedule_kit_overdue_totals(
           p_scheduled_order_ids => array[$1::uuid]
         ) as summary`,
        [orderId],
      ),
    );
    expect(Number(childSummaryResult.rows[0]?.summary.records)).toBe(42);
    expect(Number(childSummaryResult.rows[0]?.summary.qty)).toBe(120);
    expect(Number(childSummaryResult.rows[0]?.summary.weight)).toBe(234);
    expect(childMs).toBeLessThan(PROCESS_SCHEDULING_BUDGET_MS);

    const { value: expeditionResult, ms: expeditionMs } = await timed(() =>
      db.query<{ summary: { count: number; qty: number; weight: number } }>(
        `select public.get_fabrica1_expedition_totals() as summary`,
      ),
    );
    expect(Number(expeditionResult.rows[0]?.summary.count)).toBeGreaterThan(0);
    expect(expeditionMs).toBeLessThan(PROCESS_SCHEDULING_BUDGET_MS);
    await asSuperUser(db);

    await db.query(`
      insert into public.production_processes (order_item_id, process_id, status)
      select oi.id, p.id,
             case when oi.parent_item = 'P-2-OF-PERF-00002'
                  then 'CONCLUIDO' else 'NAO_INICIADO' end
        from public.order_items oi
        join public.processes p on p.code = 'ACAB'
       where oi.order_id = $1::uuid
         and oi.parent_order_item_id is null
         and oi.parent_item in ('P-2-OF-PERF-00002', 'P-3-OF-PERF-00002')
    `, [orderId]);

    await asUser(db, "authenticated", perfAdminId);
    const { value: productionSummaryResult, ms: productionMs } = await timed(() =>
      db.query<{
        summary: {
          overdue: { records: number; qty: number; weight: number };
          acabamento: { records: number; qty: number; weight: number };
        };
      }>(
        `select public.get_fabrica2_filtered_summary(
           p_acab_overdue_order_ids => array[$1::uuid]
         ) as summary`,
        [orderId],
      ),
    );
    expect(Number(productionSummaryResult.rows[0]?.summary.overdue.records)).toBe(1);
    expect(Number(productionSummaryResult.rows[0]?.summary.overdue.qty)).toBe(4);
    expect(Number(productionSummaryResult.rows[0]?.summary.acabamento.records)).toBe(1);
    expect(Number(productionSummaryResult.rows[0]?.summary.acabamento.qty)).toBe(3);
    expect(productionMs).toBeLessThan(PROCESS_SCHEDULING_BUDGET_MS);
    await asSuperUser(db);
  });

  it("get_production_stats (cards do dashboard) responde dentro do orçamento", async () => {
    const { value, ms } = await timed(() =>
      db.query<{ stats: { delivery: { overdueWeight: number }; totalItems: number } }>(
        `select public.get_production_stats() as stats`,
      ),
    );
    const stats = value.rows[0]?.stats;
    // Stats conta só itens RAIZ (6 por OF = 1200).
    expect(Number(stats?.totalItems)).toBeGreaterThanOrEqual(1_000);
    // Peso total (qtd × peso unit.) — nunca só o unitário.
    expect(Number(stats?.delivery.overdueWeight)).toBeGreaterThan(0);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("get_dashboard_orders responde dentro do orçamento", async () => {
    const { value, ms } = await timed(() =>
      db.query<{ data: { topCustomers: unknown[]; aging: Record<string, number> } }>(
        `select public.get_dashboard_orders() as data`,
      ),
    );
    const data = value.rows[0]?.data;
    expect(Array.isArray(data?.topCustomers)).toBe(true);
    expect(Object.keys(data?.aging ?? {}).length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("get_child_items_totals (Fábrica 1) responde dentro do orçamento", async () => {
    const { value, ms } = await timed(() =>
      db.query<{ totals: { total: number; weightTotal: number } }>(
        `select public.get_child_items_totals() as totals`,
      ),
    );
    const totals = value.rows[0]?.totals;
    expect(Number(totals?.total)).toBeGreaterThanOrEqual(4_000);
    expect(Number(totals?.weightTotal)).toBeGreaterThan(0);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("get_child_items_totals com filtros responde dentro do orçamento", async () => {
    const { value, ms } = await timed(() =>
      db.query<{ totals: { total: number } }>(
        `select public.get_child_items_totals(
           p_search => 'Componente 1',
           p_customer => 'Cliente 7',
           p_material => null,
           p_delivery_from => (current_date - 30)::date,
           p_delivery_to => (current_date + 30)::date
         ) as totals`,
      ),
    );
    expect(Number(value.rows[0]?.totals.total)).toBeGreaterThan(0);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("get_child_item_groups (Fábrica 1 agrupada, 033) responde dentro do orçamento", async () => {
    const { value, ms } = await timed(() =>
      db.query<{ data: { total: number; groups: { itemIds: string[] }[] } }>(
        `select public.get_child_item_groups() as data`,
      ),
    );
    const data = value.rows[0]?.data;
    // Grupos nunca ultrapassam o tamanho da página; total é o conjunto.
    expect(Number(data?.total)).toBeGreaterThan(0);
    expect(Array.isArray(data?.groups)).toBe(true);
    expect((data?.groups ?? []).length).toBeLessThanOrEqual(25);
    expect((data?.groups ?? []).every((group) => group.itemIds.length > 0)).toBe(true);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("get_child_item_groups_page calcula os atrasados sem varrer páginas no cliente", async () => {
    const { value, ms } = await timed(() =>
      db.query<{
        data: {
          total: number;
          groups: { itemIds: string[] }[];
          kitOverdue: { records: number; qty: number; weight: number };
        };
      }>(
        `select public.get_child_item_groups_page(
           p_today => current_date,
           p_limit => 50
         ) as data`,
      ),
    );
    const data = value.rows[0]?.data;
    expect(Number(data?.total)).toBeGreaterThan(0);
    expect(data?.groups).toHaveLength(50);
    expect(data?.groups.every((group) => group.itemIds.length > 0)).toBe(true);
    expect(Number(data?.kitOverdue.records)).toBeGreaterThan(0);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("get_child_items_kit_overdue_totals agrega a base grande sem carregar itens", async () => {
    const { value, ms } = await timed(() =>
      db.query<{
        totals: { records: number; qty: number; weight: number };
      }>(
        `select public.get_child_items_kit_overdue_totals(
           p_today => current_date
         ) as totals`,
      ),
    );
    const totals = value.rows[0]?.totals;
    expect(Number(totals?.records)).toBeGreaterThan(0);
    expect(Number(totals?.qty)).toBeGreaterThan(0);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("concluir a última EXP atualiza apenas a sequência afetada em até 2 segundos", async () => {
    const { rows } = await db.query<{ id: string }>(
      `select id from public.orders where code = 'OF-PERF-00001'`,
    );
    const orderId = rows[0]?.id;
    expect(orderId).toBeTruthy();

    const { ms } = await timed(() =>
      db.query(
        `update public.production_processes pp
            set status = 'CONCLUIDO'
           from public.processes p, public.order_items oi
          where p.id = pp.process_id
            and p.code = 'EXP'
            and oi.id = pp.order_item_id
            and oi.order_id = $1::uuid
            and pp.status = 'NAO_INICIADO'`,
        [orderId],
      ),
    );

    const { rows: expState } = await db.query<{ concluded: boolean }>(
      `select public.order_exp_concluded($1::uuid) as concluded`,
      [orderId],
    );
    expect(expState[0]?.concluded).toBe(true);
    expect(ms).toBeLessThan(EXPEDITION_RESEQUENCE_BUDGET_MS);
  });
});
