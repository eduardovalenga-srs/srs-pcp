import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/lib/actions/workforce-cost.actions", () => ({
  deleteWorkforceTaxTableItemAction: vi.fn(),
  saveWorkforceTaxTableAction: vi.fn(),
  saveWorkforceTaxTableLocationsAction: vi.fn(),
  saveWorkforceTaxTableItemAction: vi.fn(),
  setWorkforceTaxTableActiveAction: vi.fn(),
  setWorkforceTaxTableItemActiveAction: vi.fn(),
}));

import { WorkforceTaxTablesManager } from "@/components/rh/WorkforceTaxTablesManager";

describe("WorkforceTaxTablesManager", () => {
  it("mostra as tabelas cadastradas e suas alíquotas em colunas", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceTaxTablesManager, {
        canManage: false,
        data: {
          clients: [{
            id: "client-1",
            name: "Cliente A",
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
            name: "Encargos padrão",
            description: null,
            active: true,
            assigned_location_ids: ["location-1"],
            created_at: "2026-01-01",
            updated_at: "2026-01-01",
            created_by: null,
            updated_by: null,
          }],
          taxTableItems: [{
            id: "tax-cpp",
            tax_table_id: "tax-table-1",
            code: "CPP",
            name: "INSS Patronal (CPP)",
            description: null,
            value_type: "PERCENTUAL",
            value: 20,
            base_groups: [],
            calc_group: "CONTRIBUICAO_PATRONAL",
            valid_from: "2026-01-01",
            valid_to: null,
            active: true,
            created_at: "2026-01-01",
            updated_at: "2026-01-01",
            created_by: null,
            updated_by: null,
          }],
          taxAssignments: [{
            id: "assignment-1",
            client_id: "client-1",
            location_id: "location-1",
            tax_table_id: "tax-table-1",
            valid_from: "2026-01-01",
            valid_to: null,
            updated_at: "2026-01-01",
            updated_by: null,
          }],
          benefitTables: [],
          benefitAssignments: [],
          settings: [],
          hoursByClient: {},
        },
      }),
    );

    expect(markup).toContain("Tabelas tributárias cadastradas");
    expect(markup).toContain("INSS Patronal (CPP)");
    expect(markup).toContain("RAT / GILRAT Ajustado (FAP)");
    expect(markup).toContain("Multa Rescisória 40% FGTS");
    expect(markup).toContain("Encargos padrão");
    expect(markup).toContain("20,00%");
  });
});
