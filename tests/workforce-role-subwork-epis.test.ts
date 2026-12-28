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
  roleIds: string[];
  roleName: string;
  epiA: string;
  epiB: string;
};

async function createFixture(label: string, roleName = `Cargo global ${label}`): Promise<Fixture> {
  await asSuperUser(db);
  const { rows: workRows } = await db.query<{ id: string }>(
    `insert into public.workforce_allocation_works (name) values ($1) returning id`,
    [`Obra EPI global ${label}`],
  );
  const workId = workRows[0]?.id as string;
  const { rows: roleRows } = await db.query<{ id: string }>(
    `select id
       from public.workforce_allocation_roles
      where work_id = $1 and name = 'SERRALHEIRO'`,
    [workId],
  );
  await db.query(
    `update public.workforce_allocation_roles
        set name = $2
      where work_id = $1 and name = 'SERRALHEIRO'`,
    [workId, roleName],
  );
  const { rows: epiRows } = await db.query<{ id: string }>(
    `insert into public.workforce_epis (name, ca, estimated_value)
     values ($1, $2, 10), ($3, $4, 20)
     returning id`,
    [`EPI A ${label}`, `CA-A-${label}`, `EPI B ${label}`, `CA-B-${label}`],
  );
  return {
    workId,
    roleIds: roleRows.map((row) => row.id),
    roleName,
    epiA: epiRows[0]?.id as string,
    epiB: epiRows[1]?.id as string,
  };
}

async function saveGlobalEpis(
  roleName: string,
  items: { epiId: string; frequency: string }[],
): Promise<void> {
  await db.query(
    `select public.save_workforce_global_role_epis($1, $2::jsonb)`,
    [
      roleName,
      JSON.stringify(
        items.map((item) => ({
          epi_id: item.epiId,
          replacement_frequency: item.frequency,
        })),
      ),
    ],
  );
}

async function assignments(roleIds: string[]): Promise<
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

describe("EPIs globais por cargo", () => {
  it("replica a lista por todos os níveis e obras com o mesmo cargo", async () => {
    const first = await createFixture("obra A", "SERRALHEIRO GLOBAL");
    const second = await createFixture("obra B", "serralheiro global");
    const adminId = await createUser(db, "global-epi-admin@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await saveGlobalEpis("Serralheiro Global", [
      { epiId: first.epiA, frequency: "MENSAL" },
      { epiId: first.epiB, frequency: "SEMESTRAL" },
    ]);

    const allRoleIds = [...first.roleIds, ...second.roleIds];
    const saved = await assignments(allRoleIds);
    expect(saved).toHaveLength(36);
    for (const roleId of allRoleIds) {
      expect(
        saved
          .filter((row) => row.role_id === roleId)
          .map(({ epi_id, replacement_frequency }) => [epi_id, replacement_frequency])
          .sort(),
      ).toEqual(
        [
          [first.epiA, "MENSAL"],
          [first.epiB, "SEMESTRAL"],
        ].sort(),
      );
    }

    await asUser(db, "authenticated", adminId);
    await saveGlobalEpis("SERRALHEIRO GLOBAL", [{ epiId: first.epiA, frequency: "TRIMESTRAL" }]);
    const replaced = await assignments(allRoleIds);
    expect(replaced).toHaveLength(18);
    expect(replaced.every((row) => row.epi_id === first.epiA)).toBe(true);
    expect(replaced.every((row) => row.replacement_frequency === "TRIMESTRAL")).toBe(true);
  });

  it("copia a lista global para cargos equivalentes cadastrados posteriormente", async () => {
    const fixture = await createFixture("cargo original", "AUXILIAR GLOBAL");
    const adminId = await createUser(db, "global-epi-copy@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await saveGlobalEpis("AUXILIAR GLOBAL", [
      { epiId: fixture.epiB, frequency: "TRIMESTRAL" },
    ]);

    await asSuperUser(db);
    const { rows: workRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name) values ('Obra cargo futuro') returning id`,
    );
    const { rows: newRoleRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_roles (work_id, name, level, base_salary)
       values ($1, 'Auxiliar global', 'I-A', 1000)
       returning id`,
      [workRows[0]?.id],
    );

    expect(await assignments([newRoleRows[0]?.id as string])).toEqual([
      expect.objectContaining({
        role_id: newRoleRows[0]?.id,
        epi_id: fixture.epiB,
        replacement_frequency: "TRIMESTRAL",
      }),
    ]);
  });

  it("sincroniza um cargo renomeado para uma lista global já existente", async () => {
    const target = await createFixture("cargo destino", "CARGO DESTINO GLOBAL");
    const renamed = await createFixture("cargo renomeado", "CARGO ORIGINAL LOCAL");
    const adminId = await createUser(db, "global-epi-rename@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await saveGlobalEpis(target.roleName, [
      { epiId: target.epiA, frequency: "SEMESTRAL" },
    ]);
    await saveGlobalEpis(renamed.roleName, [
      { epiId: renamed.epiB, frequency: "DIARIA" },
    ]);

    await asSuperUser(db);
    const renamedRoleId = renamed.roleIds[0] as string;
    await db.query(
      `update public.workforce_allocation_roles
          set name = 'cargo destino global'
        where id = $1`,
      [renamedRoleId],
    );

    expect(await assignments([renamedRoleId])).toEqual([
      expect.objectContaining({
        role_id: renamedRoleId,
        epi_id: target.epiA,
        replacement_frequency: "SEMESTRAL",
      }),
    ]);
  });

  it("exige permissão para alterar a lista global", async () => {
    const fixture = await createFixture("permissão");
    await asSuperUser(db);
    const viewerId = await createUser(db, "global-epi-viewer@test.local", "VISUALIZADOR");

    await asUser(db, "authenticated", viewerId);
    await expect(
      saveGlobalEpis(fixture.roleName, [{ epiId: fixture.epiA, frequency: "MENSAL" }]),
    ).rejects.toThrow(/sem permissão/i);
    expect(await assignments(fixture.roleIds)).toHaveLength(0);
  });
});
