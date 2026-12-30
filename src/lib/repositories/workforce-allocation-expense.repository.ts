import type {
  WorkforceAllocationExpenseRow,
  WorkforceAllocationExpenseRoleRow,
  WorkforceAllocationExpenseSubworkRow,
  WorkforceAllocationRoleBillingPriceRow,
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
} from "@/lib/types/database";
import {
  getActiveWorkforceAllocationAssignments,
  getWorkforceAllocationCostSettings,
  getWorkforceAllocationRoleBillingPrices,
  getWorkforceAllocationRoles,
  getWorkforceAllocationSubworks,
  getWorkforceAllocationWorks,
} from "@/lib/repositories/workforce-allocation.repository";
import type { SupabaseServer } from "@/lib/supabase/types";
import { assertOk } from "@/lib/utils/supabase-result";
import type {
  WorkforceAllocationExpense,
  WorkforceAllocationExpenseDreEmployee,
} from "@/lib/workforce-allocation-expenses";

const EXPENSE_COLUMNS =
  "id, name, description, value_type, value, all_roles, valid_from, valid_to, active, created_at, updated_at, created_by, updated_by";

export type WorkforceAllocationExpenseManagementData = {
  works: WorkforceAllocationWorkRow[];
  subworks: WorkforceAllocationSubworkRow[];
  roles: WorkforceAllocationRoleRow[];
  expenses: WorkforceAllocationExpense[];
};

export type WorkforceAllocationExpenseDreInput = {
  works: WorkforceAllocationWorkRow[];
  subworks: WorkforceAllocationSubworkRow[];
  roles: WorkforceAllocationRoleRow[];
  expenses: WorkforceAllocationExpense[];
  billingPrices: WorkforceAllocationRoleBillingPriceRow[];
  employees: WorkforceAllocationExpenseDreEmployee[];
  hoursByWork: Record<string, number>;
};

export async function getWorkforceAllocationExpenses(
  client: SupabaseServer,
): Promise<WorkforceAllocationExpense[]> {
  const [expenseResult, subworkLinkResult, roleLinkResult] = await Promise.all([
    client
      .from("workforce_allocation_expenses")
      .select(EXPENSE_COLUMNS)
      .order("name", { ascending: true })
      .order("id", { ascending: true }),
    client.from("workforce_allocation_expense_subworks").select("expense_id, subwork_id"),
    client.from("workforce_allocation_expense_roles").select("expense_id, role_id"),
  ]);
  assertOk(expenseResult.error, "Não foi possível carregar as despesas de rateio");
  assertOk(
    subworkLinkResult.error,
    "Não foi possível carregar as aplicações das despesas",
  );
  assertOk(roleLinkResult.error, "Não foi possível carregar as funções das despesas");

  const subworkIdsByExpense = new Map<string, string[]>();
  for (const row of (subworkLinkResult.data ?? []) as WorkforceAllocationExpenseSubworkRow[]) {
    const ids = subworkIdsByExpense.get(row.expense_id) ?? [];
    ids.push(row.subwork_id);
    subworkIdsByExpense.set(row.expense_id, ids);
  }
  const roleIdsByExpense = new Map<string, string[]>();
  for (const row of (roleLinkResult.data ?? []) as WorkforceAllocationExpenseRoleRow[]) {
    const ids = roleIdsByExpense.get(row.expense_id) ?? [];
    ids.push(row.role_id);
    roleIdsByExpense.set(row.expense_id, ids);
  }

  return ((expenseResult.data ?? []) as WorkforceAllocationExpenseRow[]).map((expense) => ({
    ...expense,
    subwork_ids: subworkIdsByExpense.get(expense.id) ?? [],
    role_ids: roleIdsByExpense.get(expense.id) ?? [],
  }));
}

export async function getWorkforceAllocationExpenseManagementData(
  client: SupabaseServer,
): Promise<WorkforceAllocationExpenseManagementData> {
  const [works, subworks, roles, expenses] = await Promise.all([
    getWorkforceAllocationWorks(client),
    getWorkforceAllocationSubworks(client),
    getWorkforceAllocationRoles(client),
    getWorkforceAllocationExpenses(client),
  ]);
  return { works, subworks, roles, expenses };
}

export async function getActiveWorkforceEmployeeIds(
  client: SupabaseServer,
): Promise<Set<string>> {
  const { data, error } = await client.from("employees").select("id").eq("status", "ATIVO");
  assertOk(error, "Não foi possível carregar os funcionários ativos");
  return new Set((data ?? []).map((row) => row.id as string));
}

export async function getWorkforceAllocationExpenseDreInput(
  client: SupabaseServer,
): Promise<WorkforceAllocationExpenseDreInput> {
  const [works, subworks, roles, expenses, billingPrices, assignments, settings, activeEmployeeIds] =
    await Promise.all([
      getWorkforceAllocationWorks(client),
      getWorkforceAllocationSubworks(client),
      getWorkforceAllocationRoles(client),
      getWorkforceAllocationExpenses(client),
      getWorkforceAllocationRoleBillingPrices(client),
      getActiveWorkforceAllocationAssignments(client),
      getWorkforceAllocationCostSettings(client),
      getActiveWorkforceEmployeeIds(client),
    ]);

  const employees: WorkforceAllocationExpenseDreEmployee[] = assignments
    .filter(
      (assignment) =>
        activeEmployeeIds.has(assignment.employeeId),
    )
    .map((assignment) => ({
      id: assignment.employeeId,
      workforce_assignment: {
        workId: assignment.workId,
        subworkId: assignment.subworkId,
        roleId: assignment.roleId,
      },
    }));

  return {
    works,
    subworks,
    roles,
    expenses,
    billingPrices,
    employees,
    hoursByWork: Object.fromEntries(
      settings.map((setting) => [
        setting.work_id,
        Number(setting.hours_per_month) || 160,
      ]),
    ),
  };
}

export async function saveWorkforceAllocationExpense(
  client: SupabaseServer,
  input: {
    id: string | null;
    name: string;
    description: string | null;
    valueType: "FIXO" | "PERCENTUAL";
    value: number;
    allRoles: boolean;
    subworkIds: string[];
    roleIds: string[];
    validFrom: string;
    validTo: string | null;
    active: boolean;
  },
): Promise<string> {
  const { data, error } = await client.rpc("save_workforce_allocation_expense", {
    p_id: input.id,
    p_name: input.name,
    p_description: input.description,
    p_value_type: input.valueType,
    p_value: input.value,
    p_all_roles: input.allRoles,
    p_subwork_ids: input.subworkIds,
    p_role_ids: input.roleIds,
    p_valid_from: input.validFrom,
    p_valid_to: input.validTo,
    p_active: input.active,
  });
  if (error?.code === "P0001") throw new Error(error.message);
  assertOk(error, "Não foi possível salvar a despesa de rateio");
  if (!data) throw new Error("A despesa de rateio não foi retornada após o cadastro.");
  return data;
}

export async function setWorkforceAllocationExpenseActive(
  client: SupabaseServer,
  id: string,
  active: boolean,
): Promise<void> {
  const { error } = await client.rpc("set_workforce_allocation_expense_active", {
    p_id: id,
    p_active: active,
  });
  if (error?.code === "P0001") throw new Error(error.message);
  assertOk(error, "Não foi possível atualizar a situação da despesa de rateio");
}

export async function deleteWorkforceAllocationExpense(
  client: SupabaseServer,
  id: string,
): Promise<void> {
  const { error } = await client.rpc("delete_workforce_allocation_expense", {
    p_id: id,
  });
  if (error?.code === "P0001") throw new Error(error.message);
  assertOk(error, "Não foi possível excluir a despesa de rateio");
}
