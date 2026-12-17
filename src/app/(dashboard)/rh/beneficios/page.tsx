import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceBenefitTablesManager } from "@/components/rh/WorkforceBenefitTablesManager";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getIndependentWorkforceCostManagementData } from "@/lib/repositories/workforce-cost.repository";
import {
  getWorkforceAllocationCostAssignments,
  getWorkforceAllocationSubworks,
  getWorkforceAllocationWorks,
} from "@/lib/repositories/workforce-allocation.repository";
import { createClient } from "@/lib/supabase/server";
import type {
  WorkforceAllocationCostLinks,
  WorkforceCostManagementData,
} from "@/lib/types/workforce-cost";

export const metadata = { title: "Benefícios" };

export default async function WorkforceBenefitsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "rh.beneficios.view")) {
    return (
      <>
        <Header title="Benefícios" />
        <AccessDenied />
      </>
    );
  }

  let data: WorkforceCostManagementData | null = null;
  let allocationLinks: WorkforceAllocationCostLinks | null = null;
  let loadError: unknown = null;
  try {
    const client = await createClient();
    const [costData, works, subworks, assignments] = await Promise.all([
      getIndependentWorkforceCostManagementData(client),
      getWorkforceAllocationWorks(client),
      getWorkforceAllocationSubworks(client),
      getWorkforceAllocationCostAssignments(client),
    ]);
    data = costData;
    if (hasPermission(user.access, "rh.allocations.view")) {
      allocationLinks = {
        works,
        subworks,
        taxAssignments: assignments.taxAssignments,
        benefitAssignments: assignments.benefitAssignments,
      };
    }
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
        allocationLinks={allocationLinks ?? undefined}
        canManage={hasPermission(user.access, "rh.beneficios.manage")}
      />
    </>
  );
}
