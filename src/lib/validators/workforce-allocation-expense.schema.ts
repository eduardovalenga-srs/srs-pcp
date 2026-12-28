import { z } from "zod";

import {
  decimalInput,
  nullableDate,
  nullableText,
} from "@/lib/validators/common";

const uniqueUuids = (label: string) =>
  z
    .array(z.string().uuid(`${label} inválido.`))
    .refine((ids) => new Set(ids).size === ids.length, `${label} não podem se repetir.`);

export const saveWorkforceAllocationExpenseSchema = z
  .object({
    id: z.string().uuid("Despesa inválida.").nullable().optional(),
    name: z
      .string()
      .trim()
      .min(1, "Informe o nome da despesa.")
      .max(120, "O nome da despesa deve ter no máximo 120 caracteres."),
    description: nullableText(2000),
    valueType: z.enum(["FIXO", "PERCENTUAL"]),
    value: decimalInput("Valor", { min: 0, decimals: 5 }),
    allRoles: z.boolean(),
    workIds: uniqueUuids("Aplicações").min(1, "Selecione pelo menos uma aplicação."),
    roleIds: uniqueUuids("Funções").optional().default([]),
    validFrom: z.string().date("Informe a data inicial de vigência."),
    validTo: nullableDate,
    active: z.boolean().optional().default(true),
  })
  .superRefine((value, context) => {
    if (value.valueType === "PERCENTUAL" && value.value > 100) {
      context.addIssue({
        code: "custom",
        path: ["value"],
        message: "O percentual deve ser no máximo 100.",
      });
    }
    if (!value.allRoles && value.roleIds.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["roleIds"],
        message: "Selecione pelo menos uma função ou marque todos os cargos.",
      });
    }
    if (value.allRoles && value.roleIds.length > 0) {
      context.addIssue({
        code: "custom",
        path: ["roleIds"],
        message: "Todos os cargos não deve receber funções específicas.",
      });
    }
    if (value.validTo && value.validTo < value.validFrom) {
      context.addIssue({
        code: "custom",
        path: ["validTo"],
        message: "A data final não pode ser anterior à inicial.",
      });
    }
  });

export type SaveWorkforceAllocationExpenseInput = z.input<
  typeof saveWorkforceAllocationExpenseSchema
>;

export const setWorkforceAllocationExpenseActiveSchema = z.object({
  id: z.string().uuid("Despesa inválida."),
  active: z.boolean(),
});
export type SetWorkforceAllocationExpenseActiveInput = z.input<
  typeof setWorkforceAllocationExpenseActiveSchema
>;

export const deleteWorkforceAllocationExpenseSchema = z.object({
  id: z.string().uuid("Despesa inválida."),
});
export type DeleteWorkforceAllocationExpenseInput = z.input<
  typeof deleteWorkforceAllocationExpenseSchema
>;
