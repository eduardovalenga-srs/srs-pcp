import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/lib/actions/workforce-allocation-expense.actions", () => ({
  deleteWorkforceAllocationExpenseAction: vi.fn(),
  saveWorkforceAllocationExpenseAction: vi.fn(),
  setWorkforceAllocationExpenseActiveAction: vi.fn(),
}));

import { WorkforceAllocationExpensesManager } from "@/components/rh/WorkforceAllocationExpensesManager";

const BASE_ROW = {
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  created_by: null,
  updated_by: null,
};

describe("WorkforceAllocationExpensesManager", () => {
  it("exibe a aplicação por obra-pai e sub-obra com o cabeçalho Rateio", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceAllocationExpensesManager, {
        canManage: true,
        data: {
          works: [
            { id: "work-a", name: "Obra A", active: true, sort_order: 0, ...BASE_ROW },
            { id: "work-b", name: "Obra B", active: true, sort_order: 0, ...BASE_ROW },
          ],
          subworks: [
            {
              id: "sub-a",
              work_id: "work-a",
              name: "Sub A",
              active: true,
              sort_order: 0,
              ...BASE_ROW,
            },
            {
              id: "sub-b",
              work_id: "work-a",
              name: "Sub B",
              active: true,
              sort_order: 0,
              ...BASE_ROW,
            },
          ],
          roles: [
            {
              id: "role-a",
              work_id: "work-a",
              subwork_id: null,
              name: "SERRALHEIRO",
              level: "I-A",
              description: null,
              base_salary: 3000,
              active: true,
              ...BASE_ROW,
            },
          ],
          expenses: [
            {
              id: "expense-a",
              name: "Aluguel",
              description: "Fábrica",
              value_type: "FIXO",
              value: 300,
              all_roles: true,
              valid_from: "2026-01-01",
              valid_to: null,
              active: true,
              ...BASE_ROW,
              subwork_ids: ["sub-a"],
              role_ids: [],
            },
            {
              id: "expense-b",
              name: "Manutenção",
              description: null,
              value_type: "FIXO",
              value: 500,
              all_roles: true,
              valid_from: "2026-01-01",
              valid_to: null,
              active: true,
              ...BASE_ROW,
              subwork_ids: ["sub-a"],
              role_ids: [],
            },
            {
              id: "expense-c",
              name: "Taxa",
              description: null,
              value_type: "PERCENTUAL",
              value: 15,
              all_roles: true,
              valid_from: "2026-01-01",
              valid_to: null,
              active: true,
              ...BASE_ROW,
              subwork_ids: ["sub-a"],
              role_ids: [],
            },
          ],
        },
      }),
    );

    expect(markup).toContain("Tabela de rateio");
    expect(markup).toContain("Conta contábil");
    expect(markup).toContain("Despesa");
    expect(markup).toContain("Rateio");
    expect(markup).toContain("Obra A / Sub A");
    expect(markup).not.toContain("Obra A / Sub B");
    expect(markup).toContain("Total fixo mensal cadastrado");
    expect(markup).toContain("Despesas percentuais não somadas.");
    expect(markup).toContain("800,00");
  });
});
