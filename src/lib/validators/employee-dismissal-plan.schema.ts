import { z } from "zod";

/** 148: marcação/cancelamento da intenção de desligamento. */
export const employeeDismissalPlanSchema = z.object({
  employeeId: z.string().uuid("Funcionário inválido."),
  marked: z.boolean(),
  note: z
    .string()
    .trim()
    .max(500, "A observação deve ter no máximo 500 caracteres.")
    .nullable()
    .optional()
    .transform((value) => (value ? value : null)),
});

export type EmployeeDismissalPlanInput = z.input<typeof employeeDismissalPlanSchema>;
export type EmployeeDismissalPlanOutput = z.output<typeof employeeDismissalPlanSchema>;
