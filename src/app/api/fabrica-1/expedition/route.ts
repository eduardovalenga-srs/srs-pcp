import { getSessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/access";
import { getDashboardData } from "@/lib/services/production.service";
import { createClient } from "@/lib/supabase/server";
import { errorMessage } from "@/lib/utils/supabase-result";

/** KPI global do card KIT, carregado somente quando solicitado. */
export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) {
      return Response.json({ error: "Sessão expirada. Entre novamente." }, { status: 401 });
    }
    if (!hasPermission(user.access, "menu.fabrica1")) {
      return Response.json({ error: "Seu perfil não tem permissão para ver esta lista." }, { status: 403 });
    }

    const client = await createClient();
    const stats = await getDashboardData(client);
    return Response.json(stats.expedition);
  } catch (error) {
    return Response.json(
      { error: errorMessage(error, "Não foi possível carregar o resumo do KIT.") },
      { status: 500 },
    );
  }
}
