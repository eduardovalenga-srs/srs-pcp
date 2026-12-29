import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

let db: PGlite;
let close: () => Promise<void>;

beforeAll(async () => {
  const created = await createTestDatabase({ maxMigration: "178_production_rows_by_order_scope.sql" });
  db = created.db;
  close = created.close;
});

afterAll(async () => {
  await close();
});

async function effectivePermissions(userId: string): Promise<string[]> {
  await asUser(db, "authenticated", userId);
  const { rows } = await db.query<{ context: { permissions: string[] } }>(
    "select public.current_profile_access_context() as context",
  );
  return [...(rows[0]?.context.permissions ?? [])].sort();
}

describe("migration 179 — permissões de Fábrica 1", () => {
  it("preserva permissões efetivas dos operadores atuais e restringe somente novos defaults", async () => {
    const existingId = await createUser(db, "existing-f1@access.test", "OPERADOR_F1");
    await asSuperUser(db);
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values ($1, 'production.update_status', false)`,
      [existingId],
    );

    const before = await effectivePermissions(existingId);
    expect(before).toContain("dashboard.view");
    expect(before).not.toContain("production.update_status");

    await asSuperUser(db);
    const migration = readFileSync(
      join(process.cwd(), "supabase", "migrations", "179_fabrica1_and_product_group_access.sql"),
      "utf8",
    );
    await db.exec(migration);

    expect(await effectivePermissions(existingId)).toEqual(before);

    await asSuperUser(db);
    const newId = await createUser(db, "new-f1@access.test", "OPERADOR_F1");
    const newPermissions = await effectivePermissions(newId);
    expect(newPermissions).toEqual(["menu.fabrica1"]);
  });
});
