import type {
  EmployeeRemunerationRow,
  WorkforceBenefitTableAssignmentRow,
  WorkforceBenefitTableRow,
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
  WorkforceTaxTableAssignmentRow,
  WorkforceTaxTableItemRow,
  WorkforceTaxTableRow,
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
} from "@/lib/types/database";
import {
  calculateRoleCost,
  resolveEffectiveTaxTableItems,
  roundMoney,
  sumBenefitTableValues,
  toNumber,
} from "@/lib/workforce-costs";
import { calculateRoleEpiMonthlyCosts } from "@/lib/workforce-epis";
import { resolveWorkforceSalaryFallback } from "@/lib/workforce-salary-fallback";
import {
  normalizeWorkforceRoleName,
  type WorkforceRoleLevel,
} from "@/lib/types/workforce-allocation";

export const DEFAULT_ADMINISTRATIVE_ALLOCATION = 140_000;

type DREEmployee = {
  id: string;
  name: string;
  registered_function?: string | null;
  workforce_assignment: {
    clientId: string;
    locationId: string;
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
  clientId: string;
  clientName: string;
  locationId: string;
  locationName: string;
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
  employeesWithoutActiveLocation: number;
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
  assignment: { clientId: string; locationId: string },
  worksById: ReadonlyMap<string, WorkforceAllocationWorkRow>,
  subworksById: ReadonlyMap<string, WorkforceAllocationSubworkRow>,
): { locationId: string; clientId: string } | null {
  const work = worksById.get(assignment.clientId);
  const subwork = subworksById.get(assignment.locationId);
  if (!work?.active || !subwork?.active || subwork.work_id !== work.id) {
    return null;
  }
  return { locationId: subwork.id, clientId: work.id };
}

function calculateLocationChargeAndProvisionRates(input: {
  locationId: string;
  referenceDate: string;
  tables: readonly WorkforceTaxTableRow[];
  items: readonly WorkforceTaxTableItemRow[];
  assignments: readonly WorkforceTaxTableAssignmentRow[];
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
    (row) => row.location_id === input.locationId && activeTableIds.has(row.tax_table_id),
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
    .filter((item) => item.location_id === input.locationId)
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

function calculateLocationBenefits(input: {
  locationId: string;
  referenceDate: string;
  tables: readonly WorkforceBenefitTableRow[];
  assignments: readonly WorkforceBenefitTableAssignmentRow[];
}): { tableName: string | null; perEmployee: number | null } {
  const activeTables = new Map(
    input.tables.filter((table) => table.active).map((table) => [table.id, table]),
  );
  const assignment = activeAssignment(
    input.assignments.filter(
      (row) => row.location_id === input.locationId && activeTables.has(row.benefit_table_id),
    ),
    input.referenceDate,
  );
  if (!assignment) return { tableName: null, perEmployee: null };
  const table = activeTables.get(assignment.benefit_table_id);
  if (!table) return { tableName: null, perEmployee: null };
  return { tableName: table.name, perEmployee: sumBenefitTableValues(table) };
}

function normalizeLocationName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .trim()
    .replace(/\s+/g, " ");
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

      const work = input.worksById.get(assignment.clientId);
      const subwork = input.subworksById.get(assignment.locationId);
      return !(
        normalizeLocationName(work?.name ?? "") === "srs" &&
        normalizeLocationName(subwork?.name ?? "") === "srs-adm rateio"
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
  taxAssignments: readonly WorkforceTaxTableAssignmentRow[];
  benefitTables: readonly WorkforceBenefitTableRow[];
  benefitAssignments: readonly WorkforceBenefitTableAssignmentRow[];
  epis?: readonly WorkforceEpiRow[];
  roleEpis?: readonly WorkforceRoleEpiRow[];
  salaryBasis?: WorkforceCostSalaryBasis;
  roleSalaryLevel?: WorkforceRoleLevel;
  administrativeAllocationAmount?: number;
  referenceDate: string;
}): WorkforceCostDreResult {
  const salaryBasis = input.salaryBasis ?? "PAYROLL";
  const epiCosts = calculateRoleEpiMonthlyCosts({
    epis: input.epis ?? [],
    roleEpis: input.roleEpis ?? [],
  });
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
  const locations = input.subworks
    .filter((subwork) => subwork.active)
    .flatMap((location) => {
      const client = worksById.get(location.work_id);
      return client?.active ? [{ location, client }] : [];
    });
  const unallocatedCostLocation = locations.find(
    ({ location, client }) =>
      normalizeLocationName(client.name).includes("brafer") &&
      normalizeLocationName(location.name).includes("expedicao"),
  );
  const unallocatedTax = unallocatedCostLocation
    ? calculateLocationChargeAndProvisionRates({
        locationId: unallocatedCostLocation.location.id,
        referenceDate: input.referenceDate,
        tables: input.taxTables,
        items: input.taxTableItems,
        assignments: input.taxAssignments,
      })
    : null;
  const unallocatedBenefitsConfig = unallocatedCostLocation
    ? calculateLocationBenefits({
        locationId: unallocatedCostLocation.location.id,
        referenceDate: input.referenceDate,
        tables: input.benefitTables,
        assignments: input.benefitAssignments,
      })
    : null;
  const activeLocationIds = new Set(locations.map(({ location }) => location.id));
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
    const salaryRole =
      role && input.roleSalaryLevel
        ? input.workforceRoles?.find(
            (candidate) =>
              candidate.work_id === role.work_id &&
              normalizeWorkforceRoleName(candidate.name) ===
                normalizeWorkforceRoleName(role.name) &&
              candidate.level.trim().toUpperCase() === input.roleSalaryLevel,
          )
        : role;
    const roleSalary =
      salaryRole?.base_salary === null || salaryRole?.base_salary === undefined
        ? null
        : roundMoney(toNumber(salaryRole.base_salary));

    if (salaryBasis === "ROLE") {
      return {
        salary: roleSalary,
        sourceAmount: roleSalary,
        basis: role
          ? `Cargo cadastrado — nível ${input.roleSalaryLevel ?? role.level}`
          : null,
        fallbackRoleName: null,
        fallbackUnavailable: false,
        roleName: salaryRole?.name ?? role?.name ?? null,
        roleLevel: role ? input.roleSalaryLevel ?? role.level : null,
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
  const employeesByLocation = new Map<string, DREEmployee[]>();
  const unallocatedEmployees: WorkforceCostDreEmployee[] = [];
  let employeesWithoutActiveLocation = 0;

  for (const employee of input.employees) {
    const assignment = employee.workforce_assignment
      ? resolveWorkforceAssignment(
          employee.workforce_assignment,
          worksById,
          subworksById,
        )
      : null;
    if (!assignment || !activeLocationIds.has(assignment.locationId)) {
      employeesWithoutActiveLocation += 1;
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
    const assigned = employeesByLocation.get(assignment.locationId) ?? [];
    assigned.push(employee);
    employeesByLocation.set(assignment.locationId, assigned);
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

  const rows = locations
    .map(({ location, client }) => {
      const locationEmployees = employeesByLocation.get(location.id) ?? [];
      const tax = calculateLocationChargeAndProvisionRates({
        locationId: location.id,
        referenceDate: input.referenceDate,
        tables: input.taxTables,
        items: input.taxTableItems,
        assignments: input.taxAssignments,
      });
      const benefitsConfig = calculateLocationBenefits({
        locationId: location.id,
        referenceDate: input.referenceDate,
        tables: input.benefitTables,
        assignments: input.benefitAssignments,
      });
      const employeesWithSalary: WorkforceCostDreEmployee[] = locationEmployees.map((employee) => {
        const salaryData = resolveSalary(employee);
        const salary = salaryData.salary;
        const roleId = employee.workforce_assignment?.roleId ?? "";
        const epi = epiCosts.costsByRole.get(roleId) ?? 0;
        const epiIncomplete = Boolean(epiCosts.unpricedByRole.get(roleId));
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
        locationEmployees.reduce(
          (sum, employee) =>
            sum +
            (epiCosts.costsByRole.get(employee.workforce_assignment?.roleId ?? "") ?? 0),
          0,
        ),
      );
      const epiIncomplete = locationEmployees.some((employee) =>
        Boolean(epiCosts.unpricedByRole.get(employee.workforce_assignment?.roleId ?? "")),
      );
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
        clientId: client.id,
        clientName: client.name,
        locationId: location.id,
        locationName: location.name,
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
      `${left.clientName} ${left.locationName}`.localeCompare(
        `${right.clientName} ${right.locationName}`,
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
    employeesWithoutActiveLocation,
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
      (!filters.workId || row.clientId === filters.workId) &&
      (!filters.subworkId || row.locationId === filters.subworkId),
  );
}
