"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";

import type {
  EmployeeRemunerationIssue,
  EmployeeRemunerationIssueReason,
  EmployeeRemunerationPreview,
} from "@/lib/import/employee-remuneration";
import type {
  EmployeeRemunerationImportResult,
  EmployeeRemunerationSkipped,
} from "@/lib/types/employee";
import { Button } from "@/components/ui/button";

const CURRENCY = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const ISSUE_LABELS: Record<EmployeeRemunerationIssueReason, string> = {
  SEM_EMPRESA: "Empresa não identificada",
  SEM_MATRICULA: "Matrícula ausente",
  SEM_NOME: "Nome ausente",
  REMUNERACAO_INVALIDA: "Remuneração inválida",
  BASE_INVALIDA: "Base de pagamento ausente",
  DATA_INVALIDA: "Data de vigência inválida",
  DUPLICADA: "Matrícula duplicada no arquivo",
};

function dateLabel(value: string | null): string {
  if (!value) return "—";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

const SKIP_LABELS: Record<EmployeeRemunerationSkipped["reason"], string> = {
  NAO_ENCONTRADO: "Funcionário não encontrado no cadastro",
  NOME_DIVERGENTE: "Nome divergente do cadastro",
};

function issueLabel(issue: EmployeeRemunerationIssue): string {
  return ISSUE_LABELS[issue.reason];
}

export function EmployeeRemunerationImport() {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<EmployeeRemunerationPreview | null>(null);
  const [result, setResult] = useState<EmployeeRemunerationImportResult | null>(null);
  const [error, setError] = useState("");
  const [isParsing, setIsParsing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  async function analyze(formData: FormData) {
    setError("");
    setPreview(null);
    setResult(null);

    const spreadsheet = formData.get("spreadsheet");
    if (!(spreadsheet instanceof File) || spreadsheet.size === 0) {
      setError("Selecione a planilha de remuneração.");
      return;
    }

    setFile(spreadsheet);
    setIsParsing(true);
    try {
      const response = await fetch("/api/rh/funcionarios/remuneracao/importacao", {
        method: "POST",
        body: formData,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Não foi possível analisar a planilha.");
      setPreview(body as EmployeeRemunerationPreview);
      toast.success("Prévia da importação pronta.");
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Não foi possível analisar a planilha.";
      setError(message);
      toast.error(message);
    } finally {
      setIsParsing(false);
    }
  }

  async function confirmImport() {
    if (!file || !preview || isImporting) return;
    if (preview.issues.length > 0) {
      setError("Corrija os problemas da planilha antes de importar.");
      return;
    }

    setError("");
    setIsImporting(true);
    try {
      const formData = new FormData();
      formData.append("spreadsheet", file);
      formData.append("mode", "import");

      const response = await fetch("/api/rh/funcionarios/remuneracao/importacao", {
        method: "POST",
        body: formData,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Não foi possível importar as remunerações.");

      const imported: EmployeeRemunerationImportResult = {
        updated: Number(body.imported ?? 0),
        skipped: Array.isArray(body.skipped) ? body.skipped : [],
      };
      setPreview(null);
      setResult(imported);

      if (imported.skipped.length > 0) {
        toast.warning(
          `${imported.updated} remuneração(ões) atualizada(s); ${imported.skipped.length} linha(s) ignorada(s).`,
        );
      } else {
        toast.success(`${imported.updated} remuneração(ões) importada(s).`);
      }
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Não foi possível importar as remunerações.";
      setError(message);
      toast.error(message);
    } finally {
      setIsImporting(false);
    }
  }

  const hasIssues = (preview?.issues.length ?? 0) > 0;

  return (
    <section className="space-y-5">
      <form action={analyze} className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
        <div>
          <h2 className="font-semibold">Planilha de remuneração</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Envie a listagem com Função e Salário. A importação altera apenas a remuneração: não
            cria funcionários nem modifica datas, status ou alocação. A data de vigência em branco
            preserva a data já registrada. Matrículas duplicadas no arquivo bloqueiam a importação;
            linhas sem funcionário correspondente no cadastro são ignoradas e listadas ao final.
          </p>
        </div>
        <label className="block space-y-1.5 text-sm">
          <span className="font-medium">Listagem de remuneração (.xls ou .xlsx) — obrigatória</span>
          <span className="flex items-center gap-2 rounded-md border border-dashed p-3 text-muted-foreground">
            <FileSpreadsheet className="h-5 w-5 shrink-0" aria-hidden />
            <input
              name="spreadsheet"
              type="file"
              accept=".xls,.xlsx"
              required
              className="min-w-0 text-sm file:mr-3 file:rounded file:border-0 file:bg-muted file:px-3 file:py-1.5"
            />
          </span>
        </label>
        <Button type="submit" disabled={isParsing}>
          {isParsing ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Upload className="h-4 w-4" aria-hidden />
          )}
          Analisar planilha
        </Button>
      </form>

      {error ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}

      {result ? (
        <div className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
          <div className="flex items-start gap-2">
            {result.skipped.length > 0 ? (
              <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-600" aria-hidden />
            ) : (
              <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-600" aria-hidden />
            )}
            <div>
              <h2 className="font-semibold">Importação concluída</h2>
              <p className="text-sm text-muted-foreground">
                {result.updated} remuneração(ões) atualizada(s).
                {result.skipped.length > 0
                  ? ` ${result.skipped.length} linha(s) ignorada(s) por não corresponderem ao cadastro.`
                  : ""}
              </p>
            </div>
          </div>

          {result.skipped.length > 0 ? (
            <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/20 dark:text-amber-100">
              <div>
                <p className="font-medium">Linhas não aplicadas</p>
                <p>
                  Nenhum funcionário foi criado. Cadastre ou importe o funcionário e repita a
                  importação para atualizar estas matrículas.
                </p>
              </div>
              <div className="max-h-56 overflow-auto rounded border border-amber-700/20">
                <table className="w-full min-w-[620px] text-left">
                  <thead className="sticky top-0 bg-amber-100 dark:bg-amber-950">
                    <tr>
                      <th className="p-2">Empresa</th>
                      <th className="p-2">Matrícula</th>
                      <th className="p-2">Nome na folha</th>
                      <th className="p-2">Motivo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.skipped.map((item) => (
                      <tr
                        key={`${item.company_code}:${item.registration}:${item.reason}`}
                        className="border-t border-amber-700/20"
                      >
                        <td className="p-2">{item.company_code}</td>
                        <td className="p-2">{item.registration}</td>
                        <td className="p-2">{item.name}</td>
                        <td className="p-2">{SKIP_LABELS[item.reason]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <Button type="button" onClick={() => router.push("/rh/funcionarios")}>
            Ir para funcionários
          </Button>
        </div>
      ) : null}

      {preview ? (
        <div className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
          <div className="flex items-start gap-2">
            {hasIssues ? (
              <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-600" aria-hidden />
            ) : (
              <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-600" aria-hidden />
            )}
            <div>
              <h2 className="font-semibold">Prévia da remuneração</h2>
              <p className="text-sm text-muted-foreground">
                {preview.totalRows} linha(s) de funcionário na planilha; {preview.rows.length}{" "}
                pronta(s) para importar e {preview.issues.length} problema(s) encontrado(s).
              </p>
            </div>
          </div>

          {hasIssues ? (
            <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/20 dark:text-amber-100">
              <p className="font-medium">A importação está bloqueada até a correção dos itens abaixo</p>
              <div className="max-h-56 overflow-auto rounded border border-amber-700/20">
                <table className="w-full min-w-[620px] text-left">
                  <thead className="sticky top-0 bg-amber-100 dark:bg-amber-950">
                    <tr>
                      <th className="p-2">Linha</th>
                      <th className="p-2">Empresa</th>
                      <th className="p-2">Matrícula</th>
                      <th className="p-2">Funcionário</th>
                      <th className="p-2">Problema</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.issues.map((issue) => (
                      <tr key={`${issue.row}:${issue.reason}`} className="border-t border-amber-700/20">
                        <td className="p-2">{issue.row}</td>
                        <td className="p-2">{issue.company_code || "—"}</td>
                        <td className="p-2">{issue.registration || "—"}</td>
                        <td className="p-2">{issue.name || "—"}</td>
                        <td className="p-2">{issueLabel(issue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <p className="rounded-md border border-emerald-500/30 bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/20 dark:text-emerald-100">
              Nenhum problema encontrado. Confira os valores antes de confirmar.
            </p>
          )}

          <div className="max-h-96 overflow-auto rounded border">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="sticky top-0 bg-muted">
                <tr>
                  <th className="p-2">Empresa</th>
                  <th className="p-2">Matrícula</th>
                  <th className="p-2">Nome</th>
                  <th className="p-2">Base</th>
                  <th className="p-2">Vigência</th>
                  <th className="p-2 text-right">Remuneração</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={`${row.company_code}:${row.registration}`} className="border-t">
                    <td className="p-2">{row.company_code}</td>
                    <td className="p-2">{row.registration}</td>
                    <td className="p-2">{row.name}</td>
                    <td className="p-2">{row.basis}</td>
                    <td className="p-2">{dateLabel(row.effective_date)}</td>
                    <td className="p-2 text-right tabular-nums">{CURRENCY.format(row.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Button
            type="button"
            onClick={confirmImport}
            disabled={isImporting || hasIssues || preview.rows.length === 0}
          >
            {isImporting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Upload className="h-4 w-4" aria-hidden />
            )}
            Confirmar importação ({preview.rows.length})
          </Button>
        </div>
      ) : null}
    </section>
  );
}
