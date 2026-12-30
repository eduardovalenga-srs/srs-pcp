import type { EmployeeRow } from "@/lib/types/database";
import type { EmployeeDismissalPlanSummary } from "@/lib/types/employee";
import type { WorkforceAllocationAssignment } from "@/lib/types/workforce-allocation";
import { todayISODate } from "@/lib/utils/dates";
import { differenceInISODays, experiencePhaseFor } from "@/lib/utils/employee-experience";

/** A visão externa omite campos internos de cobrança antes de chegar ao cliente. */
export type EmployeeListAllocationFields = {
  /** Caminho da alocação atual; ausente quando sem vínculo ativo. */
  allocation_work: string | null;
  allocation_subwork: string | null;
  allocation_area: string | null;
  allocation_shift: string | null;
  allocation_work_center: string | null;
  allocation_position: string | null;
  allocation_leader: string | null;
  allocation_supervisor: string | null;
};

export type EmployeeListDataRow = EmployeeRow &
  EmployeeListAllocationFields & {
    /** Base da folha retornada pela RPC segura; nunca contém o valor da remuneração. */
    payroll_basis?: string | null;
  };

export type EmployeeListRow = Omit<EmployeeListDataRow, "billing_model" | "phone" | "photo_path"> & {
  /** Telefone e caminho da foto existem apenas na visão interna. */
  phone?: string | null;
  photo_path?: string | null;
  /** URL assinada temporária da foto; nunca é persistida no banco. */
  photo_url?: string | null;
};

export function withWorkforceAllocations(
  employees: readonly EmployeeRow[],
  assignments: readonly WorkforceAllocationAssignment[],
): EmployeeListDataRow[] {
  const assignmentByEmployee = new Map(
    assignments.map((assignment) => [assignment.employeeId, assignment]),
  );

  return employees.map((employee) => {
    const assignment = assignmentByEmployee.get(employee.id);
    return {
      ...employee,
      allocation_work: assignment?.workName ?? null,
      allocation_subwork: assignment?.subworkName ?? null,
      allocation_area: assignment?.areaName ?? null,
      allocation_shift: assignment?.shiftName ?? null,
      allocation_work_center: assignment?.workCenterName ?? null,
      allocation_position: assignment?.positionName ?? null,
      allocation_leader: assignment?.leaderName ?? null,
      allocation_supervisor: assignment?.supervisorName ?? null,
    };
  });
}

export interface EmployeeListFilters {
  registration: string;
  name: string;
  company: string;
  status: string;
  experience: EmployeeExperienceFilter;
  dismissalWindow: EmployeeDismissalWindowFilter;
  registeredClient: string;
  registeredFunction: string;
  allocationWork: string;
  allocationSubwork: string;
  allocationArea: string;
  allocationShift: string;
  allocationWorkCenter: string;
  allocationPosition: string;
  allocationLeader: string;
  allocationSupervisor: string;
  admissionFrom: string | null;
  admissionTo: string | null;
  dismissalFrom: string | null;
  dismissalTo: string | null;
}

export type EmployeeExperienceFilter = "ALL" | "IN_EXPERIENCE" | "FIRST_45" | "SECOND_90";
export type EmployeeDismissalWindowFilter =
  | "ALL"
  | "NEXT_45"
  | "NEXT_90"
  | "NEXT_45_AND_90";

export const EMPTY_EMPLOYEE_FILTERS: EmployeeListFilters = {
  registration: "",
  name: "",
  company: "",
  status: "ALL",
  experience: "ALL",
  dismissalWindow: "ALL",
  registeredClient: "",
  registeredFunction: "",
  allocationWork: "",
  allocationSubwork: "",
  allocationArea: "",
  allocationShift: "",
  allocationWorkCenter: "",
  allocationPosition: "",
  allocationLeader: "",
  allocationSupervisor: "",
  admissionFrom: null,
  admissionTo: null,
  dismissalFrom: null,
  dismissalTo: null,
};

/** Filtro inicial da tela: mostra somente os funcionários ativos. */
export const DEFAULT_EMPLOYEE_FILTERS: EmployeeListFilters = {
  ...EMPTY_EMPLOYEE_FILTERS,
  status: "ATIVO",
};

export const EMPLOYEE_SORT_KEYS = [
  "registration",
  "name",
  "company_name",
  "payroll_basis",
  "admission_date",
  "dismissal_date",
  "status",
  "registered_client",
  "registered_function",
  "allocation_work",
  "allocation_subwork",
  "allocation_area",
  "allocation_shift",
  "allocation_work_center",
  "allocation_position",
  "allocation_leader",
  "allocation_supervisor",
] as const satisfies readonly (keyof EmployeeListRow)[];

export type EmployeeSortKey = (typeof EMPLOYEE_SORT_KEYS)[number];
export type EmployeeSortDirection = "asc" | "desc";

export interface EmployeeSortState {
  key: EmployeeSortKey;
  direction: EmployeeSortDirection;
}

const searchCollator = new Intl.Collator("pt-BR", {
  numeric: true,
  sensitivity: "base",
});

function normalizeSearch(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("pt-BR");
}

function matchesText(value: string | null | undefined, query: string): boolean {
  return !query || normalizeSearch(value).includes(normalizeSearch(query));
}

/** Aplica os filtros das colunas à lista já carregada no servidor. */
export function filterEmployees<T extends EmployeeListRow>(
  employees: readonly T[],
  filters: EmployeeListFilters,
  today: string = todayISODate(),
  dismissalPlans: Readonly<Record<string, EmployeeDismissalPlanSummary>> = {},
): T[] {
  return employees.filter((employee) => {
    if (!matchesText(employee.registration, filters.registration)) return false;
    if (!matchesText(employee.name, filters.name)) return false;
    if (filters.company && employee.company_code !== filters.company) return false;
    if (filters.status !== "ALL" && employee.status !== filters.status) return false;
    if (filters.experience !== "ALL") {
      const phase = experiencePhaseFor(employee.admission_date, employee.status, today);
      if (!phase || phase.kind === "COMPLETED") return false;
      if (filters.experience === "FIRST_45" && phase.kind !== "FIRST_45") return false;
      if (filters.experience === "SECOND_90" && phase.kind !== "SECOND_90") return false;
    }
    if (filters.dismissalWindow !== "ALL") {
      const plan = dismissalPlans[employee.id];
      if (plan?.status !== "OPEN") return false;

      const expectedDate = plan.expected_dismissal_date;
      if (!expectedDate) return false;
      const daysUntilExpected = differenceInISODays(today, expectedDate);
      if (
        daysUntilExpected === null ||
        daysUntilExpected < 0 ||
        daysUntilExpected > dismissalWindowDays(filters.dismissalWindow)
      ) {
        return false;
      }
    }
    if (!matchesText(employee.registered_client, filters.registeredClient)) return false;
    if (!matchesText(employee.registered_function, filters.registeredFunction)) return false;
    if (!matchesText(employee.allocation_work, filters.allocationWork)) return false;
    if (!matchesText(employee.allocation_subwork, filters.allocationSubwork)) return false;
    if (!matchesText(employee.allocation_area, filters.allocationArea)) return false;
    if (!matchesText(employee.allocation_shift, filters.allocationShift)) return false;
    if (!matchesText(employee.allocation_work_center, filters.allocationWorkCenter)) return false;
    if (!matchesText(employee.allocation_position, filters.allocationPosition)) return false;
    if (!matchesText(employee.allocation_leader, filters.allocationLeader)) return false;
    if (!matchesText(employee.allocation_supervisor, filters.allocationSupervisor)) return false;

    const admission = employee.admission_date ?? "";
    if (filters.admissionFrom && (!admission || admission < filters.admissionFrom)) return false;
    if (filters.admissionTo && (!admission || admission > filters.admissionTo)) return false;

    const dismissal = employee.dismissal_date ?? "";
    if (filters.dismissalFrom && (!dismissal || dismissal < filters.dismissalFrom)) return false;
    if (filters.dismissalTo && (!dismissal || dismissal > filters.dismissalTo)) return false;

    return true;
  });
}

function dismissalWindowDays(filter: Exclude<EmployeeDismissalWindowFilter, "ALL">): number {
  return filter === "NEXT_45" ? 45 : 90;
}

/** Combina os dois atalhos como união dos períodos (o maior período selecionado). */
export function toggleDismissalWindow(
  current: EmployeeDismissalWindowFilter,
  window: "NEXT_45" | "NEXT_90",
): EmployeeDismissalWindowFilter {
  const includes45 = current === "NEXT_45" || current === "NEXT_45_AND_90";
  const includes90 = current === "NEXT_90" || current === "NEXT_45_AND_90";
  const nextIncludes45 = window === "NEXT_45" ? !includes45 : includes45;
  const nextIncludes90 = window === "NEXT_90" ? !includes90 : includes90;

  if (nextIncludes45 && nextIncludes90) return "NEXT_45_AND_90";
  if (nextIncludes45) return "NEXT_45";
  if (nextIncludes90) return "NEXT_90";
  return "ALL";
}

/** Ordena a lista filtrada antes da paginação, mantendo valores vazios no fim. */
export function sortEmployees<T extends EmployeeListRow>(
  employees: readonly T[],
  sort: EmployeeSortState,
): T[] {
  return [...employees].sort((left, right) => {
    const leftValue = left[sort.key];
    const rightValue = right[sort.key];
    const leftEmpty = leftValue === null || leftValue === undefined || leftValue === "";
    const rightEmpty = rightValue === null || rightValue === undefined || rightValue === "";

    if (leftEmpty || rightEmpty) {
      if (leftEmpty && rightEmpty) return 0;
      return leftEmpty ? 1 : -1;
    }

    const comparison = searchCollator.compare(String(leftValue), String(rightValue));
    return sort.direction === "asc" ? comparison : -comparison;
  });
}

export function isEmployeeSortKey(value: string): value is EmployeeSortKey {
  return (EMPLOYEE_SORT_KEYS as readonly string[]).includes(value);
}

type EmployeeSearchParams = Record<string, string | string[] | undefined>;

function paramValue(params: EmployeeSearchParams, key: string): string {
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** Lê os filtros de coluna enviados pelo botão de exportação. */
export function parseEmployeeListFilters(params: EmployeeSearchParams): EmployeeListFilters {
  const status = paramValue(params, "status").toUpperCase();
  const experience = paramValue(params, "experience").toUpperCase();
  return {
    registration: paramValue(params, "registration").trim(),
    name: paramValue(params, "name").trim(),
    company: paramValue(params, "company").trim(),
    status: ["ATIVO", "INATIVO", "ALL"].includes(status) ? status : "ATIVO",
    experience: ["ALL", "IN_EXPERIENCE", "FIRST_45", "SECOND_90"].includes(experience)
      ? (experience as EmployeeExperienceFilter)
      : "ALL",
    dismissalWindow: [
      "ALL",
      "NEXT_45",
      "NEXT_90",
      "NEXT_45_AND_90",
    ].includes(paramValue(params, "dismissalWindow").toUpperCase())
      ? (paramValue(params, "dismissalWindow").toUpperCase() as EmployeeDismissalWindowFilter)
      : "ALL",
    registeredClient: paramValue(params, "registeredClient").trim(),
    registeredFunction: paramValue(params, "registeredFunction").trim(),
    allocationWork: paramValue(params, "allocationWork").trim(),
    allocationSubwork: paramValue(params, "allocationSubwork").trim(),
    allocationArea: paramValue(params, "allocationArea").trim(),
    allocationShift: paramValue(params, "allocationShift").trim(),
    allocationWorkCenter: paramValue(params, "allocationWorkCenter").trim(),
    allocationPosition: paramValue(params, "allocationPosition").trim(),
    allocationLeader: paramValue(params, "allocationLeader").trim(),
    allocationSupervisor: paramValue(params, "allocationSupervisor").trim(),
    admissionFrom: paramValue(params, "admissionFrom").trim() || null,
    admissionTo: paramValue(params, "admissionTo").trim() || null,
    dismissalFrom: paramValue(params, "dismissalFrom").trim() || null,
    dismissalTo: paramValue(params, "dismissalTo").trim() || null,
  };
}
