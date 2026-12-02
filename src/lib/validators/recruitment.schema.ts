import { z } from "zod";

import type { RecruitmentCandidateStageValue, RecruitmentVacancyStatusValue } from "@/lib/types/database";

/** Aceita vazio/nulo (sem salário) ou converte texto do formulário em número. */
const optionalMoneySchema = z.preprocess(
  (value) => (value === "" || value === null || value === undefined ? null : value),
  z.coerce
    .number()
    .min(0, "Informe um valor maior ou igual a zero.")
    .max(1_000_000, "Valor acima do limite permitido.")
    .nullable(),
);

export const saveRecruitmentVacancySchema = z.object({
  id: z.string().uuid().nullable().optional(),
  customer: z.string().trim().min(1, "Selecione o cliente").max(180),
  allocationClientId: z.string().uuid("Selecione um cliente com alocações cadastradas."),
  allocationLocationId: z.string().uuid("Selecione o local de trabalho."),
  allocationAreaId: z.string().uuid("Selecione a área."),
  approvedRoleId: z.string().uuid().nullable(),
  allocationPositionId: z.string().uuid().nullable(),
  requestReason: z.enum(["NOVA_VAGA", "SUBSTITUICAO", "REFORCO"]),
  replacementEmployeeId: z.string().uuid().nullable(),
  employmentType: z.string().trim().min(1).max(60),
  description: z.string().trim().max(5000).nullable(),
  requirements: z.string().trim().max(5000).nullable(),
  salaryRange: z.string().trim().max(120).nullable(),
  requester: z.string().trim().min(1, "Informe o solicitante / gestor").max(150),
  recruiter: z.string().trim().max(150).nullable(),
  priority: z.enum(["BAIXA", "NORMAL", "ALTA"]),
  status: z.enum(["VAGAS_ABERTAS", "TRIAGEM", "ENTREVISTA", "AGENDAMENTO_ASO", "INTEGRACAO", "CONTRATADOS"]),
  openingDate: z.string().date(),
  targetDate: z.string().date().nullable(),
  closedReason: z.string().trim().max(500).nullable(),
}).superRefine((value, context) => {
  if (!value.approvedRoleId && !value.allocationPositionId) {
    context.addIssue({
      code: "custom",
      path: ["approvedRoleId"],
      message: "Selecione um cargo aprovado.",
    });
  }
  if (value.requestReason === "SUBSTITUICAO" && !value.replacementEmployeeId) {
    context.addIssue({
      code: "custom",
      path: ["replacementEmployeeId"],
      message: "Selecione o funcionário que será substituído.",
    });
  }
  if (value.requestReason !== "SUBSTITUICAO" && value.replacementEmployeeId) {
    context.addIssue({
      code: "custom",
      path: ["replacementEmployeeId"],
      message: "Vincule funcionário somente para solicitações de substituição.",
    });
  }
});

export type SaveRecruitmentVacancyInput = z.input<typeof saveRecruitmentVacancySchema>;
export type SaveRecruitmentVacancyOutput = z.output<typeof saveRecruitmentVacancySchema>;

export const createRecruitmentApprovedRoleSchema = z.object({
  clientId: z.string().uuid("Selecione um cliente válido."),
  name: z.string().trim().min(1, "Informe o cargo").max(120, "Máximo de 120 caracteres"),
  description: z.string().trim().max(2000, "Máximo de 2000 caracteres").nullable().optional(),
  level: z.string().trim().max(60, "Máximo de 60 caracteres").nullable().optional(),
  baseSalary: optionalMoneySchema.optional(),
  allocationLocationId: z.string().uuid("Local inválido.").nullable().optional(),
});
export type CreateRecruitmentApprovedRoleInput = z.input<typeof createRecruitmentApprovedRoleSchema>;

export const updateRecruitmentApprovedRoleSchema = z.object({
  id: z.string().uuid("Cargo inválido."),
  name: z.string().trim().min(1, "Informe o cargo").max(120, "Máximo de 120 caracteres"),
  description: z.string().trim().max(2000, "Máximo de 2000 caracteres").nullable().optional(),
  level: z.string().trim().max(60, "Máximo de 60 caracteres").nullable().optional(),
  baseSalary: optionalMoneySchema.optional(),
  allocationLocationId: z.string().uuid("Local inválido.").nullable().optional(),
});
export type UpdateRecruitmentApprovedRoleInput = z.input<typeof updateRecruitmentApprovedRoleSchema>;

export const deleteRecruitmentApprovedRoleSchema = z.object({
  id: z.string().uuid("Cargo inválido."),
});
export type DeleteRecruitmentApprovedRoleInput = z.input<typeof deleteRecruitmentApprovedRoleSchema>;

export const setRecruitmentApprovedRoleActiveSchema = z.object({
  id: z.string().uuid("Cargo inválido."),
  active: z.boolean(),
});
export type SetRecruitmentApprovedRoleActiveInput = z.input<typeof setRecruitmentApprovedRoleActiveSchema>;

export const createRecruitmentFunctionSchema = z.object({
  clientId: z.string().uuid("Selecione um cliente válido."),
  name: z.string().trim().min(1, "Informe a função").max(120, "Máximo de 120 caracteres"),
  description: z.string().trim().max(2000, "Máximo de 2000 caracteres").nullable().optional(),
});
export type CreateRecruitmentFunctionInput = z.input<typeof createRecruitmentFunctionSchema>;

export const updateRecruitmentFunctionSchema = z.object({
  id: z.string().uuid("Função inválida."),
  name: z.string().trim().min(1, "Informe a função").max(120, "Máximo de 120 caracteres"),
  description: z.string().trim().max(2000, "Máximo de 2000 caracteres").nullable().optional(),
});
export type UpdateRecruitmentFunctionInput = z.input<typeof updateRecruitmentFunctionSchema>;

export const createRecruitmentFunctionLevelSchema = z.object({
  functionId: z.string().uuid("Selecione uma função válida."),
  level: z.string().trim().min(1, "Informe o nível").max(60, "Máximo de 60 caracteres"),
  description: z.string().trim().max(2000, "Máximo de 2000 caracteres").nullable().optional(),
  baseSalary: z.coerce
    .number()
    .min(0, "Informe um salário-base maior ou igual a zero.")
    .max(1_000_000, "Valor acima do limite permitido."),
  allocationLocationId: z.string().uuid("Local inválido.").nullable().optional(),
});
export type CreateRecruitmentFunctionLevelInput = z.input<typeof createRecruitmentFunctionLevelSchema>;

export const updateRecruitmentFunctionLevelSchema = z.object({
  id: z.string().uuid("Nível inválido."),
  level: z.string().trim().min(1, "Informe o nível").max(60, "Máximo de 60 caracteres"),
  description: z.string().trim().max(2000, "Máximo de 2000 caracteres").nullable().optional(),
  baseSalary: z.coerce
    .number()
    .min(0, "Informe um salário-base maior ou igual a zero.")
    .max(1_000_000, "Valor acima do limite permitido."),
  allocationLocationId: z.string().uuid("Local inválido.").nullable().optional(),
});
export type UpdateRecruitmentFunctionLevelInput = z.input<typeof updateRecruitmentFunctionLevelSchema>;

export const createRecruitmentClientSchema = z.object({
  name: z.string().trim().min(1, "Informe o cliente").max(120, "Máximo de 120 caracteres"),
});
export type CreateRecruitmentClientInput = z.input<typeof createRecruitmentClientSchema>;

export const createRecruitmentCandidateSchema = z.object({
  vacancyId: z.string().uuid(),
  name: z.string().trim().min(1, "Informe o nome do candidato").max(180),
  email: z.string().email("Informe um e-mail válido").max(254).nullable(),
  phone: z.string().trim().max(40).nullable(),
  source: z.string().trim().max(120).nullable(),
  notes: z.string().trim().max(2000).nullable(),
});

export type CreateRecruitmentCandidateInput = z.input<typeof createRecruitmentCandidateSchema>;
export type CreateRecruitmentCandidateOutput = z.output<typeof createRecruitmentCandidateSchema>;

export const updateRecruitmentCandidateStageSchema = z.object({
  id: z.string().uuid(),
  stage: z.custom<RecruitmentCandidateStageValue>(
    (value) => ["TRIAGEM", "ENTREVISTA", "AGENDAMENTO_ASO", "INTEGRACAO", "REPROVADO", "CONTRATADO"].includes(String(value)),
    "Selecione uma etapa válida.",
  ),
});

export const saveRecruitmentCandidateScheduleSchema = z.object({
  id: z.string().uuid(),
  vacancyId: z.string().uuid(),
  triageScheduledAt: z.string().datetime({ offset: true }).nullable(),
  interviewScheduledAt: z.string().datetime({ offset: true }).nullable(),
  interviewerName: z.string().trim().max(150, "O nome de quem fará a entrevista deve ter até 150 caracteres.").nullable(),
  asoScheduledAt: z.string().datetime({ offset: true }).nullable(),
  integrationScheduledAt: z.string().datetime({ offset: true }).nullable(),
  hiredAt: z.string().date().nullable(),
}).superRefine((value, context) => {
  if (value.interviewScheduledAt && !value.interviewerName) {
    context.addIssue({
      code: "custom",
      path: ["interviewerName"],
      message: "Informe quem fará a entrevista.",
    });
  }
});

export type SaveRecruitmentCandidateScheduleInput = z.input<typeof saveRecruitmentCandidateScheduleSchema>;
export type SaveRecruitmentCandidateScheduleOutput = z.output<typeof saveRecruitmentCandidateScheduleSchema>;

export const updateRecruitmentVacancyStatusSchema = z.object({
  id: z.string().uuid(),
  status: z.custom<RecruitmentVacancyStatusValue>(
    (value) => ["VAGAS_ABERTAS", "TRIAGEM", "ENTREVISTA", "AGENDAMENTO_ASO", "INTEGRACAO", "CONTRATADOS"].includes(String(value)),
    "Selecione um status válido.",
  ),
  selectedCandidateId: z.string().uuid().nullable(),
});
