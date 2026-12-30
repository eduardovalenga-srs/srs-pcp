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
  subwork_ids: string[];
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
  subworkId: string;
  subworkName: string;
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
  subworkIds: string[];
  subworkNames: string[];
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
  /** Valor de despesas distribuído igualmente entre funcionários elegíveis. */
  employeeAllocationById: Record<string, number>;
  /** Parcelas atribuídas à sub-obra, mas sem funcionário elegível. */
  employeeUnallocatedBySubwork: Record<string, number>;
  totals: {
    validExpenseCount: number;
    calculatedAmount: number;
    unallocatedAmount: number;
    employeeUnallocatedAmount: number;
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
    employeeAllocationById: {},
    employeeUnallocatedBySubwork: {},
    totals: {
      validExpenseCount: 0,
      calculatedAmount: 0,
      unallocatedAmount: 0,
      employeeUnallocatedAmount: 0,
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
  groupKey: string;
  work: WorkforceAllocationWorkRow;
  subwork: WorkforceAllocationSubworkRow;
  name: string;
  levels: string;
  representativeRoleId: string;
  projection: BillingProjection;
};

/**
 * Projeta o faturamento por cargo lógico dentro de cada sub-obra ativa.
 * O mapa externo usa a chave do cargo lógico (obra + nome) e o interno a
 * sub-obra, pois o mesmo cargo pode ter faturamentos diferentes em cada uma.
 */
function buildLogicalRoleProjections(input: {
  works: readonly WorkforceAllocationWorkRow[];
  subworks: readonly WorkforceAllocationSubworkRow[];
  roles: readonly WorkforceAllocationRoleRow[];
  billingPrices: readonly WorkforceAllocationRoleBillingPriceRow[];
  employees: readonly WorkforceAllocationExpenseDreEmployee[];
  hoursByWork: Readonly<Record<string, number>>;
  referenceDate: string;
}): Map<string, Map<string, RoleGroupProjection>> {
  const activeWorksById = new Map(
    input.works.filter((work) => work.active).map((work) => [work.id, work]),
  );
  const activeSubworks = input.subworks.filter(
    (subwork) => subwork.active && activeWorksById.has(subwork.work_id),
  );
  const activeSubworksById = new Map(
    activeSubworks.map((subwork) => [subwork.id, subwork]),
  );

  const activeRolesByWork = new Map<string, WorkforceAllocationRoleRow[]>();
  for (const role of input.roles) {
    if (!role.active || !activeWorksById.has(role.work_id)) continue;
    const list = activeRolesByWork.get(role.work_id) ?? [];
    list.push(role);
    activeRolesByWork.set(role.work_id, list);
  }

  const employeeCountsByRoleSubwork = new Map<string, Set<string>>();
  for (const employee of input.employees) {
    const assignment = employee.workforce_assignment;
    if (!assignment?.roleId) continue;
    const subwork = activeSubworksById.get(assignment.subworkId);
    if (!subwork || subwork.work_id !== assignment.workId) continue;
    const key = `${assignment.roleId}::${assignment.subworkId}`;
    const set = employeeCountsByRoleSubwork.get(key) ?? new Set<string>();
    set.add(employee.id);
    employeeCountsByRoleSubwork.set(key, set);
  }

  const result = new Map<string, Map<string, RoleGroupProjection>>();

  for (const subwork of activeSubworks) {
    const work = activeWorksById.get(subwork.work_id)!;
    const compatibleRoles = (activeRolesByWork.get(work.id) ?? []).filter(
      (role) => role.subwork_id === null || role.subwork_id === subwork.id,
    );
    const rolesByGroup = new Map<string, WorkforceAllocationRoleRow[]>();
    for (const role of compatibleRoles) {
      const groupKey = workforceRoleGroupKey(role);
      const list = rolesByGroup.get(groupKey) ?? [];
      list.push(role);
      rolesByGroup.set(groupKey, list);
    }

    const sortedGroups = [...rolesByGroup.entries()].sort(
      ([leftKey, leftRoles], [rightKey, rightRoles]) =>
        leftRoles[0]!.name.localeCompare(rightRoles[0]!.name, "pt-BR") ||
        leftKey.localeCompare(rightKey),
    );

    for (const [groupKey, groupRoles] of sortedGroups) {
      const sortedRoles = [...groupRoles].sort((left, right) =>
        compareWorkforceRoleLevels(left.level, right.level),
      );
      const roleIds = sortedRoles.map((role) => role.id);
      const defensiveRoleIds = new Set(roleIds.map((roleId) => `${roleId}::${subwork.id}`));
      const hours = input.hoursByWork[work.id] ?? 160;
      const effectivePrice = resolveEffectiveWorkforceBillingPrice({
        roleIds,
        subworkId: subwork.id,
        prices: input.billingPrices,
        referenceDate: input.referenceDate,
      });
      const employeeIds = new Set<string>();
      for (const key of defensiveRoleIds) {
        const assigned = employeeCountsByRoleSubwork.get(key);
        if (!assigned) continue;
        for (const employeeId of assigned) employeeIds.add(employeeId);
      }
      const employeeCount = employeeIds.size;
      const projection: BillingProjection = {
        projectedRevenue: effectivePrice
          ? roundCents(
              calculateProjectedMonthlyBilling({
                hourlyRate: effectivePrice.hourly_rate,
                hoursPerMonth: hours,
                employeeCount,
              }),
            )
          : 0,
        hasEffectivePrice: Boolean(effectivePrice),
        allocatedEmployeeCount: employeeCount,
      };

      const bySubwork = result.get(groupKey) ?? new Map<string, RoleGroupProjection>();
      bySubwork.set(subwork.id, {
        key: `${groupKey}::${subwork.id}`,
        groupKey,
        work,
        subwork,
        name: sortedRoles[0]!.name,
        levels: sortedRoles.map((role) => role.level).join(", "),
        representativeRoleId: sortedRoles[0]!.id,
        projection,
      });
      result.set(groupKey, bySubwork);
    }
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
  const subworkById = new Map(input.subworks.map((subwork) => [subwork.id, subwork]));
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
  const employeeAllocationById: Record<string, number> = {};
  const employeeUnallocatedBySubwork: Record<string, number> = {};

  const addEmployeeAllocation = (employeeIds: readonly string[], amount: number) => {
    if (employeeIds.length === 0 || amount <= 0) return 0;
    const shares = allocateProportionalCents(
      amount,
      employeeIds.map(() => 1),
    );
    employeeIds.forEach((employeeId, index) => {
      employeeAllocationById[employeeId] =
        roundCents((employeeAllocationById[employeeId] ?? 0) + (shares[index] ?? 0));
    });
    return roundCents(shares.reduce((sum, share) => sum + share, 0));
  };

  const eligibleEmployeeIds = (
    expense: WorkforceAllocationExpense,
    subwork: WorkforceAllocationSubworkRow,
  ): string[] => {
    const selectedRoleGroups = new Set(
      expense.role_ids
        .map((roleId) => roleById.get(roleId))
        .filter(
          (role): role is WorkforceAllocationRoleRow =>
            Boolean(
              role?.active &&
                role.work_id === subwork.work_id &&
                (!role.subwork_id || role.subwork_id === subwork.id),
            ),
        )
        .map((role) => workforceRoleGroupKey(role)),
    );
    return [...new Set(
      input.employees
        .filter((employee) => {
          const assignment = employee.workforce_assignment;
          if (
            !assignment ||
            assignment.workId !== subwork.work_id ||
            assignment.subworkId !== subwork.id
          ) {
            return false;
          }
          if (expense.all_roles) return true;
          const role = roleById.get(assignment.roleId ?? "");
          return Boolean(
            role?.active &&
              role.work_id === subwork.work_id &&
              (!role.subwork_id || role.subwork_id === subwork.id) &&
              selectedRoleGroups.has(workforceRoleGroupKey(role)),
          );
        })
        .map((employee) => employee.id),
    )].sort((left, right) => left.localeCompare(right));
  };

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
    const selectedSubworks = [...new Set(expense.subwork_ids)]
      .map((subworkId) => subworkById.get(subworkId))
      .filter((subwork): subwork is WorkforceAllocationSubworkRow => {
        if (!subwork?.active) return false;
        return Boolean(workById.get(subwork.work_id)?.active);
      })
      .sort(
        (left, right) =>
          (workById.get(left.work_id)?.name ?? "").localeCompare(
            workById.get(right.work_id)?.name ?? "",
            "pt-BR",
          ) ||
          left.name.localeCompare(right.name, "pt-BR") ||
          left.id.localeCompare(right.id),
      );

    const candidateProjections: RoleGroupProjection[] = [];
    const seenKeys = new Set<string>();
    const addProjection = (projection: RoleGroupProjection | undefined) => {
      if (!projection || seenKeys.has(projection.key)) return;
      seenKeys.add(projection.key);
      candidateProjections.push(projection);
    };

    if (expense.all_roles) {
      for (const selectedSubwork of selectedSubworks) {
        for (const bySubwork of projections.values()) {
          addProjection(bySubwork.get(selectedSubwork.id));
        }
      }
    } else {
      for (const roleId of expense.role_ids) {
        const role = roleById.get(roleId);
        if (!role) continue;
        const bySubwork = projections.get(workforceRoleGroupKey(role));
        if (!bySubwork) continue;
        for (const selectedSubwork of selectedSubworks) {
          if (role.work_id !== selectedSubwork.work_id) continue;
          if (role.subwork_id && role.subwork_id !== selectedSubwork.id) continue;
          addProjection(bySubwork.get(selectedSubwork.id));
        }
      }
    }
    candidateProjections.sort(
      (left, right) =>
        left.work.name.localeCompare(right.work.name, "pt-BR") ||
        left.subwork.name.localeCompare(right.subwork.name, "pt-BR") ||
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
    let targetCount = candidateRows.length;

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
        subworkId: candidate.subwork.id,
        subworkName: candidate.subwork.name,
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
      targetCount = selectedSubworks.length;
      const shares = allocateProportionalCents(
        registeredValue,
        selectedSubworks.map(() => 1),
      );
      selectedSubworks.forEach((subwork, index) => {
        const amount = shares[index] ?? 0;
        const employeeIds = eligibleEmployeeIds(expense, subwork);
        const assignedToEmployees = addEmployeeAllocation(employeeIds, amount);
        const unassignedToEmployees = roundCents(amount - assignedToEmployees);
        if (unassignedToEmployees > 0) {
          employeeUnallocatedBySubwork[subwork.id] = roundCents(
            (employeeUnallocatedBySubwork[subwork.id] ?? 0) + unassignedToEmployees,
          );
        }

        const targetProjection = candidateRows.filter(
          (candidate) => candidate.subwork.id === subwork.id,
        );
        const representative = targetProjection[0];
        const syntheticCandidate = {
          key: `${expense.id}::${subwork.id}`,
          groupKey: "",
          work: workById.get(subwork.work_id)!,
          subwork,
          name: expense.all_roles
            ? "Todos os funcionários elegíveis"
            : expense.role_ids
                .map((roleId) => roleById.get(roleId))
                .filter(
                  (role): role is WorkforceAllocationRoleRow =>
                    Boolean(
                      role?.active &&
                        role.work_id === subwork.work_id &&
                        (!role.subwork_id || role.subwork_id === subwork.id),
                    ),
                )
                .map((role) => role.name)
                .filter((name): name is string => Boolean(name))
                .sort((left, right) => left.localeCompare(right, "pt-BR"))
                .filter((name, position, names) => names.indexOf(name) === position)
                .join(", ") || "Funções selecionadas",
          levels: "",
          representativeRoleId: "",
          projection: {
            projectedRevenue: targetProjection.reduce(
              (sum, candidate) => sum + candidate.projectedRevenue,
              0,
            ),
            hasEffectivePrice: Boolean(representative?.projection.hasEffectivePrice),
            allocatedEmployeeCount: employeeIds.length,
          },
        };
        const status: WorkforceAllocationExpenseTargetStatus =
          employeeIds.length > 0 ? "CALCULADO" : "SEM_FUNCIONARIOS";
        const row = {
          ...syntheticCandidate,
          status,
          projectedRevenue: syntheticCandidate.projection.projectedRevenue,
        };
        rows.push({
          expenseId: expense.id,
          accountLabel,
          expenseName: expense.name,
          description: expense.description,
          valueType: expense.value_type,
          registeredValue,
          allRoles: expense.all_roles,
          workId: row.work.id,
          workName: row.work.name,
          subworkId: row.subwork.id,
          subworkName: row.subwork.name,
          roleId: row.representativeRoleId,
          roleName: row.name,
          roleLevel: row.levels,
          projectedRevenue: row.projectedRevenue,
          amount,
          status: row.status,
          statusLabel: WORKFORCE_ALLOCATION_EXPENSE_TARGET_STATUS_LABEL[row.status],
        });
        calculatedTargetCount += 1;
        calculatedAmount += amount;
      });
      calculatedAmount = roundCents(calculatedAmount);
      unallocatedAmount = roundCents(Math.max(0, registeredValue - calculatedAmount));
    } else {
      const calculatedBySubwork = new Map<string, number>();
      for (const candidate of candidateRows) {
        const eligible =
          candidate.status === "CALCULADO" && candidate.projectedRevenue > 0;
        const amount = eligible
          ? roundCents((candidate.projectedRevenue * registeredValue) / 100)
          : null;
        pushRow(candidate, amount);
        if (amount !== null) {
          calculatedBySubwork.set(
            candidate.subwork.id,
            roundCents((calculatedBySubwork.get(candidate.subwork.id) ?? 0) + amount),
          );
        }
      }
      for (const subwork of selectedSubworks) {
        const amount = calculatedBySubwork.get(subwork.id) ?? 0;
        if (amount <= 0) continue;
        const employeeIds = eligibleEmployeeIds(expense, subwork);
        const assignedToEmployees = addEmployeeAllocation(employeeIds, amount);
        const unassignedToEmployees = roundCents(amount - assignedToEmployees);
        if (unassignedToEmployees > 0) {
          employeeUnallocatedBySubwork[subwork.id] = roundCents(
            (employeeUnallocatedBySubwork[subwork.id] ?? 0) + unassignedToEmployees,
          );
        }
      }
      calculatedAmount = roundCents(calculatedAmount);
    }

    if (targetCount === 0) status = "SEM_DESTINOS";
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
      subworkIds: [...new Set(expense.subwork_ids)],
      subworkNames: [...new Set(expense.subwork_ids)]
        .map((subworkId) => subworkById.get(subworkId)?.name)
        .filter((name): name is string => Boolean(name))
        .sort((left, right) => left.localeCompare(right, "pt-BR")),
      roleIds: expense.role_ids,
      roleLabels: selectedRoleLabels,
      status,
      statusLabel: WORKFORCE_ALLOCATION_EXPENSE_SUMMARY_STATUS_LABEL[status],
      incomplete,
      targetCount,
      calculatedTargetCount,
      skippedTargetCount,
      calculatedAmount: roundCents(calculatedAmount),
      unallocatedAmount,
    });
  }

  return {
    rows,
    expenses,
    employeeAllocationById,
    employeeUnallocatedBySubwork,
    totals: {
      validExpenseCount: expenses.length,
      calculatedAmount: roundCents(
        expenses.reduce((sum, expense) => sum + expense.calculatedAmount, 0),
      ),
      unallocatedAmount: roundCents(
        expenses.reduce((sum, expense) => sum + expense.unallocatedAmount, 0),
      ),
      employeeUnallocatedAmount: roundCents(
        Object.values(employeeUnallocatedBySubwork).reduce((sum, amount) => sum + amount, 0),
      ),
      incompleteExpenseCount: expenses.filter((expense) => expense.incomplete).length,
      targetCount: rows.length,
    },
    referenceDate: input.referenceDate,
  };
}

/** Soma despesas calculadas por sub-obra, sem reaplicar os filtros da tela. */
export function getWorkforceAllocationExpenseAmountsBySubwork(
  result: WorkforceAllocationExpenseDreResult,
): Map<string, number> {
  const amounts = new Map<string, number>();
  for (const row of result.rows) {
    if (row.amount === null) continue;
    amounts.set(
      row.subworkId,
      roundCents((amounts.get(row.subworkId) ?? 0) + row.amount),
    );
  }
  return amounts;
}

/**
 * Média mensal de rateio por funcionário alocado em cada nível/sub-obra.
 * O DRE distribui o rateio por funcionário; a tabela de cargos representa o
 * custo de uma posição em cada nível, portanto usa a média daquele nível.
 */
export function getWorkforceAllocationExpenseAmountsByRoleSubwork(input: {
  result: WorkforceAllocationExpenseDreResult;
  employees: readonly WorkforceAllocationExpenseDreEmployee[];
}): Map<string, number> {
  const totalByKey = new Map<string, number>();
  const countByKey = new Map<string, number>();

  for (const employee of input.employees) {
    const assignment = employee.workforce_assignment;
    if (!assignment?.roleId || !assignment.subworkId) continue;
    const key = `${assignment.roleId}::${assignment.subworkId}`;
    const amount = input.result.employeeAllocationById[employee.id] ?? 0;
    totalByKey.set(key, roundCents((totalByKey.get(key) ?? 0) + amount));
    countByKey.set(key, (countByKey.get(key) ?? 0) + 1);
  }

  const result = new Map<string, number>();
  for (const [key, total] of totalByKey) {
    const count = countByKey.get(key) ?? 0;
    if (count > 0) result.set(key, roundCents(total / count));
  }
  return result;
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
