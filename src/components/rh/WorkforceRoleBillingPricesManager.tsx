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
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
} from "@/lib/types/database";
import {
  groupWorkforceRolesByCargo,
  workforceRoleGroupKey,
  type WorkforceAllocationAssignment,
  type WorkforceAllocationRole,
  type WorkforceRoleGroup,
} from "@/lib/types/workforce-allocation";
import {
  calculateProjectedMonthlyBilling,
  countAllocatedEmployeesForWorkforceRoleGroup,
  getWorkforceBillingPriceStatus,
  isWorkforceBillingPriceEffective,
  WORKFORCE_BILLING_PRICE_STATUS_LABEL,
  type WorkforceBillingPriceStatus,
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
  groupKey: string;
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

function groupFixedSubworkId(group: WorkforceRoleGroup<WorkforceAllocationRole>): string {
  return group.roles.find((role) => role.subwork_id)?.subwork_id ?? "";
}

export function WorkforceRoleBillingPricesManager({
  workId,
  subworks,
  roles,
  prices,
  hoursPerMonth,
  assignments,
  canManage,
}: {
  workId: string;
  subworks: WorkforceAllocationSubworkRow[];
  roles: WorkforceAllocationRoleRow[];
  prices: WorkforceAllocationRoleBillingPriceRow[];
  hoursPerMonth: number;
  assignments: WorkforceAllocationAssignment[];
  canManage: boolean;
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
  const activeWorkSubworks = useMemo(
    () => workSubworks.filter((subwork) => subwork.active),
    [workSubworks],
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
          (leftGroupKey.localeCompare(rightGroupKey, "pt-BR") ||
            (subworkById.get(left.subwork_id)?.name ?? "").localeCompare(
              subworkById.get(right.subwork_id)?.name ?? "",
              "pt-BR",
            ) ||
            right.valid_from.localeCompare(left.valid_from) ||
            right.id.localeCompare(left.id))
        );
      }),
    [roleById, subworkById, workPrices],
  );

  const projectionRows = useMemo(() => {
    return workPrices
      .filter((price) => isWorkforceBillingPriceEffective(price, referenceDate))
      .map((price) => {
        const role = roleById.get(price.role_id);
        const groupKey = role ? workforceRoleGroupKey(role) : "";
        const group = groupByKey.get(groupKey);
        if (!group) return null;
        const roleIds = group.roles.map((entry) => entry.id);
        const employeeCount = countAllocatedEmployeesForWorkforceRoleGroup({
          roleIds,
          subworkId: price.subwork_id,
          assignments,
        });
        return {
          price,
          group,
          subworkName: subworkById.get(price.subwork_id)?.name ?? "Sub-obra",
          employeeCount,
          projectedMonthly: calculateProjectedMonthlyBilling({
            hourlyRate: price.hourly_rate,
            hoursPerMonth,
            employeeCount,
          }),
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .sort(
        (left, right) =>
          left.group.name.localeCompare(right.group.name, "pt-BR") ||
          left.subworkName.localeCompare(right.subworkName, "pt-BR"),
      );
  }, [
    assignments,
    groupByKey,
    hoursPerMonth,
    referenceDate,
    roleById,
    subworkById,
    workPrices,
  ]);
  const totalProjected = useMemo(
    () =>
      roundMoney(
        projectionRows.reduce((sum, row) => sum + row.projectedMonthly, 0),
      ),
    [projectionRows],
  );

  function subworkChoicesForGroup(groupKey: string): WorkforceAllocationSubworkRow[] {
    const group = groupByKey.get(groupKey);
    const fixedSubworkId = group ? groupFixedSubworkId(group) : "";
    return workSubworks.filter(
      (subwork) =>
        subwork.active ||
        subwork.id === fixedSubworkId ||
        subwork.id === draft?.subworkId,
    );
  }

  function openCreate(groupKey?: string) {
    const group = groupKey
      ? groupByKey.get(groupKey) ?? workRoleGroups[0]
      : workRoleGroups[0];
    if (!group) return;
    const fixedSubworkId = groupFixedSubworkId(group);
    const subworkId =
      fixedSubworkId ||
      activeWorkSubworks[0]?.id ||
      workSubworks[0]?.id ||
      "";
    setError("");
    setDraft({
      id: null,
      groupKey: group.key,
      subworkId,
      hourlyRate: "",
      validFrom: todayIso(),
      validTo: "",
      active: true,
    });
  }

  function openEdit(price: WorkforceAllocationRoleBillingPriceRow) {
    const role = roleById.get(price.role_id);
    const groupKey = role ? workforceRoleGroupKey(role) : "";
    if (!groupByKey.has(groupKey)) {
      toast.error("O cargo deste preço não está mais disponível.");
      return;
    }
    setError("");
    setDraft({
      id: price.id,
      groupKey,
      subworkId: price.subwork_id,
      hourlyRate: String(price.hourly_rate),
      validFrom: price.valid_from,
      validTo: price.valid_to ?? "",
      active: price.active,
    });
  }

  function closeDraft() {
    if (pending) return;
    setDraft(null);
    setError("");
  }

  function changeDraftGroup(nextGroupKey: string) {
    const group = groupByKey.get(nextGroupKey);
    if (!group) return;
    const fixedSubworkId = groupFixedSubworkId(group);
    setDraft((current) => {
      if (!current) return current;
      const currentSubworkStillValid = workSubworks.some(
        (subwork) => subwork.id === current.subworkId,
      );
      return {
        ...current,
        groupKey: nextGroupKey,
        subworkId:
          fixedSubworkId ||
          (currentSubworkStillValid
            ? current.subworkId
            : activeWorkSubworks[0]?.id ?? workSubworks[0]?.id ?? ""),
      };
    });
  }

  function savePrice(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const group = groupByKey.get(draft.groupKey);
    if (!group) {
      setError("Selecione um cargo válido.");
      return;
    }
    setError("");
    startTransition(async () => {
      const result = await saveWorkforceRoleBillingPriceAction({
        id: draft.id,
        roleIds: group.roles.map((role) => role.id),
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
    setError("");
    startTransition(async () => {
      const result = await setWorkforceRoleBillingPriceActiveAction({
        id: price.id,
        active: !price.active,
      });
      if (!result.success) {
        setError(result.message);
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
      !window.confirm(
        "Excluir este preço de faturamento? Esta ação não pode ser desfeita.",
      )
    ) {
      return;
    }
    setError("");
    startTransition(async () => {
      const result = await deleteWorkforceRoleBillingPriceAction({ id: price.id });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      if (draft?.id === price.id) setDraft(null);
      toast.success(result.message);
      router.refresh();
    });
  }

  const selectedGroup = draft ? groupByKey.get(draft.groupKey) : undefined;
  const selectedGroupFixedSubworkId = selectedGroup
    ? groupFixedSubworkId(selectedGroup)
    : "";
  const subworkChoices = draft
    ? subworkChoicesForGroup(draft.groupKey)
    : workSubworks;
  const canCreate = workRoleGroups.length > 0 && activeWorkSubworks.length > 0;

  return (
    <section className="space-y-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl space-y-1">
          <h2 className="font-semibold">Preços de faturamento por hora</h2>
          <p className="text-sm text-muted-foreground">
            Valor faturável ao cliente por cargo e sub-obra, com vigência própria. O mesmo preço
            vale para todos os níveis salariais do cargo e fica separado do salário-base e dos
            custos internos da DRE.
          </p>
        </div>
        {canManage ? (
          <Button
            type="button"
            size="sm"
            onClick={() => openCreate()}
            disabled={pending || !canCreate}
          >
            <Plus className="h-4 w-4" aria-hidden />
            Novo preço
          </Button>
        ) : null}
      </div>

      {!canCreate ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          Cadastre ao menos um cargo e uma sub-obra ativa nesta obra para configurar preços de
          faturamento.
        </p>
      ) : sortedPrices.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          Nenhum preço de faturamento cadastrado para esta obra.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="border-b bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Cargo</th>
                <th className="px-3 py-2 font-medium">Sub-obra</th>
                <th className="px-3 py-2 text-right font-medium">Valor por hora</th>
                <th className="px-3 py-2 font-medium">Vigência</th>
                <th className="px-3 py-2 font-medium">Status</th>
                {canManage ? (
                  <th className="px-3 py-2 text-right font-medium">Ações</th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y">
              {sortedPrices.map((price) => {
                const role = roleById.get(price.role_id);
                const status = getWorkforceBillingPriceStatus(price, referenceDate);
                const group = role
                  ? groupByKey.get(workforceRoleGroupKey(role))
                  : undefined;
                return (
                  <tr key={price.id}>
                    <td className="px-3 py-2 font-medium">
                      {group?.name ?? role?.name ?? "Cargo não encontrado"}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {subworkById.get(price.subwork_id)?.name ?? "Sub-obra não encontrada"}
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
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => openEdit(price)}
                            disabled={pending}
                            aria-label="Editar preço de faturamento"
                          >
                            <Pencil className="h-4 w-4" aria-hidden />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => togglePriceActive(price)}
                            disabled={pending}
                            aria-label={
                              price.active
                                ? "Inativar preço de faturamento"
                                : "Reativar preço de faturamento"
                            }
                          >
                            <Power className="h-4 w-4" aria-hidden />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => removePrice(price)}
                            disabled={pending}
                            aria-label="Excluir preço de faturamento"
                          >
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

      {error && !draft ? (
        <p role="alert" className="text-sm text-destructive">{error}</p>
      ) : null}

      <div className="space-y-3 border-t pt-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <h3 className="font-semibold">Projeção mensal de faturamento</h3>
            <p className="text-xs text-muted-foreground">
              Estimativa: preço/hora × {hoursPerMonth || 0} horas mensais configuradas ×
              funcionários alocados na sub-obra. Não representa faturamento real sem apontamento de
              horas.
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
                  <th className="px-3 py-2 font-medium">Sub-obra</th>
                  <th className="px-3 py-2 text-right font-medium">Preço/hora vigente</th>
                  <th className="px-3 py-2 text-right font-medium">Horas/mês</th>
                  <th className="px-3 py-2 text-right font-medium">Funcionários alocados</th>
                  <th className="px-3 py-2 text-right font-medium">Faturamento estimado</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {projectionRows.map((row) => (
                  <tr key={row.price.id}>
                    <td className="px-3 py-2 font-medium">{row.group.name}</td>
                    <td className="px-3 py-2 text-muted-foreground">{row.subworkName}</td>
                    <td className="px-3 py-2 text-right">
                      {formatCurrency(Number(row.price.hourly_rate))}/h
                    </td>
                    <td className="px-3 py-2 text-right">{hoursPerMonth || 0}</td>
                    <td className="px-3 py-2 text-right">{row.employeeCount}</td>
                    <td className="px-3 py-2 text-right font-medium">
                      {formatCurrency(row.projectedMonthly)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t bg-muted/40 font-semibold">
                <tr>
                  <td colSpan={5} className="px-3 py-2 text-right">Total estimado</td>
                  <td className="px-3 py-2 text-right">{formatCurrency(totalProjected)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      <Dialog
        open={draft !== null}
        onOpenChange={(open) => {
          if (!open) closeDraft();
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {draft?.id ? "Editar preço de faturamento" : "Novo preço de faturamento"}
            </DialogTitle>
            <DialogDescription>
              Informe o valor por hora faturável ao cliente, a sub-obra e o período de vigência.
              O preço é compartilhado por todos os níveis do cargo.
            </DialogDescription>
          </DialogHeader>
          {draft ? (
            <form onSubmit={savePrice} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="billing-price-group">Cargo</Label>
                <select
                  id="billing-price-group"
                  className={selectClass}
                  value={draft.groupKey}
                  onChange={(event) => changeDraftGroup(event.target.value)}
                  disabled={pending || Boolean(draft.id)}
                >
                  {workRoleGroups.map((group) => (
                    <option key={group.key} value={group.key}>
                      {group.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="billing-price-subwork">Sub-obra</Label>
                  <select
                    id="billing-price-subwork"
                    className={selectClass}
                    value={draft.subworkId}
                    onChange={(event) =>
                      setDraft((current) =>
                        current ? { ...current, subworkId: event.target.value } : current,
                      )
                    }
                    disabled={pending || Boolean(selectedGroupFixedSubworkId)}
                    required
                  >
                    {subworkChoices.map((subwork) => (
                      <option key={subwork.id} value={subwork.id}>
                        {subwork.name}{subwork.active ? "" : " (inativa)"}
                      </option>
                    ))}
                  </select>
                  {selectedGroupFixedSubworkId ? (
                    <p className="text-xs text-muted-foreground">
                      O cargo está vinculado a esta sub-obra.
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="billing-price-rate">Valor por hora (R$)</Label>
                  <Input
                    id="billing-price-rate"
                    type="number"
                    min="0"
                    step="0.01"
                    value={draft.hourlyRate}
                    onChange={(event) =>
                      setDraft((current) =>
                        current ? { ...current, hourlyRate: event.target.value } : current,
                      )
                    }
                    placeholder="Ex.: 120,00"
                    required
                    disabled={pending}
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="billing-price-valid-from">Vigência inicial</Label>
                  <Input
                    id="billing-price-valid-from"
                    type="date"
                    value={draft.validFrom}
                    onChange={(event) =>
                      setDraft((current) =>
                        current ? { ...current, validFrom: event.target.value } : current,
                      )
                    }
                    required
                    disabled={pending}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="billing-price-valid-to">Vigência final (opcional)</Label>
                  <Input
                    id="billing-price-valid-to"
                    type="date"
                    value={draft.validTo}
                    min={draft.validFrom || undefined}
                    onChange={(event) =>
                      setDraft((current) =>
                        current ? { ...current, validTo: event.target.value } : current,
                      )
                    }
                    disabled={pending}
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={draft.active}
                  onChange={(event) =>
                    setDraft((current) =>
                      current ? { ...current, active: event.target.checked } : current,
                    )
                  }
                  disabled={pending}
                />
                Preço ativo
              </label>

              <p className="text-xs text-muted-foreground">
                Períodos ativos não podem se sobrepor para o mesmo cargo e sub-obra. O valor não
                altera o salário-base nem os componentes de custo da DRE.
              </p>

              {error ? (
                <p role="alert" className="text-sm text-destructive">{error}</p>
              ) : null}

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeDraft}
                  disabled={pending}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={
                    pending ||
                    !draft.groupKey ||
                    !draft.subworkId ||
                    !draft.hourlyRate.trim() ||
                    !draft.validFrom
                  }
                >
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
