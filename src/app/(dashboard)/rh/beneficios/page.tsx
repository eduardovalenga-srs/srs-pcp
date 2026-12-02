import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceBenefitTablesManager } from "@/components/rh/WorkforceBenefitTablesManager";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getWorkforceCostManagementData } from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import type { WorkforceCostManagementData } from "@/lib/types/workforce-cost";

export const metadata = { title: "Benefícios" };

export default async function WorkforceBenefitsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "rh.costs.view") && !hasPermission(user.access, "rh.costs.manage")) {
    return (
      <>
        <Header title="Benefícios" />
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
        <Header title="Benefícios" />
        <ErrorState
          title="Não foi possível carregar os benefícios"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

  return (
    <>
      <Header
        title="Benefícios"
        description="Tabelas reutilizáveis de benefícios mensais, vinculadas a uma ou mais obras."
      />
      <WorkforceBenefitTablesManager
        data={data}
        canManage={hasPermission(user.access, "rh.costs.manage")}
      />
    </>
  );
}
