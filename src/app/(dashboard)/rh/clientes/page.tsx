import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceClientsManager } from "@/components/rh/WorkforceClientsManager";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getWorkforceCostManagementData } from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import type { WorkforceCostManagementData } from "@/lib/types/workforce-cost";

export const metadata = { title: "Obras" };

export default async function WorkforceClientsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "rh.clients.view") && !hasPermission(user.access, "rh.clients.manage")) {
    return (
      <>
        <Header title="Obras" />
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
        description="Obras raiz da árvore de alocação, cada uma vinculada às tabelas de tributos e benefícios."
      />
      <WorkforceClientsManager
        data={data}
        canManage={hasPermission(user.access, "rh.clients.manage")}
        canManageCosts={hasPermission(user.access, "rh.costs.manage")}
        canViewCosts={
          hasPermission(user.access, "rh.costs.view") ||
          hasPermission(user.access, "rh.costs.manage")
        }
        canCreate={
          hasPermission(user.access, "rh.clients.manage") &&
          hasPermission(user.access, "rh.costs.manage")
        }
      />
    </>
  );
}
