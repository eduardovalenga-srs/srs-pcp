import type {
  EmployeeRemunerationRow,
  CostItemRow,
  WorkforceBenefitTableRow,
  WorkforceAllocationBenefitAssignmentRow,
  WorkforceAllocationCostItemRow,
  WorkforceAllocationCostSettingsRow,
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationTaxAssignmentRow,
  WorkforceAllocationWorkRow,
  WorkforceTaxTableItemRow,
  WorkforceTaxTableRow,
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
  WorkforceRoleSubworkEpiOverrideRow,
  WorkforceRoleSubworkEpiRow,
} from "@/lib/types/database";

/** Cargo atual junto dos nomes da obra e da sub-obra. */
export type WorkforceRoleSummary = WorkforceAllocationRoleRow & {
  work_name: string;
  subwork_name: string | null;
};

export type WorkforceTaxTableSummary = WorkforceTaxTableRow & {
  assigned_subwork_ids: string[];
};

export type WorkforceBenefitTableSummary = WorkforceBenefitTableRow & {
  assigned_subwork_ids: string[];
};

/** Dados dos cadastros de custos vinculados à Estrutura Atual. */
export type WorkforceCostManagementData = {
  works: WorkforceAllocationWorkRow[];
  subworks: WorkforceAllocationSubworkRow[];
  roles: WorkforceRoleSummary[];
  items: WorkforceAllocationCostItemRow[];
  taxTables: WorkforceTaxTableSummary[];
  taxTableItems: WorkforceTaxTableItemRow[];
  taxAssignments: WorkforceAllocationTaxAssignmentRow[];
  benefitTables: WorkforceBenefitTableSummary[];
  benefitAssignments: WorkforceAllocationBenefitAssignmentRow[];
  settings: WorkforceAllocationCostSettingsRow[];
  hoursByWork: Record<string, number>;
};

/** Obras e vínculos próprios da Estrutura Atual. */
export type WorkforceAllocationCostLinks = {
  works: WorkforceAllocationWorkRow[];
  subworks: WorkforceAllocationSubworkRow[];
  taxAssignments: WorkforceAllocationTaxAssignmentRow[];
  benefitAssignments: WorkforceAllocationBenefitAssignmentRow[];
};

/** Dados da DRE: árvore, funcionários alocados, cargos e parâmetros. */
export type WorkforceDreData = {
  works: WorkforceAllocationWorkRow[];
  subworks: WorkforceAllocationSubworkRow[];
  employees: {
    id: string;
    name: string;
    /** Vínculo ativo; funcionário sem posição não participa dos totais alocados. */
    workforce_assignment: WorkforceDreAssignment | null;
  }[];
  roles: WorkforceRoleSummary[];
  items: CostItemRow[];
  hoursByWork: Record<string, number>;
};

/** Visão resumida do vínculo vigente na Estrutura Atual para consumidores de custo/DRE. */
export type WorkforceDreAssignment = {
  workId: string;
  subworkId: string;
  areaId: string | null;
  areaName: string;
  shiftName: string | null;
  roleId: string | null;
};

/** Dados autorizados e usados na nova DRE baseada na remuneração importada. */
export type WorkforceCostDreData = {
  works: WorkforceAllocationWorkRow[];
  subworks: WorkforceAllocationSubworkRow[];
  workforceRoles: WorkforceAllocationRoleRow[];
  employees: {
    id: string;
    name: string;
    registered_function: string | null;
    workforce_assignment: WorkforceDreAssignment | null;
  }[];
  remunerations: Pick<EmployeeRemunerationRow, "employee_id" | "amount" | "basis" | "effective_date">[];
  taxTables: WorkforceTaxTableRow[];
  taxTableItems: WorkforceTaxTableItemRow[];
  taxAssignments: WorkforceAllocationTaxAssignmentRow[];
  benefitTables: WorkforceBenefitTableRow[];
  benefitAssignments: WorkforceAllocationBenefitAssignmentRow[];
  epis: WorkforceEpiRow[];
  roleEpis: WorkforceRoleEpiRow[];
  subworkEpis: WorkforceRoleSubworkEpiRow[];
  subworkOverrides: WorkforceRoleSubworkEpiOverrideRow[];
};
