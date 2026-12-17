import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceTaxTablesManager } from "@/components/rh/WorkforceTaxTablesManager";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission, type PermissionKey } from "@/lib/auth/access";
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
import type { TaxTableKind } from "@/lib/workforce-costs";

const PAGE_CONFIG = {
  ENCARGOS: {
    title: "Encargos",
    description: "Tabelas reutilizáveis de encargos patronais, vinculadas a sub-obras da Estrutura Atual.",
    view: "rh.encargos.view",
    manage: "rh.encargos.manage",
    error: "Não foi possível carregar os encargos",
  },
  PROVISOES: {
    title: "Provisões",
    description: "Tabelas reutilizáveis de provisões trabalhistas, vinculadas a sub-obras da Estrutura Atual.",
    view: "rh.provisoes.view",
    manage: "rh.provisoes.manage",
    error: "Não foi possível carregar as provisões",
  },
} as const satisfies Record<
  TaxTableKind,
  { title: string; description: string; view: PermissionKey; manage: PermissionKey; error: string }
>;

export async function WorkforceTaxTablePage({ tableKind }: { tableKind: TaxTableKind }) {
  const config = PAGE_CONFIG[tableKind];
  const user = await getSessionUser();
  if (!user) redirect("/login");

  if (!hasPermission(user.access, config.view) && !hasPermission(user.access, "rh.tributos.view")) {
    return (
      <>
        <Header title={config.title} />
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
        <Header title={config.title} />
        <ErrorState
          title={config.error}
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

  return (
    <>
      <Header title={config.title} description={config.description} />
      <WorkforceTaxTablesManager
        data={data}
        allocationLinks={allocationLinks ?? undefined}
        tableKind={tableKind}
        canManage={
          hasPermission(user.access, config.manage) ||
          hasPermission(user.access, "rh.tributos.manage")
        }
      />
    </>
  );
}
