import { z } from "zod";

import { isValidISODate } from "@/lib/utils/dates";

/** Marcação/cancelamento da intenção de desligamento (migration 182). */
export const employeeDismissalPlanSchema = z
  .object({
    employeeId: z.string().uuid("Funcionário inválido."),
    marked: z.boolean(),
    note: z
      .string()
      .trim()
      .max(500, "A observação deve ter no máximo 500 caracteres.")
      .nullable()
      .optional()
      .transform((value) => (value ? value : null)),
    expectedDismissalDate: z
      .string()
      .trim()
      .nullable()
      .optional()
      .transform((value) => (value ? value : null))
      .refine(
        (value) => value === null || isValidISODate(value),
        "Data prevista de desligamento inválida.",
      ),
  })
  .superRefine((value, ctx) => {
    if (value.marked && !value.expectedDismissalDate) {
      ctx.addIssue({
        code: "custom",
        path: ["expectedDismissalDate"],
        message: "Informe a data prevista de desligamento.",
      });
    }
  });

export type EmployeeDismissalPlanInput = z.input<typeof employeeDismissalPlanSchema>;
export type EmployeeDismissalPlanOutput = z.output<typeof employeeDismissalPlanSchema>;
