import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { RecruitmentVacancyForm } from "@/components/rh/RecruitmentVacancyForm";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";

import { getSessionUser } from "@/lib/auth/session";
import { getRecruitmentFormOptions } from "@/lib/repositories/recruitment.repository";
import { createClient } from "@/lib/supabase/server";
import type { RecruitmentFormOptions } from "@/lib/types/recruitment";
import { hasPermission } from "@/lib/auth/access";

export const metadata = { title: "Abrir vaga" };

export default async function NewRecruitmentVacancyPage({
  searchParams,
}: PageProps<"/rh/vagas/novo">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (
    !hasPermission(user.access, "rh.recruitment.view") ||
    !hasPermission(user.access, "rh.recruitment.manage")
  ) {
    return <><Header title="Abrir vaga" /><AccessDenied /></>;
  }
  const params = await searchParams;
  const rawPosition = params.position;
  const prefillPositionId =
    typeof rawPosition === "string" && /^[0-9a-f-]{36}$/i.test(rawPosition) ? rawPosition : null;
  let options: RecruitmentFormOptions | null = null;
  let loadError: unknown = null;
  try {
    const client = await createClient();
    options = await getRecruitmentFormOptions(client);
  } catch (error) {
    loadError = error;
  }
  if (loadError || !options) {
    return (
      <>
        <Header title="Abrir vaga" />
        <ErrorState
          title="Não foi possível carregar as opções do formulário"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }
  return (
    <>
      <Header title="Abrir vaga" description="Registre a necessidade e os critérios para iniciar o recrutamento." />
      <RecruitmentVacancyForm options={options} prefillPositionId={prefillPositionId} />
    </>
  );
}
