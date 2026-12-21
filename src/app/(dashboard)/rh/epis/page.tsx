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
  getWorkforceRoleSubworkEpiOverrides,
  getWorkforceRoleSubworkEpis,
} from "@/lib/repositories/workforce-epi.repository";
import {
  getWorkforceAllocationRoles,
  getWorkforceAllocationSubworks,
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
        subworks: Awaited<ReturnType<typeof getWorkforceAllocationSubworks>>;
        roleEpis: Awaited<ReturnType<typeof getWorkforceRoleEpis>>;
        subworkEpis: Awaited<ReturnType<typeof getWorkforceRoleSubworkEpis>>;
        subworkOverrides: Awaited<
          ReturnType<typeof getWorkforceRoleSubworkEpiOverrides>
        >;
      }
    | null = null;
  let loadError: unknown = null;
  try {
    const client = await createClient();
    const [epis, roles, works, subworks, roleEpis, subworkEpis, subworkOverrides] =
      await Promise.all([
        getWorkforceEpis(client),
        getWorkforceAllocationRoles(client),
        getWorkforceAllocationWorks(client),
        getWorkforceAllocationSubworks(client),
        getWorkforceRoleEpis(client),
        getWorkforceRoleSubworkEpis(client),
        getWorkforceRoleSubworkEpiOverrides(client),
      ]);
    data = { epis, roles, works, subworks, roleEpis, subworkEpis, subworkOverrides };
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
        subworks={data.subworks}
        roleEpis={data.roleEpis}
        subworkEpis={data.subworkEpis}
        subworkOverrides={data.subworkOverrides}
        canManage={hasPermission(user.access, "rh.epis.manage")}
      />
    </>
  );
}
