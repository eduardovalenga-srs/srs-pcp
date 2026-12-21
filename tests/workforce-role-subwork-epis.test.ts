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
  epiA: string;
  epiB: string;
};

async function createFixture(label: string): Promise<Fixture> {
  await asSuperUser(db);
  const { rows: workRows } = await db.query<{ id: string }>(
    `insert into public.workforce_allocation_works (name) values ($1) returning id`,
    [`Obra EPI sub-obra ${label}`],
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
  const { rows: epiRows } = await db.query<{ id: string }>(
    `insert into public.workforce_epis (name, ca, estimated_value)
     values ($1, $2, 10), ($3, $4, 20)
     returning id`,
    [`EPI A ${label}`, `CA-A-${label}`, `EPI B ${label}`, `CA-B-${label}`],
  );
  return {
    workId,
    subworkA,
    subworkB,
    roleIds: roleRows.map((row) => row.id),
    roleByLevel: Object.fromEntries(roleRows.map((row) => [row.level, row.id])),
    epiA: epiRows[0]?.id as string,
    epiB: epiRows[1]?.id as string,
  };
}

async function saveGroupEpis(
  roleIds: string[],
  items: { epiId: string; frequency: string }[],
  subworkId?: string | null,
): Promise<void> {
  await db.query(
    `select public.save_workforce_allocation_role_group_epis(
       $1::uuid[], $2::jsonb, $3::uuid
     )`,
    [
      roleIds,
      JSON.stringify(
        items.map((item) => ({
          epi_id: item.epiId,
          replacement_frequency: item.frequency,
        })),
      ),
      subworkId ?? null,
    ],
  );
}

async function clearOverride(roleIds: string[], subworkId: string): Promise<void> {
  await db.query(
    `select public.clear_workforce_allocation_role_group_epi_override(
       $1::uuid[], $2::uuid
     )`,
    [roleIds, subworkId],
  );
}

async function subworkAssignments(
  roleIds: string[],
  subworkId?: string,
): Promise<
  { role_id: string; subwork_id: string; epi_id: string; replacement_frequency: string }[]
> {
  await asSuperUser(db);
  const { rows } = await db.query<{
    role_id: string;
    subwork_id: string;
    epi_id: string;
    replacement_frequency: string;
  }>(
    `select role_id, subwork_id, epi_id, replacement_frequency
       from public.workforce_role_subwork_epis
      where role_id = any($1::uuid[])
        and ($2::uuid is null or subwork_id = $2::uuid)
      order by role_id, epi_id`,
    [roleIds, subworkId ?? null],
  );
  return rows;
}

async function overrideRows(
  roleIds: string[],
  subworkId?: string,
): Promise<{ role_id: string; subwork_id: string }[]> {
  await asSuperUser(db);
  const { rows } = await db.query<{ role_id: string; subwork_id: string }>(
    `select role_id, subwork_id
       from public.workforce_role_subwork_epi_overrides
      where role_id = any($1::uuid[])
        and ($2::uuid is null or subwork_id = $2::uuid)
      order by role_id, subwork_id`,
    [roleIds, subworkId ?? null],
  );
  return rows;
}

async function defaultAssignments(roleIds: string[]): Promise<
  { role_id: string; epi_id: string; replacement_frequency: string }[]
> {
  await asSuperUser(db);
  const { rows } = await db.query<{
    role_id: string;
    epi_id: string;
    replacement_frequency: string;
  }>(
    `select role_id, epi_id, replacement_frequency
       from public.workforce_role_epis
      where role_id = any($1::uuid[])
      order by role_id, epi_id`,
    [roleIds],
  );
  return rows;
}

describe("170: EPIs específicos por sub-obra", () => {
  it("grava a lista específica sem alterar a padrão e restaura o padrão ao limpar", async () => {
    const fixture = await createFixture("principal");
    const adminId = await createUser(db, "subwork-epi-admin@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await saveGroupEpis(fixture.roleIds, [
      { epiId: fixture.epiA, frequency: "MENSAL" },
    ]);
    await saveGroupEpis(
      fixture.roleIds,
      [{ epiId: fixture.epiB, frequency: "SEMANAL" }],
      fixture.subworkA,
    );

    expect(await defaultAssignments(fixture.roleIds)).toHaveLength(9);
    const expectedDefault = fixture.roleIds
      .map((roleId) => ({
        role_id: roleId,
        epi_id: fixture.epiA,
        replacement_frequency: "MENSAL",
      }))
      .sort((left, right) => (left.role_id < right.role_id ? -1 : 1));
    expect(await defaultAssignments(fixture.roleIds)).toEqual(expectedDefault);
    expect(await overrideRows(fixture.roleIds, fixture.subworkA)).toHaveLength(9);
    expect(await overrideRows(fixture.roleIds, fixture.subworkB)).toHaveLength(0);
    expect(await subworkAssignments(fixture.roleIds, fixture.subworkA)).toHaveLength(9);
    expect(await subworkAssignments(fixture.roleIds, fixture.subworkB)).toHaveLength(0);
    const specific = await subworkAssignments(fixture.roleIds, fixture.subworkA);
    expect(
      specific.every(
        (row) => row.epi_id === fixture.epiB && row.replacement_frequency === "SEMANAL",
      ),
    ).toBe(true);

    await asUser(db, "authenticated", adminId);
    await clearOverride(fixture.roleIds, fixture.subworkA);

    expect(await overrideRows(fixture.roleIds, fixture.subworkA)).toHaveLength(0);
    expect(await subworkAssignments(fixture.roleIds, fixture.subworkA)).toHaveLength(0);
    expect(await defaultAssignments(fixture.roleIds)).toHaveLength(9);
  });

  it("permite override vazio e recusa sub-obra de outra obra", async () => {
    const fixture = await createFixture("vazio");
    const otherFixture = await createFixture("outra obra");
    const adminId = await createUser(db, "subwork-epi-empty@test.local", "ADMIN");
    await asUser(db, "authenticated", adminId);

    await saveGroupEpis(fixture.roleIds, [], fixture.subworkA);
    expect(await overrideRows(fixture.roleIds, fixture.subworkA)).toHaveLength(9);
    expect(await subworkAssignments(fixture.roleIds, fixture.subworkA)).toHaveLength(0);

    await expect(
      saveGroupEpis(
        fixture.roleIds,
        [{ epiId: fixture.epiA, frequency: "MENSAL" }],
        otherFixture.subworkA,
      ),
    ).rejects.toThrow(/mesma obra/i);

    await asSuperUser(db);
    await expect(
      db.query(
        `insert into public.workforce_role_subwork_epi_overrides (role_id, subwork_id)
         values ($1, $2)`,
        [fixture.roleByLevel["I-A"], otherFixture.subworkA],
      ),
    ).rejects.toThrow(/mesma obra/i);
  });

  it("exige permissão de gestão e mantém a leitura de sub-obras para quem vê EPIs", async () => {
    const fixture = await createFixture("permissão");
    const adminId = await createUser(db, "subwork-epi-perm-admin@test.local", "ADMIN");
    await asUser(db, "authenticated", adminId);
    await saveGroupEpis(
      fixture.roleIds,
      [{ epiId: fixture.epiA, frequency: "MENSAL" }],
      fixture.subworkA,
    );

    await asSuperUser(db);
    const viewerId = await createUser(db, "subwork-epi-viewer@test.local", "VISUALIZADOR");
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values
         ($1, 'rh.epis.view', true),
         ($1, 'rh.epis.manage', false)`,
      [viewerId],
    );

    await asUser(db, "authenticated", viewerId);
    const { rows: visibleOverrides } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_role_subwork_epi_overrides
        where role_id = any($1::uuid[])`,
      [fixture.roleIds],
    );
    expect(visibleOverrides[0]?.count).toBe(9);
    const { rows: visibleSubworks } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_subworks
        where work_id = $1`,
      [fixture.workId],
    );
    expect(visibleSubworks[0]?.count).toBe(2);

    await expect(
      saveGroupEpis(
        fixture.roleIds,
        [{ epiId: fixture.epiB, frequency: "DIARIA" }],
        fixture.subworkA,
      ),
    ).rejects.toThrow(/sem permissão/i);
    await expect(clearOverride(fixture.roleIds, fixture.subworkA)).rejects.toThrow(
      /sem permissão/i,
    );
  });

  it("replica overrides para níveis do cargo criados posteriormente", async () => {
    const fixture = await createFixture("replicação");
    const adminId = await createUser(db, "subwork-epi-copy@test.local", "ADMIN");
    await asUser(db, "authenticated", adminId);
    await saveGroupEpis(
      fixture.roleIds,
      [{ epiId: fixture.epiB, frequency: "TRIMESTRAL" }],
      fixture.subworkA,
    );

    await asSuperUser(db);
    await db.query(`delete from public.workforce_allocation_roles where id = $1`, [
      fixture.roleByLevel["III-C"],
    ]);
    const remainingRoleIds = fixture.roleIds.filter(
      (roleId) => roleId !== fixture.roleByLevel["III-C"],
    );

    await asUser(db, "authenticated", adminId);
    await db.query(
      `select public.update_workforce_allocation_role_salary_group(
         $1::uuid[], $2::uuid, $3, $4, $5::numeric
       )`,
      [remainingRoleIds, null, "SERRALHEIRO", null, 1000],
    );

    await asSuperUser(db);
    const { rows: recreatedRows } = await db.query<{ id: string }>(
      `select id
         from public.workforce_allocation_roles
        where work_id = $1
          and name = 'SERRALHEIRO'
          and level = 'III-C'`,
      [fixture.workId],
    );
    const recreatedRoleId = recreatedRows[0]?.id as string;
    expect(recreatedRoleId).toBeTruthy();

    const recreatedOverrides = await overrideRows([recreatedRoleId], fixture.subworkA);
    expect(recreatedOverrides).toEqual([
      { role_id: recreatedRoleId, subwork_id: fixture.subworkA },
    ]);
    const recreatedAssignments = await subworkAssignments(
      [recreatedRoleId],
      fixture.subworkA,
    );
    expect(recreatedAssignments).toEqual([
      {
        role_id: recreatedRoleId,
        subwork_id: fixture.subworkA,
        epi_id: fixture.epiB,
        replacement_frequency: "TRIMESTRAL",
      },
    ]);
  });
});
