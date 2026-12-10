import { describe, expect, it, vi } from "vitest";

import {
  getAllocationEmployees,
  getEmployees,
} from "@/lib/repositories/employees.repository";
import type { SupabaseServer } from "@/lib/supabase/types";

function fakeClient(pages: unknown[][]) {
  const ranges: Array<[number, number]> = [];
  const order = vi.fn();
  const select = vi.fn();
  let pageIndex = 0;

  const builder = {
    select: vi.fn((...args: unknown[]) => {
      select(...args);
      return builder;
    }),
    order: vi.fn((...args: unknown[]) => {
      order(...args);
      return builder;
    }),
    range: vi.fn(async (from: number, to: number) => {
      ranges.push([from, to]);
      const data = pages[pageIndex] ?? [];
      pageIndex += 1;
      return { data, error: null };
    }),
  };

  const from = vi.fn(() => builder);
  return {
    client: { from } as unknown as SupabaseServer,
    ranges,
    order,
    select,
    from,
  };
}

function employee(index: number) {
  return { id: `employee-${index}`, name: `FUNCIONARIO ${index}` };
}

describe("getEmployees", () => {
  it("percorre todas as páginas e não para no limite de 1.000", async () => {
    const pages = [
      Array.from({ length: 1000 }, (_, index) => employee(index)),
      Array.from({ length: 242 }, (_, index) => employee(index + 1000)),
    ];
    const { client, ranges, select } = fakeClient(pages);

    const employees = await getEmployees(client);

    expect(employees).toHaveLength(1242);
    expect(employees[0]).toMatchObject({ id: "employee-0" });
    expect(employees.at(-1)).toMatchObject({ id: "employee-1241" });
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [1242, 2241],
    ]);
    expect(select).toHaveBeenCalledWith(
      "id, company_code, company_name, registration, name, phone, photo_path, billing_model, admission_date, dismissal_date, registered_client, registered_function, location, status, shift, area, client, responsible_1, responsible_2, allocation_position_id, created_at, updated_at, created_by, updated_by",
    );
  });

  it("ordena por nome e id, sem solicitar contagem exata", async () => {
    const { client, order, select } = fakeClient([[employee(0)]]);

    await getEmployees(client);

    expect(order).toHaveBeenNthCalledWith(1, "name", { ascending: true });
    expect(order).toHaveBeenNthCalledWith(2, "id", { ascending: true });
    expect(select).toHaveBeenCalledWith(
      "id, company_code, company_name, registration, name, phone, photo_path, billing_model, admission_date, dismissal_date, registered_client, registered_function, location, status, shift, area, client, responsible_1, responsible_2, allocation_position_id, created_at, updated_at, created_by, updated_by",
    );
  });

  it("encerra quando a página vem vazia", async () => {
    const { client, ranges } = fakeClient([]);

    const employees = await getEmployees(client);

    expect(employees).toEqual([]);
    expect(ranges).toEqual([[0, 999]]);
  });

  it("carrega na tela de alocações somente os campos necessários", async () => {
    const { client, select } = fakeClient([[employee(0)]]);

    await getAllocationEmployees(client);

    expect(select).toHaveBeenCalledWith(
      "id, registration, name, dismissal_date, status, allocation_position_id, photo_path",
    );
    expect(select).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ count: "exact" }),
    );
  });
});
