import type { SupabaseServer } from "@/lib/supabase/types";
import type {
  CostItemRow,
  WorkforceAllocationBenefitAssignmentRow,
  WorkforceAllocationCostItemRow,
  WorkforceAllocationCostSettingsRow,
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationTaxAssignmentRow,
  WorkforceAllocationWorkRow,
  WorkforceBenefitTableRow,
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
  WorkforceTaxTableItemRow,
  WorkforceTaxTableRow,
} from "@/lib/types/database";
import type {
  WorkforceBenefitTableSummary,
  WorkforceCostDreData,
  WorkforceCostManagementData,
  WorkforceDreAssignment,
  WorkforceDreData,
  WorkforceRoleSummary,
  WorkforceTaxTableSummary,
} from "@/lib/types/workforce-cost";
import {
  getActiveWorkforceAllocationAssignments,
  getWorkforceAllocationCostAssignments,
  getWorkforceAllocationCostItems,
  getWorkforceAllocationCostSettings,
  getWorkforceAllocationRoles,
  getWorkforceRoleSubworkSalaries,
  getWorkforceAllocationSubworks,
  getWorkforceAllocationWorks,
} from "@/lib/repositories/workforce-allocation.repository";
import type {
  DeleteTaxTableInput,
  DeleteTaxTableItemInput,
  SaveBenefitTableOutput,
  SaveCostItemOutput,
  SaveTaxTableItemOutput,
  SaveTaxTableOutput,
  SetBenefitTableActiveInput,
  SetTaxTableActiveInput,
  SetTaxTableItemActiveInput,
} from "@/lib/validators/workforce-cost.schema";
import { getEmployeeRemunerations } from "@/lib/repositories/employee-remunerations.repository";
import { assertOk } from "@/lib/utils/supabase-result";
import {
  resolveEffectiveBenefitTableItems,
  resolveEffectiveTaxTableItems,
} from "@/lib/workforce-costs";

const TAX_TABLE_COLUMNS =
  "id, table_kind, name, description, active, created_at, updated_at, created_by, updated_by";
const TAX_TABLE_ITEM_COLUMNS =
  "id, tax_table_id, code, name, description, value_type, value, base_groups, calc_group, valid_from, valid_to, active, created_at, updated_at, created_by, updated_by";
const BENEFIT_TABLE_COLUMNS =
  "id, code, name, description, vale_alimentacao, vale_refeicao, vale_transporte, plano_saude, seguro_vida, bonificacao, outros_beneficios, active, created_at, updated_at, created_by, updated_by";
const WORKFORCE_COST_PAGE_SIZE = 1000;

function costItemCode(name: string): string {
  const code = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleUpperCase("pt-BR")
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60)
    .replace(/_+$/g, "");
  return code || "DESPESA";
}

async function collectAllWorkforceCostPages<T>(
  fetchPage: (
    from: number,
    to: number,
  ) => Promise<{ data: T[] | null; error: { message: string } | null }>,
  context: string,
): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await fetchPage(from, from + WORKFORCE_COST_PAGE_SIZE - 1);
    assertOk(error, context);
    const page = data ?? [];
    rows.push(...page);
    if (page.length < WORKFORCE_COST_PAGE_SIZE) break;
    from += page.length;
  }

  return rows;
}

export const OPEN_VACANCY_STATUSES = [
  "VAGAS_ABERTAS",
  "TRIAGEM",
  "ENTREVISTA",
  "AGENDAMENTO_ASO",
  "INTEGRACAO",
] as const;

export function isOpenVacancyStatus(status: string): boolean {
  return (OPEN_VACANCY_STATUSES as readonly string[]).includes(status);
}

type CurrentCostData = {
  works: WorkforceAllocationWorkRow[];
  subworks: WorkforceAllocationSubworkRow[];
  roles: WorkforceAllocationRoleRow[];
  items: WorkforceAllocationCostItemRow[];
  settings: WorkforceAllocationCostSettingsRow[];
  taxAssignments: WorkforceAllocationTaxAssignmentRow[];
  benefitAssignments: WorkforceAllocationBenefitAssignmentRow[];
  taxTables: WorkforceTaxTableRow[];
  taxItems: WorkforceTaxTableItemRow[];
  benefitTables: WorkforceBenefitTableRow[];
};

async function loadCurrentCostData(client: SupabaseServer): Promise<CurrentCostData> {
  const [
    works,
    subworks,
    roles,
    items,
    assignments,
    settings,
    taxTableResult,
    taxTableItemResult,
    benefitTableResult,
  ] = await Promise.all([
    getWorkforceAllocationWorks(client),
    getWorkforceAllocationSubworks(client),
    getWorkforceAllocationRoles(client),
    getWorkforceAllocationCostItems(client),
    getWorkforceAllocationCostAssignments(client),
    getWorkforceAllocationCostSettings(client),
    client.from("workforce_tax_tables").select(TAX_TABLE_COLUMNS).order("name", { ascending: true }),
    client
      .from("workforce_tax_table_items")
      .select(TAX_TABLE_ITEM_COLUMNS)
      .order("name", { ascending: true }),
    client.from("workforce_benefit_tables").select(BENEFIT_TABLE_COLUMNS).order("name", { ascending: true }),
  ]);
  assertOk(taxTableResult.error, "Não foi possível carregar as tabelas tributárias");
  assertOk(taxTableItemResult.error, "Não foi possível carregar os itens das tabelas tributárias");
  assertOk(benefitTableResult.error, "Não foi possível carregar as tabelas de benefícios");

  return {
    works,
    subworks,
    roles,
    items,
    settings,
    taxAssignments: assignments.taxAssignments,
    benefitAssignments: assignments.benefitAssignments,
    taxTables: (taxTableResult.data ?? []) as unknown as WorkforceTaxTableRow[],
    taxItems: (taxTableItemResult.data ?? []) as unknown as WorkforceTaxTableItemRow[],
    benefitTables: (benefitTableResult.data ?? []) as unknown as WorkforceBenefitTableRow[],
  };
}

function roleSummaries(
  roles: readonly WorkforceAllocationRoleRow[],
  works: readonly WorkforceAllocationWorkRow[],
  subworks: readonly WorkforceAllocationSubworkRow[],
): WorkforceRoleSummary[] {
  const workNameById = new Map(works.map((work) => [work.id, work.name]));
  const subworkNameById = new Map(subworks.map((subwork) => [subwork.id, subwork.name]));
  return roles
    .map((role) => ({
      ...role,
      work_name: workNameById.get(role.work_id) ?? "Obra não encontrada",
      subwork_name: role.subwork_id ? subworkNameById.get(role.subwork_id) ?? null : null,
    }))
    .sort((left, right) =>
      `${left.work_name} ${left.name} ${left.level}`.localeCompare(
        `${right.work_name} ${right.name} ${right.level}`,
        "pt-BR",
      ),
    );
}

function summarizeTaxTables(
  tables: readonly WorkforceTaxTableRow[],
  assignments: readonly WorkforceAllocationTaxAssignmentRow[],
  referenceDate: string,
): WorkforceTaxTableSummary[] {
  const assignedByTable = new Map<string, string[]>();
  for (const assignment of assignments) {
    if (
      assignment.valid_from > referenceDate ||
      (assignment.valid_to && assignment.valid_to < referenceDate)
    ) continue;
    const subworkIds = assignedByTable.get(assignment.tax_table_id) ?? [];
    subworkIds.push(assignment.subwork_id);
    assignedByTable.set(assignment.tax_table_id, subworkIds);
  }
  return tables
    .map((table) => ({
      ...table,
      assigned_subwork_ids: assignedByTable.get(table.id) ?? [],
    }))
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
}

function summarizeBenefitTables(
  tables: readonly WorkforceBenefitTableRow[],
  assignments: readonly WorkforceAllocationBenefitAssignmentRow[],
  referenceDate: string,
): WorkforceBenefitTableSummary[] {
  const assignedByTable = new Map<string, string[]>();
  for (const assignment of assignments) {
    if (
      assignment.valid_from > referenceDate ||
      (assignment.valid_to && assignment.valid_to < referenceDate)
    ) continue;
    const subworkIds = assignedByTable.get(assignment.benefit_table_id) ?? [];
    subworkIds.push(assignment.subwork_id);
    assignedByTable.set(assignment.benefit_table_id, subworkIds);
  }
  return tables
    .map((table) => ({
      ...table,
      assigned_subwork_ids: assignedByTable.get(table.id) ?? [],
    }))
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
}

function hoursByWork(settings: readonly WorkforceAllocationCostSettingsRow[]): Record<string, number> {
  return Object.fromEntries(
    settings.map((setting) => [setting.work_id, Number(setting.hours_per_month) || 160]),
  );
}

function assignmentsByEmployee(
  assignments: readonly (WorkforceDreAssignment & { employeeId: string })[],
): Map<string, WorkforceDreAssignment> {
  return new Map(assignments.map((assignment) => [assignment.employeeId, assignment]));
}

function resolvedCostItems(data: CurrentCostData, referenceDate: string): CostItemRow[] {
  return [
    // A categoria OUTRA_DESPESA da estrutura legada foi substituída pelo novo
    // rateio por sub-obras (workforce_allocation_expenses). Os registros
    // permanecem preservados no banco, mas não entram mais nos custos/DRE.
    ...data.items.filter((item) => item.category !== "OUTRA_DESPESA"),
    ...resolveEffectiveTaxTableItems({
      tables: data.taxTables,
      items: data.taxItems,
      assignments: data.taxAssignments,
      referenceDate,
    }),
    ...resolveEffectiveBenefitTableItems({
      tables: data.benefitTables,
      assignments: data.benefitAssignments,
      referenceDate,
    }),
  ];
}

export async function getWorkforceCostManagementData(
  client: SupabaseServer,
): Promise<WorkforceCostManagementData> {
  return getIndependentWorkforceCostManagementData(client);
}

export async function getIndependentWorkforceCostManagementData(
  client: SupabaseServer,
): Promise<WorkforceCostManagementData> {
  const current = await loadCurrentCostData(client);
  const referenceDate = new Date().toISOString().slice(0, 10);
  return {
    works: current.works,
    subworks: current.subworks,
    roles: roleSummaries(current.roles, current.works, current.subworks),
    items: resolvedCostItems(current, referenceDate),
    taxTables: summarizeTaxTables(current.taxTables, current.taxAssignments, referenceDate),
    taxTableItems: current.taxItems,
    taxAssignments: current.taxAssignments,
    benefitTables: summarizeBenefitTables(
      current.benefitTables,
      current.benefitAssignments,
      referenceDate,
    ),
    benefitAssignments: current.benefitAssignments,
    settings: current.settings,
    hoursByWork: hoursByWork(current.settings),
  };
}

export async function getWorkforceDreData(client: SupabaseServer): Promise<WorkforceDreData> {
  const [employeeResult, assignments, current] = await Promise.all([
    client
      .from("employees")
      .select("id, name")
      .eq("status", "ATIVO")
      .order("name", { ascending: true }),
    getActiveWorkforceAllocationAssignments(client),
    loadCurrentCostData(client),
  ]);
  assertOk(employeeResult.error, "Não foi possível carregar os funcionários alocados");
  const assignmentByEmployee = assignmentsByEmployee(assignments);
  return {
    works: current.works,
    subworks: current.subworks,
    employees: (employeeResult.data ?? []).map((employee) => ({
      id: employee.id,
      name: employee.name,
      workforce_assignment: assignmentByEmployee.get(employee.id) ?? null,
    })),
    roles: roleSummaries(current.roles, current.works, current.subworks),
    items: resolvedCostItems(current, new Date().toISOString().slice(0, 10)),
    hoursByWork: hoursByWork(current.settings),
  };
}

export async function getWorkforceCostDreData(
  client: SupabaseServer,
): Promise<WorkforceCostDreData> {
  const [
    employeeResult,
    remunerations,
    current,
    workforceAssignments,
    epis,
    roleEpis,
    roleSubworkSalaries,
  ] = await Promise.all([
    client
      .from("employees")
      .select("id, name, registered_function")
      .eq("status", "ATIVO")
      .order("name", { ascending: true }),
    getEmployeeRemunerations(client),
    loadCurrentCostData(client),
    getActiveWorkforceAllocationAssignments(client),
    collectAllWorkforceCostPages<WorkforceEpiRow>(
      async (from, to) => {
        const { data, error } = await client
          .from("workforce_epis")
          .select("id, name, ca, estimated_value, active, created_at, updated_at, created_by, updated_by")
          .order("id", { ascending: true })
          .range(from, to);
        return { data: data as unknown as WorkforceEpiRow[] | null, error };
      },
      "Não foi possível carregar o catálogo de EPIs",
    ),
    collectAllWorkforceCostPages<WorkforceRoleEpiRow>(
      async (from, to) => {
        const { data, error } = await client
          .from("workforce_role_epis")
          .select("id, role_id, epi_id, replacement_frequency, created_at, updated_at, created_by, updated_by")
          .order("id", { ascending: true })
          .range(from, to);
        return { data: data as unknown as WorkforceRoleEpiRow[] | null, error };
      },
      "Não foi possível carregar os vínculos de EPIs dos cargos",
    ),
    getWorkforceRoleSubworkSalaries(client),
  ]);
  assertOk(employeeResult.error, "Não foi possível carregar os funcionários alocados");
  const assignmentByEmployee = assignmentsByEmployee(workforceAssignments);
  return {
    works: current.works,
    subworks: current.subworks,
    workforceRoles: current.roles,
    roleSubworkSalaries,
    employees: (employeeResult.data ?? []).map((employee) => ({
      id: employee.id,
      name: employee.name,
      registered_function: employee.registered_function,
      workforce_assignment: assignmentByEmployee.get(employee.id) ?? null,
    })),
    remunerations,
    taxTables: current.taxTables,
    taxTableItems: current.taxItems,
    taxAssignments: current.taxAssignments,
    benefitTables: current.benefitTables,
    benefitAssignments: current.benefitAssignments,
    epis,
    roleEpis,
  };
}

export async function getOpenVacancyCountsByPosition(
  client: SupabaseServer,
): Promise<Map<string, number>> {
  const { data, error } = await client
    .from("recruitment_vacancies")
    .select("id, workforce_position_id, status")
    .not("workforce_position_id", "is", null);
  assertOk(error, "Não foi possível carregar as vagas em aberto");
  const counts = new Map<string, number>();
  for (const vacancy of data ?? []) {
    if (!vacancy.workforce_position_id || !isOpenVacancyStatus(vacancy.status)) continue;
    counts.set(
      vacancy.workforce_position_id,
      (counts.get(vacancy.workforce_position_id) ?? 0) + 1,
    );
  }
  return counts;
}

export async function saveWorkforceAllocationCostItem(
  client: SupabaseServer,
  input: SaveCostItemOutput,
  userId: string,
): Promise<string> {
  const { data: subwork, error: subworkError } = await client
    .from("workforce_allocation_subworks")
    .select("id, work_id, active")
    .eq("id", input.subworkId)
    .maybeSingle();
  assertOk(subworkError, "Não foi possível validar a sub-obra da Estrutura Atual");
  if (!subwork || !subwork.active) {
    throw new Error("Selecione uma sub-obra ativa da Estrutura Atual.");
  }
  if (input.roleId) {
    const { data: role, error: roleError } = await client
      .from("workforce_allocation_roles")
      .select("id, work_id")
      .eq("id", input.roleId)
      .maybeSingle();
    assertOk(roleError, "Não foi possível validar o cargo do custo");
    if (!role || role.work_id !== subwork.work_id) {
      throw new Error("O cargo do custo pertence a outra obra.");
    }
  }
  const values = {
    work_id: subwork.work_id,
    subwork_id: input.subworkId,
    role_id: input.roleId ?? null,
    category: input.category,
    code: input.code.trim() || costItemCode(input.name),
    name: input.name,
    description: input.description || null,
    value_type: input.valueType,
    value: input.value,
    base_groups: input.baseGroups ?? [],
    calc_group: input.calcGroup ?? null,
    valid_from: input.validFrom,
    valid_to: input.validTo || null,
    active: input.active ?? true,
    updated_by: userId,
  };
  if (input.id) {
    const { error } = await client
      .from("workforce_allocation_cost_items")
      .update(values)
      .eq("id", input.id)
      .select("id")
      .single();
    if (error?.code === "23505") throw new Error("Já existe um custo com esse código para a sub-obra/cargo.");
    assertOk(error, "Não foi possível salvar o custo da Estrutura Atual");
    return input.id;
  }
  const { data, error } = await client
    .from("workforce_allocation_cost_items")
    .insert({ ...values, created_by: userId })
    .select("id")
    .single();
  if (error?.code === "23505") throw new Error("Já existe um custo com esse código para a sub-obra/cargo.");
  assertOk(error, "Não foi possível cadastrar o custo da Estrutura Atual");
  if (!data) throw new Error("O custo não foi retornado após o cadastro.");
  return data.id;
}

export async function setWorkforceAllocationCostItemActive(
  client: SupabaseServer,
  id: string,
  active: boolean,
  userId: string,
): Promise<void> {
  const { error } = await client
    .from("workforce_allocation_cost_items")
    .update({ active, updated_by: userId })
    .eq("id", id)
    .select("id")
    .single();
  assertOk(error, "Não foi possível atualizar o custo da Estrutura Atual");
}

export async function deleteWorkforceAllocationCostItem(
  client: SupabaseServer,
  id: string,
): Promise<void> {
  const { error } = await client
    .from("workforce_allocation_cost_items")
    .delete()
    .eq("id", id)
    .select("id")
    .single();
  assertOk(error, "Não foi possível excluir o custo da Estrutura Atual");
}

export async function saveWorkforceTaxTable(
  client: SupabaseServer,
  input: SaveTaxTableOutput,
): Promise<string> {
  const { data, error } = await client.rpc("save_workforce_tax_table_with_rates", {
    p_table_kind: input.tableKind,
    p_table_id: input.id ?? null,
    p_name: input.name,
    p_description: input.description || null,
    p_rates: input.rates,
  });
  assertOk(error, "Não foi possível salvar a tabela tributária e suas alíquotas");
  if (!data) throw new Error("A tabela tributária não foi retornada após o cadastro.");
  return data;
}

export async function setWorkforceTaxTableActive(
  client: SupabaseServer,
  input: SetTaxTableActiveInput,
  userId: string,
): Promise<void> {
  const { error } = await client
    .from("workforce_tax_tables")
    .update({ active: input.active, updated_by: userId })
    .eq("id", input.id)
    .select("id")
    .single();
  assertOk(error, "Não foi possível atualizar a tabela tributária");
}

export async function deleteWorkforceTaxTable(
  client: SupabaseServer,
  input: DeleteTaxTableInput,
): Promise<void> {
  const { error } = await client.rpc("delete_workforce_tax_table", {
    p_table_id: input.id,
    p_table_kind: input.tableKind,
  });
  assertOk(error, "Não foi possível excluir a tabela tributária");
}

export async function saveWorkforceTaxTableItem(
  client: SupabaseServer,
  input: SaveTaxTableItemOutput,
  userId: string,
): Promise<string> {
  const values = {
    tax_table_id: input.taxTableId,
    name: input.name,
    description: input.description || null,
    value_type: input.valueType,
    value: input.value,
    base_groups: input.baseGroups ?? [],
    calc_group: input.calcGroup ?? null,
    valid_from: input.validFrom,
    valid_to: input.validTo || null,
    active: input.active ?? true,
    updated_by: userId,
  };
  if (input.id) {
    const { error } = await client
      .from("workforce_tax_table_items")
      .update({ ...values, ...(input.code.trim() ? { code: input.code } : {}) })
      .eq("id", input.id)
      .select("id")
      .single();
    if (error?.code === "23505") throw new Error("Já existe um encargo com esse código nesta tabela.");
    assertOk(error, "Não foi possível atualizar o encargo");
    return input.id;
  }
  const { data, error } = await client
    .from("workforce_tax_table_items")
    .insert({ ...values, code: input.code.trim(), created_by: userId })
    .select("id")
    .single();
  if (error?.code === "23505") throw new Error("Já existe um encargo com esse código nesta tabela.");
  assertOk(error, "Não foi possível cadastrar o encargo");
  if (!data) throw new Error("O encargo não foi retornado após o cadastro.");
  return data.id;
}

export async function setWorkforceTaxTableItemActive(
  client: SupabaseServer,
  input: SetTaxTableItemActiveInput,
  userId: string,
): Promise<void> {
  const { error } = await client
    .from("workforce_tax_table_items")
    .update({ active: input.active, updated_by: userId })
    .eq("id", input.id)
    .select("id")
    .single();
  assertOk(error, "Não foi possível atualizar o encargo");
}

export async function deleteWorkforceTaxTableItem(
  client: SupabaseServer,
  input: DeleteTaxTableItemInput,
): Promise<void> {
  const { error } = await client
    .from("workforce_tax_table_items")
    .delete()
    .eq("id", input.id)
    .select("id")
    .single();
  assertOk(error, "Não foi possível excluir o encargo");
}

export async function saveWorkforceBenefitTable(
  client: SupabaseServer,
  input: SaveBenefitTableOutput,
): Promise<string> {
  const { data, error } = await client.rpc("save_workforce_benefit_table", {
    p_table_id: input.id ?? null,
    p_name: input.name,
    p_description: input.description || null,
    p_benefits: input.benefits,
  });
  assertOk(error, "Não foi possível salvar a tabela de benefícios");
  if (!data) throw new Error("A tabela de benefícios não foi retornada.");
  return data;
}

export async function setWorkforceBenefitTableActive(
  client: SupabaseServer,
  input: SetBenefitTableActiveInput,
  userId: string,
): Promise<void> {
  const { error } = await client
    .from("workforce_benefit_tables")
    .update({ active: input.active, updated_by: userId })
    .eq("id", input.id)
    .select("id")
    .single();
  assertOk(error, "Não foi possível atualizar a tabela de benefícios");
}
