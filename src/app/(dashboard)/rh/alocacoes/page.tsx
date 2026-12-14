import { redirect } from "next/navigation";

import { EmployeeAllocationTree } from "@/components/rh/EmployeeAllocationTree";
import { WorkforceAllocationBoard } from "@/components/rh/WorkforceAllocationBoard";
import { WorkforceAllocationSimulation } from "@/components/rh/WorkforceAllocationSimulation";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { Header } from "@/components/layout/Header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getAllocationEmployees } from "@/lib/repositories/employees.repository";
import { getEmployeePhotoUrls } from "@/lib/repositories/employee-photos.repository";
import { getEmployeeAllocationNodes } from "@/lib/repositories/employee-allocation.repository";
import {
  getActiveWorkforceAllocationLinks,
  getWorkforceAllocationExceptions,
  getWorkforceAllocationNodes,
  getWorkforceAllocationRoleOptions,
  getWorkforceAllocationSubworks,
  getWorkforceAllocationWorks,
} from "@/lib/repositories/workforce-allocation.repository";
import {
  getWorkforceAllocationSimulationAssignments,
  getWorkforceAllocationSimulationNodes,
  getWorkforceAllocationSimulations,
  getWorkforceAllocationSimulationSubworks,
} from "@/lib/repositories/workforce-allocation-simulation.repository";
import {
  getOpenVacancyCountsByPosition,
  getWorkforceCostManagementData,
} from "@/lib/repositories/workforce-cost.repository";
import { hasPermission, isExternalAccess } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type {
  EmployeeAllocationNodeRow,
  WorkforceAllocationExceptionRow,
  WorkforceAllocationLinkRow,
  WorkforceAllocationNodeRow,
  WorkforceAllocationRoleOptionRow,
  WorkforceAllocationSimulationAssignmentRow,
  WorkforceAllocationSimulationNodeRow,
  WorkforceAllocationSimulationRow,
  WorkforceAllocationSimulationSubworkRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
} from "@/lib/types/database";
import type { EmployeeAllocationKind } from "@/lib/types/employee-allocation";
import type { EmployeeAllocationRow } from "@/lib/types/employee";
import type {
  WorkforceAllocationNodeType,
  WorkforceBoardEmployee,
} from "@/lib/types/workforce-allocation";
import {
  buildAllocationCostSummaries,
  buildRoleCostMap,
  type AllocationCostSummary,
} from "@/lib/workforce-costs";

export const metadata = { title: "Alocações de funcionários" };

const ACTIVE_VACANCY_STATUSES = [
  "VAGAS_ABERTAS",
  "TRIAGEM",
  "ENTREVISTA",
  "AGENDAMENTO_ASO",
  "INTEGRACAO",
] as const;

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
  let employeeRows: EmployeeAllocationRow[] = [];
  let workforceNodes: WorkforceAllocationNodeRow[] = [];
  let workforceLinks: WorkforceAllocationLinkRow[] = [];
  let workforceExceptions: WorkforceAllocationExceptionRow[] = [];
  let workforceRoles: WorkforceAllocationRoleOptionRow[] = [];
  let workforceWorks: WorkforceAllocationWorkRow[] = [];
  let workforceSubworks: WorkforceAllocationSubworkRow[] = [];
  let simulations: WorkforceAllocationSimulationRow[] = [];
  let simulationSubworks: WorkforceAllocationSimulationSubworkRow[] = [];
  let simulationNodes: WorkforceAllocationSimulationNodeRow[] = [];
  let simulationAssignments: WorkforceAllocationSimulationAssignmentRow[] = [];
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
  const external = isExternalAccess(access);
  let photoUrls: Record<string, string> = {};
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
    [
      nodes,
      employeeRows,
      workforceNodes,
      workforceLinks,
      workforceExceptions,
      workforceRoles,
      workforceWorks,
      workforceSubworks,
    ] = await Promise.all([
      getEmployeeAllocationNodes(client),
      getAllocationEmployees(client),
      getWorkforceAllocationNodes(client),
      getActiveWorkforceAllocationLinks(client),
      getWorkforceAllocationExceptions(client),
      getWorkforceAllocationRoleOptions(client),
      getWorkforceAllocationWorks(client),
      getWorkforceAllocationSubworks(client),
    ]);

    if (!external) {
      [
        simulations,
        simulationSubworks,
        simulationNodes,
        simulationAssignments,
      ] = await Promise.all([
        getWorkforceAllocationSimulations(client),
        getWorkforceAllocationSimulationSubworks(client),
        getWorkforceAllocationSimulationNodes(client),
        getWorkforceAllocationSimulationAssignments(client),
      ]);
    }

    if (!external) {
      const photoPaths = employeeRows
        .map((employee) => employee.photo_path)
        .filter((path): path is string => Boolean(path));
      if (photoPaths.length > 0) {
        try {
          photoUrls = await getEmployeePhotoUrls(client, photoPaths);
        } catch (error) {
          // A tela de alocação continua funcional se o Storage estiver indisponível.
          console.error(
            "[alocacoes] Não foi possível gerar as URLs das fotos dos funcionários.",
            error instanceof Error ? error.message : error,
          );
        }
      }
    }

    if (canViewCosts) {
      const [costData, openVacancyCounts, openVacancyRows] = await Promise.all([
        getWorkforceCostManagementData(client),
        getOpenVacancyCountsByPosition(client),
        client
          .from("recruitment_vacancies")
          .select("id, allocation_position_id, status, opening_date")
          .not("allocation_position_id", "is", null)
          .in("status", [...ACTIVE_VACANCY_STATUSES])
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
          description="Configure obras, sub-obras, áreas, turnos, centros de trabalho e posições."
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
    photoUrl: !external && employee.photo_path ? photoUrls[employee.photo_path] ?? null : null,
  }));

  const linkByEmployee = new Map(
    workforceLinks.map((link) => [link.employee_id, link]),
  );
  const activeEmployees = employeeRows.filter(
    (employee) => employee.status === "ATIVO" && employee.dismissal_date === null,
  );

  const boardEmployees: WorkforceBoardEmployee[] = activeEmployees.map((employee) => {
    const link = linkByEmployee.get(employee.id);
    return {
      id: employee.id,
      registration: employee.registration,
      name: employee.name,
      legacyPositionId: employee.allocation_position_id,
      workforcePositionId: link?.position_id ?? null,
      workforceStartedAt: link?.started_at ?? null,
      photoUrl: !external && employee.photo_path ? photoUrls[employee.photo_path] ?? null : null,
    };
  });

  const canCreate: Record<EmployeeAllocationKind, boolean> = {
    CLIENT: hasPermission(access, "rh.allocations.create_client"),
    LOCATION: hasPermission(access, "rh.allocations.create_location"),
    SHIFT: hasPermission(access, "rh.allocations.create_shift"),
    AREA: hasPermission(access, "rh.allocations.create_area"),
    POSITION: hasPermission(access, "rh.allocations.create_position"),
  };

  const canCreateWorkforce: Record<WorkforceAllocationNodeType, boolean> = {
    AREA: hasPermission(access, "rh.allocations.create_area"),
    SHIFT: hasPermission(access, "rh.allocations.create_shift"),
    WORK_CENTER: hasPermission(access, "rh.allocations.create_work_center"),
    POSITION: hasPermission(access, "rh.allocations.create_position"),
  };

  return (
    <>
      <Header
        title="Alocações de funcionários"
        description={
          external
            ? "Estrutura da operação da sua obra: sub-obras, áreas, turnos, centros de trabalho e posições."
            : "Monte a nova estrutura e transfira os funcionários; a estrutura anterior segue preservada até o fim da migração."
        }
      />
      <Tabs defaultValue="nova" className="space-y-4">
        <TabsList>
          <TabsTrigger value="nova">Nova estrutura</TabsTrigger>
          {!external ? <TabsTrigger value="simulacao">Simulação</TabsTrigger> : null}
          <TabsTrigger value="anterior">Estrutura anterior</TabsTrigger>
        </TabsList>
        <TabsContent value="nova">
          <WorkforceAllocationBoard
            legacyNodes={nodes}
            works={workforceWorks}
            subworks={workforceSubworks}
            nodes={workforceNodes}
            employees={boardEmployees}
            roleOptions={workforceRoles}
            exceptions={workforceExceptions}
            canCreate={canCreateWorkforce}
            canManageWorks={hasPermission(access, "rh.obras.manage")}
            canCreateSubworks={
              hasPermission(access, "rh.subobras.manage") ||
              hasPermission(access, "rh.allocations.create_location")
            }
            canManageSubworks={hasPermission(access, "rh.subobras.manage")}
            canEdit={hasPermission(access, "rh.allocations.edit")}
            canDeactivate={hasPermission(access, "rh.allocations.deactivate")}
            canDelete={hasPermission(access, "rh.allocations.delete")}
            canAssign={
              hasPermission(access, "rh.allocations.assign") && !external
            }
            simulatedWorkIds={simulations.map((simulation) => simulation.source_work_id)}
            canManageExceptions={
              hasPermission(access, "rh.allocations.manage_exceptions") && !external
            }
          />
        </TabsContent>
        {!external ? (
          <TabsContent value="simulacao">
            <WorkforceAllocationSimulation
              works={workforceWorks}
              simulations={simulations}
              subworks={simulationSubworks}
              nodes={simulationNodes}
              assignments={simulationAssignments}
              employees={boardEmployees}
              canAssign={hasPermission(access, "rh.allocations.assign")}
              canCreateSubworks={
                hasPermission(access, "rh.subobras.manage") ||
                hasPermission(access, "rh.allocations.create_location")
              }
              canManageSubworks={hasPermission(access, "rh.subobras.manage")}
              canCreate={canCreateWorkforce}
              canEdit={hasPermission(access, "rh.allocations.edit")}
              canDeactivate={hasPermission(access, "rh.allocations.deactivate")}
              canDelete={hasPermission(access, "rh.allocations.delete")}
            />
          </TabsContent>
        ) : null}
        <TabsContent value="anterior">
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
        </TabsContent>
      </Tabs>
    </>
  );
}
