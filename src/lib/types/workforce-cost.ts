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
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
  WorkforceAllocationWorkRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationTaxAssignmentRow,
  WorkforceAllocationBenefitAssignmentRow,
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

/** Obras e vínculos próprios usados pelos seletores da nova estrutura. */
export type WorkforceAllocationCostLinks = {
  works: WorkforceAllocationWorkRow[];
  subworks: WorkforceAllocationSubworkRow[];
  taxAssignments: WorkforceAllocationTaxAssignmentRow[];
  benefitAssignments: WorkforceAllocationBenefitAssignmentRow[];
};

/** Dados da DRE: árvore, funcionários alocados, cargos e parâmetros. */
export type WorkforceDreData = {
  nodes: EmployeeAllocationNodeRow[];
  employees: {
    id: string;
    name: string;
    allocation_position_id: string | null;
    /** 140: vínculo ativo na nova estrutura, quando houver. */
    workforce_assignment?: WorkforceDreAssignment | null;
  }[];
  roles: WorkforceRoleSummary[];
  items: CostItemRow[];
  hoursByClient: Record<string, number>;
};

/**
 * 140: visão resumida do vínculo na nova estrutura para os consumidores de
 * custo/DRE. A obra e a sub-obra continuam sendo nós da árvore anterior,
 * apenas referenciados (somente leitura).
 */
export type WorkforceDreAssignment = {
  clientId: string;
  locationId: string;
  areaId: string | null;
  areaName: string;
  shiftName: string | null;
  roleId: string | null;
};

/** Dados autorizados e usados na nova DRE baseada na remuneração importada. */
export type WorkforceCostDreData = {
  nodes: EmployeeAllocationNodeRow[];
  employees: {
    id: string;
    name: string;
    allocation_position_id: string | null;
    /** 140: vínculo ativo na nova estrutura, quando houver. */
    workforce_assignment?: WorkforceDreAssignment | null;
  }[];
  remunerations: Pick<EmployeeRemunerationRow, "employee_id" | "amount" | "basis" | "effective_date">[];
  taxTables: WorkforceTaxTableRow[];
  taxTableItems: WorkforceTaxTableItemRow[];
  taxAssignments: WorkforceTaxTableAssignmentRow[];
  benefitTables: WorkforceBenefitTableRow[];
  benefitAssignments: WorkforceBenefitTableAssignmentRow[];
  epis: WorkforceEpiRow[];
  roleEpis: WorkforceRoleEpiRow[];
};
