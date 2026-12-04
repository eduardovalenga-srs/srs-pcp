import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/lib/actions/workforce-cost.actions", () => ({
  createCostClientAction: vi.fn(),
  setCostClientActiveAction: vi.fn(),
  updateCostClientAction: vi.fn(),
}));

import { WorkforceClientsManager } from "@/components/rh/WorkforceClientsManager";

describe("WorkforceClientsManager", () => {
  it("oferece uma única ação de edição e alerta sobre sub-obras sem configuração", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceClientsManager, {
        canManage: true,
        canCreate: false,
        canManageCosts: true,
        canViewCosts: true,
        data: {
          clients: [{
            id: "obra-1",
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
          taxTables: [],
          taxTableItems: [],
          taxAssignments: [],
          benefitTables: [],
          benefitAssignments: [],
          settings: [],
          hoursByClient: {},
        },
      }),
    );

    expect(markup).toContain("Obra A");
    expect(markup).toContain("Editar");
    expect(markup).not.toContain("Renomear");
    expect(markup).not.toContain("Editar tabelas");
    expect(markup).toContain("0 de 1 sub-obra(s) com Encargos, Provisões e Benefícios");
    expect(markup).toContain("Configure as tabelas nas sub-obras para calcular os custos.");
  });
});
