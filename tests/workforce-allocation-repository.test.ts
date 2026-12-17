import { describe, expect, it, vi } from "vitest";

import {
  getWorkforceAllocationRoleOptions,
  getWorkforceAllocationRoles,
} from "@/lib/repositories/workforce-allocation.repository";
import type { SupabaseServer } from "@/lib/supabase/types";

function fakeClient(rows: unknown[]) {
  const ranges: Array<[number, number]> = [];
  const orders: unknown[][] = [];
  const tables: string[] = [];

  const builder = {
    select: vi.fn(() => builder),
    order: vi.fn((...args: unknown[]) => {
      orders.push(args);
      return builder;
    }),
    range: vi.fn(async (from: number, to: number) => {
      ranges.push([from, to]);
      return { data: rows.slice(from, to + 1), error: null };
    }),
  };

  const from = vi.fn((table: string) => {
    tables.push(table);
    return builder;
  });
  return {
    client: { from } as unknown as SupabaseServer,
    from,
    orders,
    ranges,
    tables,
  };
}

async function expectAllPages(
  fetchRoles: (client: SupabaseServer) => Promise<unknown[]>,
  table: string,
) {
  const rows = Array.from({ length: 2639 }, (_, index) => ({
    id: `role-${index}`,
    name: `CARGO ${String(index).padStart(4, "0")}`,
    level: "I-A",
  }));
  const { client, orders, ranges, tables } = fakeClient(rows);

  const roles = await fetchRoles(client);

  expect(tables).toEqual([table, table, table, table]);
  expect(roles).toHaveLength(2639);
  expect(roles[0]).toMatchObject({ id: "role-0" });
  expect(roles.at(-1)).toMatchObject({ id: "role-2638" });
  expect(ranges).toEqual([
    [0, 999],
    [1000, 1999],
    [2000, 2999],
    [2639, 3638],
  ]);
  const expectedOrders = [
    ["name", { ascending: true }],
    ["level", { ascending: true }],
    ["work_id", { ascending: true }],
    ["id", { ascending: true }],
  ];
  expect(orders).toEqual([
    ...expectedOrders,
    ...expectedOrders,
    ...expectedOrders,
    ...expectedOrders,
  ]);
}

describe("workforce allocation role repositories", () => {
  it("carrega todos os cargos em páginas além do limite de 1.000 linhas", async () => {
    await expectAllPages(getWorkforceAllocationRoles, "workforce_allocation_roles");
  });

  it("também pagina as opções de cargos usadas nas alocações", async () => {
    await expectAllPages(
      getWorkforceAllocationRoleOptions,
      "workforce_allocation_role_options",
    );
  });
});
