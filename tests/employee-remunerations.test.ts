import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

let db: PGlite;
let close: () => Promise<void>;

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = created.close;
});

afterAll(async () => {
  await close();
});

async function addEmployee(
  companyCode: "750" | "752",
  registration: string,
  name: string,
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.employees (company_code, company_name, registration, name)
     values ($1, $2, $3, $4)
     returning id`,
    [companyCode, `SRS ${companyCode}`, registration, name],
  );
  return rows[0].id;
}

async function grantPermission(profileId: string, key: string): Promise<void> {
  await db.query(
    `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
     values ($1, $2, true)
     on conflict (profile_id, permission_key) do update set allowed = true`,
    [profileId, key],
  );
}

type ImportResult = {
  updated: number;
  skipped: Array<{
    company_code: string;
    registration: string;
    name: string;
    reason: "NAO_ENCONTRADO" | "NOME_DIVERGENTE";
  }>;
};

async function importRemunerations(
  userId: string,
  rows: Record<string, unknown>[],
): Promise<ImportResult> {
  await asUser(db, "authenticated", userId);
  const { rows: result } = await db.query<{ result: ImportResult }>(
    `select public.import_employee_remunerations($1::jsonb) as result`,
    [JSON.stringify(rows)],
  );
  return result[0].result;
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    company_code: "750",
    registration: "9001191",
    name: "MATHEUS BRIDI",
    amount: 2438.37,
    basis: "MENSAL",
    effective_date: "2026-11-01",
    ...overrides,
  };
}

describe("remuneração e base da folha (migrations 133/153)", () => {
  it("expõe somente a base da folha a quem consulta funcionários, respeitando o escopo", async () => {
    await asSuperUser(db);
    const employee750 = await addEmployee("750", "BASIS-750", "FUNCIONÁRIO 750");
    const employee752 = await addEmployee("752", "BASIS-752", "FUNCIONÁRIO 752");
    await db.query(
      `insert into public.employee_remunerations (employee_id, amount, basis)
       values ($1, 4200, 'MENSAL'), ($2, 35, 'SALARIO HORA')`,
      [employee750, employee752],
    );

    const viewerId = await createUser(db, "payroll-basis-viewer@test.local", "VISUALIZADOR");
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values
         ($1, 'rh.employees.view', true),
         ($1, 'rh.employees.remuneration.view', false)`,
      [viewerId],
    );
    await db.query(
      `insert into public.profile_company_access (profile_id, company_code)
       values ($1, '750')`,
      [viewerId],
    );

    await asUser(db, "authenticated", viewerId);
    const { rows: bases } = await db.query<{ employee_id: string; basis: string }>(
      `select * from public.get_employee_payroll_bases()`,
    );
    expect(bases).toEqual([{ employee_id: employee750, basis: "MENSAL" }]);
    expect(Object.keys(bases[0] ?? {}).sort()).toEqual(["basis", "employee_id"]);

    // A consulta direta continua sob RLS e não libera o valor nem a base.
    const { rows: directRead } = await db.query(
      `select amount, basis from public.employee_remunerations`,
    );
    expect(directRead).toEqual([]);

    await asSuperUser(db);
    const { rows: grants } = await db.query<{
      anon_can_call: boolean;
      authenticated_can_call: boolean;
    }>(
      `select
         has_function_privilege('anon', 'public.get_employee_payroll_bases()', 'EXECUTE') as anon_can_call,
         has_function_privilege('authenticated', 'public.get_employee_payroll_bases()', 'EXECUTE') as authenticated_can_call`,
    );
    expect(grants[0]).toEqual({ anon_can_call: false, authenticated_can_call: true });

    const deniedViewerId = await createUser(db, "payroll-basis-denied@test.local", "VISUALIZADOR");
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values ($1, 'rh.employees.view', false)`,
      [deniedViewerId],
    );
    await asUser(db, "authenticated", deniedViewerId);
    const { rows: deniedRows } = await db.query(
      `select * from public.get_employee_payroll_bases()`,
    );
    expect(deniedRows).toEqual([]);

    await asSuperUser(db);
    const externalId = await createUser(db, "payroll-basis-external@test.local", "ADMIN");
    await db.query(`update public.profiles set account_type = 'EXTERNAL' where id = $1`, [
      externalId,
    ]);
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values ($1, 'rh.employees.view', true)`,
      [externalId],
    );
    await asUser(db, "authenticated", externalId);
    const { rows: externalRows } = await db.query(
      `select * from public.get_employee_payroll_bases()`,
    );
    expect(externalRows).toEqual([]);

    await asSuperUser(db);
    await db.query(
      `delete from public.employees where id in ($1, $2)`,
      [employee750, employee752],
    );
  });

  it("grava a remuneração e preserva a vigência quando a nova data vem em branco", async () => {
    await asSuperUser(db);
    await addEmployee("750", "9001191", "MATHEUS BRIDI");
    const adminId = await createUser(db, "remuneration-admin@test.local", "ADMIN");

    expect(await importRemunerations(adminId, [row()])).toEqual({ updated: 1, skipped: [] });

    await asSuperUser(db);
    const { rows: saved } = await db.query<{
      amount: string;
      basis: string;
      effective_date: string | null;
    }>(
      `select amount::text, basis, effective_date::text
         from public.employee_remunerations`,
    );
    expect(saved).toEqual([
      { amount: "2438.37", basis: "MENSAL", effective_date: "2026-11-01" },
    ]);

    expect(
      await importRemunerations(adminId, [
        row({ amount: 2500, basis: "SALARIO HORA", effective_date: null }),
      ]),
    ).toEqual({ updated: 1, skipped: [] });

    await asSuperUser(db);
    const { rows: updated } = await db.query<{
      amount: string;
      basis: string;
      effective_date: string | null;
    }>(
      `select amount::text, basis, effective_date::text
         from public.employee_remunerations`,
    );
    expect(updated).toEqual([
      { amount: "2500.00", basis: "SALARIO HORA", effective_date: "2026-11-01" },
    ]);

    const { rows: employees } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.employees where registration = '9001191'`,
    );
    expect(employees[0]?.count).toBe(1);
  });

  it("ignora nome divergente e matrícula inexistente sem criar funcionário", async () => {
    await asSuperUser(db);
    await addEmployee("750", "9002001", "PESSOA CORRETA");
    const adminId = await createUser(db, "remuneration-name@test.local", "ADMIN");

    const result = await importRemunerations(adminId, [
      row({ registration: "9002001", name: "OUTRA PESSOA", effective_date: null }),
      row({ registration: "9999", name: "NINGUÉM" }),
    ]);

    expect(result.updated).toBe(0);
    expect(result.skipped).toEqual([
      {
        company_code: "750",
        registration: "9002001",
        name: "OUTRA PESSOA",
        reason: "NOME_DIVERGENTE",
      },
      {
        company_code: "750",
        registration: "9999",
        name: "NINGUÉM",
        reason: "NAO_ENCONTRADO",
      },
    ]);

    await asSuperUser(db);
    const { rows: employees } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.employees where registration = '9999'`,
    );
    expect(employees[0]?.count).toBe(0);
    const { rows: remunerations } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.employee_remunerations remuneration
         join public.employees employee on employee.id = remuneration.employee_id
        where employee.registration = '9002001'`,
    );
    expect(remunerations[0]?.count).toBe(0);
  });

  it("aplica as linhas válidas e devolve somente as não encontradas", async () => {
    await asSuperUser(db);
    await addEmployee("750", "9002501", "PESSOA ENCONTRADA");
    const adminId = await createUser(db, "remuneration-partial@test.local", "ADMIN");

    const result = await importRemunerations(adminId, [
      row({ registration: "9002501", name: "PESSOA ENCONTRADA" }),
      row({ registration: "9002599", name: "PESSOA AUSENTE" }),
    ]);

    expect(result.updated).toBe(1);
    expect(result.skipped).toEqual([
      {
        company_code: "750",
        registration: "9002599",
        name: "PESSOA AUSENTE",
        reason: "NAO_ENCONTRADO",
      },
    ]);

    await asSuperUser(db);
    const { rows } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.employee_remunerations remuneration
         join public.employees employee on employee.id = remuneration.employee_id
        where employee.registration = '9002501'`,
    );
    expect(rows[0]?.count).toBe(1);
  });

  it("bloqueia matrícula duplicada no mesmo lote", async () => {
    await asSuperUser(db);
    await addEmployee("750", "9003001", "PESSOA DUPLICADA");
    const adminId = await createUser(db, "remuneration-duplicate@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await expect(
      db.query(`select public.import_employee_remunerations($1::jsonb)`, [
        JSON.stringify([
          row({ registration: "9003001", name: "PESSOA DUPLICADA" }),
          row({ registration: "9003001", name: "PESSOA DUPLICADA", amount: 9999 }),
        ]),
      ]),
    ).rejects.toThrow(/duplicadas/i);

    await asSuperUser(db);
    const { rows } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.employee_remunerations remuneration
         join public.employees employee on employee.id = remuneration.employee_id
        where employee.registration = '9003001'`,
    );
    expect(rows[0]?.count).toBe(0);
  });

  it("exige a permissão dedicada e nega contas externas", async () => {
    await asSuperUser(db);
    await addEmployee("750", "9004001", "PESSOA PERMISSAO");

    const deniedId = await createUser(db, "remuneration-denied@test.local", "VISUALIZADOR");
    await asUser(db, "authenticated", deniedId);
    await expect(
      db.query(`select public.import_employee_remunerations($1::jsonb)`, [
        JSON.stringify([row({ registration: "9004001", name: "PESSOA PERMISSAO" })]),
      ]),
    ).rejects.toThrow(/permissão/i);

    await asSuperUser(db);
    const allowedId = await createUser(db, "remuneration-allowed@test.local", "VISUALIZADOR");
    await grantPermission(allowedId, "rh.employees.remuneration.import");
    expect(
      await importRemunerations(allowedId, [
        row({ registration: "9004001", name: "PESSOA PERMISSAO", effective_date: null }),
      ]),
    ).toEqual({ updated: 1, skipped: [] });

    await asSuperUser(db);
    const externalId = await createUser(db, "remuneration-external@test.local", "ADMIN");
    await db.query(`update public.profiles set account_type = 'EXTERNAL' where id = $1`, [
      externalId,
    ]);
    await grantPermission(externalId, "rh.employees.remuneration.import");

    await asUser(db, "authenticated", externalId);
    await expect(
      db.query(`select public.import_employee_remunerations($1::jsonb)`, [
        JSON.stringify([row({ registration: "9004001", name: "PESSOA PERMISSAO" })]),
      ]),
    ).rejects.toThrow(/permissão|externos/i);
  });

  it("respeita o escopo de empresa do usuário", async () => {
    await asSuperUser(db);
    await addEmployee("750", "9005001", "PESSOA ESCOPO 750");
    await addEmployee("752", "9005002", "PESSOA ESCOPO 752");

    const userId = await createUser(db, "remuneration-scope@test.local", "VISUALIZADOR");
    await grantPermission(userId, "rh.employees.remuneration.import");
    await db.query(
      `insert into public.profile_company_access (profile_id, company_code)
       values ($1, '750')`,
      [userId],
    );

    await asUser(db, "authenticated", userId);
    await expect(
      db.query(`select public.import_employee_remunerations($1::jsonb)`, [
        JSON.stringify([
          row({ company_code: "752", registration: "9005002", name: "PESSOA ESCOPO 752" }),
        ]),
      ]),
    ).rejects.toThrow(/escopo autorizado/i);

    expect(
      await importRemunerations(userId, [
        row({ company_code: "750", registration: "9005001", name: "PESSOA ESCOPO 750" }),
      ]),
    ).toEqual({ updated: 1, skipped: [] });
  });

  it("protege a leitura pela permissão dedicada e pelo escopo de empresa", async () => {
    await asSuperUser(db);
    const employee750 = await addEmployee("750", "9006001", "PESSOA LEITURA 750");
    const employee752 = await addEmployee("752", "9006002", "PESSOA LEITURA 752");
    await db.query(
      `insert into public.employee_remunerations (employee_id, amount, basis)
       values ($1, 1000, 'MENSAL'), ($2, 2000, 'SALARIO HORA')`,
      [employee750, employee752],
    );

    const viewerId = await createUser(db, "remuneration-view@test.local", "VISUALIZADOR");
    await grantPermission(viewerId, "rh.employees.remuneration.view");
    await db.query(
      `insert into public.profile_company_access (profile_id, company_code)
       values ($1, '750')`,
      [viewerId],
    );

    await asUser(db, "authenticated", viewerId);
    const { rows: visible } = await db.query<{ employee_id: string }>(
      `select employee_id
         from public.employee_remunerations
        where employee_id in ($1, $2)
        order by employee_id`,
      [employee750, employee752],
    );
    expect(visible.map((item) => item.employee_id)).toEqual([employee750]);

    await asSuperUser(db);
    const deniedId = await createUser(db, "remuneration-no-view@test.local", "VISUALIZADOR");
    await asUser(db, "authenticated", deniedId);
    const { rows: denied } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.employee_remunerations
        where employee_id in ($1, $2)`,
      [employee750, employee752],
    );
    expect(denied[0]?.count).toBe(0);

    await asSuperUser(db);
    const externalId = await createUser(db, "remuneration-view-external@test.local", "ADMIN");
    await db.query(`update public.profiles set account_type = 'EXTERNAL' where id = $1`, [
      externalId,
    ]);
    await grantPermission(externalId, "rh.employees.remuneration.view");

    await asUser(db, "authenticated", externalId);
    const { rows: external } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.employee_remunerations
        where employee_id in ($1, $2)`,
      [employee750, employee752],
    );
    expect(external[0]?.count).toBe(0);
  });

  it("rejeita remuneração negativa e base vazia", async () => {
    await asSuperUser(db);
    await addEmployee("750", "9007001", "PESSOA VALIDACAO");
    const adminId = await createUser(db, "remuneration-validation@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await expect(
      db.query(`select public.import_employee_remunerations($1::jsonb)`, [
        JSON.stringify([row({ registration: "9007001", name: "PESSOA VALIDACAO", amount: -1 })]),
      ]),
    ).rejects.toThrow(/remuneração inválida/i);

    await expect(
      db.query(`select public.import_employee_remunerations($1::jsonb)`, [
        JSON.stringify([row({ registration: "9007001", name: "PESSOA VALIDACAO", basis: "  " })]),
      ]),
    ).rejects.toThrow(/base de pagamento/i);
  });
});
