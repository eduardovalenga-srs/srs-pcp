import type {
  RecruitmentCandidateStageValue,
  WorkforceAllocationNodeRow,
  WorkforceAllocationRoleRow,
  RecruitmentVacancyRow,
  RecruitmentVacancyStatusValue,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
} from "@/lib/types/database";

export const VACANCY_STATUSES: { value: RecruitmentVacancyStatusValue; label: string }[] = [
  { value: "VAGAS_ABERTAS", label: "Vagas Abertas" },
  { value: "TRIAGEM", label: "Triagem" },
  { value: "ENTREVISTA", label: "Entrevista" },
  { value: "AGENDAMENTO_ASO", label: "Agendamento ASO" },
  { value: "INTEGRACAO", label: "Integração" },
  { value: "CONTRATADOS", label: "Contratados" },
];

export const CANDIDATE_STAGES: { value: RecruitmentCandidateStageValue; label: string }[] = [
  { value: "TRIAGEM", label: "Triagem" },
  { value: "ENTREVISTA", label: "Entrevista" },
  { value: "AGENDAMENTO_ASO", label: "Agendamento ASO" },
  { value: "INTEGRACAO", label: "Integração" },
  { value: "CONTRATADO", label: "Contratado" },
  { value: "REPROVADO", label: "Reprovado" },
];

export const EMPLOYMENT_TYPES = ["CLT", "PJ", "Temporário", "Estágio", "Aprendiz", "Outro"] as const;
export const VACANCY_PRIORITIES = ["BAIXA", "NORMAL", "ALTA"] as const;
export const RECRUITMENT_REQUEST_REASONS = [
  { value: "NOVA_VAGA", label: "Nova Vaga" },
  { value: "SUBSTITUICAO", label: "Substituição" },
  { value: "REFORCO", label: "Reforço" },
] as const;

export type VacancyListItem = RecruitmentVacancyRow & {
  candidate_count: number;
  selected_candidate_name: string | null;
  selected_candidate_hired_at: string | null;
};
export type RecruitmentVacancyDetails = RecruitmentVacancyRow & {
  replacement_employee_name: string | null;
};

export type RecruitmentEmployeeOption = {
  id: string;
  name: string;
  workId: string;
};

export type RecruitmentPositionOption = Pick<
  WorkforceAllocationNodeRow,
  "id" | "name" | "work_id" | "subwork_id" | "parent_id" | "workforce_role_id"
>;

export type RecruitmentRoleOption = Pick<
  WorkforceAllocationRoleRow,
  "id" | "work_id" | "subwork_id" | "name" | "level" | "active"
>;

export type RecruitmentFormOptions = {
  works: WorkforceAllocationWorkRow[];
  subworks: WorkforceAllocationSubworkRow[];
  positions: RecruitmentPositionOption[];
  roles: RecruitmentRoleOption[];
  employees: RecruitmentEmployeeOption[];
};

export function normalizeRecruitmentLabel(value: string): string {
  return value
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");
}

export function isWorkforceNodePathActive(
  start: WorkforceAllocationNodeRow,
  byId: ReadonlyMap<string, WorkforceAllocationNodeRow>,
): boolean {
  let current: WorkforceAllocationNodeRow | undefined = start;
  const visited = new Set<string>();
  while (current) {
    if (!current.active || visited.has(current.id)) return false;
    visited.add(current.id);
    if (!current.parent_id) return true;
    current = byId.get(current.parent_id);
  }
  return false;
}
