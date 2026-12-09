import {
  addDaysToISODate,
  isValidISODate,
  previousBusinessDay,
  todayISODate,
} from "@/lib/utils/dates";

/**
 * Regras do período de experiência:
 *  - primeiro marco: 45 dias corridos a partir da admissão;
 *  - segundo marco: 90 dias corridos a partir da admissão;
 *  - a data recomendada de desligamento é o último dia útil ESTRITAMENTE
 *    anterior ao marco vigente;
 *  - os dias úteis seguem `previousBusinessDay` (seg–sex, sem feriados).
 *
 * O dia da admissão é o dia zero: admissão + 45/90 dias corridos.
 */
export const EXPERIENCE_FIRST_MILESTONE_DAYS = 45;
export const EXPERIENCE_SECOND_MILESTONE_DAYS = 90;

export type ExperiencePhaseKind = "FIRST_45" | "SECOND_90" | "COMPLETED";
export type ExperienceMilestoneDays =
  | typeof EXPERIENCE_FIRST_MILESTONE_DAYS
  | typeof EXPERIENCE_SECOND_MILESTONE_DAYS;

export interface EmployeeExperiencePhase {
  kind: ExperiencePhaseKind;
  daysSinceAdmission: number;
  milestoneDays: ExperienceMilestoneDays;
  milestoneDate: string;
  /** Dias corridos até o marco vigente (0 quando já concluído). */
  daysUntilMilestone: number;
}

export interface DismissalRecommendation {
  milestoneDays: ExperienceMilestoneDays;
  milestoneDate: string;
  recommendedDate: string;
  /** Já passou da data recomendada (ainda que dentro do prazo legal). */
  expired: boolean;
  /** Dias corridos entre hoje e a data recomendada (negativo se vencida). */
  daysUntilRecommended: number;
}

function isoToUtcMs(value: string): number | null {
  if (!isValidISODate(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

/** Diferença em dias corridos entre duas datas ISO (to - from). */
export function differenceInISODays(from: string, to: string): number | null {
  const fromMs = isoToUtcMs(from);
  const toMs = isoToUtcMs(to);
  if (fromMs === null || toMs === null) return null;
  return Math.round((toMs - fromMs) / 86_400_000);
}

/**
 * Fase de experiência para a listagem. Retorna `null` quando não há como
 * calcular (inativo, sem admissão ou data inválida) ou quando o período já
 * foi concluído... exceto que o concluído é retornado como `COMPLETED`
 * para que o consumidor possa decidir se exibe algo.
 */
export function experiencePhaseFor(
  admissionDate: string | null | undefined,
  status: string,
  today: string = todayISODate(),
): EmployeeExperiencePhase | null {
  if (status !== "ATIVO") return null;
  if (!admissionDate || !isValidISODate(admissionDate)) return null;

  const daysSinceAdmission = differenceInISODays(admissionDate, today);
  if (daysSinceAdmission === null) return null;

  if (daysSinceAdmission < EXPERIENCE_FIRST_MILESTONE_DAYS) {
    return {
      kind: "FIRST_45",
      daysSinceAdmission,
      milestoneDays: EXPERIENCE_FIRST_MILESTONE_DAYS,
      milestoneDate: addDaysToISODate(admissionDate, EXPERIENCE_FIRST_MILESTONE_DAYS),
      daysUntilMilestone: EXPERIENCE_FIRST_MILESTONE_DAYS - daysSinceAdmission,
    };
  }

  if (daysSinceAdmission < EXPERIENCE_SECOND_MILESTONE_DAYS) {
    return {
      kind: "SECOND_90",
      daysSinceAdmission,
      milestoneDays: EXPERIENCE_SECOND_MILESTONE_DAYS,
      milestoneDate: addDaysToISODate(admissionDate, EXPERIENCE_SECOND_MILESTONE_DAYS),
      daysUntilMilestone: EXPERIENCE_SECOND_MILESTONE_DAYS - daysSinceAdmission,
    };
  }

  return {
    kind: "COMPLETED",
    daysSinceAdmission,
    milestoneDays: EXPERIENCE_SECOND_MILESTONE_DAYS,
    milestoneDate: addDaysToISODate(admissionDate, EXPERIENCE_SECOND_MILESTONE_DAYS),
    daysUntilMilestone: 0,
  };
}

/**
 * Data recomendada de desligamento para uma intenção marcada.
 *
 * Antes do marco de 45 dias usa o marco de 45; a partir dele usa o de 90.
 * Após o marco de 90 a data continua sendo a do ciclo de 90 (não é
 * recalculada para o futuro) e fica sinalizada como vencida.
 */
export function dismissalRecommendationFor(
  admissionDate: string | null | undefined,
  today: string = todayISODate(),
): DismissalRecommendation | null {
  if (!admissionDate || !isValidISODate(admissionDate)) return null;

  const daysSinceAdmission = differenceInISODays(admissionDate, today);
  if (daysSinceAdmission === null) return null;

  const milestoneDays: ExperienceMilestoneDays =
    daysSinceAdmission < EXPERIENCE_FIRST_MILESTONE_DAYS
      ? EXPERIENCE_FIRST_MILESTONE_DAYS
      : EXPERIENCE_SECOND_MILESTONE_DAYS;
  const milestoneDate = addDaysToISODate(admissionDate, milestoneDays);
  const recommendedDate = previousBusinessDay(milestoneDate);
  const daysUntilRecommended = differenceInISODays(today, recommendedDate);

  return {
    milestoneDays,
    milestoneDate,
    recommendedDate,
    expired: daysUntilRecommended !== null && daysUntilRecommended < 0,
    daysUntilRecommended: daysUntilRecommended ?? 0,
  };
}
