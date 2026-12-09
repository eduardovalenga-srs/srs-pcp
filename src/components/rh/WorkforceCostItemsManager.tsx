"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  deleteCostItemAction,
  deleteWorkforceAllocationCostItemAction,
  saveCostItemAction,
  saveWorkforceAllocationCostItemAction,
  setCostItemActiveAction,
  setWorkforceAllocationCostItemActiveAction,
} from "@/lib/actions/workforce-cost.actions";
import type { CostItemRow, CostItemCategoryValue, CostItemGroupValue } from "@/lib/types/database";
import type { WorkforceCostManagementData } from "@/lib/types/workforce-cost";
import {
  COST_CATEGORY_LABEL,
  COST_GROUP_LABEL,
  COST_GROUPS,
  formatCurrency,
} from "@/lib/workforce-costs";

type Draft = {
  id: string | null;
  locationId: string;
  roleId: string;
  code: string;
  name: string;
  description: string;
  valueType: "FIXO" | "PERCENTUAL";
  value: string;
  baseGroups: CostItemGroupValue[];
  calcGroup: string;
  validFrom: string;
  validTo: string;
};

function emptyDraft(locationId: string): Draft {
  return {
    id: null,
    locationId,
    roleId: "",
    code: "",
    name: "",
    description: "",
    valueType: "PERCENTUAL",
    value: "",
    baseGroups: [],
    calcGroup: "",
    validFrom: new Date().toISOString().slice(0, 10),
    validTo: "",
  };
}

function draftFromItem(item: CostItemRow): Draft {
  return {
    id: item.id,
    locationId: item.location_id ?? "",
    roleId: item.role_id ?? "",
    code: item.code,
    name: item.name,
    description: item.description ?? "",
    valueType: item.value_type,
    value: String(item.value),
    baseGroups: [...(item.base_groups ?? [])],
    calcGroup: item.calc_group ?? "",
    validFrom: item.valid_from,
    validTo: item.valid_to ?? "",
  };
}

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

export function WorkforceCostItemsManager({
  category,
  data,
  canManage,
  independent = false,
}: {
  category: CostItemCategoryValue;
  data: WorkforceCostManagementData;
  canManage: boolean;
  independent?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const initialClient =
    data.clients.find((client) => client.active) ?? data.clients[0];
  const [clientId, setClientId] = useState(initialClient?.id ?? "");
  const [locationId, setLocationId] = useState(
    initialClient?.locations.find((location) => location.active)?.id ??
      initialClient?.locations[0]?.id ??
      "",
  );
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(locationId));
  const [error, setError] = useState("");

  const selectedClient = useMemo(
    () => data.clients.find((client) => client.id === clientId),
    [data.clients, clientId],
  );
  const selectedLocation = selectedClient?.locations.find(
    (location) => location.id === locationId,
  );
  const clientRoles = useMemo(
    () => data.roles.filter((role) => role.client_id === null || role.client_id === clientId),
    [data.roles, clientId],
  );
  const items = useMemo(
    () =>
      data.items
        .filter(
          (item) =>
            item.location_id === locationId && item.category === category,
        )
        .sort((left, right) => left.code.localeCompare(right.code, "pt-BR")),
    [data.items, locationId, category],
  );
  const roleNames = useMemo(
    () => new Map(data.roles.map((role) => [role.id, `${role.name} — ${role.level}`])),
    [data.roles],
  );

  function changeClient(nextClientId: string) {
    setClientId(nextClientId);
    const nextLocationId =
      data.clients
        .find((client) => client.id === nextClientId)
        ?.locations.find((location) => location.active)?.id ??
      data.clients.find((client) => client.id === nextClientId)?.locations[0]?.id ??
      "";
    setLocationId(nextLocationId);
    setDraft(emptyDraft(nextLocationId));
    setError("");
  }

  function changeLocation(nextLocationId: string) {
    setLocationId(nextLocationId);
    setDraft(emptyDraft(nextLocationId));
    setError("");
  }

  function resetDraft(nextLocationId = locationId) {
    setDraft(emptyDraft(nextLocationId));
    setError("");
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage) return;
    setError("");
    startTransition(async () => {
      const input = {
        id: draft.id,
        locationId: draft.locationId,
        roleId: draft.roleId || null,
        category,
        code: draft.id ? draft.code : "",
        name: draft.name,
        description: draft.description || null,
        valueType: draft.valueType,
        value: draft.value,
        baseGroups: draft.valueType === "PERCENTUAL" ? draft.baseGroups : [],
        calcGroup: draft.valueType === "PERCENTUAL" && draft.calcGroup
          ? (draft.calcGroup as CostItemGroupValue)
          : null,
        validFrom: draft.validFrom,
        validTo: draft.validTo || null,
      };
      const result = independent
        ? await saveWorkforceAllocationCostItemAction(input)
        : await saveCostItemAction(input);
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      resetDraft();
      router.refresh();
    });
  }

  function toggleActive(item: CostItemRow) {
    setError("");
    startTransition(async () => {
      const result = independent
        ? await setWorkforceAllocationCostItemActiveAction({ id: item.id, active: !item.active })
        : await setCostItemActiveAction({ id: item.id, active: !item.active });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  function remove(item: CostItemRow) {
    if (pending || !window.confirm(`Excluir “${item.name}”?`)) return;
    setError("");
    startTransition(async () => {
      const result = independent
        ? await deleteWorkforceAllocationCostItemAction({ id: item.id })
        : await deleteCostItemAction({ id: item.id });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      if (draft.id === item.id) resetDraft();
      router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
        <div>
          <h2 className="font-semibold">{canManage ? "Novo componente" : "Componentes cadastrados"}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Valores percentuais usam a base do salário; os grupos permitem encargos compostos
            (ex.: FGTS sobre 13º/férias). Itens do cargo sobrescrevem itens da sub-obra com o mesmo código.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="costClient">Obra</Label>
            <select
              id="costClient"
              value={clientId}
              onChange={(event) => changeClient(event.target.value)}
              className={selectClass}
              disabled={pending}
            >
              <option value="">Selecione a obra</option>
              {data.clients.map((client) => (
                <option key={client.id} value={client.id}>{client.name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="costLocation">Sub-obra</Label>
            <select
              id="costLocation"
              value={locationId}
              onChange={(event) => changeLocation(event.target.value)}
              className={selectClass}
              disabled={pending || !clientId}
            >
              <option value="">Selecione a sub-obra</option>
              {(selectedClient?.locations ?? []).map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}{location.active ? "" : " (inativa)"}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="costRole">Aplicar a</Label>
            <select
              id="costRole"
              value={draft.roleId}
              onChange={(event) => setDraft((current) => ({ ...current, roleId: event.target.value }))}
              className={selectClass}
              disabled={pending || !locationId}
            >
              <option value="">Todos os cargos da sub-obra</option>
              {clientRoles.map((role) => (
                <option key={role.id} value={role.id}>{role.name} — {role.level}</option>
              ))}
            </select>
          </div>
        </div>

        {canManage ? (
          <form onSubmit={submit} className="space-y-4 border-t pt-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5 lg:col-span-2">
                <Label htmlFor="costName">Nome</Label>
                <Input
                  id="costName"
                  value={draft.name}
                  onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
                  maxLength={120}
                  required
                  disabled={pending}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="costValueType">Tipo</Label>
                <select
                  id="costValueType"
                  value={draft.valueType}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      valueType: event.target.value as "FIXO" | "PERCENTUAL",
                      baseGroups: event.target.value === "FIXO" ? [] : current.baseGroups,
                      calcGroup: event.target.value === "FIXO" ? "" : current.calcGroup,
                    }))
                  }
                  className={selectClass}
                  disabled={pending}
                >
                  <option value="PERCENTUAL">Percentual (%)</option>
                  <option value="FIXO">Fixo (R$/mês)</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="costValue">
                  {draft.valueType === "PERCENTUAL" ? "Percentual" : "Valor mensal"}
                </Label>
                <Input
                  id="costValue"
                  type="number"
                  step="0.0001"
                  min="0"
                  value={draft.value}
                  onChange={(event) => setDraft((current) => ({ ...current, value: event.target.value }))}
                  required
                  disabled={pending}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="costFrom">Vigência de</Label>
                <Input
                  id="costFrom"
                  type="date"
                  value={draft.validFrom}
                  onChange={(event) => setDraft((current) => ({ ...current, validFrom: event.target.value }))}
                  required
                  disabled={pending}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="costTo">Vigência até</Label>
                <Input
                  id="costTo"
                  type="date"
                  value={draft.validTo}
                  onChange={(event) => setDraft((current) => ({ ...current, validTo: event.target.value }))}
                  disabled={pending}
                />
              </div>
              <div className="space-y-1.5 lg:col-span-2">
                <Label htmlFor="costCalcGroup">Grupo de cálculo</Label>
                <select
                  id="costCalcGroup"
                  value={draft.calcGroup}
                  onChange={(event) => setDraft((current) => ({ ...current, calcGroup: event.target.value }))}
                  className={selectClass}
                  disabled={pending || draft.valueType === "FIXO"}
                >
                  <option value="">Não alimenta grupo</option>
                  {COST_GROUPS.map((group) => (
                    <option key={group} value={group}>{COST_GROUP_LABEL[group]}</option>
                  ))}
                </select>
              </div>
            </div>

            {draft.valueType === "PERCENTUAL" ? (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Grupos na base (multiplicam o salário)</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {COST_GROUPS.map((group) => (
                    <label key={group} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={draft.baseGroups.includes(group)}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            baseGroups: event.target.checked
                              ? [...current.baseGroups, group]
                              : current.baseGroups.filter((value) => value !== group),
                          }))
                        }
                        disabled={pending}
                      />
                      {COST_GROUP_LABEL[group]}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="costDescription">Descrição</Label>
              <Input
                id="costDescription"
                value={draft.description}
                onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))}
                maxLength={2000}
                disabled={pending}
              />
            </div>

            {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}

            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={pending || !locationId}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                {draft.id ? "Salvar alterações" : "Cadastrar componente"}
              </Button>
              {draft.id ? (
                <Button type="button" variant="outline" onClick={() => resetDraft()} disabled={pending}>
                  <X className="h-4 w-4" aria-hidden />
                  Cancelar edição
                </Button>
              ) : null}
            </div>
          </form>
        ) : null}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="font-semibold">Cadastrados</h2>
          <p className="text-sm text-muted-foreground">
            {COST_CATEGORY_LABEL[category]} da sub-obra selecionada.
          </p>
        </div>
        {items.length === 0 ? (
          <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            Nenhum componente cadastrado para esta sub-obra.
          </div>
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 p-3 sm:px-4">
                <div className="min-w-0">
                  <p className="font-medium">
                    <span className="mr-2 rounded bg-muted px-1.5 py-0.5 text-xs">{item.code}</span>
                    {item.name}
                    {!item.active ? <span className="ml-2 text-xs text-muted-foreground">inativo</span> : null}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {item.value_type === "PERCENTUAL"
                      ? `${Number(item.value).toLocaleString("pt-BR")}%`
                      : formatCurrency(Number(item.value))}
                    {item.role_id
                      ? ` · cargo ${roleNames.get(item.role_id) ?? "—"}`
                      : " · todos os cargos"}
                    {item.base_groups?.length
                      ? ` · base: ${item.base_groups.map((group) => COST_GROUP_LABEL[group]).join(" × ")}`
                      : ""}
                    {item.calc_group ? ` · grupo: ${COST_GROUP_LABEL[item.calc_group]}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Vigência: {item.valid_from}
                    {item.valid_to ? ` até ${item.valid_to}` : " em diante"}
                  </p>
                </div>
                {canManage ? (
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDraft(draftFromItem(item));
                        setClientId(item.client_id);
                        setLocationId(item.location_id ?? "");
                        setError("");
                      }}
                      disabled={pending}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                      Editar
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => toggleActive(item)}
                      disabled={pending}
                    >
                      {item.active ? "Inativar" : "Reativar"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      onClick={() => remove(item)}
                      disabled={pending}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      Excluir
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {locationId && selectedLocation && !selectedLocation.active ? (
          <p className="text-sm text-muted-foreground">Esta sub-obra está inativa.</p>
        ) : null}
      </section>

      {canManage ? (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <Plus className="h-3 w-3" aria-hidden />
          Dica: cadastre o cargo com salário em “Cargos e salários” para o custo aparecer na árvore.
        </p>
      ) : null}
    </div>
  );
}
