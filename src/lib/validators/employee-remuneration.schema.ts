import { z } from "zod";

/**
 * Contrato da importação de remuneração. O servidor sempre relê o arquivo
 * enviado; este schema é a última barreira antes da RPC.
 */
export const employeeRemunerationRowsSchema = z
  .array(
    z.object({
      company_code: z.string().trim().min(1).max(12),
      company_name: z.string().trim().min(1).max(150),
      registration: z.string().trim().min(1).max(40),
      name: z.string().trim().min(1).max(180),
      amount: z.number().finite().nonnegative(),
      basis: z.string().trim().min(1).max(40),
      effective_date: z.string().date().nullable(),
    }),
  )
  .min(1, "Nenhuma remuneração válida para importar.")
  .max(5000, "A importação excedeu 5.000 funcionários.");

export type EmployeeRemunerationRowsInput = z.input<typeof employeeRemunerationRowsSchema>;
export type EmployeeRemunerationRowsOutput = z.output<typeof employeeRemunerationRowsSchema>;
