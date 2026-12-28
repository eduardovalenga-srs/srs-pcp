import { z } from "zod";

import {
  decimalInput,
  optionalDecimalInput,
} from "@/lib/validators/common";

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
  name,
  description: z.string().trim().max(500, "Máximo de 500 caracteres").nullable().optional(),
  baseSalary: decimalInput("Salário do nível I-A", { min: 0, decimals: 5 }),
});
export const updateWorkforceRoleGroupSchema = z.object({
  roleIds: roleGroupIdsSchema,
  subworkId: z.string().uuid("Sub-obra inválida").nullable().optional(),
  name,
  description: z.string().trim().max(500, "Máximo de 500 caracteres").nullable().optional(),
  baseSalary: optionalDecimalInput("Salário do nível I-A", { min: 0, decimals: 5 }),
});
export const deleteWorkforceRoleGroupSchema = z.object({
  roleIds: roleGroupIdsSchema,
});
export const setWorkforceRoleActiveSchema = z.object({
  id: z.string().uuid(),
  active: z.boolean(),
});
export const saveWorkforceRoleBillingPriceSchema = z
  .object({
    id: z.string().uuid("Preço inválido").nullable().optional(),
    roleId: z.string().uuid("Selecione um nível salarial."),
    subworkId: z.string().uuid("Selecione uma sub-obra válida"),
    hourlyRate: decimalInput("Valor por hora", { min: 0, decimals: 2 }),
    validFrom: z.string().date("Informe a data inicial da vigência"),
    validTo: z.string().date("Data final inválida").nullable().optional(),
    active: z.boolean().optional().default(true),
  })
  .refine((value) => !value.validTo || value.validTo >= value.validFrom, {
    message: "A data final deve ser igual ou posterior à inicial.",
    path: ["validTo"],
  });
export const saveWorkforceRoleSubworkSalarySchema = z.object({
  roleId: z.string().uuid("Selecione um nível salarial."),
  subworkId: z.string().uuid("Selecione uma sub-obra válida."),
  baseSalary: z.union([
    decimalInput("Salário mensal", { min: 0, decimals: 5 }),
    z.literal(null),
  ]),
});
export const setWorkforceRoleBillingPriceActiveSchema = z.object({
  id: z.string().uuid("Preço inválido"),
  active: z.boolean(),
});
export const deleteWorkforceRoleBillingPriceSchema = z.object({
  id: z.string().uuid("Preço inválido"),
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
  hoursPerMonth: z.coerce.number().refine(
    (hours) => hours === 160 || hours === 180,
    "Selecione uma jornada mensal de 160 ou 180 horas.",
  ),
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
export type SaveWorkforceRoleBillingPriceInput = z.input<typeof saveWorkforceRoleBillingPriceSchema>;
export type SaveWorkforceRoleSubworkSalaryInput = z.input<typeof saveWorkforceRoleSubworkSalarySchema>;
export type SetWorkforceRoleBillingPriceActiveInput = z.input<
  typeof setWorkforceRoleBillingPriceActiveSchema
>;
export type DeleteWorkforceRoleBillingPriceInput = z.input<
  typeof deleteWorkforceRoleBillingPriceSchema
>;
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
