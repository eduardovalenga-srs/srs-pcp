import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceAllocationExpensesManager } from "@/components/rh/WorkforceAllocationExpensesManager";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getWorkforceAllocationExpenseManagementData } from "@/lib/repositories/workforce-allocation-expense.repository";
import { createClient } from "@/lib/supabase/server";
import type { WorkforceAllocationExpenseManagementData } from "@/lib/repositories/workforce-allocation-expense.repository";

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
  let loadError: unknown = null;
  try {
    const client = await createClient();
    allocationData = await getWorkforceAllocationExpenseManagementData(client);
  } catch (error) {
    loadError = error;
  }

  if (loadError || !allocationData) {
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
        description="Cadastre despesas gerais para rateio por sub-obras e funções pelo faturamento projetado."
      />
      <WorkforceAllocationExpensesManager data={allocationData} canManage={canManage} />
    </>
  );
}
