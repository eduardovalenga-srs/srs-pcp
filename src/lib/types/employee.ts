import type {
  EmployeeBillingModelValue,
  EmployeeDismissalPlanStatusValue,
  EmployeeRow,
} from "@/lib/types/database";

export const EMPLOYEE_BILLING_MODELS = ["HORA", "KG"] as const satisfies readonly EmployeeBillingModelValue[];

export const EMPLOYEE_BILLING_MODEL_LABELS: Record<EmployeeBillingModelValue, string> = {
  HORA: "Hora",
  KG: "KG",
};

/** Traduz apenas a base de pagamento importada da folha; não inclui o valor salarial. */
export function employeePayrollBasisLabel(basis: string | null | undefined): string {
  const value = basis?.trim();
  if (!value) return "—";

  const normalized = value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ")
    .toLocaleUpperCase("pt-BR");

  if (normalized === "MENSAL") return "Mensal";
  if (normalized === "SALARIO HORA" || normalized === "HORA") return "Hora";
  return value;
}

/** Base da folha isolada do valor da remuneração. */
export type EmployeePayrollBasisSummary = {
  employee_id: string;
  basis: string;
};

export type EmployeeCompany = {
  code: string;
  name: string;
};

/** Campos de funcionário necessários à Estrutura Atual. */
export type WorkforceAllocationEmployeeRow = Pick<
  EmployeeRow,
  | "id"
  | "registration"
  | "name"
  | "dismissal_date"
  | "status"
  | "photo_path"
>;

export const EMPLOYEE_COMPANIES: EmployeeCompany[] = [
  { code: "752", name: "SRS DESENVOLVIMENTO LTDA" },
  { code: "750", name: "SRS PROJETOS E DESENVOLVIMENTOS LTDA" },
];

export type EmployeeImportRow = Pick<
  EmployeeRow,
  | "company_code"
  | "company_name"
  | "registration"
  | "name"
  | "admission_date"
  | "dismissal_date"
  | "registered_client"
  | "registered_function"
> & {
  source: "PLANILHA" | "PDF";
  warning?: string;
};

/**
 * Linha de remuneração importada da folha. A base (`basis`) é o valor da
 * coluna "Salário Cont." (MENSAL / SALARIO HORA) e não se confunde com o
 * modelo de cobrança do funcionário (`billing_model`).
 */
export type EmployeeRemunerationImportRow = {
  company_code: string;
  company_name: string;
  registration: string;
  name: string;
  amount: number;
  basis: string;
  effective_date: string | null;
};

/** Remuneração já gravada, usada na lista de funcionários. */
export type EmployeeRemunerationSummary = {
  employee_id: string;
  amount: number;
  basis: string;
  effective_date: string | null;
  /** Valor de referência usado quando a remuneração importada é zero. */
  fallbackRoleName?: string | null;
  /** O valor importado é zero, mas não existe salário I-A para substituir. */
  fallbackUnavailable?: boolean;
};

/** Intenção de desligamento exibida na lista de funcionários. */
export type EmployeeDismissalPlanSummary = {
  employee_id: string;
  status: EmployeeDismissalPlanStatusValue;
  note: string | null;
  /** 182: data prevista escolhida na marcação (pode faltar em legado sem admissão). */
  expected_dismissal_date: string | null;
  updated_at: string;
};

export type EmployeeRemunerationSkipReason = "NAO_ENCONTRADO" | "NOME_DIVERGENTE";

/** Linha da folha que não foi aplicada (sem criar funcionário). */
export type EmployeeRemunerationSkipped = {
  company_code: string;
  registration: string;
  name: string;
  reason: EmployeeRemunerationSkipReason;
};

export type EmployeeRemunerationImportResult = {
  updated: number;
  skipped: EmployeeRemunerationSkipped[];
};

export type EmployeeFilters = {
  search: string;
  company: string;
  status: string;
  registeredClient: string;
  registeredFunction: string;
  location: string;
  shift: string;
  area: string;
  client: string;
  responsible1: string;
  responsible2: string;
  admissionFrom: string;
  admissionTo: string;
  dismissalFrom: string;
  dismissalTo: string;
};

export type Employee = EmployeeRow;
