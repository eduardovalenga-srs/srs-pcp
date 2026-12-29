import { readFileSync } from "node:fs";
import path from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

let db: PGlite;
let close: () => Promise<void>;
let workA: string;
let workB: string;
let subworkA: string;
let subworkB: string;
let roleA: string;
let roleB: string;

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = created.close;

  await asSuperUser(db);
  const { rows: works } = await db.query<{ id: string; name: string }>(
    `insert into public.workforce_allocation_works (name)
     values ('Obra A rateio'), ('Obra B rateio')
     returning id, name`,
  );
  workA = works.find((row) => row.name === "Obra A rateio")!.id;
  workB = works.find((row) => row.name === "Obra B rateio")!.id;

  const { rows: subworks } = await db.query<{ id: string; work_id: string }>(
    `insert into public.workforce_allocation_subworks (work_id, name)
     values ($1, 'Sub A rateio'), ($2, 'Sub B rateio')
     returning id, work_id`,
    [workA, workB],
  );
  subworkA = subworks.find((row) => row.work_id === workA)!.id;
  subworkB = subworks.find((row) => row.work_id === workB)!.id;

  const { rows: roles } = await db.query<{ id: string; work_id: string }>(
    `select id, work_id
       from public.workforce_allocation_roles
      where work_id in ($1, $2) and name = 'SERRALHEIRO' and level = 'I-A'`,
    [workA, workB],
  );
  roleA = roles.find((row) => row.work_id === workA)!.id;
  roleB = roles.find((row) => row.work_id === workB)!.id;
});

afterAll(async () => {
  await close();
});

async function createRestrictedUser(
  email: string,
  permissions: Record<string, boolean>,
): Promise<string> {
  await asSuperUser(db);
  const id = await createUser(db, email, "VISUALIZADOR");
  const defaults: Record<string, boolean> = {
    "rh.despesas.view": false,
    "rh.despesas.manage": false,
    "gerencial.dre.view": false,
    "gerencial.dre_costs.view": false,
    "rh.cargos.view": false,
    "rh.cargos.manage": false,
    "rh.allocations.view": false,
  };
  for (const [key, value] of Object.entries({ ...defaults, ...permissions })) {
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values ($1, $2, $3)
       on conflict (profile_id, permission_key) do update set allowed = excluded.allowed`,
      [id, key, value],
    );
  }
  return id;
}

async function saveExpense(input: {
  id?: string | null;
  name?: string;
  description?: string | null;
  valueType?: "FIXO" | "PERCENTUAL";
  value?: number;
  allRoles?: boolean;
  subworkIds?: string[];
  roleIds?: string[];
  validFrom?: string;
  validTo?: string | null;
  active?: boolean;
} = {}): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `select public.save_workforce_allocation_expense(
       p_id => $1::uuid,
       p_name => $2::text,
       p_description => $3::text,
       p_value_type => $4::text,
       p_value => $5::numeric,
       p_all_roles => $6::boolean,
       p_subwork_ids => $7::uuid[],
       p_role_ids => $8::uuid[],
       p_valid_from => $9::date,
       p_valid_to => $10::date,
       p_active => $11::boolean
     ) as id`,
    [
      input.id ?? null,
      input.name ?? "Energia elétrica",
      input.description ?? "Fábrica",
      input.valueType ?? "FIXO",
      input.value ?? 1234.5,
      input.allRoles ?? false,
      input.subworkIds ?? [subworkA],
      input.roleIds ?? [roleA],
      input.validFrom ?? "2026-01-01",
      input.validTo ?? null,
      input.active ?? true,
    ],
  );
  return rows[0]!.id;
}

describe("175: despesas de rateio por sub-obras e cargos", () => {
  it("salva, edita, ativa/inativa e exclui a despesa com vínculos transacionais", async () => {
    const managerId = await createRestrictedUser("expense-manager@test.local", {
      "rh.despesas.view": true,
      "rh.despesas.manage": true,
    });
    await asUser(db, "authenticated", managerId);

    const id = await saveExpense({
      name: "  Energia elétrica  ",
      description: "  Fábrica  ",
      value: 123.45,
      allRoles: false,
      subworkIds: [subworkA, subworkB],
      roleIds: [roleA],
    });

    await asSuperUser(db);
    const { rows: saved } = await db.query<{
      name: string;
      description: string | null;
      value_type: string;
      value: string;
      all_roles: boolean;
      active: boolean;
      valid_from: string;
      created_by: string | null;
    }>(
      `select name, description, value_type, value, all_roles, active, valid_from, created_by
         from public.workforce_allocation_expenses
        where id = $1`,
      [id],
    );
    expect(saved[0]).toMatchObject({
      name: "Energia elétrica",
      description: "Fábrica",
      value_type: "FIXO",
      all_roles: false,
      active: true,
      created_by: managerId,
    });
    expect(Number(saved[0]?.value)).toBe(123.45);

    const { rows: linkedSubworks } = await db.query<{ subwork_id: string }>(
      `select subwork_id from public.workforce_allocation_expense_subworks
        where expense_id = $1 order by subwork_id`,
      [id],
    );
    expect(new Set(linkedSubworks.map((row) => row.subwork_id))).toEqual(
      new Set([subworkA, subworkB]),
    );
    const { rows: linkedWorks } = await db.query<{ work_id: string }>(
      `select work_id from public.workforce_allocation_expense_works
        where expense_id = $1 order by work_id`,
      [id],
    );
    expect(new Set(linkedWorks.map((row) => row.work_id))).toEqual(new Set([workA, workB]));
    const { rows: linkedRoles } = await db.query<{ role_id: string }>(
      `select role_id from public.workforce_allocation_expense_roles where expense_id = $1`,
      [id],
    );
    expect(linkedRoles.map((row) => row.role_id)).toEqual([roleA]);

    // Edição com "Todos os cargos": limpa os cargos específicos e troca vínculos.
    await asUser(db, "authenticated", managerId);
    await saveExpense({
      id,
      name: "Energia elétrica",
      description: "",
      valueType: "PERCENTUAL",
      value: 5,
      allRoles: true,
      subworkIds: [subworkA],
      roleIds: [],
      validTo: "2026-12-31",
      active: true,
    });

    await asSuperUser(db);
    const { rows: edited } = await db.query<{
      description: string | null;
      value_type: string;
      all_roles: boolean;
      valid_to: string | null;
    }>(
      `select description, value_type, all_roles, valid_to
         from public.workforce_allocation_expenses where id = $1`,
      [id],
    );
    expect(edited[0]?.description).toBeNull();
    expect(edited[0]?.value_type).toBe("PERCENTUAL");
    expect(edited[0]?.all_roles).toBe(true);
    expect(new Date(edited[0]!.valid_to as unknown as string).toISOString().slice(0, 10)).toBe(
      "2026-12-31",
    );
    const { rows: editedSubworks } = await db.query<{ subwork_id: string }>(
      `select subwork_id from public.workforce_allocation_expense_subworks where expense_id = $1`,
      [id],
    );
    expect(editedSubworks.map((row) => row.subwork_id)).toEqual([subworkA]);
    const { rows: editedWorks } = await db.query<{ work_id: string }>(
      `select work_id from public.workforce_allocation_expense_works where expense_id = $1`,
      [id],
    );
    expect(editedWorks.map((row) => row.work_id)).toEqual([workA]);
    const { rows: editedRoles } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_expense_roles where expense_id = $1`,
      [id],
    );
    expect(editedRoles[0]?.count).toBe(0);

    await asUser(db, "authenticated", managerId);
    await db.query(
      `select public.set_workforce_allocation_expense_active($1::uuid, false)`,
      [id],
    );
    await asSuperUser(db);
    const { rows: inactive } = await db.query<{ active: boolean }>(
      `select active from public.workforce_allocation_expenses where id = $1`,
      [id],
    );
    expect(inactive[0]?.active).toBe(false);

    await asUser(db, "authenticated", managerId);
    await db.query(
      `select public.set_workforce_allocation_expense_active($1::uuid, true)`,
      [id],
    );
    await db.query(
      `select public.save_workforce_allocation_expense(
         p_id => null, p_name => 'Outra', p_description => null,
         p_value_type => 'FIXO', p_value => 10, p_all_roles => true,
         p_subwork_ids => array[$1::uuid], p_role_ids => array[]::uuid[],
         p_valid_from => '2026-01-01', p_valid_to => null, p_active => true
       )`,
      [subworkA],
    );
    const { rows: second } = await db.query<{ id: string }>(
      `select id from public.workforce_allocation_expenses where name = 'Outra'`,
    );
    await db.query(
      `select public.delete_workforce_allocation_expense($1::uuid)`,
      [second[0]!.id],
    );

    await asSuperUser(db);
    const { rows: counts } = await db.query<{
      expenses: number;
      subworks: number;
      works: number;
      roles: number;
    }>(
      `select
         (select count(*)::int from public.workforce_allocation_expenses where id = $1) as expenses,
         (select count(*)::int from public.workforce_allocation_expense_subworks where expense_id = $1) as subworks,
         (select count(*)::int from public.workforce_allocation_expense_works where expense_id = $1) as works,
         (select count(*)::int from public.workforce_allocation_expense_roles where expense_id = $1) as roles`,
      [second[0]!.id],
    );
    expect(counts[0]).toEqual({ expenses: 0, subworks: 0, works: 0, roles: 0 });

    // A despesa principal permanece intacta após excluir a segunda.
    await asUser(db, "authenticated", managerId);
    const { rows: remaining } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_expenses where id = $1`,
      [id],
    );
    expect(remaining[0]?.count).toBe(1);
  });

  it("valida vínculos, vigência, valores e permissões no servidor", async () => {
    const managerId = await createRestrictedUser("expense-validate@test.local", {
      "rh.despesas.view": true,
      "rh.despesas.manage": true,
    });
    await asUser(db, "authenticated", managerId);

    await expect(
      saveExpense({ allRoles: true, subworkIds: [subworkA], roleIds: [roleA] }),
    ).rejects.toThrow(/Todos os cargos/i);
    await expect(
      saveExpense({ allRoles: false, subworkIds: [subworkA], roleIds: [] }),
    ).rejects.toThrow(/Selecione pelo menos um cargo/i);
    await expect(saveExpense({ subworkIds: [], roleIds: [] })).rejects.toThrow(
      /Selecione pelo menos uma sub-obra/i,
    );
    await expect(
      saveExpense({ subworkIds: [subworkB], roleIds: [roleA] }),
    ).rejects.toThrow(/não pertencem/i);
    await expect(
      saveExpense({
        subworkIds: ["00000000-0000-4000-8000-000000000000"],
        roleIds: [roleA],
      }),
    ).rejects.toThrow(/não foram encontradas/i);
    await expect(saveExpense({ name: "   " })).rejects.toThrow(/Informe a conta contábil/i);
    await expect(saveExpense({ value: -1 })).rejects.toThrow(/maior ou igual a zero/i);
    await expect(
      saveExpense({ valueType: "PERCENTUAL", value: 101 }),
    ).rejects.toThrow(/no máximo 100/i);
    await expect(
      saveExpense({ validFrom: "2026-05-01", validTo: "2026-04-30" }),
    ).rejects.toThrow(/anterior/i);
    await expect(
      saveExpense({ id: "00000000-0000-4000-8000-000000000000" }),
    ).rejects.toThrow(/Despesa não encontrada/i);
    await expect(
      db.query(
        `select public.set_workforce_allocation_expense_active($1::uuid, true)`,
        ["00000000-0000-4000-8000-000000000000"],
      ),
    ).rejects.toThrow(/Despesa não encontrada/i);
    await expect(
      db.query(
        `select public.delete_workforce_allocation_expense($1::uuid)`,
        ["00000000-0000-4000-8000-000000000000"],
      ),
    ).rejects.toThrow(/Despesa não encontrada/i);
    await expect(
      db.query(
        `select public.set_workforce_allocation_expense_active($1::uuid, null)`,
        ["00000000-0000-4000-8000-000000000000"],
      ),
    ).rejects.toThrow(/inválida/i);

    const viewerOnlyId = await createRestrictedUser("expense-viewer-only@test.local", {
      "rh.despesas.view": true,
    });
    await asUser(db, "authenticated", viewerOnlyId);
    await expect(saveExpense()).rejects.toThrow(/Sem permissão/i);
    await expect(
      db.query(
        `select public.set_workforce_allocation_expense_active($1::uuid, true)`,
        ["00000000-0000-4000-8000-000000000000"],
      ),
    ).rejects.toThrow(/Sem permissão/i);
    await expect(
      db.query(
        `select public.delete_workforce_allocation_expense($1::uuid)`,
        ["00000000-0000-4000-8000-000000000000"],
      ),
    ).rejects.toThrow(/Sem permissão/i);

    const manageOnlyId = await createRestrictedUser("expense-manage-only@test.local", {
      "rh.despesas.manage": true,
    });
    await asUser(db, "authenticated", manageOnlyId);
    await expect(saveExpense()).rejects.toThrow(/Sem permissão/i);

    await asUser(db, "authenticated", null);
    await expect(saveExpense()).rejects.toThrow(/Sem permissão/i);

    await asSuperUser(db);
    const externalId = await createUser(db, "expense-external@test.local", "ADMIN");
    await db.query(
      `update public.profiles set account_type = 'EXTERNAL' where id = $1`,
      [externalId],
    );
    await asUser(db, "authenticated", externalId);
    await expect(saveExpense()).rejects.toThrow(/Sem permissão/i);
  });

  it("aplica RLS por permissão e impede escrita direta nas tabelas", async () => {
    await asSuperUser(db);
    const { rows: inserted } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_expenses (
         name, value_type, value, all_roles, valid_from
       ) values ('RLS rateio', 'FIXO', 100, false, '2026-01-01')
       returning id`,
    );
    const expenseId = inserted[0]!.id;
    await db.query(
      `insert into public.workforce_allocation_expense_subworks (expense_id, subwork_id)
       values ($1, $2), ($1, $3)`,
      [expenseId, subworkA, subworkB],
    );
    await db.query(
      `insert into public.workforce_allocation_expense_works (expense_id, work_id)
       values ($1, $2), ($1, $3)`,
      [expenseId, workA, workB],
    );
    await db.query(
      `insert into public.workforce_allocation_expense_roles (expense_id, role_id)
       values ($1, $2), ($1, $3)`,
      [expenseId, roleA, roleB],
    );
    await db.query(
      `insert into public.workforce_allocation_role_billing_prices (
         work_id, role_id, subwork_id, hourly_rate, valid_from, valid_to, active
       ) values ($1, $2, $3, 100, '2026-01-01', null, true)
       on conflict (role_id, subwork_id, valid_from) do nothing`,
      [workA, roleA, subworkA],
    );

    const viewerId = await createRestrictedUser("expense-rls-viewer@test.local", {
      "rh.despesas.view": true,
    });
    await asUser(db, "authenticated", viewerId);
    const { rows: viewerExpenses } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_expenses where id = $1`,
      [expenseId],
    );
    expect(viewerExpenses[0]?.count).toBe(1);
    const { rows: viewerWorks } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_works where id in ($1, $2)`,
      [workA, workB],
    );
    expect(viewerWorks[0]?.count).toBeGreaterThanOrEqual(2);
    const { rows: viewerRoles } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_roles where id in ($1, $2)`,
      [roleA, roleB],
    );
    expect(viewerRoles[0]?.count).toBe(2);
    const { rows: viewerSubworks } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_subworks where id in ($1, $2)`,
      [subworkA, subworkB],
    );
    expect(viewerSubworks[0]?.count).toBe(2);
    const { rows: viewerRoleLinks } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_expense_roles where expense_id = $1`,
      [expenseId],
    );
    expect(viewerRoleLinks[0]?.count).toBe(2);
    const { rows: viewerSubworkLinks } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_expense_subworks where expense_id = $1`,
      [expenseId],
    );
    expect(viewerSubworkLinks[0]?.count).toBe(2);

    await expect(
      db.query(
        `insert into public.workforce_allocation_expenses (name, value_type, value)
         values ('Direto', 'FIXO', 10)`,
      ),
    ).rejects.toThrow();
    await expect(
      db.query(
        `insert into public.workforce_allocation_expense_subworks (expense_id, subwork_id)
         values ($1, $2)`,
        [expenseId, subworkA],
      ),
    ).rejects.toThrow();

    const noAccessId = await createRestrictedUser("expense-rls-none@test.local", {});
    await asUser(db, "authenticated", noAccessId);
    const { rows: hiddenExpenses } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_expenses where id = $1`,
      [expenseId],
    );
    expect(hiddenExpenses[0]?.count).toBe(0);
    const { rows: hiddenWorks } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_works where id in ($1, $2)`,
      [workA, workB],
    );
    expect(hiddenWorks[0]?.count).toBe(0);
    const { rows: hiddenRoles } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_roles where id in ($1, $2)`,
      [roleA, roleB],
    );
    expect(hiddenRoles[0]?.count).toBe(0);
    const { rows: hiddenLinks } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_expense_roles where expense_id = $1`,
      [expenseId],
    );
    expect(hiddenLinks[0]?.count).toBe(0);
    const { rows: hiddenSubworkLinks } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_expense_subworks where expense_id = $1`,
      [expenseId],
    );
    expect(hiddenSubworkLinks[0]?.count).toBe(0);

    const dreId = await createRestrictedUser("expense-rls-dre@test.local", {
      "gerencial.dre.view": true,
    });
    await asUser(db, "authenticated", dreId);
    const { rows: dreExpenses } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_expenses where id = $1`,
      [expenseId],
    );
    expect(dreExpenses[0]?.count).toBe(1);
    const { rows: drePrice } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_role_billing_prices
        where role_id = $1 and subwork_id = $2`,
      [roleA, subworkA],
    );
    expect(drePrice[0]?.count).toBe(1);
    const { rows: dreLinks } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_expense_roles where expense_id = $1`,
      [expenseId],
    );
    expect(dreLinks[0]?.count).toBe(2);
    const { rows: dreSubworkLinks } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_expense_subworks where expense_id = $1`,
      [expenseId],
    );
    expect(dreSubworkLinks[0]?.count).toBe(2);

    // A migration não pode fechar as leituras já existentes de EPIs/alocação.
    const episId = await createRestrictedUser("expense-rls-epis@test.local", {
      "rh.epis.view": true,
    });
    await asUser(db, "authenticated", episId);
    const { rows: episWorks } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_works where id in ($1, $2)`,
      [workA, workB],
    );
    expect(episWorks[0]?.count).toBeGreaterThanOrEqual(2);
    const { rows: episSubworks } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_subworks where id in ($1, $2)`,
      [subworkA, subworkB],
    );
    expect(episSubworks[0]?.count).toBe(2);
    const { rows: episRoles } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_roles where id in ($1, $2)`,
      [roleA, roleB],
    );
    expect(episRoles[0]?.count).toBe(2);
    const { rows: episExpenses } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_expenses where id = $1`,
      [expenseId],
    );
    expect(episExpenses[0]?.count).toBe(0);
  });

  it("mantém constraints de integridade no banco", async () => {
    await asSuperUser(db);
    await expect(
      db.query(
        `insert into public.workforce_allocation_expenses (name, value_type, value)
         values ('Tipo inválido', 'OUTRO', 10)`,
      ),
    ).rejects.toThrow(/workforce_allocation_expenses_value_type/i);
    await expect(
      db.query(
        `insert into public.workforce_allocation_expenses (name, value_type, value)
         values ('Percentual alto', 'PERCENTUAL', 100.01)`,
      ),
    ).rejects.toThrow(/workforce_allocation_expenses_percent_limit/i);
    await expect(
      db.query(
        `insert into public.workforce_allocation_expenses (name, value_type, value)
         values ('Negativo', 'FIXO', -1)`,
      ),
    ).rejects.toThrow(/workforce_allocation_expenses_value_non_negative/i);
    await expect(
      db.query(
        `insert into public.workforce_allocation_expenses (name, value_type, value, valid_from, valid_to)
         values ('Vigência invertida', 'FIXO', 10, '2026-05-01', '2026-04-01')`,
      ),
    ).rejects.toThrow(/workforce_allocation_expenses_validity/i);
    await expect(
      db.query(
        `insert into public.workforce_allocation_expenses (name, value_type, value)
         values ('   ', 'FIXO', 10)`,
      ),
    ).rejects.toThrow(/workforce_allocation_expenses_name_not_blank/i);
    await expect(
      db.query(
        `insert into public.workforce_allocation_expense_works (expense_id, work_id)
         values (gen_random_uuid(), $1)`,
        [workA],
      ),
    ).rejects.toThrow();
    await expect(
      db.query(
        `insert into public.workforce_allocation_expense_subworks (expense_id, subwork_id)
         values (gen_random_uuid(), $1)`,
        [subworkA],
      ),
    ).rejects.toThrow();
  });
});

describe("175: backfill e vínculos legados", () => {
  it("migra cada vínculo de obra para todas as sub-obras e registra obras sem sub-obra", async () => {
    const legacy = await createTestDatabase({
      maxMigration: "174_workforce_allocation_expenses.sql",
    });
    try {
      await asSuperUser(legacy.db);
      const { rows: works } = await legacy.db.query<{ id: string; name: string }>(
        `insert into public.workforce_allocation_works (name)
         values ('Obra migrada'), ('Obra sem sub-obra')
         returning id, name`,
      );
      const migratedWorkId = works.find((row) => row.name === "Obra migrada")!.id;
      const pendingWorkId = works.find((row) => row.name === "Obra sem sub-obra")!.id;
      const { rows: subworks } = await legacy.db.query<{ id: string; name: string }>(
        `insert into public.workforce_allocation_subworks (work_id, name, active)
         values ($1, 'Sub ativa', true), ($1, 'Sub inativa', false)
         returning id, name`,
        [migratedWorkId],
      );
      const { rows: expenses } = await legacy.db.query<{ id: string }>(
        `insert into public.workforce_allocation_expenses (
           name, description, value_type, value, all_roles, valid_from
         ) values ('Despesa legada', 'Rateio antigo', 'FIXO', 100, true, '2026-01-01')
         returning id`,
      );
      const expenseId = expenses[0]!.id;
      await legacy.db.query(
        `insert into public.workforce_allocation_expense_works (expense_id, work_id)
         values ($1, $2), ($1, $3)`,
        [expenseId, migratedWorkId, pendingWorkId],
      );

      const migrationSql = readFileSync(
        path.join(
          process.cwd(),
          "supabase",
          "migrations",
          "175_workforce_allocation_expense_subworks.sql",
        ),
        "utf8",
      );
      await legacy.db.exec(migrationSql);

      const { rows: migratedLinks } = await legacy.db.query<{ subwork_id: string }>(
        `select subwork_id
           from public.workforce_allocation_expense_subworks
          where expense_id = $1
          order by subwork_id`,
        [expenseId],
      );
      expect(new Set(migratedLinks.map((row) => row.subwork_id))).toEqual(
        new Set(subworks.map((row) => row.id)),
      );
      const { rows: legacyLinks } = await legacy.db.query<{ work_id: string }>(
        `select work_id
           from public.workforce_allocation_expense_works
          where expense_id = $1
          order by work_id`,
        [expenseId],
      );
      expect(new Set(legacyLinks.map((row) => row.work_id))).toEqual(
        new Set([migratedWorkId, pendingWorkId]),
      );
      const { rows: pendingLinks } = await legacy.db.query<{
        expense_id: string;
        work_id: string;
        work_name: string;
      }>(
        `select expense_id, work_id, work_name
           from public.workforce_allocation_expense_unmapped_work_links
          where expense_id = $1`,
        [expenseId],
      );
      expect(pendingLinks).toEqual([
        { expense_id: expenseId, work_id: pendingWorkId, work_name: "Obra sem sub-obra" },
      ]);
    } finally {
      await legacy.close();
    }
  });
});
