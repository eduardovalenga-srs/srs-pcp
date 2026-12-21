import { describe, expect, it } from "vitest";

import type {
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
  WorkforceRoleSubworkEpiOverrideRow,
  WorkforceRoleSubworkEpiRow,
} from "@/lib/types/database";
import { buildWorkforceCostDre } from "@/lib/workforce-cost-dre";
import { calculateRoleEpiMonthlyCosts } from "@/lib/workforce-epis";

const REFERENCE_DATE = "2026-12-03";

const epiA: WorkforceEpiRow = {
  id: "epi-a",
  name: "Luva",
  ca: "12345",
  estimated_value: 90,
  active: true,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  created_by: null,
  updated_by: null,
};

const epiB: WorkforceEpiRow = {
  ...epiA,
  id: "epi-b",
  name: "Óculos",
  ca: "54321",
  estimated_value: 120,
};

const defaultRoleEpi: WorkforceRoleEpiRow = {
  id: "default-epi",
  role_id: "role-1",
  epi_id: epiA.id,
  replacement_frequency: "MENSAL",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  created_by: null,
  updated_by: null,
};

function subworkEpi(
  epiId: string,
  frequency: WorkforceRoleSubworkEpiRow["replacement_frequency"],
): WorkforceRoleSubworkEpiRow {
  return {
    id: `${epiId}-${frequency}`,
    role_id: "role-1",
    subwork_id: "subwork-a",
    epi_id: epiId,
    replacement_frequency: frequency,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    created_by: null,
    updated_by: null,
  };
}

function override(subworkId = "subwork-a"): WorkforceRoleSubworkEpiOverrideRow {
  return {
    id: `override-${subworkId}`,
    role_id: "role-1",
    subwork_id: subworkId,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    created_by: null,
    updated_by: null,
  };
}

function work(id: string, name: string): WorkforceAllocationWorkRow {
  return {
    id,
    name,
    active: true,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    created_by: null,
    updated_by: null,
  };
}

function subwork(
  id: string,
  work_id: string,
  name: string,
): WorkforceAllocationSubworkRow {
  return { ...work(id, name), work_id };
}

function role(id: string, work_id: string): WorkforceAllocationRoleRow {
  return {
    id,
    work_id,
    subwork_id: null,
    name: "SERRALHEIRO",
    level: "I-A",
    description: null,
    base_salary: 1000,
    active: true,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    created_by: null,
    updated_by: null,
  };
}

describe("EPIs específicos por sub-obra", () => {
  it("calcula a lista específica apenas para o escopo sobrescrito", () => {
    const result = calculateRoleEpiMonthlyCosts({
      epis: [epiA, epiB],
      roleEpis: [defaultRoleEpi],
      subworkEpis: [subworkEpi(epiB.id, "SEMESTRAL")],
      subworkOverrides: [override()],
    });

    expect(result.costsByRole.get("role-1")).toBe(90);
    expect(result.costsByRoleSubwork.get("role-1::subwork-a")).toBe(20);
    expect(result.overriddenScopes.has("role-1::subwork-a")).toBe(true);
  });

  it("trata override vazio como lista efetiva vazia, sem herdar a padrão", () => {
    const result = calculateRoleEpiMonthlyCosts({
      epis: [epiA, epiB],
      roleEpis: [defaultRoleEpi],
      subworkEpis: [],
      subworkOverrides: [override()],
    });

    expect(result.overriddenScopes.has("role-1::subwork-a")).toBe(true);
    expect(result.costsByRoleSubwork.get("role-1::subwork-a")).toBeUndefined();
  });

  it("usa o custo específico da sub-obra do funcionário na DRE", () => {
    const result = buildWorkforceCostDre({
      works: [work("client", "Obra A")],
      subworks: [
        subwork("subwork-a", "client", "Sub-obra A"),
        subwork("subwork-b", "client", "Sub-obra B"),
      ],
      workforceRoles: [role("role-1", "client")],
      employees: [
        {
          id: "worker-a",
          name: "Funcionário A",
          workforce_assignment: {
            workId: "client",
            subworkId: "subwork-a",
            roleId: "role-1",
          },
        },
        {
          id: "worker-b",
          name: "Funcionário B",
          workforce_assignment: {
            workId: "client",
            subworkId: "subwork-b",
            roleId: "role-1",
          },
        },
      ],
      remunerations: [],
      taxTables: [],
      taxTableItems: [],
      taxAssignments: [],
      benefitTables: [],
      benefitAssignments: [],
      epis: [epiA, epiB],
      roleEpis: [defaultRoleEpi],
      subworkEpis: [subworkEpi(epiB.id, "SEMESTRAL")],
      subworkOverrides: [override()],
      referenceDate: REFERENCE_DATE,
    });

    const rowA = result.rows.find((row) => row.subworkId === "subwork-a");
    const rowB = result.rows.find((row) => row.subworkId === "subwork-b");
    expect(rowA?.epi).toBe(20);
    expect(rowA?.employees[0]).toMatchObject({ epi: 20, total: 20 });
    expect(rowB?.epi).toBe(90);
    expect(rowB?.employees[0]).toMatchObject({ epi: 90, total: 90 });
    expect(result.totals.epi).toBe(110);
  });
});
