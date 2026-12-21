import type {
  EmployeeRemunerationRow,
  WorkforceAllocationBenefitAssignmentRow,
  WorkforceBenefitTableRow,
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
  WorkforceAllocationTaxAssignmentRow,
  WorkforceTaxTableItemRow,
  WorkforceTaxTableRow,
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
  WorkforceRoleSubworkEpiOverrideRow,
  WorkforceRoleSubworkEpiRow,
} from "@/lib/types/database";
import {
  calculateRoleCost,
  resolveEffectiveTaxTableItems,
  roundMoney,
  sumBenefitTableValues,
  toNumber,
} from "@/lib/workforce-costs";
import {
  calculateRoleEpiMonthlyCosts,
  workforceRoleSubworkKey,
} from "@/lib/workforce-epis";
import { resolveWorkforceSalaryFallback } from "@/lib/workforce-salary-fallback";
import {
  normalizeWorkforceRoleName,
  type WorkforceRoleLevel,
} from "@/lib/types/workforce-allocation";

export const DEFAULT_ADMINISTRATIVE_ALLOCATION = 140_000;

/** Nível usado como referência salarial quando a tela não informa outro. */
export const DEFAULT_ROLE_SALARY_LEVEL: WorkforceRoleLevel = "II-A";

type DREEmployee = {
  id: string;
  name: string;
  registered_function?: string | null;
  workforce_assignment: {
    workId: string;
    subworkId: string;
    roleId?: string | null;
  } | null;
};

type Remuneration = Pick<
  EmployeeRemunerationRow,
  "employee_id" | "amount" | "basis" | "effective_date"
>;

export type WorkforceCostSalaryBasis = "PAYROLL" | "ROLE";

export type WorkforceCostDreEmployee = {
  id: string;
  name: string;
  registeredFunction: string | null;
  roleName: string | null;
  roleLevel: string | null;
  salary: number | null;
  sourceAmount: number | null;
  basis: string | null;
  fallbackRoleName: string | null;
  fallbackUnavailable: boolean;
  charges: number | null;
  provisions: number | null;
  benefits: number | null;
  epi: number;
  epiIncomplete: boolean;
  administrativeAllocation: number;
  total: number;
  totalIncomplete: boolean;
};

export type WorkforceCostDreRow = {
  workId: string;
  workName: string;
  subworkId: string;
  subworkName: string;
  employees: WorkforceCostDreEmployee[];
  employeeCount: number;
  missingSalaryCount: number;
  payroll: number;
  chargeTableName: string | null;
  chargeRatePercent: number | null;
  charges: number | null;
  provisionTableName: string | null;
  provisionRatePercent: number | null;
  provisionFixedPerEmployee: number | null;
  provisions: number | null;
  provisionsIncomplete: boolean;
  benefitTableName: string | null;
  benefitsPerEmployee: number | null;
  benefits: number | null;
  total: number;
  totalIncomplete: boolean;
  /** Estimativa mensal por funcionário vinculado a um cargo com EPIs. */
  epi: number;
  epiIncomplete: boolean;
  rent: null;
  services: null;
  administrativeAllocation: number;
};

export type WorkforceCostDreTotals = {
  employeeCount: number;
  missingSalaryCount: number;
  payroll: number;
  charges: number;
  chargesIncomplete: boolean;
  provisions: number;
  provisionsIncomplete: boolean;
  benefits: number;
  benefitsIncomplete: boolean;
  total: number;
  totalIncomplete: boolean;
  epi: number;
  epiIncomplete: boolean;
  rent: null;
  services: null;
  administrativeAllocation: number;
};

export type WorkforceCostDreResult = {
  rows: WorkforceCostDreRow[];
  totals: WorkforceCostDreTotals;
  employeesWithoutActiveSubwork: number;
  unallocatedEmployees: WorkforceCostDreEmployee[];
  unallocatedTotals: {
    employeeCount: number;
    missingSalaryCount: number;
    payroll: number;
    charges: number | null;
    chargesIncomplete: boolean;
    provisions: number | null;
    provisionsIncomplete: boolean;
    benefits: number | null;
    benefitsIncomplete: boolean;
    total: number;
    totalIncomplete: boolean;
    administrativeAllocation: number;
  };
  referenceDate: string;
};

export function includeUnallocatedWorkforceCostDreTotals(
  totals: WorkforceCostDreTotals,
  unallocatedTotals: WorkforceCostDreResult["unallocatedTotals"],
): WorkforceCostDreTotals {
  return {
    ...totals,
    employeeCount: totals.employeeCount + unallocatedTotals.employeeCount,
    missingSalaryCount: totals.missingSalaryCount + unallocatedTotals.missingSalaryCount,
    payroll: roundMoney(totals.payroll + unallocatedTotals.payroll),
    charges: roundMoney(totals.charges + (unallocatedTotals.charges ?? 0)),
    chargesIncomplete: totals.chargesIncomplete || unallocatedTotals.chargesIncomplete,
    provisions: roundMoney(totals.provisions + (unallocatedTotals.provisions ?? 0)),
    provisionsIncomplete: totals.provisionsIncomplete || unallocatedTotals.provisionsIncomplete,
    benefits: roundMoney(totals.benefits + (unallocatedTotals.benefits ?? 0)),
    benefitsIncomplete: totals.benefitsIncomplete || unallocatedTotals.benefitsIncomplete,
    administrativeAllocation: roundMoney(
      totals.administrativeAllocation + unallocatedTotals.administrativeAllocation,
    ),
    total: roundMoney(totals.total + unallocatedTotals.total),
    totalIncomplete: totals.totalIncomplete || unallocatedTotals.totalIncomplete,
  };
}

export function monthlyRemuneration(input: {
  amount: number | string | null | undefined;
  basis: string | null | undefined;
  effectiveDate: string | null | undefined;
  referenceDate: string;
}): number | null {
  if (input.amount === null || input.amount === undefined || !input.basis?.trim()) return null;
  if (input.effectiveDate && input.effectiveDate > input.referenceDate) return null;

  const amount = toNumber(input.amount);
  if (amount < 0) return null;
  // A coluna importada "Remuneração" já é o valor levado à folha. A base
  // (MENSAL/SALARIO HORA) é preservada como referência, mas não multiplicamos
  // novamente por horas, o que inflaria remunerações já importadas em reais.
  return roundMoney(amount);
}

export function calculateCostPerHour(totalCost: number, monthlyHours: number): number | null {
  if (!Number.isFinite(totalCost) || !Number.isFinite(monthlyHours) || monthlyHours <= 0) {
    return null;
  }
  return roundMoney(totalCost / monthlyHours);
}

function isEffective(
  assignment: { valid_from: string; valid_to: string | null },
  referenceDate: string,
): boolean {
  return (
    assignment.valid_from <= referenceDate &&
    (!assignment.valid_to || assignment.valid_to >= referenceDate)
  );
}

function activeAssignment<T extends { valid_from: string; valid_to: string | null }>(
  assignments: readonly T[],
  referenceDate: string,
): T | null {
  return (
    [...assignments]
      .filter((assignment) => isEffective(assignment, referenceDate))
      .sort((left, right) => right.valid_from.localeCompare(left.valid_from))[0] ?? null
  );
}

function resolveWorkforceAssignment(
  assignment: { workId: string; subworkId: string },
  worksById: ReadonlyMap<string, WorkforceAllocationWorkRow>,
  subworksById: ReadonlyMap<string, WorkforceAllocationSubworkRow>,
): { subworkId: string; workId: string } | null {
  const work = worksById.get(assignment.workId);
  const subwork = subworksById.get(assignment.subworkId);
  if (!work?.active || !subwork?.active || subwork.work_id !== work.id) {
    return null;
  }
  return { subworkId: subwork.id, workId: work.id };
}

function calculateSubworkChargeAndProvisionRates(input: {
  subworkId: string;
  referenceDate: string;
  tables: readonly WorkforceTaxTableRow[];
  items: readonly WorkforceTaxTableItemRow[];
  assignments: readonly WorkforceAllocationTaxAssignmentRow[];
}): {
  chargeTableName: string | null;
  chargeRatePercent: number | null;
  provisionTableName: string | null;
  provisionRatePercent: number | null;
  provisionFixedPerEmployee: number | null;
} {
  const activeTableIds = new Set(
    input.tables.filter((table) => table.active).map((table) => table.id),
  );
  const activeAssignments = input.assignments.filter(
    (row) => row.subwork_id === input.subworkId && activeTableIds.has(row.tax_table_id),
  );
  const chargeAssignment = activeAssignment(
    activeAssignments.filter(
      (row) => input.tables.find((table) => table.id === row.tax_table_id)?.table_kind === "ENCARGOS",
    ),
    input.referenceDate,
  );
  const provisionAssignment = activeAssignment(
    activeAssignments.filter(
      (row) => input.tables.find((table) => table.id === row.tax_table_id)?.table_kind === "PROVISOES",
    ),
    input.referenceDate,
  );
  const chargeTable = chargeAssignment
    ? input.tables.find((table) => table.id === chargeAssignment.tax_table_id) ?? null
    : null;
  const provisionTable = provisionAssignment
    ? input.tables.find((table) => table.id === provisionAssignment.tax_table_id) ?? null
    : null;
  if (!chargeAssignment && !provisionAssignment) {
    return {
      chargeTableName: null,
      chargeRatePercent: null,
      provisionTableName: null,
      provisionRatePercent: null,
      provisionFixedPerEmployee: null,
    };
  }

  const effectiveItems = resolveEffectiveTaxTableItems({
    tables: input.tables,
    items: input.items,
    assignments: input.assignments,
    referenceDate: input.referenceDate,
  })
    .filter((item) => item.subwork_id === input.subworkId)
    .map((item) => ({ ...item, value: toNumber(item.value) }));

  const itemTableKindById = new Map(
    effectiveItems.map((item) => {
      const originalId = item.id.slice(0, item.id.lastIndexOf(":"));
      const sourceItem = input.items.find((candidate) => candidate.id === originalId);
      const kind = input.tables.find((table) => table.id === sourceItem?.tax_table_id)?.table_kind;
      return [item.id, kind] as const;
    }),
  );
  const percentItems = effectiveItems.filter((item) => item.value_type === "PERCENTUAL");

  // Calcular conjuntamente mantém as bases compostas das provisões ligadas
  // às alíquotas da tabela de encargos. Depois os componentes são separados
  // pelo tipo da tabela de origem.
  const sampleCost = calculateRoleCost({
    role: { id: "dre-cost-rate", name: "DRE", base_salary: 100 },
    items: percentItems,
  });
  const chargeRatePercent = chargeAssignment
    ? roundMoney(
        sampleCost.lines
          .filter((line) => itemTableKindById.get(line.itemId) === "ENCARGOS")
          .reduce((sum, line) => sum + line.amount, 0),
      )
    : null;
  const provisionRatePercent = provisionAssignment
    ? roundMoney(
        sampleCost.lines
          .filter((line) => itemTableKindById.get(line.itemId) === "PROVISOES")
          .reduce((sum, line) => sum + line.amount, 0),
      )
    : null;
  const provisionFixedPerEmployee = provisionAssignment
    ? roundMoney(
        effectiveItems
          .filter(
            (item) =>
              item.value_type === "FIXO" && itemTableKindById.get(item.id) === "PROVISOES",
          )
          .reduce((sum, item) => sum + item.value, 0),
      )
    : null;

  return {
    chargeTableName: chargeTable?.name ?? null,
    chargeRatePercent,
    provisionTableName: provisionTable?.name ?? null,
    provisionRatePercent,
    provisionFixedPerEmployee,
  };
}

function calculateSubworkBenefits(input: {
  subworkId: string;
  referenceDate: string;
  tables: readonly WorkforceBenefitTableRow[];
  assignments: readonly WorkforceAllocationBenefitAssignmentRow[];
}): { tableName: string | null; perEmployee: number | null } {
  const activeTables = new Map(
    input.tables.filter((table) => table.active).map((table) => [table.id, table]),
  );
  const assignment = activeAssignment(
    input.assignments.filter(
      (row) => row.subwork_id === input.subworkId && activeTables.has(row.benefit_table_id),
    ),
    input.referenceDate,
  );
  if (!assignment) return { tableName: null, perEmployee: null };
  const table = activeTables.get(assignment.benefit_table_id);
  if (!table) return { tableName: null, perEmployee: null };
  return { tableName: table.name, perEmployee: sumBenefitTableValues(table) };
}

function normalizeWorkforceName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Localiza o salário da função no nível escolhido. A função é identificada
 * pelo cargo vinculado à posição e, quando necessário, pela função cadastrada
 * no funcionário. O nível vinculado à posição não limita a busca: todos os
 * funcionários da mesma função usam o nível selecionado na tela.
 */
function resolveFunctionSalaryRole(input: {
  roles: readonly WorkforceAllocationRoleRow[];
  workId: string | null;
  functionNames: readonly (string | null | undefined)[];
  level: WorkforceRoleLevel;
}): WorkforceAllocationRoleRow | null {
  if (!input.workId) return null;
  const seen = new Set<string>();
  for (const name of input.functionNames) {
    const normalizedName = name ? normalizeWorkforceRoleName(name) : "";
    if (!normalizedName || seen.has(normalizedName)) continue;
    seen.add(normalizedName);

    const candidates = input.roles.filter(
      (candidate) =>
        candidate.work_id === input.workId &&
        candidate.level.trim().toUpperCase() === input.level &&
        normalizeWorkforceRoleName(candidate.name) === normalizedName,
    );
    const match =
      candidates.find((candidate) => candidate.active) ?? candidates[0] ?? null;
    if (match) return match;
  }
  return null;
}

export function parseAdministrativeAllocationAmount(
  value: string | string[] | undefined,
): number {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw?.trim()) return DEFAULT_ADMINISTRATIVE_ALLOCATION;

  let normalized = raw.trim().replace(/^R\$\s*/i, "").replace(/\s/g, "");
  if (normalized.includes(",")) {
    normalized = normalized.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(normalized)) {
    normalized = normalized.replace(/\./g, "");
  }

  const amount = Number(normalized);
  return Number.isFinite(amount) && amount >= 0
    ? roundMoney(amount)
    : DEFAULT_ADMINISTRATIVE_ALLOCATION;
}

export function formatAdministrativeAllocationAmount(value: number): string {
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function balanceEmployeeCostComponent(
  employees: WorkforceCostDreEmployee[],
  component: "charges" | "provisions" | "benefits" | "epi",
  target: number | null,
): void {
  if (target === null || employees.length === 0) return;
  const eligible = employees.filter((employee) => employee[component] !== null);
  if (eligible.length === 0) return;
  const current = eligible.reduce(
    (sum, employee) => sum + (employee[component] ?? 0),
    0,
  );
  const last = eligible[eligible.length - 1]!;
  last[component] = roundMoney((last[component] ?? 0) + roundMoney(target - current));
}

function administrativeAllocationByEmployee(input: {
  employees: readonly DREEmployee[];
  worksById: ReadonlyMap<string, WorkforceAllocationWorkRow>;
  subworksById: ReadonlyMap<string, WorkforceAllocationSubworkRow>;
  amount: number;
}): Map<string, number> {
  const allocations = new Map(input.employees.map((employee) => [employee.id, 0]));
  const eligible = input.employees
    .filter((employee) => {
      const assignment = employee.workforce_assignment
        ? resolveWorkforceAssignment(
            employee.workforce_assignment,
            input.worksById,
            input.subworksById,
          )
        : null;
      if (!assignment) return true;

      const work = input.worksById.get(assignment.workId);
      const subwork = input.subworksById.get(assignment.subworkId);
      return !(
        normalizeWorkforceName(work?.name ?? "") === "srs" &&
        normalizeWorkforceName(subwork?.name ?? "") === "srs-adm rateio"
      );
    })
    .sort((left, right) => left.id.localeCompare(right.id));

  if (eligible.length === 0) return allocations;

  const totalCents = Math.max(0, Math.round(roundMoney(input.amount) * 100));
  const baseCents = Math.floor(totalCents / eligible.length);
  const remainingCents = totalCents % eligible.length;
  eligible.forEach((employee, index) => {
    allocations.set(
      employee.id,
      (baseCents + (index < remainingCents ? 1 : 0)) / 100,
    );
  });
  return allocations;
}

export function buildWorkforceCostDre(input: {
  works: readonly WorkforceAllocationWorkRow[];
  subworks: readonly WorkforceAllocationSubworkRow[];
  workforceRoles?: readonly WorkforceAllocationRoleRow[];
  employees: readonly DREEmployee[];
  remunerations: readonly Remuneration[];
  taxTables: readonly WorkforceTaxTableRow[];
  taxTableItems: readonly WorkforceTaxTableItemRow[];
  taxAssignments: readonly WorkforceAllocationTaxAssignmentRow[];
  benefitTables: readonly WorkforceBenefitTableRow[];
  benefitAssignments: readonly WorkforceAllocationBenefitAssignmentRow[];
  epis?: readonly WorkforceEpiRow[];
  roleEpis?: readonly WorkforceRoleEpiRow[];
  subworkEpis?: readonly WorkforceRoleSubworkEpiRow[];
  subworkOverrides?: readonly WorkforceRoleSubworkEpiOverrideRow[];
  salaryBasis?: WorkforceCostSalaryBasis;
  roleSalaryLevel?: WorkforceRoleLevel;
  administrativeAllocationAmount?: number;
  referenceDate: string;
}): WorkforceCostDreResult {
  const salaryBasis = input.salaryBasis ?? "PAYROLL";
  const epiCosts = calculateRoleEpiMonthlyCosts({
    epis: input.epis ?? [],
    roleEpis: input.roleEpis ?? [],
    subworkEpis: input.subworkEpis ?? [],
    subworkOverrides: input.subworkOverrides ?? [],
  });
  function resolveEmployeeEpi(roleId: string, subworkId: string): {
    epi: number;
    epiIncomplete: boolean;
  } {
    if (!roleId) return { epi: 0, epiIncomplete: false };
    const scopeKey = workforceRoleSubworkKey(roleId, subworkId);
    if (epiCosts.overriddenScopes.has(scopeKey)) {
      return {
        epi: epiCosts.costsByRoleSubwork.get(scopeKey) ?? 0,
        epiIncomplete: Boolean(epiCosts.unpricedByRoleSubwork.get(scopeKey)),
      };
    }
    return {
      epi: epiCosts.costsByRole.get(roleId) ?? 0,
      epiIncomplete: Boolean(epiCosts.unpricedByRole.get(roleId)),
    };
  }
  const worksById = new Map(input.works.map((work) => [work.id, work]));
  const subworksById = new Map(input.subworks.map((subwork) => [subwork.id, subwork]));
  const allocationAmount =
    input.administrativeAllocationAmount === undefined ||
    !Number.isFinite(input.administrativeAllocationAmount) ||
    input.administrativeAllocationAmount < 0
      ? DEFAULT_ADMINISTRATIVE_ALLOCATION
      : roundMoney(input.administrativeAllocationAmount);
  const administrativeAllocationByEmployeeId = administrativeAllocationByEmployee({
    employees: input.employees,
    worksById,
    subworksById,
    amount: allocationAmount,
  });
  const subworks = input.subworks
    .filter((subwork) => subwork.active)
    .flatMap((subwork) => {
      const work = worksById.get(subwork.work_id);
      return work?.active ? [{ subwork, work }] : [];
    });
  const unallocatedCostSubwork = subworks.find(
    ({ subwork, work }) =>
      normalizeWorkforceName(work.name).includes("brafer") &&
      normalizeWorkforceName(subwork.name).includes("expedicao"),
  );
  const unallocatedTax = unallocatedCostSubwork
    ? calculateSubworkChargeAndProvisionRates({
        subworkId: unallocatedCostSubwork.subwork.id,
        referenceDate: input.referenceDate,
        tables: input.taxTables,
        items: input.taxTableItems,
        assignments: input.taxAssignments,
      })
    : null;
  const unallocatedBenefitsConfig = unallocatedCostSubwork
    ? calculateSubworkBenefits({
        subworkId: unallocatedCostSubwork.subwork.id,
        referenceDate: input.referenceDate,
        tables: input.benefitTables,
        assignments: input.benefitAssignments,
      })
    : null;
  const activeSubworkIds = new Set(subworks.map(({ subwork }) => subwork.id));
  const remunerationByEmployee = new Map(
    input.remunerations.map((remuneration) => [remuneration.employee_id, remuneration]),
  );
  const workforceRoleById = new Map(
    (input.workforceRoles ?? []).map((role) => [role.id, role]),
  );
  function resolveSalary(employee: DREEmployee): {
    salary: number | null;
    sourceAmount: number | null;
    basis: string | null;
    fallbackRoleName: string | null;
    fallbackUnavailable: boolean;
    roleName: string | null;
    roleLevel: string | null;
  } {
    const remuneration = remunerationByEmployee.get(employee.id);
    const role = workforceRoleById.get(employee.workforce_assignment?.roleId ?? "");
    const salaryRole = input.roleSalaryLevel
      ? resolveFunctionSalaryRole({
          roles: input.workforceRoles ?? [],
          workId: role?.work_id ?? employee.workforce_assignment?.workId ?? null,
          functionNames: [role?.name, employee.registered_function],
          level: input.roleSalaryLevel,
        })
      : role;
    const roleSalary =
      salaryRole?.base_salary === null || salaryRole?.base_salary === undefined
        ? null
        : roundMoney(toNumber(salaryRole.base_salary));

    if (salaryBasis === "ROLE") {
      return {
        salary: roleSalary,
        sourceAmount: roleSalary,
        basis: salaryRole
          ? `Cargo cadastrado — nível ${input.roleSalaryLevel ?? salaryRole.level}`
          : null,
        fallbackRoleName: null,
        fallbackUnavailable: false,
        roleName: salaryRole?.name ?? role?.name ?? null,
        roleLevel: input.roleSalaryLevel ?? salaryRole?.level ?? role?.level ?? null,
      };
    }

    const payrollSalary = remuneration
      ? monthlyRemuneration({
          amount: remuneration.amount,
          basis: remuneration.basis,
          effectiveDate: remuneration.effective_date,
          referenceDate: input.referenceDate,
        })
      : null;
    const fallback =
      payrollSalary === 0 && remuneration
        ? resolveWorkforceSalaryFallback({
            amount: toNumber(remuneration.amount),
            basis: remuneration.basis,
            effectiveDate: remuneration.effective_date,
            referenceDate: input.referenceDate,
            roleId: employee.workforce_assignment?.roleId,
            roles: input.workforceRoles ?? [],
          })
        : null;
    return {
      salary: fallback?.fallbackRoleName
        ? fallback.amount
        : fallback?.fallbackUnavailable
          ? null
          : payrollSalary,
      sourceAmount: remuneration ? toNumber(remuneration.amount) : null,
      basis: remuneration?.basis ?? null,
      fallbackRoleName: fallback?.fallbackRoleName ?? null,
      fallbackUnavailable: fallback?.fallbackUnavailable ?? false,
      roleName: role?.name ?? null,
      roleLevel: role?.level ?? null,
    };
  }
  const employeesBySubwork = new Map<string, DREEmployee[]>();
  const unallocatedEmployees: WorkforceCostDreEmployee[] = [];
  let employeesWithoutActiveSubwork = 0;

  for (const employee of input.employees) {
    const assignment = employee.workforce_assignment
      ? resolveWorkforceAssignment(
          employee.workforce_assignment,
          worksById,
          subworksById,
        )
      : null;
    if (!assignment || !activeSubworkIds.has(assignment.subworkId)) {
      employeesWithoutActiveSubwork += 1;
      const salaryData = resolveSalary(employee);
      const salary = salaryData.salary;
      const charges =
        unallocatedTax?.chargeRatePercent === null || !unallocatedTax
          ? null
          : roundMoney(((salary ?? 0) * unallocatedTax.chargeRatePercent) / 100);
      const provisions =
        unallocatedTax?.provisionRatePercent === null ||
        unallocatedTax?.provisionFixedPerEmployee === null ||
        !unallocatedTax
          ? null
          : roundMoney(
              ((salary ?? 0) * unallocatedTax.provisionRatePercent) / 100 +
                unallocatedTax.provisionFixedPerEmployee,
            );
      const benefits = unallocatedBenefitsConfig?.perEmployee ?? null;
      unallocatedEmployees.push({
        id: employee.id,
        name: employee.name,
        registeredFunction: employee.registered_function ?? null,
        roleName: salaryData.roleName,
        roleLevel: salaryData.roleLevel,
        salary,
        sourceAmount: salaryData.sourceAmount,
        basis: salaryData.basis,
        fallbackRoleName: salaryData.fallbackRoleName,
        fallbackUnavailable: salaryData.fallbackUnavailable,
        charges,
        provisions,
        benefits,
        epi: 0,
        epiIncomplete: false,
        administrativeAllocation:
          administrativeAllocationByEmployeeId.get(employee.id) ?? 0,
        total: roundMoney(
          (salary ?? 0) + (charges ?? 0) + (provisions ?? 0) + (benefits ?? 0),
        ),
        totalIncomplete:
          salary === null ||
          charges === null ||
          provisions === null ||
          (unallocatedTax?.provisionRatePercent !== null &&
            unallocatedTax?.chargeRatePercent === null) ||
          benefits === null,
      });
      continue;
    }
    const assigned = employeesBySubwork.get(assignment.subworkId) ?? [];
    assigned.push(employee);
    employeesBySubwork.set(assignment.subworkId, assigned);
  }

  const unallocatedPayroll = roundMoney(
    unallocatedEmployees.reduce((sum, employee) => sum + (employee.salary ?? 0), 0),
  );
  const unallocatedCharges =
    unallocatedTax?.chargeRatePercent == null
      ? null
      : roundMoney((unallocatedPayroll * unallocatedTax.chargeRatePercent) / 100);
  const unallocatedProvisions =
    unallocatedTax?.provisionRatePercent == null ||
    unallocatedTax.provisionFixedPerEmployee == null
      ? null
      : roundMoney(
          (unallocatedPayroll * unallocatedTax.provisionRatePercent) / 100 +
            unallocatedTax.provisionFixedPerEmployee * unallocatedEmployees.length,
        );
  const unallocatedBenefits =
    unallocatedBenefitsConfig?.perEmployee == null
      ? null
      : roundMoney(unallocatedBenefitsConfig.perEmployee * unallocatedEmployees.length);
  balanceEmployeeCostComponent(unallocatedEmployees, "charges", unallocatedCharges);
  balanceEmployeeCostComponent(unallocatedEmployees, "provisions", unallocatedProvisions);
  balanceEmployeeCostComponent(unallocatedEmployees, "benefits", unallocatedBenefits);
  for (const employee of unallocatedEmployees) {
    employee.total = roundMoney(
      (employee.salary ?? 0) +
        (employee.charges ?? 0) +
        (employee.provisions ?? 0) +
        (employee.benefits ?? 0),
    );
  }

  const rows = subworks
    .map(({ subwork, work }) => {
      const subworkEmployees = employeesBySubwork.get(subwork.id) ?? [];
      const tax = calculateSubworkChargeAndProvisionRates({
        subworkId: subwork.id,
        referenceDate: input.referenceDate,
        tables: input.taxTables,
        items: input.taxTableItems,
        assignments: input.taxAssignments,
      });
      const benefitsConfig = calculateSubworkBenefits({
        subworkId: subwork.id,
        referenceDate: input.referenceDate,
        tables: input.benefitTables,
        assignments: input.benefitAssignments,
      });
      const employeesWithSalary: WorkforceCostDreEmployee[] = subworkEmployees.map((employee) => {
        const salaryData = resolveSalary(employee);
        const salary = salaryData.salary;
        const roleId = employee.workforce_assignment?.roleId ?? "";
        const { epi, epiIncomplete } = resolveEmployeeEpi(roleId, subwork.id);
        return {
          id: employee.id,
          name: employee.name,
          registeredFunction: employee.registered_function ?? null,
          roleName: salaryData.roleName,
          roleLevel: salaryData.roleLevel,
          salary,
          sourceAmount: salaryData.sourceAmount,
          basis: salaryData.basis,
          fallbackRoleName: salaryData.fallbackRoleName,
          fallbackUnavailable: salaryData.fallbackUnavailable,
          charges:
            tax.chargeRatePercent === null
              ? null
              : roundMoney(((salary ?? 0) * tax.chargeRatePercent) / 100),
          provisions:
            tax.provisionRatePercent === null || tax.provisionFixedPerEmployee === null
              ? null
              : roundMoney(
                  ((salary ?? 0) * tax.provisionRatePercent) / 100 +
                    tax.provisionFixedPerEmployee,
                ),
          benefits:
            benefitsConfig.perEmployee === null
              ? null
              : roundMoney(benefitsConfig.perEmployee),
          epi,
          epiIncomplete,
          administrativeAllocation:
            administrativeAllocationByEmployeeId.get(employee.id) ?? 0,
          total: 0,
          totalIncomplete: false,
        };
      });
      const payroll = roundMoney(
        employeesWithSalary.reduce((sum, employee) => sum + (employee.salary ?? 0), 0),
      );
      const missingSalaryCount = employeesWithSalary.filter((employee) => employee.salary === null).length;
      const charges =
        tax.chargeRatePercent === null
          ? null
          : roundMoney((payroll * tax.chargeRatePercent) / 100);
      const provisions =
        tax.provisionRatePercent === null || tax.provisionFixedPerEmployee === null
          ? null
          : roundMoney(
              (payroll * tax.provisionRatePercent) / 100 +
                tax.provisionFixedPerEmployee * employeesWithSalary.length,
            );
      const provisionsIncomplete =
        tax.provisionRatePercent !== null && tax.chargeRatePercent === null;
      const benefits =
        benefitsConfig.perEmployee === null
          ? null
          : roundMoney(benefitsConfig.perEmployee * employeesWithSalary.length);
      const epi = roundMoney(
        employeesWithSalary.reduce((sum, employee) => sum + employee.epi, 0),
      );
      const epiIncomplete = employeesWithSalary.some((employee) => employee.epiIncomplete);
      const total = roundMoney(
        payroll + (charges ?? 0) + (provisions ?? 0) + (benefits ?? 0) + epi,
      );
      const totalIncomplete =
        employeesWithSalary.length > 0 &&
        (missingSalaryCount > 0 ||
          charges === null ||
          provisions === null ||
          provisionsIncomplete ||
           benefits === null ||
           epiIncomplete);
      // Distribui eventuais centavos residuais da consolidação na última linha,
      // para que a soma do detalhamento por funcionário reconcilie com a DRE.
      balanceEmployeeCostComponent(employeesWithSalary, "charges", charges);
      balanceEmployeeCostComponent(employeesWithSalary, "provisions", provisions);
      balanceEmployeeCostComponent(employeesWithSalary, "benefits", benefits);
      balanceEmployeeCostComponent(employeesWithSalary, "epi", epi);
      for (const employee of employeesWithSalary) {
        employee.total = roundMoney(
          (employee.salary ?? 0) +
            (employee.charges ?? 0) +
            (employee.provisions ?? 0) +
            (employee.benefits ?? 0) +
            employee.epi,
        );
        employee.totalIncomplete =
          employee.salary === null ||
          employee.charges === null ||
          employee.provisions === null ||
          provisionsIncomplete ||
          employee.benefits === null ||
          employee.epiIncomplete;
      }

      return {
        workId: work.id,
        workName: work.name,
        subworkId: subwork.id,
        subworkName: subwork.name,
        employees: employeesWithSalary,
        employeeCount: employeesWithSalary.length,
        missingSalaryCount,
        payroll,
        chargeTableName: tax.chargeTableName,
        chargeRatePercent: tax.chargeRatePercent,
        charges,
        provisionTableName: tax.provisionTableName,
        provisionRatePercent: tax.provisionRatePercent,
        provisionFixedPerEmployee: tax.provisionFixedPerEmployee,
        provisions,
        provisionsIncomplete,
        benefitTableName: benefitsConfig.tableName,
        benefitsPerEmployee: benefitsConfig.perEmployee,
        benefits,
        total,
        totalIncomplete,
        epi,
        epiIncomplete,
        rent: null,
        services: null,
        administrativeAllocation: roundMoney(
          employeesWithSalary.reduce(
            (sum, employee) => sum + employee.administrativeAllocation,
            0,
          ),
        ),
      } satisfies WorkforceCostDreRow;
    })
    .sort((left, right) =>
      `${left.workName} ${left.subworkName}`.localeCompare(
        `${right.workName} ${right.subworkName}`,
        "pt-BR",
      ),
    );

  const chargesIncomplete = rows.some(
    (row) =>
      row.employeeCount > 0 && (row.charges === null || row.missingSalaryCount > 0),
  );
  const provisionsIncomplete = rows.some(
    (row) =>
      row.employeeCount > 0 &&
      (row.provisions === null || row.provisionsIncomplete || row.missingSalaryCount > 0),
  );
  const benefitsIncomplete = rows.some(
    (row) => row.employeeCount > 0 && row.benefits === null,
  );
  const totalIncomplete = rows.some((row) => row.totalIncomplete);
  const unallocatedTotals = {
    employeeCount: unallocatedEmployees.length,
    missingSalaryCount: unallocatedEmployees.filter((employee) => employee.salary === null).length,
    payroll: unallocatedPayroll,
    charges: unallocatedCharges,
    chargesIncomplete:
      unallocatedEmployees.length > 0 &&
      (unallocatedTax?.chargeRatePercent == null ||
        unallocatedEmployees.some((employee) => employee.salary === null)),
    provisions: unallocatedProvisions,
    provisionsIncomplete:
      unallocatedEmployees.length > 0 &&
      (unallocatedTax?.provisionRatePercent == null ||
        unallocatedTax.provisionFixedPerEmployee == null ||
        (unallocatedTax.provisionRatePercent !== null &&
          unallocatedTax.chargeRatePercent === null) ||
        unallocatedEmployees.some((employee) => employee.salary === null)),
    benefits: unallocatedBenefits,
    benefitsIncomplete:
      unallocatedEmployees.length > 0 && unallocatedBenefitsConfig?.perEmployee == null,
    administrativeAllocation: roundMoney(
      unallocatedEmployees.reduce(
        (sum, employee) => sum + employee.administrativeAllocation,
        0,
      ),
    ),
    total: roundMoney(unallocatedEmployees.reduce((sum, employee) => sum + employee.total, 0)),
    totalIncomplete: unallocatedEmployees.some((employee) => employee.totalIncomplete),
  };
  const totals: WorkforceCostDreTotals = {
    employeeCount: rows.reduce((sum, row) => sum + row.employeeCount, 0),
    missingSalaryCount: rows.reduce((sum, row) => sum + row.missingSalaryCount, 0),
    payroll: roundMoney(rows.reduce((sum, row) => sum + row.payroll, 0)),
    charges: roundMoney(rows.reduce((sum, row) => sum + (row.charges ?? 0), 0)),
    chargesIncomplete,
    provisions: roundMoney(rows.reduce((sum, row) => sum + (row.provisions ?? 0), 0)),
    provisionsIncomplete,
    benefits: roundMoney(rows.reduce((sum, row) => sum + (row.benefits ?? 0), 0)),
    benefitsIncomplete,
    total: roundMoney(rows.reduce((sum, row) => sum + row.total, 0)),
    totalIncomplete,
    epi: roundMoney(rows.reduce((sum, row) => sum + row.epi, 0)),
    epiIncomplete: rows.some((row) => row.employeeCount > 0 && row.epiIncomplete),
    rent: null,
    services: null,
    administrativeAllocation: roundMoney(
      rows.reduce((sum, row) => sum + row.administrativeAllocation, 0),
    ),
  };

  return {
    rows,
    totals,
    employeesWithoutActiveSubwork,
    unallocatedEmployees,
    unallocatedTotals,
    referenceDate: input.referenceDate,
  };
}

export function filterWorkforceCostDreRows(
  rows: readonly WorkforceCostDreRow[],
  filters: { workId?: string | null; subworkId?: string | null },
): WorkforceCostDreRow[] {
  return rows.filter(
    (row) =>
      (!filters.workId || row.workId === filters.workId) &&
      (!filters.subworkId || row.subworkId === filters.subworkId),
  );
}
