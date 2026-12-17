import { redirect } from "next/navigation";

import { AccessDenied } from "@/components/shared/AccessDenied";
import { Header } from "@/components/layout/Header";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";

export const metadata = { title: "Estrutura Atual" };

export default async function LegacySubworksRoute() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "rh.allocations.view")) {
    return (
      <>
        <Header title="Estrutura Atual" />
        <AccessDenied />
      </>
    );
  }
  redirect("/rh/alocacoes");
}
