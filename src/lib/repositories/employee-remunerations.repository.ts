import type { SupabaseServer } from "@/lib/supabase/types";
import type {
  EmployeeRemunerationImportResult,
  EmployeeRemunerationImportRow,
  EmployeeRemunerationSkipped,
  EmployeeRemunerationSummary,
} from "@/lib/types/employee";
import { assertOk } from "@/lib/utils/supabase-result";

/**
 * Importa a remuneração da folha. A RPC valida permissão, escopo de empresa,
 * duplicidade, existência do funcionário e confirmação do nome. Linhas sem
 * cadastro correspondente ou com nome divergente são devolvidas em `skipped`
 * — nunca criamos funcionário nem aplicamos salário na pessoa errada.
 */
export async function importEmployeeRemunerations(
  client: SupabaseServer,
  rows: EmployeeRemunerationImportRow[],
): Promise<EmployeeRemunerationImportResult> {
  const { data, error } = await client.rpc("import_employee_remunerations", {
    p_rows: rows.map((row) => ({
      company_code: row.company_code,
      registration: row.registration,
      name: row.name,
      amount: row.amount,
      basis: row.basis,
      effective_date: row.effective_date,
    })),
  });
  assertOk(error, "Não foi possível importar as remunerações");

  const result = (data ?? {}) as {
    updated?: number;
    skipped?: EmployeeRemunerationSkipped[];
  };

  return {
    updated: Number(result.updated ?? 0),
    skipped: Array.isArray(result.skipped) ? result.skipped : [],
  };
}

/** Remunerações visíveis para o usuário (a RLS exige a permissão de leitura). */
export async function getEmployeeRemunerations(
  client: SupabaseServer,
): Promise<EmployeeRemunerationSummary[]> {
  const { data, error } = await client
    .from("employee_remunerations")
    .select("employee_id, amount, basis, effective_date");

  assertOk(error, "Não foi possível carregar as remunerações");
  return (data ?? []).map((row) => ({
    employee_id: row.employee_id,
    amount: Number(row.amount),
    basis: row.basis,
    effective_date: row.effective_date,
  }));
}
