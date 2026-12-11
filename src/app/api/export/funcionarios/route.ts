import { hasPermission, isExternalAccess } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { employeesSheet } from "@/lib/export/columns";
import { exportFileName, searchParamsRecord } from "@/lib/export/common";
import { workbookResponse } from "@/lib/export/workbook";
import { getEmployees, getEmployeeDismissalPlans } from "@/lib/repositories/employees.repository";
import { getEmployeePayrollBases } from "@/lib/repositories/employee-payroll-basis.repository";
import { getActiveWorkforceAllocationAssignments } from "@/lib/repositories/workforce-allocation.repository";
import type {
  EmployeeDismissalPlanSummary,
  EmployeePayrollBasisSummary,
} from "@/lib/types/employee";
import { createClient } from "@/lib/supabase/server";
import { errorMessage } from "@/lib/utils/supabase-result";
import { todayISODate } from "@/lib/utils/dates";
import {
  filterEmployees,
  isEmployeeSortKey,
  parseEmployeeListFilters,
  sortEmployees,
  type EmployeeSortDirection,
  withWorkforceAllocations,
} from "@/lib/utils/employee-list";

/** GET /api/export/funcionarios — exporta todos os funcionários do recorte atual. */
export async function GET(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return Response.json({ error: "Sessão expirada. Entre novamente." }, { status: 401 });
    }
    if (!hasPermission(user.access, "rh.employees.view")) {
      return Response.json(
        { error: "Seu perfil não tem permissão para exportar esta lista." },
        { status: 403 },
      );
    }

    const external = isExternalAccess(user.access);
    const params = searchParamsRecord(request);
    const filters = parseEmployeeListFilters(params);
    if (external) {
      // Não aceite filtros de colunas que não estão disponíveis na visão
      // externa; além de manter o espelhamento da tela, evita inferência
      // indireta de dados internos por filtros enviados manualmente.
      filters.company = "";
      filters.registeredClient = "";
      filters.registeredFunction = "";
      filters.experience = "ALL";
      filters.admissionFrom = null;
      filters.admissionTo = null;
      filters.dismissalFrom = null;
      filters.dismissalTo = null;
    }

    const requestedSort = params.sort;
    const externalSortKeys = [
      "registration",
      "name",
      "status",
      "allocation_work",
      "allocation_subwork",
      "allocation_area",
      "allocation_shift",
      "allocation_work_center",
      "allocation_position",
      "allocation_leader",
      "allocation_supervisor",
    ];
    const sortKey =
      typeof requestedSort === "string" &&
      isEmployeeSortKey(requestedSort) &&
      (!external || externalSortKeys.includes(requestedSort))
        ? requestedSort
        : "name";
    const direction: EmployeeSortDirection = params.sortDir === "desc" ? "desc" : "asc";

    const client = await createClient();
    // Both reads use the session-bound Supabase client, preserving database
    // RLS for each external user's employee and allocation scope.
    const [employeeRows, allocationAssignments] = await Promise.all([
      getEmployees(client),
      getActiveWorkforceAllocationAssignments(client),
    ]);
    let payrollBases: EmployeePayrollBasisSummary[] = [];
    if (!external) {
      try {
        payrollBases = await getEmployeePayrollBases(client);
      } catch (error) {
        // A exportação continua sem a base se a leitura segura falhar.
        console.error(
          "[export/funcionarios] Não foi possível carregar as bases da folha.",
          error instanceof Error ? error.message : error,
        );
      }
    }
    const payrollBasisByEmployee = Object.fromEntries(
      payrollBases.map((item) => [item.employee_id, item.basis]),
    );
    const employees = withWorkforceAllocations(employeeRows, allocationAssignments).map((employee) => ({
      ...employee,
      payroll_basis: external ? null : payrollBasisByEmployee[employee.id] ?? null,
    }));
    const today = todayISODate();
    const filtered = filterEmployees(employees, filters, today);
    const sorted = sortEmployees(filtered, { key: sortKey, direction });

    let dismissalPlans: Record<string, EmployeeDismissalPlanSummary> = {};
    if (!external) {
      try {
        const plans = await getEmployeeDismissalPlans(client);
        dismissalPlans = Object.fromEntries(plans.map((plan) => [plan.employee_id, plan]));
      } catch (error) {
        // A exportação operacional continua mesmo sem as marcações.
        console.error(
          "[export/funcionarios] Não foi possível carregar as marcações de desligamento.",
          error instanceof Error ? error.message : error,
        );
      }
    }

    return workbookResponse(
      exportFileName("funcionarios"),
      employeesSheet(sorted, {
        restricted: external,
        dismissalPlans,
        today,
      }),
    );
  } catch (error) {
    return Response.json(
      { error: errorMessage(error, "Não foi possível exportar a lista.") },
      { status: 500 },
    );
  }
}
