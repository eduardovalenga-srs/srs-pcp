import { z } from "zod";

import type { WorkforceEpiFrequencyValue } from "@/lib/types/database";

export const WORKFORCE_EPI_FREQUENCIES = [
  "DIARIA",
  "SEMANAL",
  "MENSAL",
  "TRIMESTRAL",
  "SEMESTRAL",
] as const satisfies readonly WorkforceEpiFrequencyValue[];

export const workforceEpiFrequencySchema = z.enum(WORKFORCE_EPI_FREQUENCIES);

export const saveWorkforceEpiSchema = z.object({
  id: z.string().uuid().nullable(),
  name: z.string().trim().min(1, "Informe o nome do EPI").max(160),
  ca: z.string().trim().min(1, "Informe o CA").max(120),
  estimatedValue: z.number().min(0, "O valor não pode ser negativo").nullable(),
});

export const setWorkforceEpiActiveSchema = z.object({
  id: z.string().uuid(),
  active: z.boolean(),
});

export const deleteWorkforceEpiSchema = z.object({
  id: z.string().uuid(),
});

const roleEpiItemsSchema = z
  .array(
    z.object({
      epiId: z.string().uuid(),
      replacementFrequency: workforceEpiFrequencySchema,
    }),
  )
  .refine(
    (items) => new Set(items.map((item) => item.epiId)).size === items.length,
    "O mesmo EPI não pode ser vinculado mais de uma vez ao cargo.",
  );

export const saveWorkforceRoleEpisSchema = z.object({
  roleId: z.string().uuid(),
  subworkId: z.string().uuid().nullable().optional(),
  items: roleEpiItemsSchema,
});

export const saveWorkforceRoleGroupEpisSchema = z.object({
  roleIds: z
    .array(z.string().uuid())
    .min(1, "Selecione um cargo com níveis cadastrados.")
    .refine(
      (roleIds) => new Set(roleIds).size === roleIds.length,
      "Os níveis do cargo não podem ser repetidos.",
    ),
  subworkId: z.string().uuid().nullable().optional(),
  items: roleEpiItemsSchema,
});

export const clearWorkforceRoleGroupEpiOverrideSchema = z.object({
  roleIds: z
    .array(z.string().uuid())
    .min(1, "Selecione um cargo com níveis cadastrados.")
    .refine(
      (roleIds) => new Set(roleIds).size === roleIds.length,
      "Os níveis do cargo não podem ser repetidos.",
    ),
  subworkId: z.string().uuid("Selecione uma sub-obra válida"),
});

export type SaveWorkforceEpiInput = z.infer<typeof saveWorkforceEpiSchema>;
export type SetWorkforceEpiActiveInput = z.infer<typeof setWorkforceEpiActiveSchema>;
export type DeleteWorkforceEpiInput = z.infer<typeof deleteWorkforceEpiSchema>;
export type SaveWorkforceRoleEpisInput = z.infer<typeof saveWorkforceRoleEpisSchema>;
export type SaveWorkforceRoleGroupEpisInput = z.infer<typeof saveWorkforceRoleGroupEpisSchema>;
export type ClearWorkforceRoleGroupEpiOverrideInput = z.infer<
  typeof clearWorkforceRoleGroupEpiOverrideSchema
>;
