import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

const BUDGET_MS = 2_000;
const NO_EXP_HISTORY_ORDERS = 1_200;
const EXPEDITED_HISTORY_ORDERS = 60;
const ACTIVE_ORDERS = 10;

let db: PGlite;
let close: () => Promise<void>;
let adminId: string;
let laserProcessId: string;

async function timed<T>(run: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = performance.now();
  const value = await run();
  return { value, ms: performance.now() - start };
}

async function seed(): Promise<void> {
  await asSuperUser(db);

  // Histórico grande com produção em todos os processos, exceto EXP. Esse é
  // o volume que a classificação antiga varria para todas as OFs visíveis.
  await db.query(`
    insert into public.orders (code, type, customer_name, status, delivery_date)
    select
      'OF-HIST-NOEXP-' || lpad(n::text, 5, '0'),
      'OF',
      'Cliente histórico ' || (n % 50),
      'CONCLUIDO',
      current_date - n
    from generate_series(1, ${NO_EXP_HISTORY_ORDERS}) as n
  `);
  await db.query(`
    insert into public.order_items (order_id, description, quantity, unit_weight_kg)
    select o.id, 'Raiz histórica ' || r, 1, 2
      from public.orders o
      cross join generate_series(1, 2) as r
     where o.code like 'OF-HIST-NOEXP-%'
  `);
  await db.query(`
    insert into public.production_processes (order_item_id, process_id, status, quantity_planned, quantity_completed)
    select oi.id, p.id, 'CONCLUIDO', oi.quantity, oi.quantity
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      cross join public.processes p
     where o.code like 'OF-HIST-NOEXP-%'
       and p.code <> 'EXP'
  `);

  // Histórico realmente expedido: deve aparecer nas filas com peso zero.
  await db.query(`
    insert into public.orders (code, type, customer_name, status, delivery_date)
    select
      'OF-HIST-EXP-' || lpad(n::text, 5, '0'),
      'OF',
      'Cliente expedido ' || (n % 50),
      'CONCLUIDO',
      current_date - n
    from generate_series(1, ${EXPEDITED_HISTORY_ORDERS}) as n
  `);
  await db.query(`
    insert into public.order_items (order_id, description, quantity, unit_weight_kg)
    select o.id, 'Raiz expedida ' || r, 1, 2
      from public.orders o
      cross join generate_series(1, 2) as r
     where o.code like 'OF-HIST-EXP-%'
  `);
  await db.query(`
    insert into public.production_processes (order_item_id, process_id, status, quantity_planned, quantity_completed, completed_at)
    select oi.id, p.id, 'CONCLUIDO', oi.quantity, oi.quantity, current_date - 10
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      cross join public.processes p
     where o.code like 'OF-HIST-EXP-%'
       and p.code <> 'MP'
  `);

  // Fila ativa enxuta, com EXP pendente.
  await db.query(`
    insert into public.orders (code, type, customer_name, status, delivery_date)
    select
      'OF-ACTIVE-PERF-' || lpad(n::text, 3, '0'),
      'OF',
      'Cliente ativo ' || n,
      'EM_PRODUCAO',
      current_date + n
    from generate_series(1, ${ACTIVE_ORDERS}) as n
  `);
  await db.query(`
    insert into public.order_items (order_id, description, quantity, unit_weight_kg)
    select o.id, 'Raiz ativa ' || r, 1, 2
      from public.orders o
      cross join generate_series(1, 2) as r
     where o.code like 'OF-ACTIVE-PERF-%'
  `);
  await db.query(`
    insert into public.production_processes (order_item_id, process_id, status, quantity_planned, quantity_completed)
    select oi.id, p.id, 'NAO_INICIADO', oi.quantity, 0
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      cross join public.processes p
     where o.code like 'OF-ACTIVE-PERF-%'
  `);

  await db.query(`analyze`);
}

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = created.close;
  await seed();
  adminId = await createUser(db, "history-perf-admin@example.test", "ADMIN");
  await asSuperUser(db);
  const { rows } = await db.query<{ id: string }>(
    `select id from public.processes where code = 'LASER'`,
  );
  laserProcessId = rows[0]!.id;
}, 180_000);

afterAll(async () => {
  await close();
});

describe("desempenho do sequenciamento com histórico grande", () => {
  it("get_all_process_scheduling não classifica histórico sem EXP e responde em até 2 segundos", async () => {
    await asUser(db, "authenticated", adminId);
    const { value, ms } = await timed(() =>
      db.query<{ process_count: number; queue_rows: number }>(
        `select count(*)::int as process_count,
                coalesce(sum(jsonb_array_length(rows)), 0)::int as queue_rows
           from public.get_all_process_scheduling()`,
      ),
    );

    expect(Number(value.rows[0]?.process_count)).toBeGreaterThan(0);
    expect(Number(value.rows[0]?.queue_rows)).toBeGreaterThan(0);
    expect(ms).toBeLessThan(BUDGET_MS);

    const { rows } = await db.query<{ process_code: string; rows: { order_id: string }[] }>(
      `select process_code, rows
         from public.get_all_process_scheduling()
        where process_code = 'LASER'`,
    );
    const orderIds = rows[0]?.rows.map((row) => row.order_id) ?? [];
    const { rows: codes } = await db.query<{ code: string; is_expedited: boolean }>(
      `select o.code,
              o.code like 'OF-HIST-EXP-%' as is_expedited
         from public.orders o
        where o.id = any($1::uuid[])`,
      [orderIds],
    );

    expect(codes.some((row) => row.code.startsWith("OF-ACTIVE-PERF-"))).toBe(true);
    expect(codes.some((row) => row.code.startsWith("OF-HIST-EXP-"))).toBe(true);
    expect(codes.some((row) => row.code.startsWith("OF-HIST-NOEXP-"))).toBe(false);
    expect(codes.filter((row) => row.is_expedited)).toHaveLength(EXPEDITED_HISTORY_ORDERS);
    await asSuperUser(db);
  });

  it("o bundle do Sequenciamento mantém o mesmo recorte em até 2 segundos", async () => {
    await asUser(db, "authenticated", adminId);
    const { value, ms } = await timed(() =>
      db.query<{
        bundle: {
          rows: unknown[];
          queues: { process_code: string; rows: unknown[] }[];
        };
      }>(`select public.get_process_scheduling_bundle($1::uuid, null) as bundle`, [laserProcessId]),
    );

    const bundle = value.rows[0]?.bundle;
    expect((bundle?.rows ?? []).length).toBe(ACTIVE_ORDERS);
    expect((bundle?.queues ?? []).some((queue) => queue.process_code === "LASER")).toBe(true);
    expect(ms).toBeLessThan(BUDGET_MS);
    await asSuperUser(db);
  });
});
