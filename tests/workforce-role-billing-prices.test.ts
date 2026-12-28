import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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

type Fixture = {
  workId: string;
  subworkA: string;
  subworkB: string;
  roleIds: string[];
  roleByLevel: Record<string, string>;
  otherCargoRoleIds: string[];
};

async function createFixture(label: string): Promise<Fixture> {
  await asSuperUser(db);
  const { rows: workRows } = await db.query<{ id: string }>(
    `insert into public.workforce_allocation_works (name) values ($1) returning id`,
    [`Obra preço ${label}`],
  );
  const workId = workRows[0]?.id as string;
  const { rows: subworkRows } = await db.query<{ id: string; name: string }>(
    `insert into public.workforce_allocation_subworks (work_id, name)
     values ($1, $2), ($1, $3)
     returning id, name`,
    [workId, `Sub-obra A ${label}`, `Sub-obra B ${label}`],
  );
  const subworkA = subworkRows.find((row) => row.name.startsWith("Sub-obra A"))?.id as string;
  const subworkB = subworkRows.find((row) => row.name.startsWith("Sub-obra B"))?.id as string;
  const { rows: roleRows } = await db.query<{ id: string; level: string }>(
    `select id, level
       from public.workforce_allocation_roles
      where work_id = $1 and name = 'SERRALHEIRO'
      order by array_position(
        array['I-A','I-B','I-C','II-A','II-B','II-C','III-A','III-B','III-C'],
        level
      )`,
    [workId],
  );
  const { rows: otherRows } = await db.query<{ id: string }>(
    `select id
       from public.workforce_allocation_roles
      where work_id = $1 and name = 'SOLDADOR MONTADOR'`,
    [workId],
  );
  return {
    workId,
    subworkA,
    subworkB,
    roleIds: roleRows.map((row) => row.id),
    roleByLevel: Object.fromEntries(roleRows.map((row) => [row.level, row.id])),
    otherCargoRoleIds: otherRows.map((row) => row.id),
  };
}

async function savePrice(input: {
  id?: string | null;
  roleId: string;
  subworkId: string;
  hourlyRate: number;
  validFrom: string;
  validTo?: string | null;
  active?: boolean;
}): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `select public.save_workforce_allocation_role_level_billing_price(
       $1::uuid, $2::uuid, $3::uuid, $4::numeric, $5::date, $6::date, $7::boolean
     ) as id`,
    [
      input.id ?? null,
      input.roleId,
      input.subworkId,
      input.hourlyRate,
      input.validFrom,
      input.validTo ?? null,
      input.active ?? true,
    ],
  );
  return rows[0]?.id as string;
}

describe("172: preço de faturamento por hora e nível", () => {
  it("salva e remove salário local por nível/sub-obra com a permissão de cargos", async () => {
    const fixture = await createFixture("salário por sub-obra");
    const adminId = await createUser(db, "role-subwork-salary-admin@test.local", "ADMIN");
    const roleId = fixture.roleByLevel["II-A"] as string;

    await asUser(db, "authenticated", adminId);
    await db.query(
      `select public.save_workforce_role_subwork_salary($1::uuid, $2::uuid, $3::numeric)`,
      [roleId, fixture.subworkA, 4321.25],
    );

    await asSuperUser(db);
    const { rows } = await db.query<{ base_salary: string; work_id: string }>(
      `select base_salary, work_id
         from public.workforce_allocation_role_subwork_salaries
        where role_id = $1 and subwork_id = $2`,
      [roleId, fixture.subworkA],
    );
    expect(Number(rows[0]?.base_salary)).toBe(4321.25);
    expect(rows[0]?.work_id).toBe(fixture.workId);

    await asUser(db, "authenticated", adminId);
    await db.query(
      `select public.save_workforce_role_subwork_salary($1::uuid, $2::uuid, null)`,
      [roleId, fixture.subworkA],
    );
    await asSuperUser(db);
    const { rows: remaining } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_role_subwork_salaries
        where role_id = $1 and subwork_id = $2`,
      [roleId, fixture.subworkA],
    );
    expect(remaining[0]?.count).toBe(0);
  });

  it("grava o preço no nível selecionado e respeita permissões de leitura", async () => {
    const fixture = await createFixture("principal");
    const adminId = await createUser(db, "billing-price-admin@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    const priceId = await savePrice({
      roleId: fixture.roleByLevel["II-A"] as string,
      subworkId: fixture.subworkA,
      hourlyRate: 123.45,
      validFrom: "2026-01-01",
    });

    await asSuperUser(db);
    const { rows } = await db.query<{
      id: string;
      work_id: string;
      role_id: string;
      subwork_id: string;
      hourly_rate: string;
      valid_from: string;
      valid_to: string | null;
      active: boolean;
    }>(
      `select id, work_id, role_id, subwork_id, hourly_rate, valid_from, valid_to, active
         from public.workforce_allocation_role_billing_prices
        where id = $1`,
      [priceId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      work_id: fixture.workId,
      role_id: fixture.roleByLevel["II-A"],
      subwork_id: fixture.subworkA,
      active: true,
    });
    expect(Number(rows[0]?.hourly_rate)).toBe(123.45);
    expect(rows[0]?.valid_to).toBeNull();

    await asUser(db, "authenticated", adminId);
    const { rows: visible } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_role_billing_prices where id = $1`,
      [priceId],
    );
    expect(visible[0]?.count).toBe(1);

    await asSuperUser(db);
    const viewerId = await createUser(db, "billing-price-viewer@test.local", "VISUALIZADOR");
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values
         ($1, 'rh.cargos.view', false),
         ($1, 'gerencial.dre.view', false),
         ($1, 'gerencial.dre_costs.view', false)`,
      [viewerId],
    );
    await asUser(db, "authenticated", viewerId);
    const { rows: hidden } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_role_billing_prices where id = $1`,
      [priceId],
    );
    expect(hidden[0]?.count).toBe(0);
  });

  it("impede sobreposição ativa e permite vigências futuras ou inativas", async () => {
    const fixture = await createFixture("vigência");
    const adminId = await createUser(db, "billing-price-period@test.local", "ADMIN");
    await asUser(db, "authenticated", adminId);

    const firstId = await savePrice({
      roleId: fixture.roleByLevel["I-A"] as string,
      subworkId: fixture.subworkA,
      hourlyRate: 100,
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
    });

    await expect(
      savePrice({
        roleId: fixture.roleByLevel["I-A"] as string,
        subworkId: fixture.subworkA,
        hourlyRate: 110,
        validFrom: "2026-06-01",
        validTo: "2027-01-31",
      }),
    ).rejects.toThrow(/já existe um preço ativo/i);

    const futureId = await savePrice({
      roleId: fixture.roleByLevel["I-A"] as string,
      subworkId: fixture.subworkA,
      hourlyRate: 120,
      validFrom: "2027-01-01",
    });
    expect(futureId).toBeTruthy();

    await expect(
      savePrice({
        id: firstId,
        roleId: fixture.roleByLevel["I-A"] as string,
        subworkId: fixture.subworkA,
        hourlyRate: 105,
        validFrom: "2026-01-01",
        validTo: "2027-06-30",
      }),
    ).rejects.toThrow(/já existe um preço ativo/i);

    const inactiveId = await savePrice({
      roleId: fixture.roleByLevel["I-A"] as string,
      subworkId: fixture.subworkA,
      hourlyRate: 90,
      validFrom: "2026-06-01",
      active: false,
    });
    expect(inactiveId).toBeTruthy();

    await expect(
      db.query(
        `select public.set_workforce_allocation_role_billing_price_active($1::uuid, true)`,
        [inactiveId],
      ),
    ).rejects.toThrow(/já existe um preço ativo/i);

    await db.query(
      `select public.set_workforce_allocation_role_billing_price_active($1::uuid, false)`,
      [futureId],
    );
    await asSuperUser(db);
    const { rows } = await db.query<{ active: boolean }>(
      `select active from public.workforce_allocation_role_billing_prices where id = $1`,
      [futureId],
    );
    expect(rows[0]?.active).toBe(false);
  });

  it("valida cargo, sub-obra e permissão de gravação", async () => {
    const fixture = await createFixture("validação");
    const otherFixture = await createFixture("outra obra");
    const adminId = await createUser(db, "billing-price-validate@test.local", "ADMIN");
    await asUser(db, "authenticated", adminId);

    await expect(
      savePrice({
        roleId: otherFixture.roleByLevel["I-A"] as string,
        subworkId: fixture.subworkA,
        hourlyRate: 100,
        validFrom: "2026-01-01",
      }),
    ).rejects.toThrow(/mesma obra/i);

    await expect(
      savePrice({
        roleId: fixture.roleByLevel["I-A"] as string,
        subworkId: otherFixture.subworkA,
        hourlyRate: 100,
        validFrom: "2026-01-01",
      }),
    ).rejects.toThrow(/mesma obra/i);

    await asSuperUser(db);
    await db.query(
      `update public.workforce_allocation_roles
          set subwork_id = $1
        where id = any($2::uuid[])`,
      [fixture.subworkA, fixture.roleIds],
    );
    await asUser(db, "authenticated", adminId);
    await expect(
      savePrice({
        roleId: fixture.roleByLevel["I-A"] as string,
        subworkId: fixture.subworkB,
        hourlyRate: 100,
        validFrom: "2026-01-01",
      }),
    ).rejects.toThrow(/vinculado a outra sub-obra/i);
    await expect(
      savePrice({
        roleId: fixture.roleByLevel["I-A"] as string,
        subworkId: fixture.subworkA,
        hourlyRate: 100,
        validFrom: "2026-01-01",
      }),
    ).resolves.toBeTruthy();

    await asSuperUser(db);
    const viewerId = await createUser(db, "billing-price-no-manage@test.local", "VISUALIZADOR");
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values ($1, 'rh.cargos.manage', false)`,
      [viewerId],
    );
    await asUser(db, "authenticated", viewerId);
    await expect(
      savePrice({
        roleId: fixture.roleByLevel["I-A"] as string,
        subworkId: fixture.subworkA,
        hourlyRate: 100,
        validFrom: "2027-01-01",
      }),
    ).rejects.toThrow(/sem permissão/i);
  });

  it("remove somente o preço associado ao nível excluído", async () => {
    const fixture = await createFixture("exclusão");
    const adminId = await createUser(db, "billing-price-delete@test.local", "ADMIN");
    await asUser(db, "authenticated", adminId);
    const priceId = await savePrice({
      roleId: fixture.roleByLevel["I-A"] as string,
      subworkId: fixture.subworkA,
      hourlyRate: 150,
      validFrom: "2026-01-01",
    });

    await asSuperUser(db);
    await db.query(`delete from public.workforce_allocation_roles where id = $1`, [
      fixture.roleByLevel["I-A"],
    ]);
    const { rows: remaining } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_allocation_role_billing_prices where id = $1`,
      [priceId],
    );
    expect(remaining[0]?.count).toBe(0);
  });
});
