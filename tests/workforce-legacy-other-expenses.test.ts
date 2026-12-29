import { describe, expect, it } from "vitest";

import type { CostItemRow } from "@/lib/types/database";
import {
  buildRoleCostMap,
  resolveRoleCostItems,
  type WorkforceCostItem,
} from "@/lib/workforce-costs";

function item(
  overrides: Partial<WorkforceCostItem> &
    Pick<CostItemRow, "id" | "category" | "name">,
): WorkforceCostItem {
  return {
    work_id: "work-a",
    subwork_id: "sub-a",
    role_id: null,
    code: overrides.id.toUpperCase(),
    description: null,
    value_type: "FIXO",
    base_groups: [],
    calc_group: null,
    valid_from: "2026-01-01",
    valid_to: null,
    active: true,
    value: 0,
    ...overrides,
  };
}

const ROLE = {
  id: "role-a",
  work_id: "work-a",
  subwork_id: "sub-a",
  name: "Soldador",
  base_salary: 1000,
};

describe("despesas legadas da Estrutura Atual", () => {
  it("ignora OUTRA_DESPESA legada sem afetar encargos e benefícios", () => {
    const items = [
      item({ id: "tax", category: "TRIBUTO", name: "Encargo", value: 100 }),
      item({ id: "benefit", category: "BENEFICIO", name: "Benefício", value: 50 }),
      item({ id: "legacy", category: "OUTRA_DESPESA", name: "Despesa antiga", value: 999 }),
    ];

    const effective = resolveRoleCostItems(ROLE, items, "2026-12-29");
    expect(effective.map((entry) => entry.category)).toEqual(["BENEFICIO", "TRIBUTO"]);

    const costs = buildRoleCostMap({
      roles: [ROLE],
      items,
      referenceDate: "2026-12-29",
    });
    const cost = costs.get("role-a::sub-a");
    expect(cost?.otherExpenses).toBe(0);
    expect(cost?.monthlyTotal).toBe(1150);
  });
});
