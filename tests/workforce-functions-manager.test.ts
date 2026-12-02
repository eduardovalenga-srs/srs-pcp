import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/lib/actions/workforce-cost.actions", () => ({
  createWorkforceFunctionAction: vi.fn(),
  createWorkforceFunctionLevelAction: vi.fn(),
  saveWorkforceCostSettingsAction: vi.fn(),
  seedReferenceCostItemsAction: vi.fn(),
  setWorkforceFunctionLevelActiveAction: vi.fn(),
  updateWorkforceFunctionAction: vi.fn(),
  updateWorkforceFunctionLevelAction: vi.fn(),
}));

import { WorkforceFunctionsManager } from "@/components/rh/WorkforceFunctionsManager";

describe("WorkforceFunctionsManager", () => {
  it("agrupa níveis e salários dentro da função selecionada", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceFunctionsManager, {
        canManage: true,
        data: {
          clients: [{
            id: "client-1",
            name: "Brafer",
            active: true,
            locations: [],
          }],
          functions: [{
            id: "function-1",
            client_id: "client-1",
            client_name: "Brafer",
            name: "Soldador",
            description: "Serviços de solda",
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
            created_by: null,
            updated_by: null,
          }],
          roles: [
            {
              id: "level-1",
              function_id: "function-1",
              client_id: "client-1",
              client_name: "Brafer",
              name: "Soldador",
              function_name: "Soldador",
              function_description: "Serviços de solda",
              description: null,
              level: "Júnior",
              base_salary: 2500,
              allocation_location_id: null,
              location_name: null,
              active: true,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
              created_by: null,
              updated_by: null,
            },
            {
              id: "level-2",
              function_id: "function-1",
              client_id: "client-1",
              client_name: "Brafer",
              name: "Soldador",
              function_name: "Soldador",
              function_description: "Serviços de solda",
              description: null,
              level: "Sênior",
              base_salary: 4000,
              allocation_location_id: null,
              location_name: null,
              active: true,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
              created_by: null,
              updated_by: null,
            },
          ],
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

    expect(markup).toContain("Funções disponíveis — simulação em Brafer");
    expect(markup).toContain("Soldador");
    expect(markup).toContain("Júnior");
    expect(markup).toContain("Sênior");
    expect(markup).toContain("Adicionar nível");
    expect(markup).toContain("Nível I — salário-base mensal");
    expect(markup).toContain("Nível II — salário-base mensal");
    expect(markup).toContain("Nível III — salário-base mensal");
    expect(markup).toContain("Nível IV — salário-base mensal");
    expect(markup).not.toContain("functionDescription");
    expect(markup).toContain("R$\u00a02.500,00");
    expect(markup).toContain("R$\u00a04.000,00");
  });
});
