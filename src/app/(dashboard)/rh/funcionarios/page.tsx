import { redirect } from "next/navigation";

import { hasPermission, isExternalAccess } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import {
  getEmployeeDismissalPlans,
  getEmployees,
} from "@/lib/repositories/employees.repository";
import { getEmployeePhotoUrls } from "@/lib/repositories/employee-photos.repository";
import { getEmployeePayrollBases } from "@/lib/repositories/employee-payroll-basis.repository";
import { getEmployeeRemunerations } from "@/lib/repositories/employee-remunerations.repository";
import {
  getActiveWorkforceAllocationAssignments,
  getWorkforceAllocationRoles,
} from "@/lib/repositories/workforce-allocation.repository";
import type {
  EmployeeDismissalPlanSummary,
  EmployeePayrollBasisSummary,
  EmployeeRemunerationSummary,
} from "@/lib/types/employee";
import {
  withWorkforceAllocations,
  type EmployeeListDataRow,
  type EmployeeListRow,
} from "@/lib/utils/employee-list";
import { todayISODate } from "@/lib/utils/dates";
import { withWorkforceSalaryFallbacks } from "@/lib/workforce-salary-fallback";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { Header } from "@/components/layout/Header";
import { ListPage } from "@/components/layout/ListPage";
import { EmployeesList } from "@/components/rh/EmployeesList";

export const metadata = { title: "Funcionários" };

export default async function FuncionariosPage() {
  const sessionUser = await getSessionUser();
  if (!sessionUser) redirect("/login");

  if (!hasPermission(sessionUser.access, "rh.employees.view")) {
    return (
      <>
        <Header title="Funcionários" description="Cadastro e consulta de funcionários." />
        <AccessDenied />
      </>
    );
  }

  const external = isExternalAccess(sessionUser.access);
  const canViewRemuneration =
    !external && hasPermission(sessionUser.access, "rh.employees.remuneration.view");

  let employees: EmployeeListDataRow[];
  let payrollBases: EmployeePayrollBasisSummary[] = [];
  let remunerations: EmployeeRemunerationSummary[] = [];
  let dismissalPlans: EmployeeDismissalPlanSummary[] = [];
  let photoUrls: Record<string, string> = {};
  try {
    const client = await createClient();
    const [employeeRows, allocationAssignments] = await Promise.all([
      getEmployees(client),
      getActiveWorkforceAllocationAssignments(client),
    ]);
    employees = withWorkforceAllocations(employeeRows, allocationAssignments);
    const photoPaths = external
      ? []
      : employees
          .map((employee) => employee.photo_path)
          .filter((path): path is string => Boolean(path));
    const [loadedPayrollBases, loadedPhotoUrls, loadedRemunerations, loadedDismissalPlans] =
      await Promise.all([
        !external
          ? getEmployeePayrollBases(client).catch((error: unknown) => {
              // A lista permanece disponível sem a base, e nenhum valor salarial é lido aqui.
              console.error(
                "[funcionarios] Não foi possível carregar as bases da folha.",
                error instanceof Error ? error.message : error,
              );
              return [];
            })
          : Promise.resolve([]),
        photoPaths.length > 0
          ? getEmployeePhotoUrls(client, photoPaths).catch((error: unknown) => {
              // A lista continua disponível mesmo sem as miniaturas.
              console.error(
                "[funcionarios] Não foi possível gerar as URLs das fotos.",
                error instanceof Error ? error.message : error,
              );
              return {};
            })
          : Promise.resolve({}),
        canViewRemuneration
          ? getEmployeeRemunerations(client).catch((error: unknown) => {
              // O salário nunca é registrado em log.
              console.error(
                "[funcionarios] Não foi possível carregar as remunerações.",
                error instanceof Error ? error.message : error,
              );
              return [];
            })
          : Promise.resolve([]),
        !external
          ? getEmployeeDismissalPlans(client).catch((error: unknown) => {
              // A lista funcional continua disponível sem as marcações.
              console.error(
                "[funcionarios] Não foi possível carregar as marcações de desligamento.",
                error instanceof Error ? error.message : error,
              );
              return [];
            })
          : Promise.resolve([]),
      ]);
    payrollBases = loadedPayrollBases;
    photoUrls = loadedPhotoUrls;
    remunerations = loadedRemunerations;
    dismissalPlans = loadedDismissalPlans;

    if (canViewRemuneration && remunerations.some((item) => item.amount === 0)) {
      try {
        const roles = await getWorkforceAllocationRoles(client);
        remunerations = withWorkforceSalaryFallbacks(
          remunerations,
          allocationAssignments,
          roles,
          todayISODate(),
        );
      } catch (error) {
        // A remuneração original segue disponível se o catálogo de cargos
        // não puder ser consultado pelo perfil atual.
        console.error(
          "[funcionarios] Não foi possível consultar os salários I-A dos cargos.",
          error instanceof Error ? error.message : error,
        );
      }
    }
  } catch (error) {
    return (
      <>
        <Header title="Funcionários" description="Cadastro e consulta de funcionários." />
        <ErrorState
          title="Não foi possível carregar os funcionários"
          message={error instanceof Error ? error.message : "Erro desconhecido."}
        />
      </>
    );
  }

  const remunerationByEmployee = Object.fromEntries(
    remunerations.map((item) => [item.employee_id, item]),
  );
  const payrollBasisByEmployee = Object.fromEntries(
    payrollBases.map((item) => [item.employee_id, item.basis]),
  );
  const dismissalPlanByEmployee = Object.fromEntries(
    dismissalPlans.map((item) => [item.employee_id, item]),
  );

  const visibleEmployees: EmployeeListRow[] = external
    ? employees.map(({ billing_model, phone, photo_path, ...employee }) => {
        void billing_model;
        void phone;
        void photo_path;
        return employee;
      })
    : employees.map(({ billing_model, ...employee }) => {
        void billing_model;
        return {
          ...employee,
          payroll_basis: payrollBasisByEmployee[employee.id] ?? null,
          photo_url: employee.photo_path ? photoUrls[employee.photo_path] ?? null : null,
        };
      });

  return (
    <ListPage>
      <Header
        title="Funcionários"
        description={
          external
            ? "Funcionários alocados à operação ou vinculados à obra cadastrada na folha."
            : "Cadastro e consulta de funcionários."
        }
      />
      <EmployeesList
        employees={visibleEmployees}
        canCreate={hasPermission(sessionUser.access, "rh.employees.create")}
        canEdit={hasPermission(sessionUser.access, "rh.employees.edit")}
        canImport={hasPermission(sessionUser.access, "rh.employees.import")}
        canViewRemuneration={canViewRemuneration}
        remunerations={remunerationByEmployee}
        canManageDismissalPlan={
          !external && hasPermission(sessionUser.access, "rh.employees.dismissal.manage")
        }
        dismissalPlans={dismissalPlanByEmployee}
        today={todayISODate()}
        restricted={external}
      />
    </ListPage>
  );
}
