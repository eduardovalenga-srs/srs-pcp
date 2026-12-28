import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceAllocationRolesManager } from "@/components/rh/WorkforceAllocationRolesManager";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import {
  getActiveWorkforceAllocationAssignments,
  getWorkforceAllocationCostSettings,
  getWorkforceAllocationRoleBillingPrices,
  getWorkforceAllocationRoles,
  getWorkforceRoleSubworkSalaries,
  getWorkforceAllocationSubworks,
  getWorkforceAllocationWorks,
} from "@/lib/repositories/workforce-allocation.repository";
import { getWorkforceCostManagementData } from "@/lib/repositories/workforce-cost.repository";
import { getWorkforceEpis, getWorkforceRoleEpis } from "@/lib/repositories/workforce-epi.repository";
import {
  buildWorkforceRoleSubworkCostSuggestions,
  type WorkforceRoleSubworkCostSuggestion,
} from "@/lib/workforce-billing-prices";
import type {
  WorkforceAllocationRoleBillingPriceRow,
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
} from "@/lib/types/database";
import type { WorkforceAllocationAssignment } from "@/lib/types/workforce-allocation";

export const metadata = { title: "Cargos e salários" };

export default async function WorkforceRolesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const canView = hasPermission(user.access, "rh.cargos.view");
  if (!canView) {
    return (
      <>
        <Header title="Cargos e salários" />
        <AccessDenied />
      </>
    );
  }

  let newWorks: WorkforceAllocationWorkRow[] = [];
  let newSubworks: WorkforceAllocationSubworkRow[] = [];
  let newRoles: WorkforceAllocationRoleRow[] = [];
  let newPrices: WorkforceAllocationRoleBillingPriceRow[] = [];
  let newSubworkSalaries: Awaited<ReturnType<typeof getWorkforceRoleSubworkSalaries>> = [];
  let newCostSuggestions: Record<string, WorkforceRoleSubworkCostSuggestion> = {};
  let newAssignments: WorkforceAllocationAssignment[] = [];
  let newEpis: Awaited<ReturnType<typeof getWorkforceEpis>> = [];
  let newRoleEpis: Awaited<ReturnType<typeof getWorkforceRoleEpis>> = [];
  let newHoursByWork: Record<string, number> = {};
  let loadError: unknown = null;
  try {
    const client = await createClient();
    const canViewEpis = hasPermission(user.access, "rh.epis.view");
    const canViewCosts =
      hasPermission(user.access, "rh.costs.view") ||
      hasPermission(user.access, "rh.costs.manage");
    const [works, subworks, roles, settings, prices, assignments, epis, roleEpis, costData, subworkSalaries] = await Promise.all([
      getWorkforceAllocationWorks(client),
      getWorkforceAllocationSubworks(client),
      getWorkforceAllocationRoles(client),
      getWorkforceAllocationCostSettings(client),
      getWorkforceAllocationRoleBillingPrices(client),
      getActiveWorkforceAllocationAssignments(client),
      canViewEpis ? getWorkforceEpis(client) : Promise.resolve([]),
      canViewEpis ? getWorkforceRoleEpis(client) : Promise.resolve([]),
      canViewCosts ? getWorkforceCostManagementData(client) : Promise.resolve(null),
      getWorkforceRoleSubworkSalaries(client),
    ]);
    newWorks = works;
    newSubworks = subworks;
    newRoles = roles;
    newPrices = prices;
    newAssignments = assignments;
    newEpis = epis;
    newRoleEpis = roleEpis;
    newSubworkSalaries = subworkSalaries;
    newHoursByWork = Object.fromEntries(
      settings.map((setting) => [setting.work_id, Number(setting.hours_per_month)]),
    );
    if (costData) {
      const suggestions = buildWorkforceRoleSubworkCostSuggestions({
        roles,
        subworks,
        items: costData.items,
        hoursByWork: costData.hoursByWork,
        epis,
        roleEpis,
        subworkSalaries,
        epiDataAvailable: canViewEpis,
      });
      newCostSuggestions = Object.fromEntries(suggestions);
    }
  } catch (error) {
    loadError = error;
  }

  if (loadError) {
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
        description="Cadastre cargos e níveis da Estrutura Atual."
      />
      <WorkforceAllocationRolesManager
        works={newWorks}
        subworks={newSubworks}
        roles={newRoles}
        billingPrices={newPrices}
        costSuggestions={newCostSuggestions}
        subworkSalaries={newSubworkSalaries}
        assignments={newAssignments}
        epis={newEpis}
        roleEpis={newRoleEpis}
        hoursByWork={newHoursByWork}
        canManage={hasPermission(user.access, "rh.cargos.manage")}
        canViewEpis={hasPermission(user.access, "rh.epis.view")}
        canManageEpis={hasPermission(user.access, "rh.epis.manage")}
        canManageCosts={hasPermission(user.access, "rh.costs.manage")}
      />
    </>
  );
}
