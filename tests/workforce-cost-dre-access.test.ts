import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

let db: PGlite;
let close: () => Promise<void>;
let employeeId: string;

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = created.close;

  await asSuperUser(db);
  const { rows } = await db.query<{ id: string }>(
    `insert into public.employees (company_code, company_name, registration, name)
     values ('750', 'SRS', 'DRE-1', 'Funcionário DRE')
     returning id`,
  );
  employeeId = rows[0]!.id;
  await db.query(
    `insert into public.employee_remunerations (employee_id, amount, basis)
     values ($1, 2500, 'MENSAL')`,
    [employeeId],
  );
  await db.query(`insert into public.workforce_tax_tables (name) values ('Tabela DRE')`);
  await db.query(
    `insert into public.workforce_benefit_tables (code, name)
     values ('DRE-BEN', 'Benefícios DRE')`,
  );
});

afterAll(async () => {
  await close();
});

describe("acesso à Projeção DRE", () => {
  it("permite ler remunerações e tabelas de custo somente com a nova permissão", async () => {
    await asSuperUser(db);
    const viewerId = await createUser(db, "dre-costs@test.local", "VISUALIZADOR");
    await asSuperUser(db);
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values ($1, 'gerencial.dre_costs.view', true)`,
      [viewerId],
    );

    await asUser(db, "authenticated", viewerId);
    const { rows: remunerations } = await db.query<{ employee_id: string; amount: number | string }>(
      `select employee_id, amount from public.employee_remunerations`,
    );
    const { rows: taxTables } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_tax_tables`,
    );
    const { rows: benefitTables } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_benefit_tables`,
    );

    expect(remunerations).toHaveLength(1);
    expect(remunerations[0]?.employee_id).toBe(employeeId);
    expect(Number(remunerations[0]?.amount)).toBe(2500);
    expect(taxTables[0]?.count).toBe(1);
    expect(benefitTables[0]?.count).toBe(1);
  });

  it("não libera salário para quem tem apenas a permissão da DRE antiga", async () => {
    await asSuperUser(db);
    const viewerId = await createUser(db, "legacy-dre@test.local", "VISUALIZADOR");
    await asSuperUser(db);
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values ($1, 'gerencial.dre.view', true)`,
      [viewerId],
    );

    await asUser(db, "authenticated", viewerId);
    const { rows } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.employee_remunerations`,
    );
    expect(rows[0]?.count).toBe(0);
  });
});
