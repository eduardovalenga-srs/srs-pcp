import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

let db: PGlite;
let close: () => Promise<void>;
let adminId: string;
let productGroupId: number;

/**
 * 118: importação de OF grande sem timeout.
 *
 * O PDF real que estourava o `statement_timeout` (OF 2627-CA-7) tem
 * 122 pais + 364 filhos = 486 itens e 6.804 linhas de processo. O
 * cenário abaixo reproduz esse volume com dados sintéticos (120 pais x
 * 3 filhos = 480 itens) para guardar:
 *
 *  - a gravação em lote cria a hierarquia inteira, os processos de cada
 *    item e os materiais (sem duplicar linhas);
 *  - a reimportação não duplica itens/processos/materiais e preserva o
 *    progresso (status do item, OP e processo já concluído);
 *  - o que sumiu do arquivo continua sendo removido;
 *  - falha de validação (material com quantidade inválida) desfaz TUDO
 *    (a RPC é uma única transação).
 */

const PARENT_COUNT = 120;
const CHILDREN_PER_PARENT = 3;
const ITEM_COUNT = PARENT_COUNT * (1 + CHILDREN_PER_PARENT);

interface PlanItem {
  code: string;
  description: string;
  family: string;
  quantity: number;
  unitWeightKg: number | null;
  totalWeightKg: number | null;
  deliveryDate: string;
  materials: { description: string; quantity: number; unit: string; notes: string | null }[];
  children: PlanItem[];
}

interface Plan {
  operations: {
    action: string;
    order: {
      code: string;
      type: string;
      customerName: string;
      description: string;
      deliveryDate: string;
      productGroupId?: number;
    };
    parents: PlanItem[];
  }[];
}

function child(parent: number, index: number): PlanItem {
  return {
    code: `C-${parent}-${index}`,
    description: `PECA ${parent}-${index}`,
    family: "PC",
    quantity: 1,
    unitWeightKg: 1,
    totalWeightKg: 1,
    deliveryDate: "2026-12-15",
    // Prefixo P => SERRA nasce marcada (034/040).
    materials: [{ description: "PERFIL A36", quantity: 1, unit: "KG", notes: null }],
    children: [],
  };
}

function parent(index: number): PlanItem {
  return {
    code: `P-${index}`,
    description: `CONJUNTO ${index}`,
    family: `F${index % 10}`,
    quantity: 1,
    unitWeightKg: CHILDREN_PER_PARENT,
    totalWeightKg: CHILDREN_PER_PARENT,
    deliveryDate: "2026-12-15",
    materials: [],
    children: Array.from({ length: CHILDREN_PER_PARENT }, (_, i) => child(index, i + 1)),
  };
}

function bigPlan(): Plan {
  return {
    operations: [
      {
        action: "CREATE",
        order: {
          code: "OF-GRANDE",
          type: "OF",
          customerName: "Cliente Grande",
          description: "OF grande da importação",
          deliveryDate: "2026-12-15",
          productGroupId,
        },
        parents: Array.from({ length: PARENT_COUNT }, (_, i) => parent(i + 1)),
      },
    ],
  };
}

async function apply(plan: unknown): Promise<Record<string, number>> {
  const { rows } = await db.query<{ result: Record<string, number> }>(
    "select public.apply_of_import($1::jsonb) as result",
    [JSON.stringify(plan)],
  );
  return rows[0]?.result ?? {};
}

async function activeProcessCount(): Promise<number> {
  const { rows } = await db.query<{ total: number }>(
    "select count(*)::int as total from public.processes where active",
  );
  return rows[0]?.total ?? 0;
}

async function itemRow(code: string): Promise<{
  id: string;
  status: string;
  op: string | null;
  description: string;
  quantity: string;
  unit_weight_kg: string | null;
} | null> {
  const { rows } = await db.query<{
    id: string;
    status: string;
    op: string | null;
    description: string;
    quantity: string;
    unit_weight_kg: string | null;
  }>(
    `select oi.id, oi.status, oi.op, oi.description,
            oi.quantity::text as quantity, oi.unit_weight_kg::text as unit_weight_kg
       from public.order_items oi
       join public.orders o on o.id = oi.order_id
      where o.code = 'OF-GRANDE' and oi.parent_item = $1`,
    [code],
  );
  return rows[0] ?? null;
}

async function processStatus(itemCode: string, processCode: string): Promise<string | null> {
  const { rows } = await db.query<{ status: string }>(
    `select pp.status
       from public.production_processes pp
       join public.order_items oi on oi.id = pp.order_item_id
       join public.orders o on o.id = oi.order_id
       join public.processes pr on pr.id = pp.process_id
      where o.code = 'OF-GRANDE' and oi.parent_item = $1 and pr.code = $2`,
    [itemCode, processCode],
  );
  return rows[0]?.status ?? null;
}

beforeAll(async () => {
  const database = await createTestDatabase();
  db = database.db;
  close = database.close;

  adminId = await createUser(db, "import-grande@example.com", "ADMIN");
  const { rows } = await db.query<{ id: number }>(
    `insert into public.product_groups (family_description, family_abbreviation)
     values ('Importação grande', 'IGD') returning id`,
  );
  productGroupId = rows[0]?.id as number;
}, 600000);

afterAll(async () => {
  await close();
});

describe("118: apply_of_import em OF grande", () => {
  it("grava a hierarquia inteira em lote, sem duplicar processos nem materiais", async () => {
    await asUser(db, "authenticated", adminId);

    const result = await apply(bigPlan());
    expect(result).toMatchObject({
      ordersCreated: 1,
      ordersUpdated: 0,
      ordersSkipped: 0,
      parentsCreated: PARENT_COUNT,
      parentsUpdated: 0,
      childrenCreated: PARENT_COUNT * CHILDREN_PER_PARENT,
      childrenUpdated: 0,
      itemsRemoved: 0,
    });

    await asSuperUser(db);
    const { rows: counts } = await db.query<{
      items: number;
      roots: number;
      children: number;
      processes: number;
      materials: number;
      processes_per_item_max: number;
    }>(
      `select
         (select count(*)::int from public.order_items oi
            join public.orders o on o.id = oi.order_id
           where o.code = 'OF-GRANDE') as items,
         (select count(*)::int from public.order_items oi
            join public.orders o on o.id = oi.order_id
           where o.code = 'OF-GRANDE' and oi.parent_order_item_id is null) as roots,
         (select count(*)::int from public.order_items oi
            join public.orders o on o.id = oi.order_id
           where o.code = 'OF-GRANDE' and oi.parent_order_item_id is not null) as children,
         (select count(*)::int from public.production_processes pp
            join public.order_items oi on oi.id = pp.order_item_id
            join public.orders o on o.id = oi.order_id
           where o.code = 'OF-GRANDE') as processes,
         (select count(*)::int from public.order_item_materials m
            join public.order_items oi on oi.id = m.order_item_id
            join public.orders o on o.id = oi.order_id
           where o.code = 'OF-GRANDE') as materials,
         (select max(n)::int from (
            select count(*) as n
              from public.production_processes pp
              join public.order_items oi on oi.id = pp.order_item_id
              join public.orders o on o.id = oi.order_id
             where o.code = 'OF-GRANDE'
             group by pp.order_item_id
          ) grouped) as processes_per_item_max`,
    );

    expect(counts[0]?.items).toBe(ITEM_COUNT);
    expect(counts[0]?.roots).toBe(PARENT_COUNT);
    expect(counts[0]?.children).toBe(PARENT_COUNT * CHILDREN_PER_PARENT);
    // Um registro por processo ativo em CADA item (invariante 010).
    const active = await activeProcessCount();
    expect(counts[0]?.processes).toBe(ITEM_COUNT * active);
    expect(counts[0]?.processes_per_item_max).toBe(active);
    // Um material por filho (os pais não trazem MP neste cenário).
    expect(counts[0]?.materials).toBe(PARENT_COUNT * CHILDREN_PER_PARENT);

    // Regras de processo por prefixo continuam valendo no lote:
    // filho com PERFIL (P) nasce com SERRA marcada; pai sem material não.
    const { rows: marks } = await db.query<{ key: string; n: number }>(
      `select pr.code || ':' || pp.status || ':' ||
              case when oi.parent_order_item_id is null then 'PAI' else 'FILHO' end as key,
              count(*)::int as n
         from public.production_processes pp
         join public.order_items oi on oi.id = pp.order_item_id
         join public.orders o on o.id = oi.order_id
         join public.processes pr on pr.id = pp.process_id
        where o.code = 'OF-GRANDE'
        group by 1`,
    );
    const map = new Map(marks.map((row) => [row.key, row.n] as [string, number]));
    expect(map.get("MP:NAO_INICIADO:PAI")).toBe(PARENT_COUNT);
    expect(map.get("MP:NAO_INICIADO:FILHO")).toBe(PARENT_COUNT * CHILDREN_PER_PARENT);
    expect(map.get("SERRA:NAO_INICIADO:FILHO")).toBe(PARENT_COUNT * CHILDREN_PER_PARENT);
    expect(map.get("SERRA:NAO_APLICAVEL:PAI")).toBe(PARENT_COUNT);
    expect(map.get("KIT:NAO_INICIADO:FILHO")).toBe(PARENT_COUNT * CHILDREN_PER_PARENT);
    expect(map.get("PRE_MTG:NAO_INICIADO:PAI")).toBe(PARENT_COUNT);
    expect(map.get("PRE_MTG:NAO_APLICAVEL:FILHO")).toBe(PARENT_COUNT * CHILDREN_PER_PARENT);
  }, 600000);

  it("reimporta sem duplicar e preserva progresso; o que sumiu do arquivo é removido", async () => {
    await asUser(db, "authenticated", adminId);

    // Progresso: conclui o SERRA de um filho e o coloca em produção com OP.
    const childItem = await itemRow("C-1-1");
    expect(childItem).not.toBeNull();
    await db.query(
      `update public.production_processes pp
          set status = 'CONCLUIDO'
         from public.processes pr
        where pr.id = pp.process_id and pr.code = 'SERRA' and pp.order_item_id = $1`,
      [childItem?.id],
    );
    await db.query("update public.order_items set status = 'EM_PRODUCAO', op = 'OP-118' where id = $1", [
      childItem?.id,
    ]);
    await asSuperUser(db);

    // Arquivo novo: altera o pai 1, remove um filho do pai 2 e acrescenta
    // um pai completo novo.
    const plan = bigPlan();
    const operation = plan.operations[0]!;
    operation.action = "UPDATE";
    operation.parents[0]!.description = "CONJUNTO 1 ALTERADO";
    operation.parents[0]!.quantity = 4;
    operation.parents[0]!.unitWeightKg = 2;
    operation.parents[0]!.totalWeightKg = 8;
    operation.parents[1]!.children = operation.parents[1]!.children.slice(0, CHILDREN_PER_PARENT - 1);
    operation.parents.push({
      ...parent(999),
      code: "P-EXTRA",
      description: "CONJUNTO EXTRA",
      children: [child(999, 1)],
    });

    await asUser(db, "authenticated", adminId);
    const result = await apply(plan);
    expect(result).toMatchObject({
      ordersCreated: 0,
      ordersUpdated: 1,
      parentsCreated: 1,
      parentsUpdated: PARENT_COUNT,
      childrenCreated: 1,
      childrenUpdated: PARENT_COUNT * CHILDREN_PER_PARENT - 1,
      itemsRemoved: 1,
    });

    // Sem duplicação: um item por código e um processo por (item, processo).
    await asSuperUser(db);
    const { rows: duplicates } = await db.query<{ items: number; processes: number; materials: number }>(
      `select
         (select count(*)::int from (
            select oi.parent_item from public.order_items oi
              join public.orders o on o.id = oi.order_id
             where o.code = 'OF-GRANDE'
             group by oi.parent_item having count(*) > 1
          ) dup) as items,
         (select count(*)::int from (
            select pp.order_item_id, pp.process_id from public.production_processes pp
              join public.order_items oi on oi.id = pp.order_item_id
              join public.orders o on o.id = oi.order_id
             where o.code = 'OF-GRANDE'
             group by pp.order_item_id, pp.process_id having count(*) > 1
          ) dup) as processes,
         (select count(*)::int from (
            select m.order_item_id, m.description from public.order_item_materials m
              join public.order_items oi on oi.id = m.order_item_id
              join public.orders o on o.id = oi.order_id
             where o.code = 'OF-GRANDE'
             group by m.order_item_id, m.description having count(*) > 1
          ) dup) as materials`,
    );
    expect(duplicates[0]).toEqual({ items: 0, processes: 0, materials: 0 });

    // Progresso preservado.
    const childAfter = await itemRow("C-1-1");
    expect(childAfter).toMatchObject({
      status: "EM_PRODUCAO",
      op: "OP-118",
      quantity: "1",
    });
    expect(await processStatus("C-1-1", "SERRA")).toBe("CONCLUIDO");

    // Campos atualizados e item removido do arquivo.
    const parentAfter = await itemRow("P-1");
    expect(parentAfter).toMatchObject({ description: "CONJUNTO 1 ALTERADO", quantity: "4", unit_weight_kg: "2" });
    expect(await itemRow("C-2-3")).toBeNull();
    expect(await itemRow("P-EXTRA")).not.toBeNull();
    expect(await itemRow("C-999-1")).not.toBeNull();

    // Status da OF re-derivado a partir dos itens.
    const { rows: orderStatus } = await db.query<{ status: string }>(
      "select status from public.orders where code = 'OF-GRANDE'",
    );
    expect(orderStatus[0]?.status).toBe("EM_PRODUCAO");
  }, 600000);

  it("material com quantidade inválida desfaz a importação inteira", async () => {
    await asSuperUser(db);
    const { rows: before } = await db.query<{ items: number; materials: number }>(
      `select
         (select count(*)::int from public.order_items oi
            join public.orders o on o.id = oi.order_id
           where o.code = 'OF-GRANDE') as items,
         (select count(*)::int from public.order_item_materials m
            join public.order_items oi on oi.id = m.order_item_id
            join public.orders o on o.id = oi.order_id
           where o.code = 'OF-GRANDE') as materials`,
    );

    const plan = bigPlan();
    plan.operations[0]!.action = "UPDATE";
    plan.operations[0]!.parents[0]!.description = "NÃO DEVE GRAVAR";
    plan.operations[0]!.parents[0]!.children[0]!.materials = [
      { description: "PERFIL INVÁLIDO", quantity: 0, unit: "KG", notes: null },
    ];

    await asUser(db, "authenticated", adminId);
    await expect(apply(plan)).rejects.toThrow(/Quantidade inválida no material PERFIL INVÁLIDO/);

    await asSuperUser(db);
    const { rows: after } = await db.query<{ items: number; materials: number }>(
      `select
         (select count(*)::int from public.order_items oi
            join public.orders o on o.id = oi.order_id
           where o.code = 'OF-GRANDE') as items,
         (select count(*)::int from public.order_item_materials m
            join public.order_items oi on oi.id = m.order_item_id
            join public.orders o on o.id = oi.order_id
           where o.code = 'OF-GRANDE') as materials`,
    );
    expect(after[0]).toEqual(before[0]);

    const first = await itemRow("P-1");
    expect(first?.description).not.toBe("NÃO DEVE GRAVAR");
  }, 600000);

  it("define timeout próprio (60s) só na RPC, sem mexer na role authenticated", async () => {
    await asSuperUser(db);
    const { rows } = await db.query<{ config: string[] | null }>(
      `select p.proconfig as config
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'apply_of_import'`,
    );
    expect(rows[0]?.config).toContain("statement_timeout=60s");
  }, 600000);
});
