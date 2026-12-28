import { readFileSync } from "node:fs";
import path from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asSuperUser, createTestDatabase } from "./helpers/test-db";

let db: PGlite;
let close: () => Promise<void>;

beforeAll(async () => {
  const created = await createTestDatabase({
    maxMigration: "170_workforce_role_subwork_epis.sql",
  });
  db = created.db;
  close = created.close;
});

afterAll(async () => {
  await close();
});

describe("171: consolidação dos vínculos de EPI", () => {
  it("une listas padrão e de sub-obra e escolhe a troca menos frequente", async () => {
    await asSuperUser(db);
    const { rows: works } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name)
       values ('Obra merge A'), ('Obra merge B')
       returning id`,
    );
    const workA = works[0]?.id as string;
    const workB = works[1]?.id as string;
    const { rows: rolesA } = await db.query<{ id: string }>(
      `select id from public.workforce_allocation_roles
        where work_id = $1 and name = 'SERRALHEIRO'`,
      [workA],
    );
    const { rows: rolesB } = await db.query<{ id: string }>(
      `select id from public.workforce_allocation_roles
        where work_id = $1 and name = 'SERRALHEIRO'`,
      [workB],
    );
    const roleIds = [
      ...rolesA.map((row) => row.id),
      ...rolesB.map((row) => row.id),
    ];
    await db.query(
      `update public.workforce_allocation_roles
          set name = 'SERRALHEIRO'
        where work_id = $1 and name = 'SERRALHEIRO'`,
      [workA],
    );
    await db.query(
      `update public.workforce_allocation_roles
          set name = 'serralheiro'
        where work_id = $1 and name = 'SERRALHEIRO'`,
      [workB],
    );

    const { rows: subworks } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_subworks (work_id, name)
       values ($1, 'Sub-obra merge') returning id`,
      [workA],
    );
    const subworkId = subworks[0]?.id as string;
    const { rows: epis } = await db.query<{ id: string }>(
      `insert into public.workforce_epis (name, ca)
       values ('EPI merge A', 'CA merge A'), ('EPI merge B', 'CA merge B')
       returning id`,
    );
    const epiA = epis[0]?.id as string;
    const epiB = epis[1]?.id as string;
    const sourceRoleId = rolesA[0]?.id as string;
    const secondWorkRoleId = rolesB[0]?.id as string;

    await db.query(
      `insert into public.workforce_role_epis (role_id, epi_id, replacement_frequency)
       values ($1, $2, 'SEMANAL'), ($1, $3, 'DIARIA'),
              ($4, $2, 'MENSAL')`,
      [sourceRoleId, epiA, epiB, secondWorkRoleId],
    );
    await db.query(
      `insert into public.workforce_role_subwork_epi_overrides (role_id, subwork_id)
       values ($1, $2)`,
      [sourceRoleId, subworkId],
    );
    await db.query(
      `insert into public.workforce_role_subwork_epis
         (role_id, subwork_id, epi_id, replacement_frequency)
       values ($1, $2, $3, 'SEMESTRAL'), ($1, $2, $4, 'SEMESTRAL')`,
      [sourceRoleId, subworkId, epiA, epiB],
    );

    const migration = readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "171_workforce_global_role_epis.sql"),
      "utf8",
    );
    await db.exec(migration);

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
    expect(rows).toHaveLength(roleIds.length * 2);
    for (const roleId of roleIds) {
      const roleAssignments = rows.filter((row) => row.role_id === roleId);
      expect(
        roleAssignments
          .map((row) => [row.epi_id, row.replacement_frequency])
          .sort(([left], [right]) => String(left).localeCompare(String(right))),
      ).toEqual(
        [
          [epiA, "SEMESTRAL"],
          [epiB, "SEMESTRAL"],
        ].sort(([left], [right]) => String(left).localeCompare(String(right))),
      );
    }

    const { rows: oldTables } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from information_schema.tables
        where table_schema = 'public'
          and table_name in (
            'workforce_role_subwork_epis',
            'workforce_role_subwork_epi_overrides'
          )`,
    );
    expect(oldTables[0]?.count).toBe(0);
  });
});
