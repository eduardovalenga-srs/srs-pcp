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
  deleteWorkforceAllocationExpenseAction,
  saveWorkforceAllocationExpenseAction,
  setWorkforceAllocationExpenseActiveAction,
} from "@/lib/actions/workforce-allocation-expense.actions";
import type { WorkforceAllocationExpenseManagementData } from "@/lib/repositories/workforce-allocation-expense.repository";
import type { WorkforceAllocationExpenseRow } from "@/lib/types/database";
import {
  groupWorkforceRolesByCargo,
  workforceRoleGroupKey,
} from "@/lib/types/workforce-allocation";
import {
  formatWorkforceExpenseAccountLabel,
  getSelectedRoleGroupNames,
  getWorkforceAllocationExpenseStatus,
  WORKFORCE_ALLOCATION_EXPENSE_VALUE_TYPE_LABEL,
  type WorkforceAllocationExpenseStatus,
} from "@/lib/workforce-allocation-expenses";
import { formatCurrency, todayIso } from "@/lib/workforce-costs";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

const STATUS_BADGE_VARIANT: Record<WorkforceAllocationExpenseStatus, BadgeProps["variant"]> = {
  ATIVO: "success",
  FUTURO: "warning",
  EXPIRADO: "muted",
  INATIVO: "outline",
};

const STATUS_LABEL: Record<WorkforceAllocationExpenseStatus, string> = {
  ATIVO: "Ativa",
  FUTURO: "Futura",
  EXPIRADO: "Expirada",
  INATIVO: "Inativa",
};

type ExpenseDraft = {
  id: string | null;
  name: string;
  description: string;
  valueType: "FIXO" | "PERCENTUAL";
  value: string;
  allRoles: boolean;
  workIds: string[];
  roleIds: string[];
  validFrom: string;
  validTo: string;
  active: boolean;
};

function emptyDraft(): ExpenseDraft {
  return {
    id: null,
    name: "",
    description: "",
    valueType: "FIXO",
    value: "",
    allRoles: false,
    workIds: [],
    roleIds: [],
    validFrom: todayIso(),
    validTo: "",
    active: true,
  };
}

function draftFromExpense(
  expense: WorkforceAllocationExpenseRow & { work_ids: string[]; role_ids: string[] },
): ExpenseDraft {
  return {
    id: expense.id,
    name: expense.name,
    description: expense.description ?? "",
    valueType: expense.value_type,
    value: String(expense.value),
    allRoles: expense.all_roles,
    workIds: [...expense.work_ids],
    roleIds: [...expense.role_ids],
    validFrom: expense.valid_from,
    validTo: expense.valid_to ?? "",
    active: expense.active,
  };
}

function formatPercentValue(value: number | string): string {
  return `${Number(value).toLocaleString("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  })}%`;
}

export function WorkforceAllocationExpensesManager({
  data,
  canManage,
}: {
  data: WorkforceAllocationExpenseManagementData;
  canManage: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<ExpenseDraft | null>(null);
  const [error, setError] = useState("");
  const referenceDate = useMemo(() => todayIso(), []);

  const workNameById = useMemo(
    () => new Map(data.works.map((work) => [work.id, work.name])),
    [data.works],
  );
  const roleById = useMemo(
    () => new Map(data.roles.map((role) => [role.id, role])),
    [data.roles],
  );
  const selectedWorkIdSet = useMemo(
    () => new Set(draft?.workIds ?? []),
    [draft?.workIds],
  );
  const selectedRoleIdSet = useMemo(
    () => new Set(draft?.roleIds ?? []),
    [draft?.roleIds],
  );
  const availableRoleGroups = useMemo(() => {
    const roles = data.roles.filter((role) => selectedWorkIdSet.has(role.work_id));
    return groupWorkforceRolesByCargo(roles).filter(
      (group) =>
        group.roles.some((role) => role.active) ||
        group.roles.some((role) => selectedRoleIdSet.has(role.id)),
    );
  }, [data.roles, selectedRoleIdSet, selectedWorkIdSet]);
  const sortedExpenses = useMemo(
    () =>
      [...data.expenses].sort(
        (left, right) =>
          formatWorkforceExpenseAccountLabel(left).localeCompare(
            formatWorkforceExpenseAccountLabel(right),
            "pt-BR",
          ) || left.id.localeCompare(right.id),
      ),
    [data.expenses],
  );

  function openCreate() {
    setError("");
    setDraft(emptyDraft());
  }

  function openEdit(expense: WorkforceAllocationExpenseManagementData["expenses"][number]) {
    setError("");
    setDraft(draftFromExpense(expense));
  }

  function toggleWork(workId: string, checked: boolean) {
    setDraft((current) => {
      if (!current) return current;
      if (checked) {
        return { ...current, workIds: [...current.workIds, workId] };
      }
      const workRoles = new Set(
        data.roles.filter((role) => role.work_id === workId).map((role) => role.id),
      );
      return {
        ...current,
        workIds: current.workIds.filter((id) => id !== workId),
        roleIds: current.roleIds.filter((id) => !workRoles.has(id)),
      };
    });
  }

  function toggleRoleGroup(roleIds: string[], checked: boolean) {
    setDraft((current) => {
      if (!current) return current;
      const groupIds = new Set(roleIds);
      if (checked) {
        return {
          ...current,
          roleIds: [...new Set([...current.roleIds, ...roleIds])],
        };
      }
      return { ...current, roleIds: current.roleIds.filter((id) => !groupIds.has(id)) };
    });
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !canManage) return;
    setError("");
    if (!draft.name.trim()) {
      setError("Informe o nome da despesa.");
      return;
    }
    if (draft.workIds.length === 0) {
      setError("Selecione pelo menos uma aplicação.");
      return;
    }
    if (!draft.allRoles && draft.roleIds.length === 0) {
      setError("Selecione pelo menos uma função ou marque todos os cargos.");
      return;
    }
    const numericValue = Number(draft.value.replace(",", "."));
    if (!Number.isFinite(numericValue) || numericValue < 0) {
      setError("Informe um valor maior ou igual a zero.");
      return;
    }
    if (draft.valueType === "PERCENTUAL" && numericValue > 100) {
      setError("O percentual deve ser no máximo 100.");
      return;
    }
    if (draft.validTo && draft.validTo < draft.validFrom) {
      setError("A data final não pode ser anterior à inicial.");
      return;
    }

    startTransition(async () => {
      const result = await saveWorkforceAllocationExpenseAction({
        id: draft.id,
        name: draft.name,
        description: draft.description || null,
        valueType: draft.valueType,
        value: draft.value,
        allRoles: draft.allRoles,
        workIds: draft.workIds,
        roleIds: draft.allRoles ? [] : draft.roleIds,
        validFrom: draft.validFrom,
        validTo: draft.validTo || null,
        active: draft.active,
      });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      setDraft(null);
      router.refresh();
    });
  }

  function toggleActive(expense: WorkforceAllocationExpenseRow) {
    setError("");
    startTransition(async () => {
      const result = await setWorkforceAllocationExpenseActiveAction({
        id: expense.id,
        active: !expense.active,
      });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  function remove(expense: WorkforceAllocationExpenseRow) {
    if (pending || !window.confirm(`Excluir “${expense.name}”?`)) return;
    setError("");
    startTransition(async () => {
      const result = await deleteWorkforceAllocationExpenseAction({ id: expense.id });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      if (draft?.id === expense.id) setDraft(null);
      router.refresh();
    });
  }

  return (
    <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Tabela de rateio</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Despesas gerais rateadas entre obras e funções pelo faturamento projetado. A conta
            contábil é formada pelo nome da despesa e pela descrição.
          </p>
        </div>
        {canManage ? (
          <Button type="button" onClick={openCreate} disabled={pending}>
            <Plus className="h-4 w-4" aria-hidden />
            Nova despesa
          </Button>
        ) : null}
      </div>

      {sortedExpenses.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          Nenhuma despesa de rateio cadastrada.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[1100px] text-sm">
            <thead className="border-b bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Conta contábil</th>
                <th className="px-3 py-2 font-medium">Despesa</th>
                <th className="px-3 py-2 font-medium">Aplicação</th>
                <th className="px-3 py-2 font-medium">Funções</th>
                <th className="px-3 py-2 font-medium">Tipo</th>
                <th className="px-3 py-2 text-right font-medium">Valor</th>
                {canManage ? <th className="px-3 py-2 text-right font-medium">Ações</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y">
              {sortedExpenses.map((expense) => {
                const status = getWorkforceAllocationExpenseStatus(expense, referenceDate);
                const selectedRoleNames = getSelectedRoleGroupNames({
                  allRoles: expense.all_roles,
                  roleIds: expense.role_ids,
                  roles: data.roles,
                });
                const applicationNames = expense.work_ids
                  .map((workId) => workNameById.get(workId))
                  .filter((name): name is string => Boolean(name));
                const functionLabel = expense.all_roles
                  ? "Todos os cargos"
                  : selectedRoleNames.length > 0
                    ? selectedRoleNames.join(", ")
                    : "—";
                return (
                  <tr key={expense.id} className={expense.active ? "" : "text-muted-foreground"}>
                    <td className="px-3 py-2 align-top font-medium">
                      {formatWorkforceExpenseAccountLabel(expense)}
                    </td>
                    <td className="px-3 py-2 align-top">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{expense.name}</span>
                        {status !== "ATIVO" ? (
                          <Badge variant={STATUS_BADGE_VARIANT[status]}>
                            {STATUS_LABEL[status]}
                          </Badge>
                        ) : null}
                      </div>
                      {expense.description ? (
                        <div className="text-xs text-muted-foreground">{expense.description}</div>
                      ) : null}
                      <div className="text-xs text-muted-foreground">
                        Vigência: {expense.valid_from}
                        {expense.valid_to ? ` até ${expense.valid_to}` : " em diante"}
                      </div>
                    </td>
                    <td className="px-3 py-2 align-top">
                      {applicationNames.length > 0 ? applicationNames.join(", ") : "—"}
                    </td>
                    <td className="px-3 py-2 align-top">{functionLabel}</td>
                    <td className="px-3 py-2 align-top">
                      {WORKFORCE_ALLOCATION_EXPENSE_VALUE_TYPE_LABEL[expense.value_type]}
                    </td>
                    <td className="px-3 py-2 text-right align-top font-medium">
                      {expense.value_type === "FIXO"
                        ? formatCurrency(Number(expense.value))
                        : formatPercentValue(expense.value)}
                    </td>
                    {canManage ? (
                      <td className="px-3 py-2 align-top">
                        <div className="flex flex-wrap justify-end gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openEdit(expense)}
                            disabled={pending}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                            Editar
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => toggleActive(expense)}
                            disabled={pending}
                          >
                            <Power className="h-3.5 w-3.5" aria-hidden />
                            {expense.active ? "Inativar" : "Reativar"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="text-destructive hover:text-destructive"
                            onClick={() => remove(expense)}
                            disabled={pending}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden />
                            Excluir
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

      <Dialog open={draft !== null} onOpenChange={(open) => !open && !pending && setDraft(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Editar despesa de rateio" : "Nova despesa de rateio"}</DialogTitle>
            <DialogDescription>
              Selecione uma ou mais aplicações e funções. “Todos os cargos” considera
              dinamicamente os cargos ativos das aplicações na data de referência.
            </DialogDescription>
          </DialogHeader>
          {draft ? (
            <form onSubmit={submit} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="allocation-expense-name">Nome da despesa</Label>
                  <Input
                    id="allocation-expense-name"
                    value={draft.name}
                    onChange={(event) =>
                      setDraft((current) =>
                        current ? { ...current, name: event.target.value } : current,
                      )
                    }
                    maxLength={120}
                    required
                    disabled={pending}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="allocation-expense-description">Descrição</Label>
                  <Input
                    id="allocation-expense-description"
                    value={draft.description}
                    onChange={(event) =>
                      setDraft((current) =>
                        current ? { ...current, description: event.target.value } : current,
                      )
                    }
                    maxLength={2000}
                    disabled={pending}
                  />
                </div>
              </div>
              <p className="rounded-md border bg-muted/20 px-3 py-2 text-sm">
                <span className="text-muted-foreground">Conta contábil: </span>
                <span className="font-medium">
                  {draft.name.trim()
                    ? formatWorkforceExpenseAccountLabel({
                        name: draft.name,
                        description: draft.description,
                      })
                    : "—"}
                </span>
              </p>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="allocation-expense-type">Tipo</Label>
                  <select
                    id="allocation-expense-type"
                    className={selectClass}
                    value={draft.valueType}
                    onChange={(event) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              valueType: event.target.value as "FIXO" | "PERCENTUAL",
                            }
                          : current,
                      )
                    }
                    disabled={pending}
                  >
                    <option value="FIXO">Fixo (R$/mês)</option>
                    <option value="PERCENTUAL">% sobre faturamento</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="allocation-expense-value">
                    {draft.valueType === "FIXO" ? "Valor mensal (R$)" : "Percentual (%)"}
                  </Label>
                  <Input
                    id="allocation-expense-value"
                    type="number"
                    min="0"
                    max={draft.valueType === "PERCENTUAL" ? "100" : undefined}
                    step="0.01"
                    value={draft.value}
                    onChange={(event) =>
                      setDraft((current) =>
                        current ? { ...current, value: event.target.value } : current,
                      )
                    }
                    required
                    disabled={pending}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="allocation-expense-active">Situação</Label>
                  <label className="flex h-9 items-center gap-2 text-sm">
                    <input
                      id="allocation-expense-active"
                      type="checkbox"
                      checked={draft.active}
                      onChange={(event) =>
                        setDraft((current) =>
                          current ? { ...current, active: event.target.checked } : current,
                        )
                      }
                      disabled={pending}
                    />
                    Ativa
                  </label>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="allocation-expense-valid-from">Vigência inicial</Label>
                  <Input
                    id="allocation-expense-valid-from"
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
                  <Label htmlFor="allocation-expense-valid-to">Vigência final (opcional)</Label>
                  <Input
                    id="allocation-expense-valid-to"
                    type="date"
                    value={draft.validTo}
                    onChange={(event) =>
                      setDraft((current) =>
                        current ? { ...current, validTo: event.target.value } : current,
                      )
                    }
                    disabled={pending}
                  />
                </div>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Aplicações (obras)</legend>
                <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
                  {data.works.map((work) => {
                    const checked = selectedWorkIdSet.has(work.id);
                    return (
                      <label
                        key={work.id}
                        className={`flex items-center gap-2 text-sm ${
                          !work.active && !checked ? "text-muted-foreground" : ""
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(event) => toggleWork(work.id, event.target.checked)}
                          disabled={pending || (!work.active && !checked)}
                        />
                        {work.name}
                        {!work.active ? " (inativa)" : ""}
                      </label>
                    );
                  })}
                </div>
                {data.works.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Nenhuma obra cadastrada.</p>
                ) : null}
              </fieldset>

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Funções</legend>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.allRoles}
                    onChange={(event) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              allRoles: event.target.checked,
                              roleIds: event.target.checked ? [] : current.roleIds,
                            }
                          : current,
                      )
                    }
                    disabled={pending}
                  />
                  Todos os cargos
                </label>
                {draft.allRoles ? (
                  <p className="text-xs text-muted-foreground">
                    A despesa será aplicada aos cargos ativos das obras selecionadas na data de
                    referência, sem precisar atualizar o cadastro quando surgirem novos cargos.
                  </p>
                ) : draft.workIds.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Selecione ao menos uma aplicação para listar as funções.
                  </p>
                ) : availableRoleGroups.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Nenhum cargo ativo nas aplicações selecionadas.
                  </p>
                ) : (
                  <div className="grid max-h-48 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
                    {availableRoleGroups.map((group) => {
                      const checked = group.roles.some((role) => selectedRoleIdSet.has(role.id));
                      const inactive =
                        !group.roles.some((role) => role.active) && !checked;
                      const groupKey = workforceRoleGroupKey(group.roles[0]!);
                      const workName =
                        workNameById.get(group.roles[0]!.work_id) ?? "Obra";
                      return (
                        <label
                          key={`${groupKey}`}
                          className={`flex items-center gap-2 text-sm ${
                            inactive ? "text-muted-foreground" : ""
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(event) =>
                              toggleRoleGroup(
                                group.roles.map((role) => role.id),
                                event.target.checked,
                              )
                            }
                            disabled={pending || inactive}
                          />
                          <span>
                            {group.name}
                            <span className="block text-xs text-muted-foreground">
                              {workName}
                              {group.roles.length > 0
                                ? ` · níveis ${group.roles.map((role) => role.level).join(", ")}`
                                : ""}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
                {!draft.allRoles && draft.roleIds.length > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {draft.roleIds.length} nível(is) selecionado(s) em{" "}
                    {
                      new Set(
                        draft.roleIds
                          .map((roleId) => roleById.get(roleId))
                          .filter((role): role is NonNullable<typeof role> => Boolean(role))
                          .map((role) => workforceRoleGroupKey(role)),
                      ).size
                    }{" "}
                    função(ões).
                  </p>
                ) : null}
              </fieldset>

              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDraft(null)}
                  disabled={pending}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  Salvar despesa
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
