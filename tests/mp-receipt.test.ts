import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

let db: PGlite;
let close: () => Promise<void>;
let gestorId: string;

/**
 * OF-A: pai com 2 filhos que consomem o MESMO material (TB33: 10 kg em
 * cada) — o material é uma LINHA só na tela, com 20 kg de peso total.
 * O CH-2 consome ainda a CHAPA (5 kg).
 */
let orderA: string;
let rootA: string;
let childA1: string;
let childA2: string;

/** OF-B: raiz SEM filhos e SEM material cadastrado (grupo sintético). */
let orderB: string;
let rootB: string;

/** Recibo gravado no 1º teste — usado na exclusão do último. */
let receipt1Id: string;

const MATERIAL_TB33 = "TB33.40X3.38::KG";
const MATERIAL_CHAPA = "CHAPA 3MM::KG";

async function createOrder(code: string, customer: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.orders (code, type, customer_name, status, delivery_date)
     values ($1, 'OF', $2, 'EM_PRODUCAO', '2026-11-20') returning id`,
    [code, customer],
  );
  return rows[0]?.id as string;
}

async function createItem(
  orderId: string,
  parentItemId: string | null,
  code: string,
  description: string,
  quantity: number,
  unitWeight: number,
  seq: number | null = null,
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.order_items
       (order_id, parent_item, description, quantity, unit_weight_kg, parent_order_item_id, status, seq)
     values ($1, $2, $3, $4, $5, $6, 'PLANEJADO', $7) returning id`,
    [orderId, code, description, quantity, unitWeight, parentItemId, seq],
  );
  return rows[0]?.id as string;
}

/** Material do item (`order_item_materials`) — insumo que o item consome. */
async function createMaterial(
  itemId: string,
  description: string,
  quantity: number,
  unit = "KG",
): Promise<void> {
  await db.query(
    `insert into public.order_item_materials (order_item_id, description, quantity, unit)
     values ($1, $2, $3, $4)`,
    [itemId, description, quantity, unit],
  );
}

/** Célula MP do item (status + quantidades do espelho 056/059). */
async function mpCell(itemId: string): Promise<{
  status: string;
  planned: number | null;
  completed: number | null;
  completedAt: string | null;
} | null> {
  const { rows } = await db.query<{
    status: string;
    planned: string | null;
    completed: string | null;
    completed_at: string | null;
  }>(
    `select pp.status,
            pp.quantity_planned::text as planned,
            pp.quantity_completed::text as completed,
            pp.completed_at::text as completed_at
       from public.production_processes pp
       join public.processes p on p.id = pp.process_id
      where pp.order_item_id = $1 and p.code = 'MP'`,
    [itemId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    status: row.status,
    planned: row.planned === null ? null : Number(row.planned),
    completed: row.completed === null ? null : Number(row.completed),
    completedAt: row.completed_at,
  };
}

/** Materiais da OF como a tela mostra (RPC `mp_order_materials`). */
async function orderMaterials(orderId: string): Promise<
  {
    materialKey: string;
    description: string;
    unit: string;
    totalKg: number;
    receivedKg: number;
    balanceKg: number;
  }[]
> {
  const { rows } = await db.query<{
    material_key: string;
    description: string;
    unit: string;
    need_kg: string;
    received_kg: string;
    balance_kg: string;
  }>(`select * from public.mp_order_materials($1)`, [orderId]);
  return rows.map((row) => ({
    materialKey: row.material_key,
    description: row.description,
    unit: row.unit,
    totalKg: Number(row.need_kg),
    receivedKg: Number(row.received_kg),
    balanceKg: Number(row.balance_kg),
  }));
}

/** Grava uma NOTA DE ENTRADA (RPC `save_mp_receipt`, 059/060). */
async function save(
  orderId: string,
  entryNumber: string,
  entryDate: string,
  materials: {
    materialKey: string;
    description: string;
    unit: string;
    quantityKg: number;
    lineValue?: number | null;
  }[],
  freeItems: {
    description: string;
    unit: string;
    quantity: number;
    lineValue?: number | null;
  }[] = [],
  header: Record<string, string | null> = {},
): Promise<{ id: string; number: number }> {
  const { rows } = await db.query<{ id: string; number: string }>(
    `select (r ->> 'id')::text as id, (r ->> 'number')::bigint as number
       from (select public.save_mp_receipt($1, $2, $3::date, null, $4::jsonb, $5::jsonb, $6::jsonb) as r) s`,
    [
      orderId,
      entryNumber,
      entryDate,
      JSON.stringify(materials),
      JSON.stringify(freeItems),
      JSON.stringify(header),
    ],
  );
  return { id: rows[0]?.id as string, number: Number(rows[0]?.number ?? 0) };
}

async function update(
  receiptId: string,
  entryNumber: string,
  entryDate: string,
  materials: {
    materialKey: string;
    description: string;
    unit: string;
    quantityKg: number;
    lineValue?: number | null;
  }[],
  freeItems: {
    description: string;
    unit: string;
    quantity: number;
    lineValue?: number | null;
  }[] = [],
  header: Record<string, string | null> = {},
): Promise<void> {
  await db.query(
    `select public.update_mp_receipt($1, $2, $3::date, null, $4::jsonb, $5::jsonb, $6::jsonb)`,
    [
      receiptId,
      entryNumber,
      entryDate,
      JSON.stringify(materials),
      JSON.stringify(freeItems),
      JSON.stringify(header),
    ],
  );
}

/** Linhas do seletor em cascata (cliente → OFs com pendência). */
async function customers(): Promise<
  { customerName: string | null; pendingMaterials: number; pendingKg: number | null }[]
> {
  const { rows } = await db.query<{ customer_name: string | null; ofs: unknown }>(
    `select customer_name, ofs from public.get_mp_receipt_customers()`,
  );
  return rows.flatMap((row) => {
    const ofs = Array.isArray(row.ofs) ? (row.ofs as Record<string, unknown>[]) : [];
    return ofs.map((of) => ({
      customerName: row.customer_name,
      pendingMaterials: Number(of.pending_materials ?? 0),
      pendingKg: of.pending_kg === null || of.pending_kg === undefined ? null : Number(of.pending_kg),
    }));
  });
}

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = created.close;

  await asSuperUser(db);
  gestorId = await createUser(db, "gestor.mp@serralheria.com", "GESTOR");

  // OF-A: pai com 2 filhos. CH-1 (seq 2) e CH-2 (seq 3) consomem o
  // mesmo TB33 (10 kg cada) — o CH-2 consome também a CHAPA (5 kg).
  // O seq do pai (1) é o do GRUPO: os dois filhos estão na mesma
  // sequência de produção.
  orderA = await createOrder("OF-MP-001", "Cliente A");
  rootA = await createItem(orderA, null, "PAI-1", "Conjunto de porta", 1, 15, 1);
  childA1 = await createItem(orderA, rootA, "CH-1", "Perfil 100x50", 2, 10, 2);
  childA2 = await createItem(orderA, rootA, "CH-2", "Chapa 3mm", 2, 5, 3);
  await createMaterial(childA1, "TB33.40X3.38", 10);
  await createMaterial(childA2, "TB33.40X3.38", 10);
  await createMaterial(childA2, "CHAPA 3MM", 5);

  // OF-B: raiz SEM filhos e SEM material — cai no grupo sintético.
  orderB = await createOrder("OF-MP-002", "Cliente B");
  rootB = await createItem(orderB, null, "SOZ-1", "Estrutura simples", 1, 12.5, 10);
});

afterAll(async () => {
  await close();
});

describe("recebimento de MP por matéria-prima (059)", () => {
  it("agrega os itens que consomem o mesmo material numa linha só", async () => {
    const materials = await orderMaterials(orderA);

    // TB33 aparece UMA vez, com 20 kg (10 do CH-1 + 10 do CH-2).
    const tb33 = materials.find((m) => m.materialKey === MATERIAL_TB33);
    expect(tb33).toMatchObject({
      description: "TB33.40X3.38",
      unit: "KG",
      totalKg: 20,
      receivedKg: 0,
      balanceKg: 20,
    });

    // A CHAPA (só do CH-2) é outra linha, com 5 kg.
    expect(materials.find((m) => m.materialKey === MATERIAL_CHAPA)).toMatchObject({
      totalKg: 5,
      balanceKg: 5,
    });

    // O material não aparece em duplicidade.
    expect(materials).toHaveLength(2);
  });

  it("registra a nota de entrada e distribui o material na ordem de produção", async () => {
    await asUser(db, "authenticated", gestorId);
    const receipt = await save(orderA, "NE-001", "2026-11-01", [
      {
        materialKey: MATERIAL_TB33,
        description: "TB33.40X3.38",
        unit: "KG",
        quantityKg: 15,
        lineValue: 225.5,
      },
    ], [], {
      series: "2",
      operationNature: "Retorno de industrialização",
      cfop: "1902",
      ncm: "73089010",
      cst: "050",
      cfopReturn: "5902",
      cfopBilling: "5124",
      accessKey: "1".repeat(44),
    });
    receipt1Id = receipt.id;
    expect(receipt.number).toBeGreaterThan(0);
    const savedMetadata = await db.query<{
      series: string;
      operation_nature: string;
      cfop: string;
      access_key: string;
    }>(
      `select series, operation_nature, cfop, access_key
         from public.mp_receipts where id = $1`,
      [receipt.id],
    );
    expect(savedMetadata.rows[0]).toMatchObject({
      series: "2",
      operation_nature: "Retorno de industrialização",
      cfop: "1902",
      access_key: "1".repeat(44),
    });
    const savedLine = await db.query<{ line_value: string }>(
      `select line_value::text as line_value
         from public.mp_receipt_materials
        where mp_receipt_id = $1 and material_key = $2`,
      [receipt.id, MATERIAL_TB33],
    );
    expect(savedLine.rows[0]?.line_value).toBe("225.50");
    await asSuperUser(db);

    // 15 kg de TB33: cobrem o CH-1 inteiro (10) e 5 kg do CH-2.
    expect(await mpCell(childA1)).toMatchObject({
      status: "CONCLUIDO",
      planned: 10,
      completed: 10,
    });
    expect(await mpCell(childA2)).toMatchObject({
      status: "NAO_INICIADO",
      planned: 15,
      completed: 5,
    });
    // O pai agrega os filhos: 25 kg planejados, 15 recebidos.
    expect(await mpCell(rootA)).toMatchObject({
      status: "NAO_INICIADO",
      planned: 25,
      completed: 15,
    });

    // O saldo do material caiu de 20 para 5.
    const tb33 = (await orderMaterials(orderA)).find((m) => m.materialKey === MATERIAL_TB33);
    expect(tb33).toMatchObject({ totalKg: 20, receivedKg: 15, balanceKg: 5 });
  });

  it("a data efetiva do item é a data da nota que cobriu o material", async () => {
    const filho = await mpCell(childA1);
    expect(filho?.completedAt).not.toBeNull();
    expect(new Date(filho?.completedAt as string).toISOString().slice(0, 10)).toBe("2026-11-01");
  });

  it("edita a nota atomicamente e recalcula o saldo sem trocar o número interno", async () => {
    await asSuperUser(db);
    const orderId = await createOrder("OF-MP-EDIT", "Cliente edição");
    const itemId = await createItem(orderId, null, "EDIT-1", "Peça editável", 1, 20);
    await createMaterial(itemId, "CHAPA EDITÁVEL", 20);

    await asUser(db, "authenticated", gestorId);
    const receipt = await save(
      orderId,
      "NE-EDIT-1",
      "2026-11-01",
      [
        {
          materialKey: "CHAPA EDITÁVEL::KG",
          description: "CHAPA EDITÁVEL",
          unit: "KG",
          quantityKg: 5,
          lineValue: 50,
        },
      ],
      [{ description: "Perfil livre", unit: "UN", quantity: 2, lineValue: 8 }],
      { series: "A", cfop: "1902" },
    );
    await update(
      receipt.id,
      "NE-EDIT-2",
      "2026-11-02",
      [
        {
          materialKey: "CHAPA EDITÁVEL::KG",
          description: "CHAPA EDITÁVEL",
          unit: "KG",
          quantityKg: 12,
          lineValue: 120.5,
        },
      ],
      [{ description: "Barra livre", unit: "M", quantity: 3, lineValue: 15.75 }],
      {
        series: "B",
        operationNature: "Retorno",
        cfopReturn: "5902",
        accessKey: "2".repeat(44),
      },
    );
    await asSuperUser(db);

    const { rows: header } = await db.query<{
      number: number;
      entry_number: string;
      entry_date: string;
      series: string;
      operation_nature: string;
      cfop_return: string;
      access_key: string;
    }>(
      `select number, entry_number, entry_date::text, series, operation_nature,
              cfop_return, access_key
         from public.mp_receipts where id = $1`,
      [receipt.id],
    );
    expect(header[0]).toMatchObject({
      number: receipt.number,
      entry_number: "NE-EDIT-2",
      entry_date: "2026-11-02",
      series: "B",
      operation_nature: "Retorno",
      cfop_return: "5902",
      access_key: "2".repeat(44),
    });
    expect(
      (await orderMaterials(orderId)).find((material) => material.materialKey === "CHAPA EDITÁVEL::KG"),
    ).toMatchObject({ receivedKg: 12, balanceKg: 8 });

    const { rows: freeItems } = await db.query<{ description: string; quantity: number }>(
      `select description, quantity from public.mp_receipt_free_items
        where mp_receipt_id = $1`,
      [receipt.id],
    );
    expect(freeItems).toEqual([{ description: "Barra livre", quantity: "3" }]);
    const savedValues = await db.query<{ material_value: string; free_value: string }>(
      `select rm.line_value::text as material_value, fi.line_value::text as free_value
         from public.mp_receipt_materials rm
         join public.mp_receipt_free_items fi on fi.mp_receipt_id = rm.mp_receipt_id
        where rm.mp_receipt_id = $1`,
      [receipt.id],
    );
    expect(savedValues.rows[0]).toMatchObject({
      material_value: "120.50",
      free_value: "15.75",
    });

    // Mantém este teste independente dos cenários seguintes do arquivo.
    await asUser(db, "authenticated", gestorId);
    await db.query(`select public.delete_mp_receipt($1)`, [receipt.id]);
    await asSuperUser(db);
    await db.query(`delete from public.orders where id = $1`, [orderId]);
  });

  it("seletor conta os MATERIAIS com saldo (não os itens)", async () => {
    const rows = await customers();

    // OF-A: 2 materiais (TB33 com 5 kg de saldo + CHAPA com 5 kg).
    expect(rows.find((row) => row.customerName === "Cliente A")).toMatchObject({
      pendingMaterials: 2,
      pendingKg: 10,
    });
    // OF-B: 1 material (grupo sintético do item sem material).
    expect(rows.find((row) => row.customerName === "Cliente B")).toMatchObject({
      pendingMaterials: 1,
      pendingKg: 12.5,
    });
  });

  it("seletor em lote bate com o cálculo por OF (mp_order_materials)", async () => {
    // Referência: a MESMA conta feita OF a OF, como antes da 113.
    const { rows: expectedRows } = await db.query<{
      code: string;
      pending_materials: number;
      pending_kg: string;
    }>(
      `select o.code,
              (count(*) filter (where trim_scale(round(m.balance_kg, 2)) > 0))::int
                as pending_materials,
              coalesce(
                sum(greatest(trim_scale(round(m.balance_kg, 2)), 0)),
                0
              )::text as pending_kg
         from public.orders o
         cross join lateral public.mp_order_materials(o.id) m
        where o.status <> 'CANCELADO'
        group by o.id, o.code
       having count(*) filter (where trim_scale(round(m.balance_kg, 2)) > 0) > 0`,
    );

    const { rows: selectorRows } = await db.query<{ ofs: unknown }>(
      `select ofs from public.get_mp_receipt_customers()`,
    );
    const actual = selectorRows
      .flatMap((row) => (Array.isArray(row.ofs) ? (row.ofs as Record<string, unknown>[]) : []))
      .map((of) => ({
        code: String(of.code),
        pendingMaterials: Number(of.pending_materials ?? 0),
        pendingKg: Number(of.pending_kg ?? 0),
      }))
      .sort((a, b) => a.code.localeCompare(b.code));

    const expected = expectedRows
      .map((row) => ({
        code: row.code,
        pendingMaterials: row.pending_materials,
        pendingKg: Number(row.pending_kg),
      }))
      .sort((a, b) => a.code.localeCompare(b.code));

    expect(actual).toEqual(expected);
  });

  it("converte material em gramas para kg e ignora OF cancelada", async () => {
    await asSuperUser(db);

    // Material em G entra na conta pelo peso em kg (500 g = 0,5 kg).
    const orderD = await createOrder("OF-MP-G", "Cliente D");
    const itemD = await createItem(orderD, null, "G-1", "Peça em gramas", 1, 2);
    await createMaterial(itemD, "ARAME 1MM", 500, "G");

    // OF cancelada não abre nota de entrada.
    const orderE = await createOrder("OF-MP-CANCELADA", "Cliente E");
    const itemE = await createItem(orderE, null, "C-1", "Peça cancelada", 1, 5);
    await createMaterial(itemE, "CHAPA CANCELADA", 5);
    await db.query(`update public.orders set status = 'CANCELADO' where id = $1`, [orderE]);

    expect((await orderMaterials(orderD))[0]).toMatchObject({
      materialKey: "ARAME 1MM::G",
      totalKg: 0.5,
      receivedKg: 0,
      balanceKg: 0.5,
    });

    const rows = await customers();
    expect(rows.find((row) => row.customerName === "Cliente D")).toMatchObject({
      pendingMaterials: 1,
      pendingKg: 0.5,
    });
    expect(rows.some((row) => row.customerName === "Cliente E")).toBe(false);

    // Mantém os testes seguintes independentes deste cenário.
    await db.query(`delete from public.orders where id = $1`, [orderD]);
    await db.query(`delete from public.orders where id = $1`, [orderE]);
  });

  it("rejeita material que não pertence à OF", async () => {
    await asUser(db, "authenticated", gestorId);
    await expect(
      save(orderA, "NE-X", "2026-11-02", [
        {
          materialKey: "NAO EXISTE::KG",
          description: "NAO EXISTE",
          unit: "KG",
          quantityKg: 5,
        },
      ]),
    ).rejects.toThrow(/não pertence/i);
    await asSuperUser(db);

    // A RPC é transacional: a nota rejeitada não fica para trás.
    const { rows } = await db.query<{ total: number }>(
      `select count(*)::int as total from public.mp_receipts where order_id = $1`,
      [orderA],
    );
    expect(rows[0]?.total).toBe(1);
  });

  it("rejeita material repetido na mesma nota", async () => {
    await asUser(db, "authenticated", gestorId);
    await expect(
      save(orderA, "NE-Y", "2026-11-02", [
        {
          materialKey: MATERIAL_TB33,
          description: "TB33.40X3.38",
          unit: "KG",
          quantityKg: 5,
        },
        {
          materialKey: MATERIAL_TB33,
          description: "TB33.40X3.38",
          unit: "KG",
          quantityKg: 5,
        },
      ]),
    ).rejects.toThrow(/repetido/i);
    await asSuperUser(db);
  });

  it("recebimentos parciais em n notas somam entre si", async () => {
    await asUser(db, "authenticated", gestorId);
    await save(orderA, "NE-002", "2026-11-05", [
      {
        materialKey: MATERIAL_TB33,
        description: "TB33.40X3.38",
        unit: "KG",
        quantityKg: 5,
      },
      {
        materialKey: MATERIAL_CHAPA,
        description: "CHAPA 3MM",
        unit: "KG",
        quantityKg: 5,
      },
    ]);
    await asSuperUser(db);

    // TB33 fechou (15 + 5 = 20) e a CHAPA também (5).
    const materials = await orderMaterials(orderA);
    expect(materials.find((m) => m.materialKey === MATERIAL_TB33)).toMatchObject({
      receivedKg: 20,
      balanceKg: 0,
    });
    expect(materials.find((m) => m.materialKey === MATERIAL_CHAPA)).toMatchObject({
      receivedKg: 5,
      balanceKg: 0,
    });

    // Os dois filhos ficam verdes e o pai (agregado) também.
    expect(await mpCell(childA1)).toMatchObject({ status: "CONCLUIDO" });
    expect(await mpCell(childA2)).toMatchObject({
      status: "CONCLUIDO",
      planned: 15,
      completed: 15,
    });
    expect(await mpCell(rootA)).toMatchObject({
      status: "CONCLUIDO",
      planned: 25,
      completed: 25,
    });

    // OF-A fechou: some do seletor (a OF-B segue).
    expect((await customers()).some((row) => row.customerName === "Cliente A")).toBe(false);
  });

  it("item sem material cadastrado segue recebe pelo grupo sintético", async () => {
    await asUser(db, "authenticated", gestorId);
    await save(orderB, "NE-003", "2026-11-06", [
      {
        materialKey: "ESTRUTURA SIMPLES::KG",
        description: "Estrutura simples",
        unit: "KG",
        quantityKg: 12.5,
      },
    ]);
    await asSuperUser(db);

    expect(await mpCell(rootB)).toMatchObject({
      status: "CONCLUIDO",
      planned: 12.5,
      completed: 12.5,
    });

    // Nenhuma OF com pendência — seletor vazio.
    expect(await customers()).toHaveLength(0);
  });

  it("exclusão da nota reverte o espelho e devolve o saldo", async () => {
    await asUser(db, "authenticated", gestorId);
    await db.query(`select public.delete_mp_receipt($1)`, [receipt1Id]);
    await asSuperUser(db);

    // Sem a 1ª nota sobram 5 kg de TB33 (da 2ª nota): o
    // preenchimento sequencial entrega tudo ao CH-1 (o primeiro da
    // ordem) e o CH-2 fica sem TB33 — só com os 5 kg da CHAPA.
    expect(await mpCell(childA1)).toMatchObject({
      status: "NAO_INICIADO",
      planned: 10,
      completed: 5,
    });
    expect((await mpCell(childA1))?.completedAt).toBeNull();
    expect(await mpCell(childA2)).toMatchObject({
      status: "NAO_INICIADO",
      planned: 15,
      completed: 5,
    });

    // O TB33 volta ao saldo de 15 (5 da 2ª nota + 10 que faltavam).
    const tb33 = (await orderMaterials(orderA)).find((m) => m.materialKey === MATERIAL_TB33);
    expect(tb33).toMatchObject({ totalKg: 20, receivedKg: 5, balanceKg: 15 });

    // A OF-A volta ao seletor — só o TB33 ainda tem saldo
    // (a CHAPA foi recebida por inteiro na 2ª nota).
    const rows = await customers();
    expect(rows.find((row) => row.customerName === "Cliente A")).toMatchObject({
      pendingMaterials: 1,
      pendingKg: 15,
    });
  });
});

describe("material FORA DA OF na nota de entrada (060)", () => {
  let orderC: string;
  let childC: string;
  let receiptOnlyFreeId: string;

  /** Itens livres gravados, na ordem da chave normalizada. */
  async function freeItemsOf(receiptId: string): Promise<
    { description: string; unit: string; quantity: number; materialKey: string }[]
  > {
    const { rows } = await db.query<{
      description: string;
      unit: string;
      quantity: string;
      material_key: string;
    }>(
      `select description, unit, quantity::text as quantity, material_key
         from public.mp_receipt_free_items
        where mp_receipt_id = $1
        order by material_key`,
      [receiptId],
    );
    return rows.map((row) => ({
      description: row.description,
      unit: row.unit,
      quantity: Number(row.quantity),
      materialKey: row.material_key,
    }));
  }

  async function receiptCount(orderId: string): Promise<number> {
    const { rows } = await db.query<{ total: number }>(
      `select count(*)::int as total from public.mp_receipts where order_id = $1`,
      [orderId],
    );
    return rows[0]?.total ?? 0;
  }

  beforeAll(async () => {
    await asSuperUser(db);
    orderC = await createOrder("OF-MP-003", "Cliente C");
    const root = await createItem(orderC, null, "PAI-C", "Bancada", 1, 10, 20);
    childC = await createItem(orderC, root, "CH-C", "Perfil 20x20", 2, 5, 21);
    await createMaterial(childC, "PERFIL 20X20", 10);
  });

  it("nota só com item fora da OF é aceita e NÃO mexe no saldo nem no espelho", async () => {
    await asUser(db, "authenticated", gestorId);
    const receipt = await save(orderC, "NE-C1", "2026-11-10", [], [
      { description: "Chapa 3mm", unit: "KG", quantity: 2.5, lineValue: 35.5 },
    ]);
    receiptOnlyFreeId = receipt.id;
    await asSuperUser(db);

    // A nota existe, tem o item livre e nenhum material da OF.
    const free = await freeItemsOf(receipt.id);
    expect(free).toEqual([
      {
        description: "Chapa 3mm",
        unit: "KG",
        quantity: 2.5,
        materialKey: "CHAPA 3MM::KG",
      },
    ]);
    const freeValue = await db.query<{ line_value: string }>(
      `select line_value::text as line_value
         from public.mp_receipt_free_items where mp_receipt_id = $1`,
      [receipt.id],
    );
    expect(freeValue.rows[0]?.line_value).toBe("35.50");
    const { rows } = await db.query<{ total: number }>(
      `select count(*)::int as total from public.mp_receipt_materials where mp_receipt_id = $1`,
      [receipt.id],
    );
    expect(rows[0]?.total).toBe(0);

    // Saldo e espelho da OF intactos — item livre é só registro.
    const materials = await orderMaterials(orderC);
    expect(materials.find((m) => m.materialKey === "PERFIL 20X20::KG")).toMatchObject({
      totalKg: 10,
      receivedKg: 0,
      balanceKg: 10,
    });
    expect(await mpCell(childC)).toMatchObject({
      status: "NAO_INICIADO",
      completed: 0,
    });
  });

  it("grava os itens fora da OF ao lado dos materiais da OF (mesma nota)", async () => {
    await asUser(db, "authenticated", gestorId);
    const receipt = await save(
      orderC,
      "NE-C2",
      "2026-11-11",
      [
        {
          materialKey: "PERFIL 20X20::KG",
          description: "PERFIL 20X20",
          unit: "KG",
          quantityKg: 10,
        },
      ],
      [
        { description: " chapa 3mm ", unit: "kg", quantity: 2.5 },
        { description: "Parafuso M8", unit: "UN", quantity: 100 },
      ],
    );
    await asSuperUser(db);

    // Descrição sem espaços nas pontas e unidade normalizada.
    expect(await freeItemsOf(receipt.id)).toEqual([
      {
        description: "chapa 3mm",
        unit: "KG",
        quantity: 2.5,
        materialKey: "CHAPA 3MM::KG",
      },
      {
        description: "Parafuso M8",
        unit: "UN",
        quantity: 100,
        materialKey: "PARAFUSO M8::UN",
      },
    ]);

    // O material da OF fecha o item; os livres não entram na conta.
    expect(await mpCell(childC)).toMatchObject({ status: "CONCLUIDO", completed: 10 });
    expect((await orderMaterials(orderC))[0]).toMatchObject({ balanceKg: 0 });
  });

  it("rejeita item fora da OF inválido (e não deixa a nota pela metade)", async () => {
    await asUser(db, "authenticated", gestorId);
    const before = await receiptCount(orderC);

    const cases: { freeItems: { description: string; unit: string; quantity: number }[]; error: RegExp }[] =
      [
        {
          freeItems: [{ description: "  ", unit: "KG", quantity: 1 }],
          error: /descrição/i,
        },
        {
          freeItems: [{ description: "Chapa", unit: "XX", quantity: 1 }],
          error: /unidade/i,
        },
        {
          freeItems: [{ description: "Chapa", unit: "KG", quantity: 0 }],
          error: /quantidade/i,
        },
        {
          freeItems: [
            { description: "Chapa", unit: "KG", quantity: 1 },
            { description: " chapa ", unit: "KG", quantity: 2 },
          ],
          error: /repetido/i,
        },
      ];

    for (const testCase of cases) {
      await expect(save(orderC, "NE-ERRO", "2026-11-12", [], testCase.freeItems)).rejects.toThrow(
        testCase.error,
      );
    }

    // Nota vazia (nem material da OF, nem item fora) também é recusada.
    await expect(save(orderC, "NE-VAZIA", "2026-11-12", [], [])).rejects.toThrow(
      /ao menos um material/i,
    );
    await asSuperUser(db);

    expect(await receiptCount(orderC)).toBe(before);
  });

  it("excluir a nota apaga os itens fora da OF (cascade)", async () => {
    await asUser(db, "authenticated", gestorId);
    await db.query(`select public.delete_mp_receipt($1)`, [receiptOnlyFreeId]);
    await asSuperUser(db);

    const { rows } = await db.query<{ total: number }>(
      `select count(*)::int as total
         from public.mp_receipt_free_items
        where mp_receipt_id = $1`,
      [receiptOnlyFreeId],
    );
    expect(rows[0]?.total).toBe(0);

    // A outra nota (com itens livres) continua intacta.
    const { rows: remaining } = await db.query<{ total: number }>(
      `select count(*)::int as total from public.mp_receipt_free_items`,
    );
    expect(remaining[0]?.total).toBe(2);
  });
});

/**
 * 116: a nota de entrada deixou de reconstruir o plano de material por
 * linha e o espelho passou a ser aplicado em lote. O cenário abaixo tem
 * muitos itens (o caso que estourava o statement_timeout) e confere a
 * distribuição sequencial, o agregado do pai e o histórico de eventos.
 */
describe("nota de entrada com muitos itens (116)", () => {
  let orderL: string;
  let rootL: string;
  let firstReceiptId: string;
  const CHILD_COUNT = 120;

  /** Filhos da OF-L na ordem de produção (seq 1001..1120). */
  let childrenL: string[] = [];

  /** Quantos filhos estão com a célula MP verde. */
  async function coveredChildren(): Promise<number> {
    const { rows } = await db.query<{ total: number }>(
      `select count(*)::int as total
         from public.production_processes pp
         join public.processes pr on pr.id = pp.process_id and pr.code = 'MP'
         join public.order_items oi on oi.id = pp.order_item_id
        where oi.order_id = $1
          and oi.parent_order_item_id is not null
          and pp.status = 'CONCLUIDO'`,
      [orderL],
    );
    return rows[0]?.total ?? 0;
  }

  /** Eventos do MP de um item (só o espelho, sem outras marcas). */
  async function mpEvents(itemId: string): Promise<string[]> {
    const { rows } = await db.query<{ event_type: string }>(
      `select e.event_type
         from public.production_events e
         join public.production_processes pp on pp.id = e.production_process_id
         join public.processes pr on pr.id = pp.process_id and pr.code = 'MP'
        where pp.order_item_id = $1
        order by e.created_at, e.id`,
      [itemId],
    );
    return rows.map((row) => row.event_type);
  }

  beforeAll(async () => {
    await asSuperUser(db);
    orderL = await createOrder("OF-MP-LOTE", "Cliente Lote");
    rootL = await createItem(orderL, null, "PAI-LOTE", "Conjunto grande", 1, CHILD_COUNT, 1000);

    // Filhos em lote (um por seq) — todos consomem o MESMO material.
    const { rows } = await db.query<{ id: string; seq: number }>(
      `insert into public.order_items
         (order_id, parent_item, description, quantity, unit_weight_kg,
          parent_order_item_id, status, seq)
       select $1, 'CH-' || g, 'Peça ' || g, 1, 1, $2, 'PLANEJADO', g + 1000
         from generate_series(1, $3) g
       returning id, seq`,
      [orderL, rootL, CHILD_COUNT],
    );
    childrenL = rows.sort((a, b) => a.seq - b.seq).map((row) => row.id);

    await db.query(
      `insert into public.order_item_materials (order_item_id, description, quantity, unit)
       select id, 'PERFIL LOTE', 1, 'KG'
         from public.order_items
        where order_id = $1 and parent_order_item_id is not null`,
      [orderL],
    );
  });

  it("distribui 100 kg nos primeiros 100 itens e deixa o pai parcial", async () => {
    await asUser(db, "authenticated", gestorId);
    const receipt = await save(orderL, "NE-L1", "2026-12-01", [
      {
        materialKey: "PERFIL LOTE::KG",
        description: "PERFIL LOTE",
        unit: "KG",
        quantityKg: 100,
      },
    ]);
    firstReceiptId = receipt.id;
    await asSuperUser(db);

    expect(await coveredChildren()).toBe(100);
    expect(await mpCell(childrenL[99])).toMatchObject({
      status: "CONCLUIDO",
      planned: 1,
      completed: 1,
    });
    expect(await mpCell(childrenL[100])).toMatchObject({
      status: "NAO_INICIADO",
      planned: 1,
      completed: 0,
    });
    expect(await mpCell(rootL)).toMatchObject({
      status: "NAO_INICIADO",
      planned: CHILD_COUNT,
      completed: 100,
    });

    // Evento só em quem entrou com kg: 100 filhos + o pai.
    expect(await mpEvents(childrenL[0])).toEqual(["STATUS_CHANGE"]);
    expect(await mpEvents(childrenL[100])).toEqual([]);
    expect(await mpEvents(rootL)).toEqual(["STATUS_CHANGE"]);
  });

  it("a segunda nota fecha a OF e o pai agrega os filhos", async () => {
    await asUser(db, "authenticated", gestorId);
    await save(orderL, "NE-L2", "2026-12-02", [
      {
        materialKey: "PERFIL LOTE::KG",
        description: "PERFIL LOTE",
        unit: "KG",
        quantityKg: 20,
      },
    ]);
    await asSuperUser(db);

    expect(await coveredChildren()).toBe(CHILD_COUNT);
    expect(await mpCell(rootL)).toMatchObject({
      status: "CONCLUIDO",
      planned: 120,
      completed: 120,
    });
    // O pai mudou de parcial para total: novo STATUS_CHANGE.
    expect(await mpEvents(rootL)).toEqual(["STATUS_CHANGE", "STATUS_CHANGE"]);
    // O primeiro item já estava verde: a 2ª nota não gerou evento nele.
    expect(await mpEvents(childrenL[0])).toEqual(["STATUS_CHANGE"]);
    expect(await mpEvents(childrenL[100])).toEqual(["STATUS_CHANGE"]);
  });

  it("editar a nota reaplica o espelho em lote (sem timeout)", async () => {
    await asUser(db, "authenticated", gestorId);
    await update(
      firstReceiptId,
      "NE-L1",
      "2026-12-01",
      [
        {
          materialKey: "PERFIL LOTE::KG",
          description: "PERFIL LOTE",
          unit: "KG",
          quantityKg: 50,
        },
      ],
      [],
    );
    await asSuperUser(db);

    // 50 (1ª nota) + 20 (2ª) = 70 kg: os 70 primeiros seguem verdes.
    expect(await coveredChildren()).toBe(70);
    expect(await mpCell(childrenL[69])).toMatchObject({ status: "CONCLUIDO" });
    expect(await mpCell(childrenL[70])).toMatchObject({
      status: "NAO_INICIADO",
      completed: 0,
    });
    expect(await mpCell(rootL)).toMatchObject({
      status: "NAO_INICIADO",
      planned: CHILD_COUNT,
      completed: 70,
    });

    // Quem saiu do verde registra a mudança de status.
    expect(await mpEvents(childrenL[100])).toEqual(["STATUS_CHANGE", "STATUS_CHANGE"]);
    expect(await mpEvents(rootL)).toHaveLength(3);
  });
});
