import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

let db: PGlite;
let close: () => Promise<void>;
let workId: string;
let subworkId: string;
let chargeTableId: string;

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = created.close;

  await asSuperUser(db);
  const { rows: works } = await db.query<{ id: string }>(
    `insert into public.workforce_allocation_works (name)
     values ('Obra teste') returning id`,
  );
  workId = works[0]!.id;
  const { rows: subworks } = await db.query<{ id: string }>(
    `insert into public.workforce_allocation_subworks (work_id, name)
     values ($1, 'Sub-obra teste') returning id`,
    [workId],
  );
  subworkId = subworks[0]!.id;
  const { rows: chargeTables } = await db.query<{ id: string }>(
    `insert into public.workforce_tax_tables (table_kind, name)
     values ('ENCARGOS', 'Tabela tributária teste') returning id`,
  );
  chargeTableId = chargeTables[0]!.id;
  await db.query(
    `insert into public.workforce_benefit_tables (code, name)
     values ('BEN-TESTE', 'Tabela benefícios teste')`,
  );
  await db.query(
    `insert into public.workforce_allocation_cost_items
       (work_id, subwork_id, category, code, name, value_type, value)
     values
       ($1, $2, 'TRIBUTO', 'TAX-TESTE', 'Tributo teste', 'FIXO', 10),
       ($1, $2, 'BENEFICIO', 'BEN-ITEM', 'Benefício teste', 'FIXO', 10),
       ($1, $2, 'OUTRA_DESPESA', 'DESP-TESTE', 'Despesa teste', 'FIXO', 10)`,
    [workId, subworkId],
  );
});

afterAll(async () => {
  await close();
});

beforeEach(async () => {
  await asSuperUser(db);
});

async function grantPermission(profileId: string, key: string): Promise<void> {
  await asSuperUser(db);
  await db.query(
    `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
     values ($1, $2, true)
     on conflict (profile_id, permission_key) do update set allowed = true`,
    [profileId, key],
  );
}

describe("permissões RH por tela no banco (migration 134)", () => {
  it("limita leitura de tabelas tributárias sem liberar benefícios", async () => {
    const viewerId = await createUser(db, "tax-viewer@test.local", "VISUALIZADOR");
    await grantPermission(viewerId, "rh.tributos.view");

    await asUser(db, "authenticated", viewerId);
    const { rows: taxes } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_tax_tables`,
    );
    const { rows: benefits } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_benefit_tables`,
    );

    expect(taxes[0]?.count).toBe(1);
    expect(benefits[0]?.count).toBe(0);
    await expect(
      db.query(`insert into public.workforce_tax_tables (name) values ('Não permitido')`),
    ).rejects.toThrow(/row-level security/i);
  });

  it("autoriza escrita tributária sem conceder escrita de benefícios", async () => {
    const managerId = await createUser(db, "tax-manager@test.local", "VISUALIZADOR");
    await grantPermission(managerId, "rh.tributos.view");
    await grantPermission(managerId, "rh.tributos.manage");

    await asUser(db, "authenticated", managerId);
    await db.query(
      `insert into public.workforce_tax_tables (table_kind, name)
       values ('ENCARGOS', 'Nova tabela')`,
    );

    await expect(
      db.query(
        `insert into public.workforce_benefit_tables (code, name)
         values ('BEN-NEGADO', 'Não permitido')`,
      ),
    ).rejects.toThrow(/row-level security/i);

    await asSuperUser(db);
    const manageOnlyId = await createUser(db, "tax-manage-only@test.local", "VISUALIZADOR");
    await grantPermission(manageOnlyId, "rh.tributos.manage");
    await asUser(db, "authenticated", manageOnlyId);
    await expect(
      db.query(`insert into public.workforce_tax_tables (name) values ('Sem visualização')`),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      db.query(`select public.delete_workforce_tax_table(gen_random_uuid(), 'ENCARGOS')`),
    ).rejects.toThrow(/sem permissão para excluir tabelas deste cadastro/i);
  });

  it("isola a leitura e a escrita entre Encargos e Provisões", async () => {
    await asSuperUser(db);
    const { rows: isolatedTables } = await db.query<{ id: string; table_kind: string }>(
      `insert into public.workforce_tax_tables (table_kind, name)
       values ('ENCARGOS', 'Encargos isolados'), ('PROVISOES', 'Provisões isoladas')
       returning id, table_kind`,
    );
    const managerId = await createUser(db, "charges-only@test.local", "VISUALIZADOR");
    await grantPermission(managerId, "rh.encargos.view");
    await grantPermission(managerId, "rh.encargos.manage");
    await grantPermission(managerId, "rh.allocations.view");
    await asSuperUser(db);
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values
         ($1, 'rh.costs.view', false),
         ($1, 'rh.costs.manage', false),
         ($1, 'rh.tributos.view', false),
         ($1, 'rh.tributos.manage', false),
         ($1, 'rh.provisoes.view', false),
         ($1, 'rh.provisoes.manage', false)
       on conflict (profile_id, permission_key) do update set allowed = excluded.allowed`,
      [managerId],
    );

    await asUser(db, "authenticated", managerId);
    const { rows: visibleTables } = await db.query<{ table_kind: string }>(
      `select table_kind
         from public.workforce_tax_tables
        where name in ('Encargos isolados', 'Provisões isoladas')
        order by table_kind`,
    );
    expect(visibleTables.map((table) => table.table_kind)).toEqual(["ENCARGOS"]);

    await db.query(
      `insert into public.workforce_tax_tables (table_kind, name)
       values ('ENCARGOS', 'Nova tabela de encargos')`,
    );
    await expect(
      db.query(
        `insert into public.workforce_tax_tables (table_kind, name)
         values ('PROVISOES', 'Tabela de provisões não autorizada')`,
      ),
    ).rejects.toThrow(/row-level security/i);
    const provisionTableId = isolatedTables.find((table) => table.table_kind === "PROVISOES")?.id;
    await expect(
      db.query(
        `select public.save_workforce_allocation_table_assignments(
           'PROVISOES', $1, '{}'::uuid[], current_date, null
         )`,
        [provisionTableId],
      ),
    ).rejects.toThrow(/sem permissão para vincular tabelas tributárias/i);
  });

  it("não deixa o gate antigo de custos autorizar uma RPC de outra tela", async () => {
    const benefitsManagerId = await createUser(db, "benefits-manager@test.local", "VISUALIZADOR");
    await grantPermission(benefitsManagerId, "rh.beneficios.view");
    await grantPermission(benefitsManagerId, "rh.beneficios.manage");
    await grantPermission(benefitsManagerId, "rh.allocations.view");

    await asUser(db, "authenticated", benefitsManagerId);
    await expect(
      db.query(
        `select public.save_workforce_allocation_table_assignments(
           'ENCARGOS', $1, '{}'::uuid[], current_date, null
         )`,
        [chargeTableId],
      ),
    ).rejects.toThrow(/sem permissão para vincular tabelas tributárias/i);
  });

  it("permite escrita em itens de custo apenas na categoria autorizada", async () => {
    const managerId = await createUser(db, "expense-manager@test.local", "VISUALIZADOR");
    await grantPermission(managerId, "rh.despesas.view");
    await grantPermission(managerId, "rh.despesas.manage");

    await asUser(db, "authenticated", managerId);
    const { rows: allowed } = await db.query<{ allowed: boolean; denied: boolean }>(
      `select
         public.current_profile_has_permission('rh.despesas.manage') as allowed,
         public.current_profile_has_permission('rh.tributos.manage') as denied`,
    );
    expect(allowed[0]).toEqual({ allowed: true, denied: false });

    const { rows: visibleItems } = await db.query<{ category: string }>(
      `select category from public.workforce_allocation_cost_items
        where work_id = $1 order by category`,
      [workId],
    );
    expect(visibleItems.map((item) => item.category)).toEqual(["OUTRA_DESPESA"]);

    await db.query(
      `insert into public.workforce_allocation_cost_items
         (work_id, subwork_id, category, code, name, value_type, value)
       values ($1, $2, 'OUTRA_DESPESA', 'DESP-NEW', 'Nova despesa', 'FIXO', 5)`,
      [workId, subworkId],
    );
    await expect(
      db.query(
        `insert into public.workforce_allocation_cost_items
           (work_id, subwork_id, category, code, name, value_type, value)
         values ($1, $2, 'TRIBUTO', 'TAX-DENIED', 'Tributo não permitido', 'FIXO', 5)`,
        [workId, subworkId],
      ),
    ).rejects.toThrow(/row-level security/i);
  });
});
