import type { SupabaseServer } from "@/lib/supabase/types";
import type {
  CostItemRow,
  EmployeeAllocationNodeRow,
  WorkforceBenefitTableAssignmentRow,
  WorkforceBenefitTableRow,
  RecruitmentFunctionRow,
  RecruitmentApprovedRoleRow,
  WorkforceTaxTableAssignmentRow,
  WorkforceTaxTableItemRow,
  WorkforceTaxTableRow,
  WorkforceCostSettingsRow,
  WorkforceAllocationWorkRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationRoleRow,
  WorkforceAllocationCostItemRow,
  WorkforceAllocationTaxAssignmentRow,
  WorkforceAllocationBenefitAssignmentRow,
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
} from "@/lib/types/database";
import type {
  WorkforceClientSummary,
  WorkforceCostManagementData,
  WorkforceDreAssignment,
  WorkforceDreData,
  WorkforceFunctionSummary,
  WorkforceBenefitTableSummary,
  WorkforceCostDreData,
  WorkforceRoleSummary,
  WorkforceTaxTableSummary,
} from "@/lib/types/workforce-cost";
import {
  createEmployeeAllocationNode,
  getEmployeeAllocationNodeById,
  getEmployeeAllocationNodes,
  setEmployeeAllocationNodeActive,
  updateEmployeeAllocationNode,
} from "@/lib/repositories/employee-allocation.repository";
import {
  getActiveWorkforceAllocationAssignments,
  getWorkforceAllocationCostAssignments,
  getWorkforceAllocationCostItems,
  getWorkforceAllocationCostSettings,
  getWorkforceAllocationRoles,
  getWorkforceAllocationSubworks,
  getWorkforceAllocationWorks,
} from "@/lib/repositories/workforce-allocation.repository";
import type {
  CreateCostClientInput,
  CreateWorkLocationInput,
  SaveCostItemOutput,
  SaveWorkforceCostSettingsInput,
  UpdateWorkLocationInput,
  DeleteTaxTableInput,
  DeleteTaxTableItemInput,
  SaveTaxTableItemOutput,
  SaveTaxTableOutput,
  SaveTaxTableLocationsInput,
  SetTaxTableActiveInput,
  SetTaxTableItemActiveInput,
  SaveBenefitTableOutput,
  SaveBenefitTableLocationsInput,
  SetBenefitTableActiveInput,
  CreateWorkforceFunctionWithLevelsOutput,
  SaveLocationCostTablesInput,
} from "@/lib/validators/workforce-cost.schema";
import type {
  CreateRecruitmentFunctionInput,
  CreateRecruitmentFunctionLevelInput,
  UpdateRecruitmentFunctionInput,
  UpdateRecruitmentFunctionLevelInput,
} from "@/lib/validators/recruitment.schema";
import { setRecruitmentApprovedRoleActive } from "@/lib/repositories/recruitment.repository";
import { getEmployeeRemunerations } from "@/lib/repositories/employee-remunerations.repository";
import { assertOk } from "@/lib/utils/supabase-result";
import {
  REFERENCE_COST_ITEMS,
  REFERENCE_TAX_TABLE_RATES,
  resolveEffectiveBenefitTableItems,
  resolveEffectiveTaxTableItems,
} from "@/lib/workforce-costs";

const COST_ITEM_COLUMNS =
  "id, client_id, location_id, role_id, category, code, name, description, value_type, value, base_groups, calc_group, valid_from, valid_to, active, created_at, updated_at, created_by, updated_by";
const SETTINGS_COLUMNS = "client_id, hours_per_month, created_at, updated_at, updated_by";
const ROLE_COLUMNS =
  "id, function_id, client_id, name, description, level, base_salary, allocation_location_id, active, created_at, updated_at, created_by, updated_by";
const FUNCTION_COLUMNS = "id, client_id, name, description, created_at, updated_at, created_by, updated_by";
const TAX_TABLE_COLUMNS = "id, table_kind, name, description, active, created_at, updated_at, created_by, updated_by";
const TAX_TABLE_ITEM_COLUMNS =
  "id, tax_table_id, code, name, description, value_type, value, base_groups, calc_group, valid_from, valid_to, active, created_at, updated_at, created_by, updated_by";
const TAX_ASSIGNMENT_COLUMNS =
  "id, client_id, location_id, tax_table_id, valid_from, valid_to, updated_at, updated_by";
const BENEFIT_TABLE_COLUMNS =
  "id, code, name, description, vale_alimentacao, vale_refeicao, vale_transporte, plano_saude, seguro_vida, bonificacao, outros_beneficios, active, created_at, updated_at, created_by, updated_by";
const BENEFIT_ASSIGNMENT_COLUMNS =
  "id, client_id, location_id, benefit_table_id, valid_from, valid_to, updated_at, updated_by";

/** Status do recrutamento que representam vaga em aberto. */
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

function toClientSummaries(
  nodes: readonly EmployeeAllocationNodeRow[],
): WorkforceClientSummary[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return nodes
    .filter((node) => node.node_type === "CLIENT" && node.parent_id === null)
    .map((client) => ({
      id: client.id,
      name: client.name,
      active: client.active,
      locations: nodes
        .filter(
          (node) =>
            node.node_type === "LOCATION" &&
            node.parent_id === client.id &&
            byId.has(client.id),
        )
        .map((location) => ({
          id: location.id,
          name: location.name,
          active: location.active,
          location_leader: location.location_leader,
          location_supervisor: location.location_supervisor,
        }))
        .sort((left, right) => left.name.localeCompare(right.name, "pt-BR")),
    }))
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
}

function toRoleSummaries(
  roles: readonly RecruitmentApprovedRoleRow[],
  nodes: readonly EmployeeAllocationNodeRow[],
  functions: readonly RecruitmentFunctionRow[],
): WorkforceRoleSummary[] {
  const clientNames = new Map(
    nodes.filter((node) => node.node_type === "CLIENT").map((node) => [node.id, node.name]),
  );
  const locationNames = new Map(
    nodes.filter((node) => node.node_type === "LOCATION").map((node) => [node.id, node.name]),
  );
  const functionsById = new Map(functions.map((fn) => [fn.id, fn]));
  return roles
    .map((role) => {
      const fn = functionsById.get(role.function_id);
      return {
        ...role,
        name: fn?.name ?? role.name,
        function_name: fn?.name ?? role.name,
        function_description: fn?.description ?? null,
        client_name: role.client_id
          ? (clientNames.get(role.client_id) ?? "Obra não encontrada")
          : "Todas as empresas",
        location_name: role.allocation_location_id
          ? (locationNames.get(role.allocation_location_id) ?? null)
          : null,
      };
    })
    .sort((left, right) =>
      `${left.client_name} ${left.name} ${left.level}`.localeCompare(
        `${right.client_name} ${right.name} ${right.level}`,
        "pt-BR",
      ),
    );
}

function toFunctionSummaries(
  functions: readonly RecruitmentFunctionRow[],
  nodes: readonly EmployeeAllocationNodeRow[],
): WorkforceFunctionSummary[] {
  const clientNames = new Map(
    nodes.filter((node) => node.node_type === "CLIENT").map((node) => [node.id, node.name]),
  );
  return functions
    .map((fn) => ({
      ...fn,
      client_name: fn.client_id
        ? (clientNames.get(fn.client_id) ?? "Obra não encontrada")
        : "Todas as empresas",
    }))
    .sort((left, right) =>
      `${left.client_name} ${left.name}`.localeCompare(`${right.client_name} ${right.name}`, "pt-BR"),
    );
}

function virtualAllocationNodes(
  works: readonly WorkforceAllocationWorkRow[],
  subworks: readonly WorkforceAllocationSubworkRow[],
): EmployeeAllocationNodeRow[] {
  const timestamp = new Date(0).toISOString();
  return [
    ...works.map((work) => ({
      id: work.id,
      company_code: "WORKFORCE",
      company_name: "Nova estrutura",
      parent_id: null,
      node_type: "CLIENT" as const,
      name: work.name,
      location_leader: null,
      location_supervisor: null,
      role_id: null,
      active: work.active,
      sort_order: work.sort_order,
      created_at: work.created_at || timestamp,
      updated_at: work.updated_at || timestamp,
      created_by: work.created_by,
      updated_by: work.updated_by,
    })),
    ...subworks.map((subwork) => ({
      id: subwork.id,
      company_code: "WORKFORCE",
      company_name: "Nova estrutura",
      parent_id: subwork.work_id,
      node_type: "LOCATION" as const,
      name: subwork.name,
      location_leader: null,
      location_supervisor: null,
      role_id: null,
      active: subwork.active,
      sort_order: subwork.sort_order,
      created_at: subwork.created_at || timestamp,
      updated_at: subwork.updated_at || timestamp,
      created_by: subwork.created_by,
      updated_by: subwork.updated_by,
    })),
  ];
}

function allocationRoleAsRecruitmentRole(role: WorkforceAllocationRoleRow): RecruitmentApprovedRoleRow {
  return {
    id: role.id,
    function_id: role.id,
    client_id: role.work_id,
    name: role.name,
    description: role.description,
    level: role.level,
    base_salary: role.base_salary,
    allocation_location_id: role.subwork_id,
    active: role.active,
    created_at: role.created_at,
    updated_at: role.updated_at,
    created_by: role.created_by,
    updated_by: role.updated_by,
  };
}

function allocationCostItemAsLegacyItem(item: WorkforceAllocationCostItemRow): CostItemRow {
  return {
    id: item.id,
    client_id: item.work_id,
    location_id: item.subwork_id,
    role_id: item.role_id,
    category: item.category,
    code: item.code,
    name: item.name,
    description: item.description,
    value_type: item.value_type,
    value: item.value,
    base_groups: item.base_groups,
    calc_group: item.calc_group,
    valid_from: item.valid_from,
    valid_to: item.valid_to,
    active: item.active,
    created_at: item.created_at,
    updated_at: item.updated_at,
    created_by: item.created_by,
    updated_by: item.updated_by,
  };
}

function allocationTaxAssignmentsAsLegacy(
  assignments: readonly WorkforceAllocationTaxAssignmentRow[],
): WorkforceTaxTableAssignmentRow[] {
  return assignments.map((assignment) => ({
    id: assignment.id,
    client_id: assignment.work_id,
    location_id: assignment.subwork_id,
    tax_table_id: assignment.tax_table_id,
    valid_from: assignment.valid_from,
    valid_to: assignment.valid_to,
    updated_at: assignment.updated_at,
    updated_by: assignment.updated_by,
  }));
}

function allocationBenefitAssignmentsAsLegacy(
  assignments: readonly WorkforceAllocationBenefitAssignmentRow[],
): WorkforceBenefitTableAssignmentRow[] {
  return assignments.map((assignment) => ({
    id: assignment.id,
    client_id: assignment.work_id,
    location_id: assignment.subwork_id,
    benefit_table_id: assignment.benefit_table_id,
    valid_from: assignment.valid_from,
    valid_to: assignment.valid_to,
    updated_at: assignment.updated_at,
    updated_by: assignment.updated_by,
  }));
}

async function loadIndependentWorkforceCostData(client: SupabaseServer) {
  const [
    works,
    subworks,
    roles,
    costItems,
    assignments,
    settings,
  ] = await Promise.all([
    getWorkforceAllocationWorks(client),
    getWorkforceAllocationSubworks(client),
    getWorkforceAllocationRoles(client),
    getWorkforceAllocationCostItems(client),
    getWorkforceAllocationCostAssignments(client),
    getWorkforceAllocationCostSettings(client),
  ]);
  const mappedSettings = settings.map((setting) => ({
    client_id: setting.work_id,
    hours_per_month: setting.hours_per_month,
    created_at: setting.created_at,
    updated_at: setting.updated_at,
    updated_by: setting.updated_by,
  })) as WorkforceCostSettingsRow[];
  return {
    nodes: virtualAllocationNodes(works, subworks),
    roles: roles.map(allocationRoleAsRecruitmentRole),
    items: costItems.map(allocationCostItemAsLegacyItem),
    settings: mappedSettings,
    taxAssignments: allocationTaxAssignmentsAsLegacy(assignments.taxAssignments),
    benefitAssignments: allocationBenefitAssignmentsAsLegacy(assignments.benefitAssignments),
  };
}

function summarizeTaxTables(
  taxTables: readonly WorkforceTaxTableRow[],
  assignments: readonly WorkforceTaxTableAssignmentRow[],
  referenceDate: string,
): WorkforceTaxTableSummary[] {
  const locationIdsByTable = new Map<string, string[]>();
  for (const assignment of assignments) {
    if (!assignment.location_id) continue;
    if (
      assignment.valid_from > referenceDate ||
      (assignment.valid_to && assignment.valid_to < referenceDate)
    ) continue;
    const locationIds = locationIdsByTable.get(assignment.tax_table_id) ?? [];
    locationIds.push(assignment.location_id);
    locationIdsByTable.set(assignment.tax_table_id, locationIds);
  }
  return taxTables
    .map((table) => ({
      ...table,
      assigned_location_ids: locationIdsByTable.get(table.id) ?? [],
    }))
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
}

function summarizeBenefitTables(
  benefitTables: readonly WorkforceBenefitTableRow[],
  assignments: readonly WorkforceBenefitTableAssignmentRow[],
  referenceDate: string,
): WorkforceBenefitTableSummary[] {
  const locationIdsByTable = new Map<string, string[]>();
  for (const assignment of assignments) {
    if (!assignment.location_id) continue;
    if (
      assignment.valid_from > referenceDate ||
      (assignment.valid_to && assignment.valid_to < referenceDate)
    ) continue;
    const locationIds = locationIdsByTable.get(assignment.benefit_table_id) ?? [];
    locationIds.push(assignment.location_id);
    locationIdsByTable.set(assignment.benefit_table_id, locationIds);
  }
  return benefitTables
    .map((table) => ({
      ...table,
      assigned_location_ids: locationIdsByTable.get(table.id) ?? [],
    }))
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
}

function hoursMap(settings: readonly WorkforceCostSettingsRow[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const setting of settings) {
    result[setting.client_id] = Number(setting.hours_per_month) || 160;
  }
  return result;
}

/** 140: vínculo ativo da nova estrutura indexado por funcionário. */
function workforceAssignmentsByEmployee(
  assignments: readonly (WorkforceDreAssignment & { employeeId: string })[],
): Map<string, WorkforceDreAssignment> {
  return new Map(assignments.map((assignment) => [assignment.employeeId, assignment]));
}

export async function getWorkforceCostManagementData(
  client: SupabaseServer,
): Promise<WorkforceCostManagementData> {
  const [
    nodes,
    functionResult,
    roleResult,
    itemResult,
    settingResult,
    taxTableResult,
    taxTableItemResult,
    taxAssignmentResult,
    benefitTableResult,
    benefitAssignmentResult,
  ] = await Promise.all([
    getEmployeeAllocationNodes(client),
    client.from("recruitment_functions").select(FUNCTION_COLUMNS).order("name", { ascending: true }),
    client.from("recruitment_approved_roles").select(ROLE_COLUMNS).order("name", { ascending: true }),
    client.from("cost_items").select(COST_ITEM_COLUMNS).order("category").order("name"),
    client.from("workforce_cost_settings").select(SETTINGS_COLUMNS),
    client.from("workforce_tax_tables").select(TAX_TABLE_COLUMNS).order("name", { ascending: true }),
    client.from("workforce_tax_table_items").select(TAX_TABLE_ITEM_COLUMNS).order("name", { ascending: true }),
    client.from("workforce_tax_table_assignments").select(TAX_ASSIGNMENT_COLUMNS),
    client.from("workforce_benefit_tables").select(BENEFIT_TABLE_COLUMNS).order("name", { ascending: true }),
    client.from("workforce_benefit_table_assignments").select(BENEFIT_ASSIGNMENT_COLUMNS),
  ]);
  assertOk(functionResult.error, "Não foi possível carregar as funções");
  assertOk(roleResult.error, "Não foi possível carregar os cargos");
  assertOk(itemResult.error, "Não foi possível carregar os componentes de custo");
  assertOk(settingResult.error, "Não foi possível carregar os parâmetros de custo");
  assertOk(taxTableResult.error, "Não foi possível carregar as tabelas tributárias");
  assertOk(taxTableItemResult.error, "Não foi possível carregar os itens das tabelas tributárias");
  assertOk(taxAssignmentResult.error, "Não foi possível carregar os vínculos tributários das obras");
  assertOk(benefitTableResult.error, "Não foi possível carregar as tabelas de benefícios");
  assertOk(benefitAssignmentResult.error, "Não foi possível carregar os vínculos de benefícios das obras");

  const settings = (settingResult.data ?? []) as unknown as WorkforceCostSettingsRow[];
  const functions = (functionResult.data ?? []) as unknown as RecruitmentFunctionRow[];
  const taxTables = (taxTableResult.data ?? []) as unknown as WorkforceTaxTableRow[];
  const taxTableItems = (taxTableItemResult.data ?? []) as unknown as WorkforceTaxTableItemRow[];
  const taxAssignments = (taxAssignmentResult.data ?? []) as unknown as WorkforceTaxTableAssignmentRow[];
  const benefitTables = (benefitTableResult.data ?? []) as unknown as WorkforceBenefitTableRow[];
  const benefitAssignments = (benefitAssignmentResult.data ?? []) as unknown as WorkforceBenefitTableAssignmentRow[];
  const legacyCostItems = (itemResult.data ?? []) as unknown as CostItemRow[];
  const referenceDate = new Date().toISOString().slice(0, 10);
  return {
    clients: toClientSummaries(nodes),
    functions: toFunctionSummaries(functions, nodes),
    roles: toRoleSummaries(
      (roleResult.data ?? []) as unknown as RecruitmentApprovedRoleRow[],
      nodes,
      functions,
    ),
    items: [
      ...legacyCostItems.filter((item) => item.category !== "TRIBUTO" || item.role_id !== null),
      ...resolveEffectiveTaxTableItems({
        tables: taxTables,
        items: taxTableItems,
        assignments: taxAssignments,
        referenceDate,
      }),
      ...resolveEffectiveBenefitTableItems({
        tables: benefitTables,
        assignments: benefitAssignments,
        referenceDate,
      }),
    ],
    taxTables: summarizeTaxTables(taxTables, taxAssignments, referenceDate),
    taxTableItems,
    taxAssignments,
    benefitTables: summarizeBenefitTables(benefitTables, benefitAssignments, referenceDate),
    benefitAssignments,
    settings,
    hoursByClient: hoursMap(settings),
  };
}

export async function getIndependentWorkforceCostManagementData(
  client: SupabaseServer,
): Promise<WorkforceCostManagementData> {
  const [
    works,
    subworks,
    allocationRoles,
    allocationItems,
    allocationAssignments,
    settingsResult,
    taxTableResult,
    taxTableItemResult,
    benefitTableResult,
  ] = await Promise.all([
    getWorkforceAllocationWorks(client),
    getWorkforceAllocationSubworks(client),
    getWorkforceAllocationRoles(client),
    getWorkforceAllocationCostItems(client),
    getWorkforceAllocationCostAssignments(client),
    client
      .from("workforce_allocation_cost_settings")
      .select("work_id, hours_per_month, created_at, updated_at, updated_by"),
    client.from("workforce_tax_tables").select(TAX_TABLE_COLUMNS).order("name", { ascending: true }),
    client.from("workforce_tax_table_items").select(TAX_TABLE_ITEM_COLUMNS).order("name", { ascending: true }),
    client.from("workforce_benefit_tables").select(BENEFIT_TABLE_COLUMNS).order("name", { ascending: true }),
  ]);
  assertOk(settingsResult.error, "Não foi possível carregar os parâmetros da nova estrutura");
  assertOk(taxTableResult.error, "Não foi possível carregar as tabelas tributárias");
  assertOk(taxTableItemResult.error, "Não foi possível carregar os itens das tabelas tributárias");
  assertOk(benefitTableResult.error, "Não foi possível carregar as tabelas de benefícios");

  const nodes = virtualAllocationNodes(works, subworks);
  const roleRows = allocationRoles.map(allocationRoleAsRecruitmentRole);
  const taxTables = (taxTableResult.data ?? []) as unknown as WorkforceTaxTableRow[];
  const taxItems = (taxTableItemResult.data ?? []) as unknown as WorkforceTaxTableItemRow[];
  const benefitTables = (benefitTableResult.data ?? []) as unknown as WorkforceBenefitTableRow[];
  const taxAssignments = allocationTaxAssignmentsAsLegacy(allocationAssignments.taxAssignments);
  const benefitAssignments = allocationBenefitAssignmentsAsLegacy(
    allocationAssignments.benefitAssignments,
  );
  const settings = (settingsResult.data ?? []).map((setting) => ({
    client_id: setting.work_id,
    hours_per_month: setting.hours_per_month,
    created_at: setting.created_at,
    updated_at: setting.updated_at,
    updated_by: setting.updated_by,
  })) as WorkforceCostSettingsRow[];
  const referenceDate = new Date().toISOString().slice(0, 10);

  return {
    clients: toClientSummaries(nodes),
    functions: [],
    roles: toRoleSummaries(roleRows, nodes, []),
    items: [
      ...allocationItems.map(allocationCostItemAsLegacyItem),
      ...resolveEffectiveTaxTableItems({
        tables: taxTables,
        items: taxItems,
        assignments: taxAssignments,
        referenceDate,
      }),
      ...resolveEffectiveBenefitTableItems({
        tables: benefitTables,
        assignments: benefitAssignments,
        referenceDate,
      }),
    ],
    taxTables: summarizeTaxTables(taxTables, taxAssignments, referenceDate),
    taxTableItems: taxItems,
    taxAssignments,
    benefitTables: summarizeBenefitTables(benefitTables, benefitAssignments, referenceDate),
    benefitAssignments,
    settings,
    hoursByClient: hoursMap(settings),
  };
}

export async function getWorkforceDreData(client: SupabaseServer): Promise<WorkforceDreData> {
  const [
    nodes,
    employeeResult,
    functionResult,
    roleResult,
    itemResult,
    settingResult,
    taxTableResult,
    taxTableItemResult,
    taxAssignmentResult,
    benefitTableResult,
    benefitAssignmentResult,
    workforceAssignments,
    independentCostData,
  ] = await Promise.all([
    getEmployeeAllocationNodes(client),
    client
      .from("employees")
      .select("id, name, allocation_position_id")
      .eq("status", "ATIVO")
      .order("name", { ascending: true }),
    client.from("recruitment_functions").select(FUNCTION_COLUMNS).order("name", { ascending: true }),
    client.from("recruitment_approved_roles").select(ROLE_COLUMNS).order("name", { ascending: true }),
    client.from("cost_items").select(COST_ITEM_COLUMNS),
    client.from("workforce_cost_settings").select(SETTINGS_COLUMNS),
    client.from("workforce_tax_tables").select(TAX_TABLE_COLUMNS),
    client.from("workforce_tax_table_items").select(TAX_TABLE_ITEM_COLUMNS),
    client.from("workforce_tax_table_assignments").select(TAX_ASSIGNMENT_COLUMNS),
    client.from("workforce_benefit_tables").select(BENEFIT_TABLE_COLUMNS),
    client.from("workforce_benefit_table_assignments").select(BENEFIT_ASSIGNMENT_COLUMNS),
    getActiveWorkforceAllocationAssignments(client),
    loadIndependentWorkforceCostData(client),
  ]);
  assertOk(employeeResult.error, "Não foi possível carregar os funcionários alocados");
  assertOk(functionResult.error, "Não foi possível carregar as funções");
  assertOk(roleResult.error, "Não foi possível carregar os cargos");
  assertOk(itemResult.error, "Não foi possível carregar os componentes de custo");
  assertOk(settingResult.error, "Não foi possível carregar os parâmetros de custo");
  assertOk(taxTableResult.error, "Não foi possível carregar as tabelas tributárias");
  assertOk(taxTableItemResult.error, "Não foi possível carregar os itens das tabelas tributárias");
  assertOk(taxAssignmentResult.error, "Não foi possível carregar os vínculos tributários das obras");
  assertOk(benefitTableResult.error, "Não foi possível carregar as tabelas de benefícios");
  assertOk(benefitAssignmentResult.error, "Não foi possível carregar os vínculos de benefícios das obras");

  const settings = [
    ...((settingResult.data ?? []) as unknown as WorkforceCostSettingsRow[]),
    ...independentCostData.settings,
  ];
  const functions = (functionResult.data ?? []) as unknown as RecruitmentFunctionRow[];
  const taxTables = (taxTableResult.data ?? []) as unknown as WorkforceTaxTableRow[];
  const taxTableItems = (taxTableItemResult.data ?? []) as unknown as WorkforceTaxTableItemRow[];
  const taxAssignments = [
    ...((taxAssignmentResult.data ?? []) as unknown as WorkforceTaxTableAssignmentRow[]),
    ...independentCostData.taxAssignments,
  ];
  const benefitTables = (benefitTableResult.data ?? []) as unknown as WorkforceBenefitTableRow[];
  const benefitAssignments = [
    ...((benefitAssignmentResult.data ?? []) as unknown as WorkforceBenefitTableAssignmentRow[]),
    ...independentCostData.benefitAssignments,
  ];
  const legacyCostItems = [
    ...((itemResult.data ?? []) as unknown as CostItemRow[]),
    ...independentCostData.items,
  ];
  const assignmentsByEmployee = workforceAssignmentsByEmployee(workforceAssignments);
  return {
    nodes: [...nodes, ...independentCostData.nodes],
    employees: (employeeResult.data ?? []).map((employee) => ({
      id: employee.id,
      name: employee.name,
      allocation_position_id: employee.allocation_position_id,
      workforce_assignment: assignmentsByEmployee.get(employee.id) ?? null,
    })),
    roles: toRoleSummaries(
      [
        ...((roleResult.data ?? []) as unknown as RecruitmentApprovedRoleRow[]),
        ...independentCostData.roles,
      ],
      [...nodes, ...independentCostData.nodes],
      functions,
    ),
    items: [
      ...legacyCostItems.filter((item) => item.category !== "TRIBUTO" || item.role_id !== null),
      ...resolveEffectiveTaxTableItems({
        tables: taxTables,
        items: taxTableItems,
        assignments: taxAssignments,
        referenceDate: new Date().toISOString().slice(0, 10),
      }),
      ...resolveEffectiveBenefitTableItems({
        tables: benefitTables,
        assignments: benefitAssignments,
        referenceDate: new Date().toISOString().slice(0, 10),
      }),
    ],
    hoursByClient: hoursMap(settings),
  };
}

/**
 * Carrega as fontes da DRE detalhada. A remuneração é lida pela tabela
 * protegida por RLS; não usa salário-base do cargo como substituto.
 */
export async function getWorkforceCostDreData(
  client: SupabaseServer,
): Promise<WorkforceCostDreData> {
  const [
    nodes,
    employeeResult,
    remunerations,
    taxTableResult,
    taxTableItemResult,
    taxAssignmentResult,
    benefitTableResult,
    benefitAssignmentResult,
    workforceAssignments,
    independentCostData,
    epiResult,
    roleEpiResult,
  ] = await Promise.all([
    getEmployeeAllocationNodes(client),
    client
      .from("employees")
      .select("id, name, allocation_position_id")
      .eq("status", "ATIVO")
      .order("name", { ascending: true }),
    getEmployeeRemunerations(client),
    client.from("workforce_tax_tables").select(TAX_TABLE_COLUMNS),
    client.from("workforce_tax_table_items").select(TAX_TABLE_ITEM_COLUMNS),
    client.from("workforce_tax_table_assignments").select(TAX_ASSIGNMENT_COLUMNS),
    client.from("workforce_benefit_tables").select(BENEFIT_TABLE_COLUMNS),
    client.from("workforce_benefit_table_assignments").select(BENEFIT_ASSIGNMENT_COLUMNS),
    getActiveWorkforceAllocationAssignments(client),
    loadIndependentWorkforceCostData(client),
    client
      .from("workforce_epis")
      .select("id, name, ca, estimated_value, active, created_at, updated_at, created_by, updated_by"),
    client
      .from("workforce_role_epis")
      .select("id, role_id, epi_id, replacement_frequency, created_at, updated_at, created_by, updated_by"),
  ]);

  assertOk(employeeResult.error, "Não foi possível carregar os funcionários alocados");
  assertOk(taxTableResult.error, "Não foi possível carregar as tabelas tributárias");
  assertOk(taxTableItemResult.error, "Não foi possível carregar os itens tributários");
  assertOk(taxAssignmentResult.error, "Não foi possível carregar os vínculos tributários");
  assertOk(benefitTableResult.error, "Não foi possível carregar as tabelas de benefícios");
  assertOk(benefitAssignmentResult.error, "Não foi possível carregar os vínculos de benefícios");
  assertOk(epiResult.error, "Não foi possível carregar o catálogo de EPIs");
  assertOk(roleEpiResult.error, "Não foi possível carregar os vínculos de EPIs dos cargos");
  const assignmentsByEmployee = workforceAssignmentsByEmployee(workforceAssignments);
  return {
    nodes: [...nodes, ...independentCostData.nodes],
    employees: (employeeResult.data ?? []).map((employee) => ({
      id: employee.id,
      name: employee.name,
      allocation_position_id: employee.allocation_position_id,
      workforce_assignment: assignmentsByEmployee.get(employee.id) ?? null,
    })),
    remunerations,
    taxTables: (taxTableResult.data ?? []) as unknown as WorkforceTaxTableRow[],
    taxTableItems: (taxTableItemResult.data ?? []) as unknown as WorkforceTaxTableItemRow[],
    taxAssignments: [
      ...((taxAssignmentResult.data ?? []) as unknown as WorkforceTaxTableAssignmentRow[]),
      ...independentCostData.taxAssignments,
    ],
    benefitTables: (benefitTableResult.data ?? []) as unknown as WorkforceBenefitTableRow[],
    benefitAssignments: [
      ...((benefitAssignmentResult.data ?? []) as unknown as WorkforceBenefitTableAssignmentRow[]),
      ...independentCostData.benefitAssignments,
    ],
    epis: (epiResult.data ?? []) as unknown as WorkforceEpiRow[],
    roleEpis: (roleEpiResult.data ?? []) as unknown as WorkforceRoleEpiRow[],
  };
}

/** Quantidade de vagas em aberto por posição da árvore. */
export async function getOpenVacancyCountsByPosition(
  client: SupabaseServer,
): Promise<Map<string, number>> {
  const { data, error } = await client
    .from("recruitment_vacancies")
    .select("id, allocation_position_id, status")
    .not("allocation_position_id", "is", null);
  assertOk(error, "Não foi possível carregar as vagas em aberto");

  const counts = new Map<string, number>();
  for (const vacancy of data ?? []) {
    if (!vacancy.allocation_position_id || !isOpenVacancyStatus(vacancy.status)) continue;
    counts.set(
      vacancy.allocation_position_id,
      (counts.get(vacancy.allocation_position_id) ?? 0) + 1,
    );
  }
  return counts;
}

// ------------------------------------------------------------------
// Funções e níveis salariais
// ------------------------------------------------------------------

export async function createWorkforceFunction(
  client: SupabaseServer,
  input: CreateRecruitmentFunctionInput,
  userId: string,
): Promise<string> {
  const allocationClient = await getEmployeeAllocationNodeById(client, input.clientId);
  if (!allocationClient || allocationClient.node_type !== "CLIENT" || !allocationClient.active) {
    throw new Error("Selecione uma obra ativa cadastrada na árvore de alocações.");
  }
  const { data, error } = await client
    .from("recruitment_functions")
    .insert({
      client_id: input.clientId,
      name: input.name,
      description: input.description || null,
      created_by: userId,
      updated_by: userId,
    })
    .select("id")
    .single();
  if (error?.code === "23505") throw new Error("Já existe uma função com esse nome para esta obra.");
  assertOk(error, "Não foi possível cadastrar a função");
  if (!data) throw new Error("A função não foi retornada após o cadastro.");
  return data.id;
}

export async function createWorkforceFunctionWithLevels(
  client: SupabaseServer,
  input: CreateWorkforceFunctionWithLevelsOutput,
): Promise<string> {
  const { data, error } = await client.rpc("create_global_workforce_function_with_levels", {
    p_name: input.name,
    p_levels: input.levels,
  });
  if (error?.code === "23505") throw new Error("Já existe uma função com esse nome para esta obra.");
  assertOk(error, "Não foi possível cadastrar a função e seus níveis");
  if (!data) throw new Error("A função não foi retornada após o cadastro.");
  return data;
}

export async function updateWorkforceFunction(
  client: SupabaseServer,
  input: UpdateRecruitmentFunctionInput,
  userId: string,
): Promise<void> {
  const patch: { name: string; updated_by: string; description?: string | null } = {
    name: input.name,
    updated_by: userId,
  };
  if (input.description !== undefined) patch.description = input.description || null;
  const { error } = await client
    .from("recruitment_functions")
    .update(patch)
    .eq("id", input.id)
    .select("id")
    .single();
  if (error?.code === "23505") throw new Error("Já existe uma função com esse nome para esta obra.");
  assertOk(error, "Não foi possível atualizar a função");
}

export async function createWorkforceFunctionLevel(
  client: SupabaseServer,
  input: CreateRecruitmentFunctionLevelInput,
  userId: string,
): Promise<string> {
  const { data: fn, error: functionError } = await client
    .from("recruitment_functions")
    .select("id, client_id, name")
    .eq("id", input.functionId)
    .maybeSingle();
  assertOk(functionError, "Não foi possível validar a função");
  if (!fn) throw new Error("A função não foi encontrada.");

  const { data, error } = await client
    .from("recruitment_approved_roles")
    .insert({
      function_id: fn.id,
      client_id: fn.client_id,
      name: fn.name,
      level: input.level,
      description: input.description || null,
      base_salary: Number(input.baseSalary),
      allocation_location_id: input.allocationLocationId ?? null,
      created_by: userId,
      updated_by: userId,
    })
    .select("id")
    .single();
  if (error?.code === "23505") throw new Error("Esse nível já existe para a função.");
  assertOk(error, "Não foi possível cadastrar o nível");
  if (!data) throw new Error("O nível não foi retornado após o cadastro.");
  return data.id;
}

export async function updateWorkforceFunctionLevel(
  client: SupabaseServer,
  input: UpdateRecruitmentFunctionLevelInput,
  userId: string,
): Promise<void> {
  const { error } = await client
    .from("recruitment_approved_roles")
    .update({
      level: input.level,
      description: input.description || null,
      base_salary: Number(input.baseSalary),
      allocation_location_id: input.allocationLocationId ?? null,
      updated_by: userId,
    })
    .eq("id", input.id)
    .select("id")
    .single();
  if (error?.code === "23505") throw new Error("Esse nível já existe para a função.");
  assertOk(error, "Não foi possível atualizar o nível");
}

export async function setWorkforceFunctionLevelActive(
  client: SupabaseServer,
  id: string,
  active: boolean,
  userId: string,
): Promise<void> {
  await setRecruitmentApprovedRoleActive(client, id, active, userId);
}

// ------------------------------------------------------------------
// Componentes de custo
// ------------------------------------------------------------------

/** Resolve a obra (CLIENT) dona de uma sub-obra ativa. */
async function resolveLocationClientId(
  client: SupabaseServer,
  locationId: string,
): Promise<string> {
  const location = await getEmployeeAllocationNodeById(client, locationId);
  if (!location || location.node_type !== "LOCATION" || !location.active) {
    throw new Error("Selecione uma sub-obra ativa.");
  }
  const parent = location.parent_id
    ? await getEmployeeAllocationNodeById(client, location.parent_id)
    : null;
  if (!parent || parent.node_type !== "CLIENT") {
    throw new Error("A sub-obra não pertence a uma obra válida.");
  }
  return parent.id;
}

export async function saveCostItem(
  client: SupabaseServer,
  input: SaveCostItemOutput,
  userId: string,
): Promise<string> {
  const clientId = await resolveLocationClientId(client, input.locationId);
  const values = {
    client_id: clientId,
    location_id: input.locationId,
    role_id: input.roleId ?? null,
    category: input.category,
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
    const updateValues = {
      ...values,
      ...(input.code.trim() ? { code: input.code } : {}),
    };
    const { error } = await client
      .from("cost_items")
      .update(updateValues)
      .eq("id", input.id)
      .select("id")
      .single();
    if (error?.code === "23505") {
      throw new Error("Já existe um componente com esse código para a sub-obra/cargo.");
    }
    assertOk(error, "Não foi possível salvar o componente de custo");
    return input.id;
  }

  const { data, error } = await client
    .from("cost_items")
    .insert({ ...values, code: input.code.trim(), created_by: userId })
    .select("id")
    .single();
  if (error?.code === "23505") {
    throw new Error("Já existe um componente com esse código para a sub-obra/cargo.");
  }
  assertOk(error, "Não foi possível cadastrar o componente de custo");
  if (!data) throw new Error("O componente de custo não foi retornado após o cadastro.");
  return data.id;
}

export async function saveWorkforceAllocationCostItem(
  client: SupabaseServer,
  input: SaveCostItemOutput,
  userId: string,
): Promise<string> {
  const { data: subwork, error: subworkError } = await client
    .from("workforce_allocation_subworks")
    .select("id, work_id, active")
    .eq("id", input.locationId)
    .maybeSingle();
  assertOk(subworkError, "Não foi possível validar a sub-obra da nova estrutura");
  if (!subwork || !subwork.active) throw new Error("Selecione uma sub-obra ativa da nova estrutura.");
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
    subwork_id: input.locationId,
    role_id: input.roleId ?? null,
    category: input.category,
    code: input.code.trim(),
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
    assertOk(error, "Não foi possível salvar o custo da nova estrutura");
    return input.id;
  }
  const { data, error } = await client
    .from("workforce_allocation_cost_items")
    .insert({ ...values, created_by: userId })
    .select("id")
    .single();
  if (error?.code === "23505") throw new Error("Já existe um custo com esse código para a sub-obra/cargo.");
  assertOk(error, "Não foi possível cadastrar o custo da nova estrutura");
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
  assertOk(error, "Não foi possível atualizar o custo da nova estrutura");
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
  assertOk(error, "Não foi possível excluir o custo da nova estrutura");
}

export async function setCostItemActive(
  client: SupabaseServer,
  id: string,
  active: boolean,
  userId: string,
): Promise<void> {
  const { error } = await client
    .from("cost_items")
    .update({ active, updated_by: userId })
    .eq("id", id)
    .select("id")
    .single();
  assertOk(error, "Não foi possível atualizar o componente de custo");
}

export async function deleteCostItem(client: SupabaseServer, id: string): Promise<void> {
  const { error } = await client.from("cost_items").delete().eq("id", id).select("id").single();
  assertOk(error, "Não foi possível excluir o componente de custo");
}

export async function saveWorkforceCostSettings(
  client: SupabaseServer,
  input: SaveWorkforceCostSettingsInput,
  userId: string,
): Promise<void> {
  const { error } = await client.from("workforce_cost_settings").upsert(
    {
      client_id: input.clientId,
      hours_per_month: Number(input.hoursPerMonth),
      updated_by: userId,
    },
    { onConflict: "client_id" },
  );
  assertOk(error, "Não foi possível salvar as horas mensais");
}

// ------------------------------------------------------------------
// Tabelas tributárias reutilizáveis
// ------------------------------------------------------------------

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
    const updateValues = {
      ...values,
      ...(input.code.trim() ? { code: input.code } : {}),
    };
    const { error } = await client
      .from("workforce_tax_table_items")
      .update(updateValues)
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

export async function saveWorkforceTaxTableLocations(
  client: SupabaseServer,
  input: SaveTaxTableLocationsInput,
): Promise<void> {
  const { error } = await client.rpc("save_workforce_tax_table_locations", {
    p_tax_table_id: input.taxTableId,
    p_location_ids: [...new Set(input.locationIds)],
    p_valid_from: input.validFrom,
    p_valid_to: input.validTo || null,
  });
  assertOk(error, "Não foi possível atualizar as sub-obras vinculadas à tabela");
}

// ------------------------------------------------------------------
// Tabelas de benefícios reutilizáveis
// ------------------------------------------------------------------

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

export async function saveWorkforceBenefitTableLocations(
  client: SupabaseServer,
  input: SaveBenefitTableLocationsInput,
): Promise<void> {
  const { error } = await client.rpc("save_workforce_benefit_table_locations", {
    p_benefit_table_id: input.benefitTableId,
    p_location_ids: [...new Set(input.locationIds)],
    p_valid_from: input.validFrom,
    p_valid_to: input.validTo || null,
  });
  assertOk(error, "Não foi possível atualizar as sub-obras vinculadas à tabela de benefícios");
}

export async function saveWorkforceLocationCostTables(
  client: SupabaseServer,
  input: SaveLocationCostTablesInput,
): Promise<void> {
  const { error } = await client.rpc("save_workforce_location_cost_tables", {
    p_location_id: input.locationId,
    p_charge_table_id: input.chargeTableId,
    p_provision_table_id: input.provisionTableId,
    p_benefit_table_id: input.benefitTableId,
    p_valid_from: input.validFrom,
  });
  assertOk(error, "Não foi possível atualizar as tabelas de custos da sub-obra");
}

// ------------------------------------------------------------------
// Semente de referência (planilha Custo Real Funcionário)
// ------------------------------------------------------------------

export async function seedReferenceCostItems(
  client: SupabaseServer,
  clientId: string,
): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);
  const allocationClient = await getEmployeeAllocationNodeById(client, clientId);
  if (!allocationClient || allocationClient.node_type !== "CLIENT" || !allocationClient.active) {
    throw new Error("Obra não encontrada para aplicar os componentes de referência.");
  }

  const nodes = await getEmployeeAllocationNodes(client);
  const locations = nodes.filter(
    (node) =>
      node.node_type === "LOCATION" &&
      node.parent_id === clientId &&
      node.active,
  );
  if (locations.length === 0) {
    throw new Error("Cadastre uma sub-obra ativa antes de aplicar os componentes de referência.");
  }

  const { data: taxAssignments, error: taxAssignmentError } = await client
    .from("workforce_tax_table_assignments")
    .select("location_id, tax_table_id")
    .in("location_id", locations.map((location) => location.id))
    .lte("valid_from", today)
    .or(`valid_to.is.null,valid_to.gte.${today}`);
  assertOk(taxAssignmentError, "Não foi possível verificar a tabela tributária das sub-obras");

  const { data: taxTables, error: taxTablesError } = await client
    .from("workforce_tax_tables")
    .select("id, table_kind");
  assertOk(taxTablesError, "Não foi possível identificar as tabelas tributárias das sub-obras");
  const tableKindById = new Map((taxTables ?? []).map((table) => [table.id, table.table_kind]));
  const locationsWithCharges = new Set(
    (taxAssignments ?? [])
      .filter((assignment) => tableKindById.get(assignment.tax_table_id) === "ENCARGOS")
      .map((assignment) => assignment.location_id),
  );
  const locationsWithProvisions = new Set(
    (taxAssignments ?? [])
      .filter((assignment) => tableKindById.get(assignment.tax_table_id) === "PROVISOES")
      .map((assignment) => assignment.location_id),
  );
  const chargeLocations = locations.filter((location) => !locationsWithCharges.has(location.id));
  const provisionLocations = locations.filter((location) => !locationsWithProvisions.has(location.id));

  let insertedTaxItems = 0;
  if (chargeLocations.length > 0) {
    const tableId = await saveWorkforceTaxTable(client, {
      tableKind: "ENCARGOS",
      name: `Encargos patronais de referência — ${allocationClient.name}`.slice(0, 120),
      description: "Tabela baseada na referência da planilha Custo Real Funcionário.",
      rates: REFERENCE_TAX_TABLE_RATES,
    });
    await saveWorkforceTaxTableLocations(client, {
      taxTableId: tableId,
      locationIds: chargeLocations.map((location) => location.id),
      validFrom: today,
      validTo: null,
    });
    insertedTaxItems += 4;
  }
  if (provisionLocations.length > 0) {
    const tableId = await saveWorkforceTaxTable(client, {
      tableKind: "PROVISOES",
      name: `Provisões de referência — ${allocationClient.name}`.slice(0, 120),
      description: "Tabela baseada na referência da planilha Custo Real Funcionário.",
      rates: REFERENCE_TAX_TABLE_RATES,
    });
    await saveWorkforceTaxTableLocations(client, {
      taxTableId: tableId,
      locationIds: provisionLocations.map((location) => location.id),
      validFrom: today,
      validTo: null,
    });
    insertedTaxItems += 10;
  }

  const { data: benefitAssignments, error: benefitAssignmentError } = await client
    .from("workforce_benefit_table_assignments")
    .select("location_id")
    .in("location_id", locations.map((location) => location.id))
    .lte("valid_from", today)
    .or(`valid_to.is.null,valid_to.gte.${today}`);
  assertOk(
    benefitAssignmentError,
    "Não foi possível verificar a tabela de benefícios das sub-obras",
  );

  const locationsWithBenefit = new Set(
    (benefitAssignments ?? []).map((assignment) => assignment.location_id),
  );
  const benefitLocations = locations.filter((location) => !locationsWithBenefit.has(location.id));

  let insertedBenefitFields = 0;
  if (benefitLocations.length > 0) {
    const benefit = REFERENCE_COST_ITEMS.find((item) => item.category === "BENEFICIO");
    const tableId = await saveWorkforceBenefitTable(client, {
      name: `Benefícios de referência — ${allocationClient.name}`.slice(0, 120),
      description: "Tabela baseada na referência da planilha Custo Real Funcionário.",
      benefits: {
        VALE_ALIMENTACAO: 0,
        VALE_REFEICAO: 0,
        VALE_TRANSPORTE: 0,
        PLANO_SAUDE: 0,
        SEGURO_VIDA: 0,
        BONIFICACAO: 0,
        OUTROS_BENEFICIOS: benefit?.value ?? 0,
      },
    });
    await saveWorkforceBenefitTableLocations(client, {
      benefitTableId: tableId,
      locationIds: benefitLocations.map((location) => location.id),
      validFrom: today,
      validTo: null,
    });
    insertedBenefitFields = 8;
  }

  return insertedBenefitFields + insertedTaxItems;
}

// ------------------------------------------------------------------
// Clientes e obras (nós CLIENT / LOCATION da árvore)
// ------------------------------------------------------------------

export async function createCostClient(
  client: SupabaseServer,
  input: CreateCostClientInput,
  userId: string,
): Promise<string> {
  try {
    return await createEmployeeAllocationNode(client, {
      companyCode: "CLIENTES",
      companyName: "Clientes",
      parentId: null,
      nodeType: "CLIENT",
      name: input.name,
      userId,
    });
  } catch (error) {
    if (error instanceof Error && /duplicate|23505/i.test(error.message)) {
      throw new Error("Já existe uma obra cadastrada com esse nome.");
    }
    throw error;
  }
}

export async function updateCostClient(
  client: SupabaseServer,
  id: string,
  name: string,
  userId: string,
): Promise<void> {
  const node = await getEmployeeAllocationNodeById(client, id);
  if (!node || node.node_type !== "CLIENT") {
    throw new Error("Obra não encontrada.");
  }
  await updateEmployeeAllocationNode(client, id, name, userId);
}

export async function setCostClientActive(
  client: SupabaseServer,
  id: string,
  active: boolean,
  userId: string,
): Promise<void> {
  const node = await getEmployeeAllocationNodeById(client, id);
  if (!node || node.node_type !== "CLIENT") {
    throw new Error("Obra não encontrada.");
  }
  await setEmployeeAllocationNodeActive(client, id, active, userId);
}

export async function createWorkLocation(
  client: SupabaseServer,
  input: CreateWorkLocationInput,
  userId: string,
): Promise<string> {
  const parent = await getEmployeeAllocationNodeById(client, input.clientId);
  if (!parent || parent.node_type !== "CLIENT" || !parent.active) {
    throw new Error("Selecione uma obra ativa.");
  }
  return createEmployeeAllocationNode(client, {
    companyCode: parent.company_code,
    companyName: parent.company_name,
    parentId: parent.id,
    nodeType: "LOCATION",
    name: input.name,
    locationLeader: input.locationLeader,
    locationSupervisor: input.locationSupervisor,
    userId,
  });
}

export async function updateWorkLocation(
  client: SupabaseServer,
  input: UpdateWorkLocationInput,
  userId: string,
): Promise<void> {
  const node = await getEmployeeAllocationNodeById(client, input.id);
  if (!node || node.node_type !== "LOCATION") {
    throw new Error("Obra/local não encontrado.");
  }
  await updateEmployeeAllocationNode(
    client,
    input.id,
    input.name,
    userId,
    input.locationLeader ?? null,
    input.locationSupervisor ?? null,
  );
}

export async function setWorkLocationActive(
  client: SupabaseServer,
  id: string,
  active: boolean,
  userId: string,
): Promise<void> {
  const node = await getEmployeeAllocationNodeById(client, id);
  if (!node || node.node_type !== "LOCATION") {
    throw new Error("Obra/local não encontrado.");
  }
  await setEmployeeAllocationNodeActive(client, id, active, userId);
}
