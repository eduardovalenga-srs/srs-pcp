import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getManagementData: vi.fn(async () => ({
    works: [],
    subworks: [],
    roles: [],
    expenses: [],
  })),
  getLegacyCostData: vi.fn(async () => ({ items: [] })),
}));

vi.mock("@/components/layout/Header", () => ({
  Header: ({ title, description }: { title: string; description?: string }) =>
    `HEADER:${title}:${description ?? ""}`,
}));

vi.mock("@/components/rh/WorkforceAllocationExpensesManager", () => ({
  WorkforceAllocationExpensesManager: () => "NOVA_TABELA_RATEIO",
}));

vi.mock("@/lib/auth/access", () => ({
  hasPermission: () => true,
}));

vi.mock("@/lib/auth/session", () => ({
  getSessionUser: vi.fn(async () => ({ access: {} })),
}));

vi.mock("@/lib/repositories/workforce-allocation-expense.repository", () => ({
  getWorkforceAllocationExpenseManagementData: mocks.getManagementData,
}));

vi.mock("@/lib/repositories/workforce-cost.repository", () => ({
  getIndependentWorkforceCostManagementData: mocks.getLegacyCostData,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({})),
}));

import WorkforceOtherExpensesPage from "@/app/(dashboard)/rh/outras-despesas/page";

describe("página de Outras despesas", () => {
  it("mostra somente a tabela de rateio e não carrega a estrutura legada", async () => {
    const element = await WorkforceOtherExpensesPage();
    const markup = renderToStaticMarkup(element);

    expect(markup).toContain("NOVA_TABELA_RATEIO");
    expect(markup).toContain("rateio por sub-obras");
    expect(markup).not.toContain("Estrutura Atual");
    expect(markup).not.toContain("legad");
    expect(mocks.getLegacyCostData).not.toHaveBeenCalled();
  });
});
