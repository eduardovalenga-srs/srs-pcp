import type {
  WorkforceEpiFrequencyValue,
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
} from "@/lib/types/database";

export const WORKFORCE_EPI_FREQUENCY_LABEL: Record<WorkforceEpiFrequencyValue, string> = {
  DIARIA: "Diária",
  SEMANAL: "Semanal",
  MENSAL: "Mensal",
  TRIMESTRAL: "Trimestral",
  SEMESTRAL: "Semestral",
};

/** Unidades de troca esperadas em um mês médio (30 dias e 52 semanas/ano). */
export const WORKFORCE_EPI_MONTHLY_REPLACEMENTS: Record<WorkforceEpiFrequencyValue, number> = {
  DIARIA: 30,
  SEMANAL: 52 / 12,
  MENSAL: 1,
  TRIMESTRAL: 1 / 3,
  SEMESTRAL: 1 / 6,
};

export function calculateEpiMonthlyUnitCost(
  estimatedValue: number | string | null | undefined,
  frequency: WorkforceEpiFrequencyValue,
): number | null {
  if (estimatedValue === null || estimatedValue === undefined || estimatedValue === "") return null;
  const value = Number(estimatedValue);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * WORKFORCE_EPI_MONTHLY_REPLACEMENTS[frequency] * 100) / 100;
}

export function calculateRoleEpiMonthlyCosts(input: {
  epis: readonly WorkforceEpiRow[];
  roleEpis: readonly WorkforceRoleEpiRow[];
}): {
  costsByRole: Map<string, number>;
  unpricedByRole: Map<string, number>;
  unpricedAssignments: number;
} {
  const activeEpisById = new Map(
    input.epis.filter((epi) => epi.active).map((epi) => [epi.id, epi]),
  );
  const costsByRole = new Map<string, number>();
  const unpricedByRole = new Map<string, number>();
  let unpricedAssignments = 0;

  for (const assignment of input.roleEpis) {
    const epi = activeEpisById.get(assignment.epi_id);
    if (!epi) continue;
    const monthlyCost = calculateEpiMonthlyUnitCost(
      epi.estimated_value,
      assignment.replacement_frequency,
    );
    if (monthlyCost === null) {
      unpricedAssignments += 1;
      unpricedByRole.set(
        assignment.role_id,
        (unpricedByRole.get(assignment.role_id) ?? 0) + 1,
      );
      continue;
    }
    costsByRole.set(
      assignment.role_id,
      Math.round(((costsByRole.get(assignment.role_id) ?? 0) + monthlyCost) * 100) / 100,
    );
  }
  return { costsByRole, unpricedByRole, unpricedAssignments };
}
