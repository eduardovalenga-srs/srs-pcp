import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

type OrderStatus = "PLANEJADO" | "EM_PRODUCAO" | "CONCLUIDO" | "CANCELADO";

interface SeedIds {
  orders: Record<string, string>;
  items: Record<string, string>;
  processes: Record<string, string>;
}

interface ItemOptions {
  orderKey: string;
  key: string;
  parentKey?: string;
  family?: string | null;
  parentItem?: string | null;
  description?: string;
  quantity: number;
  unitWeight?: number | null;
  deliveryDate?: string | null;
  seq?: number | null;
}

interface CaseParams {
  search?: string | null;
  orderStatus?: string | null;
  processCode?: string | null;
  processStatus?: string | null;
  deliveryFilter?: string | null;
  today?: string | null;
  sort?: string | null;
  sortDir?: string | null;
  offset?: number | null;
  limit?: number | null;
  orderCode?: string | null;
  customer?: string | null;
  qtyMin?: number | null;
  qtyMax?: number | null;
  weightMin?: number | null;
  weightMax?: number | null;
  deliveryFrom?: string | null;
  deliveryTo?: string | null;
  seq?: number | null;
}

async function insertOrder(
  db: PGlite,
  code: string,
  status: OrderStatus,
  customer: string,
  deliveryDate: string | null,
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.orders (code, type, customer_name, status, delivery_date)
     values ($1, 'OF', $2, $3, $4::date)
     returning id`,
    [code, customer, status, deliveryDate],
  );
  return rows[0]!.id;
}

async function insertItem(
  db: PGlite,
  ids: SeedIds,
  options: ItemOptions,
): Promise<string> {
  const orderId = ids.orders[options.orderKey]!;
  const parentId = options.parentKey ? ids.items[options.parentKey]! : null;
  const { rows } = await db.query<{ id: string }>(
    `insert into public.order_items
       (order_id, family, parent_item, description, quantity, unit_weight_kg,
        delivery_date, seq, parent_order_item_id)
     values ($1, $2, $3, $4, $5, $6, $7::date, $8, $9)
     returning id`,
    [
      orderId,
      options.family ?? null,
      options.parentItem ?? null,
      options.description ?? options.key,
      options.quantity,
      options.unitWeight ?? null,
      options.deliveryDate ?? null,
      options.seq ?? null,
      parentId,
    ],
  );
  const id = rows[0]!.id;
  ids.items[options.key] = id;
  return id;
}

async function addProcess(
  db: PGlite,
  ids: SeedIds,
  itemKey: string,
  processCode: string,
  status: string,
  planned: number | null = null,
  completed: number | null = null,
  completedAt: string | null = null,
): Promise<void> {
  await db.query(
    `insert into public.production_processes
       (order_item_id, process_id, status, quantity_planned, quantity_completed, completed_at)
     values ($1, $2, $3, $4, $5, $6::timestamptz)`,
    [
      ids.items[itemKey]!,
      ids.processes[processCode]!,
      status,
      planned,
      completed,
      completedAt,
    ],
  );
}

async function confirmShipment(
  db: PGlite,
  orderId: string,
  items: { itemKey: string; quantity: number }[],
  ids: SeedIds,
  status = "CONFIRMADO",
): Promise<void> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.romaneios (order_id, status)
     values ($1, $2)
     returning id`,
    [orderId, status],
  );
  const romaneioId = rows[0]!.id;
  for (const item of items) {
    await db.query(
      `insert into public.romaneio_items (romaneio_id, order_item_id, quantity)
       values ($1, $2, $3)`,
      [romaneioId, ids.items[item.itemKey]!, item.quantity],
    );
  }
}

async function seedFixture(db: PGlite): Promise<SeedIds> {
  await asSuperUser(db);
  const { rows: processRows } = await db.query<{ id: string; code: string }>(
    `select id, code from public.processes`,
  );
  const processes = Object.fromEntries(processRows.map((row) => [row.code, row.id]));
  const ids: SeedIds = { orders: {}, items: {}, processes };

  const orders: [string, OrderStatus, string, string | null][] = [
    ["ALFA", "PLANEJADO", "Cliente Alfa", "2026-12-10"],
    ["BETA", "EM_PRODUCAO", "Cliente Beta", "2026-12-20"],
    ["GAMA", "CONCLUIDO", "Cliente Gama", "2026-12-01"],
    ["DELTA", "CANCELADO", "Cliente Delta", null],
    ["EPSILON", "PLANEJADO", "Cliente Épsilon", "2026-12-25"],
    ["EMPTY", "PLANEJADO", "Sem Itens", "2026-12-25"],
    ["NAOAP", "EM_PRODUCAO", "Cliente Na", "2026-12-11"],
  ];
  for (const [key, status, customer, delivery] of orders) {
    ids.orders[key] = await insertOrder(db, `EQ-${key}`, status, customer, delivery);
  }

  // ALFA: duas raízes, filhos, expedição parcial, EXP parcial e vários processos.
  await insertItem(db, ids, {
    orderKey: "ALFA",
    key: "ALFA_R1",
    family: "PORTAS",
    parentItem: "ALFA-R1",
    description: "Porta principal",
    quantity: 10,
    unitWeight: 2,
    deliveryDate: "2026-12-09",
    seq: 1,
  });
  await insertItem(db, ids, {
    orderKey: "ALFA",
    key: "ALFA_R2",
    family: "JANELAS",
    parentItem: "ALFA-R2",
    description: "Janela lateral",
    quantity: 5,
    unitWeight: 3,
    deliveryDate: null,
    seq: 3,
  });
  await insertItem(db, ids, {
    orderKey: "ALFA",
    key: "ALFA_C1",
    parentKey: "ALFA_R1",
    family: "ACESSORIOS",
    parentItem: "ALFA-R1-C1",
    description: "Dobradiça especial",
    quantity: 10,
    unitWeight: 0.5,
    seq: 7,
  });
  await insertItem(db, ids, {
    orderKey: "ALFA",
    key: "ALFA_C2",
    parentKey: "ALFA_R1",
    family: "PORTAS",
    parentItem: "ALFA-R1-C2",
    description: "Fechadura",
    quantity: 4,
    unitWeight: 1,
  });
  await insertItem(db, ids, {
    orderKey: "ALFA",
    key: "ALFA_C3",
    parentKey: "ALFA_R2",
    family: "JANELAS",
    parentItem: "ALFA-R2-C1",
    description: "Vidro temperado",
    quantity: 5,
    unitWeight: 1.5,
  });

  await addProcess(db, ids, "ALFA_R1", "KIT", "NAO_INICIADO", 10, 0);
  await addProcess(db, ids, "ALFA_R1", "MP", "CONCLUIDO", 10, 10);
  await addProcess(db, ids, "ALFA_R1", "EXP", "CONCLUIDO", 10, 10, "2026-12-08T10:00:00Z");
  await addProcess(db, ids, "ALFA_R1", "SOLDA", "NAO_INICIADO", 10, 0);
  await addProcess(db, ids, "ALFA_R2", "MP", "NAO_INICIADO", 5, 0);
  await addProcess(db, ids, "ALFA_R2", "EXP", "NAO_INICIADO", 5, 0);
  await addProcess(db, ids, "ALFA_R2", "SOLDA", "CONCLUIDO", 5, 5, "2026-12-07T09:00:00Z");
  await addProcess(db, ids, "ALFA_C1", "LASER", "CONCLUIDO", 10, 10, "2026-12-06T10:00:00Z");
  await addProcess(db, ids, "ALFA_C1", "KIT", "NAO_INICIADO", 10, 0);
  await addProcess(db, ids, "ALFA_C1", "PRE_MTG", "NAO_INICIADO", 10, 0);
  await addProcess(db, ids, "ALFA_C2", "LASER", "NAO_INICIADO", 4, 0);
  await addProcess(db, ids, "ALFA_C2", "KIT", "CONCLUIDO", 4, 4, "2026-12-06T11:00:00Z");
  await addProcess(db, ids, "ALFA_C3", "LASER", "NAO_INICIADO", 5, 0);
  await addProcess(db, ids, "ALFA_C3", "KIT", "NAO_INICIADO", 5, 0);

  await confirmShipment(
    db,
    ids.orders.ALFA!,
    [
      { itemKey: "ALFA_R1", quantity: 4 },
      { itemKey: "ALFA_R2", quantity: 2 },
    ],
    ids,
  );
  await confirmShipment(db, ids.orders.ALFA!, [{ itemKey: "ALFA_R1", quantity: 10 }], ids, "ABERTO");

  // BETA: baixa total confirmada — sai da Gestão para usuário autorizado.
  await insertItem(db, ids, {
    orderKey: "BETA",
    key: "BETA_R1",
    family: "PORTAS",
    parentItem: "BETA-R1",
    description: "Porta expedida",
    quantity: 3,
    unitWeight: 4,
    deliveryDate: "2026-12-18",
    seq: 2,
  });
  await insertItem(db, ids, {
    orderKey: "BETA",
    key: "BETA_C1",
    parentKey: "BETA_R1",
    family: "PORTAS",
    parentItem: "BETA-R1-C1",
    description: "Kit concluído",
    quantity: 3,
    unitWeight: 1,
  });
  await addProcess(db, ids, "BETA_R1", "EXP", "CONCLUIDO", 3, 3, "2026-12-16T10:00:00Z");
  await addProcess(db, ids, "BETA_R1", "MP", "CONCLUIDO", 3, 3);
  await addProcess(db, ids, "BETA_C1", "LASER", "CONCLUIDO", 3, 3, "2026-12-15T10:00:00Z");
  await addProcess(db, ids, "BETA_C1", "KIT", "CONCLUIDO", 3, 3, "2026-12-15T11:00:00Z");
  await confirmShipment(db, ids.orders.BETA!, [{ itemKey: "BETA_R1", quantity: 3 }], ids);

  // GAMA: status concluído, baixa parcial e EXP misto (concluído + não aplicável).
  await insertItem(db, ids, {
    orderKey: "GAMA",
    key: "GAMA_R1",
    family: "ESTRUTURA",
    parentItem: "GAMA-R1",
    description: "Estrutura 1",
    quantity: 4,
    unitWeight: 5,
    deliveryDate: "2026-11-29",
    seq: 4,
  });
  await insertItem(db, ids, {
    orderKey: "GAMA",
    key: "GAMA_R2",
    family: "ESTRUTURA",
    parentItem: "GAMA-R2",
    description: "Estrutura 2",
    quantity: 6,
    unitWeight: 1,
    deliveryDate: "2026-12-05",
    seq: 5,
  });
  await addProcess(db, ids, "GAMA_R1", "EXP", "CONCLUIDO", 4, 4, "2026-11-28T10:00:00Z");
  await addProcess(db, ids, "GAMA_R1", "MP", "NAO_INICIADO", 4, 0);
  await addProcess(db, ids, "GAMA_R2", "EXP", "NAO_APLICAVEL");
  await addProcess(db, ids, "GAMA_R2", "MP", "NAO_INICIADO", 6, 0);
  await confirmShipment(db, ids.orders.GAMA!, [{ itemKey: "GAMA_R1", quantity: 1 }], ids);

  // DELTA: sem peso na raiz, família só com espaços, filho com busca textual.
  await insertItem(db, ids, {
    orderKey: "DELTA",
    key: "DELTA_R1",
    family: "   ",
    parentItem: "DELTA-R1",
    description: "Item sem peso",
    quantity: 1,
    unitWeight: null,
    deliveryDate: null,
    seq: 8,
  });
  await insertItem(db, ids, {
    orderKey: "DELTA",
    key: "DELTA_C1",
    parentKey: "DELTA_R1",
    family: "DIVERSOS",
    parentItem: "DELTA-R1-C1",
    description: "Peça oculta delta",
    quantity: 1,
    unitWeight: 1,
  });
  await addProcess(db, ids, "DELTA_C1", "KIT", "NAO_INICIADO", 1, 0);
  await addProcess(db, ids, "DELTA_C1", "LASER", "NAO_INICIADO", 1, 0);

  // EPSILON: uma raiz baixada e outra pendente.
  await insertItem(db, ids, {
    orderKey: "EPSILON",
    key: "EPSILON_R1",
    family: "PORTAS",
    parentItem: "EPSILON-R1",
    description: "Porta baixada",
    quantity: 2,
    unitWeight: 1,
    seq: 6,
  });
  await insertItem(db, ids, {
    orderKey: "EPSILON",
    key: "EPSILON_R2",
    family: "JANELAS",
    parentItem: "EPSILON-R2",
    description: "Janela pendente",
    quantity: 2,
    unitWeight: 1,
    seq: 6,
  });
  await addProcess(db, ids, "EPSILON_R2", "MP", "NAO_INICIADO", 2, 0);
  await addProcess(db, ids, "EPSILON_R2", "EXP", "NAO_INICIADO", 2, 0);
  await confirmShipment(db, ids.orders.EPSILON!, [{ itemKey: "EPSILON_R1", quantity: 2 }], ids);

  // NAOAP: processos explicitamente não aplicáveis.
  await insertItem(db, ids, {
    orderKey: "NAOAP",
    key: "NAOAP_R1",
    family: "PORTAS",
    parentItem: "NAOAP-R1",
    description: "Porta sem aplicação",
    quantity: 2,
    unitWeight: 2,
    deliveryDate: "2026-12-09",
    seq: 9,
  });
  await insertItem(db, ids, {
    orderKey: "NAOAP",
    key: "NAOAP_C1",
    parentKey: "NAOAP_R1",
    family: "PORTAS",
    parentItem: "NAOAP-R1-C1",
    description: "Componente não aplicável",
    quantity: 2,
    unitWeight: 1,
  });
  await addProcess(db, ids, "NAOAP_R1", "EXP", "NAO_APLICAVEL");
  await addProcess(db, ids, "NAOAP_R1", "MP", "NAO_INICIADO", 2, 0);
  await addProcess(db, ids, "NAOAP_R1", "SOLDA", "NAO_INICIADO", 2, 0);
  await addProcess(db, ids, "NAOAP_C1", "KIT", "NAO_APLICAVEL");
  await addProcess(db, ids, "NAOAP_C1", "LASER", "NAO_INICIADO", 2, 0);

  return ids;
}

function caseParams(overrides: CaseParams = {}): unknown[] {
  const p: Required<CaseParams> = {
    search: null,
    orderStatus: null,
    processCode: null,
    processStatus: null,
    deliveryFilter: "ALL",
    today: "2026-12-15",
    sort: "delivery_date",
    sortDir: "asc",
    offset: 0,
    limit: 50,
    orderCode: null,
    customer: null,
    qtyMin: null,
    qtyMax: null,
    weightMin: null,
    weightMax: null,
    deliveryFrom: null,
    deliveryTo: null,
    seq: null,
    ...overrides,
  };
  return [
    p.search,
    p.orderStatus,
    p.processCode,
    p.processStatus,
    p.deliveryFilter,
    p.today,
    p.sort,
    p.sortDir,
    p.offset,
    p.limit,
    p.orderCode,
    p.customer,
    p.qtyMin,
    p.qtyMax,
    p.weightMin,
    p.weightMax,
    p.deliveryFrom,
    p.deliveryTo,
    p.seq,
  ];
}

async function readRows(
  db: PGlite,
  roleUserId: string,
  overrides: CaseParams = {},
): Promise<Record<string, unknown>[]> {
  await asUser(db, "authenticated", roleUserId);
  const { rows } = await db.query<Record<string, unknown>>(
    `select * from public.get_production_rows_by_order(
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19
     )`,
    caseParams(overrides),
  );
  return rows.map((row) => {
    const normalized = { ...row };
    delete normalized.order_id;
    return normalized;
  });
}

const CASES: { name: string; params: CaseParams }[] = [
  { name: "padrão", params: {} },
  { name: "status EM_PRODUCAO", params: { orderStatus: "EM_PRODUCAO" } },
  { name: "status CONCLUIDO", params: { orderStatus: "CONCLUIDO" } },
  { name: "status CANCELADO", params: { orderStatus: "CANCELADO" } },
  { name: "busca por código", params: { search: "EQ-ALFA" } },
  { name: "busca por cliente", params: { search: "beta" } },
  { name: "busca por descrição de filho", params: { search: "Dobradiça" } },
  { name: "busca por item pai", params: { search: "ALFA-R2" } },
  { name: "busca por família", params: { search: "estrutura" } },
  { name: "filtro de código", params: { orderCode: "EQ-GAMA" } },
  { name: "filtro de cliente", params: { customer: "Cliente Épsilon" } },
  { name: "processo LASER", params: { processCode: "LASER" } },
  { name: "processo KIT", params: { processCode: "KIT" } },
  { name: "processo MP", params: { processCode: "MP" } },
  { name: "processo EXP", params: { processCode: "EXP" } },
  { name: "processo KIT concluído", params: { processCode: "KIT", processStatus: "CONCLUIDO" } },
  { name: "processo KIT não aplicável", params: { processCode: "KIT", processStatus: "NAO_APLICAVEL" } },
  { name: "status de processo sem código", params: { processStatus: "NAO_INICIADO" } },
  { name: "entrega OVERDUE", params: { deliveryFilter: "OVERDUE" } },
  { name: "entrega TODAY", params: { deliveryFilter: "TODAY" } },
  { name: "entrega NEXT_7_DAYS", params: { deliveryFilter: "NEXT_7_DAYS" } },
  { name: "entrega NEXT_30_DAYS", params: { deliveryFilter: "NEXT_30_DAYS" } },
  { name: "entrega filtro nulo", params: { deliveryFilter: null } },
  { name: "qtd mínima", params: { qtyMin: 5 } },
  { name: "qtd máxima", params: { qtyMax: 6 } },
  { name: "peso mínimo", params: { weightMin: 10 } },
  { name: "peso máximo", params: { weightMax: 0 } },
  { name: "janela de entrega", params: { deliveryFrom: "2026-12-01", deliveryTo: "2026-12-20" } },
  { name: "seq exato", params: { seq: 1 } },
  { name: "seq inexistente", params: { seq: 999 } },
  { name: "ordenação seq", params: { sort: "seq" } },
  { name: "ordenação cliente desc", params: { sort: "customer", sortDir: "desc" } },
  { name: "ordenação quantidade", params: { sort: "quantity", sortDir: "desc" } },
  { name: "ordenação peso", params: { sort: "weight_total" } },
  { name: "ordenação atraso", params: { sort: "overdue", sortDir: "desc" } },
  { name: "ordenação status do pedido", params: { sort: "order_status" } },
  { name: "ordenação tipo", params: { sort: "order_type" } },
  { name: "ordenação código", params: { sort: "order_code" } },
  { name: "ordenação processo LASER", params: { sort: "LASER" } },
  { name: "ordenação processo KIT desc", params: { sort: "KIT", sortDir: "desc" } },
  { name: "ordenação desconhecida", params: { sort: "inexistente" } },
  { name: "paginação página 2", params: { limit: 2, offset: 2 } },
  { name: "paginação vazia", params: { offset: 999 } },
];

describe("178 — get_production_rows_by_order equivalente à implementação anterior", () => {
  let legacyDb: PGlite;
  let closeLegacy: () => Promise<void>;
  let currentDb: PGlite;
  let closeCurrent: () => Promise<void>;
  let legacyAdminId: string;
  let currentAdminId: string;
  let legacyExternalId: string;
  let currentExternalId: string;

  beforeAll(async () => {
    const legacy = await createTestDatabase({
      maxMigration: "176_harden_workforce_allocation_role_options_view.sql",
    });
    legacyDb = legacy.db;
    closeLegacy = legacy.close;
    await seedFixture(legacyDb);
    legacyAdminId = await createUser(legacyDb, "order-legacy-admin@example.test", "ADMIN");
    legacyExternalId = await createUser(legacyDb, "order-legacy-external@example.test");
    await asSuperUser(legacyDb);
    await legacyDb.query(
      `update public.profiles set account_type = 'EXTERNAL' where id = $1`,
      [legacyExternalId],
    );

    const current = await createTestDatabase();
    currentDb = current.db;
    closeCurrent = current.close;
    await seedFixture(currentDb);
    currentAdminId = await createUser(currentDb, "order-current-admin@example.test", "ADMIN");
    currentExternalId = await createUser(currentDb, "order-current-external@example.test");
    await asSuperUser(currentDb);
    await currentDb.query(
      `update public.profiles set account_type = 'EXTERNAL' where id = $1`,
      [currentExternalId],
    );
  }, 120_000);

  afterAll(async () => {
    await closeLegacy();
    await closeCurrent();
  });

  it("preserva todas as combinações de filtros, ordenação e paginação para admin", async () => {
    for (const testCase of CASES) {
      const legacy = await readRows(legacyDb, legacyAdminId, testCase.params);
      const current = await readRows(currentDb, currentAdminId, testCase.params);
      expect(current, testCase.name).toEqual(legacy);
    }
  });

  it("preserva o comportamento de visibilidade de baixa total para usuário externo", async () => {
    for (const testCase of [
      { name: "padrão", params: {} },
      { name: "busca beta", params: { search: "beta" } },
      { name: "processo LASER", params: { processCode: "LASER" } },
      { name: "overdue", params: { deliveryFilter: "OVERDUE" } },
    ] satisfies { name: string; params: CaseParams }[]) {
      const legacy = await readRows(legacyDb, legacyExternalId, testCase.params);
      const current = await readRows(currentDb, currentExternalId, testCase.params);
      expect(current, testCase.name).toEqual(legacy);
    }
  });

  it("retorna os cards, totais e quebra por família esperados no conjunto base", async () => {
    const rows = await readRows(currentDb, currentAdminId, {});
    const first = rows[0]!;
    expect(Number(first.total_count)).toBe(5);
    expect(Number(first.overdue_count)).toBeGreaterThan(0);
    expect(Array.isArray(first.family_totals)).toBe(true);
    expect(rows.map((row) => row.order_code)).not.toContain("EQ-BETA");
    expect(rows.map((row) => row.order_code)).not.toContain("EQ-EMPTY");

    const alpha = rows.find((row) => row.order_code === "EQ-ALFA");
    expect(Number(alpha?.quantity)).toBe(9);
    expect(Number(alpha?.weight_kg)).toBe(21);
    expect(alpha?.processes).toMatchObject({
      MP: { status: "NAO_INICIADO", applicable: 2, done: 1 },
      KIT: { status: "NAO_INICIADO", applicable: 3, done: 1 },
      LASER: { status: "NAO_INICIADO", applicable: 3, done: 1 },
    });
  });

  it("ordena por data de proposta sem erro (corrige referência inválida da versão legada)", async () => {
    const rows = await readRows(currentDb, currentAdminId, { sort: "proposal_date" });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.map((row) => row.order_code)).toContain("EQ-ALFA");
  });
});
