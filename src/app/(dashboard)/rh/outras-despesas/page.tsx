import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceAllocationExpensesManager } from "@/components/rh/WorkforceAllocationExpensesManager";
import { WorkforceCostItemsManager } from "@/components/rh/WorkforceCostItemsManager";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getWorkforceAllocationExpenseManagementData } from "@/lib/repositories/workforce-allocation-expense.repository";
import { getIndependentWorkforceCostManagementData } from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import type { WorkforceAllocationExpenseManagementData } from "@/lib/repositories/workforce-allocation-expense.repository";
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

  let allocationData: WorkforceAllocationExpenseManagementData | null = null;
  let legacyData: WorkforceCostManagementData | null = null;
  let loadError: unknown = null;
  try {
    const client = await createClient();
    [allocationData, legacyData] = await Promise.all([
      getWorkforceAllocationExpenseManagementData(client),
      getIndependentWorkforceCostManagementData(client),
    ]);
  } catch (error) {
    loadError = error;
  }

  if (loadError || !allocationData || !legacyData) {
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

  const canManage = hasPermission(user.access, "rh.despesas.manage");

  return (
    <>
      <Header
        title="Outras despesas"
        description="Cadastre despesas gerais para rateio por obras e funções e mantenha os registros legados da Estrutura Atual."
      />
      <div className="space-y-8">
        <WorkforceAllocationExpensesManager data={allocationData} canManage={canManage} />
        <div className="space-y-4 border-t pt-6">
          <div>
            <h2 className="text-lg font-semibold">Outras despesas legadas da Estrutura Atual</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Registros anteriores por sub-obra e cargo continuam disponíveis sem conversão
              automática para o novo rateio.
            </p>
          </div>
          <WorkforceCostItemsManager
            category="OUTRA_DESPESA"
            data={legacyData}
            canManage={canManage}
          />
        </div>
      </div>
    </>
  );
}
