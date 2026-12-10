import type { SupabaseServer } from "@/lib/supabase/types";
import type { EmployeePayrollBasisSummary } from "@/lib/types/employee";
import { assertOk } from "@/lib/utils/supabase-result";

/**
 * Lê somente a base da folha por uma RPC que aplica permissão de funcionários,
 * escopo de empresa e bloqueio a usuários externos. O valor salarial não é
 * retornado pela função nem solicitado pelo cliente.
 */
export async function getEmployeePayrollBases(
  client: SupabaseServer,
): Promise<EmployeePayrollBasisSummary[]> {
  const { data, error } = await client.rpc("get_employee_payroll_bases");
  assertOk(error, "Não foi possível carregar as bases da folha");

  return (data ?? []).map((row) => ({
    employee_id: row.employee_id,
    basis: row.basis,
  }));
}
