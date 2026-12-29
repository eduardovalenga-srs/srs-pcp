import { redirect } from "next/navigation";
import Form from "next/form";
import Link from "next/link";

import { Header } from "@/components/layout/Header";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { EmployeeCostTable } from "@/components/gerencial/EmployeeCostTable";
import {
  EmployeeCostHoursProvider,
  MonthlyHoursInput,
} from "@/components/gerencial/EmployeeCostHours";
import { ListPage, ListTop } from "@/components/layout/ListPage";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getWorkforceAllocationExpenseDreInput } from "@/lib/repositories/workforce-allocation-expense.repository";
import { getWorkforceCostDreData } from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import { buildWorkforceAllocationExpenseDre } from "@/lib/workforce-allocation-expenses";
import {
  buildWorkforceCostDre,
  type WorkforceCostSalaryBasis,
  type WorkforceCostDreEmployee,
} from "@/lib/workforce-cost-dre";
import { formatCurrency } from "@/lib/workforce-costs";

export const metadata = { title: "Custo Fun Sal Base" };

const UNALLOCATED_WORK_FILTER = "__UNALLOCATED__";

type EmployeeCostRow = WorkforceCostDreEmployee & {
  workId: string | null;
  workName: string;
  subworkId: string | null;
  subworkName: string;
  chargeTableName: string | null;
  provisionTableName: string | null;
  benefitTableName: string | null;
};

export default async function EmployeeCostPage({
  searchParams,
}: {
  searchParams: Promise<{
    workId?: string | string[];
    subworkId?: string | string[];
    q?: string | string[];
    monthlyHours?: string | string[];
    salaryBasis?: string | string[];
  }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "gerencial.dre_costs.view")) {
    return (
      <>
        <Header title="Custo Fun Sal Base" />
        <AccessDenied />
      </>
    );
  }

  const params = await searchParams;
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
      referenceDate,
    });
    expenseDre = buildWorkforceAllocationExpenseDre({ ...expenseInput, referenceDate });
  } catch (error) {
    loadError = error;
  }

  if (loadError || !result || !expenseDre) {
    return (
      <>
        <Header title="Custo Fun Sal Base" />
        <ErrorState
          title="Não foi possível carregar os custos por funcionário"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

  const requestedWorkId = typeof params.workId === "string" ? params.workId : "";
  const selectedUnallocated = requestedWorkId === UNALLOCATED_WORK_FILTER;
  const selectedWorkId = workOptions.some((work) => work.id === requestedWorkId)
    ? requestedWorkId
    : "";
  const selectedWorkFilterValue = selectedUnallocated ? UNALLOCATED_WORK_FILTER : selectedWorkId;
  const requestedSubworkId = typeof params.subworkId === "string" ? params.subworkId : "";
  const selectedSubworkId =
    selectedWorkId &&
    subworkOptions.some(
      (subwork) => subwork.id === requestedSubworkId && subwork.work_id === selectedWorkId,
    )
      ? requestedSubworkId
      : "";
  const query = typeof params.q === "string" ? params.q.trim() : "";
  const normalizedQuery = query.toLocaleLowerCase("pt-BR");
  const requestedMonthlyHours =
    typeof params.monthlyHours === "string" ? Number(params.monthlyHours) : 160;
  const monthlyHours =
    Number.isFinite(requestedMonthlyHours) && requestedMonthlyHours > 0
      ? requestedMonthlyHours
      : 160;
  const employeeAllocationById = expenseDre.employeeAllocationById;

  const allocatedEmployees: EmployeeCostRow[] = result.rows.flatMap((row) =>
    row.employees.map((employee) => ({
      ...employee,
      administrativeAllocation: employeeAllocationById[employee.id] ?? 0,
      workId: row.workId,
      workName: row.workName,
      subworkId: row.subworkId,
      subworkName: row.subworkName,
      chargeTableName: row.chargeTableName,
      provisionTableName: row.provisionTableName,
      benefitTableName: row.benefitTableName,
    })),
  );
  const unallocatedEmployees: EmployeeCostRow[] =
    selectedWorkId || selectedSubworkId
      ? []
      : result.unallocatedEmployees.map((employee) => ({
          ...employee,
          administrativeAllocation: 0,
          workId: null,
          workName: "Sem alocação ativa",
          subworkId: null,
          subworkName: "—",
          chargeTableName: null,
          provisionTableName: null,
          benefitTableName: null,
        }));
  const employees = [...allocatedEmployees, ...unallocatedEmployees]
    .filter(
      (employee) =>
        (!selectedUnallocated || employee.workId === null) &&
        (!selectedWorkId || employee.workId === selectedWorkId) &&
        (!selectedSubworkId || employee.subworkId === selectedSubworkId) &&
        (!normalizedQuery || employee.name.toLocaleLowerCase("pt-BR").includes(normalizedQuery)),
    )
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
  const visibleEmployeeAllocation = employees.reduce(
    (sum, employee) => sum + employee.administrativeAllocation,
    0,
  );
  const scopedSubworkIds = new Set(
    subworkOptions
      .filter(
        (subwork) =>
          (!selectedWorkId || subwork.work_id === selectedWorkId) &&
          (!selectedSubworkId || subwork.id === selectedSubworkId),
      )
      .map((subwork) => subwork.id),
  );
  const employeeUnallocatedAmount = selectedUnallocated
    ? 0
    : Object.entries(expenseDre.employeeUnallocatedBySubwork)
        .filter(([subworkId]) => scopedSubworkIds.has(subworkId))
        .reduce((sum, [, amount]) => sum + amount, 0);

  const totals = employees.reduce(
    (sum, employee) => ({
      payroll: sum.payroll + (employee.salary ?? 0),
      charges: sum.charges + (employee.charges ?? 0),
      provisions: sum.provisions + (employee.provisions ?? 0),
      benefits: sum.benefits + (employee.benefits ?? 0),
      epi: sum.epi + employee.epi,
      total: sum.total + employee.total,
      missingSalaryCount: sum.missingSalaryCount + (employee.salary === null ? 1 : 0),
      chargesIncomplete: sum.chargesIncomplete || employee.charges === null,
      provisionsIncomplete:
        sum.provisionsIncomplete ||
        employee.provisions === null ||
        (employee.provisions !== null && employee.charges === null),
      benefitsIncomplete: sum.benefitsIncomplete || employee.benefits === null,
      epiIncomplete: sum.epiIncomplete || employee.epiIncomplete,
      totalIncomplete: sum.totalIncomplete || employee.totalIncomplete,
    }),
    {
      payroll: 0,
      charges: 0,
      provisions: 0,
      benefits: 0,
      epi: 0,
      total: 0,
      missingSalaryCount: 0,
      chargesIncomplete: false,
      provisionsIncomplete: false,
      benefitsIncomplete: false,
      epiIncomplete: false,
      totalIncomplete: false,
    },
  );
  const showUnallocated = selectedUnallocated || (!selectedWorkId && !selectedSubworkId);

  return (
    <EmployeeCostHoursProvider key={monthlyHours} initialHours={monthlyHours}>
      <ListPage>
        <ListTop className="space-y-3 lg:max-h-[65%] lg:overflow-y-auto lg:overscroll-contain">
          <Header
            title="Custo Fun Sal Base"
            description={`Custo mensal por funcionário baseado em ${
              salaryBasis === "ROLE" ? "salário-base do cargo cadastrado" : "remuneração importada"
            } e tabelas da sub-obra · referência ${formatReferenceDate(result.referenceDate)}.`}
          />

          <Form
            action="/gerencial/custo-fun-sal-base"
            scroll={false}
            className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4"
          >
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Obra</span>
              <select
                name="workId"
                defaultValue={selectedWorkFilterValue}
                className="h-10 min-w-56 rounded-md border bg-background px-3"
              >
                <option value="">Todas as obras</option>
                <option value={UNALLOCATED_WORK_FILTER}>Sem alocação</option>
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
              <span className="font-medium">Funcionário</span>
              <input
                type="search"
                name="q"
                defaultValue={query}
                placeholder="Buscar pelo nome"
                className="h-10 min-w-56 rounded-md border bg-background px-3"
              />
            </label>
            <button
              type="submit"
              className="h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
            >
              Filtrar
            </button>
            <MonthlyHoursInput />
            {selectedWorkFilterValue ||
            selectedSubworkId ||
            query ? (
              <Link
                href={`/gerencial/custo-fun-sal-base?salaryBasis=${salaryBasis}`}
                className="h-10 content-center px-2 text-sm text-muted-foreground underline"
              >
                Limpar filtros
              </Link>
            ) : null}
          </Form>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-8">
            <SummaryCard label="Funcionários" value={String(employees.length)} />
            <SummaryCard
              label={salaryBasis === "ROLE" ? "Salário-base dos cargos" : "Salário base"}
              value={formatCurrency(totals.payroll)}
              warning={totals.missingSalaryCount > 0}
            />
            <SummaryCard
              label="Encargos"
              value={formatCurrency(totals.charges)}
              warning={totals.chargesIncomplete || totals.missingSalaryCount > 0}
            />
            <SummaryCard
              label="Provisões"
              value={formatCurrency(totals.provisions)}
              warning={totals.provisionsIncomplete || totals.missingSalaryCount > 0}
            />
            <SummaryCard
              label="Benefícios"
              value={formatCurrency(totals.benefits)}
              warning={totals.benefitsIncomplete}
            />
            <SummaryCard
              label="EPIs"
              value={formatCurrency(totals.epi)}
              warning={totals.epiIncomplete}
            />
            <SummaryCard
              label="Rateio atribuído"
              value={formatCurrency(visibleEmployeeAllocation)}
            />
            <SummaryCard
              label="Custo total"
              value={formatCurrency(totals.total)}
              warning={totals.totalIncomplete}
            />
          </div>

          {totals.missingSalaryCount > 0 ? (
            <Notice>
              {totals.missingSalaryCount} funcionário(s) sem{" "}
              {salaryBasis === "ROLE" ? "salário no cargo alocado" : "remuneração vigente"}. Os custos
              ligados à base salarial são parciais.
            </Notice>
          ) : null}
          {totals.chargesIncomplete ||
          totals.provisionsIncomplete ||
          totals.benefitsIncomplete ? (
            <Notice>
              Há funcionário(s) cuja sub-obra não possui tabela vigente de encargos, provisões ou
              benefícios. Valores não apurados aparecem como “—”.
            </Notice>
          ) : null}
          {showUnallocated && employees.some((employee) => employee.workId === null) ? (
            <Notice>
              Funcionários sem alocação ativa não possuem cargo de obra para a base salarial. Os
              custos são apresentados como parciais, sem substituir o valor por outra fonte.
            </Notice>
          ) : null}
          {totals.epiIncomplete ? (
            <Notice>
              Há EPIs vinculados a cargos sem valor estimado. Esses itens foram excluídos do custo
              até que o preço seja preenchido.
            </Notice>
          ) : null}
        </ListTop>

        <EmployeeCostTable
          employees={employees}
          salaryBasis={salaryBasis}
          employeeUnallocatedAmount={employeeUnallocatedAmount}
        />
      </ListPage>
    </EmployeeCostHoursProvider>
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
    <div className="rounded-lg border bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`mt-1 text-lg font-semibold tabular-nums ${warning ? "text-amber-700 dark:text-amber-400" : ""}`}>
        {value}
      </div>
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
      {children}
    </div>
  );
}

function formatReferenceDate(value: string): string {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}
