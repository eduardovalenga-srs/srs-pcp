import { redirect } from "next/navigation";

import { AccessDenied } from "@/components/shared/AccessDenied";
import { Header } from "@/components/layout/Header";
import { EmployeeRemunerationImport } from "@/components/rh/EmployeeRemunerationImport";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";

export const metadata = { title: "Importar remuneração" };

export default async function ImportarRemuneracaoPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  if (!hasPermission(user.access, "rh.employees.remuneration.import")) {
    return (
      <>
        <Header title="Importar remuneração" />
        <AccessDenied />
      </>
    );
  }

  return (
    <>
      <Header
        title="Importar remuneração"
        description="Atualize o salário dos funcionários a partir da listagem da folha, sem alterar o cadastro funcional."
      />
      <EmployeeRemunerationImport />
    </>
  );
}
