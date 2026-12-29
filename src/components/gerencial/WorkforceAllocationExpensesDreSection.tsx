import { Badge } from "@/components/ui/badge";
import {
  WORKFORCE_ALLOCATION_EXPENSE_VALUE_TYPE_LABEL,
  type WorkforceAllocationExpenseDreResult,
} from "@/lib/workforce-allocation-expenses";
import { formatCurrency } from "@/lib/workforce-costs";

function formatPercentValue(value: number): string {
  return `${value.toLocaleString("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  })}%`;
}

function formatRegisteredValue(type: "FIXO" | "PERCENTUAL", value: number): string {
  return type === "FIXO" ? formatCurrency(value) : formatPercentValue(value);
}

export function WorkforceAllocationExpensesDreSection({
  result,
  workId,
  subworkId,
  unallocatedOnly = false,
  title = "Outras despesas rateadas",
}: {
  result: WorkforceAllocationExpenseDreResult;
  /** Quando informado, limita o detalhamento e os totais à obra selecionada. */
  workId?: string;
  /** Quando informado, limita o detalhamento à sub-obra selecionada. */
  subworkId?: string;
  unallocatedOnly?: boolean;
  title?: string;
}) {
  const hasScopeFilter = Boolean(workId || subworkId);
  const rows = unallocatedOnly
    ? []
    : result.rows.filter(
        (row) =>
          (!workId || row.workId === workId) && (!subworkId || row.subworkId === subworkId),
      );
  const calculatedAmount = rows.reduce((sum, row) => sum + (row.amount ?? 0), 0);
  const visibleExpenseIds = new Set(rows.map((row) => row.expenseId));
  const visibleExpenses = unallocatedOnly
    ? []
    : hasScopeFilter
      ? result.expenses.filter((expense) => visibleExpenseIds.has(expense.expenseId))
      : result.expenses;
  const incompleteExpenseCount = visibleExpenses.filter((expense) => expense.incomplete).length;
  const unallocatedAmount = hasScopeFilter
    ? 0
    : unallocatedOnly
      ? 0
      : result.totals.unallocatedAmount;
  const expensesWithoutTargets = visibleExpenses.filter(
    (expense) => expense.targetCount === 0,
  );

  return (
    <section className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Despesas fixas são divididas igualmente entre as sub-obras selecionadas; despesas
            percentuais usam o faturamento projetado (preço/hora × horas mensais × funcionários
            alocados). Não inclui salários, encargos, provisões, benefícios ou EPIs exibidos nas
            colunas de mão de obra.
          </p>
        </div>
        <div className="flex flex-wrap gap-4 text-right">
          <div>
            <div className="text-xs uppercase tracking-wide text-muted-foreground">
              Total rateado
            </div>
            <div className="text-lg font-semibold">{formatCurrency(calculatedAmount)}</div>
          </div>
          {unallocatedAmount > 0 ? (
            <div>
              <div className="text-xs uppercase tracking-wide text-muted-foreground">
                Fixos não rateados
              </div>
              <div className="text-lg font-semibold text-amber-700 dark:text-amber-300">
                {formatCurrency(unallocatedAmount)}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {unallocatedOnly ? (
        <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
          O rateio por sub-obra e função não se aplica ao filtro de funcionários não alocados.
        </p>
      ) : (
        <>
          {incompleteExpenseCount > 0 ? (
            <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
              {incompleteExpenseCount} despesa(s) de rateio sem base completa de faturamento ou com
              destinos sem rateio. Os valores não calculáveis aparecem como “Não rateado” e não
              entram silenciosamente como zero.
            </p>
          ) : null}
          {unallocatedAmount > 0 ? (
            <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
              {formatCurrency(unallocatedAmount)} não foram atribuídos a sub-obras ativas. Despesas
              percentuais também podem ficar sem cálculo quando falta preço de faturamento, equipe
              alocada ou faturamento projetado.
            </p>
          ) : null}

          {rows.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              Nenhuma despesa de rateio vigente para os filtros selecionados.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[1080px] text-sm">
                <thead className="border-b bg-muted/40 text-left">
                  <tr>
                    <th className="px-3 py-2 font-medium">Conta contábil</th>
                    <th className="px-3 py-2 font-medium">Obra</th>
                    <th className="px-3 py-2 font-medium">Sub-obra</th>
                    <th className="px-3 py-2 font-medium">Função</th>
                    <th className="px-3 py-2 font-medium">Rateio</th>
                    <th className="px-3 py-2 text-right font-medium">Faturamento projetado</th>
                    <th className="px-3 py-2 text-right font-medium">Valor rateado</th>
                    <th className="px-3 py-2 font-medium">Situação</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((row, index) => (
                    <tr
                      key={`${row.expenseId}-${row.workId}-${row.subworkId}-${row.roleId}-${index}`}
                    >
                      <td className="px-3 py-2 align-top font-medium">{row.accountLabel}</td>
                      <td className="px-3 py-2 align-top">{row.workName}</td>
                      <td className="px-3 py-2 align-top">{row.subworkName}</td>
                      <td className="px-3 py-2 align-top">
                        {row.roleName}
                        {row.roleLevel ? (
                          <span className="block text-xs text-muted-foreground">
                            Níveis: {row.roleLevel}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 align-top">
                        {WORKFORCE_ALLOCATION_EXPENSE_VALUE_TYPE_LABEL[row.valueType]}
                        <span className="block text-xs text-muted-foreground">
                          Cadastro: {formatRegisteredValue(row.valueType, row.registeredValue)}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right align-top">
                        {row.valueType === "FIXO"
                          ? "Não se aplica"
                          : row.status === "CALCULADO"
                            ? formatCurrency(row.projectedRevenue)
                            : "—"}
                      </td>
                      <td className="px-3 py-2 text-right align-top font-medium">
                        {row.amount === null ? "Não rateado" : formatCurrency(row.amount)}
                      </td>
                      <td className="px-3 py-2 align-top">
                        <Badge variant={row.status === "CALCULADO" ? "success" : "warning"}>
                          {row.statusLabel}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {expensesWithoutTargets.length > 0 ? (
            <div className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
              Despesas vigentes sem destinos elegíveis:{" "}
              {expensesWithoutTargets
                .map((expense) => `${expense.accountLabel} (${expense.statusLabel})`)
                .join("; ")}
              .
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
