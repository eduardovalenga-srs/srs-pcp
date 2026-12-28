import type {
  WorkforceEpiFrequencyValue,
  WorkforceEpiRow,
  WorkforceAllocationRoleRow,
  WorkforceRoleEpiRow,
} from "@/lib/types/database";
import { normalizeWorkforceRoleName } from "@/lib/types/workforce-allocation";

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
  roles?: readonly WorkforceAllocationRoleRow[];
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
  const rolesById = new Map((input.roles ?? []).map((role) => [role.id, role]));

  function addAssignment(
    costs: Map<string, number>,
    unpriced: Map<string, number>,
    key: string,
    assignment: Pick<WorkforceRoleEpiRow, "epi_id" | "replacement_frequency">,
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

  if (rolesById.size === 0) {
    for (const assignment of input.roleEpis) {
      addAssignment(costsByRole, unpricedByRole, assignment.role_id, assignment);
    }
  } else {
    const roleIdsByName = new Map<string, string[]>();
    for (const role of input.roles ?? []) {
      const key = normalizeWorkforceRoleName(role.name);
      if (!key) continue;
      const ids = roleIdsByName.get(key) ?? [];
      ids.push(role.id);
      roleIdsByName.set(key, ids);
    }

    const assignmentsByName = new Map<
      string,
      Map<string, WorkforceRoleEpiRow>
    >();
    for (const assignment of input.roleEpis) {
      const role = rolesById.get(assignment.role_id);
      if (!role) {
        // Keep compatibility with callers whose EPI links have no role row.
        addAssignment(costsByRole, unpricedByRole, assignment.role_id, assignment);
        continue;
      }

      const roleName = normalizeWorkforceRoleName(role.name);
      if (!roleName) continue;
      const assignmentsByEpi =
        assignmentsByName.get(roleName) ?? new Map<string, WorkforceRoleEpiRow>();
      const existing = assignmentsByEpi.get(assignment.epi_id);
      const currentMonthlyFactor = existing
        ? WORKFORCE_EPI_MONTHLY_REPLACEMENTS[existing.replacement_frequency]
        : Number.POSITIVE_INFINITY;
      const candidateMonthlyFactor =
        WORKFORCE_EPI_MONTHLY_REPLACEMENTS[assignment.replacement_frequency];

      // Replicated role/level rows represent one global assignment. Collapse
      // duplicates by EPI and use the least frequent interval if old rows
      // disagree, matching the global-list migration's conflict rule.
      if (candidateMonthlyFactor < currentMonthlyFactor) {
        assignmentsByEpi.set(assignment.epi_id, assignment);
      }
      assignmentsByName.set(roleName, assignmentsByEpi);
    }

    for (const [roleName, assignmentsByEpi] of assignmentsByName) {
      const groupCosts = new Map<string, number>();
      const groupUnpriced = new Map<string, number>();
      for (const assignment of assignmentsByEpi.values()) {
        addAssignment(groupCosts, groupUnpriced, roleName, assignment);
      }

      for (const roleId of roleIdsByName.get(roleName) ?? []) {
        const cost = groupCosts.get(roleName);
        const unpriced = groupUnpriced.get(roleName);
        if (cost !== undefined) costsByRole.set(roleId, cost);
        if (unpriced !== undefined) unpricedByRole.set(roleId, unpriced);
      }
    }
  }

  return {
    costsByRole,
    unpricedByRole,
    unpricedAssignments,
  };
}
