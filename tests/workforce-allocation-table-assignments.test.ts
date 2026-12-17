import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/lib/actions/workforce-allocation.actions", () => ({
  saveWorkforceAllocationTableAssignmentsAction: vi.fn(),
}));

import { WorkforceAllocationTableAssignmentsManager } from "@/components/rh/WorkforceAllocationTableAssignmentsManager";
import type { WorkforceAllocationCostLinks } from "@/lib/types/workforce-cost";

const links: WorkforceAllocationCostLinks = {
  works: [{
    id: "00000000-0000-4000-8000-000000000001",
    name: "Obra nova",
    active: true,
    sort_order: 0,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
    created_by: null,
    updated_by: null,
  }],
  subworks: [{
    id: "00000000-0000-4000-8000-000000000002",
    work_id: "00000000-0000-4000-8000-000000000001",
    name: "Sub-obra nova",
    active: true,
    sort_order: 0,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
    created_by: null,
    updated_by: null,
  }],
  taxAssignments: [{
    id: "00000000-0000-4000-8000-000000000003",
    work_id: "00000000-0000-4000-8000-000000000001",
    subwork_id: "00000000-0000-4000-8000-000000000002",
    tax_table_id: "00000000-0000-4000-8000-000000000004",
    valid_from: "2026-01-01",
    valid_to: null,
    updated_at: "2026-01-01",
    updated_by: null,
  }],
  benefitAssignments: [],
};

describe("WorkforceAllocationTableAssignmentsManager", () => {
  it("lista sub-obras novas e informa quando outra tabela do mesmo tipo está vinculada", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceAllocationTableAssignmentsManager, {
        tableKind: "ENCARGOS",
        tableId: "00000000-0000-4000-8000-000000000005",
        tableName: "Encargos atuais",
        tableActive: true,
        links,
        taxTables: [{
          id: "00000000-0000-4000-8000-000000000004",
          table_kind: "ENCARGOS",
          name: "Encargos antigos",
          description: null,
          active: true,
          created_at: "2026-01-01",
          updated_at: "2026-01-01",
          created_by: null,
          updated_by: null,
        }, {
          id: "00000000-0000-4000-8000-000000000005",
          table_kind: "ENCARGOS",
          name: "Encargos atuais",
          description: null,
          active: true,
          created_at: "2026-01-01",
          updated_at: "2026-01-01",
          created_by: null,
          updated_by: null,
        }],
        benefitTables: [],
        canManage: true,
      }),
    );

    expect(markup).toContain("Estrutura Atual — sub-obras vinculadas");
    expect(markup).toContain("Obra nova");
    expect(markup).toContain("Sub-obra nova");
    expect(markup).toContain("Atualmente: Encargos antigos; será substituída");
  });
});
