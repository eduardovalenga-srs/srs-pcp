import { redirect } from "next/navigation";

import { EmployeeAllocationTree } from "@/components/rh/EmployeeAllocationTree";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { Header } from "@/components/layout/Header";
import { getEmployees } from "@/lib/repositories/employees.repository";
import { getEmployeeAllocationNodes } from "@/lib/repositories/employee-allocation.repository";
import {
  getOpenVacancyCountsByPosition,
  getWorkforceCostManagementData,
} from "@/lib/repositories/workforce-cost.repository";
import { hasPermission, isExternalAccess } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { EmployeeRow, EmployeeAllocationNodeRow } from "@/lib/types/database";
import type { EmployeeAllocationKind } from "@/lib/types/employee-allocation";
import {
  buildAllocationCostSummaries,
  buildRoleCostMap,
  type AllocationCostSummary,
} from "@/lib/workforce-costs";

export const metadata = { title: "Alocações de funcionários" };

export default async function EmployeeAllocationsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "rh.allocations.view")) {
    return (
      <>
        <Header title="Alocações de funcionários" />
        <AccessDenied />
      </>
    );
  }

  let nodes: EmployeeAllocationNodeRow[] = [];
  let employeeRows: EmployeeRow[] = [];
  let costByNode: Record<string, AllocationCostSummary> = {};
  let roles: {
    id: string;
    client_id: string | null;
    name: string;
    level: string;
    base_salary: number | null;
    active: boolean;
  }[] = [];
  const openVacancyIdByPosition: Record<string, string> = {};
  let loadError: unknown = null;
  const access = user.access;
  const canViewCosts =
    hasPermission(access, "rh.costs.view") ||
    hasPermission(access, "rh.costs.manage") ||
    (hasPermission(access, "rh.cargos.view") &&
      hasPermission(access, "rh.encargos.view") &&
      hasPermission(access, "rh.provisoes.view") &&
      hasPermission(access, "rh.beneficios.view") &&
      hasPermission(access, "rh.despesas.view"));

  try {
    const client = await createClient();
    [nodes, employeeRows] = await Promise.all([
      getEmployeeAllocationNodes(client),
      getEmployees(client),
    ]);

    if (canViewCosts) {
      const [costData, openVacancyCounts, openVacancyRows] = await Promise.all([
        getWorkforceCostManagementData(client),
        getOpenVacancyCountsByPosition(client),
        client
          .from("recruitment_vacancies")
          .select("id, allocation_position_id, status, opening_date")
          .not("allocation_position_id", "is", null)
          .in("status", [
            "VAGAS_ABERTAS",
            "TRIAGEM",
            "ENTREVISTA",
            "AGENDAMENTO_ASO",
            "INTEGRACAO",
          ])
          .order("opening_date", { ascending: true }),
      ]);

      roles = costData.roles.map((role) => ({
        id: role.id,
        client_id: role.client_id,
        name: role.name,
        level: role.level,
        base_salary: role.base_salary === null ? null : Number(role.base_salary),
        active: role.active,
      }));

      const locationNodes = nodes.filter(
        (node) => node.node_type === "LOCATION" && node.parent_id !== null,
      );
      const roleCostByRoleId = buildRoleCostMap({
        roles: costData.roles.flatMap((role) => {
          const applicableLocations = locationNodes.filter(
            (location) =>
              role.client_id === null || role.client_id === location.parent_id,
          );
          return applicableLocations.map((location) => ({
            id: role.id,
            client_id: location.parent_id as string,
            location_id: location.id,
            name: `${role.name} — ${role.level}`,
            base_salary: role.base_salary,
          }));
        }),
        items: costData.items.map((item) => ({
          ...item,
          value: Number(item.value),
        })),
        hoursByClient: new Map(Object.entries(costData.hoursByClient)),
      });

      const occupiedPositionIds = new Set(
        employeeRows
          .filter((employee) => employee.status === "ATIVO" && employee.allocation_position_id)
          .map((employee) => employee.allocation_position_id!),
      );

      const summaries = buildAllocationCostSummaries({
        nodes: nodes.map((node) => ({
          id: node.id,
          parent_id: node.parent_id,
          node_type: node.node_type,
          active: node.active,
          role_id: node.role_id,
        })),
        occupiedPositionIds,
        openVacancyCountByPosition: openVacancyCounts,
        roleCostByRoleId,
      });
      costByNode = Object.fromEntries(summaries);

      for (const vacancy of openVacancyRows.data ?? []) {
        if (vacancy.allocation_position_id && !openVacancyIdByPosition[vacancy.allocation_position_id]) {
          openVacancyIdByPosition[vacancy.allocation_position_id] = vacancy.id;
        }
      }
    }
  } catch (error) {
    loadError = error;
  }

  if (loadError) {
    return (
      <>
        <Header
          title="Alocações de funcionários"
          description="Configure obras, sub-obras, turnos, áreas e posições."
        />
        <ErrorState
          title="Não foi possível carregar as alocações"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

  const employees = employeeRows.map((employee) => ({
    id: employee.id,
    registration: employee.registration,
    name: employee.name,
    status: employee.status,
    allocation_position_id: employee.allocation_position_id,
  }));

  const external = isExternalAccess(access);
  const canCreate: Record<EmployeeAllocationKind, boolean> = {
    CLIENT: hasPermission(access, "rh.allocations.create_client"),
    LOCATION: hasPermission(access, "rh.allocations.create_location"),
    SHIFT: hasPermission(access, "rh.allocations.create_shift"),
    AREA: hasPermission(access, "rh.allocations.create_area"),
    POSITION: hasPermission(access, "rh.allocations.create_position"),
  };

  return (
    <>
      <Header
        title="Alocações de funcionários"
        description={
          external
            ? "Estrutura da operação da sua obra: sub-obras, turnos, áreas e posições."
            : "Configure obras, sub-obras, turnos, áreas e posições; cada posição comporta um funcionário."
        }
      />
      <EmployeeAllocationTree
        nodes={nodes}
        employees={employees}
        canCreateClient={canCreate.CLIENT}
        canCreate={canCreate}
        canEdit={hasPermission(access, "rh.allocations.edit")}
        canDelete={hasPermission(access, "rh.allocations.delete")}
        canAssign={hasPermission(access, "rh.allocations.assign")}
        canViewCosts={canViewCosts}
        canOpenVacancy={hasPermission(access, "rh.recruitment.manage")}
        costByNode={costByNode}
        roles={roles}
        openVacancyIdByPosition={openVacancyIdByPosition}
      />
    </>
  );
}
