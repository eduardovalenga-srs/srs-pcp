import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/lib/actions/workforce-allocation.actions", () => ({
  deleteWorkforceRoleBillingPriceAction: vi.fn(),
  saveWorkforceRoleBillingPriceAction: vi.fn(),
  setWorkforceRoleBillingPriceActiveAction: vi.fn(),
}));

import { WorkforceHourlySalesManager } from "@/components/rh/WorkforceHourlySalesManager";

const WORK_ID = "11111111-1111-4111-8111-111111111111";
const SUBWORK_ID = "22222222-2222-4222-8222-222222222222";
const ROLE_ID = "33333333-3333-4333-8333-333333333333";
const BASE_ROW = {
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  created_by: null,
  updated_by: null,
};

function renderManager(canManage = true) {
  return renderToStaticMarkup(
    createElement(WorkforceHourlySalesManager, {
      workId: WORK_ID,
      subworks: [
        {
          id: SUBWORK_ID,
          work_id: WORK_ID,
          name: "Sub-obra A",
          active: true,
          sort_order: 0,
          ...BASE_ROW,
        },
      ],
      roles: [
        {
          id: ROLE_ID,
          work_id: WORK_ID,
          subwork_id: null,
          name: "SERRALHEIRO",
          level: "I-A",
          description: null,
          base_salary: 1600,
          active: true,
          ...BASE_ROW,
        },
      ],
      prices: [],
      costSuggestions: {
        [`${ROLE_ID}::${SUBWORK_ID}`]: {
          roleId: ROLE_ID,
          subworkId: SUBWORK_ID,
          baseSalary: 1600,
          charges: 0,
          benefits: 0,
          otherExpenses: 0,
          epiCost: 0,
          monthlyCost: 1600,
          hourlyCost: 10,
          hoursPerMonth: 160,
          epiIncomplete: false,
          epiDataAvailable: true,
        },
      },
      hoursPerMonth: 160,
      assignments: [],
      canManage,
    }),
  );
}

describe("WorkforceHourlySalesManager", () => {
  it("exibe markup inicial de 11,11% e a composição de custos e venda por nível", () => {
    const markup = renderManager();
    expect(markup).toContain("Markup sobre o custo (%)");
    expect(markup).toContain('value="11,11"');
    expect(markup).toContain("SERRALHEIRO");
    expect(markup).toContain("Nível I-A");
    expect(markup).toContain("Salário");
    expect(markup).toContain("Encargos");
    expect(markup).toContain("Benefícios");
    expect(markup).toContain("EPIs");
    expect(markup).toContain("Total mensal");
    expect(markup).toContain("Custo por hora — 160 h");
    expect(markup).toContain("Custo por hora — 180 h");
    expect(markup).toContain("Valor de venda — 160 h (editável)");
    expect(markup).toContain("Valor de venda — 180 h (referência)");
    expect(markup).toContain('aria-label="Valor de venda por hora de 160 horas para SERRALHEIRO, nível I-A, em Sub-obra A"');
    expect(markup).toContain("Salvar 1 preço(s)");
  });

  it("mantém os valores somente leitura para quem não pode gerenciar preços", () => {
    const markup = renderManager(false);
    expect(markup).not.toContain(
      'aria-label="Valor de venda por hora de 160 horas para SERRALHEIRO, nível I-A, em Sub-obra A"',
    );
    expect(markup).toContain("não tem permissão para alterar preços");
  });
});
