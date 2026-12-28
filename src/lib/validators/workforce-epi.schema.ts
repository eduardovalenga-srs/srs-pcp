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

export const saveWorkforceGlobalRoleEpisSchema = z.object({
  roleName: z.string().trim().min(1, "Selecione um cargo.").max(120),
  items: roleEpiItemsSchema,
});

export type SaveWorkforceEpiInput = z.infer<typeof saveWorkforceEpiSchema>;
export type SetWorkforceEpiActiveInput = z.infer<typeof setWorkforceEpiActiveSchema>;
export type DeleteWorkforceEpiInput = z.infer<typeof deleteWorkforceEpiSchema>;
export type SaveWorkforceGlobalRoleEpisInput = z.infer<
  typeof saveWorkforceGlobalRoleEpisSchema
>;
