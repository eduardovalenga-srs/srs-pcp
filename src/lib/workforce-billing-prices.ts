import type {
  WorkforceAllocationRoleBillingPriceRow,
} from "@/lib/types/database";
import { roundMoney, toNumber, todayIso } from "@/lib/workforce-costs";

export type WorkforceBillingPriceStatus = "VIGENTE" | "FUTURO" | "EXPIRADO" | "INATIVO";

export const WORKFORCE_BILLING_PRICE_STATUS_LABEL: Record<
  WorkforceBillingPriceStatus,
  string
> = {
  VIGENTE: "Vigente",
  FUTURO: "Futuro",
  EXPIRADO: "Expirado",
  INATIVO: "Inativo",
};

export function getWorkforceBillingPriceStatus(
  price: Pick<WorkforceAllocationRoleBillingPriceRow, "active" | "valid_from" | "valid_to">,
  referenceDate: string = todayIso(),
): WorkforceBillingPriceStatus {
  if (!price.active) return "INATIVO";
  if (price.valid_from > referenceDate) return "FUTURO";
  if (price.valid_to && price.valid_to < referenceDate) return "EXPIRADO";
  return "VIGENTE";
}

export function isWorkforceBillingPriceEffective(
  price: Pick<WorkforceAllocationRoleBillingPriceRow, "active" | "valid_from" | "valid_to">,
  referenceDate: string = todayIso(),
): boolean {
  return getWorkforceBillingPriceStatus(price, referenceDate) === "VIGENTE";
}

/**
 * Preço vigente de um cargo lógico (todos os níveis compartilham o preço)
 * em uma sub-obra. Se houver mais de um registro aplicável, prevalece o de
 * vigência mais recente e, depois, o atualizado por último.
 */
export function resolveEffectiveWorkforceBillingPrice(input: {
  roleIds: readonly string[];
  subworkId: string;
  prices: readonly WorkforceAllocationRoleBillingPriceRow[];
  referenceDate?: string;
}): WorkforceAllocationRoleBillingPriceRow | null {
  const roleIds = new Set(input.roleIds);
  const referenceDate = input.referenceDate ?? todayIso();
  const candidates = input.prices
    .filter(
      (price) =>
        roleIds.has(price.role_id) &&
        price.subwork_id === input.subworkId &&
        isWorkforceBillingPriceEffective(price, referenceDate),
    )
    .sort(
      (left, right) =>
        right.valid_from.localeCompare(left.valid_from) ||
        right.updated_at.localeCompare(left.updated_at) ||
        right.id.localeCompare(left.id),
    );
  return candidates[0] ?? null;
}

export function countAllocatedEmployeesForWorkforceRoleGroup(input: {
  roleIds: readonly string[];
  subworkId: string;
  assignments: readonly {
    employeeId: string;
    roleId: string | null;
    subworkId: string;
  }[];
}): number {
  const roleIds = new Set(input.roleIds);
  const employees = new Set<string>();
  for (const assignment of input.assignments) {
    if (
      assignment.subworkId === input.subworkId &&
      assignment.roleId &&
      roleIds.has(assignment.roleId)
    ) {
      employees.add(assignment.employeeId);
    }
  }
  return employees.size;
}

/**
 * Estimativa mensal de faturamento por hora:
 * preço/hora × horas mensais configuradas × funcionários alocados.
 */
export function calculateProjectedMonthlyBilling(input: {
  hourlyRate: number | string | null | undefined;
  hoursPerMonth: number;
  employeeCount: number;
}): number {
  const hourlyRate = toNumber(input.hourlyRate);
  const hours = Number.isFinite(input.hoursPerMonth) ? input.hoursPerMonth : 0;
  const employees = Number.isFinite(input.employeeCount) ? input.employeeCount : 0;
  if (hourlyRate <= 0 || hours <= 0 || employees <= 0) return 0;
  return roundMoney(hourlyRate * hours * employees);
}
