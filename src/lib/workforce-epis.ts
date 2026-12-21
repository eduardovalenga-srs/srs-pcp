import type {
  WorkforceEpiFrequencyValue,
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
  WorkforceRoleSubworkEpiOverrideRow,
  WorkforceRoleSubworkEpiRow,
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

export function workforceRoleSubworkKey(roleId: string, subworkId: string): string {
  return `${roleId}::${subworkId}`;
}

export function hasWorkforceRoleSubworkEpiOverride(
  overrides: readonly WorkforceRoleSubworkEpiOverrideRow[],
  roleId: string,
  subworkId: string,
): boolean {
  return overrides.some(
    (override) => override.role_id === roleId && override.subwork_id === subworkId,
  );
}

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
  subworkEpis?: readonly WorkforceRoleSubworkEpiRow[];
  subworkOverrides?: readonly WorkforceRoleSubworkEpiOverrideRow[];
}): {
  costsByRole: Map<string, number>;
  unpricedByRole: Map<string, number>;
  costsByRoleSubwork: Map<string, number>;
  unpricedByRoleSubwork: Map<string, number>;
  overriddenScopes: Set<string>;
  unpricedAssignments: number;
} {
  const activeEpisById = new Map(
    input.epis.filter((epi) => epi.active).map((epi) => [epi.id, epi]),
  );
  const costsByRole = new Map<string, number>();
  const unpricedByRole = new Map<string, number>();
  const costsByRoleSubwork = new Map<string, number>();
  const unpricedByRoleSubwork = new Map<string, number>();
  const overriddenScopes = new Set<string>();
  let unpricedAssignments = 0;

  function addAssignment(
    costs: Map<string, number>,
    unpriced: Map<string, number>,
    key: string,
    assignment: Pick<
      WorkforceRoleEpiRow | WorkforceRoleSubworkEpiRow,
      "epi_id" | "replacement_frequency"
    >,
  ) {
    const epi = activeEpisById.get(assignment.epi_id);
    if (!epi) return;
    const monthlyCost = calculateEpiMonthlyUnitCost(
      epi.estimated_value,
      assignment.replacement_frequency,
    );
    if (monthlyCost === null) {
      unpricedAssignments += 1;
      unpriced.set(key, (unpriced.get(key) ?? 0) + 1);
      return;
    }
    costs.set(key, Math.round(((costs.get(key) ?? 0) + monthlyCost) * 100) / 100);
  }

  for (const assignment of input.roleEpis) {
    addAssignment(costsByRole, unpricedByRole, assignment.role_id, assignment);
  }

  for (const override of input.subworkOverrides ?? []) {
    overriddenScopes.add(workforceRoleSubworkKey(override.role_id, override.subwork_id));
  }

  for (const assignment of input.subworkEpis ?? []) {
    const key = workforceRoleSubworkKey(assignment.role_id, assignment.subwork_id);
    if (!overriddenScopes.has(key)) continue;
    addAssignment(costsByRoleSubwork, unpricedByRoleSubwork, key, assignment);
  }

  return {
    costsByRole,
    unpricedByRole,
    costsByRoleSubwork,
    unpricedByRoleSubwork,
    overriddenScopes,
    unpricedAssignments,
  };
}
