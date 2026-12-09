import { hasPermission, isExternalAccess } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { employeesSheet } from "@/lib/export/columns";
import { exportFileName, searchParamsRecord } from "@/lib/export/common";
import { workbookResponse } from "@/lib/export/workbook";
import { getEmployees } from "@/lib/repositories/employees.repository";
import { createClient } from "@/lib/supabase/server";
import { errorMessage } from "@/lib/utils/supabase-result";
import {
  filterEmployees,
  isEmployeeSortKey,
  parseEmployeeListFilters,
  sortEmployees,
  type EmployeeSortDirection,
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
      "client",
      "location",
      "shift",
      "area",
      "responsible_1",
      "responsible_2",
    ];
    const sortKey =
      typeof requestedSort === "string" &&
      isEmployeeSortKey(requestedSort) &&
      (!external || externalSortKeys.includes(requestedSort))
        ? requestedSort
        : "name";
    const direction: EmployeeSortDirection = params.sortDir === "desc" ? "desc" : "asc";

    const client = await createClient();
    // getEmployees uses the session-bound Supabase client, so database RLS
    // continues to enforce each external user's employee scope.
    const employees = await getEmployees(client);
    const filtered = filterEmployees(employees, filters);
    const sorted = sortEmployees(filtered, { key: sortKey, direction });

    return workbookResponse(
      exportFileName("funcionarios"),
      employeesSheet(sorted, { restricted: external }),
    );
  } catch (error) {
    return Response.json(
      { error: errorMessage(error, "Não foi possível exportar a lista.") },
      { status: 500 },
    );
  }
}
