import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

interface Snapshot {
  queues: NormalizedQueue[];
  bundle: {
    rows: Record<string, unknown>[];
    queues: NormalizedQueue[];
  };
  processScheduling: Record<string, unknown>[];
  expFlags: Record<string, boolean>;
}

interface NormalizedQueue {
  process_code: string;
  anchor_date: string | null;
  rows: Record<string, unknown>[];
}

const MISSING_ORDER_ID = "00000000-0000-0000-0000-000000000000";
const PROCESS_CODES = ["LASER", "SOLDA", "EXP", "MP"];

async function insertOrder(
  db: PGlite,
  code: string,
  status: string,
  deliveryDate: string,
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.orders (code, type, customer_name, status, delivery_date)
     values ($1, 'OF', 'Cliente ' || $1, $2, $3::date)
     returning id`,
    [code, status, deliveryDate],
  );
  return rows[0]!.id;
}

async function insertRootItem(
  db: PGlite,
  orderId: string,
  quantity: number,
  unitWeight: number,
  seq: number | null = null,
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.order_items
       (order_id, description, quantity, unit_weight_kg, seq)
     values ($1, 'Item raiz', $2, $3, $4)
     returning id`,
    [orderId, quantity, unitWeight, seq],
  );
  return rows[0]!.id;
}

async function addProcess(
  db: PGlite,
  itemId: string,
  code: string,
  status: string,
  options: {
    completedAt?: string;
    quantityCompleted?: number;
  } = {},
): Promise<void> {
  const { rows } = await db.query<{ id: string }>(
    `select id from public.processes where code = $1`,
    [code],
  );
  const processId = rows[0]?.id;
  if (!processId) throw new Error(`Processo ausente no catálogo: ${code}`);

  await db.query(
    `insert into public.production_processes
       (order_item_id, process_id, status, quantity_planned, quantity_completed, completed_at)
     values ($1, $2, $3, null, $4, $5::timestamptz)`,
    [itemId, processId, status, options.quantityCompleted ?? null, options.completedAt ?? null],
  );
}

async function seedFixture(db: PGlite): Promise<void> {
  await asSuperUser(db);

  // Ativas com EXP pendente/concluído e os três estados de MP.
  const activePending = await insertOrder(db, "ACTIVE-PENDING", "PLANEJADO", "2026-12-10");
  const activePendingItem = await insertRootItem(db, activePending, 2, 10, 2);
  await addProcess(db, activePendingItem, "LASER", "NAO_INICIADO");
  await addProcess(db, activePendingItem, "EXP", "NAO_INICIADO");
  await addProcess(db, activePendingItem, "MP", "NAO_INICIADO", { quantityCompleted: 0 });

  const activeExpedited = await insertOrder(db, "ACTIVE-EXPEDITED", "EM_PRODUCAO", "2026-12-11");
  const activeExpeditedItem = await insertRootItem(db, activeExpedited, 1, 30, 1);
  await addProcess(db, activeExpeditedItem, "LASER", "CONCLUIDO", { quantityCompleted: 1 });
  await addProcess(db, activeExpeditedItem, "EXP", "CONCLUIDO", {
    completedAt: "2026-12-01T08:00:00Z",
    quantityCompleted: 1,
  });

  const activePartial = await insertOrder(db, "ACTIVE-MP-PARTIAL", "PLANEJADO", "2026-12-12");
  const activePartialRoot1 = await insertRootItem(db, activePartial, 1, 10);
  const activePartialRoot2 = await insertRootItem(db, activePartial, 1, 10);
  await addProcess(db, activePartialRoot1, "LASER", "NAO_INICIADO");
  await addProcess(db, activePartialRoot2, "LASER", "NAO_INICIADO");
  await addProcess(db, activePartialRoot1, "MP", "CONCLUIDO", { quantityCompleted: 1 });
  await addProcess(db, activePartialRoot2, "MP", "NAO_INICIADO", { quantityCompleted: 0 });

  const activeTotal = await insertOrder(db, "ACTIVE-MP-TOTAL", "PLANEJADO", "2026-12-13");
  const activeTotalItem = await insertRootItem(db, activeTotal, 1, 10);
  await addProcess(db, activeTotalItem, "LASER", "NAO_INICIADO");
  await addProcess(db, activeTotalItem, "MP", "CONCLUIDO", { quantityCompleted: 1 });

  const activeNa = await insertOrder(db, "ACTIVE-MP-NA", "PLANEJADO", "2026-12-14");
  const activeNaItem = await insertRootItem(db, activeNa, 1, 10);
  await addProcess(db, activeNaItem, "LASER", "NAO_INICIADO");
  await addProcess(db, activeNaItem, "MP", "NAO_APLICAVEL");

  // Histórica expedida com múltiplas raízes: exp_completed_at é a maior data.
  const histExpedited = await insertOrder(db, "HIST-EXPEDITED-2ROOTS", "CONCLUIDO", "2026-11-01");
  const histExpeditedRoot1 = await insertRootItem(db, histExpedited, 1, 10);
  const histExpeditedRoot2 = await insertRootItem(db, histExpedited, 2, 5);
  await addProcess(db, histExpeditedRoot1, "LASER", "CONCLUIDO", { quantityCompleted: 1 });
  await addProcess(db, histExpeditedRoot2, "LASER", "CONCLUIDO", { quantityCompleted: 2 });
  await addProcess(db, histExpeditedRoot1, "EXP", "CONCLUIDO", {
    completedAt: "2026-10-01T10:00:00Z",
    quantityCompleted: 1,
  });
  await addProcess(db, histExpeditedRoot2, "EXP", "CONCLUIDO", {
    completedAt: "2026-10-03T10:00:00Z",
    quantityCompleted: 2,
  });

  // EXP NAO_APLICAVEL em uma raiz não impede a conclusão quando as raízes
  // têm EXP e ao menos um aplicável foi concluído.
  const histExpeditedNa = await insertOrder(db, "HIST-EXPEDITED-NA", "CONCLUIDO", "2026-10-20");
  const histExpeditedNaRoot1 = await insertRootItem(db, histExpeditedNa, 1, 10);
  const histExpeditedNaRoot2 = await insertRootItem(db, histExpeditedNa, 1, 10);
  await addProcess(db, histExpeditedNaRoot1, "LASER", "CONCLUIDO", { quantityCompleted: 1 });
  await addProcess(db, histExpeditedNaRoot2, "LASER", "CONCLUIDO", { quantityCompleted: 1 });
  await addProcess(db, histExpeditedNaRoot1, "EXP", "CONCLUIDO", {
    completedAt: "2026-10-05T10:00:00Z",
    quantityCompleted: 1,
  });
  await addProcess(db, histExpeditedNaRoot2, "EXP", "NAO_APLICAVEL");

  // Casos que não satisfazem a regra de expedição e não podem entrar nas filas.
  const histMissingExp = await insertOrder(db, "HIST-MISSING-EXP", "CONCLUIDO", "2026-10-21");
  const histMissingRoot1 = await insertRootItem(db, histMissingExp, 1, 10);
  const histMissingRoot2 = await insertRootItem(db, histMissingExp, 1, 10);
  await addProcess(db, histMissingRoot1, "LASER", "CONCLUIDO");
  await addProcess(db, histMissingRoot2, "LASER", "CONCLUIDO");
  await addProcess(db, histMissingRoot1, "EXP", "CONCLUIDO", {
    completedAt: "2026-10-06T10:00:00Z",
  });

  const histPartial = await insertOrder(db, "HIST-PARTIAL-EXP", "CONCLUIDO", "2026-10-22");
  const histPartialRoot1 = await insertRootItem(db, histPartial, 1, 10);
  const histPartialRoot2 = await insertRootItem(db, histPartial, 1, 10);
  await addProcess(db, histPartialRoot1, "LASER", "CONCLUIDO");
  await addProcess(db, histPartialRoot2, "LASER", "CONCLUIDO");
  await addProcess(db, histPartialRoot1, "EXP", "CONCLUIDO", {
    completedAt: "2026-10-07T10:00:00Z",
  });
  await addProcess(db, histPartialRoot2, "EXP", "NAO_INICIADO");

  const histOnlyNa = await insertOrder(db, "HIST-ONLY-NA", "CONCLUIDO", "2026-10-23");
  const histOnlyNaItem = await insertRootItem(db, histOnlyNa, 1, 10);
  await addProcess(db, histOnlyNaItem, "LASER", "CONCLUIDO");
  await addProcess(db, histOnlyNaItem, "EXP", "NAO_APLICAVEL");

  const histNoExp = await insertOrder(db, "HIST-NO-EXP", "CONCLUIDO", "2026-10-24");
  const histNoExpItem = await insertRootItem(db, histNoExp, 1, 10);
  for (const code of PROCESS_CODES.filter((value) => value !== "EXP")) {
    await addProcess(db, histNoExpItem, code, "CONCLUIDO");
  }

  // A regra atual também considera expedida uma OF histórica cancelada.
  const histCancelled = await insertOrder(db, "HIST-CANCELLED-EXPEDITED", "CANCELADO", "2026-09-15");
  const histCancelledItem = await insertRootItem(db, histCancelled, 1, 10);
  await addProcess(db, histCancelledItem, "LASER", "CONCLUIDO", { quantityCompleted: 1 });
  await addProcess(db, histCancelledItem, "EXP", "CONCLUIDO", {
    completedAt: "2026-09-01T10:00:00Z",
    quantityCompleted: 1,
  });
}

async function snapshot(db: PGlite, adminId: string): Promise<Snapshot> {
  await asUser(db, "authenticated", adminId);

  const { rows: processRows } = await db.query<{ id: string; code: string }>(
    `select id, code from public.processes where code = 'LASER'`,
  );
  const laserProcessId = processRows[0]!.id;

  const { rows: orderRows } = await db.query<{ id: string; code: string }>(
    `select id, code from public.orders`,
  );
  const orderCodeById = new Map(orderRows.map((row) => [row.id, row.code]));

  const { rows: queueRows } = await db.query<{
    process_code: string;
    anchor_date: string | null;
    rows: Record<string, unknown>[] | null;
  }>(
    `select process_code, anchor_date, rows
       from public.get_all_process_scheduling() queue
      order by process_code`,
  );

  const normalizeQueues = (
    rows: readonly {
      process_code: string;
      anchor_date: string | null;
      rows: Record<string, unknown>[] | null;
    }[],
  ): NormalizedQueue[] =>
    rows.map((queue) => ({
      process_code: queue.process_code,
      anchor_date: queue.anchor_date,
      rows: (queue.rows ?? []).map((row) => ({
        ...row,
        order_code: orderCodeById.get(String(row.order_id)),
        order_id: undefined,
      })),
    }));

  const { rows: bundleResult } = await db.query<{
    bundle: {
      rows: Record<string, unknown>[];
      queues: {
        process_code: string;
        anchor_date: string | null;
        rows: Record<string, unknown>[] | null;
      }[];
    };
  }>(`select public.get_process_scheduling_bundle($1::uuid, null) as bundle`, [laserProcessId]);
  const bundle = bundleResult[0]!.bundle;

  const { rows: processSchedulingRows } = await db.query<Record<string, unknown>[]>(
    `select order_id, order_code, order_type, customer_name, delivery_date,
            order_status, product_group_id, family_description,
            family_abbreviation, group_type, quantity, weight_kg,
            capacity_kg, "position", notes, process_status, mp_state
       from public.get_process_scheduling($1::uuid, null)
      order by order_code`,
    [laserProcessId],
  );

  const { rows: bulkRows } = await db.query<{ order_id: string; exp_concluded: boolean }>(
    `select order_id, exp_concluded
       from public.order_exp_concluded_bulk(
         array_append($1::uuid[], $2::uuid)
       )
      order by order_id`,
    [orderRows.map((row) => row.id), MISSING_ORDER_ID],
  );
  const expFlags = Object.fromEntries(
    bulkRows.map((row) => [orderCodeById.get(row.order_id) ?? row.order_id, row.exp_concluded]),
  );

  await asSuperUser(db);

  return {
    queues: normalizeQueues(queueRows),
    bundle: {
      rows: bundle.rows
        .map((row) => ({
          ...row,
          order_code: row.order_code ?? orderCodeById.get(String(row.order_id)),
          order_id: undefined,
        }))
        .sort((a, b) => String(a.order_code).localeCompare(String(b.order_code))),
      queues: normalizeQueues(bundle.queues),
    },
    processScheduling: processSchedulingRows.map((row) => ({
      ...row,
      order_id: undefined,
    })),
    expFlags,
  };
}

describe("177 — escopo histórico e equivalência das RPCs de sequenciamento", () => {
  let legacyDb: PGlite;
  let closeLegacy: () => Promise<void>;
  let currentDb: PGlite;
  let closeCurrent: () => Promise<void>;
  let legacyAdminId: string;
  let currentAdminId: string;
  let legacySnapshot: Snapshot;
  let currentSnapshot: Snapshot;

  beforeAll(async () => {
    const legacy = await createTestDatabase({
      maxMigration: "176_harden_workforce_allocation_role_options_view.sql",
    });
    legacyDb = legacy.db;
    closeLegacy = legacy.close;
    await seedFixture(legacyDb);
    legacyAdminId = await createUser(legacyDb, "history-legacy@example.test", "ADMIN");
    legacySnapshot = await snapshot(legacyDb, legacyAdminId);

    const current = await createTestDatabase();
    currentDb = current.db;
    closeCurrent = current.close;
    await seedFixture(currentDb);
    currentAdminId = await createUser(currentDb, "history-current@example.test", "ADMIN");
    currentSnapshot = await snapshot(currentDb, currentAdminId);
  }, 120_000);

  afterAll(async () => {
    await closeLegacy();
    await closeCurrent();
  });

  it("preserva exatamente a saída das RPCs em relação à implementação anterior", () => {
    expect(currentSnapshot).toEqual(legacySnapshot);
  });

  it("mantém nas filas apenas OFs ativas e históricas realmente expedidas", () => {
    const laser = currentSnapshot.queues.find((queue) => queue.process_code === "LASER");
    expect(laser).toBeDefined();
    const codes = laser!.rows.map((row) => row.order_code);

    expect(codes).toEqual(
      expect.arrayContaining([
        "ACTIVE-PENDING",
        "ACTIVE-EXPEDITED",
        "ACTIVE-MP-PARTIAL",
        "ACTIVE-MP-TOTAL",
        "ACTIVE-MP-NA",
        "HIST-EXPEDITED-2ROOTS",
        "HIST-EXPEDITED-NA",
        "HIST-CANCELLED-EXPEDITED",
      ]),
    );

    for (const excluded of [
      "HIST-MISSING-EXP",
      "HIST-PARTIAL-EXP",
      "HIST-ONLY-NA",
      "HIST-NO-EXP",
    ]) {
      expect(codes).not.toContain(excluded);
    }
  });

  it("mantém a regra de EXP e os campos derivados nas filas", () => {
    const laser = currentSnapshot.queues.find((queue) => queue.process_code === "LASER")!;
    const byCode = new Map(laser.rows.map((row) => [row.order_code, row]));

    expect(byCode.get("ACTIVE-PENDING")).toMatchObject({
      exp_concluded: false,
      weight_kg: 20,
      process_concluded: false,
    });
    expect(byCode.get("ACTIVE-EXPEDITED")).toMatchObject({
      exp_concluded: true,
      weight_kg: 0,
      exp_completed_at: "2026-12-01T08:00:00+00:00",
    });
    expect(byCode.get("ACTIVE-PENDING")?.position).toBe(2);
    expect(byCode.get("ACTIVE-EXPEDITED")?.position).toBe(1);

    const multiRoot = byCode.get("HIST-EXPEDITED-2ROOTS");
    expect(Number(multiRoot?.weight_kg)).toBe(0);
    expect(multiRoot?.exp_concluded).toBe(true);
    expect(new Date(String(multiRoot?.exp_completed_at)).toISOString()).toBe(
      "2026-10-03T10:00:00.000Z",
    );

    expect(byCode.get("HIST-EXPEDITED-NA")?.exp_concluded).toBe(true);
    expect(byCode.get("HIST-CANCELLED-EXPEDITED")?.exp_concluded).toBe(true);

    expect(currentSnapshot.expFlags["HIST-MISSING-EXP"]).toBe(false);
    expect(currentSnapshot.expFlags["HIST-PARTIAL-EXP"]).toBe(false);
    expect(currentSnapshot.expFlags["HIST-ONLY-NA"]).toBe(false);
    expect(currentSnapshot.expFlags["HIST-NO-EXP"]).toBe(false);
    expect(currentSnapshot.expFlags[MISSING_ORDER_ID]).toBe(false);
  });

  it("mantém o bundle e a situação de MP coerentes com a regra original", () => {
    const rowsByCode = new Map(
      currentSnapshot.bundle.rows.map((row) => [row.order_code, row]),
    );
    expect([...rowsByCode.keys()].sort()).toEqual([
      "ACTIVE-MP-NA",
      "ACTIVE-MP-PARTIAL",
      "ACTIVE-MP-TOTAL",
      "ACTIVE-PENDING",
    ]);
    expect(rowsByCode.get("ACTIVE-MP-PARTIAL")?.mp_state).toBe("PARCIAL");
    expect(rowsByCode.get("ACTIVE-MP-TOTAL")?.mp_state).toBe("TOTAL");
    expect(rowsByCode.get("ACTIVE-MP-NA")?.mp_state).toBeNull();
    expect(rowsByCode.get("ACTIVE-PENDING")?.mp_state).toBe("NONE");

    const bundleLaser = currentSnapshot.bundle.queues.find(
      (queue) => queue.process_code === "LASER",
    );
    const allLaser = currentSnapshot.queues.find((queue) => queue.process_code === "LASER");
    expect(bundleLaser).toEqual(allLaser);
  });

  it("mantém o contrato da função em lote e o filtro de EXP no SQL implantado", async () => {
    await asSuperUser(currentDb);
    const { rows } = await currentDb.query<{ name: string; definition: string }>(
      `select proname as name, pg_get_functiondef(oid) as definition
         from pg_proc
        where pronamespace = 'public'::regnamespace
          and proname in (
            'order_exp_concluded_bulk',
            'get_all_process_scheduling',
            'get_process_scheduling_bundle'
          )`,
    );
    const definitions = new Map(rows.map((row) => [row.name, row.definition]));

    expect(definitions.get("order_exp_concluded_bulk")).toContain("process.code = 'EXP'");
    expect(definitions.get("order_exp_concluded_bulk")).toContain("left join lateral");
    for (const name of ["get_all_process_scheduling", "get_process_scheduling_bundle"]) {
      const definition = definitions.get(name) ?? "";
      expect(definition, name).toContain("historical_exp_candidates");
      expect(definition, name).toContain("production.status <> 'NAO_APLICAVEL'");
      expect(definition, name).toContain("candidate_ids");
      expect(definition, name).toContain("order_metrics");
      expect(definition, name).toContain("item_process_state");
    }
  });
});
