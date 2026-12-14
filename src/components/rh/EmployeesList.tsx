"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  RotateCcw,
  Upload,
  UserRound,
} from "lucide-react";

import {
  employeePayrollBasisLabel,
  type EmployeeDismissalPlanSummary,
  type EmployeeRemunerationSummary,
} from "@/lib/types/employee";
import {
  DEFAULT_EMPLOYEE_FILTERS,
  filterEmployees,
  sortEmployees,
  type EmployeeExperienceFilter,
  type EmployeeListRow,
  type EmployeeListFilters,
  type EmployeeSortKey,
  type EmployeeSortState,
  toggleDismissalWindow,
} from "@/lib/utils/employee-list";
import { todayISODate } from "@/lib/utils/dates";
import {
  dismissalRecommendationFor,
  experiencePhaseFor,
} from "@/lib/utils/employee-experience";
import { Button } from "@/components/ui/button";
import { EmployeeDismissalPlanDialog } from "@/components/rh/EmployeeDismissalPlanDialog";
import { EmployeePhotoViewer } from "@/components/rh/EmployeePhotoViewer";
import { ListFooter, ListScroll } from "@/components/layout/ListPage";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExportButton } from "@/components/shared/ExportButton";
import {
  DeliveryPeriodPopover,
  FilterMenu,
  TextColumnFilter,
} from "@/components/shared/column-filters";

const PAGE_SIZE = 25;

const CURRENCY = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export { filterEmployees } from "@/lib/utils/employee-list";
export type { EmployeeListFilters } from "@/lib/utils/employee-list";

type TextFilterField =
  | "registration"
  | "name"
  | "registeredClient"
  | "registeredFunction"
  | "allocationWork"
  | "allocationSubwork"
  | "allocationArea"
  | "allocationShift"
  | "allocationWorkCenter"
  | "allocationPosition"
  | "allocationLeader"
  | "allocationSupervisor";

function dateLabel(value: string | null): string {
  if (!value) return "—";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

/** Selo visual da fase de experiência (apenas para funcionários ativos). */
function ExperienceBadge({ employee, today }: { employee: EmployeeListRow; today: string }) {
  if (employee.status !== "ATIVO") return null;

  const phase = experiencePhaseFor(employee.admission_date, employee.status, today);
  if (!phase) {
    // Sem admissão não há como calcular a fase; não inferimos uma data.
    if (!employee.admission_date) {
      return (
        <span
          className="text-[11px] font-medium text-muted-foreground"
          title="Não é possível calcular a fase de experiência sem a data de admissão."
        >
          Admissão não informada
        </span>
      );
    }
    return null;
  }
  if (phase.kind === "COMPLETED") return null;

  const first = phase.kind === "FIRST_45";
  return (
    <span
      className={`w-fit rounded-full px-2 py-0.5 text-[11px] font-medium ${
        first
          ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100"
          : "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-100"
      }`}
      title={`Marco de ${phase.milestoneDays} dias em ${dateLabel(phase.milestoneDate)}.`}
    >
      Experiência {phase.milestoneDays} dias
      {phase.daysUntilMilestone > 0
        ? ` · faltam ${phase.daysUntilMilestone} dia(s)`
        : " · marco hoje"}
    </span>
  );
}

/** Data recomendada para a intenção de desligamento marcada. */
function DismissalRecommendationCell({
  admissionDate,
  today,
}: {
  admissionDate: string | null;
  today: string;
}) {
  const recommendation = dismissalRecommendationFor(admissionDate, today);
  if (!recommendation) {
    return <span className="text-muted-foreground">Admissão ausente</span>;
  }

  return (
    <div className="flex flex-col leading-tight">
      <span className={recommendation.expired ? "font-medium text-status-blocked" : "font-medium"}>
        {dateLabel(recommendation.recommendedDate)}
        {recommendation.expired ? " · vencida" : ""}
      </span>
      <span className="text-[11px] text-muted-foreground">
        {recommendation.milestoneDays} dias · marco {dateLabel(recommendation.milestoneDate)}
      </span>
    </div>
  );
}

function RemunerationCell({
  remuneration,
  visible,
}: {
  remuneration?: EmployeeRemunerationSummary;
  visible: boolean;
}) {
  if (!remuneration) return <TableCell>—</TableCell>;
  if (!visible) {
    return (
      <TableCell className="whitespace-nowrap text-right tabular-nums" aria-label="Remuneração oculta">
        ••••••
      </TableCell>
    );
  }

  const effective = remuneration.effective_date
    ? ` · Vigência: ${dateLabel(remuneration.effective_date)}`
    : "";
  const fallback = remuneration.fallbackRoleName
    ? ` · Referência salarial: nível I-A — ${remuneration.fallbackRoleName}`
    : remuneration.fallbackUnavailable
      ? " · Salário zero; nível I-A indisponível para referência"
      : "";
  return (
    <TableCell
      className="whitespace-nowrap tabular-nums"
      title={`Base: ${remuneration.basis}${effective}${fallback}`}
    >
      {CURRENCY.format(remuneration.amount)}
      {remuneration.fallbackRoleName ? (
        <span className="ml-1 text-xs text-muted-foreground" aria-label="Valor de referência do nível I-A">
          (I-A)
        </span>
      ) : remuneration.fallbackUnavailable ? (
        <span className="ml-1 text-xs text-amber-700 dark:text-amber-400">
          (I-A indisponível)
        </span>
      ) : null}
    </TableCell>
  );
}

/** Miniatura da foto com um marcador neutro quando não há imagem. */
function EmployeePhotoCell({ employee }: { employee: EmployeeListRow }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <TableCell>
      {employee.photo_url && failedUrl !== employee.photo_url ? (
        <EmployeePhotoViewer
          src={employee.photo_url}
          alt={`Foto de ${employee.name}`}
          triggerClassName="h-10 w-10 cursor-zoom-in"
        >
          {/* URL assinada de curta duração servida pelo bucket privado. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={employee.photo_url}
            alt=""
            className="h-10 w-10 rounded-full border object-cover"
            loading="lazy"
            onError={() => setFailedUrl(employee.photo_url ?? null)}
          />
        </EmployeePhotoViewer>
      ) : (
        <span
          className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground"
          title="Sem foto cadastrada"
          aria-hidden="true"
        >
          <UserRound className="h-5 w-5" />
        </span>
      )}
    </TableCell>
  );
}

function hasActiveFilters(filters: EmployeeListFilters): boolean {
  return (
    filters.registration !== "" ||
    filters.name !== "" ||
    filters.company !== "" ||
    filters.status !== "ATIVO" ||
    filters.experience !== "ALL" ||
    filters.dismissalWindow !== "ALL" ||
    filters.registeredClient !== "" ||
    filters.registeredFunction !== "" ||
    filters.allocationWork !== "" ||
    filters.allocationSubwork !== "" ||
    filters.allocationArea !== "" ||
    filters.allocationShift !== "" ||
    filters.allocationWorkCenter !== "" ||
    filters.allocationPosition !== "" ||
    filters.allocationLeader !== "" ||
    filters.allocationSupervisor !== "" ||
    filters.admissionFrom !== null ||
    filters.admissionTo !== null ||
    filters.dismissalFrom !== null ||
    filters.dismissalTo !== null
  );
}

/** Rótulo do cabeçalho com o funil de filtro ao lado. */
function HeaderLabel({
  filter,
  sort,
}: {
  filter?: ReactNode;
  sort: ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      {sort}
      {filter}
    </span>
  );
}

function ariaSort(
  sort: EmployeeSortState,
  key: EmployeeSortKey,
): "ascending" | "descending" | undefined {
  if (sort.key !== key) return undefined;
  return sort.direction === "asc" ? "ascending" : "descending";
}

function toggleExperiencePhase(
  current: EmployeeExperienceFilter,
  phase: "FIRST_45" | "SECOND_90",
): EmployeeExperienceFilter {
  const includesFirst45 = current === "FIRST_45" || current === "IN_EXPERIENCE";
  const includesSecond90 = current === "SECOND_90" || current === "IN_EXPERIENCE";
  const nextIncludesFirst45 = phase === "FIRST_45" ? !includesFirst45 : includesFirst45;
  const nextIncludesSecond90 = phase === "SECOND_90" ? !includesSecond90 : includesSecond90;

  if (nextIncludesFirst45 && nextIncludesSecond90) return "IN_EXPERIENCE";
  if (nextIncludesFirst45) return "FIRST_45";
  if (nextIncludesSecond90) return "SECOND_90";
  return "ALL";
}

export function EmployeesList({
  employees,
  canManage = false,
  canCreate = canManage,
  canEdit = canManage,
  canImport = canManage,
  canViewRemuneration = false,
  canManageDismissalPlan = false,
  remunerations = {},
  dismissalPlans = {},
  today = todayISODate(),
  restricted = false,
}: {
  employees: EmployeeListRow[];
  /** Compatibilidade: habilita todas as ações de cadastro. */
  canManage?: boolean;
  canCreate?: boolean;
  canEdit?: boolean;
  canImport?: boolean;
  /** Permissão dedicada para exibir o salário importado da folha. */
  canViewRemuneration?: boolean;
  /** Permissão dedicada para marcar/cancelar desligamentos. */
  canManageDismissalPlan?: boolean;
  remunerations?: Record<string, EmployeeRemunerationSummary>;
  /** Intenções de desligamento abertas, por funcionário. */
  dismissalPlans?: Record<string, EmployeeDismissalPlanSummary>;
  /** Data corrente (YYYY-MM-DD) no fuso do negócio, vinda do servidor. */
  today?: string;
  /** Usuário externo: somente dados operacionais aprovados. */
  restricted?: boolean;
}) {
  const [filters, setFilters] = useState<EmployeeListFilters>(DEFAULT_EMPLOYEE_FILTERS);
  const [sort, setSort] = useState<EmployeeSortState>({ key: "name", direction: "asc" });
  const [page, setPage] = useState(1);
  const [showRemuneration, setShowRemuneration] = useState(false);
  const filtered = useMemo(
    () => filterEmployees(employees, filters, today, dismissalPlans),
    [employees, filters, today, dismissalPlans],
  );
  const sorted = useMemo(() => sortEmployees(filtered, sort), [filtered, sort]);
  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const pageRows = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const companies = [...new Map(employees.map((employee) => [employee.company_code, employee.company_name])).entries()]
    .sort(([codeA], [codeB]) => codeA.localeCompare(codeB, "pt-BR"));

  const columnCount =
    9 +
    (restricted ? 2 : 11) +
    (canEdit || (!restricted && canManageDismissalPlan) ? 1 : 0) +
    (!restricted && canViewRemuneration ? 1 : 0);

  function apply(overrides: Partial<EmployeeListFilters>) {
    setFilters((current) => ({ ...current, ...overrides }));
    setPage(1);
  }

  function sortHeader(key: EmployeeSortKey, label: string, fullLabel = label) {
    const active = sort.key === key;
    const Icon = active
      ? sort.direction === "asc" ? ArrowUp : ArrowDown
      : ArrowUpDown;

    return (
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-left transition-colors hover:text-foreground"
        aria-label={`Ordenar por ${fullLabel}${active ? `, atualmente ${sort.direction === "asc" ? "crescente" : "decrescente"}` : ""}`}
        title={fullLabel}
        onClick={() => {
          setSort((current) => ({
            key,
            direction: current.key === key && current.direction === "asc" ? "desc" : "asc",
          }));
          setPage(1);
        }}
      >
        <span>{label}</span>
        {fullLabel !== label ? <span className="sr-only">{fullLabel}</span> : null}
        <Icon className={`h-3 w-3 shrink-0 ${active ? "opacity-100" : "opacity-40"}`} aria-hidden />
      </button>
    );
  }

  function textFilter(field: TextFilterField, column: string, context: string) {
    return (
      <TextColumnFilter
        value={filters[field]}
        column={column}
        context={context}
        onApply={(value) => apply({ [field]: value } as Partial<EmployeeListFilters>)}
      />
    );
  }

  return (
    <section className="flex min-h-0 flex-col gap-3 lg:flex-1">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <p className="text-sm text-muted-foreground">{filtered.length} funcionário(s)</p>
          {hasActiveFilters(filters) ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setFilters(DEFAULT_EMPLOYEE_FILTERS);
                setPage(1);
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />Limpar filtros
            </Button>
          ) : null}
        </div>
        <div className="flex gap-2">
          <ExportButton
            endpoint="/api/export/funcionarios"
            fallbackFileName="export-funcionarios.xlsx"
            params={{
              registration: filters.registration,
              name: filters.name,
              status: filters.status,
              ...(!restricted ? { experience: filters.experience } : {}),
              ...(!restricted ? { dismissalWindow: filters.dismissalWindow } : {}),
              allocationWork: filters.allocationWork,
              allocationSubwork: filters.allocationSubwork,
              allocationArea: filters.allocationArea,
              allocationShift: filters.allocationShift,
              allocationWorkCenter: filters.allocationWorkCenter,
              allocationPosition: filters.allocationPosition,
              allocationLeader: filters.allocationLeader,
              allocationSupervisor: filters.allocationSupervisor,
              ...(!restricted
                ? {
                    company: filters.company,
                    registeredClient: filters.registeredClient,
                    registeredFunction: filters.registeredFunction,
                    admissionFrom: filters.admissionFrom,
                    admissionTo: filters.admissionTo,
                    dismissalFrom: filters.dismissalFrom,
                    dismissalTo: filters.dismissalTo,
                  }
                : {}),
              sort: sort.key,
              sortDir: sort.direction,
            }}
          />
          {canImport ? (
            <Button size="sm" variant="outline" asChild>
              <Link href="/rh/funcionarios/importacao"><Upload className="h-4 w-4" aria-hidden />Importar</Link>
            </Button>
          ) : null}
          {canCreate ? (
            <Button size="sm" asChild>
              <Link href="/rh/funcionarios/novo"><Plus className="h-4 w-4" aria-hidden />Novo funcionário</Link>
            </Button>
          ) : null}
        </div>
      </div>

      <ListScroll>
        <Table>
          <TableHeader className="sticky top-0 z-20 bg-muted">
            <TableRow>
              <TableHead aria-sort={ariaSort(sort, "registration")}>
                <HeaderLabel sort={sortHeader("registration", "Matrícula")} filter={textFilter("registration", "Matrícula", "matrícula")} />
              </TableHead>
              {!restricted ? <TableHead className="w-14">Foto</TableHead> : null}
              <TableHead className="min-w-72" aria-sort={ariaSort(sort, "name")}>
                <HeaderLabel sort={sortHeader("name", "Nome")} filter={textFilter("name", "Nome", "nome")} />
              </TableHead>
              {!restricted ? <TableHead className="whitespace-nowrap">Telefone</TableHead> : null}
              {!restricted ? (
                <TableHead aria-sort={ariaSort(sort, "registered_function")}>
                  <HeaderLabel
                    sort={sortHeader("registered_function", "Função Cadastrada")}
                    filter={textFilter("registeredFunction", "Função Cadastrada", "função cadastrada")}
                  />
                </TableHead>
              ) : null}
              {!restricted ? (
                <TableHead aria-sort={ariaSort(sort, "company_name")}>
                  <HeaderLabel
                    sort={sortHeader("company_name", "Empresa")}
                    filter={
                      <FilterMenu
                        context="empresa"
                        value={filters.company}
                        active={filters.company !== ""}
                        options={[
                          { value: "", label: "Todas as empresas" },
                          ...companies.map(([code, name]) => ({ value: code, label: `${code} — ${name}` })),
                        ]}
                        onValueChange={(value) => apply({ company: value })}
                      />
                    }
                  />
                </TableHead>
              ) : null}
              {!restricted ? (
                <TableHead aria-sort={ariaSort(sort, "payroll_basis")}>
                  {sortHeader("payroll_basis", "Cob.", "Tipo de cobrança")}
                </TableHead>
              ) : null}
              {!restricted && canViewRemuneration ? (
                <TableHead className="text-right">
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>Remuneração</span>
                    <button
                      type="button"
                      className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={showRemuneration ? "Ocultar remunerações" : "Mostrar remunerações"}
                      aria-pressed={showRemuneration}
                      title={showRemuneration ? "Ocultar remunerações" : "Mostrar remunerações"}
                      onClick={() => setShowRemuneration((visible) => !visible)}
                    >
                      {showRemuneration ? (
                        <EyeOff className="h-4 w-4" aria-hidden />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden />
                      )}
                    </button>
                  </span>
                </TableHead>
              ) : null}
              {!restricted ? (
                <TableHead aria-sort={ariaSort(sort, "admission_date")}>
                  <HeaderLabel
                    sort={sortHeader("admission_date", "Admissão")}
                    filter={
                      <>
                        <DeliveryPeriodPopover
                          context="admissão"
                          idPrefix="funcionarios-admissao"
                          from={filters.admissionFrom}
                          to={filters.admissionTo}
                          active={filters.admissionFrom !== null || filters.admissionTo !== null}
                          onApply={(from, to) => apply({ admissionFrom: from, admissionTo: to })}
                        />
                        <span className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant={
                              filters.experience === "FIRST_45" ||
                              filters.experience === "IN_EXPERIENCE"
                                ? "default"
                                : "outline"
                            }
                            aria-label="Filtrar primeiros 45 dias de experiência"
                            aria-pressed={
                              filters.experience === "FIRST_45" ||
                              filters.experience === "IN_EXPERIENCE"
                            }
                            title="Primeiros 45 dias de experiência"
                            className="h-7 min-w-8 px-2"
                            onClick={() =>
                              apply({
                                experience: toggleExperiencePhase(filters.experience, "FIRST_45"),
                              })
                            }
                          >
                            45
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={
                              filters.experience === "SECOND_90" ||
                              filters.experience === "IN_EXPERIENCE"
                                ? "default"
                                : "outline"
                            }
                            aria-label="Filtrar de 46 a 90 dias de experiência"
                            aria-pressed={
                              filters.experience === "SECOND_90" ||
                              filters.experience === "IN_EXPERIENCE"
                            }
                            title="De 46 a 90 dias de experiência"
                            className="h-7 min-w-8 px-2"
                            onClick={() =>
                              apply({
                                experience: toggleExperiencePhase(filters.experience, "SECOND_90"),
                              })
                            }
                          >
                            90
                          </Button>
                        </span>
                      </>
                    }
                  />
                </TableHead>
              ) : null}
              {!restricted ? (
                <TableHead aria-sort={ariaSort(sort, "dismissal_date")}>
                  <HeaderLabel
                    sort={sortHeader("dismissal_date", "Demissão")}
                    filter={
                      <DeliveryPeriodPopover
                        context="demissão"
                        idPrefix="funcionarios-demissao"
                        from={filters.dismissalFrom}
                        to={filters.dismissalTo}
                        active={filters.dismissalFrom !== null || filters.dismissalTo !== null}
                        onApply={(from, to) => apply({ dismissalFrom: from, dismissalTo: to })}
                      />
                    }
                  />
                </TableHead>
              ) : null}
              {!restricted ? (
                <TableHead className="whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    <span>Desligamento previsto</span>
                    <span className="inline-flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant={
                          filters.dismissalWindow === "NEXT_45" ||
                          filters.dismissalWindow === "NEXT_45_AND_90"
                            ? "default"
                            : "outline"
                        }
                        aria-label="Filtrar desligamentos previstos nos próximos 45 dias"
                        aria-pressed={
                          filters.dismissalWindow === "NEXT_45" ||
                          filters.dismissalWindow === "NEXT_45_AND_90"
                        }
                        title="Próximos 45 dias"
                        className="h-7 min-w-8 px-2"
                        onClick={() =>
                          apply({
                            dismissalWindow: toggleDismissalWindow(
                              filters.dismissalWindow,
                              "NEXT_45",
                            ),
                          })
                        }
                      >
                        45
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={
                          filters.dismissalWindow === "NEXT_90" ||
                          filters.dismissalWindow === "NEXT_45_AND_90"
                            ? "default"
                            : "outline"
                        }
                        aria-label="Filtrar desligamentos previstos nos próximos 90 dias"
                        aria-pressed={
                          filters.dismissalWindow === "NEXT_90" ||
                          filters.dismissalWindow === "NEXT_45_AND_90"
                        }
                        title="Próximos 90 dias"
                        className="h-7 min-w-8 px-2"
                        onClick={() =>
                          apply({
                            dismissalWindow: toggleDismissalWindow(
                              filters.dismissalWindow,
                              "NEXT_90",
                            ),
                          })
                        }
                      >
                        90
                      </Button>
                    </span>
                  </span>
                </TableHead>
              ) : null}
              <TableHead aria-sort={ariaSort(sort, "status")}>
                <HeaderLabel
                  sort={sortHeader("status", "Status")}
                  filter={
                    <FilterMenu
                      context="status do funcionário"
                      value={filters.status}
                      active={filters.status !== "ATIVO"}
                      options={[
                        { value: "ALL", label: "Todos os status" },
                        { value: "ATIVO", label: "Ativo" },
                        { value: "INATIVO", label: "Inativo" },
                      ]}
                      onValueChange={(value) => apply({ status: value })}
                    />
                  }
                />
              </TableHead>
              {!restricted ? (
                <TableHead aria-sort={ariaSort(sort, "registered_client")}>
                  <HeaderLabel
                    sort={sortHeader("registered_client", "Obra cadastrada")}
                    filter={textFilter("registeredClient", "Obra cadastrada", "obra cadastrada")}
                  />
                </TableHead>
              ) : null}
              <TableHead aria-sort={ariaSort(sort, "allocation_work")}>
                <HeaderLabel sort={sortHeader("allocation_work", "Obra")} filter={textFilter("allocationWork", "Obra", "obra")} />
              </TableHead>
              <TableHead aria-sort={ariaSort(sort, "allocation_subwork")}>
                <HeaderLabel sort={sortHeader("allocation_subwork", "Sub-Obra")} filter={textFilter("allocationSubwork", "Sub-Obra", "sub-obra")} />
              </TableHead>
              <TableHead aria-sort={ariaSort(sort, "allocation_area")}>
                <HeaderLabel sort={sortHeader("allocation_area", "Área")} filter={textFilter("allocationArea", "Área", "área")} />
              </TableHead>
              <TableHead aria-sort={ariaSort(sort, "allocation_shift")}>
                <HeaderLabel sort={sortHeader("allocation_shift", "Turno")} filter={textFilter("allocationShift", "Turno", "turno")} />
              </TableHead>
              <TableHead aria-sort={ariaSort(sort, "allocation_work_center")}>
                <HeaderLabel sort={sortHeader("allocation_work_center", "Centro de trabalho")} filter={textFilter("allocationWorkCenter", "Centro de trabalho", "centro de trabalho")} />
              </TableHead>
              <TableHead aria-sort={ariaSort(sort, "allocation_position")}>
                <HeaderLabel
                  sort={sortHeader("allocation_position", "Posição")}
                  filter={textFilter("allocationPosition", "Posição", "posição")}
                />
              </TableHead>
              <TableHead aria-sort={ariaSort(sort, "allocation_leader")}>
                <HeaderLabel sort={sortHeader("allocation_leader", "Lid.", "Líder")} filter={textFilter("allocationLeader", "Líder", "líder")} />
              </TableHead>
              <TableHead aria-sort={ariaSort(sort, "allocation_supervisor")}>
                <HeaderLabel
                  sort={sortHeader("allocation_supervisor", "Enc.", "Encarregado")}
                  filter={textFilter("allocationSupervisor", "Encarregado", "encarregado")}
                />
              </TableHead>
              {canEdit || (!restricted && canManageDismissalPlan) ? (
                <TableHead className="text-right">Ações</TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageRows.map((employee) => {
              const plan = dismissalPlans[employee.id];
              return (
                <TableRow key={employee.id}>
                  <TableCell className="font-medium">{employee.registration}</TableCell>
                  {!restricted ? <EmployeePhotoCell employee={employee} /> : null}
                  <TableCell className="min-w-72 whitespace-nowrap">
                    <div className="flex flex-col gap-1">
                      <span>{employee.name}</span>
                      {!restricted ? <ExperienceBadge employee={employee} today={today} /> : null}
                    </div>
                  </TableCell>
                  {!restricted ? (
                    <TableCell className="whitespace-nowrap">{employee.phone ?? "—"}</TableCell>
                  ) : null}
                  {!restricted ? <TableCell>{employee.registered_function ?? "—"}</TableCell> : null}
                  {!restricted ? <TableCell>{`${employee.company_code} - SRS`}</TableCell> : null}
                  {!restricted ? (
                    <TableCell>
                      {employeePayrollBasisLabel(employee.payroll_basis)}
                    </TableCell>
                  ) : null}
                  {!restricted && canViewRemuneration ? (
                    <RemunerationCell
                      remuneration={remunerations[employee.id]}
                      visible={showRemuneration}
                    />
                  ) : null}
                  {!restricted ? <TableCell>{dateLabel(employee.admission_date)}</TableCell> : null}
                  {!restricted ? <TableCell>{dateLabel(employee.dismissal_date)}</TableCell> : null}
                  {!restricted ? (
                    <TableCell className="whitespace-nowrap">
                      {plan?.status === "OPEN" ? (
                        <DismissalRecommendationCell
                          admissionDate={employee.admission_date}
                          today={today}
                        />
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  ) : null}
                  <TableCell>
                    <span className={`rounded-full px-2 py-1 text-xs ${employee.status === "ATIVO" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-muted text-muted-foreground"}`}>
                      {employee.status === "ATIVO" ? "Ativo" : "Inativo"}
                    </span>
                  </TableCell>
                  {!restricted ? <TableCell>{employee.registered_client ?? "—"}</TableCell> : null}
                  <TableCell>{employee.allocation_work ?? "—"}</TableCell>
                  <TableCell>{employee.allocation_subwork ?? "—"}</TableCell>
                  <TableCell>{employee.allocation_area ?? "—"}</TableCell>
                  <TableCell>{employee.allocation_shift ?? "—"}</TableCell>
                  <TableCell>{employee.allocation_work_center ?? "—"}</TableCell>
                  <TableCell>{employee.allocation_position ?? "—"}</TableCell>
                  <TableCell>{employee.allocation_leader ?? "—"}</TableCell>
                  <TableCell>{employee.allocation_supervisor ?? "—"}</TableCell>
                  {canEdit || (!restricted && canManageDismissalPlan) ? (
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        {!restricted && canManageDismissalPlan ? (
                          <EmployeeDismissalPlanDialog
                            employeeId={employee.id}
                            employeeName={employee.name}
                            admissionDate={employee.admission_date}
                            status={employee.status}
                            plan={plan}
                            today={today}
                            canManage
                          />
                        ) : null}
                        {canEdit ? (
                          <Button size="sm" variant="outline" asChild>
                            <Link href={`/rh/funcionarios/${employee.id}/editar`}><Pencil className="h-3.5 w-3.5" aria-hidden />Editar</Link>
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
            {pageRows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columnCount} className="py-8 text-center text-muted-foreground">
                  Nenhum funcionário encontrado para os filtros informados.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </ListScroll>
      <ListFooter className="flex items-center justify-between">
        <span className="text-sm text-muted-foreground">Página {page} de {pageCount}</span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Anterior</Button>
          <Button variant="outline" size="sm" disabled={page >= pageCount} onClick={() => setPage((value) => value + 1)}>Próxima</Button>
        </div>
      </ListFooter>
    </section>
  );
}
