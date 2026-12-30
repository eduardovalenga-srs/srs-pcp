import { randomUUID } from "node:crypto";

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

async function insertEmployee(admissionDate: string | null, dismissalDate: string | null = null): Promise<string> {
  await asSuperUser(db);
  // A base inicial (migration 082) já tem matrículas numéricas; use um valor
  // exclusivo para não colidir com nenhuma delas.
  const registration = randomUUID();
  const { rows } = await db.query<{ id: string }>(
    `insert into public.employees
       (company_code, company_name, registration, name, admission_date, dismissal_date)
     values ('752', 'SRS DESENVOLVIMENTO LTDA', $1, $2, $3, $4)
     returning id`,
    [registration, `FUNCIONARIO TESTE ${registration.slice(0, 8)}`, admissionDate, dismissalDate],
  );
  return rows[0].id;
}

async function planOf(employeeId: string) {
  const { rows } = await db.query<{
    status: string;
    note: string | null;
    expected_dismissal_date: string | null;
    closed_at: string | null;
  }>(
    `select status, note, expected_dismissal_date::text, closed_at
       from public.employee_dismissal_plans
      where employee_id = $1`,
    [employeeId],
  );
  return rows[0] ?? null;
}

async function eventsOf(employeeId: string): Promise<string[]> {
  const { rows } = await db.query<{ event_type: string }>(
    `select event_type
       from public.employee_dismissal_plan_events
      where employee_id = $1
      order by created_at asc, event_type asc`,
    [employeeId],
  );
  return rows.map((row) => row.event_type);
}

describe("intenção de desligamento (migration 148)", () => {
  it("marca e desmarca sem alterar dismissal_date, status ou alocação", async () => {
    await asSuperUser(db);
    const adminId = await createUser(db, "dismissal-admin@test.local", "ADMIN");
    const employeeId = await insertEmployee("2026-01-05");

    await asUser(db, "authenticated", adminId);
    const { rows } = await db.query<{
      status: string;
      note: string | null;
      expected_dismissal_date: string | null;
    }>(
      `select status, note, expected_dismissal_date::text as expected_dismissal_date
         from public.save_employee_dismissal_plan($1, true, $2, $3)`,
      [employeeId, "Avaliação reprovada", "2026-02-18"],
    );

    expect(rows[0]).toMatchObject({
      status: "OPEN",
      note: "Avaliação reprovada",
      expected_dismissal_date: "2026-02-18",
    });
    expect(await planOf(employeeId)).toMatchObject({
      status: "OPEN",
      expected_dismissal_date: "2026-02-18",
      closed_at: null,
    });
    expect(await eventsOf(employeeId)).toEqual(["CREATED"]);

    const { rows: employee } = await db.query<{ dismissal_date: string | null; status: string }>(
      `select dismissal_date, status from public.employees where id = $1`,
      [employeeId],
    );
    expect(employee[0]).toEqual({ dismissal_date: null, status: "ATIVO" });

    await db.query(`select * from public.save_employee_dismissal_plan($1, false, null, null)`, [
      employeeId,
    ]);
    expect(await planOf(employeeId)).toMatchObject({
      status: "CANCELED",
      expected_dismissal_date: "2026-02-18",
    });
    expect((await planOf(employeeId))?.closed_at).not.toBeNull();
    expect(await eventsOf(employeeId)).toEqual(["CREATED", "CANCELED"]);

    await db.query(`select * from public.save_employee_dismissal_plan($1, true, $2, $3)`, [
      employeeId,
      "Reaberta",
      "2026-04-03",
    ]);
    expect(await planOf(employeeId)).toMatchObject({
      status: "OPEN",
      note: "Reaberta",
      expected_dismissal_date: "2026-04-03",
    });
    expect(await eventsOf(employeeId)).toEqual(["CREATED", "CANCELED", "REOPENED"]);
  });

  it("conclui a intenção aberta quando a demissão efetiva é registrada", async () => {
    await asSuperUser(db);
    const adminId = await createUser(db, "dismissal-complete@test.local", "ADMIN");
    const employeeId = await insertEmployee("2026-01-05");

    await asUser(db, "authenticated", adminId);
    await db.query(`select * from public.save_employee_dismissal_plan($1, true, null, $2)`, [
      employeeId,
      "2026-04-03",
    ]);

    await asSuperUser(db);
    await db.query(`update public.employees set dismissal_date = '2026-02-20' where id = $1`, [
      employeeId,
    ]);

    expect(await planOf(employeeId)).toMatchObject({ status: "COMPLETED" });
    expect((await planOf(employeeId))?.closed_at).not.toBeNull();
    expect(await eventsOf(employeeId)).toEqual(["CREATED", "COMPLETED"]);
  });

  it("bloqueia funcionário inativo e exige a data prevista, sem exigir admissão", async () => {
    await asSuperUser(db);
    const adminId = await createUser(db, "dismissal-rules@test.local", "ADMIN");
    const inactiveId = await insertEmployee("2024-01-01", "2024-06-01");
    const activeId = await insertEmployee("2026-01-05");
    const withoutAdmissionId = await insertEmployee(null);

    await asUser(db, "authenticated", adminId);

    await expect(
      db.query(`select * from public.save_employee_dismissal_plan($1, true, null, $2)`, [
        inactiveId,
        "2026-02-18",
      ]),
    ).rejects.toThrow(/já está desligado/i);

    await expect(
      db.query(`select * from public.save_employee_dismissal_plan($1, true, null, null)`, [
        activeId,
      ]),
    ).rejects.toThrow(/data prevista de desligamento/i);
    expect(await planOf(activeId)).toBeNull();

    await db.query(`select * from public.save_employee_dismissal_plan($1, true, null, $2)`, [
      withoutAdmissionId,
      "2026-03-10",
    ]);
    expect(await planOf(withoutAdmissionId)).toMatchObject({
      status: "OPEN",
      expected_dismissal_date: "2026-03-10",
    });
  });

  it("exige a permissão dedicada e bloqueia escrita direta nas tabelas", async () => {
    await asSuperUser(db);
    const employeeId = await insertEmployee("2026-01-05");
    const managerId = await createUser(db, "dismissal-denied@test.local", "GESTOR");

    await asUser(db, "authenticated", managerId);
    await expect(
      db.query(`select * from public.save_employee_dismissal_plan($1, true, null, $2)`, [
        employeeId,
        "2026-02-18",
      ]),
    ).rejects.toThrow(/permissão/i);

    const { rows } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.employee_dismissal_plans`,
    );
    expect(rows[0]?.count).toBe(0);

    await expect(
      db.query(
        `insert into public.employee_dismissal_plans (employee_id, status)
         values ($1, 'OPEN')`,
        [employeeId],
      ),
    ).rejects.toThrow(/permission denied|row-level security/i);
  });
});
