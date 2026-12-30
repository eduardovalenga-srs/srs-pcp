import { randomUUID } from "node:crypto";

import type { SupabaseServer } from "@/lib/supabase/types";
import type { EmployeeDismissalPlanRow, EmployeeRow } from "@/lib/types/database";
import type {
  WorkforceAllocationEmployeeRow,
  EmployeeDismissalPlanSummary,
} from "@/lib/types/employee";
import type { SaveEmployeeOutput } from "@/lib/validators/employee.schema";
import { assertOk } from "@/lib/utils/supabase-result";
import { generateEmployeeRegistration } from "@/lib/utils/employee-registration";

const EMPLOYEE_COLUMNS =
  "id, company_code, company_name, registration, name, phone, photo_path, billing_model, admission_date, dismissal_date, registered_client, registered_function, location, status, shift, area, client, responsible_1, responsible_2, created_at, updated_at, created_by, updated_by";
const ALLOCATION_EMPLOYEE_COLUMNS =
  "id, registration, name, dismissal_date, status, photo_path";

const EMPLOYEE_PAGE_SIZE = 1000;
const SAVE_EMPLOYEE_ERROR = "Não foi possível salvar o funcionário";
const DISMISSAL_PLAN_COLUMNS = "employee_id, status, note, expected_dismissal_date, updated_at";
/** Tentativas de gerar uma matrícula que não colida com outra da mesma empresa. */
const REGISTRATION_ATTEMPTS = 5;

function isRegistrationCollision(error: { code?: string | null; message: string }): boolean {
  return (
    error.code === "23505" &&
    /employees_company_registration_unique/i.test(error.message)
  );
}

/**
 * Lê todas as páginas sem COUNT exato: contar o conjunto completo em cada
 * range torna o custo da consulta proporcional ao cadastro, mesmo para buscar
 * apenas a primeira página. A última página parcial encerra a leitura sem
 * fazer uma roundtrip adicional por uma página vazia.
 */
async function getAllEmployeePages<T>(
  client: SupabaseServer,
  columns: string,
  context: string,
): Promise<T[]> {
  const employees: T[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await client
      .from("employees")
      .select(columns)
      .order("name", { ascending: true })
      // Desempate estável entre páginas quando há nomes repetidos.
      .order("id", { ascending: true })
      .range(from, from + EMPLOYEE_PAGE_SIZE - 1);

    assertOk(error, context);
    const page = (data ?? []) as unknown as T[];
    employees.push(...page);

    if (page.length < EMPLOYEE_PAGE_SIZE) break;
    from += page.length;
  }

  return employees;
}

/**
 * Carrega todos os funcionários para a lista e exportações.
 * A folha atual tem mais de 1.000 registros; um range fixo esconderia dados.
 */
export async function getEmployees(client: SupabaseServer): Promise<EmployeeRow[]> {
  return getAllEmployeePages<EmployeeRow>(
    client,
    EMPLOYEE_COLUMNS,
    "Não foi possível carregar os funcionários",
  );
}

/**
 * Projeção mínima usada na tela de alocações e seus seletores.
 */
export async function getAllocationEmployees(
  client: SupabaseServer,
): Promise<WorkforceAllocationEmployeeRow[]> {
  return getAllEmployeePages<WorkforceAllocationEmployeeRow>(
    client,
    ALLOCATION_EMPLOYEE_COLUMNS,
    "Não foi possível carregar os funcionários para alocação",
  );
}

export async function getEmployeeById(
  client: SupabaseServer,
  id: string,
): Promise<EmployeeRow | null> {
  const { data, error } = await client
    .from("employees")
    .select(EMPLOYEE_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  assertOk(error, "Não foi possível carregar o funcionário");
  return data as unknown as EmployeeRow | null;
}

export async function saveEmployee(
  client: SupabaseServer,
  input: SaveEmployeeOutput,
  userId: string,
): Promise<Pick<EmployeeRow, "id" | "registration">> {
  const values = {
    company_code: input.companyCode,
    company_name: input.companyName,
    name: input.name,
    billing_model: input.billingModel,
    admission_date: input.admissionDate || null,
    dismissal_date: input.dismissalDate || null,
    ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
    ...(input.location !== undefined ? { location: input.location || null } : {}),
    ...(input.shift !== undefined ? { shift: input.shift || null } : {}),
    ...(input.area !== undefined ? { area: input.area || null } : {}),
    ...(input.client !== undefined ? { client: input.client || null } : {}),
    ...(input.responsible1 !== undefined ? { responsible_1: input.responsible1 || null } : {}),
    ...(input.responsible2 !== undefined ? { responsible_2: input.responsible2 || null } : {}),
  };

  if (input.id) {
    // A matrícula é preservada na edição: só a criação gera um novo valor.
    const { data, error } = await client
      .from("employees")
      .update({ ...values, updated_by: userId })
      .eq("id", input.id)
      .select("id, registration")
      .single();

    assertOk(error, SAVE_EMPLOYEE_ERROR);
    return data as Pick<EmployeeRow, "id" | "registration">;
  }

  let lastError: { code?: string | null; message: string } | null = null;
  for (let attempt = 0; attempt < REGISTRATION_ATTEMPTS; attempt += 1) {
    const id = randomUUID();
    const registration = generateEmployeeRegistration();
    const { error } = await client.from("employees").insert({
      ...values,
      id,
      registration,
      created_by: userId,
    });

    if (!error) return { id, registration };

    lastError = error;
    // Só insiste quando o conflito é de matrícula; qualquer outro erro
    // (permissão, escopo de empresa etc.) deve chegar ao usuário imediatamente.
    if (!isRegistrationCollision(error)) break;
  }

  if (lastError && isRegistrationCollision(lastError)) {
    throw new Error(`${SAVE_EMPLOYEE_ERROR}: não foi possível gerar uma matrícula única. Tente novamente.`);
  }
  assertOk(lastError, SAVE_EMPLOYEE_ERROR);
  throw new Error(`${SAVE_EMPLOYEE_ERROR}: erro inesperado ao gerar matrícula.`);
}

/**
 * Intenções de desligamento abertas. A lista carrega todos os funcionários
 * de uma vez; buscar as marcações em uma única consulta evita N+1.
 */
export async function getEmployeeDismissalPlans(
  client: SupabaseServer,
): Promise<EmployeeDismissalPlanSummary[]> {
  const { data, error } = await client
    .from("employee_dismissal_plans")
    .select(DISMISSAL_PLAN_COLUMNS)
    .eq("status", "OPEN")
    .order("employee_id", { ascending: true });

  assertOk(error, "Não foi possível carregar as marcações de desligamento");
  return (data ?? []) as unknown as EmployeeDismissalPlanSummary[];
}

/**
 * Marca ou cancela a intenção de desligamento via RPC transacional.
 * Não altera `dismissal_date`: o desligamento efetivo continua no fluxo de
 * edição do funcionário.
 */
export async function saveEmployeeDismissalPlan(
  client: SupabaseServer,
  input: {
    employeeId: string;
    marked: boolean;
    note: string | null;
    expectedDismissalDate: string | null;
  },
): Promise<EmployeeDismissalPlanRow | null> {
  const { data, error } = await client.rpc("save_employee_dismissal_plan", {
    p_employee_id: input.employeeId,
    p_marked: input.marked,
    p_note: input.note,
    p_expected_dismissal_date: input.expectedDismissalDate,
  });

  assertOk(error, "Não foi possível salvar a marcação de desligamento");
  return (data as unknown as EmployeeDismissalPlanRow | null) ?? null;
}

export async function importEmployees(
  client: SupabaseServer,
  rows: {
    companyCode: string;
    companyName: string;
    registration: string;
    name: string;
    admissionDate: string | null;
    dismissalDate: string | null;
    registeredClient: string | null;
    registeredFunction: string | null;
  }[],
): Promise<number> {
  const { data, error } = await client.rpc("import_employees", {
    p_rows: rows.map((row) => ({
      company_code: row.companyCode,
      company_name: row.companyName,
      registration: row.registration,
      name: row.name,
      admission_date: row.admissionDate || null,
      dismissal_date: row.dismissalDate || null,
      registered_client: row.registeredClient || null,
      registered_function: row.registeredFunction || null,
    })),
  });
  assertOk(error, "Não foi possível importar os funcionários");
  return Number(data ?? 0);
}
