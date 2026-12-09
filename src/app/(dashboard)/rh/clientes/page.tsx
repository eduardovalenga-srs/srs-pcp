import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceClientsManager } from "@/components/rh/WorkforceClientsManager";
import { WorkforceAllocationCostsManager } from "@/components/rh/WorkforceAllocationCostsManager";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getWorkforceCostManagementData } from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import {
  getWorkforceAllocationCostAssignments,
  getWorkforceAllocationSubworks,
  getWorkforceAllocationWorks,
} from "@/lib/repositories/workforce-allocation.repository";
import type { WorkforceCostManagementData } from "@/lib/types/workforce-cost";
import type {
  WorkforceAllocationBenefitAssignmentRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationTaxAssignmentRow,
  WorkforceAllocationWorkRow,
} from "@/lib/types/database";

export const metadata = { title: "Obras" };

export default async function WorkforceClientsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "rh.obras.view")) {
    return (
      <>
        <Header title="Obras" />
        <AccessDenied />
      </>
    );
  }

  let data: WorkforceCostManagementData | null = null;
  let newWorks: WorkforceAllocationWorkRow[] = [];
  let newSubworks: WorkforceAllocationSubworkRow[] = [];
  let newTaxAssignments: WorkforceAllocationTaxAssignmentRow[] = [];
  let newBenefitAssignments: WorkforceAllocationBenefitAssignmentRow[] = [];
  let loadError: unknown = null;
  try {
    const client = await createClient();
    const [costData, works, subworks, assignments] = await Promise.all([
      getWorkforceCostManagementData(client),
      getWorkforceAllocationWorks(client),
      getWorkforceAllocationSubworks(client),
      getWorkforceAllocationCostAssignments(client),
    ]);
    data = costData;
    newWorks = works;
    newSubworks = subworks;
    newTaxAssignments = assignments.taxAssignments;
    newBenefitAssignments = assignments.benefitAssignments;
  } catch (error) {
    loadError = error;
  }

  if (loadError || !data) {
    return (
      <>
        <Header title="Obras" />
        <ErrorState
          title="Não foi possível carregar as obras"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

  return (
    <>
      <Header
        title="Obras"
        description="Vincule custos às sub-obras da nova estrutura. A estrutura anterior permanece disponível separadamente."
      />
      <Tabs defaultValue="nova" className="space-y-4">
        <TabsList>
          <TabsTrigger value="nova">Nova estrutura</TabsTrigger>
          <TabsTrigger value="anterior">Estrutura anterior</TabsTrigger>
        </TabsList>
        <TabsContent value="nova">
          <WorkforceAllocationCostsManager
            works={newWorks}
            subworks={newSubworks}
            taxTables={data.taxTables}
            benefitTables={data.benefitTables}
            taxAssignments={newTaxAssignments}
            benefitAssignments={newBenefitAssignments}
            canManage={
              hasPermission(user.access, "rh.beneficios.manage") &&
              hasPermission(user.access, "rh.beneficios.view") &&
              (
                (
                  hasPermission(user.access, "rh.encargos.manage") &&
                  hasPermission(user.access, "rh.encargos.view") &&
                  hasPermission(user.access, "rh.provisoes.manage") &&
                  hasPermission(user.access, "rh.provisoes.view")
                ) ||
                (
                  hasPermission(user.access, "rh.tributos.manage") &&
                  hasPermission(user.access, "rh.tributos.view")
                ) ||
                hasPermission(user.access, "rh.costs.manage")
              )
            }
          />
        </TabsContent>
        <TabsContent value="anterior">
          <WorkforceClientsManager
            data={data}
            canManage={hasPermission(user.access, "rh.obras.manage")}
            canManageCosts={
              hasPermission(user.access, "rh.encargos.manage") &&
              hasPermission(user.access, "rh.provisoes.manage") &&
              hasPermission(user.access, "rh.beneficios.manage")
            }
            canViewCosts={
              hasPermission(user.access, "rh.encargos.view") &&
              hasPermission(user.access, "rh.provisoes.view") &&
              hasPermission(user.access, "rh.beneficios.view")
            }
            canCreate={
              hasPermission(user.access, "rh.obras.manage") &&
              hasPermission(user.access, "rh.encargos.manage") &&
              hasPermission(user.access, "rh.provisoes.manage") &&
              hasPermission(user.access, "rh.beneficios.manage")
            }
          />
        </TabsContent>
      </Tabs>
    </>
  );
}
