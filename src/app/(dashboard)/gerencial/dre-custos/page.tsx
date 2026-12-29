import { redirect } from "next/navigation";
import Form from "next/form";
import Link from "next/link";

import { Header } from "@/components/layout/Header";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { WorkforceAllocationExpensesDreSection } from "@/components/gerencial/WorkforceAllocationExpensesDreSection";
import { getWorkforceAllocationExpenseDreInput } from "@/lib/repositories/workforce-allocation-expense.repository";
import { getWorkforceCostDreData } from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import { buildWorkforceAllocationExpenseDre } from "@/lib/workforce-allocation-expenses";
import {
  buildWorkforceCostDre,
  DEFAULT_ADMINISTRATIVE_ALLOCATION,
  filterWorkforceCostDreRows,
  formatAdministrativeAllocationAmount,
  includeUnallocatedWorkforceCostDreTotals,
  parseAdministrativeAllocationAmount,
  type WorkforceCostSalaryBasis,
  type WorkforceCostDreRow,
  type WorkforceCostDreTotals,
} from "@/lib/workforce-cost-dre";
import { formatCurrency } from "@/lib/workforce-costs";

export const metadata = { title: "Projeção DRE" };

const UNALLOCATED_WORK_FILTER = "__unallocated__";

export default async function WorkforceCostDrePage({
  searchParams,
}: {
  searchParams: Promise<{
    workId?: string | string[];
    subworkId?: string | string[];
    administrativeAllocation?: string | string[];
    salaryBasis?: string | string[];
  }>;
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

  const params = await searchParams;
  const administrativeAllocationAmount = parseAdministrativeAllocationAmount(
    params.administrativeAllocation,
  );
  const salaryBasis: WorkforceCostSalaryBasis =
    params.salaryBasis === "ROLE" ? "ROLE" : "PAYROLL";
  let result: ReturnType<typeof buildWorkforceCostDre> | null = null;
  let expenseDre: ReturnType<typeof buildWorkforceAllocationExpenseDre> | null = null;
  let workOptions: { id: string; name: string }[] = [];
  let subworkOptions: { id: string; work_id: string; name: string }[] = [];
  let loadError: unknown = null;
  try {
    const client = await createClient();
    const referenceDate = new Date().toISOString().slice(0, 10);
    const [data, expenseInput] = await Promise.all([
      getWorkforceCostDreData(client),
      getWorkforceAllocationExpenseDreInput(client),
    ]);
    workOptions = data.works
      .filter((work) => work.active)
      .map(({ id, name }) => ({ id, name }));
    subworkOptions = data.subworks
      .filter((subwork) => subwork.active)
      .map(({ id, work_id, name }) => ({ id, work_id, name }));
    result = buildWorkforceCostDre({
      ...data,
      salaryBasis,
      administrativeAllocationAmount,
      referenceDate,
    });
    expenseDre = buildWorkforceAllocationExpenseDre({ ...expenseInput, referenceDate });
  } catch (error) {
    loadError = error;
  }

  if (loadError || !result || !expenseDre) {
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

  const requestedWorkId = typeof params.workId === "string" ? params.workId : "";
  const selectedUnallocated = requestedWorkId === UNALLOCATED_WORK_FILTER;
  const selectedWorkId =
    !selectedUnallocated && workOptions.some((work) => work.id === requestedWorkId)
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
  const filteredRows = selectedUnallocated
    ? []
    : filterWorkforceCostDreRows(result.rows, {
        workId: selectedWorkId,
        subworkId: selectedSubworkId,
      });
  const filteredTotals = summarizeRows(filteredRows);
  const showUnallocated = selectedUnallocated || (!selectedWorkId && !selectedSubworkId);
  const summaryTotals =
    showUnallocated && result.unallocatedEmployees.length > 0
      ? includeUnallocatedWorkforceCostDreTotals(filteredTotals, result.unallocatedTotals)
      : filteredTotals;
  const groups = [...new Set(filteredRows.map((row) => row.workId))].map((workId) => {
    const rows = filteredRows.filter((row) => row.workId === workId);
    return {
      workName: rows[0]?.workName ?? "Obra",
      rows,
      totals: summarizeRows(rows),
    };
  });
  const hasUnallocatedRows = showUnallocated && result.unallocatedEmployees.length > 0;
  const hasDreContent = groups.length > 0 || hasUnallocatedRows;
  return (
    <>
      <Header
        title="Projeção DRE"
        description={`Estimativa mensal baseada em ${
          salaryBasis === "ROLE" ? "salários dos cargos cadastrados" : "remuneração importada"
        } e na alocação atual · referência ${formatReferenceDate(result.referenceDate)}.`}
      />

      <section className="space-y-4">
        <Form
          action="/gerencial/dre-custos"
          scroll={false}
          className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4"
        >
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Obra</span>
            <select
              name="workId"
              defaultValue={selectedUnallocated ? UNALLOCATED_WORK_FILTER : selectedWorkId}
              className="h-10 min-w-56 rounded-md border bg-background px-3"
            >
              <option value="">Todas as obras</option>
              <option value={UNALLOCATED_WORK_FILTER}>Não alocados</option>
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
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Base salarial</span>
            <select
              name="salaryBasis"
              defaultValue={salaryBasis}
              className="h-10 min-w-56 rounded-md border bg-background px-3"
            >
              <option value="PAYROLL">Remuneração importada</option>
              <option value="ROLE">Salário-base do cargo</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Rateio adm. (R$)</span>
            <input
              type="text"
              name="administrativeAllocation"
              inputMode="decimal"
              defaultValue={formatAdministrativeAllocationAmount(
                administrativeAllocationAmount,
              )}
              aria-label="Valor total do rateio administrativo"
              className="h-10 w-48 rounded-md border bg-background px-3"
            />
          </label>
          <button
            type="submit"
            className="h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            Filtrar
          </button>
          {selectedWorkId ||
          selectedSubworkId ||
          selectedUnallocated ||
          administrativeAllocationAmount !== DEFAULT_ADMINISTRATIVE_ALLOCATION ? (
            <Link
              href={`/gerencial/dre-custos?administrativeAllocation=${encodeURIComponent(
                String(administrativeAllocationAmount),
              )}&salaryBasis=${salaryBasis}`}
              className="h-10 content-center px-2 text-sm text-muted-foreground underline"
            >
              Limpar filtros
            </Link>
          ) : null}
        </Form>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-7">
          <SummaryCard label="Funcionários" value={String(summaryTotals.employeeCount)} />
          <SummaryCard
            label={salaryBasis === "ROLE" ? "Salário-base dos cargos" : "R$ folha"}
            value={formatCurrency(summaryTotals.payroll)}
            warning={summaryTotals.missingSalaryCount > 0}
          />
          <SummaryCard
            label="Encargos"
            value={formatCurrency(summaryTotals.charges)}
            warning={summaryTotals.chargesIncomplete || summaryTotals.missingSalaryCount > 0}
          />
          <SummaryCard
            label="Provisões"
            value={formatCurrency(summaryTotals.provisions)}
            warning={summaryTotals.provisionsIncomplete || summaryTotals.missingSalaryCount > 0}
          />
          <SummaryCard
            label="Benefícios"
            value={formatCurrency(summaryTotals.benefits)}
            warning={summaryTotals.benefitsIncomplete}
          />
          <SummaryCard
            label="EPIs"
            value={formatCurrency(summaryTotals.epi)}
            warning={summaryTotals.epiIncomplete}
          />
          <SummaryCard
            label="Total geral"
            value={formatCurrency(summaryTotals.total)}
            warning={summaryTotals.totalIncomplete}
          />
        </div>

        {summaryTotals.missingSalaryCount > 0 ? (
          <Notice>
            {summaryTotals.missingSalaryCount} funcionário(s) sem{" "}
            {salaryBasis === "ROLE" ? "salário no cargo alocado" : "remuneração vigente"}.
            Os valores de salário-base, encargos e provisões são parciais.
          </Notice>
        ) : null}
        {summaryTotals.chargesIncomplete ||
        summaryTotals.provisionsIncomplete ||
        summaryTotals.benefitsIncomplete ? (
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
                <th rowSpan={2} className="px-3 py-2 text-right font-medium">Rateio Adm.</th>
              </tr>
              <tr className="border-t">
                <th className="px-3 py-2 text-right font-medium">
                  {salaryBasis === "ROLE" ? "Salário dos cargos" : "R$ Folha"}
                </th>
                <th className="px-3 py-2 text-right font-medium">Encargos</th>
                <th className="px-3 py-2 text-right font-medium">Provisões</th>
                <th className="px-3 py-2 text-right font-medium">Benefícios</th>
                <th className="px-3 py-2 text-right font-medium">EPI</th>
                <th className="px-3 py-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            {groups.length === 0 && !hasUnallocatedRows ? (
              <tbody>
                <tr>
                  <td colSpan={12} className="px-3 py-8 text-center text-muted-foreground">
                    Nenhuma sub-obra ativa encontrada para os filtros selecionados.
                  </td>
                </tr>
              </tbody>
            ) : (
              groups.map((group) => (
                <tbody key={group.rows[0]?.workId} className="divide-y">
                  {group.rows.map((row) => (
                    <DreCostRow
                      key={row.subworkId}
                      row={row}
                      salaryBasis={salaryBasis}
                    />
                  ))}
                  <SubtotalRow
                    label={group.workName}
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
                  totals={summaryTotals}
                />
              </tfoot>
            ) : null}
          </table>
        </div>

        <WorkforceAllocationExpensesDreSection
          result={expenseDre}
          workId={selectedWorkId || undefined}
          subworkId={selectedSubworkId || undefined}
          unallocatedOnly={selectedUnallocated}
        />

        <div className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">Cálculo:</strong>{" "}
            {salaryBasis === "ROLE"
              ? "salário-base = nível do cargo vinculado à posição atual; "
              : "folha = remuneração importada por funcionário; "}
            encargos = base salarial × percentual efetivo da tabela de encargos da sub-obra;
            provisões = base salarial × percentual efetivo da tabela de provisões + valores fixos por
            funcionário; benefícios = valor mensal somado da tabela da sub-obra × funcionários
            alocados. O Total de Despesas com Mão de Obra soma folha, encargos, provisões,
            benefícios e EPI. O rateio administrativo divide o valor informado entre os funcionários
            ativos, exceto os vinculados à obra SRS / sub-obra SRS-ADM RATEIO; funcionários não
            alocados aparecem em subtotal próprio. O custo de EPI é o valor por troca convertido para mês:
            diária = 30 trocas/mês; semanal = 52/12; mensal = 1; trimestral = 1/3; semestral = 1/6.
          </p>
          <p className="mt-1">
            A base de pagamento importada (por exemplo, “MENSAL” ou “SALARIO HORA”) é preservada
            como referência; o valor da coluna “Remuneração” é usado diretamente, sem multiplicar
            novamente por horas. Se a remuneração for zero, usa-se o salário I-A do cargo atual como
            referência, sem alterar o valor importado. Como o cadastro atual não mantém histórico completo, esta tela
            mostra um retrato estimado com os dados vigentes, não uma DRE histórica fechada.
          </p>
        </div>
      </section>
    </>
  );
}

function DreCostRow({
  row,
  salaryBasis,
}: {
  row: WorkforceCostDreRow;
  salaryBasis: WorkforceCostSalaryBasis;
}) {
  return (
    <tr>
      <td className="px-3 py-2 align-top">{row.workName}</td>
      <td className="px-3 py-2 align-top">
        <div>{row.subworkName}</div>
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
                    {salaryBasis === "ROLE" ? "Cargo" : "Folha"}:{" "}
                    {employee.salary === null ? "pendente" : formatCurrency(employee.salary)}
                    {salaryBasis === "ROLE"
                      ? employee.roleName
                        ? ` · ${employee.roleName} — ${employee.roleLevel}`
                        : " · sem cargo/salário cadastrado"
                      : employee.basis
                        ? ` · ${employee.basis}${
                            employee.fallbackRoleName
                              ? ` · referência nível I-A — ${employee.fallbackRoleName}`
                              : employee.fallbackUnavailable
                                ? " · nível I-A indisponível"
                                : ""
                          }`
                        : " · sem remuneração"}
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
      <td className="px-3 py-2 text-right align-top">
        {formatCurrency(row.administrativeAllocation)}
      </td>
    </tr>
  );
}

function SubtotalRow({
  label,
  totals,
  subtotal = false,
}: {
  label: string;
  totals: WorkforceCostDreTotals;
  subtotal?: boolean;
}) {
  const missingSalary = totals.missingSalaryCount > 0;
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
      <td className="px-3 py-2 text-right">
        {formatCurrency(totals.administrativeAllocation)}
      </td>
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
    administrativeAllocation: number;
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
      <td className="px-3 py-2 text-right">
        {formatCurrency(totals.administrativeAllocation)}
      </td>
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
    administrativeAllocation: rows.reduce(
      (sum, row) => sum + row.administrativeAllocation,
      0,
    ),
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
