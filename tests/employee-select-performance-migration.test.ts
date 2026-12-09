import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

const MIGRATION_PATH = join(
  process.cwd(),
  "supabase",
  "migrations",
  "149_employee_select_query_performance.sql",
);

describe("migração de desempenho da leitura de funcionários", () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
  let close: () => Promise<void>;
  let adminId: string;

  beforeAll(async () => {
    const created = await createTestDatabase({
      maxMigration: "148_employee_experience_dismissal_plans.sql",
    });
    db = created.db;
    close = created.close;
    adminId = await createUser(db, "employee-query-admin@test.local", "ADMIN");
    await db.exec(readFileSync(MIGRATION_PATH, "utf8"));
  });

  afterAll(async () => {
    await close();
  });

  it("preserva a leitura autorizada e cria o índice da ordenação paginada", async () => {
    await asSuperUser(db);
    await db.query(
      `insert into public.employees (company_code, company_name, registration, name)
       values ('752', 'SRS DESENVOLVIMENTO LTDA', '001', 'Ana')`,
    );

    await asUser(db, "authenticated", adminId);
    const { rows } = await db.query<{ id: string }>(
      "select id from public.employees where registration = '001'",
    );
    expect(rows).toHaveLength(1);

    await asSuperUser(db);
    const { rows: indexes } = await db.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'public' and indexname = 'idx_employees_name_id'`,
    );
    expect(indexes[0]?.indexdef).toContain("(name, id)");
  });

  it("mantém as verificações constantes em subconsultas e o escopo por funcionário", () => {
    const migration = readFileSync(MIGRATION_PATH, "utf8");

    expect(migration).toContain(
      "(select public.current_profile_has_permission('rh.employees.view'))",
    );
    expect(migration).toContain(
      "(select public.current_profile_has_permission('gerencial.dre_costs.view'))",
    );
    expect(migration).toContain(
      "and public.current_profile_can_view_employee(id)",
    );
  });
});
