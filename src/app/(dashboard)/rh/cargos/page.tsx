import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceFunctionsManager } from "@/components/rh/WorkforceFunctionsManager";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getWorkforceCostManagementData } from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import type { WorkforceCostManagementData } from "@/lib/types/workforce-cost";

export const metadata = { title: "Cargos e salários" };

export default async function WorkforceRolesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const canView =
    hasPermission(user.access, "rh.costs.view") ||
    hasPermission(user.access, "rh.costs.manage") ||
    hasPermission(user.access, "rh.recruitment.view") ||
    hasPermission(user.access, "rh.recruitment.manage");
  if (!canView) {
    return (
      <>
        <Header title="Cargos e salários" />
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
        <Header title="Cargos e salários" />
        <ErrorState
          title="Não foi possível carregar os cargos"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

  return (
    <>
      <Header
        title="Cargos e salários"
        description="Funções e níveis salariais compartilhados entre empresas; custos calculados com os parâmetros de cada obra."
      />
      <WorkforceFunctionsManager
        data={data}
    canManage={hasPermission(user.access, "rh.costs.manage")}
      />
    </>
  );
}
