import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/lib/actions/workforce-cost.actions", () => ({
  createWorkLocationAction: vi.fn(),
  saveWorkforceLocationCostTablesAction: vi.fn(),
  setWorkLocationActiveAction: vi.fn(),
  updateWorkLocationAction: vi.fn(),
}));

import { WorkforceLocationsManager } from "@/components/rh/WorkforceLocationsManager";

const baseData = {
  clients: [{
    id: "client-1",
    name: "Obra A",
    active: true,
    locations: [{
      id: "location-1",
      name: "Sub-obra A",
      active: true,
      location_leader: null,
      location_supervisor: null,
    }],
  }],
  functions: [],
  roles: [],
  items: [],
  taxTables: [{
    id: "tax-table-1",
    table_kind: "ENCARGOS" as const,
    name: "Encargos padrão",
    description: null,
    active: true,
    assigned_location_ids: ["location-1"],
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
    created_by: null,
    updated_by: null,
  }, {
    id: "provision-table-1",
    table_kind: "PROVISOES" as const,
    name: "Provisões padrão",
    description: null,
    active: true,
    assigned_location_ids: ["location-1"],
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
    created_by: null,
    updated_by: null,
  }],
  taxTableItems: [],
  taxAssignments: [{
    id: "tax-assignment-1",
    client_id: "client-1",
    location_id: "location-1",
    tax_table_id: "tax-table-1",
    valid_from: "2026-01-01",
    valid_to: null,
    updated_at: "2026-01-01",
    updated_by: null,
  }, {
    id: "provision-assignment-1",
    client_id: "client-1",
    location_id: "location-1",
    tax_table_id: "provision-table-1",
    valid_from: "2026-01-01",
    valid_to: null,
    updated_at: "2026-01-01",
    updated_by: null,
  }],
  benefitTables: [{
    id: "benefit-table-1",
    code: "AUTO-000001",
    name: "Benefícios padrão",
    description: null,
    vale_alimentacao: 0,
    vale_refeicao: 0,
    vale_transporte: 0,
    plano_saude: 0,
    seguro_vida: 0,
    bonificacao: 0,
    outros_beneficios: 0,
    active: true,
    assigned_location_ids: ["location-1"],
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
    created_by: null,
    updated_by: null,
  }],
  benefitAssignments: [{
    id: "benefit-assignment-1",
    client_id: "client-1",
    location_id: "location-1",
    benefit_table_id: "benefit-table-1",
    valid_from: "2026-01-01",
    valid_to: null,
    updated_at: "2026-01-01",
    updated_by: null,
  }],
  settings: [],
  hoursByClient: {},
};

describe("WorkforceLocationsManager", () => {
    it("mostra a configuração de Encargos, Provisões e Benefícios de cada sub-obra", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceLocationsManager, {
        canManage: true,
        canManageCosts: true,
        data: baseData,
      }),
    );

    expect(markup).toContain("Sub-obras de Obra A");
    expect(markup).toContain("Sub-obra A");
    expect(markup).toContain("Encargos: Encargos padrão");
    expect(markup).toContain("Provisões: Provisões padrão");
    expect(markup).toContain("Benefícios: Benefícios padrão");
    expect(markup).toContain("Tabelas de custo");
  });

  it("sinaliza sub-obras ainda sem tabelas de custo", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceLocationsManager, {
        canManage: true,
        canManageCosts: true,
        data: {
          ...baseData,
          taxAssignments: [],
          benefitAssignments: [],
        },
      }),
    );

    expect(markup).toContain("Encargos: não configurada");
    expect(markup).toContain("Provisões: não configurada");
    expect(markup).toContain("Benefícios: não configurada");
  });
});
