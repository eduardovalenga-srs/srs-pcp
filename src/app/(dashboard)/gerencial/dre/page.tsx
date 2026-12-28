import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { WorkforceAllocationExpensesDreSection } from "@/components/gerencial/WorkforceAllocationExpensesDreSection";
import { getWorkforceAllocationExpenseDreInput } from "@/lib/repositories/workforce-allocation-expense.repository";
import { getWorkforceDreData } from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import type { WorkforceDreData } from "@/lib/types/workforce-cost";
import { buildWorkforceAllocationExpenseDre } from "@/lib/workforce-allocation-expenses";
import {
  buildDre,
  buildRoleCostMap,
  formatCurrency,
  formatPercent,
  roleCostMapKey,
} from "@/lib/workforce-costs";

export const metadata = { title: "DRE de mão de obra" };

export default async function WorkforceDrePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "gerencial.dre.view")) {
    return (
      <>
        <Header title="DRE de mão de obra" />
        <AccessDenied />
      </>
    );
  }

  let data: WorkforceDreData | null = null;
  let expenseDre: ReturnType<typeof buildWorkforceAllocationExpenseDre> | null = null;
  let loadError: unknown = null;
  try {
    const client = await createClient();
    const referenceDate = new Date().toISOString().slice(0, 10);
    const [dreData, expenseInput] = await Promise.all([
      getWorkforceDreData(client),
      getWorkforceAllocationExpenseDreInput(client),
    ]);
    data = dreData;
    expenseDre = buildWorkforceAllocationExpenseDre({ ...expenseInput, referenceDate });
  } catch (error) {
    loadError = error;
  }

  if (loadError || !data || !expenseDre) {
    return (
      <>
        <Header title="DRE de mão de obra" />
        <ErrorState
          title="Não foi possível carregar a DRE"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

  const roleCostByRoleId = buildRoleCostMap({
    roles: data.roles.flatMap((role) => {
      const applicableSubworks = data.subworks.filter((subwork) =>
        subwork.work_id === role.work_id &&
        (role.subwork_id === null || role.subwork_id === subwork.id),
      );
      return applicableSubworks.map((subwork) => ({
        id: role.id,
        work_id: role.work_id,
        subwork_id: subwork.id,
        name: `${role.name} — ${role.level}`,
        base_salary: role.base_salary,
      }));
    }),
    items: data.items.map((item) => ({ ...item, value: Number(item.value) })),
    hoursByWork: new Map(Object.entries(data.hoursByWork)),
  });

  const dre = buildDre({
    works: data.works.map(({ id, name }) => ({ id, name })),
    subworks: data.subworks.map(({ id, work_id, name }) => ({ id, work_id, name })),
    employees: data.employees,
    roleCostByRoleId,
  });
  const roleCosts = data.roles
    .filter((role) => role.active)
    .flatMap((role) => {
      const applicableSubworks = data.subworks.filter((subwork) =>
        subwork.work_id === role.work_id &&
        (role.subwork_id === null || role.subwork_id === subwork.id),
      );
      return applicableSubworks.map((subwork) => {
        const workName = data.works.find((work) => work.id === subwork.work_id)?.name ?? "—";
        return {
          role,
          workName,
          subworkName: subwork.name,
          cost: roleCostByRoleId.get(roleCostMapKey(role.id, subwork.id)),
        };
      });
    });

  return (
    <>
      <Header
        title="DRE de mão de obra"
        description="Custo mensal estimado por obra, sub-obra, turno e área, considerando somente funcionários alocados."
      />

      <section className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryCard label="Funcionários alocados" value={String(dre.totals.employees)} />
          <SummaryCard label="Custo mensal" value={formatCurrency(dre.totals.monthlyCost)} />
          <SummaryCard label="Custo médio por funcionário" value={formatCurrency(dre.totals.costPerEmployee)} />
          <SummaryCard
            label="Sem cargo definido"
            value={String(dre.totals.employeesWithoutRole)}
            warning={dre.totals.employeesWithoutRole > 0}
          />
        </div>

        {dre.totals.employeesWithoutRole > 0 ? (
          <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
            {dre.totals.employeesWithoutRole} funcionário(s) alocado(s) em posições sem cargo
            padrão. Defina o cargo na posição da árvore para que o custo seja considerado.
          </p>
        ) : null}

        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Obra</th>
                <th className="px-3 py-2 font-medium">Sub-Obra</th>
                <th className="px-3 py-2 font-medium">Turno</th>
                <th className="px-3 py-2 font-medium">Área</th>
                <th className="px-3 py-2 text-right font-medium">Funcionários</th>
                <th className="px-3 py-2 text-right font-medium">Custo mensal</th>
                <th className="px-3 py-2 text-right font-medium">Médio</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {dre.rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
            Nenhum funcionário alocado na Estrutura Atual.
                  </td>
                </tr>
              ) : (
                dre.rows.map((row) => (
                  <tr key={`${row.workId}-${row.subworkId}-${row.areaId}-${row.shiftName}`}>
                    <td className="px-3 py-2">{row.workName}</td>
                    <td className="px-3 py-2">{row.subworkName}</td>
                    <td className="px-3 py-2">{row.shiftName ?? "—"}</td>
                    <td className="px-3 py-2">{row.areaName}</td>
                    <td className="px-3 py-2 text-right">{row.employees}</td>
                    <td className="px-3 py-2 text-right">{formatCurrency(row.monthlyCost)}</td>
                    <td className="px-3 py-2 text-right">{formatCurrency(row.costPerEmployee)}</td>
                  </tr>
                ))
              )}
            </tbody>
            {dre.rows.length > 0 ? (
              <tfoot className="border-t bg-muted/30 font-medium">
                <tr>
                  <td className="px-3 py-2" colSpan={4}>Total</td>
                  <td className="px-3 py-2 text-right">{dre.totals.employees}</td>
                  <td className="px-3 py-2 text-right">{formatCurrency(dre.totals.monthlyCost)}</td>
                  <td className="px-3 py-2 text-right">{formatCurrency(dre.totals.costPerEmployee)}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>

        <div className="rounded-lg border bg-card p-4">
          <h2 className="font-semibold">Parâmetros por obra</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            O custo usa o salário-base e os componentes cadastrados por sub-obra/cargo. A DRE não
            inclui provisão de posições vagas.
          </p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(data.hoursByWork).length === 0 ? (
              <li className="text-sm text-muted-foreground">Nenhuma hora mensal personalizada (padrão 160 h).</li>
            ) : (
              Object.entries(data.hoursByWork).map(([workId, hours]) => {
                const name = data.works.find((work) => work.id === workId)?.name ?? workId;
                return (
                  <li key={workId} className="rounded-md border px-3 py-2 text-sm">
                    {name}: {hours} h/mês
                  </li>
                );
              })
            )}
          </ul>
        </div>

        <div className="rounded-lg border bg-card p-4">
          <h2 className="font-semibold">Custo por cargo</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="border-b text-left">
                <tr>
                  <th className="px-2 py-2 font-medium">Cargo</th>
                  <th className="px-2 py-2 font-medium">Obra</th>
                  <th className="px-2 py-2 font-medium">Sub-obra</th>
                  <th className="px-2 py-2 text-right font-medium">Salário</th>
                  <th className="px-2 py-2 text-right font-medium">Encargos</th>
                  <th className="px-2 py-2 text-right font-medium">Benefícios</th>
                  <th className="px-2 py-2 text-right font-medium">Mensal</th>
                  <th className="px-2 py-2 text-right font-medium">Hora</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {roleCosts.map(({ role, workName, subworkName, cost }) => (
                    <tr key={`${role.id}-${workName}-${subworkName}`}>
                      <td className="px-2 py-2">{role.name} — {role.level}</td>
                      <td className="px-2 py-2">{workName}</td>
                      <td className="px-2 py-2">{subworkName}</td>
                      <td className="px-2 py-2 text-right">
                        {role.base_salary === null ? "—" : formatCurrency(Number(role.base_salary))}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {cost && cost.configured ? formatPercent(cost.charges / cost.baseSalary) : "—"}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {cost && cost.configured ? formatCurrency(cost.benefits) : "—"}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {cost && cost.configured ? formatCurrency(cost.monthlyTotal) : "—"}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {cost && cost.configured ? formatCurrency(cost.hourlyCost) : "—"}
                      </td>
                    </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <WorkforceAllocationExpensesDreSection result={expenseDre} />
      </section>
    </>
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
