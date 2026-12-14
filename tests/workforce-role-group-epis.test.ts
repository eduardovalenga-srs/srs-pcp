import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

let db: PGlite;
let close: () => Promise<void>;

const MISSING_ROLE_ID = "00000000-0000-4000-8000-000000000000";

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = created.close;
});

afterAll(async () => {
  await close();
});

type GroupFixture = {
  workId: string;
  roleIds: string[];
  roleByLevel: Record<string, string>;
  epiA: string;
  epiB: string;
};

async function createGroup(label: string): Promise<GroupFixture> {
  await asSuperUser(db);
  const { rows: workRows } = await db.query<{ id: string }>(
    `insert into public.workforce_allocation_works (name) values ($1) returning id`,
    [label],
  );
  const workId = workRows[0]?.id as string;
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
  await db.query(
    `update public.workforce_allocation_roles
        set name = $2
      where work_id = $1 and name = 'SERRALHEIRO'`,
    [workId, label],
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
    roleByLevel: Object.fromEntries(roleRows.map((row) => [row.level, row.id])),
    epiA: epiRows[0]?.id as string,
    epiB: epiRows[1]?.id as string,
  };
}

async function saveGroupEpis(
  roleIds: string[],
  items: { epiId: string; frequency: string }[],
): Promise<void> {
  await db.query(
    `select public.save_workforce_allocation_role_group_epis($1::uuid[], $2::jsonb)`,
    [
      roleIds,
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

describe("143: EPIs por cargo replicados para todos os níveis", () => {
  it("grava a mesma lista em todos os níveis e substitui a anterior por inteiro", async () => {
    const group = await createGroup("Cargo EPI 143 principal");
    const adminId = await createUser(db, "epi-group-143-admin@test.local", "ADMIN");
    await asUser(db, "authenticated", adminId);

    await saveGroupEpis(group.roleIds, [
      { epiId: group.epiA, frequency: "MENSAL" },
      { epiId: group.epiB, frequency: "SEMESTRAL" },
    ]);

    const first = await assignments(group.roleIds);
    expect(first).toHaveLength(18);
    for (const roleId of group.roleIds) {
      const levelRows = first.filter((row) => row.role_id === roleId);
      expect(levelRows.map((row) => row.epi_id).sort()).toEqual(
        [group.epiA, group.epiB].sort(),
      );
      expect(
        Object.fromEntries(
          levelRows.map((row) => [row.epi_id, row.replacement_frequency]),
        ),
      ).toEqual({
        [group.epiA]: "MENSAL",
        [group.epiB]: "SEMESTRAL",
      });
    }

    await asUser(db, "authenticated", adminId);
    await saveGroupEpis(group.roleIds, [{ epiId: group.epiA, frequency: "DIARIA" }]);

    const replaced = await assignments(group.roleIds);
    expect(replaced).toHaveLength(9);
    expect(replaced.every((row) => row.epi_id === group.epiA)).toBe(true);
    expect(replaced.every((row) => row.replacement_frequency === "DIARIA")).toBe(true);

    await asUser(db, "authenticated", adminId);
    await saveGroupEpis(group.roleIds, []);
    expect(await assignments(group.roleIds)).toHaveLength(0);
  });

  it("replica também para níveis inativos, preservando a configuração ao reativar", async () => {
    const group = await createGroup("Cargo EPI 143 inativo");
    const adminId = await createUser(db, "epi-group-143-inactive@test.local", "ADMIN");

    await asSuperUser(db);
    await db.query(
      `update public.workforce_allocation_roles set active = false where id = $1`,
      [group.roleByLevel["II-A"]],
    );

    await asUser(db, "authenticated", adminId);
    await saveGroupEpis(group.roleIds, [
      { epiId: group.epiA, frequency: "TRIMESTRAL" },
    ]);

    const rows = await assignments(group.roleIds);
    expect(rows).toHaveLength(9);
    expect(rows.filter((row) => row.role_id === group.roleByLevel["II-A"])).toHaveLength(1);
  });

  it("recusa níveis de cargos ou obras diferentes", async () => {
    const first = await createGroup("Cargo EPI 143 misto A");
    const second = await createGroup("Cargo EPI 143 misto B");
    const adminId = await createUser(db, "epi-group-143-mixed@test.local", "ADMIN");
    await asUser(db, "authenticated", adminId);

    await expect(
      saveGroupEpis([...first.roleIds, ...second.roleIds], [
        { epiId: first.epiA, frequency: "MENSAL" },
      ]),
    ).rejects.toThrow(/mesmo cargo/i);

    await expect(
      saveGroupEpis([MISSING_ROLE_ID], [{ epiId: first.epiA, frequency: "MENSAL" }]),
    ).rejects.toThrow(/não foram encontrados/i);
  });

  it("exige permissão de EPIs para salvar o cargo", async () => {
    const group = await createGroup("Cargo EPI 143 sem permissão");
    await asSuperUser(db);
    const viewerId = await createUser(db, "epi-group-143-viewer@test.local", "VISUALIZADOR");
    await asUser(db, "authenticated", viewerId);

    await expect(
      saveGroupEpis(group.roleIds, [{ epiId: group.epiA, frequency: "MENSAL" }]),
    ).rejects.toThrow();
    expect(await assignments(group.roleIds)).toHaveLength(0);
  });
});

async function updateRoleGroup(input: {
  roleIds: string[];
  name: string;
  description?: string | null;
  subworkId?: string | null;
  baseSalary: number | null;
}): Promise<void> {
  await db.query(
    `select public.update_workforce_allocation_role_salary_group(
       $1::uuid[], $2::uuid, $3, $4, $5::numeric
     )`,
    [
      input.roleIds,
      input.subworkId ?? null,
      input.name,
      input.description ?? null,
      input.baseSalary,
    ],
  );
}

async function deleteRoleGroup(roleIds: string[]): Promise<void> {
  await db.query(`select public.delete_workforce_allocation_role_group($1::uuid[])`, [roleIds]);
}

type RoleState = {
  id: string;
  name: string;
  level: string;
  base_salary: number | string | null;
  description: string | null;
  subwork_id: string | null;
};

async function roleStates(workId: string, name?: string): Promise<RoleState[]> {
  await asSuperUser(db);
  const { rows } = await db.query<RoleState>(
    `select id, name, level, base_salary, description, subwork_id
       from public.workforce_allocation_roles
      where work_id = $1
         and ($2::text is null or name = $2)
       order by level`,
    [workId, name ?? null],
  );
  return rows;
}

async function createSubwork(workId: string, label: string): Promise<string> {
  await asSuperUser(db);
  const { rows } = await db.query<{ id: string }>(
    `insert into public.workforce_allocation_subworks (work_id, name)
     values ($1, $2)
     returning id`,
    [workId, label],
  );
  return rows[0]?.id as string;
}

async function createPositionForRole(input: {
  workId: string;
  subworkId: string;
  roleId: string;
  label: string;
}): Promise<void> {
  await asSuperUser(db);
  const { rows: areaRows } = await db.query<{ id: string }>(
    `insert into public.workforce_allocation_nodes
       (node_type, work_id, subwork_id, name)
     values ('AREA', $1, $2, $3)
     returning id`,
    [input.workId, input.subworkId, `Área ${input.label}`],
  );
  const { rows: shiftRows } = await db.query<{ id: string }>(
    `insert into public.workforce_allocation_nodes
       (node_type, parent_id, work_id, subwork_id, name)
     values ('SHIFT', $1, $2, $3, $4)
     returning id`,
    [areaRows[0]?.id, input.workId, input.subworkId, `Turno ${input.label}`],
  );
  const { rows: centerRows } = await db.query<{ id: string }>(
    `insert into public.workforce_allocation_nodes
       (node_type, parent_id, work_id, subwork_id, name)
     values ('WORK_CENTER', $1, $2, $3, $4)
     returning id`,
    [shiftRows[0]?.id, input.workId, input.subworkId, `Centro ${input.label}`],
  );
  await db.query(
    `insert into public.workforce_allocation_nodes
       (node_type, parent_id, work_id, subwork_id, name, workforce_role_id)
     values ('POSITION', $1, $2, $3, $4, $5)`,
    [
      centerRows[0]?.id,
      input.workId,
      input.subworkId,
      `Posição ${input.label}`,
      input.roleId,
    ],
  );
}

describe("152: edição e exclusão do cargo da nova estrutura", () => {
  it("atualiza metadados e recalcula os nove subníveis sem remover registros", async () => {
    const group = await createGroup("Cargo 144 edição");
    const subworkId = await createSubwork(group.workId, "Sub-obra 144 edição");
    const adminId = await createUser(db, "role-group-144-edit@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await updateRoleGroup({
      roleIds: group.roleIds,
      name: "Soldador 144 renomeado",
      description: "Descrição atualizada",
      subworkId,
      baseSalary: 1500,
    });

    const roles = await roleStates(group.workId, "Soldador 144 renomeado");
    expect(roles.map((role) => role.level)).toEqual([
      "I-A", "I-B", "I-C", "II-A", "II-B", "II-C", "III-A", "III-B", "III-C",
    ]);
    expect(roles.every((role) => role.name === "Soldador 144 renomeado")).toBe(true);
    expect(roles.every((role) => role.description === "Descrição atualizada")).toBe(true);
    expect(roles.every((role) => role.subwork_id === subworkId)).toBe(true);
    expect(Number(roles.find((role) => role.level === "I-A")?.base_salary)).toBe(1500);
    expect(Number(roles.find((role) => role.level === "I-B")?.base_salary)).toBe(1545);
    expect(Number(roles.find((role) => role.level === "III-C")?.base_salary)).toBe(1918.60323);
  });

  it("replica os EPIs existentes para os subníveis que ainda não existiam", async () => {
    const group = await createGroup("Cargo 144 epi novo");
    const adminId = await createUser(db, "role-group-144-epi@test.local", "ADMIN");

    await asSuperUser(db);
    await db.query(
      `insert into public.workforce_role_epis (role_id, epi_id, replacement_frequency)
       values ($1, $2, 'MENSAL')`,
      [group.roleByLevel["I-A"], group.epiA],
    );
    await db.query(
      `delete from public.workforce_allocation_roles
        where id = any($1::uuid[])`,
      [group.roleIds.filter((id) => id !== group.roleByLevel["I-A"])],
    );

    await asUser(db, "authenticated", adminId);
    await updateRoleGroup({
      roleIds: [group.roleByLevel["I-A"]],
      name: "Cargo 144 epi novo",
      baseSalary: 1000,
    });

    await asSuperUser(db);
    const { rows: createdRows } = await db.query<{ id: string }>(
      `select id from public.workforce_allocation_roles
        where work_id = $1 and name = 'Cargo 144 epi novo' and level = 'III-C'
         limit 1`,
      [group.workId],
    );
    const newRoleId = createdRows[0]?.id as string;
    const { rows } = await db.query<{ role_id: string; epi_id: string }>(
      `select role_id, epi_id from public.workforce_role_epis where role_id = $1`,
      [newRoleId],
    );
    expect(rows).toEqual([{ role_id: newRoleId, epi_id: group.epiA }]);
  });

  it("preserva posições vinculadas ao recalcular e impede excluir o cargo em uso", async () => {
    const group = await createGroup("Cargo 144 com posição");
    const subworkId = await createSubwork(group.workId, "Sub-obra 144 posição");
    await createPositionForRole({
      workId: group.workId,
      subworkId,
      roleId: group.roleByLevel["II-B"],
      label: "144",
    });
    const adminId = await createUser(db, "role-group-144-position@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await expect(
      updateRoleGroup({
        roleIds: group.roleIds,
        name: "Cargo 144 com posição",
        baseSalary: 1200,
      }),
    ).resolves.toBeUndefined();

    await expect(deleteRoleGroup(group.roleIds)).rejects.toThrow(/posições vinculadas/i);

    await asSuperUser(db);
    const { rows: linkedPosition } = await db.query<{ workforce_role_id: string }>(
      `select workforce_role_id
         from public.workforce_allocation_nodes
        where node_type = 'POSITION' and workforce_role_id = $1`,
      [group.roleByLevel["II-B"]],
    );
    expect(linkedPosition).toEqual([{ workforce_role_id: group.roleByLevel["II-B"] }]);
    const roles = await roleStates(group.workId, "Cargo 144 com posição");
    expect(roles).toHaveLength(9);
  });

  it("recusa renomear para um cargo que já existe na obra", async () => {
    const first = await createGroup("Cargo 144 original");
    await asSuperUser(db);
    const { rows: existingRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_roles (work_id, name, level, base_salary)
       values ($1, 'Cargo 144 existente', 'I', 1000)
       returning id`,
      [first.workId],
    );
    const existingRoleId = existingRows[0]?.id as string;
    const adminId = await createUser(db, "role-group-144-duplicate@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await expect(
      updateRoleGroup({
        roleIds: first.roleIds,
        name: "Cargo 144 existente",
        baseSalary: 1000,
      }),
    ).rejects.toThrow(/já existe um cargo com esse nome/i);

    const originalRoles = await roleStates(first.workId, "Cargo 144 original");
    expect(originalRoles.map((role) => role.level)).toEqual([
      "I-A", "I-B", "I-C", "II-A", "II-B", "II-C", "III-A", "III-B", "III-C",
    ]);
    expect(originalRoles.every((role) => role.name === "Cargo 144 original")).toBe(true);

    const existingRoles = await roleStates(first.workId, "Cargo 144 existente");
    expect(existingRoles.map((role) => role.id)).toContain(existingRoleId);
    expect(existingRoles.every((role) => role.name === "Cargo 144 existente")).toBe(true);
  });

  it("recusa níveis de cargos ou obras diferentes", async () => {
    const first = await createGroup("Cargo 144 grupo A");
    const second = await createGroup("Cargo 144 grupo B");
    const adminId = await createUser(db, "role-group-144-mixed@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await expect(
      updateRoleGroup({
        roleIds: [...first.roleIds, ...second.roleIds],
        name: "Cargo 144 grupo A",
        baseSalary: 1000,
      }),
    ).rejects.toThrow(/mesmo cargo/i);

    await expect(
      deleteRoleGroup([...first.roleIds, ...second.roleIds]),
    ).rejects.toThrow(/mesmo cargo/i);

    await expect(
      updateRoleGroup({
        roleIds: [MISSING_ROLE_ID],
        name: "Cargo 144 grupo A",
        baseSalary: 1000,
      }),
    ).rejects.toThrow(/não foram encontrados/i);
  });

  it("exclui todos os níveis do cargo e os vínculos de EPI", async () => {
    const group = await createGroup("Cargo 144 exclusão");
    const adminId = await createUser(db, "role-group-144-delete@test.local", "ADMIN");

    await asSuperUser(db);
    await db.query(
      `insert into public.workforce_role_epis (role_id, epi_id, replacement_frequency)
       values ($1, $2, 'MENSAL')`,
      [group.roleByLevel["I-A"], group.epiA],
    );

    await asUser(db, "authenticated", adminId);
    await deleteRoleGroup(group.roleIds);

    expect(await roleStates(group.workId, "Cargo 144 exclusão")).toHaveLength(0);

    await asSuperUser(db);
    const { rows } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_role_epis where role_id = $1`,
      [group.roleByLevel["I-A"]],
    );
    expect(rows[0]?.count).toBe(0);
  });

  it("exige permissão para editar e excluir o cargo", async () => {
    const group = await createGroup("Cargo 144 sem permissão");
    await asSuperUser(db);
    const viewerId = await createUser(db, "role-group-144-viewer@test.local", "VISUALIZADOR");

    await asUser(db, "authenticated", viewerId);
    await expect(
      updateRoleGroup({
        roleIds: group.roleIds,
        name: "Cargo 144 invadido",
        baseSalary: 1,
      }),
    ).rejects.toThrow();
    await expect(deleteRoleGroup(group.roleIds)).rejects.toThrow();

    const roles = await roleStates(group.workId, "Cargo 144 sem permissão");
    expect(roles.map((role) => role.level)).toEqual([
      "I-A", "I-B", "I-C", "II-A", "II-B", "II-C", "III-A", "III-B", "III-C",
    ]);
    expect(roles.every((role) => role.name === "Cargo 144 sem permissão")).toBe(true);
  });
});
