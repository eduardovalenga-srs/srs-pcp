"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

import {
  calculateCostPerHour,
  type WorkforceCostSalaryBasis,
  type WorkforceCostDreEmployee,
} from "@/lib/workforce-cost-dre";
import { ListScroll } from "@/components/layout/ListPage";
import { useEmployeeCostHours } from "@/components/gerencial/EmployeeCostHours";

type EmployeeCostTableRow = WorkforceCostDreEmployee & {
  workName: string;
  subworkName: string;
  chargeTableName: string | null;
  provisionTableName: string | null;
  benefitTableName: string | null;
};

const CURRENCY = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export function EmployeeCostTable({
  employees,
  salaryBasis,
  employeeUnallocatedAmount = 0,
}: {
  employees: EmployeeCostTableRow[];
  salaryBasis: WorkforceCostSalaryBasis;
  employeeUnallocatedAmount?: number;
}) {
  const { hours: hoursInput } = useEmployeeCostHours();
  const [hourlyCostSort, setHourlyCostSort] = useState<"asc" | "desc" | null>(null);
  const hours = Number(hoursInput);
  const validHours = Number.isFinite(hours) && hours > 0;
  const sortedEmployees = useMemo(() => {
    if (!hourlyCostSort) return employees;

    return [...employees].sort((a, b) => {
      const costA = calculateCostPerHour(a.total, hours);
      const costB = calculateCostPerHour(b.total, hours);
      if (costA === null || costB === null) return 0;
      return hourlyCostSort === "asc" ? costA - costB : costB - costA;
    });
  }, [employees, hourlyCostSort, hours]);
  const totals = employees.reduce(
    (sum, employee) => ({
      salary: sum.salary + (employee.salary ?? 0),
      charges: sum.charges + (employee.charges ?? 0),
      provisions: sum.provisions + (employee.provisions ?? 0),
      benefits: sum.benefits + (employee.benefits ?? 0),
      epi: sum.epi + employee.epi,
      administrativeAllocation: sum.administrativeAllocation + employee.administrativeAllocation,
      total: sum.total + employee.total,
    }),
    {
      salary: 0,
      charges: 0,
      provisions: 0,
      benefits: 0,
      epi: 0,
      administrativeAllocation: 0,
      total: 0,
    },
  );
  const totalCost = totals.total;

  return (
    <ListScroll className="min-w-0">
      {employeeUnallocatedAmount > 0 ? (
        <p className="m-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
          {CURRENCY.format(employeeUnallocatedAmount)} em outras despesas estão atribuídos às
          sub-obras selecionadas, mas não puderam ser divididos entre funcionários elegíveis.
        </p>
      ) : null}
      <table className="w-full min-w-[1850px] text-sm">
        <thead className="sticky top-0 z-10 border-b bg-muted/40 text-left">
          <tr>
            <th className="px-3 py-2 font-medium">Funcionário</th>
            <th className="px-3 py-2 font-medium">
              {salaryBasis === "ROLE" ? "Cargo / nível vinculado" : "Cargo cadastrado"}
            </th>
            <th className="px-3 py-2 font-medium">Obra</th>
            <th className="px-3 py-2 font-medium">Sub-obra / tabelas</th>
            <th className="px-3 py-2 text-right font-medium">
              {salaryBasis === "ROLE" ? "Salário do cargo" : "Salário base"}
            </th>
            <th className="px-3 py-2 text-right font-medium">Encargos</th>
            <th className="px-3 py-2 text-right font-medium">Provisões</th>
            <th className="px-3 py-2 text-right font-medium">Benefícios</th>
            <th className="px-3 py-2 text-right font-medium">EPIs</th>
            <th className="px-3 py-2 text-right font-medium">Outras despesas</th>
            <th className="px-3 py-2 text-right font-medium">Custo total</th>
            <th
              className="px-3 py-2 text-right font-medium"
              aria-sort={
                hourlyCostSort === null
                  ? undefined
                  : hourlyCostSort === "asc"
                    ? "ascending"
                    : "descending"
              }
            >
              <button
                type="button"
                className="ml-auto inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:text-foreground"
                aria-label={`Ordenar por custo por hora${hourlyCostSort ? `, atualmente ${hourlyCostSort === "asc" ? "crescente" : "decrescente"}` : ""}`}
                onClick={() =>
                  setHourlyCostSort((current) => (current === "asc" ? "desc" : "asc"))
                }
              >
                <span>Custo por hora</span>
                {hourlyCostSort === null ? (
                  <ArrowUpDown className="h-3 w-3 shrink-0 opacity-40" aria-hidden />
                ) : hourlyCostSort === "asc" ? (
                  <ArrowUp className="h-3 w-3 shrink-0" aria-hidden />
                ) : (
                  <ArrowDown className="h-3 w-3 shrink-0" aria-hidden />
                )}
              </button>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {employees.length === 0 ? (
            <tr>
              <td colSpan={12} className="px-3 py-8 text-center text-muted-foreground">
                Nenhum funcionário encontrado para os filtros selecionados.
              </td>
            </tr>
          ) : (
            sortedEmployees.map((employee) => (
              <tr key={employee.id}>
                <td className="px-3 py-2 align-top">
                  <span className="font-medium">{employee.name}</span>
                  {employee.totalIncomplete ? (
                    <span className="block text-xs text-amber-700 dark:text-amber-400">
                      Custo parcial
                    </span>
                  ) : null}
                </td>
                <td className="px-3 py-2 align-top">
                  {salaryBasis === "ROLE"
                    ? employee.roleName
                      ? `${employee.roleName} — ${employee.roleLevel}`
                      : "Sem cargo/salário cadastrado"
                    : employee.registeredFunction ?? "—"}
                </td>
                <td className="px-3 py-2 align-top">{employee.workName}</td>
                <td className="px-3 py-2 align-top">
                  <div>{employee.subworkName}</div>
                  {employee.subworkName !== "—" ? (
                    <div className="text-xs text-muted-foreground">
                      {employee.chargeTableName
                        ? `Encargos: ${employee.chargeTableName}`
                        : "Sem tabela de encargos"}
                      {" · "}
                      {employee.provisionTableName
                        ? `Provisões: ${employee.provisionTableName}`
                        : "Sem tabela de provisões"}
                      {" · "}
                      {employee.benefitTableName
                        ? `Benefícios: ${employee.benefitTableName}`
                        : "Sem tabela de benefícios"}
                    </div>
                  ) : null}
                </td>
                <td className="px-3 py-2 text-right align-top tabular-nums">
                  {employee.salary === null ? "—" : CURRENCY.format(employee.salary)}
                  {salaryBasis === "PAYROLL" && employee.fallbackRoleName ? (
                    <span className="block text-xs text-muted-foreground">
                      Referência I-A · {employee.fallbackRoleName}
                    </span>
                  ) : salaryBasis === "PAYROLL" && employee.fallbackUnavailable ? (
                    <span className="block text-xs text-amber-700 dark:text-amber-400">
                      Nível I-A indisponível
                    </span>
                  ) : null}
                </td>
                <MoneyCell value={employee.charges} />
                <MoneyCell value={employee.provisions} />
                <MoneyCell value={employee.benefits} />
                <MoneyCell value={employee.epi} />
                <MoneyCell value={employee.administrativeAllocation} />
                <MoneyCell value={employee.total} emphasis />
                <HourlyCostCell total={employee.total} hours={validHours ? hours : null} />
              </tr>
            ))
          )}
        </tbody>
        {employees.length > 0 ? (
          <tfoot className="border-t bg-muted/40 font-semibold">
            <tr>
              <td className="px-3 py-2" colSpan={4}>
                TOTAL
              </td>
              <MoneyCell value={totals.salary} />
              <MoneyCell value={totals.charges} />
              <MoneyCell value={totals.provisions} />
              <MoneyCell value={totals.benefits} />
              <MoneyCell value={totals.epi} />
              <MoneyCell value={totals.administrativeAllocation} />
              <MoneyCell value={totalCost} emphasis />
              <HourlyCostCell total={totalCost} hours={validHours ? hours : null} emphasis />
            </tr>
          </tfoot>
        ) : null}
      </table>
      <div className="m-4 rounded-lg border bg-background p-4 text-sm text-muted-foreground">
        <p>
          <strong className="text-foreground">Cálculo:</strong>{" "}
          {salaryBasis === "ROLE"
            ? "salário-base usa o nível do cargo vinculado à posição atual do funcionário; "
            : "salário-base usa a remuneração vigente cadastrada para o funcionário; "}
          encargos e provisões seguem os percentuais e
          valores fixos das tabelas vinculadas à sub-obra; benefícios seguem a tabela vigente da
          sub-obra; EPIs são estimados mensalmente conforme cargo e frequência de troca. Outras
          despesas são atribuídas às sub-obras marcadas e divididas igualmente entre os funcionários
          elegíveis de cada sub-obra.
        </p>
        <p className="mt-1">
          {salaryBasis === "ROLE"
            ? "A base salarial não é substituída pela remuneração importada. Funcionários sem cargo/nível ou sem salário cadastrado ficam sinalizados como custo parcial."
            : "A remuneração importada é usada diretamente, sem multiplicar por horas; quando vier zerada, usa-se como referência o salário I-A do cargo atual, sem alterar a folha importada."}{" "}
          A tela apresenta uma estimativa com os dados vigentes na data de referência.
        </p>
      </div>
    </ListScroll>
  );
}

function MoneyCell({
  value,
  emphasis = false,
}: {
  value: number | null;
  emphasis?: boolean;
}) {
  return (
    <td
      className={`whitespace-nowrap px-3 py-2 text-right tabular-nums ${emphasis ? "font-semibold" : ""}`}
    >
      {value === null ? "—" : CURRENCY.format(value)}
    </td>
  );
}

function HourlyCostCell({
  total,
  hours,
  emphasis = false,
}: {
  total: number;
  hours: number | null;
  emphasis?: boolean;
}) {
  const costPerHour = hours === null ? null : calculateCostPerHour(total, hours);
  return (
    <td
      className={`whitespace-nowrap px-3 py-2 text-right tabular-nums ${emphasis ? "font-semibold" : ""}`}
    >
      {costPerHour === null ? "—" : CURRENCY.format(costPerHour)}
    </td>
  );
}
