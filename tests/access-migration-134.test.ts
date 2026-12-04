import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

let db: PGlite;
let close: () => Promise<void>;
let deniedAllCostsId: string;
let viewOnlyCostsId: string;

beforeAll(async () => {
  const created = await createTestDatabase({ maxMigration: "133_employee_remunerations.sql" });
  db = created.db;
  close = created.close;

  deniedAllCostsId = await createUser(db, "legacy-deny@test.local", "GESTOR");
  viewOnlyCostsId = await createUser(db, "legacy-view@test.local", "GESTOR");

  await asSuperUser(db);
  await db.query(
    `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
     values
       ($1, 'rh.costs.view', false),
       ($1, 'rh.costs.manage', false),
       ($1, 'rh.clients.view', false),
       ($1, 'rh.clients.manage', false),
       ($2, 'rh.costs.manage', false)
     on conflict (profile_id, permission_key) do update set allowed = excluded.allowed`,
    [deniedAllCostsId, viewOnlyCostsId],
  );

  const migration = readFileSync(
    join(process.cwd(), "supabase", "migrations", "134_screen_scoped_rh_access.sql"),
    "utf8",
  );
  await db.exec(migration);
});

afterAll(async () => {
  await close();
});

describe("migração das permissões RH legadas", () => {
  it("preserva negações explícitas das permissões amplas", async () => {
    await asUser(db, "authenticated", deniedAllCostsId);
    const { rows } = await db.query<{
      taxes: boolean;
      benefits: boolean;
      client: boolean;
      sublocation: boolean;
    }>(
      `select
         public.current_profile_has_permission('rh.tributos.view') as taxes,
         public.current_profile_has_permission('rh.beneficios.manage') as benefits,
         public.current_profile_has_permission('rh.obras.view') as client,
         public.current_profile_has_permission('rh.subobras.manage') as sublocation`,
    );

    expect(rows[0]).toEqual({
      taxes: false,
      benefits: false,
      client: false,
      sublocation: false,
    });
  });

  it("preserva visualização legada sem manter escrita", async () => {
    await asUser(db, "authenticated", viewOnlyCostsId);
    const { rows } = await db.query<{ taxView: boolean; taxManage: boolean; benefitManage: boolean }>(
      `select
         public.current_profile_has_permission('rh.tributos.view') as "taxView",
         public.current_profile_has_permission('rh.tributos.manage') as "taxManage",
         public.current_profile_has_permission('rh.beneficios.manage') as "benefitManage"`,
    );

    expect(rows[0]).toEqual({
      taxView: true,
      taxManage: false,
      benefitManage: false,
    });
  });
});
