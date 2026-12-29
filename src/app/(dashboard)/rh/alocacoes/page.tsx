import { redirect } from "next/navigation";

import { WorkforceAllocationBoard } from "@/components/rh/WorkforceAllocationBoard";
import { WorkforceAllocationSimulation } from "@/components/rh/WorkforceAllocationSimulation";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { Header } from "@/components/layout/Header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getAllocationEmployees } from "@/lib/repositories/employees.repository";
import { getEmployeePhotoUrls } from "@/lib/repositories/employee-photos.repository";
import {
  getActiveWorkforceAllocationLinks,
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
import { hasPermission, isExternalAccess } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type {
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
import type { WorkforceAllocationEmployeeRow } from "@/lib/types/employee";
import type {
  WorkforceAllocationNodeType,
  WorkforceBoardEmployee,
} from "@/lib/types/workforce-allocation";

export const metadata = { title: "Estrutura Atual" };

export default async function EmployeeAllocationsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "rh.allocations.view")) {
    return (
      <>
        <Header title="Estrutura Atual" />
        <AccessDenied />
      </>
    );
  }

  let employeeRows: WorkforceAllocationEmployeeRow[] = [];
  let workforceNodes: WorkforceAllocationNodeRow[] = [];
  let workforceLinks: WorkforceAllocationLinkRow[] = [];
  let workforceRoles: WorkforceAllocationRoleOptionRow[] = [];
  let workforceWorks: WorkforceAllocationWorkRow[] = [];
  let workforceSubworks: WorkforceAllocationSubworkRow[] = [];
  let simulations: WorkforceAllocationSimulationRow[] = [];
  let simulationSubworks: WorkforceAllocationSimulationSubworkRow[] = [];
  let simulationNodes: WorkforceAllocationSimulationNodeRow[] = [];
  let simulationAssignments: WorkforceAllocationSimulationAssignmentRow[] = [];
  let loadError: unknown = null;
  const access = user.access;
  const external = isExternalAccess(access);
  let photoUrls: Record<string, string> = {};
  try {
    const client = await createClient();
    [
      employeeRows,
      workforceNodes,
      workforceLinks,
      workforceRoles,
      workforceWorks,
      workforceSubworks,
    ] = await Promise.all([
      getAllocationEmployees(client),
      getWorkforceAllocationNodes(client),
      getActiveWorkforceAllocationLinks(client),
      getWorkforceAllocationRoleOptions(client),
      getWorkforceAllocationWorks(client),
      getWorkforceAllocationSubworks(client),
    ]);

    const photoPaths = external
      ? []
      : employeeRows
          .map((employee) => employee.photo_path)
          .filter((path): path is string => Boolean(path));
    const [simulationData, loadedPhotoUrls] = await Promise.all([
      !external
        ? Promise.all([
            getWorkforceAllocationSimulations(client),
            getWorkforceAllocationSimulationSubworks(client),
            getWorkforceAllocationSimulationNodes(client),
            getWorkforceAllocationSimulationAssignments(client),
          ]).then(
            ([
              loadedSimulations,
              loadedSimulationSubworks,
              loadedSimulationNodes,
              loadedSimulationAssignments,
            ]) => ({
              simulations: loadedSimulations,
              subworks: loadedSimulationSubworks,
              nodes: loadedSimulationNodes,
              assignments: loadedSimulationAssignments,
            }),
          )
        : Promise.resolve({
            simulations: [],
            subworks: [],
            nodes: [],
            assignments: [],
          }),
      photoPaths.length > 0
        ? getEmployeePhotoUrls(client, photoPaths).catch((error: unknown) => {
            // A tela de alocação continua funcional se o Storage estiver indisponível.
            console.error(
              "[alocacoes] Não foi possível gerar as URLs das fotos dos funcionários.",
              error instanceof Error ? error.message : error,
            );
            return {};
          })
        : Promise.resolve({}),
    ]);
    simulations = simulationData.simulations;
    simulationSubworks = simulationData.subworks;
    simulationNodes = simulationData.nodes;
    simulationAssignments = simulationData.assignments;
    photoUrls = loadedPhotoUrls;

  } catch (error) {
    loadError = error;
  }

  if (loadError) {
    return (
      <>
        <Header
          title="Estrutura Atual"
          description="Configure obras, sub-obras, áreas, turnos, centros de trabalho e posições."
        />
        <ErrorState
          title="Não foi possível carregar as alocações"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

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
      workforcePositionId: link?.position_id ?? null,
      workforceStartedAt: link?.started_at ?? null,
      photoUrl: !external && employee.photo_path ? photoUrls[employee.photo_path] ?? null : null,
    };
  });

  const canCreateWorkforce: Record<WorkforceAllocationNodeType, boolean> = {
    AREA: hasPermission(access, "rh.allocations.create_area"),
    SHIFT: hasPermission(access, "rh.allocations.create_shift"),
    WORK_CENTER: hasPermission(access, "rh.allocations.create_work_center"),
    POSITION: hasPermission(access, "rh.allocations.create_position"),
  };

  return (
    <>
      <Header
        title="Estrutura Atual"
        description={
          external
            ? "Estrutura Atual da operação da sua obra: sub-obras, áreas, turnos, centros de trabalho e posições."
            : "Gerencie a Estrutura Atual e aloque os funcionários nas posições."
        }
      />
      <Tabs defaultValue="nova" className="space-y-4">
        <TabsList>
          <TabsTrigger value="nova">Estrutura Atual</TabsTrigger>
          {!external ? <TabsTrigger value="simulacao">Simulação</TabsTrigger> : null}
        </TabsList>
        <TabsContent value="nova">
          <WorkforceAllocationBoard
            works={workforceWorks}
            subworks={workforceSubworks}
            nodes={workforceNodes}
            employees={boardEmployees}
            roleOptions={workforceRoles}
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
          />
        </TabsContent>
        {!external ? (
          <TabsContent value="simulacao">
            <WorkforceAllocationSimulation
              works={workforceWorks}
              simulations={simulations}
              subworks={simulationSubworks}
              nodes={simulationNodes}
              sourceNodes={workforceNodes}
              roleOptions={workforceRoles}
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
      </Tabs>
    </>
  );
}
