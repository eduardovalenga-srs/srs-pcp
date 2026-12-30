"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Plus, Power, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  deleteWorkforceRoleBillingPriceAction,
  saveWorkforceRoleBillingPriceAction,
  setWorkforceRoleBillingPriceActiveAction,
} from "@/lib/actions/workforce-allocation.actions";
import type {
  WorkforceAllocationRoleBillingPriceRow,
  WorkforceAllocationSubworkRow,
} from "@/lib/types/database";
import {
  groupWorkforceRolesByCargo,
  workforceRoleGroupKey,
  type WorkforceAllocationAssignment,
  type WorkforceAllocationRole,
} from "@/lib/types/workforce-allocation";
import {
  calculateProjectedMonthlyBilling,
  calculateSuggestedWorkforceBillingRate,
  countAllocatedEmployeesForWorkforceRoleGroup,
  DEFAULT_WORKFORCE_BILLING_MARKUP_PERCENT,
  getWorkforceBillingPriceStatus,
  isWorkforceBillingPriceEffective,
  WORKFORCE_BILLING_PRICE_STATUS_LABEL,
  workforceRoleSubworkCostKey,
  type WorkforceBillingPriceStatus,
  type WorkforceRoleSubworkCostSuggestion,
} from "@/lib/workforce-billing-prices";
import { formatCurrency, roundMoney, todayIso } from "@/lib/workforce-costs";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

const STATUS_BADGE_VARIANT: Record<WorkforceBillingPriceStatus, BadgeProps["variant"]> = {
  VIGENTE: "success",
  FUTURO: "warning",
  EXPIRADO: "muted",
  INATIVO: "outline",
};

type PriceDraft = {
  id: string | null;
  roleId: string;
  subworkId: string;
  hourlyRate: string;
  validFrom: string;
  validTo: string;
  active: boolean;
};

function formatDate(value: string | null): string {
  if (!value) return "em aberto";
  const [year, month, day] = value.split("-");
  return year && month && day ? `${day}/${month}/${year}` : value;
}

export function WorkforceRoleLevelBillingPricesManager({
  workId,
  subworks,
  roles,
  prices,
  hoursPerMonth,
  assignments,
  costSuggestions,
  canManage,
  markupPercentByGroupKey = {},
}: {
  workId: string;
  subworks: WorkforceAllocationSubworkRow[];
  roles: WorkforceAllocationRole[];
  prices: WorkforceAllocationRoleBillingPriceRow[];
  hoursPerMonth: number;
  assignments: WorkforceAllocationAssignment[];
  costSuggestions: Record<string, WorkforceRoleSubworkCostSuggestion>;
  canManage: boolean;
  markupPercentByGroupKey?: Readonly<Record<string, number>>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<PriceDraft | null>(null);
  const [error, setError] = useState("");
  const referenceDate = useMemo(() => todayIso(), []);

  const workSubworks = useMemo(
    () => subworks.filter((subwork) => subwork.work_id === workId),
    [subworks, workId],
  );
  const workRoles = useMemo(
    () => roles.filter((role) => role.work_id === workId),
    [roles, workId],
  );
  const workRoleGroups = useMemo(
    () => groupWorkforceRolesByCargo(workRoles),
    [workRoles],
  );
  const groupByKey = useMemo(
    () => new Map(workRoleGroups.map((group) => [group.key, group])),
    [workRoleGroups],
  );
  const roleById = useMemo(
    () => new Map(workRoles.map((role) => [role.id, role])),
    [workRoles],
  );
  const subworkById = useMemo(
    () => new Map(workSubworks.map((subwork) => [subwork.id, subwork])),
    [workSubworks],
  );
  const costSuggestionByKey = useMemo(
    () => new Map(Object.entries(costSuggestions)),
    [costSuggestions],
  );
  const workPrices = useMemo(
    () => prices.filter((price) => price.work_id === workId),
    [prices, workId],
  );
  const sortedPrices = useMemo(
    () =>
      [...workPrices].sort((left, right) => {
        const leftRole = roleById.get(left.role_id);
        const rightRole = roleById.get(right.role_id);
        const leftGroupKey = leftRole ? workforceRoleGroupKey(leftRole) : "";
        const rightGroupKey = rightRole ? workforceRoleGroupKey(rightRole) : "";
        return (
          leftGroupKey.localeCompare(rightGroupKey, "pt-BR") ||
          (leftRole?.level ?? "").localeCompare(rightRole?.level ?? "", "pt-BR") ||
          (subworkById.get(left.subwork_id)?.name ?? "").localeCompare(
            subworkById.get(right.subwork_id)?.name ?? "",
            "pt-BR",
          ) ||
          right.valid_from.localeCompare(left.valid_from) ||
          right.id.localeCompare(left.id)
        );
      }),
    [roleById, subworkById, workPrices],
  );

  const projectionRows = useMemo(
    () =>
      workPrices
        .filter((price) => isWorkforceBillingPriceEffective(price, referenceDate))
        .flatMap((price) => {
          const role = roleById.get(price.role_id);
          const group = role ? groupByKey.get(workforceRoleGroupKey(role)) : undefined;
          if (!role || !group) return [];
          const employeeCount = countAllocatedEmployeesForWorkforceRoleGroup({
            roleIds: [role.id],
            subworkId: price.subwork_id,
            assignments,
          });
          return [{
            price,
            role,
            group,
            subworkName: subworkById.get(price.subwork_id)?.name ?? "Sub-obra",
            employeeCount,
            projectedMonthly: calculateProjectedMonthlyBilling({
              hourlyRate: price.hourly_rate,
              hoursPerMonth,
              employeeCount,
            }),
          }];
        })
        .sort(
          (left, right) =>
            left.group.name.localeCompare(right.group.name, "pt-BR") ||
            left.role.level.localeCompare(right.role.level, "pt-BR") ||
            left.subworkName.localeCompare(right.subworkName, "pt-BR"),
        ),
    [
      assignments,
      groupByKey,
      hoursPerMonth,
      referenceDate,
      roleById,
      subworkById,
      workPrices,
    ],
  );
  const totalProjected = useMemo(
    () => roundMoney(projectionRows.reduce((sum, row) => sum + row.projectedMonthly, 0)),
    [projectionRows],
  );

  function eligibleSubworks(roleId: string, selectedSubworkId = ""): WorkforceAllocationSubworkRow[] {
    const role = roleById.get(roleId);
    if (!role) return [];
    return workSubworks.filter(
      (subwork) =>
        (subwork.active || subwork.id === selectedSubworkId) &&
        (!role.subwork_id || role.subwork_id === subwork.id),
    );
  }

  function markupForRole(roleId: string | null | undefined): number {
    const role = roleId ? roleById.get(roleId) : undefined;
    if (!role) return DEFAULT_WORKFORCE_BILLING_MARKUP_PERCENT;
    const candidate = markupPercentByGroupKey[workforceRoleGroupKey(role)];
    return typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 0
      ? candidate
      : DEFAULT_WORKFORCE_BILLING_MARKUP_PERCENT;
  }

  function markupLabelForRole(roleId: string | null | undefined): string {
    return markupForRole(roleId).toLocaleString("pt-BR", {
      maximumFractionDigits: 2,
    });
  }

  function suggestedRate(roleId: string, subworkId: string): number | null {
    const cost = costSuggestionByKey.get(workforceRoleSubworkCostKey(roleId, subworkId));
    return cost
      ? calculateSuggestedWorkforceBillingRate(cost.hourlyCost, markupForRole(roleId))
      : null;
  }

  function openCreate(groupKey?: string) {
    const group = groupKey ? groupByKey.get(groupKey) : workRoleGroups[0];
    if (!group) return;
    const role = group.roles.find((entry) => entry.active) ?? group.roles[0];
    const eligible = eligibleSubworks(role.id);
    const subworkId = eligible[0]?.id ?? "";
    const rate = suggestedRate(role.id, subworkId);
    setError("");
    setDraft({
      id: null,
      roleId: role.id,
      subworkId,
      hourlyRate: rate === null ? "" : rate.toFixed(2),
      validFrom: todayIso(),
      validTo: "",
      active: true,
    });
  }

  function openEdit(price: WorkforceAllocationRoleBillingPriceRow) {
    if (!roleById.has(price.role_id)) {
      toast.error("O nível deste preço não está mais disponível.");
      return;
    }
    setError("");
    setDraft({
      id: price.id,
      roleId: price.role_id,
      subworkId: price.subwork_id,
      hourlyRate: String(price.hourly_rate),
      validFrom: price.valid_from,
      validTo: price.valid_to ?? "",
      active: price.active,
    });
  }

  function savePrice(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    setError("");
    startTransition(async () => {
      const result = await saveWorkforceRoleBillingPriceAction({
        id: draft.id,
        roleId: draft.roleId,
        subworkId: draft.subworkId,
        hourlyRate: draft.hourlyRate,
        validFrom: draft.validFrom,
        validTo: draft.validTo || null,
        active: draft.active,
      });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      setDraft(null);
      toast.success(result.message);
      router.refresh();
    });
  }

  function togglePriceActive(price: WorkforceAllocationRoleBillingPriceRow) {
    startTransition(async () => {
      const result = await setWorkforceRoleBillingPriceActiveAction({
        id: price.id,
        active: !price.active,
      });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  function removePrice(price: WorkforceAllocationRoleBillingPriceRow) {
    if (
      pending ||
      !window.confirm("Excluir este preço por nível? Esta ação não pode ser desfeita.")
    ) {
      return;
    }
    startTransition(async () => {
      const result = await deleteWorkforceRoleBillingPriceAction({ id: price.id });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      if (draft?.id === price.id) setDraft(null);
      toast.success(result.message);
      router.refresh();
    });
  }

  const choices = draft ? eligibleSubworks(draft.roleId, draft.subworkId) : [];
  const selectedCost = draft
    ? costSuggestionByKey.get(workforceRoleSubworkCostKey(draft.roleId, draft.subworkId))
    : undefined;
  const selectedSuggestedRate = draft ? suggestedRate(draft.roleId, draft.subworkId) : null;
  const selectedMarkupLabel = draft ? markupLabelForRole(draft.roleId) : null;
  const canCreate = workRoleGroups.some((group) =>
    group.roles.some((role) => eligibleSubworks(role.id).length > 0),
  );

  return (
    <section className="space-y-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl space-y-1">
          <h2 className="font-semibold">Preços cadastrados e projeção mensal</h2>
          <p className="text-sm text-muted-foreground">
            Gerencie vigências e status dos preços. A sugestão é o custo-hora do nível na sub-obra
            acrescido do markup definido para o cargo na tabela de venda. Os EPIs considerados
            pertencem à lista global do cargo.
          </p>
        </div>
        {canManage ? (
          <Button type="button" size="sm" onClick={() => openCreate()} disabled={pending || !canCreate}>
            <Plus className="h-4 w-4" aria-hidden />
            Novo preço
          </Button>
        ) : null}
      </div>

      {!canCreate ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          Cadastre um cargo e uma sub-obra ativa para configurar preços.
        </p>
      ) : sortedPrices.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          Nenhum preço de venda cadastrado para esta obra.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[1000px] text-sm">
            <thead className="border-b bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Cargo</th>
                <th className="px-3 py-2 font-medium">Nível</th>
                <th className="px-3 py-2 font-medium">Sub-obra</th>
                <th className="px-3 py-2 text-right font-medium">Preço/hora</th>
                <th className="px-3 py-2 font-medium">Vigência</th>
                <th className="px-3 py-2 font-medium">Status</th>
                {canManage ? <th className="px-3 py-2 text-right font-medium">Ações</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y">
              {sortedPrices.map((price) => {
                const role = roleById.get(price.role_id);
                const group = role ? groupByKey.get(workforceRoleGroupKey(role)) : undefined;
                const status = getWorkforceBillingPriceStatus(price, referenceDate);
                return (
                  <tr key={price.id}>
                    <td className="px-3 py-2 font-medium">{group?.name ?? role?.name ?? "Cargo"}</td>
                    <td className="px-3 py-2">{role?.level ?? "—"}</td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {subworkById.get(price.subwork_id)?.name ?? "Sub-obra"}
                    </td>
                    <td className="px-3 py-2 text-right font-medium">
                      {formatCurrency(Number(price.hourly_rate))}/h
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {formatDate(price.valid_from)} a {formatDate(price.valid_to)}
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant={STATUS_BADGE_VARIANT[status]}>
                        {WORKFORCE_BILLING_PRICE_STATUS_LABEL[status]}
                      </Badge>
                    </td>
                    {canManage ? (
                      <td className="px-3 py-2">
                        <div className="flex justify-end gap-1">
                          <Button type="button" size="sm" variant="ghost" onClick={() => openEdit(price)} aria-label="Editar preço">
                            <Pencil className="h-4 w-4" aria-hidden />
                          </Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => togglePriceActive(price)} aria-label={price.active ? "Inativar preço" : "Reativar preço"}>
                            <Power className="h-4 w-4" aria-hidden />
                          </Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => removePrice(price)} aria-label="Excluir preço">
                            <Trash2 className="h-4 w-4" aria-hidden />
                          </Button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="space-y-3 border-t pt-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <h3 className="font-semibold">Projeção mensal de faturamento</h3>
            <p className="text-xs text-muted-foreground">
              Preço/hora × {hoursPerMonth} horas × funcionários alocados naquele nível da sub-obra.
            </p>
          </div>
          <div className="text-right">
            <div className="text-xs text-muted-foreground">Total estimado</div>
            <div className="text-lg font-semibold">{formatCurrency(totalProjected)}</div>
          </div>
        </div>
        {projectionRows.length === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            Nenhum preço vigente na data de referência ({formatDate(referenceDate)}).
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="border-b bg-muted/40 text-left">
                <tr>
                  <th className="px-3 py-2 font-medium">Cargo</th>
                  <th className="px-3 py-2 font-medium">Nível</th>
                  <th className="px-3 py-2 font-medium">Sub-obra</th>
                  <th className="px-3 py-2 text-right font-medium">Preço/hora</th>
                  <th className="px-3 py-2 text-right font-medium">Funcionários</th>
                  <th className="px-3 py-2 text-right font-medium">Faturamento mensal</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {projectionRows.map((row) => (
                  <tr key={row.price.id}>
                    <td className="px-3 py-2 font-medium">{row.group.name}</td>
                    <td className="px-3 py-2">{row.role.level}</td>
                    <td className="px-3 py-2">{row.subworkName}</td>
                    <td className="px-3 py-2 text-right">{formatCurrency(Number(row.price.hourly_rate))}/h</td>
                    <td className="px-3 py-2 text-right">{row.employeeCount}</td>
                    <td className="px-3 py-2 text-right font-medium">{formatCurrency(row.projectedMonthly)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Dialog open={draft !== null} onOpenChange={(open) => !open && !pending && setDraft(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Editar preço por nível" : "Novo preço por nível"}</DialogTitle>
            <DialogDescription>
              O preço inicial é sugerido como custo-hora acrescido do markup do cargo
              {selectedMarkupLabel ? ` (${selectedMarkupLabel}%)` : ""}. O valor pode ser editado
              antes de salvar.
            </DialogDescription>
          </DialogHeader>
          {draft ? (
            <form onSubmit={savePrice} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="workforce-billing-role">Cargo e nível</Label>
                <select
                  id="workforce-billing-role"
                  className={selectClass}
                  value={draft.roleId}
                  disabled={pending || Boolean(draft.id)}
                  onChange={(event) => {
                    const role = roleById.get(event.target.value);
                    if (!role) return;
                    const eligible = eligibleSubworks(role.id);
                    const subworkId = eligible[0]?.id ?? "";
                    const rate = suggestedRate(role.id, subworkId);
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            roleId: role.id,
                            subworkId,
                            hourlyRate: rate === null ? "" : rate.toFixed(2),
                          }
                        : current,
                    );
                  }}
                  required
                >
                  {workRoleGroups.flatMap((group) =>
                    group.roles.map((role) => (
                      <option key={role.id} value={role.id} disabled={!role.active}>
                        {group.name} — {role.level}{role.active ? "" : " (inativo)"}
                      </option>
                    )),
                  )}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="workforce-billing-subwork">Sub-obra</Label>
                <select
                  id="workforce-billing-subwork"
                  className={selectClass}
                  value={draft.subworkId}
                  disabled={pending || Boolean(draft.id)}
                  onChange={(event) => {
                    const subworkId = event.target.value;
                    const rate = suggestedRate(draft.roleId, subworkId);
                    setDraft((current) =>
                      current
                        ? { ...current, subworkId, hourlyRate: rate === null ? "" : rate.toFixed(2) }
                        : current,
                    );
                  }}
                  required
                >
                  {choices.map((subwork) => <option key={subwork.id} value={subwork.id}>{subwork.name}</option>)}
                </select>
              </div>
              <div className="rounded-md border bg-muted/20 p-3 text-sm">
                {selectedCost ? (
                  <div className="grid gap-2 sm:grid-cols-3">
                    <div><div className="text-xs text-muted-foreground">Custo mensal</div><div className="font-medium">{formatCurrency(selectedCost.monthlyCost)}</div></div>
                    <div><div className="text-xs text-muted-foreground">Custo por hora ({selectedCost.hoursPerMonth}h)</div><div className="font-medium">{formatCurrency(selectedCost.hourlyCost)}/h</div></div>
                    <div><div className="text-xs text-muted-foreground">Sugestão +{selectedMarkupLabel ?? "—"}%</div><div className="font-medium">{selectedSuggestedRate === null ? "—" : `${formatCurrency(selectedSuggestedRate)}/h`}</div></div>
                    {selectedCost.epiIncomplete ? (
                      <p className="text-xs text-amber-700 dark:text-amber-300 sm:col-span-3">
                        {selectedCost.epiDataAvailable
                          ? "Há EPI global do cargo sem valor estimado; esse custo não está completo."
                          : "Sem permissão para consultar os EPIs globais; o custo sugerido não inclui EPIs."}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Não foi possível calcular a sugestão. Verifique salário, tabelas e permissões de custo.
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="workforce-billing-rate">Preço de venda por hora (R$)</Label>
                <Input
                  id="workforce-billing-rate"
                  type="number"
                  min="0"
                  step="0.01"
                  value={draft.hourlyRate}
                  onChange={(event) => setDraft((current) => current ? { ...current, hourlyRate: event.target.value } : current)}
                  required
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="workforce-billing-valid-from">Vigência inicial</Label>
                  <Input id="workforce-billing-valid-from" type="date" value={draft.validFrom} onChange={(event) => setDraft((current) => current ? { ...current, validFrom: event.target.value } : current)} required />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="workforce-billing-valid-to">Vigência final (opcional)</Label>
                  <Input id="workforce-billing-valid-to" type="date" value={draft.validTo} onChange={(event) => setDraft((current) => current ? { ...current, validTo: event.target.value } : current)} />
                </div>
              </div>
              {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDraft(null)} disabled={pending}>Cancelar</Button>
                <Button type="submit" disabled={pending || !draft.hourlyRate || !draft.roleId || !draft.subworkId}>
                  {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  Salvar preço
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
