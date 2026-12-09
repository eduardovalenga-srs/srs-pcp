"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/auth/access";
import { requireSessionUser } from "@/lib/auth/session";
import {
  importEmployees,
  saveEmployee,
  saveEmployeeDismissalPlan,
} from "@/lib/repositories/employees.repository";
import { createClient } from "@/lib/supabase/server";
import { errorMessage } from "@/lib/utils/supabase-result";
import { firstZodMessage } from "@/lib/validators/common";
import {
  employeeDismissalPlanSchema,
  type EmployeeDismissalPlanInput,
} from "@/lib/validators/employee-dismissal-plan.schema";
import {
  importEmployeeRowsSchema,
  saveEmployeeSchema,
  type SaveEmployeeInput,
} from "@/lib/validators/employee.schema";
import type { EmployeeImportRow } from "@/lib/types/employee";

export type EmployeeActionResult = {
  success: boolean;
  message: string;
  id?: string;
  registration?: string;
};

export async function saveEmployeeAction(input: SaveEmployeeInput): Promise<EmployeeActionResult> {
  try {
    const user = await requireSessionUser();
    const parsed = saveEmployeeSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };

    const required = parsed.data.id ? "rh.employees.edit" : "rh.employees.create";
    if (
      !hasPermission(user.access, "rh.employees.view") ||
      !hasPermission(user.access, required)
    ) {
      return { success: false, message: "Você não tem permissão para executar esta ação." };
    }

    const client = await createClient();
    const saved = await saveEmployee(client, parsed.data, user.id);
    revalidatePath("/rh/funcionarios");
    return {
      success: true,
      message: "Funcionário salvo com sucesso.",
      id: saved.id,
      ...(parsed.data.id ? {} : { registration: saved.registration }),
    };
  } catch (error) {
    const message = errorMessage(error);
    if (/employees_company_registration_unique/i.test(message)) {
      return { success: false, message: "Já existe funcionário com essa matrícula nesta empresa." };
    }
    if (/row-level security policy for table ["']employees["']/i.test(message)) {
      return {
        success: false,
        message:
          "Não foi possível salvar o funcionário. Confira se você tem permissão para cadastrar funcionários e acesso à empresa selecionada.",
      };
    }
    return { success: false, message };
  }
}

export async function setEmployeeDismissalPlanAction(
  input: EmployeeDismissalPlanInput,
): Promise<EmployeeActionResult> {
  try {
    const user = await requireSessionUser();
    const parsed = employeeDismissalPlanSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };

    if (
      !hasPermission(user.access, "rh.employees.view") ||
      !hasPermission(user.access, "rh.employees.dismissal.manage")
    ) {
      return { success: false, message: "Você não tem permissão para gerenciar desligamentos." };
    }

    const client = await createClient();
    await saveEmployeeDismissalPlan(client, parsed.data);
    revalidatePath("/rh/funcionarios");
    return {
      success: true,
      message: parsed.data.marked
        ? "Funcionário marcado para desligamento."
        : "Marcação de desligamento cancelada.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function importEmployeesAction(rows: EmployeeImportRow[]): Promise<EmployeeActionResult> {
  try {
    await requirePermission("rh.employees.import");
    const parsed = importEmployeeRowsSchema.safeParse(
      rows.map((row) => ({
        company_code: row.company_code,
        company_name: row.company_name,
        registration: row.registration,
        name: row.name,
        admission_date: row.admission_date,
        dismissal_date: row.dismissal_date,
        registered_client: row.registered_client,
        registered_function: row.registered_function,
      })),
    );
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };

    const client = await createClient();
    const count = await importEmployees(
      client,
      parsed.data.map((row) => ({
        companyCode: row.company_code,
        companyName: row.company_name,
        registration: row.registration,
        name: row.name,
        admissionDate: row.admission_date,
        dismissalDate: row.dismissal_date,
        registeredClient: row.registered_client,
        registeredFunction: row.registered_function,
      })),
    );
    revalidatePath("/rh/funcionarios");
    return { success: true, message: `${count} funcionário(s) processado(s) na importação.` };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}
