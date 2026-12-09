import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceCostItemsManager } from "@/components/rh/WorkforceCostItemsManager";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import {
  getIndependentWorkforceCostManagementData,
  getWorkforceCostManagementData,
} from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import type { WorkforceCostManagementData } from "@/lib/types/workforce-cost";

export const metadata = { title: "Outras despesas" };

export default async function WorkforceOtherExpensesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "rh.despesas.view")) {
    return (
      <>
        <Header title="Outras despesas" />
        <AccessDenied />
      </>
    );
  }

  let data: WorkforceCostManagementData | null = null;
  let independentData: WorkforceCostManagementData | null = null;
  let loadError: unknown = null;
  try {
    const client = await createClient();
    [data, independentData] = await Promise.all([
      getWorkforceCostManagementData(client),
      getIndependentWorkforceCostManagementData(client),
    ]);
  } catch (error) {
    loadError = error;
  }

  if (loadError || !data || !independentData) {
    return (
      <>
        <Header title="Outras despesas" />
        <ErrorState
          title="Não foi possível carregar as despesas"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

  return (
    <>
      <Header
        title="Outras despesas"
        description="Cadastre despesas da nova estrutura sem modificar os custos já vinculados à estrutura anterior."
      />
      <Tabs defaultValue="nova" className="space-y-4">
        <TabsList>
          <TabsTrigger value="nova">Nova estrutura</TabsTrigger>
          <TabsTrigger value="anterior">Estrutura anterior</TabsTrigger>
        </TabsList>
        <TabsContent value="nova">
          <WorkforceCostItemsManager
            category="OUTRA_DESPESA"
            data={independentData}
            canManage={hasPermission(user.access, "rh.despesas.manage")}
            independent
          />
        </TabsContent>
        <TabsContent value="anterior">
          <WorkforceCostItemsManager
            category="OUTRA_DESPESA"
            data={data}
            canManage={hasPermission(user.access, "rh.despesas.manage")}
          />
        </TabsContent>
      </Tabs>
    </>
  );
}
