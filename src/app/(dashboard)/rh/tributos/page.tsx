import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceTaxTablesManager } from "@/components/rh/WorkforceTaxTablesManager";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getWorkforceCostManagementData } from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import type { WorkforceCostManagementData } from "@/lib/types/workforce-cost";

export const metadata = { title: "Tributos e encargos" };

export default async function WorkforceTaxesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "rh.costs.view") && !hasPermission(user.access, "rh.costs.manage")) {
    return (
      <>
        <Header title="Tributos e encargos" />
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
        <Header title="Tributos e encargos" />
        <ErrorState
          title="Não foi possível carregar os tributos"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

  return (
    <>
      <Header
        title="Tributos e encargos"
        description="Tabelas reutilizáveis de encargos e alíquotas, vinculadas a uma ou mais obras."
      />
      <WorkforceTaxTablesManager
        data={data}
        canManage={hasPermission(user.access, "rh.costs.manage")}
      />
    </>
  );
}
