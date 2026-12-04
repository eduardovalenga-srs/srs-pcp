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
  if (!hasPermission(user.access, "rh.obras.view")) {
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
        description="Obras raiz da árvore de alocação, com tabelas de Encargos, Provisões e Benefícios nas sub-obras."
      />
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
    </>
  );
}
