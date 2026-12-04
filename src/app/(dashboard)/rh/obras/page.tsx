import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceLocationsManager } from "@/components/rh/WorkforceLocationsManager";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getWorkforceCostManagementData } from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import type { WorkforceCostManagementData } from "@/lib/types/workforce-cost";

export const metadata = { title: "Sub-Obras" };

export default async function WorkforceLocationsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "rh.subobras.view")) {
    return (
      <>
        <Header title="Sub-Obras" />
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
        <Header title="Sub-Obras" />
        <ErrorState
          title="Não foi possível carregar as sub-obras"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

  return (
    <>
      <Header
        title="Sub-Obras"
        description="Sub-obras associadas às obras principais da árvore de alocação."
      />
      <WorkforceLocationsManager
        data={data}
        canManage={hasPermission(user.access, "rh.subobras.manage")}
        canManageCosts={
          hasPermission(user.access, "rh.encargos.manage") &&
          hasPermission(user.access, "rh.provisoes.manage") &&
          hasPermission(user.access, "rh.beneficios.manage")
        }
      />
    </>
  );
}
