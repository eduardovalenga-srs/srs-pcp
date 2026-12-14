import type { WorkforceAllocationRoleRow } from "@/lib/types/database";
import {
  normalizeWorkforceRoleName,
  WORKFORCE_ROLE_BASE_LEVEL,
} from "@/lib/types/workforce-allocation";
import type { EmployeeRemunerationSummary } from "@/lib/types/employee";

export type WorkforceSalaryFallback = {
  amount: number;
  fallbackRoleName: string | null;
  fallbackUnavailable: boolean;
};

/**
 * Substitui apenas remuneração importada igual a zero pelo nível I-A do
 * mesmo cargo/obra. O valor importado continua preservado no banco.
 */
export function resolveWorkforceSalaryFallback(input: {
  amount: number;
  basis: string | null | undefined;
  effectiveDate: string | null | undefined;
  referenceDate: string;
  roleId: string | null | undefined;
  roles: readonly WorkforceAllocationRoleRow[];
}): WorkforceSalaryFallback {
  const unchanged = {
    amount: input.amount,
    fallbackRoleName: null,
    fallbackUnavailable: false,
  };
  if (
    input.amount !== 0 ||
    !input.basis?.trim() ||
    (input.effectiveDate && input.effectiveDate > input.referenceDate)
  ) {
    return unchanged;
  }
  if (!input.roleId) {
    return { ...unchanged, fallbackUnavailable: true };
  }

  const assignedRole = input.roles.find((role) => role.id === input.roleId);
  if (!assignedRole) return { ...unchanged, fallbackUnavailable: true };

  const normalizedName = normalizeWorkforceRoleName(assignedRole.name);
  const baseRole = input.roles.find(
    (role) =>
      role.work_id === assignedRole.work_id &&
      normalizeWorkforceRoleName(role.name) === normalizedName &&
      role.level.trim().toUpperCase() === WORKFORCE_ROLE_BASE_LEVEL,
  );
  const baseSalary = Number(baseRole?.base_salary);
  if (!baseRole || !Number.isFinite(baseSalary) || baseSalary <= 0) {
    return { ...unchanged, fallbackUnavailable: true };
  }

  return {
    amount: baseSalary,
    fallbackRoleName: baseRole.name,
    fallbackUnavailable: false,
  };
}

export function withWorkforceSalaryFallbacks(
  remunerations: readonly EmployeeRemunerationSummary[],
  assignments: readonly { employeeId: string; roleId: string | null }[],
  roles: readonly WorkforceAllocationRoleRow[],
  referenceDate: string,
): EmployeeRemunerationSummary[] {
  const roleIdByEmployee = new Map(
    assignments.map((assignment) => [assignment.employeeId, assignment.roleId]),
  );

  return remunerations.map((remuneration) => {
    const fallback = resolveWorkforceSalaryFallback({
      amount: remuneration.amount,
      basis: remuneration.basis,
      effectiveDate: remuneration.effective_date,
      referenceDate,
      roleId: roleIdByEmployee.get(remuneration.employee_id),
      roles,
    });
    return fallback.fallbackRoleName || fallback.fallbackUnavailable
      ? {
          ...remuneration,
          ...(fallback.fallbackRoleName ? { amount: fallback.amount } : {}),
          fallbackRoleName: fallback.fallbackRoleName,
          fallbackUnavailable: fallback.fallbackUnavailable,
        }
      : remuneration;
  });
}
