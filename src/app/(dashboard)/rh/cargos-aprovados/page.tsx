import { redirect } from "next/navigation";

export const metadata = { title: "Cargos e salários" };

export default function RecruitmentApprovedRolesPage() {
  redirect("/rh/cargos");
}
