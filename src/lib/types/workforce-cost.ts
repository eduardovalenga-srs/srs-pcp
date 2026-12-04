import type {
  CostItemRow,
  EmployeeRemunerationRow,
  EmployeeAllocationNodeRow,
  WorkforceBenefitTableAssignmentRow,
  WorkforceBenefitTableRow,
  RecruitmentFunctionRow,
  RecruitmentApprovedRoleRow,
  WorkforceTaxTableAssignmentRow,
  WorkforceTaxTableItemRow,
  WorkforceTaxTableRow,
  WorkforceCostSettingsRow,
} from "@/lib/types/database";

/** Resumo de cliente com as obras (locais) da árvore de alocação. */
export type WorkforceClientSummary = {
  id: string;
  name: string;
  active: boolean;
  locations: {
    id: string;
    name: string;
    active: boolean;
    location_leader: string | null;
    location_supervisor: string | null;
  }[];
};

/** Nível salarial com os nomes da função, cliente e obra padrão. */
export type WorkforceRoleSummary = RecruitmentApprovedRoleRow & {
  function_name: string;
  function_description: string | null;
  client_name: string;
  location_name: string | null;
};

export type WorkforceFunctionSummary = RecruitmentFunctionRow & {
  client_name: string;
};

export type WorkforceTaxTableSummary = WorkforceTaxTableRow & {
  /** 130: sub-obras com vínculo vigente. */
  assigned_location_ids: string[];
};

export type WorkforceBenefitTableSummary = WorkforceBenefitTableRow & {
  /** 130: sub-obras com vínculo vigente. */
  assigned_location_ids: string[];
};

/** Dados completos do cadastro de custos (RH > custos). */
export type WorkforceCostManagementData = {
  clients: WorkforceClientSummary[];
  functions: WorkforceFunctionSummary[];
  roles: WorkforceRoleSummary[];
  items: CostItemRow[];
  taxTables: WorkforceTaxTableSummary[];
  taxTableItems: WorkforceTaxTableItemRow[];
  taxAssignments: WorkforceTaxTableAssignmentRow[];
  benefitTables: WorkforceBenefitTableSummary[];
  benefitAssignments: WorkforceBenefitTableAssignmentRow[];
  settings: WorkforceCostSettingsRow[];
  hoursByClient: Record<string, number>;
};

/** Dados da DRE: árvore, funcionários alocados, cargos e parâmetros. */
export type WorkforceDreData = {
  nodes: EmployeeAllocationNodeRow[];
  employees: { id: string; name: string; allocation_position_id: string | null }[];
  roles: WorkforceRoleSummary[];
  items: CostItemRow[];
  hoursByClient: Record<string, number>;
};

/** Dados autorizados e usados na nova DRE baseada na remuneração importada. */
export type WorkforceCostDreData = {
  nodes: EmployeeAllocationNodeRow[];
  employees: { id: string; name: string; allocation_position_id: string | null }[];
  remunerations: Pick<EmployeeRemunerationRow, "employee_id" | "amount" | "basis" | "effective_date">[];
  taxTables: WorkforceTaxTableRow[];
  taxTableItems: WorkforceTaxTableItemRow[];
  taxAssignments: WorkforceTaxTableAssignmentRow[];
  benefitTables: WorkforceBenefitTableRow[];
  benefitAssignments: WorkforceBenefitTableAssignmentRow[];
};
