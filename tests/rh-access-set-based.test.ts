import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

describe("RLS do RH com escopo calculado uma vez", () => {
  let db: PGlite;
  let close: () => Promise<void>;
  let adminId: string;
  let scopedInternalId: string;
  let company750Id: string;
  let company752Id: string;

  beforeAll(async () => {
    const created = await createTestDatabase();
    db = created.db;
    close = created.close;
    adminId = await createUser(db, "set-based-admin@test.local", "ADMIN");
    scopedInternalId = await createUser(db, "set-based-scoped@test.local", "VISUALIZADOR");

    await asSuperUser(db);
    const employees = await db.query<{ id: string; company_code: string }>(
      `insert into public.employees (company_code, company_name, registration, name)
       values
         ('750', 'SRS 750', 'SET-750', 'Funcionário 750'),
         ('752', 'SRS 752', 'SET-752', 'Funcionário 752')
       returning id, company_code`,
    );
    company750Id = employees.rows.find((row) => row.company_code === "750")!.id;
    company752Id = employees.rows.find((row) => row.company_code === "752")!.id;
    await db.query(
      `insert into public.profile_company_access (profile_id, company_code)
       values ($1, '750')`,
      [scopedInternalId],
    );
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values ($1, 'rh.employees.view', true)`,
      [scopedInternalId],
    );
  });

  afterAll(async () => {
    await close();
  });

  it("mantém o mesmo conjunto visível para admin e interno com empresa restrita", async () => {
    await asUser(db, "authenticated", adminId);
    const { rows: adminRows } = await db.query<{ id: string }>(
      `select id from public.employees where id = any(array[$1::uuid, $2::uuid]) order by id`,
      [company750Id, company752Id],
    );
    expect(adminRows.map((row) => row.id).sort()).toEqual([company750Id, company752Id].sort());

    await asUser(db, "authenticated", scopedInternalId);
    const { rows: scopedRows } = await db.query<{ id: string }>(
      `select id from public.employees where id = any(array[$1::uuid, $2::uuid]) order by id`,
      [company750Id, company752Id],
    );
    expect(scopedRows.map((row) => row.id)).toEqual([company750Id]);
    const { rows: oracleRows } = await db.query<{ id: string }>(
      `select employee.id
         from public.employees employee
        where public.current_profile_can_view_employee(employee.id)
          and employee.id = any(array[$1::uuid, $2::uuid])
        order by employee.id`,
      [company750Id, company752Id],
    );
    expect(scopedRows.map((row) => row.id)).toEqual(oracleRows.map((row) => row.id));
  });

  it("não deixa funções de autorização coluna-a-coluna nas policies quentes do RH", async () => {
    await asSuperUser(db);
    const { rows } = await db.query<{ tablename: string; policyname: string; expression: string }>(
      `select tablename, policyname,
              coalesce(qual, '') || ' ' || coalesce(with_check, '') as expression
         from pg_policies
        where schemaname = 'public'
          and tablename in (
            'employees', 'employee_remunerations', 'employee_dismissal_plans',
            'employee_dismissal_plan_events', 'workforce_allocation_links',
            'workforce_allocation_simulation_assignments',
            'workforce_allocation_works', 'workforce_allocation_subworks',
            'workforce_allocation_roles', 'workforce_allocation_nodes',
            'workforce_allocation_cost_items', 'workforce_allocation_cost_settings',
            'workforce_allocation_tax_assignments',
            'workforce_allocation_benefit_assignments', 'workforce_role_epis',
            'recruitment_vacancies', 'recruitment_candidates'
          )`,
    );

    for (const row of rows) {
      expect(
        row.expression,
        `${row.tablename}.${row.policyname}`,
      ).not.toMatch(
        /current_profile_(?:can_view_employee|company_allowed|can_access_workforce_work|can_access_recruitment_vacancy)\s*\(\s*(?:id|employee_id|company_code|work_id|workforce_work_id|vacancy_id|role\.work_id)/i,
      );
    }
  });

  it("usa escopo em lote nas funções de payroll e opções de cargo", async () => {
    await asSuperUser(db);
    const { rows } = await db.query<{ proname: string; prosrc: string }>(
      `select proname, prosrc
         from pg_proc
         join pg_namespace on pg_namespace.oid = pg_proc.pronamespace
        where nspname = 'public'
          and proname in (
            'get_employee_payroll_bases',
            'workforce_allocation_role_options_for_current_profile'
          )`,
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.prosrc).not.toMatch(/current_profile_can_view_employee\s*\(\s*employee\.id/i);
      expect(row.prosrc).not.toMatch(/current_profile_can_access_workforce_work\s*\(\s*role\.work_id/i);
    }
  });
});
