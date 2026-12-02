import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceCostItemsManager } from "@/components/rh/WorkforceCostItemsManager";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getWorkforceCostManagementData } from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import type { WorkforceCostManagementData } from "@/lib/types/workforce-cost";

export const metadata = { title: "Outras despesas" };

export default async function WorkforceOtherExpensesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "rh.costs.view") && !hasPermission(user.access, "rh.costs.manage")) {
    return (
      <>
        <Header title="Outras despesas" />
        <AccessDenied />
      </>
    );
  }

  let data: WorkforceCostManagementData | null = null;
  let loadError: unknown = null;
  try {
    const client = await createClient();
    data = await getWorkforceCostManagementData(client);
  } catch (error) {
    loadError = error;
  }

  if (loadError || !data) {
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
        description="Despesas adicionais por obra ou cargo que entram no custo de mão de obra."
      />
      <WorkforceCostItemsManager
        category="OUTRA_DESPESA"
        data={data}
        canManage={hasPermission(user.access, "rh.costs.manage")}
      />
    </>
  );
}
