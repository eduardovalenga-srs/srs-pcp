import { describe, expect, it } from "vitest";

import {
  saveRecruitmentCandidateScheduleSchema,
  saveRecruitmentVacancySchema,
} from "@/lib/validators/recruitment.schema";

const validVacancy = {
  workforceWorkId: "11111111-1111-4111-8111-111111111111",
  workforceSubworkId: "22222222-2222-4222-8222-222222222222",
  workforceRoleId: "44444444-4444-4444-8444-444444444444",
  workforcePositionId: null,
  requestReason: "NOVA_VAGA",
  replacementEmployeeId: null,
  employmentType: "CLT",
  description: null,
  requirements: null,
  salaryRange: null,
  requester: "Gestor da área",
  recruiter: null,
  priority: "NORMAL",
  status: "VAGAS_ABERTAS",
  openingDate: "2026-11-23",
  targetDate: null,
  closedReason: null,
};

describe("formulário de solicitação de vaga", () => {
  it("exige obra, sub-obra, cargo ou posição atuais e solicitante", () => {
    expect(saveRecruitmentVacancySchema.safeParse(validVacancy).success).toBe(true);
    expect(saveRecruitmentVacancySchema.safeParse({ ...validVacancy, requester: "" }).success).toBe(false);
    expect(saveRecruitmentVacancySchema.safeParse({ ...validVacancy, workforceWorkId: "" }).success).toBe(false);
    expect(saveRecruitmentVacancySchema.safeParse({ ...validVacancy, workforceSubworkId: "" }).success).toBe(false);
    expect(
      saveRecruitmentVacancySchema.safeParse({
        ...validVacancy,
        workforceRoleId: null,
        workforcePositionId: "55555555-5555-4555-8555-555555555555",
      }).success,
    ).toBe(true);
    expect(
      saveRecruitmentVacancySchema.safeParse({
        ...validVacancy,
        workforcePositionId: "55555555-5555-4555-8555-555555555555",
      }).success,
    ).toBe(true);
  });

  it("exige funcionário vinculado somente quando o motivo for substituição", () => {
    expect(
      saveRecruitmentVacancySchema.safeParse({
        ...validVacancy,
        requestReason: "SUBSTITUICAO",
        replacementEmployeeId: null,
      }).success,
    ).toBe(false);
    expect(
      saveRecruitmentVacancySchema.safeParse({
        ...validVacancy,
        requestReason: "SUBSTITUICAO",
        replacementEmployeeId: "55555555-5555-4555-8555-555555555555",
      }).success,
    ).toBe(true);
    expect(
      saveRecruitmentVacancySchema.safeParse({
        ...validVacancy,
        requestReason: "REFORCO",
        replacementEmployeeId: "55555555-5555-4555-8555-555555555555",
      }).success,
    ).toBe(false);
  });
});

describe("agendamento da entrevista", () => {
  const validSchedule = {
    id: "11111111-1111-4111-8111-111111111111",
    vacancyId: "22222222-2222-4222-8222-222222222222",
    triageScheduledAt: null,
    interviewScheduledAt: null,
    interviewerName: null,
    asoScheduledAt: null,
    integrationScheduledAt: null,
    hiredAt: null,
  };

  it("exige e normaliza o nome do entrevistador quando há horário marcado", () => {
    expect(saveRecruitmentCandidateScheduleSchema.safeParse(validSchedule).success).toBe(true);
    expect(
      saveRecruitmentCandidateScheduleSchema.safeParse({
        ...validSchedule,
        interviewScheduledAt: "2026-11-25T10:00:00-03:00",
      }).success,
    ).toBe(false);
    expect(
      saveRecruitmentCandidateScheduleSchema.parse({
        ...validSchedule,
        interviewScheduledAt: "2026-11-25T10:00:00-03:00",
        interviewerName: "  Ana Entrevistadora  ",
      }).interviewerName,
    ).toBe("Ana Entrevistadora");
  });

  it("limita o nome do entrevistador a 150 caracteres", () => {
    expect(
      saveRecruitmentCandidateScheduleSchema.safeParse({
        ...validSchedule,
        interviewerName: "A".repeat(151),
      }).success,
    ).toBe(false);
  });
});
