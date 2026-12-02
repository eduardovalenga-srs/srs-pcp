
import { getSessionUser } from "@/lib/auth/session";
import { fabrica2Sheet } from "@/lib/export/columns";
import { exportFileName, searchParamsRecord } from "@/lib/export/common";
import { workbookResponse } from "@/lib/export/workbook";
import { getActiveProcesses } from "@/lib/repositories/production.repository";
import { listFabrica2FilteredRows } from "@/lib/services/production.service";
import { getScheduleIndex } from "@/lib/services/scheduling.service";
import { createClient } from "@/lib/supabase/server";
import { todayISODate } from "@/lib/utils/dates";
import { DEFAULT_PRODUCTION_SORT, parseFabrica2Filters } from "@/lib/utils/filters";
import { errorMessage } from "@/lib/utils/supabase-result";
import { hasPermission } from "@/lib/auth/access";
import { getOrderFamilyAbbreviations } from "@/lib/repositories/orders.repository";
import { filterAndSortByOrderFamily } from "@/lib/utils/order-family";

/**
 * GET /api/export/fabrica-2 — .xlsx da lista filtrada INTEIRA da Fábrica 2
 * (todas as páginas), nas mesmas colunas da tela — a cadeia da Fábrica 1
 * continua oculta, como na tabela.
 *
 * Mesmos filtros da URL, mesma permissão da página (`fabrica2.view`) e a
 * mesma ordenação vigente.
 */
export async function GET(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return Response.json({ error: "Sessão expirada. Entre novamente." }, { status: 401 });
    }
    if (!hasPermission(user.access, "fabrica2.view")) {
      return Response.json({ error: "Seu perfil não tem permissão para exportar esta lista." }, { status: 403 });
    }

    const filters = parseFabrica2Filters(searchParamsRecord(request));
    const client = await createClient();
    const today = todayISODate();

    const processesPromise = getActiveProcesses(client);
    const [processes, schedule] = await Promise.all([
      processesPromise,
      getScheduleIndex(client, processesPromise),
    ]);
    // Fábrica 2: recortes em MEMÓRIA — "Atrasados" do ACAB (entrega=OVERDUE)
    // e, na 051, "Atrasados" dos filtros de processo. A exportação sai com o
    // MESMO recorte que a tela exibe (varredura da lista inteira).
    const familySort = filters.sort === "product_family";
    const allRows = await listFabrica2FilteredRows(
      client,
      {
        ...filters,
        orderFamilyAbbreviation: "",
        sort: familySort ? DEFAULT_PRODUCTION_SORT : filters.sort,
      },
      today,
      schedule,
    );
    const familyAbbreviations =
      filters.orderFamilyAbbreviation || familySort
        ? await getOrderFamilyAbbreviations(client, allRows.map((row) => row.orderId))
        : new Map<string, string>();
    const rows = filterAndSortByOrderFamily(
      allRows.map((row) => ({
        ...row,
        ...(familyAbbreviations.has(row.orderId)
          ? { orderFamilyAbbreviation: familyAbbreviations.get(row.orderId) }
          : {}),
      })),
      filters.orderFamilyAbbreviation,
      filters.sortDir,
      familySort,
    );

    return workbookResponse(exportFileName("fabrica-2"), fabrica2Sheet(rows, processes, schedule));
  } catch (error) {
    return Response.json(
      { error: errorMessage(error, "Não foi possível exportar a lista.") },
      { status: 500 },
    );
  }
}
