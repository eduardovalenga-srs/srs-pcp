import type {
  WorkforceAllocationExpenseRow,
  WorkforceAllocationRoleBillingPriceRow,
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
} from "@/lib/types/database";
import {
  compareWorkforceRoleLevels,
  groupWorkforceRolesByCargo,
  workforceRoleGroupKey,
} from "@/lib/types/workforce-allocation";
import {
  calculateProjectedMonthlyBilling,
  resolveEffectiveWorkforceBillingPrice,
} from "@/lib/workforce-billing-prices";

/** Despesa de rateio com as seleções múltiplas já resolvidas. */
export type WorkforceAllocationExpense = WorkforceAllocationExpenseRow & {
  work_ids: string[];
  role_ids: string[];
};

export type WorkforceAllocationExpenseStatus =
  | "ATIVO"
  | "INATIVO"
  | "FUTURO"
  | "EXPIRADO";

export const WORKFORCE_ALLOCATION_EXPENSE_VALUE_TYPE_LABEL = {
  FIXO: "Fixo (R$/mês)",
  PERCENTUAL: "% sobre faturamento",
} as const;

export const WORKFORCE_ALLOCATION_EXPENSE_ACCOUNT_SEPARATOR = " — ";

export function formatWorkforceExpenseAccountLabel(input: {
  name: string;
  description?: string | null;
}): string {
  const name = input.name.trim();
  const description = input.description?.trim();
  return description
    ? `${name}${WORKFORCE_ALLOCATION_EXPENSE_ACCOUNT_SEPARATOR}${description}`
    : name;
}

export function getWorkforceAllocationExpenseStatus(
  expense: Pick<WorkforceAllocationExpenseRow, "active" | "valid_from" | "valid_to">,
  referenceDate: string,
): WorkforceAllocationExpenseStatus {
  if (!expense.active) return "INATIVO";
  if (expense.valid_from > referenceDate) return "FUTURO";
  if (expense.valid_to && expense.valid_to < referenceDate) return "EXPIRADO";
  return "ATIVO";
}

export function isWorkforceAllocationExpenseEffective(
  expense: Pick<WorkforceAllocationExpenseRow, "active" | "valid_from" | "valid_to">,
  referenceDate: string,
): boolean {
  return getWorkforceAllocationExpenseStatus(expense, referenceDate) === "ATIVO";
}

export type WorkforceAllocationExpenseTargetStatus =
  | "CALCULADO"
  | "SEM_PRECO_FATURAMENTO"
  | "SEM_FUNCIONARIOS"
  | "SEM_BASE_FATURAMENTO";

export const WORKFORCE_ALLOCATION_EXPENSE_TARGET_STATUS_LABEL: Record<
  WorkforceAllocationExpenseTargetStatus,
  string
> = {
  CALCULADO: "Calculado",
  SEM_PRECO_FATURAMENTO: "Sem preço de faturamento vigente",
  SEM_FUNCIONARIOS: "Sem funcionários alocados",
  SEM_BASE_FATURAMENTO: "Sem faturamento projetado",
};

export type WorkforceAllocationExpenseSummaryStatus =
  | "CALCULADO"
  | "PARCIAL"
  | "SEM_BASE"
  | "SEM_DESTINOS";

export const WORKFORCE_ALLOCATION_EXPENSE_SUMMARY_STATUS_LABEL: Record<
  WorkforceAllocationExpenseSummaryStatus,
  string
> = {
  CALCULADO: "Calculado",
  PARCIAL: "Parcial",
  SEM_BASE: "Sem base de faturamento",
  SEM_DESTINOS: "Sem destinos elegíveis",
};

export type WorkforceAllocationExpenseTargetRow = {
  expenseId: string;
  accountLabel: string;
  expenseName: string;
  description: string | null;
  valueType: "FIXO" | "PERCENTUAL";
  registeredValue: number;
  allRoles: boolean;
  workId: string;
  workName: string;
  roleId: string;
  roleName: string;
  roleLevel: string;
  projectedRevenue: number;
  amount: number | null;
  status: WorkforceAllocationExpenseTargetStatus;
  statusLabel: string;
};

export type WorkforceAllocationExpenseSummary = {
  expenseId: string;
  accountLabel: string;
  expenseName: string;
  description: string | null;
  valueType: "FIXO" | "PERCENTUAL";
  registeredValue: number;
  allRoles: boolean;
  active: boolean;
  validFrom: string;
  validTo: string | null;
  workIds: string[];
  workNames: string[];
  roleIds: string[];
  roleLabels: string[];
  status: WorkforceAllocationExpenseSummaryStatus;
  statusLabel: string;
  incomplete: boolean;
  targetCount: number;
  calculatedTargetCount: number;
  skippedTargetCount: number;
  calculatedAmount: number;
  /** Para fixos sem base suficiente, a parcela não rateada. */
  unallocatedAmount: number;
};

export type WorkforceAllocationExpenseDreResult = {
  rows: WorkforceAllocationExpenseTargetRow[];
  expenses: WorkforceAllocationExpenseSummary[];
  totals: {
    validExpenseCount: number;
    calculatedAmount: number;
    unallocatedAmount: number;
    incompleteExpenseCount: number;
    targetCount: number;
  };
  referenceDate: string;
};

export type WorkforceAllocationExpenseDreEmployee = {
  id: string;
  workforce_assignment: {
    workId: string;
    subworkId: string;
    roleId?: string | null;
  } | null;
};

type BillingProjection = {
  projectedRevenue: number;
  hasEffectivePrice: boolean;
  allocatedEmployeeCount: number;
};

export function emptyWorkforceAllocationExpenseDreResult(
  referenceDate: string,
): WorkforceAllocationExpenseDreResult {
  return {
    rows: [],
    expenses: [],
    totals: {
      validExpenseCount: 0,
      calculatedAmount: 0,
      unallocatedAmount: 0,
      incompleteExpenseCount: 0,
      targetCount: 0,
    },
    referenceDate,
  };
}

function roundCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function allocateProportionalCents(
  total: number,
  weights: readonly number[],
): number[] {
  if (weights.length === 0) return [];
  const totalCents = Math.max(0, Math.round(roundCents(total) * 100));
  const weightSum = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  if (weightSum <= 0) return weights.map(() => 0);

  const floorShares: number[] = [];
  const remainders: { index: number; remainder: number }[] = [];
  let allocatedCents = 0;
  weights.forEach((weight, index) => {
    const safeWeight = Math.max(0, weight);
    const exact = (totalCents * safeWeight) / weightSum;
    const floor = Math.floor(exact);
    floorShares[index] = floor;
    allocatedCents += floor;
    remainders.push({ index, remainder: exact - floor });
  });

  let remaining = totalCents - allocatedCents;
  remainders.sort(
    (left, right) => right.remainder - left.remainder || left.index - right.index,
  );
  for (const item of remainders) {
    if (remaining <= 0) break;
    floorShares[item.index] = (floorShares[item.index] ?? 0) + 1;
    remaining -= 1;
  }

  return floorShares.map((cents) => cents / 100);
}

type RoleGroupProjection = {
  key: string;
  work: WorkforceAllocationWorkRow;
  name: string;
  levels: string;
  representativeRoleId: string;
  projection: BillingProjection;
};

function buildLogicalRoleProjections(input: {
  works: readonly WorkforceAllocationWorkRow[];
  subworks: readonly WorkforceAllocationSubworkRow[];
  roles: readonly WorkforceAllocationRoleRow[];
  billingPrices: readonly WorkforceAllocationRoleBillingPriceRow[];
  employees: readonly WorkforceAllocationExpenseDreEmployee[];
  hoursByWork: Readonly<Record<string, number>>;
  referenceDate: string;
}): Map<string, RoleGroupProjection> {
  const activeWorks = input.works.filter((work) => work.active);
  const workById = new Map(input.works.map((work) => [work.id, work]));
  const activeWorksById = new Map(activeWorks.map((work) => [work.id, work]));
  const activeSubworks = input.subworks.filter(
    (subwork) => subwork.active && activeWorksById.has(subwork.work_id),
  );
  const subworksByWork = new Map<string, WorkforceAllocationSubworkRow[]>();
  for (const subwork of activeSubworks) {
    const list = subworksByWork.get(subwork.work_id) ?? [];
    list.push(subwork);
    subworksByWork.set(subwork.work_id, list);
  }

  // Um cargo lógico é identificado pelo nome normalizado dentro da obra. Os
  // níveis compartilham o preço de faturamento, então o rateio também ocorre
  // por cargo lógico, nunca duas vezes por nível.
  const activeRolesByGroup = new Map<
    string,
    { work: WorkforceAllocationWorkRow; roles: WorkforceAllocationRoleRow[] }
  >();
  for (const role of input.roles) {
    if (!role.active) continue;
    const work = workById.get(role.work_id);
    if (!work?.active) continue;
    const key = workforceRoleGroupKey(role);
    const current = activeRolesByGroup.get(key);
    if (current) current.roles.push(role);
    else activeRolesByGroup.set(key, { work, roles: [role] });
  }

  const activeRoleIdsByWork = new Map<string, Set<string>>();
  for (const group of activeRolesByGroup.values()) {
    const set = activeRoleIdsByWork.get(group.work.id) ?? new Set<string>();
    for (const role of group.roles) set.add(role.id);
    activeRoleIdsByWork.set(group.work.id, set);
  }

  const employeeCountsByRoleSubwork = new Map<string, Set<string>>();
  for (const employee of input.employees) {
    const assignment = employee.workforce_assignment;
    if (!assignment?.roleId) continue;
    if (!activeWorksById.has(assignment.workId)) continue;
    if (!activeRoleIdsByWork.get(assignment.workId)?.has(assignment.roleId)) continue;
    const key = `${assignment.roleId}::${assignment.subworkId}`;
    const set = employeeCountsByRoleSubwork.get(key) ?? new Set<string>();
    set.add(employee.id);
    employeeCountsByRoleSubwork.set(key, set);
  }

  const result = new Map<string, RoleGroupProjection>();
  const sortedGroups = [...activeRolesByGroup.entries()].sort(
    ([leftKey, left], [rightKey, right]) =>
      left.work.name.localeCompare(right.work.name, "pt-BR") ||
      left.roles[0]!.name.localeCompare(right.roles[0]!.name, "pt-BR") ||
      leftKey.localeCompare(rightKey),
  );

  for (const [key, group] of sortedGroups) {
    const sortedRoles = [...group.roles].sort((left, right) =>
      compareWorkforceRoleLevels(left.level, right.level),
    );
    const roleIds = sortedRoles.map((role) => role.id);
    const roleIdSet = new Set(roleIds);
    const hours = input.hoursByWork[group.work.id] ?? 160;
    const workSubworks = subworksByWork.get(group.work.id) ?? [];
    let projectedRevenue = 0;
    let hasEffectivePrice = false;
    const employeesInActiveSubworks = new Set<string>();

    for (const subwork of workSubworks) {
      const effectivePrice = resolveEffectiveWorkforceBillingPrice({
        roleIds,
        subworkId: subwork.id,
        prices: input.billingPrices,
        referenceDate: input.referenceDate,
      });
      if (effectivePrice) hasEffectivePrice = true;

      const subworkEmployeeIds = new Set<string>();
      for (const roleId of roleIdSet) {
        const employeeSet = employeeCountsByRoleSubwork.get(`${roleId}::${subwork.id}`);
        if (!employeeSet) continue;
        for (const employeeId of employeeSet) {
          subworkEmployeeIds.add(employeeId);
          employeesInActiveSubworks.add(employeeId);
        }
      }
      const employeeCount = subworkEmployeeIds.size;
      if (!effectivePrice) continue;
      projectedRevenue += calculateProjectedMonthlyBilling({
        hourlyRate: effectivePrice.hourly_rate,
        hoursPerMonth: hours,
        employeeCount,
      });
    }

    result.set(key, {
      key,
      work: group.work,
      name: sortedRoles[0]!.name,
      levels: sortedRoles.map((role) => role.level).join(", "),
      representativeRoleId: sortedRoles[0]!.id,
      projection: {
        projectedRevenue: roundCents(projectedRevenue),
        hasEffectivePrice,
        allocatedEmployeeCount: employeesInActiveSubworks.size,
      },
    });
  }

  return result;
}

function targetStatus(
  projection: BillingProjection | undefined,
): WorkforceAllocationExpenseTargetStatus {
  if (!projection?.hasEffectivePrice) return "SEM_PRECO_FATURAMENTO";
  if (projection.allocatedEmployeeCount <= 0) return "SEM_FUNCIONARIOS";
  if (projection.projectedRevenue <= 0) return "SEM_BASE_FATURAMENTO";
  return "CALCULADO";
}

export function buildWorkforceAllocationExpenseDre(input: {
  expenses: readonly WorkforceAllocationExpense[];
  works: readonly WorkforceAllocationWorkRow[];
  subworks: readonly WorkforceAllocationSubworkRow[];
  roles: readonly WorkforceAllocationRoleRow[];
  billingPrices: readonly WorkforceAllocationRoleBillingPriceRow[];
  employees: readonly WorkforceAllocationExpenseDreEmployee[];
  hoursByWork?: Readonly<Record<string, number>>;
  referenceDate: string;
}): WorkforceAllocationExpenseDreResult {
  const workById = new Map(input.works.map((work) => [work.id, work]));
  const roleById = new Map(input.roles.map((role) => [role.id, role]));
  const projections = buildLogicalRoleProjections({
    works: input.works,
    subworks: input.subworks,
    roles: input.roles,
    billingPrices: input.billingPrices,
    employees: input.employees,
    hoursByWork: input.hoursByWork ?? {},
    referenceDate: input.referenceDate,
  });

  const rows: WorkforceAllocationExpenseTargetRow[] = [];
  const expenses: WorkforceAllocationExpenseSummary[] = [];

  const sortedExpenses = [...input.expenses]
    .filter((expense) => isWorkforceAllocationExpenseEffective(expense, input.referenceDate))
    .sort(
      (left, right) =>
        formatWorkforceExpenseAccountLabel(left).localeCompare(
          formatWorkforceExpenseAccountLabel(right),
          "pt-BR",
        ) || left.id.localeCompare(right.id),
    );

  for (const expense of sortedExpenses) {
    const accountLabel = formatWorkforceExpenseAccountLabel(expense);
    const registeredValue = Number(expense.value);
    const selectedWorks = expense.work_ids
      .map((workId) => workById.get(workId))
      .filter((work): work is WorkforceAllocationWorkRow => Boolean(work?.active))
      .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
    const selectedWorkIds = new Set(selectedWorks.map((work) => work.id));

    const candidateProjections: RoleGroupProjection[] = [];
    const seenKeys = new Set<string>();
    if (expense.all_roles) {
      for (const projection of projections.values()) {
        if (!selectedWorkIds.has(projection.work.id)) continue;
        if (seenKeys.has(projection.key)) continue;
        seenKeys.add(projection.key);
        candidateProjections.push(projection);
      }
    } else {
      const selectedGroupKeys = new Set<string>();
      for (const roleId of expense.role_ids) {
        const role = roleById.get(roleId);
        if (!role || !selectedWorkIds.has(role.work_id)) continue;
        selectedGroupKeys.add(workforceRoleGroupKey(role));
      }
      for (const key of selectedGroupKeys) {
        const projection = projections.get(key);
        if (!projection || seenKeys.has(key)) continue;
        seenKeys.add(key);
        candidateProjections.push(projection);
      }
    }
    candidateProjections.sort(
      (left, right) =>
        left.work.name.localeCompare(right.work.name, "pt-BR") ||
        left.name.localeCompare(right.name, "pt-BR") ||
        left.key.localeCompare(right.key),
    );

    const candidateRows = candidateProjections.map((candidate) => ({
      ...candidate,
      status: targetStatus(candidate.projection),
      projectedRevenue: candidate.projection.projectedRevenue,
    }));

    let calculatedAmount = 0;
    let unallocatedAmount = 0;
    let status: WorkforceAllocationExpenseSummaryStatus = "CALCULADO";
    let calculatedTargetCount = 0;
    let skippedTargetCount = 0;

    const pushRow = (candidate: (typeof candidateRows)[number], amount: number | null) => {
      rows.push({
        expenseId: expense.id,
        accountLabel,
        expenseName: expense.name,
        description: expense.description,
        valueType: expense.value_type,
        registeredValue,
        allRoles: expense.all_roles,
        workId: candidate.work.id,
        workName: candidate.work.name,
        roleId: candidate.representativeRoleId,
        roleName: candidate.name,
        roleLevel: candidate.levels,
        projectedRevenue: candidate.projectedRevenue,
        amount,
        status: candidate.status,
        statusLabel: WORKFORCE_ALLOCATION_EXPENSE_TARGET_STATUS_LABEL[candidate.status],
      });
      if (amount === null) skippedTargetCount += 1;
      else {
        calculatedTargetCount += 1;
        calculatedAmount += amount;
      }
    };

    if (expense.value_type === "FIXO") {
      const weights = candidateRows.map((candidate) =>
        candidate.status === "CALCULADO" && candidate.projectedRevenue > 0
          ? candidate.projectedRevenue
          : 0,
      );
      const shares = allocateProportionalCents(registeredValue, weights);
      candidateRows.forEach((candidate, index) => {
        const amount =
          candidate.status === "CALCULADO" && candidate.projectedRevenue > 0
            ? (shares[index] ?? 0)
            : null;
        pushRow(candidate, amount);
      });
      calculatedAmount = roundCents(calculatedAmount);
      unallocatedAmount = roundCents(Math.max(0, registeredValue - calculatedAmount));
    } else {
      for (const candidate of candidateRows) {
        const eligible =
          candidate.status === "CALCULADO" && candidate.projectedRevenue > 0;
        const amount = eligible
          ? roundCents((candidate.projectedRevenue * registeredValue) / 100)
          : null;
        pushRow(candidate, amount);
      }
      calculatedAmount = roundCents(calculatedAmount);
    }

    if (candidateRows.length === 0) status = "SEM_DESTINOS";
    else if (calculatedTargetCount === 0) status = "SEM_BASE";
    else if (skippedTargetCount > 0) status = "PARCIAL";

    const incomplete =
      status !== "CALCULADO" || skippedTargetCount > 0 || unallocatedAmount > 0;

    const selectedRoleLabels = expense.all_roles
      ? []
      : [
          ...new Map(
            expense.role_ids
              .map((roleId) => roleById.get(roleId))
              .filter((role): role is WorkforceAllocationRoleRow => Boolean(role))
              .map((role) => {
                const groupRoles = input.roles
                  .filter(
                    (candidate) =>
                      candidate.work_id === role.work_id &&
                      workforceRoleGroupKey(candidate) === workforceRoleGroupKey(role),
                  )
                  .sort((left, right) =>
                    compareWorkforceRoleLevels(left.level, right.level),
                  );
                const levels = groupRoles.map((entry) => entry.level).join(", ");
                const label = levels ? `${role.name} (${levels})` : role.name;
                return [workforceRoleGroupKey(role), label] as const;
              }),
          ).values(),
        ].sort((left, right) => left.localeCompare(right, "pt-BR"));

    expenses.push({
      expenseId: expense.id,
      accountLabel,
      expenseName: expense.name,
      description: expense.description,
      valueType: expense.value_type,
      registeredValue,
      allRoles: expense.all_roles,
      active: expense.active,
      validFrom: expense.valid_from,
      validTo: expense.valid_to,
      workIds: expense.work_ids,
      workNames: expense.work_ids
        .map((workId) => workById.get(workId)?.name)
        .filter((name): name is string => Boolean(name))
        .sort((left, right) => left.localeCompare(right, "pt-BR")),
      roleIds: expense.role_ids,
      roleLabels: selectedRoleLabels,
      status,
      statusLabel: WORKFORCE_ALLOCATION_EXPENSE_SUMMARY_STATUS_LABEL[status],
      incomplete,
      targetCount: candidateRows.length,
      calculatedTargetCount,
      skippedTargetCount,
      calculatedAmount: roundCents(calculatedAmount),
      unallocatedAmount,
    });
  }

  return {
    rows,
    expenses,
    totals: {
      validExpenseCount: expenses.length,
      calculatedAmount: roundCents(
        expenses.reduce((sum, expense) => sum + expense.calculatedAmount, 0),
      ),
      unallocatedAmount: roundCents(
        expenses.reduce((sum, expense) => sum + expense.unallocatedAmount, 0),
      ),
      incompleteExpenseCount: expenses.filter((expense) => expense.incomplete).length,
      targetCount: rows.length,
    },
    referenceDate: input.referenceDate,
  };
}

/** Nomes dos cargos lógicos selecionados, usados na tabela de cadastro. */
export function getSelectedRoleGroupNames(input: {
  allRoles: boolean;
  roleIds: readonly string[];
  roles: readonly WorkforceAllocationRoleRow[];
}): string[] {
  if (input.allRoles) return ["Todos os cargos"];
  const roleById = new Map(input.roles.map((role) => [role.id, role]));
  const groups = new Map(
    groupWorkforceRolesByCargo(input.roles).map((group) => [group.key, group]),
  );
  const names = new Set<string>();
  for (const roleId of input.roleIds) {
    const role = roleById.get(roleId);
    if (!role) continue;
    const group = groups.get(workforceRoleGroupKey(role));
    names.add(group?.name ?? role.name);
  }
  return [...names].sort((left, right) => left.localeCompare(right, "pt-BR"));
}
