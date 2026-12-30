"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import { WorkforceRoleLevelBillingPricesManager } from "@/components/rh/WorkforceRoleLevelBillingPricesManager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveWorkforceRoleBillingPriceAction } from "@/lib/actions/workforce-allocation.actions";
import type {
  WorkforceAllocationRoleBillingPriceRow,
  WorkforceAllocationSubworkRow,
} from "@/lib/types/database";
import {
  groupWorkforceRolesByCargo,
  type WorkforceAllocationAssignment,
  type WorkforceAllocationRole,
} from "@/lib/types/workforce-allocation";
import { toNumber } from "@/lib/utils/formatting";
import {
  calculateWorkforceHourlySalesScenarios,
  DEFAULT_WORKFORCE_BILLING_MARKUP_PERCENT,
  resolveEffectiveWorkforceBillingPrice,
  workforceRoleSubworkCostKey,
  type WorkforceRoleSubworkCostSuggestion,
} from "@/lib/workforce-billing-prices";
import { formatCurrency, roundMoney, todayIso } from "@/lib/workforce-costs";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

type SalesScenario = {
  costPerHour: number;
  suggestedRate: number | null;
};

type SalesCell = {
  key: string;
  role: WorkforceAllocationRole;
  cost: WorkforceRoleSubworkCostSuggestion | undefined;
  effectivePrice: WorkforceAllocationRoleBillingPriceRow | null;
  savedRate: number | null;
  scenarios: {
    hours160: SalesScenario;
    hours180: SalesScenario;
  } | null;
  suggestedActive: number | null;
  baselineActive: string;
};

function editableNumber(value: number): string {
  return value.toFixed(2).replace(".", ",");
}

function parseMarkup(value: string): number | null {
  const parsed = toNumber(value);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

function suggestedForHours(
  cell: SalesCell,
  hours: 160 | 180,
): number | null {
  return cell.scenarios?.[hours === 160 ? "hours160" : "hours180"].suggestedRate ?? null;
}

export function WorkforceHourlySalesManager({
  workId,
  subworks,
  roles,
  prices,
  costSuggestions,
  hoursPerMonth,
  assignments,
  canManage,
}: {
  workId: string;
  subworks: WorkforceAllocationSubworkRow[];
  roles: WorkforceAllocationRole[];
  prices: WorkforceAllocationRoleBillingPriceRow[];
  costSuggestions: Record<string, WorkforceRoleSubworkCostSuggestion>;
  hoursPerMonth: number;
  assignments: WorkforceAllocationAssignment[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [markupDraft, setMarkupDraft] = useState(() =>
    editableNumber(DEFAULT_WORKFORCE_BILLING_MARKUP_PERCENT),
  );
  const [subworkChoice, setSubworkChoice] = useState("");
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const referenceDate = useMemo(() => todayIso(), []);

  const activeSubworks = useMemo(
    () => subworks.filter((subwork) => subwork.work_id === workId && subwork.active),
    [subworks, workId],
  );
  const selectedSubwork =
    activeSubworks.find((subwork) => subwork.id === subworkChoice) ?? activeSubworks[0];

  const markupPercent = parseMarkup(markupDraft);
  const activeScenario: 160 | 180 = hoursPerMonth >= 170 ? 180 : 160;
  const configuredHours = activeScenario;
  const markupLabel =
    markupPercent === null
      ? "—"
      : `${markupPercent.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;

  const workRoles = useMemo(
    () =>
      roles.filter(
        (role) =>
          role.work_id === workId &&
          role.active &&
          Boolean(selectedSubwork) &&
          (role.subwork_id === null || role.subwork_id === selectedSubwork?.id),
      ),
    [roles, selectedSubwork, workId],
  );
  const groups = useMemo(() => groupWorkforceRolesByCargo(workRoles), [workRoles]);

  const groupRows = useMemo(
    () =>
      groups.map((group) => ({
        group,
        cells: group.roles.map((role): SalesCell => {
          const key = workforceRoleSubworkCostKey(role.id, selectedSubwork?.id ?? "");
          const cost = selectedSubwork
            ? costSuggestions[workforceRoleSubworkCostKey(role.id, selectedSubwork.id)]
            : undefined;
          const effectivePrice = selectedSubwork
            ? resolveEffectiveWorkforceBillingPrice({
                roleIds: [role.id],
                subworkId: selectedSubwork.id,
                prices,
                referenceDate,
              })
            : null;
          const savedRate = effectivePrice
            ? roundMoney(Number(effectivePrice.hourly_rate))
            : null;
          const scenarios = cost
            ? calculateWorkforceHourlySalesScenarios(
                cost.monthlyCost,
                markupPercent ?? Number.NaN,
              )
            : null;
          const suggestedActive =
            scenarios?.[activeScenario === 160 ? "hours160" : "hours180"].suggestedRate ?? null;
          const baselineActive =
            savedRate !== null
              ? editableNumber(savedRate)
              : suggestedActive !== null
                ? editableNumber(suggestedActive)
                : "";
          return {
            key,
            role,
            cost,
            effectivePrice,
            savedRate,
            scenarios,
            suggestedActive,
            baselineActive,
          };
        }),
      })),
    [
      activeScenario,
      costSuggestions,
      groups,
      markupPercent,
      prices,
      referenceDate,
      selectedSubwork,
    ],
  );

  const visibleCells = useMemo(
    () => groupRows.flatMap((row) => row.cells),
    [groupRows],
  );

  const savePreparation = useMemo(() => {
    const tasks: {
      key: string;
      cell: SalesCell;
      hourlyRate: number;
    }[] = [];
    let hasInvalid = false;

    for (const cell of visibleCells) {
      const hasOverride = Object.prototype.hasOwnProperty.call(overrides, cell.key);
      const value = hasOverride ? overrides[cell.key] ?? "" : cell.baselineActive;
      const needsSave =
        (cell.effectivePrice && hasOverride) ||
        (!cell.effectivePrice && (hasOverride || cell.suggestedActive !== null));

      if (!needsSave) continue;
      const parsed = toNumber(value);
      if (parsed === null || parsed < 0) {
        hasInvalid = true;
        continue;
      }
      tasks.push({ key: cell.key, cell, hourlyRate: parsed });
    }

    return { tasks, hasInvalid };
  }, [overrides, visibleCells]);

  const savedCount = visibleCells.filter((cell) => cell.effectivePrice).length;
  const incompleteEpi = visibleCells.some((cell) => cell.cost?.epiIncomplete);

  function changeOverride(key: string, value: string) {
    setOverrides((current) => ({ ...current, [key]: value }));
  }

  function savePrices() {
    if (!selectedSubwork || savePreparation.tasks.length === 0) return;
    startTransition(async () => {
      const savedKeys: string[] = [];
      let succeeded = 0;
      let firstError = "";

      for (const task of savePreparation.tasks) {
        const effective = task.cell.effectivePrice;
        const result = await saveWorkforceRoleBillingPriceAction({
          id: effective?.id ?? null,
          roleId: task.cell.role.id,
          subworkId: selectedSubwork.id,
          hourlyRate: task.hourlyRate,
          validFrom: effective?.valid_from ?? todayIso(),
          validTo: effective?.valid_to ?? null,
          active: true,
        });
        if (result.success) {
          succeeded += 1;
          savedKeys.push(task.key);
        } else if (!firstError) {
          firstError = `${task.cell.role.name} — nível ${task.cell.role.level}: ${result.message}`;
        }
      }

      if (savedKeys.length > 0) {
        setOverrides((current) => {
          const next = { ...current };
          for (const key of savedKeys) delete next[key];
          return next;
        });
        router.refresh();
      }

      const failed = savePreparation.tasks.length - succeeded;
      if (failed > 0) {
        toast.error(
          failed === 1
            ? firstError || "Não foi possível salvar um preço."
            : `${failed} preços não foram salvos. ${firstError}`,
        );
      }
      if (succeeded > 0) {
        toast.success(
          succeeded === 1
            ? "Preço de venda por hora atualizado."
            : `${succeeded} preços de venda por hora atualizados.`,
        );
      }
    });
  }

  function renderCostRow(
    cells: SalesCell[],
    label: string,
    valueFor: (cell: SalesCell) => number | null,
    options?: { emphasis?: boolean; suffix?: string },
  ) {
    return (
      <tr>
        <th scope="row" className="sticky left-0 bg-card px-3 py-2 text-left font-normal text-muted-foreground">
          {label}
        </th>
        {cells.map((cell) => {
          const value = valueFor(cell);
          return (
            <td
              key={`${cell.key}:${label}`}
              className={`px-3 py-2 text-right tabular-nums ${
                options?.emphasis ? "font-semibold" : ""
              }`}
            >
              {value === null
                ? "—"
                : `${formatCurrency(value)}${options?.suffix ?? ""}`}
            </td>
          );
        })}
      </tr>
    );
  }

  function renderSaleRow(cells: SalesCell[], hours: 160 | 180) {
    const isActiveScenario = activeScenario === hours;
    return (
      <tr className={isActiveScenario ? "bg-muted/20" : undefined}>
        <th scope="row" className="sticky left-0 bg-card px-3 py-2 text-left font-normal text-muted-foreground">
          {isActiveScenario
            ? `Valor de venda — ${hours} h (editável)`
            : `Valor de venda — ${hours} h (referência)`}
        </th>
        {cells.map((cell) => {
          const suggested = suggestedForHours(cell, hours);
          if (!isActiveScenario) {
            return (
              <td key={`${cell.key}:sale:${hours}`} className="px-3 py-2 text-right tabular-nums">
                {suggested === null ? "—" : `${formatCurrency(suggested)}/h`}
              </td>
            );
          }

          const hasOverride = Object.prototype.hasOwnProperty.call(overrides, cell.key);
          const value = hasOverride ? overrides[cell.key] ?? "" : cell.baselineActive;
          const parsedValue = toNumber(value);
          const invalid =
            hasOverride && (parsedValue === null || parsedValue < 0);
          const statusLabel = hasOverride
            ? invalid
              ? "Valor inválido"
              : "Alterado"
            : cell.effectivePrice
              ? "Salvo"
              : suggested !== null
                ? "Sugestão"
                : "Manual";

          return (
            <td key={`${cell.key}:sale:${hours}`} className="px-2 py-2 text-right align-top">
              {canManage ? (
                <>
                  <Input
                    aria-label={`Valor de venda por hora de ${hours} horas para ${cell.role.name}, nível ${cell.role.level}, em ${selectedSubwork?.name ?? "sub-obra"}`}
                    aria-invalid={invalid}
                    inputMode="decimal"
                    value={value}
                    placeholder="0,00"
                    disabled={pending}
                    onChange={(event) => changeOverride(cell.key, event.target.value)}
                    className={`ml-auto h-8 w-24 text-right tabular-nums ${
                      invalid ? "border-destructive" : ""
                    }`}
                  />
                  <span
                    className={`mt-1 block text-[11px] ${
                      invalid ? "text-destructive" : "text-muted-foreground"
                    }`}
                  >
                    {statusLabel}
                  </span>
                </>
              ) : (
                <span className="font-medium">
                  {parsedValue === null || parsedValue < 0
                    ? "—"
                    : `${formatCurrency(parsedValue)}/h`}
                </span>
              )}
            </td>
          );
        })}
      </tr>
    );
  }

  return (
    <div className="space-y-4">
      <section className="space-y-4 rounded-lg border bg-card p-4">
        <div className="space-y-1">
          <h2 className="font-semibold">Valores de venda por hora</h2>
          <p className="text-sm text-muted-foreground">
            Custos, custo por hora e preços de venda por cargo, nível e sub-obra. Os campos de
            venda vêm preenchidos com o preço salvo ou com a sugestão calculada pelo markup.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[14rem_minmax(0,1fr)_auto] lg:items-start">
          <div className="space-y-1.5">
            <Label htmlFor="workforce-sales-markup">Markup sobre o custo (%)</Label>
            <div className="relative">
              <Input
                id="workforce-sales-markup"
                inputMode="decimal"
                value={markupDraft}
                onChange={(event) => setMarkupDraft(event.target.value)}
                onBlur={() => {
                  const parsed = parseMarkup(markupDraft);
                  if (parsed !== null) setMarkupDraft(editableNumber(parsed));
                }}
                aria-invalid={markupPercent === null}
                aria-describedby="workforce-sales-markup-help"
                className="pr-8"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                %
              </span>
            </div>
            <p id="workforce-sales-markup-help" className="text-xs text-muted-foreground">
              Inicialmente 11,11%. As sugestões são recalculadas sem sobrescrever valores já
              ajustados manualmente.
            </p>
            {markupPercent === null ? (
              <p role="alert" className="text-xs text-destructive">
                Informe um markup válido, maior ou igual a zero.
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="workforce-sales-subwork">Sub-obra</Label>
            <select
              id="workforce-sales-subwork"
              className={selectClass}
              value={selectedSubwork?.id ?? ""}
              onChange={(event) => setSubworkChoice(event.target.value)}
              disabled={pending || activeSubworks.length === 0}
            >
              {activeSubworks.length === 0 ? (
                <option value="">Nenhuma sub-obra ativa</option>
              ) : (
                activeSubworks.map((subwork) => (
                  <option key={subwork.id} value={subwork.id}>
                    {subwork.name}
                  </option>
                ))
              )}
            </select>
            <p className="text-xs text-muted-foreground">
              Jornada configurada para salvar preços: {configuredHours} h. A outra jornada é
              exibida apenas como referência.
            </p>
          </div>

          {canManage ? (
            <div className="flex flex-col items-stretch gap-1.5 lg:items-end lg:pt-6">
              <Button
                type="button"
                onClick={savePrices}
                disabled={
                  pending ||
                  !selectedSubwork ||
                  savePreparation.tasks.length === 0 ||
                  savePreparation.hasInvalid
                }
              >
                {pending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Save className="h-4 w-4" aria-hidden />
                )}
                {savePreparation.tasks.length > 0
                  ? `Salvar ${savePreparation.tasks.length} preço(s)`
                  : "Salvar preços"}
              </Button>
              <p className="text-xs text-muted-foreground lg:text-right">
                {savedCount} preço(s) salvo(s) nesta sub-obra.
              </p>
            </div>
          ) : null}
        </div>

        {savePreparation.hasInvalid ? (
          <p role="alert" className="text-sm text-destructive">
            Corrija os valores de venda inválidos antes de salvar.
          </p>
        ) : null}

        {!selectedSubwork ? (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            Cadastre uma sub-obra ativa para esta obra para calcular os valores por hora.
          </p>
        ) : groupRows.length === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            Nenhum cargo ativo compatível com esta sub-obra.
          </p>
        ) : (
          <>
            {incompleteEpi ? (
              <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                Há EPIs sem valor estimado ou sem permissão de consulta; o custo desses cargos pode
                estar incompleto.
              </p>
            ) : null}
            {!canManage ? (
              <p className="text-xs text-muted-foreground">
                Você pode consultar os valores, mas não tem permissão para alterar preços.
              </p>
            ) : null}

            <div className="space-y-4">
              {groupRows.map(({ group, cells }) => (
                <div key={group.key} className="overflow-x-auto rounded-lg border">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b bg-muted/40 px-3 py-2">
                    <h3 className="text-sm font-semibold">{group.name}</h3>
                    <span className="text-xs text-muted-foreground">
                      {selectedSubwork.name} · markup {markupLabel} · venda em {activeScenario} h
                    </span>
                  </div>
                  <table className="w-full min-w-[900px] text-sm">
                    <thead className="border-b bg-muted/20 text-left">
                      <tr>
                        <th className="sticky left-0 bg-muted/20 px-3 py-2 font-medium">
                          Composição
                        </th>
                        {cells.map((cell) => (
                          <th
                            key={cell.role.id}
                            className="min-w-[7.5rem] px-3 py-2 text-right font-medium"
                          >
                            Nível {cell.role.level}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {renderCostRow(cells, "Salário", (cell) => cell.cost?.baseSalary ?? null)}
                      {renderCostRow(cells, "Encargos", (cell) => cell.cost?.charges ?? null)}
                      {renderCostRow(cells, "Benefícios", (cell) => cell.cost?.benefits ?? null)}
                      {renderCostRow(cells, "EPIs", (cell) => cell.cost?.epiCost ?? null)}
                      {cells.some((cell) => (cell.cost?.otherExpenses ?? 0) > 0)
                        ? renderCostRow(
                            cells,
                            "Outras despesas",
                            (cell) => cell.cost?.otherExpenses ?? null,
                          )
                        : null}
                      {renderCostRow(cells, "Total mensal", (cell) => cell.cost?.monthlyCost ?? null, {
                        emphasis: true,
                      })}
                      {renderCostRow(
                        cells,
                        "Custo por hora — 160 h",
                        (cell) => cell.scenarios?.hours160.costPerHour ?? null,
                        { suffix: "/h" },
                      )}
                      {renderCostRow(
                        cells,
                        "Custo por hora — 180 h",
                        (cell) => cell.scenarios?.hours180.costPerHour ?? null,
                        { suffix: "/h" },
                      )}
                      {renderSaleRow(cells, 160)}
                      {renderSaleRow(cells, 180)}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>

            <p className="text-xs text-muted-foreground">
              A composição usa salário, encargos, benefícios e EPIs calculados pelo sistema. O
              rateio de despesas gerais não é somado a este custo por hora.
            </p>

            {groupRows.every(({ cells }) => cells.every((cell) => !cell.cost)) ? (
              <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                Não há custo calculado para estes cargos. Verifique salário, tabelas de custo,
                EPIs e permissões, ou informe os valores de venda manualmente.
              </p>
            ) : null}
          </>
        )}
      </section>

      <WorkforceRoleLevelBillingPricesManager
        workId={workId}
        subworks={subworks}
        roles={roles}
        prices={prices}
        costSuggestions={costSuggestions}
        hoursPerMonth={configuredHours}
        assignments={assignments}
        canManage={canManage}
        markupPercent={markupPercent ?? DEFAULT_WORKFORCE_BILLING_MARKUP_PERCENT}
      />
    </div>
  );
}
