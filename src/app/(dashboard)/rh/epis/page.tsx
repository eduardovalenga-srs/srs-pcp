import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { WorkforceEpisManager } from "@/components/rh/WorkforceEpisManager";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import {
  getWorkforceEpis,
  getWorkforceRoleEpis,
} from "@/lib/repositories/workforce-epi.repository";
import {
  getWorkforceAllocationRoles,
  getWorkforceAllocationWorks,
} from "@/lib/repositories/workforce-allocation.repository";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "EPIs" };

export default async function WorkforceEpisPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "rh.epis.view")) {
    return (
      <>
        <Header title="EPIs" />
        <AccessDenied />
      </>
    );
  }

  let data:
    | {
        epis: Awaited<ReturnType<typeof getWorkforceEpis>>;
        roles: Awaited<ReturnType<typeof getWorkforceAllocationRoles>>;
        works: Awaited<ReturnType<typeof getWorkforceAllocationWorks>>;
        roleEpis: Awaited<ReturnType<typeof getWorkforceRoleEpis>>;
      }
    | null = null;
  let loadError: unknown = null;
  try {
    const client = await createClient();
    const [epis, roles, works, roleEpis] = await Promise.all([
      getWorkforceEpis(client),
      getWorkforceAllocationRoles(client),
      getWorkforceAllocationWorks(client),
      getWorkforceRoleEpis(client),
    ]);
    data = { epis, roles, works, roleEpis };
  } catch (error) {
    loadError = error;
  }

  if (!data) {
    return (
      <>
        <Header title="EPIs" />
        <ErrorState
          title="Não foi possível carregar os EPIs"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

  return (
    <>
      <Header
        title="EPIs"
        description="Catálogo de equipamentos de proteção individual e requisitos por cargo."
      />
      <WorkforceEpisManager
        epis={data.epis}
        roles={data.roles}
        works={data.works}
        roleEpis={data.roleEpis}
        canManage={hasPermission(user.access, "rh.epis.manage")}
      />
    </>
  );
}
