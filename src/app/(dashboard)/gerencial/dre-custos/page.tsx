import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getWorkforceCostDreData } from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import {
  buildWorkforceCostDre,
  filterWorkforceCostDreRows,
  type WorkforceCostDreRow,
  type WorkforceCostDreTotals,
} from "@/lib/workforce-cost-dre";
import { formatCurrency } from "@/lib/workforce-costs";

export const metadata = { title: "Projeção DRE" };

export default async function WorkforceCostDrePage({
  searchParams,
}: {
  searchParams: Promise<{ workId?: string | string[]; subworkId?: string | string[] }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "gerencial.dre_costs.view")) {
    return (
      <>
        <Header title="Projeção DRE" />
        <AccessDenied />
      </>
    );
  }

  let result: ReturnType<typeof buildWorkforceCostDre> | null = null;
  let workOptions: { id: string; name: string }[] = [];
  let subworkOptions: { id: string; work_id: string; name: string }[] = [];
  let loadError: unknown = null;
  try {
    const client = await createClient();
    const data = await getWorkforceCostDreData(client);
    workOptions = data.works
      .filter((work) => work.active)
      .map(({ id, name }) => ({ id, name }));
    subworkOptions = data.subworks
      .filter((subwork) => subwork.active)
      .map(({ id, work_id, name }) => ({ id, work_id, name }));
    result = buildWorkforceCostDre({
      ...data,
      referenceDate: new Date().toISOString().slice(0, 10),
    });
  } catch (error) {
    loadError = error;
  }

  if (loadError || !result) {
    return (
      <>
        <Header title="Projeção DRE" />
        <ErrorState
          title="Não foi possível carregar a DRE"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

  const params = await searchParams;
  const requestedWorkId = typeof params.workId === "string" ? params.workId : "";
  const selectedWorkId = workOptions.some((work) => work.id === requestedWorkId)
    ? requestedWorkId
    : "";
  const requestedSubworkId = typeof params.subworkId === "string" ? params.subworkId : "";
  const selectedSubworkId =
    selectedWorkId &&
    subworkOptions.some(
      (subwork) => subwork.id === requestedSubworkId && subwork.work_id === selectedWorkId,
    )
      ? requestedSubworkId
      : "";
  const filteredRows = filterWorkforceCostDreRows(result.rows, {
    workId: selectedWorkId,
    subworkId: selectedSubworkId,
  });
  const filteredTotals = summarizeRows(filteredRows);
  const showUnallocated = !selectedWorkId && !selectedSubworkId;
  const groups = [...new Set(filteredRows.map((row) => row.clientId))].map((clientId) => {
    const rows = filteredRows.filter((row) => row.clientId === clientId);
    return {
      clientName: rows[0]?.clientName ?? "Obra",
      rows,
      totals: summarizeRows(rows),
    };
  });
  const hasDreContent =
    groups.length > 0 || (showUnallocated && result.unallocatedEmployees.length > 0);
  return (
    <>
      <Header
        title="Projeção DRE"
        description={`Estimativa mensal com remuneração importada e alocação atual · referência ${formatReferenceDate(result.referenceDate)}.`}
      />

      <section className="space-y-4">
        <form
          method="get"
          className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4"
        >
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Obra</span>
            <select
              name="workId"
              defaultValue={selectedWorkId}
              className="h-10 min-w-56 rounded-md border bg-background px-3"
            >
              <option value="">Todas as obras</option>
              {workOptions.map((work) => (
                <option key={work.id} value={work.id}>
                  {work.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Sub-obra</span>
            <select
              name="subworkId"
              defaultValue={selectedSubworkId}
              disabled={!selectedWorkId}
              className="h-10 min-w-56 rounded-md border bg-background px-3 disabled:opacity-60"
            >
              <option value="">Todas as sub-obras</option>
              {subworkOptions
                .filter((subwork) => subwork.work_id === selectedWorkId)
                .map((subwork) => (
                  <option key={subwork.id} value={subwork.id}>
                    {subwork.name}
                  </option>
                ))}
            </select>
          </label>
          <button
            type="submit"
            className="h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            Filtrar
          </button>
          {selectedWorkId || selectedSubworkId ? (
            <a
              href="/gerencial/dre-custos"
              className="h-10 content-center px-2 text-sm text-muted-foreground underline"
            >
              Limpar filtros
            </a>
          ) : null}
        </form>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-7">
          <SummaryCard label="Funcionários alocados" value={String(filteredTotals.employeeCount)} />
          <SummaryCard
            label="R$ folha"
            value={formatCurrency(filteredTotals.payroll)}
            warning={filteredTotals.missingSalaryCount > 0}
          />
          <SummaryCard
            label="Encargos"
            value={formatCurrency(filteredTotals.charges)}
            warning={filteredTotals.chargesIncomplete || filteredTotals.missingSalaryCount > 0}
          />
          <SummaryCard
            label="Provisões"
            value={formatCurrency(filteredTotals.provisions)}
            warning={filteredTotals.provisionsIncomplete || filteredTotals.missingSalaryCount > 0}
          />
          <SummaryCard
            label="Benefícios"
            value={formatCurrency(filteredTotals.benefits)}
            warning={filteredTotals.benefitsIncomplete}
          />
          <SummaryCard
            label="EPIs"
            value={formatCurrency(filteredTotals.epi)}
            warning={filteredTotals.epiIncomplete}
          />
          <SummaryCard
            label="Total geral"
            value={formatCurrency(filteredTotals.total)}
            warning={filteredTotals.totalIncomplete}
          />
        </div>

        {filteredTotals.missingSalaryCount > 0 ? (
          <Notice>
            {filteredTotals.missingSalaryCount} funcionário(s) alocado(s) sem remuneração vigente.
            Os valores de folha, encargos e provisões são parciais.
          </Notice>
        ) : null}
        {filteredTotals.chargesIncomplete ||
        filteredTotals.provisionsIncomplete ||
        filteredTotals.benefitsIncomplete ? (
          <Notice>
            Há sub-obra(s) sem tabela vigente de encargos, provisões ou benefícios. Os totais
            exibem apenas os valores calculáveis.
          </Notice>
        ) : null}
        {showUnallocated && result.unallocatedEmployees.length > 0 ? (
          <Notice>
            Funcionários não alocados usam as tabelas vigentes de encargos, provisões e benefícios
            da sub-obra Expedição da obra Brafer. O EPI não é estimado sem cargo/alocação.
          </Notice>
        ) : null}
        {filteredTotals.epiIncomplete ? (
          <Notice>
            Há EPIs vinculados a cargos sem valor estimado. Eles foram excluídos do total até que o
            preço seja preenchido no cadastro. A estimativa mensal usa o valor por troca e a
            frequência configurada para cada cargo.
          </Notice>
        ) : null}

        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[1650px] text-sm">
            <thead className="border-b bg-muted/40 text-left">
              <tr>
                <th rowSpan={2} className="px-3 py-2 font-medium">Obra</th>
                <th rowSpan={2} className="px-3 py-2 font-medium">Sub-obra</th>
                <th rowSpan={2} className="px-3 py-2 text-right font-medium">Funcionários</th>
                <th colSpan={6} className="px-3 py-2 text-center font-semibold">
                  Despesas com Mão de Obra
                </th>
                <th rowSpan={2} className="px-3 py-2 text-right font-medium">Gastos com Aluguel</th>
                <th rowSpan={2} className="px-3 py-2 text-right font-medium">Gastos com Serviços</th>
                <th rowSpan={2} className="px-3 py-2 text-right font-medium">Rateio Administrativo</th>
              </tr>
              <tr className="border-t">
                <th className="px-3 py-2 text-right font-medium">R$ Folha</th>
                <th className="px-3 py-2 text-right font-medium">Encargos</th>
                <th className="px-3 py-2 text-right font-medium">Provisões</th>
                <th className="px-3 py-2 text-right font-medium">Benefícios</th>
                <th className="px-3 py-2 text-right font-medium">EPI</th>
                <th className="px-3 py-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            {groups.length === 0 ? (
              <tbody>
                <tr>
                  <td colSpan={12} className="px-3 py-8 text-center text-muted-foreground">
                    Nenhuma sub-obra ativa encontrada para os filtros selecionados.
                  </td>
                </tr>
              </tbody>
            ) : (
              groups.map((group) => (
                <tbody key={group.rows[0]?.clientId} className="divide-y">
                  {group.rows.map((row) => (
                    <DreCostRow key={row.locationId} row={row} />
                  ))}
                  <SubtotalRow
                    label={group.clientName}
                    rows={group.rows}
                    totals={group.totals}
                    subtotal
                  />
                </tbody>
              ))
            )}
            {hasDreContent ? (
              <tfoot className="border-t bg-muted/40 font-semibold">
                {showUnallocated && result.unallocatedEmployees.length > 0 ? (
                  <UnallocatedSubtotalRow totals={result.unallocatedTotals} />
                ) : null}
                <SubtotalRow
                  label="TOTAL GERAL"
                  rows={filteredRows}
                  totals={filteredTotals}
                />
              </tfoot>
            ) : null}
          </table>
        </div>

        <div className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">Cálculo:</strong> folha = remuneração importada por
            funcionário; encargos = folha × percentual efetivo da tabela de encargos da sub-obra;
            provisões = folha × percentual efetivo da tabela de provisões + valores fixos por
            funcionário; benefícios = valor mensal somado da tabela da sub-obra × funcionários
            alocados. O Total de Despesas com Mão de Obra soma folha, encargos, provisões,
            benefícios e EPI. O custo de EPI é o valor por troca convertido para mês:
            diária = 30 trocas/mês; semanal = 52/12; mensal = 1; trimestral = 1/3; semestral = 1/6.
          </p>
          <p className="mt-1">
            A base de pagamento importada (por exemplo, “MENSAL” ou “SALARIO HORA”) é preservada
            como referência; o valor da coluna “Remuneração” é usado diretamente, sem multiplicar
            novamente por horas. Como o cadastro atual não mantém histórico completo, esta tela
            mostra um retrato estimado com os dados vigentes, não uma DRE histórica fechada.
          </p>
        </div>
      </section>
    </>
  );
}

function DreCostRow({ row }: { row: WorkforceCostDreRow }) {
  return (
    <tr>
      <td className="px-3 py-2 align-top">{row.clientName}</td>
      <td className="px-3 py-2 align-top">
        <div>{row.locationName}</div>
        <div className="text-xs text-muted-foreground">
          {row.chargeTableName ? `Encargos: ${row.chargeTableName}` : "Sem tabela de encargos"}
          {" · "}
          {row.provisionTableName
            ? `Provisões: ${row.provisionTableName}`
            : "Sem tabela de provisões"}
          {" · "}
          {row.benefitTableName ? `Benefícios: ${row.benefitTableName}` : "Sem tabela de benefícios"}
        </div>
      </td>
      <td className="px-3 py-2 text-right align-top">
        <details className="group">
          <summary className="cursor-pointer list-none underline decoration-dotted underline-offset-2">
            {row.employeeCount}
          </summary>
          <ul className="mt-2 min-w-64 space-y-1 text-left">
            {row.employees.length === 0 ? (
              <li className="text-muted-foreground">Sem funcionários alocados.</li>
            ) : (
              row.employees.map((employee) => (
                <li key={employee.id} className="rounded border bg-background px-2 py-1">
                  <span className="font-medium">{employee.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    Folha: {employee.salary === null ? "pendente" : formatCurrency(employee.salary)}
                    {employee.basis ? ` · ${employee.basis}` : " · sem remuneração"}
                  </span>
                </li>
              ))
            )}
          </ul>
        </details>
      </td>
      <td className="px-3 py-2 text-right align-top">
        {formatPartialMoney(row.payroll, row.missingSalaryCount > 0)}
      </td>
      <td className="px-3 py-2 text-right align-top">
        {row.charges === null
          ? "—"
          : formatPartialMoney(row.charges, row.missingSalaryCount > 0)}
        {row.chargeRatePercent !== null ? (
          <span className="block text-xs text-muted-foreground">
            {formatPercent(row.chargeRatePercent)}
          </span>
        ) : null}
      </td>
      <td className="px-3 py-2 text-right align-top">
        {row.provisions === null
          ? "—"
          : formatPartialMoney(
              row.provisions,
              row.provisionsIncomplete || row.missingSalaryCount > 0,
            )}
        {row.provisionRatePercent !== null ? (
          <span className="block text-xs text-muted-foreground">
            {formatPercent(row.provisionRatePercent)}
            {row.provisionFixedPerEmployee
              ? ` + ${formatCurrency(row.provisionFixedPerEmployee)}/func.`
              : ""}
          </span>
        ) : null}
      </td>
      <td className="px-3 py-2 text-right align-top">
        {row.benefits === null ? "—" : formatCurrency(row.benefits)}
        {row.benefitsPerEmployee !== null ? (
          <span className="block text-xs text-muted-foreground">
            {formatCurrency(row.benefitsPerEmployee)} por funcionário
          </span>
        ) : null}
      </td>
      <td className="px-3 py-2 text-right align-top">
        {formatPartialMoney(row.epi, row.epiIncomplete)}
      </td>
      <td className="px-3 py-2 text-right align-top">
        {formatPartialMoney(row.total, row.totalIncomplete)}
      </td>
      <td className="px-3 py-2 text-right align-top">—</td>
      <td className="px-3 py-2 text-right align-top">—</td>
      <td className="px-3 py-2 text-right align-top">—</td>
    </tr>
  );
}

function SubtotalRow({
  label,
  rows,
  totals,
  subtotal = false,
}: {
  label: string;
  rows: readonly WorkforceCostDreRow[];
  totals: WorkforceCostDreTotals;
  subtotal?: boolean;
}) {
  const missingSalary = rows.some((row) => row.missingSalaryCount > 0);
  return (
    <tr className={subtotal ? "border-t bg-muted/20 font-medium" : ""}>
      <td className="px-3 py-2">{subtotal ? label : "TOTAL GERAL"}</td>
      <td className="px-3 py-2">{subtotal ? "Subtotal da obra" : "Todas as obras"}</td>
      <td className="px-3 py-2 text-right">{totals.employeeCount}</td>
      <td className="px-3 py-2 text-right">{formatPartialMoney(totals.payroll, missingSalary)}</td>
      <td className="px-3 py-2 text-right">
        {formatPartialMoney(totals.charges, totals.chargesIncomplete)}
      </td>
      <td className="px-3 py-2 text-right">
        {formatPartialMoney(totals.provisions, totals.provisionsIncomplete)}
      </td>
      <td className="px-3 py-2 text-right">
        {formatPartialMoney(totals.benefits, totals.benefitsIncomplete)}
      </td>
      <td className="px-3 py-2 text-right">
        {formatPartialMoney(totals.epi, totals.epiIncomplete)}
      </td>
      <td className="px-3 py-2 text-right">
        {formatPartialMoney(totals.total, totals.totalIncomplete)}
      </td>
      <td className="px-3 py-2 text-right">—</td>
      <td className="px-3 py-2 text-right">—</td>
      <td className="px-3 py-2 text-right">—</td>
    </tr>
  );
}

function UnallocatedSubtotalRow({
  totals,
}: {
  totals: {
    employeeCount: number;
    missingSalaryCount: number;
    payroll: number;
    charges: number | null;
    chargesIncomplete: boolean;
    provisions: number | null;
    provisionsIncomplete: boolean;
    benefits: number | null;
    benefitsIncomplete: boolean;
    total: number;
    totalIncomplete: boolean;
  };
}) {
  return (
    <tr className="border-t bg-muted/20 font-medium">
      <td className="px-3 py-2">FUNCIONÁRIOS NÃO ALOCADOS</td>
      <td className="px-3 py-2">Subtotal</td>
      <td className="px-3 py-2 text-right">{totals.employeeCount}</td>
      <td className="px-3 py-2 text-right">
        {formatPartialMoney(totals.payroll, totals.missingSalaryCount > 0)}
      </td>
      <td className="px-3 py-2 text-right">
        {totals.charges === null ? "—" : formatPartialMoney(totals.charges, totals.chargesIncomplete)}
      </td>
      <td className="px-3 py-2 text-right">
        {totals.provisions === null
          ? "—"
          : formatPartialMoney(totals.provisions, totals.provisionsIncomplete)}
      </td>
      <td className="px-3 py-2 text-right">
        {totals.benefits === null
          ? "—"
          : formatPartialMoney(totals.benefits, totals.benefitsIncomplete)}
      </td>
      <td className="px-3 py-2 text-right">—</td>
      <td className="px-3 py-2 text-right">
        {formatPartialMoney(totals.total, totals.totalIncomplete)}
      </td>
      <td className="px-3 py-2 text-right">—</td>
      <td className="px-3 py-2 text-right">—</td>
      <td className="px-3 py-2 text-right">—</td>
    </tr>
  );
}

function summarizeRows(rows: readonly WorkforceCostDreRow[]): WorkforceCostDreTotals {
  return {
    employeeCount: rows.reduce((sum, row) => sum + row.employeeCount, 0),
    missingSalaryCount: rows.reduce((sum, row) => sum + row.missingSalaryCount, 0),
    payroll: rows.reduce((sum, row) => sum + row.payroll, 0),
    charges: rows.reduce((sum, row) => sum + (row.charges ?? 0), 0),
    chargesIncomplete: rows.some(
      (row) =>
        row.employeeCount > 0 && (row.charges === null || row.missingSalaryCount > 0),
    ),
    provisions: rows.reduce((sum, row) => sum + (row.provisions ?? 0), 0),
    provisionsIncomplete: rows.some(
      (row) =>
        row.employeeCount > 0 &&
        (row.provisions === null || row.provisionsIncomplete || row.missingSalaryCount > 0),
    ),
    benefits: rows.reduce((sum, row) => sum + (row.benefits ?? 0), 0),
    benefitsIncomplete: rows.some((row) => row.employeeCount > 0 && row.benefits === null),
    total: rows.reduce((sum, row) => sum + row.total, 0),
    totalIncomplete: rows.some((row) => row.totalIncomplete),
    epi: rows.reduce((sum, row) => sum + row.epi, 0),
    epiIncomplete: rows.some((row) => row.employeeCount > 0 && row.epiIncomplete),
    rent: null,
    services: null,
    administrativeAllocation: null,
  };
}

function formatPartialMoney(value: number, partial: boolean): string {
  return `${formatCurrency(value)}${partial ? "*" : ""}`;
}

function formatPercent(value: number): string {
  return `${value.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}%`;
}

function formatReferenceDate(value: string): string {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${value}T00:00:00Z`),
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
      {children}
    </p>
  );
}

function SummaryCard({
  label,
  value,
  warning = false,
}: {
  label: string;
  value: string;
  warning?: boolean;
}) {
  return (
    <div className={`rounded-lg border bg-card p-4 ${warning ? "border-amber-300" : ""}`}>
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold">{value}</p>
    </div>
  );
}
