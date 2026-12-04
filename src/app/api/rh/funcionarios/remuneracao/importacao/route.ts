import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { parseEmployeeRemunerationFile } from "@/lib/import/employee-remuneration";
import { importEmployeeRemunerations } from "@/lib/repositories/employee-remunerations.repository";
import { createClient } from "@/lib/supabase/server";
import { errorMessage } from "@/lib/utils/supabase-result";
import { employeeRemunerationRowsSchema } from "@/lib/validators/employee-remuneration.schema";

export const runtime = "nodejs";

const MAX_SPREADSHEET_BYTES = 15 * 1024 * 1024;

/**
 * Prévia e confirmação da importação de remuneração.
 *
 * A confirmação NÃO confia na prévia enviada pelo cliente: o arquivo é lido
 * novamente no servidor, as permissões são revalidadas e só então a RPC é
 * chamada. Assim, um payload adulterado não consegue gravar salário.
 */
export async function POST(request: Request) {
  try {
    await requirePermission("rh.employees.remuneration.import");

    const form = await request.formData();
    const spreadsheet = form.get("spreadsheet");
    const mode = form.get("mode") === "import" ? "import" : "preview";

    if (!(spreadsheet instanceof File) || spreadsheet.size === 0) {
      return NextResponse.json({ error: "Selecione a planilha de remuneração." }, { status: 400 });
    }
    if (spreadsheet.size > MAX_SPREADSHEET_BYTES) {
      return NextResponse.json({ error: "A planilha excede o limite de 15 MB." }, { status: 413 });
    }

    const preview = parseEmployeeRemunerationFile(await spreadsheet.arrayBuffer());
    if (mode === "preview") {
      return NextResponse.json(preview);
    }

    if (preview.issues.length > 0) {
      return NextResponse.json(
        { error: "Corrija os problemas da planilha antes de importar." },
        { status: 422 },
      );
    }
    if (preview.rows.length === 0) {
      return NextResponse.json(
        { error: "Nenhuma remuneração válida para importar." },
        { status: 422 },
      );
    }

    const parsed = employeeRemunerationRowsSchema.safeParse(preview.rows);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "A planilha contém dados inválidos para a importação." },
        { status: 422 },
      );
    }

    const client = await createClient();
    const result = await importEmployeeRemunerations(client, parsed.data);
    revalidatePath("/rh/funcionarios");
    return NextResponse.json({
      imported: result.updated,
      skipped: result.skipped,
    });
  } catch (error) {
    const message = errorMessage(error, "Não foi possível analisar a planilha de remuneração.");
    const status = /permissão|autorizado|sessão/i.test(message) ? 403 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
