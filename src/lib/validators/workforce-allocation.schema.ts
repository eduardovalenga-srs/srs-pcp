import { z } from "zod";

import { WORKFORCE_ROLE_LEVELS } from "@/lib/types/workforce-allocation";
import { optionalDecimalInput } from "@/lib/validators/common";

const name = z.string().trim().min(1, "Informe o nome").max(120, "Máximo de 120 caracteres");
const person = z.string().trim().max(150, "Máximo de 150 caracteres").optional();
const reason = z.string().trim().max(240, "Máximo de 240 caracteres").optional();

export const createWorkforceWorkSchema = z.object({ name });
export const updateWorkforceWorkSchema = z.object({ id: z.string().uuid(), name });
export const setWorkforceWorkActiveSchema = z.object({ id: z.string().uuid(), active: z.boolean() });
export const deleteWorkforceWorkSchema = z.object({ id: z.string().uuid("Obra inválida") });
export const createWorkforceSubworkSchema = z.object({ workId: z.string().uuid(), name });
export const updateWorkforceSubworkSchema = z.object({ id: z.string().uuid(), name });
export const setWorkforceSubworkActiveSchema = z.object({ id: z.string().uuid(), active: z.boolean() });
export const deleteWorkforceSubworkSchema = z.object({
  id: z.string().uuid("Sub-obra inválida"),
});
const roleLevelsSchema = z
  .object({
    I: optionalDecimalInput("Salário do nível I", { min: 0 }),
    II: optionalDecimalInput("Salário do nível II", { min: 0 }),
    III: optionalDecimalInput("Salário do nível III", { min: 0 }),
    IV: optionalDecimalInput("Salário do nível IV", { min: 0 }),
  })
  .refine(
    (levels) => WORKFORCE_ROLE_LEVELS.some((level) => levels[level] !== null),
    "Informe o salário-base de pelo menos um nível.",
  );

const roleGroupIdsSchema = z
  .array(z.string().uuid("Nível inválido"))
  .min(1, "Selecione um cargo com níveis cadastrados.")
  .refine(
    (roleIds) => new Set(roleIds).size === roleIds.length,
    "Os níveis do cargo não podem ser repetidos.",
  );

export const createWorkforceRoleSchema = z.object({
  workId: z.string().uuid("Obra inválida"),
  subworkId: z.string().uuid("Sub-obra inválida").nullable().optional(),
  name: name,
  description: z.string().trim().max(500, "Máximo de 500 caracteres").nullable().optional(),
  levels: roleLevelsSchema,
});
export const updateWorkforceRoleGroupSchema = z.object({
  roleIds: roleGroupIdsSchema,
  subworkId: z.string().uuid("Sub-obra inválida").nullable().optional(),
  name: name,
  description: z.string().trim().max(500, "Máximo de 500 caracteres").nullable().optional(),
  levels: z
    .record(
      z.string().trim().min(1, "Informe o nível").max(60, "Máximo de 60 caracteres"),
      optionalDecimalInput("Salário-base", { min: 0 }),
    )
    .refine(
      (levels) => Object.values(levels).some((salary) => salary !== null),
      "Informe o salário-base de pelo menos um nível.",
    ),
});
export const deleteWorkforceRoleGroupSchema = z.object({
  roleIds: roleGroupIdsSchema,
});
export const setWorkforceRoleActiveSchema = z.object({
  id: z.string().uuid(),
  active: z.boolean(),
});
export const saveWorkforceSubworkCostTablesSchema = z.object({
  subworkId: z.string().uuid(),
  chargeTableId: z.string().uuid(),
  provisionTableId: z.string().uuid(),
  benefitTableId: z.string().uuid(),
  validFrom: z.string().date(),
});
export const saveWorkforceAllocationTableAssignmentsSchema = z.object({
  tableKind: z.enum(["ENCARGOS", "PROVISOES", "BENEFICIOS"]),
  tableId: z.string().uuid(),
  subworkIds: z.array(z.string().uuid()).refine(
    (ids) => new Set(ids).size === ids.length,
    "As sub-obras não podem se repetir.",
  ),
  validFrom: z.string().date(),
  validTo: z.string().date().nullable(),
}).refine(
  (value) => !value.validTo || value.validTo >= value.validFrom,
  { message: "A data final deve ser igual ou posterior à inicial.", path: ["validTo"] },
);
export const saveWorkforceAllocationCostSettingsSchema = z.object({
  workId: z.string().uuid("Obra inválida"),
  hoursPerMonth: z.coerce.number().positive("Informe horas mensais positivas").max(744),
});

export const createWorkforceAreaSchema = z.object({
  workId: z.string().uuid("Obra inválida"),
  subworkId: z.string().uuid("Sub-obra inválida"),
  name,
  leader: person,
  supervisor: person,
});

export const createWorkforceShiftSchema = z.object({
  areaId: z.string().uuid("Área inválida"),
  name,
});

export const createWorkforceWorkCenterSchema = z.object({
  shiftId: z.string().uuid("Turno inválido"),
  name,
});

export const createWorkforcePositionSchema = z.object({
  workCenterId: z.string().uuid("Centro de trabalho inválido"),
  roleId: z.string().uuid("Selecione o cargo da obra"),
});

export const updateWorkforceNodeSchema = z.object({
  id: z.string().uuid("Item inválido"),
  name: name.optional(),
  leader: person,
  supervisor: person,
  roleId: z.string().uuid("Cargo inválido").nullable().optional(),
});

export const setWorkforceNodeActiveSchema = z.object({
  id: z.string().uuid("Item inválido"),
  active: z.boolean(),
});

export const deleteWorkforceNodeSchema = z.object({
  id: z.string().uuid("Item inválido"),
});

export const transferWorkforceEmployeeSchema = z.object({
  employeeId: z.string().uuid("Funcionário inválido"),
  positionId: z.string().uuid("Posição inválida"),
  reason,
});

export const endWorkforceAllocationSchema = z.object({
  employeeId: z.string().uuid("Funcionário inválido"),
  reason,
});

export const registerWorkforceExceptionSchema = z.object({
  employeeId: z.string().uuid("Funcionário inválido"),
  reason: z
    .enum(["SEM_POSICAO_ANTERIOR", "POSICAO_ANTERIOR_INVALIDA", "OUTRO"])
    .default("SEM_POSICAO_ANTERIOR"),
  notes: z.string().trim().max(500, "Máximo de 500 caracteres").optional(),
});

export type CreateWorkforceAreaInput = z.input<typeof createWorkforceAreaSchema>;
export type CreateWorkforceWorkInput = z.input<typeof createWorkforceWorkSchema>;
export type UpdateWorkforceWorkInput = z.input<typeof updateWorkforceWorkSchema>;
export type SetWorkforceWorkActiveInput = z.input<typeof setWorkforceWorkActiveSchema>;
export type DeleteWorkforceWorkInput = z.input<typeof deleteWorkforceWorkSchema>;
export type CreateWorkforceSubworkInput = z.input<typeof createWorkforceSubworkSchema>;
export type UpdateWorkforceSubworkInput = z.input<typeof updateWorkforceSubworkSchema>;
export type SetWorkforceSubworkActiveInput = z.input<typeof setWorkforceSubworkActiveSchema>;
export type DeleteWorkforceSubworkInput = z.input<typeof deleteWorkforceSubworkSchema>;
export type CreateWorkforceRoleInput = z.input<typeof createWorkforceRoleSchema>;
export type UpdateWorkforceRoleGroupInput = z.input<typeof updateWorkforceRoleGroupSchema>;
export type DeleteWorkforceRoleGroupInput = z.input<typeof deleteWorkforceRoleGroupSchema>;
export type SetWorkforceRoleActiveInput = z.input<typeof setWorkforceRoleActiveSchema>;
export type SaveWorkforceSubworkCostTablesInput = z.input<typeof saveWorkforceSubworkCostTablesSchema>;
export type SaveWorkforceAllocationTableAssignmentsInput =
  z.input<typeof saveWorkforceAllocationTableAssignmentsSchema>;
export type SaveWorkforceAllocationCostSettingsInput = z.input<typeof saveWorkforceAllocationCostSettingsSchema>;
export type CreateWorkforceShiftInput = z.input<typeof createWorkforceShiftSchema>;
export type CreateWorkforceWorkCenterInput = z.input<typeof createWorkforceWorkCenterSchema>;
export type CreateWorkforcePositionInput = z.input<typeof createWorkforcePositionSchema>;
export type UpdateWorkforceNodeInput = z.input<typeof updateWorkforceNodeSchema>;
export type SetWorkforceNodeActiveInput = z.input<typeof setWorkforceNodeActiveSchema>;
export type DeleteWorkforceNodeInput = z.input<typeof deleteWorkforceNodeSchema>;
export type TransferWorkforceEmployeeInput = z.input<typeof transferWorkforceEmployeeSchema>;
export type EndWorkforceAllocationInput = z.input<typeof endWorkforceAllocationSchema>;
export type RegisterWorkforceExceptionInput = z.input<typeof registerWorkforceExceptionSchema>;
