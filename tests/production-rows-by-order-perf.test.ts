import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

const BUDGET_MS = 2_000;
const HISTORY_ORDERS = 1_200;
const EXPEDITED_ORDERS = 80;
const FULLY_SHIPPED_ORDERS = 40;
const PARTIALLY_SHIPPED_ORDERS = 80;
const ACTIVE_ORDERS = 10;

let db: PGlite;
let close: () => Promise<void>;
let adminId: string;

async function timed<T>(run: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = performance.now();
  const value = await run();
  return { value, ms: performance.now() - start };
}

async function seed(): Promise<void> {
  await asSuperUser(db);

  // Histórico grande com todos os processos, sem EXP e sem romaneio.
  await db.query(`
    insert into public.orders (code, type, customer_name, status, delivery_date)
    select
      'OF-PERB-NOEXP-' || lpad(n::text, 5, '0'),
      'OF',
      'Cliente histórico ' || (n % 50),
      'CONCLUIDO',
      current_date - n
    from generate_series(1, ${HISTORY_ORDERS}) as n
  `);
  await db.query(`
    insert into public.order_items (order_id, description, quantity, unit_weight_kg)
    select o.id, 'Raiz histórica ' || r, 1, 2
      from public.orders o
      cross join generate_series(1, 2) as r
     where o.code like 'OF-PERB-NOEXP-%'
  `);
  await db.query(`
    insert into public.production_processes
      (order_item_id, process_id, status, quantity_planned, quantity_completed)
    select oi.id, p.id, 'CONCLUIDO', oi.quantity, oi.quantity
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      cross join public.processes p
     where o.code like 'OF-PERB-NOEXP-%'
  `);

  // Histórico expedido (EXP concluído) e com romaneios confirmados:
  //  - FULLY_SHIPPED_ORDERS: todas as raízes baixadas (saem da gestão
  //    para usuário autorizado);
  //  - PARTIALLY_SHIPPED_ORDERS: baixa parcial (permanecem com saldo);
  //  - EXPEDITED_ORDERS: EXP concluído sem baixa de romaneio.
  await db.query(`
    insert into public.orders (code, type, customer_name, status, delivery_date)
    select
      'OF-PERB-EXP-' || lpad(n::text, 5, '0'),
      'OF',
      'Cliente expedido ' || (n % 50),
      'CONCLUIDO',
      current_date - n
    from generate_series(1, ${EXPEDITED_ORDERS}) as n
  `);
  await db.query(`
    insert into public.order_items (order_id, description, quantity, unit_weight_kg)
    select o.id, 'Raiz expedida ' || r, 2, 3
      from public.orders o
      cross join generate_series(1, 2) as r
     where o.code like 'OF-PERB-EXP-%'
  `);
  await db.query(`
    insert into public.production_processes
      (order_item_id, process_id, status, quantity_planned, quantity_completed, completed_at)
    select oi.id, p.id, 'CONCLUIDO', oi.quantity, oi.quantity, current_date - 10
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      cross join public.processes p
     where o.code like 'OF-PERB-EXP-%'
  `);

  // Romaneios confirmados: totais nas primeiras 40 OFs expedidas e
  // parciais nas 80 seguintes (limitado ao total de OFs expedidas).
  await db.query(`
    insert into public.romaneios (order_id, status)
    select o.id, 'CONFIRMADO'
      from public.orders o
     where o.code like 'OF-PERB-EXP-%'
       and substring(o.code from '[0-9]+$')::int <= ${PARTIALLY_SHIPPED_ORDERS}
  `);
  await db.query(`
    insert into public.romaneio_items (romaneio_id, order_item_id, quantity)
    select r.id,
           oi.id,
           case
             when substring(o.code from '[0-9]+$')::int <= ${FULLY_SHIPPED_ORDERS} then oi.quantity
             else 1
           end
      from public.romaneios r
      join public.orders o on o.id = r.order_id
      join public.order_items oi on oi.order_id = o.id
     where o.code like 'OF-PERB-EXP-%'
       and oi.parent_order_item_id is null
  `);

  // Fila ativa enxuta com EXP pendente.
  await db.query(`
    insert into public.orders (code, type, customer_name, status, delivery_date)
    select
      'OF-PERB-ACTIVE-' || lpad(n::text, 3, '0'),
      'OF',
      'Cliente ativo ' || n,
      'EM_PRODUCAO',
      current_date + n
    from generate_series(1, ${ACTIVE_ORDERS}) as n
  `);
  await db.query(`
    insert into public.order_items (order_id, description, quantity, unit_weight_kg)
    select o.id, 'Raiz ativa ' || r, 2, 1.5
      from public.orders o
      cross join generate_series(1, 2) as r
     where o.code like 'OF-PERB-ACTIVE-%'
  `);
  await db.query(`
    insert into public.production_processes
      (order_item_id, process_id, status, quantity_planned, quantity_completed)
    select oi.id, p.id, 'NAO_INICIADO', oi.quantity, 0
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      cross join public.processes p
     where o.code like 'OF-PERB-ACTIVE-%'
  `);

  await db.query(`analyze`);
}

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = created.close;
  await seed();
  adminId = await createUser(db, "production-rows-perf-admin@example.test", "ADMIN");
  await asSuperUser(db);
}, 180_000);

afterAll(async () => {
  await close();
});

describe("desempenho de get_production_rows_by_order com histórico e romaneios", () => {
  it("mantém a listagem de OF e o sequenciamento responsivos na mesma carga", async () => {
    await asUser(db, "authenticated", adminId);
    const { value, ms } = await timed(async () => {
      const [production, scheduling] = await Promise.all([
        db.query<{ total_count: number }>(
          `select total_count
             from public.get_production_rows_by_order(
               p_delivery_filter => 'ALL',
               p_today => current_date,
               p_sort => 'delivery_date',
               p_sort_dir => 'desc',
               p_limit => 50
             )`,
        ),
        db.query<{ queue_rows: number }>(
          `select coalesce(sum(jsonb_array_length(rows)), 0)::int as queue_rows
             from public.get_all_process_scheduling()`,
        ),
      ]);
      return { production, scheduling };
    });

    expect(Number(value.production.rows[0]?.total_count ?? 0)).toBeGreaterThan(0);
    expect(Number(value.scheduling.rows[0]?.queue_rows ?? 0)).toBeGreaterThan(0);
    expect(ms).toBeLessThan(BUDGET_MS);
    await asSuperUser(db);
  });

  it("lista a gestão de OF com histórico grande dentro do orçamento", async () => {
    await asUser(db, "authenticated", adminId);
    const { value, ms } = await timed(() =>
      db.query<{ total_count: number; order_code: string }>(
        `select total_count, order_code
           from public.get_production_rows_by_order(
             p_search => null,
             p_order_status => null,
             p_process_code => null,
             p_process_status => null,
             p_delivery_filter => 'ALL',
             p_today => current_date,
             p_sort => 'delivery_date',
             p_sort_dir => 'desc',
             p_offset => 0,
             p_limit => 50
           )`,
      ),
    );

    const total = Number(value.rows[0]?.total_count ?? 0);
    expect(total).toBe(
      HISTORY_ORDERS +
        EXPEDITED_ORDERS -
        FULLY_SHIPPED_ORDERS +
        ACTIVE_ORDERS,
    );
    expect(value.rows.some((row) => row.order_code.startsWith("OF-PERB-ACTIVE-"))).toBe(true);
    expect(ms).toBeLessThan(BUDGET_MS);
    await asSuperUser(db);
  });

  it("filtra por processo e entrega sem varrer o histórico fora do recorte", async () => {
    await asUser(db, "authenticated", adminId);
    const { value, ms } = await timed(() =>
      db.query<{ total_count: number }>(
        `select total_count
           from public.get_production_rows_by_order(
             p_search => null,
             p_order_status => 'EM_PRODUCAO',
             p_process_code => 'EXP',
             p_process_status => 'NAO_INICIADO',
             p_delivery_filter => 'NEXT_30_DAYS',
             p_today => current_date,
             p_sort => 'delivery_date',
             p_sort_dir => 'asc',
             p_offset => 0,
             p_limit => 50
           )`,
      ),
    );

    expect(Number(value.rows[0]?.total_count ?? 0)).toBe(ACTIVE_ORDERS);
    expect(ms).toBeLessThan(BUDGET_MS);
    await asSuperUser(db);
  });
});
