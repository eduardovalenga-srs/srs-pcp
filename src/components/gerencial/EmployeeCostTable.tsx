"use client";

import {
  calculateCostPerHour,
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

export function EmployeeCostTable({ employees }: { employees: EmployeeCostTableRow[] }) {
  const { hours: hoursInput } = useEmployeeCostHours();
  const hours = Number(hoursInput);
  const validHours = Number.isFinite(hours) && hours > 0;
  const totals = employees.reduce(
    (sum, employee) => ({
      salary: sum.salary + (employee.salary ?? 0),
      charges: sum.charges + (employee.charges ?? 0),
      provisions: sum.provisions + (employee.provisions ?? 0),
      benefits: sum.benefits + (employee.benefits ?? 0),
      epi: sum.epi + employee.epi,
      total: sum.total + employee.total,
    }),
    { salary: 0, charges: 0, provisions: 0, benefits: 0, epi: 0, total: 0 },
  );
  const totalCost = totals.total;

  return (
    <ListScroll className="min-w-0">
      <table className="w-full min-w-[1750px] text-sm">
        <thead className="sticky top-0 z-10 border-b bg-muted/40 text-left">
          <tr>
            <th className="px-3 py-2 font-medium">Funcionário</th>
            <th className="px-3 py-2 font-medium">Cargo cadastrado</th>
            <th className="px-3 py-2 font-medium">Obra</th>
            <th className="px-3 py-2 font-medium">Sub-obra / tabelas</th>
            <th className="px-3 py-2 text-right font-medium">Salário base</th>
            <th className="px-3 py-2 text-right font-medium">Encargos</th>
            <th className="px-3 py-2 text-right font-medium">Provisões</th>
            <th className="px-3 py-2 text-right font-medium">Benefícios</th>
            <th className="px-3 py-2 text-right font-medium">EPIs</th>
            <th className="px-3 py-2 text-right font-medium">Custo total</th>
            <th className="px-3 py-2 text-right font-medium">Custo por hora</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {employees.length === 0 ? (
            <tr>
              <td colSpan={11} className="px-3 py-8 text-center text-muted-foreground">
                Nenhum funcionário encontrado para os filtros selecionados.
              </td>
            </tr>
          ) : (
            employees.map((employee) => (
              <tr key={employee.id}>
                <td className="px-3 py-2 align-top">
                  <span className="font-medium">{employee.name}</span>
                  {employee.totalIncomplete ? (
                    <span className="block text-xs text-amber-700 dark:text-amber-400">
                      Custo parcial
                    </span>
                  ) : null}
                </td>
                <td className="px-3 py-2 align-top">{employee.registeredFunction ?? "—"}</td>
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
                <MoneyCell value={employee.salary} />
                <MoneyCell value={employee.charges} />
                <MoneyCell value={employee.provisions} />
                <MoneyCell value={employee.benefits} />
                <MoneyCell value={employee.epi} />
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
              <MoneyCell value={totalCost} emphasis />
              <HourlyCostCell total={totalCost} hours={validHours ? hours : null} emphasis />
            </tr>
          </tfoot>
        ) : null}
      </table>
      <div className="m-4 rounded-lg border bg-background p-4 text-sm text-muted-foreground">
        <p>
          <strong className="text-foreground">Cálculo:</strong> salário base usa a remuneração
          vigente cadastrada para o funcionário; encargos e provisões seguem os percentuais e
          valores fixos das tabelas vinculadas à sub-obra; benefícios seguem a tabela vigente da
          sub-obra; EPIs são estimados mensalmente conforme cargo e frequência de troca.
        </p>
        <p className="mt-1">
          A base importada da remuneração é preservada como referência, mas o valor é usado
          diretamente, sem multiplicar novamente por horas. A tela apresenta uma estimativa com os
          dados vigentes na data de referência.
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
