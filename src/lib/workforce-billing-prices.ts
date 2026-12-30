import type {
  CostItemRow,
  WorkforceAllocationRoleRow,
  WorkforceAllocationRoleBillingPriceRow,
  WorkforceAllocationRoleSubworkSalaryRow,
  WorkforceAllocationSubworkRow,
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
} from "@/lib/types/database";
import {
  calculateRoleCost,
  resolveRoleCostItems,
  roundMoney,
  toNumber,
  todayIso,
  type WorkforceCostItem,
} from "@/lib/workforce-costs";
import { calculateRoleEpiMonthlyCosts } from "@/lib/workforce-epis";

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

export const DEFAULT_WORKFORCE_BILLING_MARKUP_PERCENT = 11.11;

/**
 * Acrescenta o markup informado (em pontos percentuais) sobre o custo-hora,
 * arredondando o preço de venda em centavos. O padrão preserva os 11,11%
 * históricos do cadastro de preços.
 */
export function calculateSuggestedWorkforceBillingRate(
  hourlyCost: number,
  markupPercent: number = DEFAULT_WORKFORCE_BILLING_MARKUP_PERCENT,
): number | null {
  if (
    !Number.isFinite(hourlyCost) ||
    hourlyCost < 0 ||
    !Number.isFinite(markupPercent) ||
    markupPercent < 0
  ) {
    return null;
  }
  return roundMoney(hourlyCost * (1 + markupPercent / 100));
}

export type WorkforceHourlySalesScenario = {
  costPerHour: number;
  suggestedRate: number | null;
};

/** Projeta custo-hora e venda sugerida nos dois cenários de jornada da planilha. */
export function calculateWorkforceHourlySalesScenarios(
  monthlyCost: number,
  markupPercent: number = DEFAULT_WORKFORCE_BILLING_MARKUP_PERCENT,
): { hours160: WorkforceHourlySalesScenario; hours180: WorkforceHourlySalesScenario } | null {
  if (!Number.isFinite(monthlyCost) || monthlyCost < 0) return null;
  const scenario = (hours: number): WorkforceHourlySalesScenario => {
    const costPerHour = roundMoney(monthlyCost / hours);
    return {
      costPerHour,
      suggestedRate: calculateSuggestedWorkforceBillingRate(costPerHour, markupPercent),
    };
  };
  return {
    hours160: scenario(160),
    hours180: scenario(180),
  };
}

export function workforceRoleSubworkCostKey(roleId: string, subworkId: string): string {
  return `${roleId}::${subworkId}`;
}

export type WorkforceRoleSubworkCostSuggestion = {
  roleId: string;
  subworkId: string;
  baseSalary: number;
  charges: number;
  benefits: number;
  otherExpenses: number;
  epiCost: number;
  /** Rateio médio por funcionário alocado no nível/sub-obra (DRE de despesas gerais). */
  rateioCost: number;
  monthlyCost: number;
  hourlyCost: number;
  hoursPerMonth: number;
  epiIncomplete: boolean;
  epiDataAvailable: boolean;
  rateioDataAvailable: boolean;
};

/** Calcula o custo mensal/hora usando itens efetivos, EPIs globais e rateio do cargo. */
export function buildWorkforceRoleSubworkCostSuggestions(input: {
  roles: readonly WorkforceAllocationRoleRow[];
  subworks: readonly WorkforceAllocationSubworkRow[];
  items: readonly (CostItemRow | WorkforceCostItem)[];
  hoursByWork: Readonly<Record<string, number>>;
  epis: readonly WorkforceEpiRow[];
  roleEpis: readonly WorkforceRoleEpiRow[];
  subworkSalaries?: readonly WorkforceAllocationRoleSubworkSalaryRow[];
  epiDataAvailable?: boolean;
  rateioByRoleSubwork?: ReadonlyMap<string, number>;
  rateioDataAvailable?: boolean;
}): Map<string, WorkforceRoleSubworkCostSuggestion> {
  const epiCosts = calculateRoleEpiMonthlyCosts({
    epis: input.epis,
    roleEpis: input.roleEpis,
    roles: input.roles,
  });
  const result = new Map<string, WorkforceRoleSubworkCostSuggestion>();
  const salaryByRoleSubwork = new Map(
    (input.subworkSalaries ?? []).map((salary) => [
      workforceRoleSubworkCostKey(salary.role_id, salary.subwork_id),
      salary.base_salary,
    ]),
  );

  for (const role of input.roles) {
    if (role.base_salary === null || role.base_salary === undefined) continue;
    for (const subwork of input.subworks) {
      if (
        !subwork.active ||
        subwork.work_id !== role.work_id ||
        (role.subwork_id !== null && role.subwork_id !== subwork.id)
      ) {
        continue;
      }

      const hoursPerMonth = input.hoursByWork[role.work_id] ?? 160;
      const scopedRole = {
        id: role.id,
        work_id: role.work_id,
        subwork_id: subwork.id,
      };
      const cost = calculateRoleCost({
        role: {
          ...role,
          base_salary:
            salaryByRoleSubwork.get(workforceRoleSubworkCostKey(role.id, subwork.id)) ??
            role.base_salary,
        },
        items: resolveRoleCostItems(scopedRole, input.items as readonly WorkforceCostItem[]),
        hoursPerMonth,
      });
      const epi = epiCosts.costsByRole.get(role.id) ?? 0;
      const key = workforceRoleSubworkCostKey(role.id, subwork.id);
      const rateio = roundMoney(input.rateioByRoleSubwork?.get(key) ?? 0);
      const monthlyCost = roundMoney(cost.monthlyTotal + epi + rateio);
      const totalHours = hoursPerMonth > 0 ? hoursPerMonth : 160;
      result.set(key, {
        roleId: role.id,
        subworkId: subwork.id,
        baseSalary: cost.baseSalary,
        charges: cost.charges,
        benefits: cost.benefits,
        otherExpenses: cost.otherExpenses,
        epiCost: roundMoney(epi),
        rateioCost: rateio,
        monthlyCost,
        hourlyCost: roundMoney(monthlyCost / totalHours),
        hoursPerMonth: totalHours,
        epiIncomplete:
          Boolean(epiCosts.unpricedByRole.get(role.id)) || !(input.epiDataAvailable ?? true),
        epiDataAvailable: input.epiDataAvailable ?? true,
        rateioDataAvailable: input.rateioDataAvailable ?? Boolean(input.rateioByRoleSubwork),
      });
    }
  }
  return result;
}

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
