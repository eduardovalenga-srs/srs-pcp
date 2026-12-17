import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/lib/actions/workforce-cost.actions", () => ({
  saveWorkforceBenefitTableAction: vi.fn(),
  saveWorkforceBenefitTableLocationsAction: vi.fn(),
  setWorkforceBenefitTableActiveAction: vi.fn(),
}));

vi.mock("@/lib/actions/workforce-allocation.actions", () => ({
  saveWorkforceAllocationTableAssignmentsAction: vi.fn(),
}));

import { WorkforceBenefitTablesManager } from "@/components/rh/WorkforceBenefitTablesManager";

describe("WorkforceBenefitTablesManager", () => {
  it("mostra as tabelas e os sete valores de benefícios em colunas", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceBenefitTablesManager, {
        canManage: false,
        data: {
          works: [{
            id: "work-1",
            name: "Obra A",
            active: true,
            sort_order: 0,
            created_at: "2026-01-01",
            updated_at: "2026-01-01",
            created_by: null,
            updated_by: null,
          }],
          subworks: [{
            id: "subwork-1",
            work_id: "work-1",
            name: "Sub-obra A",
            active: true,
            sort_order: 0,
            created_at: "2026-01-01",
            updated_at: "2026-01-01",
            created_by: null,
            updated_by: null,
          }],
          roles: [],
          items: [],
          taxTables: [],
          taxTableItems: [],
          taxAssignments: [],
          benefitTables: [{
            id: "benefit-table-1",
            code: "AUTO-000042",
            name: "Benefícios padrão",
            description: null,
            vale_alimentacao: 500,
            vale_refeicao: 300,
            vale_transporte: 150,
            plano_saude: 800,
            seguro_vida: 50,
            bonificacao: 100,
            outros_beneficios: 75,
            active: true,
            assigned_subwork_ids: ["subwork-1"],
            created_at: "2026-01-01",
            updated_at: "2026-01-01",
            created_by: null,
            updated_by: null,
          }],
          benefitAssignments: [{
            id: "assignment-1",
            work_id: "work-1",
            subwork_id: "subwork-1",
            benefit_table_id: "benefit-table-1",
            valid_from: "2026-01-01",
            valid_to: null,
            updated_at: "2026-01-01",
            updated_by: null,
          }],
          settings: [],
          hoursByWork: {},
        },
      }),
    );

    expect(markup).toContain("Tabelas de benefícios cadastradas");
    expect(markup).toContain("Total de benefícios");
    expect(markup).toContain("AUTO-000042");
    expect(markup).toContain("Vale Alimentação");
    expect(markup).toContain("Vale Refeição (Custo Líq. Empresa)");
    expect(markup).toContain("Vale Transporte / Combustível (Líq.)");
    expect(markup).toContain("Plano de Saúde (Cota Empresa)");
    expect(markup).toContain("Seguro de Vida");
    expect(markup).toContain("Bonificação Mensal");
    expect(markup).not.toContain("Abono Final de Ano (Provisão)");
    expect(markup).toContain("Outros Benefícios");
    expect(markup).toContain("R$\u00a0500,00");
    // Abono foi transferido para Provisões; os sete benefícios somam 1.975.
    expect(markup).toContain("R$\u00a01.975,00");
  });
});
