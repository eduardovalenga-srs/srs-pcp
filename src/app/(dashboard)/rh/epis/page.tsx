import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { WorkforceEpisManager } from "@/components/rh/WorkforceEpisManager";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getWorkforceEpis } from "@/lib/repositories/workforce-epi.repository";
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
      }
    | null = null;
  let loadError: unknown = null;
  try {
    const client = await createClient();
    const epis = await getWorkforceEpis(client);
    data = { epis };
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
        description="Catálogo de equipamentos de proteção individual, certificados e valores estimados."
      />
      <WorkforceEpisManager
        epis={data.epis}
        canManage={hasPermission(user.access, "rh.epis.manage")}
      />
    </>
  );
}
