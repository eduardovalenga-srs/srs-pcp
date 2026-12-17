import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { WorkforceAllocationRolesManager } from "@/components/rh/WorkforceAllocationRolesManager";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import {
  getWorkforceAllocationRoles,
  getWorkforceAllocationCostSettings,
  getWorkforceAllocationSubworks,
  getWorkforceAllocationWorks,
} from "@/lib/repositories/workforce-allocation.repository";
import type {
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
} from "@/lib/types/database";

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
  let newHoursByWork: Record<string, number> = {};
  let loadError: unknown = null;
  try {
    const client = await createClient();
    const [works, subworks, roles, settings] = await Promise.all([
      getWorkforceAllocationWorks(client),
      getWorkforceAllocationSubworks(client),
      getWorkforceAllocationRoles(client),
      getWorkforceAllocationCostSettings(client),
    ]);
    newWorks = works;
    newSubworks = subworks;
    newRoles = roles;
    newHoursByWork = Object.fromEntries(
      settings.map((setting) => [setting.work_id, Number(setting.hours_per_month)]),
    );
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
        hoursByWork={newHoursByWork}
        canManage={hasPermission(user.access, "rh.cargos.manage")}
        canManageCosts={hasPermission(user.access, "rh.costs.manage")}
      />
    </>
  );
}
