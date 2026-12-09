import { describe, expect, it } from "vitest";

import type { WorkforceEpiRow, WorkforceRoleEpiRow } from "@/lib/types/database";
import {
  calculateEpiMonthlyUnitCost,
  calculateRoleEpiMonthlyCosts,
  WORKFORCE_EPI_MONTHLY_REPLACEMENTS,
} from "@/lib/workforce-epis";

const baseEpi: WorkforceEpiRow = {
  id: "epi-1",
  name: "Protetor auricular",
  ca: "49710",
  estimated_value: 15,
  active: true,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  created_by: null,
  updated_by: null,
};

function roleEpi(
  epiId: string,
  frequency: WorkforceRoleEpiRow["replacement_frequency"],
): WorkforceRoleEpiRow {
  return {
    id: `${epiId}-${frequency}`,
    role_id: "role-1",
    epi_id: epiId,
    replacement_frequency: frequency,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    created_by: null,
    updated_by: null,
  };
}

describe("custos de EPIs por cargo", () => {
  it("converte cada frequência em custo mensal esperado", () => {
    expect(WORKFORCE_EPI_MONTHLY_REPLACEMENTS).toEqual({
      DIARIA: 30,
      SEMANAL: 52 / 12,
      MENSAL: 1,
      TRIMESTRAL: 1 / 3,
      SEMESTRAL: 1 / 6,
    });
    expect(calculateEpiMonthlyUnitCost(90, "TRIMESTRAL")).toBe(30);
    expect(calculateEpiMonthlyUnitCost(12, "SEMANAL")).toBe(52);
    expect(calculateEpiMonthlyUnitCost(null, "MENSAL")).toBeNull();
  });

  it("soma apenas EPIs ativos com preço e conta os preços pendentes por cargo", () => {
    const result = calculateRoleEpiMonthlyCosts({
      epis: [
        { ...baseEpi, estimated_value: 90 },
        { ...baseEpi, id: "epi-2", estimated_value: null },
        { ...baseEpi, id: "epi-inactive", active: false, estimated_value: 500 },
      ],
      roleEpis: [
        roleEpi("epi-1", "TRIMESTRAL"),
        roleEpi("epi-2", "MENSAL"),
        roleEpi("epi-inactive", "MENSAL"),
      ],
    });

    expect(result.costsByRole.get("role-1")).toBe(30);
    expect(result.unpricedByRole.get("role-1")).toBe(1);
    expect(result.unpricedAssignments).toBe(1);
  });
});
