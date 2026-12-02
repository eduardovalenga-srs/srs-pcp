"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Plus, Save, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createWorkforceFunctionWithLevelsAction,
  createWorkforceFunctionLevelAction,
  saveWorkforceCostSettingsAction,
  seedReferenceCostItemsAction,
  setWorkforceFunctionLevelActiveAction,
  updateWorkforceFunctionAction,
  updateWorkforceFunctionLevelAction,
} from "@/lib/actions/workforce-cost.actions";
import type {
  WorkforceCostManagementData,
  WorkforceFunctionSummary,
  WorkforceRoleSummary,
} from "@/lib/types/workforce-cost";
import {
  buildRoleCostMap,
  formatCurrency,
  formatPercent,
  roundMoney,
  roleCostMapKey,
  type RoleCost,
} from "@/lib/workforce-costs";

type FunctionLevelCode = "I" | "II" | "III" | "IV";
type FunctionDraft = { name: string; levels: Record<FunctionLevelCode, string> };
type FunctionEditDraft = { name: string };
type LevelDraft = {
  level: string;
  baseSalary: string;
  description: string;
  allocationLocationId: string;
};

function emptyFunctionDraft(): FunctionDraft {
  return { name: "", levels: { I: "", II: "", III: "", IV: "" } };
}
const EMPTY_FUNCTION_EDIT: FunctionEditDraft = { name: "" };
const EMPTY_LEVEL: LevelDraft = {
  level: "",
  baseSalary: "",
  description: "",
  allocationLocationId: "",
};
const SELECT_CLASS = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
const FUNCTION_LEVELS = ["I", "II", "III", "IV"] as const;

export function WorkforceFunctionsManager({
  data,
  canManage,
}: {
  data: WorkforceCostManagementData;
  canManage: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [clientId, setClientId] = useState(
    data.clients.find((client) => client.active)?.id ?? data.clients[0]?.id ?? "",
  );
  const [hours, setHours] = useState(String(data.hoursByClient[clientId] ?? 160));
  const [newFunction, setNewFunction] = useState<FunctionDraft>(emptyFunctionDraft);
  const [editingFunctionId, setEditingFunctionId] = useState<string | null>(null);
  const [functionDraft, setFunctionDraft] = useState<FunctionEditDraft>(EMPTY_FUNCTION_EDIT);
  const [addingLevelTo, setAddingLevelTo] = useState<string | null>(null);
  const [levelDraft, setLevelDraft] = useState<LevelDraft>(EMPTY_LEVEL);
  const [editingLevelId, setEditingLevelId] = useState<string | null>(null);
  const [editLevelDraft, setEditLevelDraft] = useState<LevelDraft>(EMPTY_LEVEL);
  const [error, setError] = useState("");

  const selectedClient = data.clients.find((client) => client.id === clientId);
  const fallbackLocationId =
    selectedClient?.locations.find((location) => location.active)?.id ??
    selectedClient?.locations[0]?.id ??
    "";
  const functions = useMemo(
    () => data.functions.filter((fn) => fn.client_id === null || fn.client_id === clientId),
    [data.functions, clientId],
  );
  const rolesByFunction = useMemo(() => {
    const grouped = new Map<string, WorkforceRoleSummary[]>();
    for (const role of data.roles) {
      const current = grouped.get(role.function_id) ?? [];
      current.push(role);
      grouped.set(role.function_id, current);
    }
    for (const roles of grouped.values()) {
      roles.sort((left, right) => left.level.localeCompare(right.level, "pt-BR"));
    }
    return grouped;
  }, [data.roles]);
  const costByRole = useMemo(
    () =>
      buildRoleCostMap({
        roles: data.roles
          .filter((role) => role.client_id === null || role.client_id === clientId)
          .map((role) => ({
          id: role.id,
          client_id: clientId,
          location_id: role.allocation_location_id ?? fallbackLocationId,
          name: `${role.name} — ${role.level}`,
          base_salary: role.base_salary,
          })),
        items: data.items.map((item) => ({ ...item, value: Number(item.value) })),
        hoursByClient: new Map(Object.entries(data.hoursByClient)),
      }),
      [data.roles, data.items, data.hoursByClient, clientId, fallbackLocationId],
  );

  function changeClient(nextClientId: string) {
    setClientId(nextClientId);
    setHours(String(data.hoursByClient[nextClientId] ?? 160));
    setNewFunction(emptyFunctionDraft());
    setEditingFunctionId(null);
    setAddingLevelTo(null);
    setEditingLevelId(null);
    setError("");
  }

  function runAction(action: () => Promise<{ success: boolean; message: string }>, onSuccess: () => void) {
    setError("");
    startTransition(async () => {
      const result = await action();
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      onSuccess();
      toast.success(result.message);
      router.refresh();
    });
  }

  function submitFunction(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    runAction(
      () => createWorkforceFunctionWithLevelsAction(newFunction),
      () => setNewFunction(emptyFunctionDraft()),
    );
  }

  function saveFunction(event: React.FormEvent<HTMLFormElement>, fn: WorkforceFunctionSummary) {
    event.preventDefault();
    runAction(
      () => updateWorkforceFunctionAction({ id: fn.id, ...functionDraft }),
      () => {
        setEditingFunctionId(null);
        setFunctionDraft(EMPTY_FUNCTION_EDIT);
      },
    );
  }

  function submitLevel(event: React.FormEvent<HTMLFormElement>, functionId: string) {
    event.preventDefault();
    runAction(
      () => createWorkforceFunctionLevelAction({
        functionId,
        ...levelDraft,
        allocationLocationId: levelDraft.allocationLocationId || null,
      }),
      () => {
        setAddingLevelTo(null);
        setLevelDraft(EMPTY_LEVEL);
      },
    );
  }

  function saveLevel(event: React.FormEvent<HTMLFormElement>, role: WorkforceRoleSummary) {
    event.preventDefault();
    runAction(
      () => updateWorkforceFunctionLevelAction({
        id: role.id,
        ...editLevelDraft,
        allocationLocationId: editLevelDraft.allocationLocationId || null,
      }),
      () => {
        setEditingLevelId(null);
        setEditLevelDraft(EMPTY_LEVEL);
      },
    );
  }

  function saveHours(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    runAction(
      () => saveWorkforceCostSettingsAction({ clientId, hoursPerMonth: hours }),
      () => undefined,
    );
  }

  function seedReference() {
    if (!clientId) return;
    runAction(() => seedReferenceCostItemsAction({ clientId }), () => undefined);
  }

  function toggleLevel(role: WorkforceRoleSummary) {
    runAction(
      () => setWorkforceFunctionLevelActiveAction({ id: role.id, active: !role.active }),
      () => undefined,
    );
  }

  function beginEditFunction(fn: WorkforceFunctionSummary) {
    setEditingFunctionId(fn.id);
    setFunctionDraft({ name: fn.name });
    setAddingLevelTo(null);
    setEditingLevelId(null);
  }

  function beginEditLevel(role: WorkforceRoleSummary) {
    setEditingLevelId(role.id);
    setEditLevelDraft({
      level: role.level,
      baseSalary: role.base_salary === null ? "" : String(role.base_salary),
      description: role.description ?? "",
      allocationLocationId: role.allocation_location_id ?? "",
    });
    setAddingLevelTo(null);
  }

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
              <Label htmlFor="functionClient">Obra para simulação de custo</Label>
            <select
              id="functionClient"
              value={clientId}
              onChange={(event) => changeClient(event.target.value)}
              className={SELECT_CLASS}
              disabled={pending}
            >
              <option value="">Selecione a obra</option>
              {data.clients.map((client) => (
                <option key={client.id} value={client.id}>{client.name}</option>
              ))}
            </select>
          </div>
          <form onSubmit={saveHours} className="flex items-end gap-2">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="functionHours">Horas por mês</Label>
              <Input
                id="functionHours"
                type="number"
                step="0.01"
                min="1"
                max="744"
              value={hours}
              onChange={(event) => setHours(event.target.value)}
              disabled={pending || !clientId || !canManage}
            />
          </div>
            <Button type="submit" variant="outline" disabled={pending || !clientId || !canManage}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
              Salvar horas
            </Button>
          </form>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed p-3">
          <p className="text-sm text-muted-foreground">
            Aplicar os encargos e benefícios de referência (76,10% de encargos + R$ 1.551,23 de benefícios).
            Componentes já cadastrados são preservados.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={seedReference}
            disabled={pending || !clientId || !canManage}
          >
            <Plus className="h-4 w-4" aria-hidden />
            Aplicar referência
          </Button>
        </div>
      </section>

      {canManage ? (
        <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
          <div>
          <h2 className="font-semibold">Cadastrar função</h2>
          <p className="mt-1 text-sm text-muted-foreground">
              A função é compartilhada entre obras. Cadastre os salários-base dos níveis utilizados.
            </p>
          </div>
          <form onSubmit={submitFunction} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="functionName">Função</Label>
              <Input
                id="functionName"
                value={newFunction.name}
                onChange={(event) => setNewFunction((current) => ({ ...current, name: event.target.value }))}
                maxLength={120}
                required
                disabled={pending}
                placeholder="Ex.: Soldador"
              />
              </div>
              {FUNCTION_LEVELS.map((level) => (
                <div key={level} className="space-y-1.5">
                  <Label htmlFor={`new-level-${level}`}>Nível {level} — salário-base mensal (R$)</Label>
                  <Input
                    id={`new-level-${level}`}
                    type="number"
                    step="0.01"
                    min="0"
                    value={newFunction.levels[level]}
                    onChange={(event) =>
                      setNewFunction((current) => ({
                        ...current,
                        levels: { ...current.levels, [level]: event.target.value },
                      }))
                    }
                    disabled={pending}
                    placeholder={`Salário do nível ${level}`}
                  />
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Preencha os níveis usados para esta função; pelo menos um salário-base é obrigatório.
            </p>
            <div>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
                Cadastrar função e níveis
              </Button>
            </div>
          </form>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        </section>
      ) : null}

      <section className="space-y-3">
        <div>
          <h2 className="font-semibold">
            {selectedClient
              ? `Funções disponíveis — simulação em ${selectedClient.name}`
              : "Funções globais cadastradas"}
          </h2>
          <p className="text-sm text-muted-foreground">
            Funções globais podem ser usadas em qualquer obra. Cada nível mantém seu salário-base e pode
            ser selecionado na posição ou na solicitação de vaga.
          </p>
        </div>
        {functions.length === 0 ? (
          <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            Nenhuma função cadastrada ou disponível para esta obra.
          </div>
        ) : (
          <ul className="space-y-3">
            {functions.map((fn) => {
              const levels = rolesByFunction.get(fn.id) ?? [];
              const availableLevels = FUNCTION_LEVELS.filter(
                (level) => !levels.some((role) => role.level === level),
              );
              return (
                <li key={fn.id} className="rounded-lg border bg-card">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4">
                    <div className="min-w-0 flex-1">
                      {editingFunctionId === fn.id ? (
                        <form onSubmit={(event) => saveFunction(event, fn)} className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-1.5 sm:col-span-2">
                            <Label htmlFor={`edit-function-${fn.id}`}>Função</Label>
                            <Input
                              id={`edit-function-${fn.id}`}
                              value={functionDraft.name}
                              onChange={(event) =>
                                setFunctionDraft((current) => ({ ...current, name: event.target.value }))
                              }
                              maxLength={120}
                              required
                              disabled={pending}
                            />
                          </div>
                          <div className="flex gap-2 sm:col-span-2">
                            <Button type="submit" size="sm" disabled={pending}>
                              <Save className="h-4 w-4" aria-hidden />
                              Salvar função
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setEditingFunctionId(null)}
                              disabled={pending}
                            >
                              <X className="h-4 w-4" aria-hidden />
                              Cancelar
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <h3 className="font-semibold">{fn.name}</h3>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {levels.length} nível(is) cadastrado(s)
                          </p>
                        </>
                      )}
                    </div>
                    {canManage && editingFunctionId !== fn.id ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => beginEditFunction(fn)}
                        disabled={pending}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden />
                        Editar função
                      </Button>
                    ) : null}
                  </div>

                  <div className="space-y-3 p-4">
                    {levels.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        Adicione ao menos um nível com salário-base para usar esta função nas posições.
                      </p>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
                        {levels.map((role) => (
                          <article key={role.id} className="min-w-0 rounded-md border p-3">
                            {editingLevelId === role.id ? (
                              <LevelForm
                                idPrefix={`edit-level-${role.id}`}
                                showLocation={role.client_id !== null}
                                draft={editLevelDraft}
                                locations={selectedClient?.locations ?? []}
                                pending={pending}
                                onChange={setEditLevelDraft}
                                onSubmit={(event) => saveLevel(event, role)}
                                onCancel={() => setEditingLevelId(null)}
                                submitLabel="Salvar nível"
                              />
                            ) : (
                              <div className="flex h-full flex-col gap-3">
                                <div className="min-w-0">
                                  <p className="font-medium">
                                    <span>Nível {role.level}</span>
                                    {!role.active ? (
                                      <span className="ml-2 text-xs text-muted-foreground">inativo</span>
                                    ) : null}
                                  </p>
                                  <p className="text-sm text-muted-foreground">
                                    Salário-base: {role.base_salary === null
                                      ? "não informado"
                                      : formatCurrency(Number(role.base_salary))}
                                    {role.location_name ? ` · Obra: ${role.location_name}` : ""}
                                  </p>
                                  {role.description ? (
                                    <p className="text-xs text-muted-foreground">{role.description}</p>
                                  ) : null}
                                  <RoleCostLine cost={costByRole.get(roleCostMapKey(role.id, role.allocation_location_id ?? fallbackLocationId))} />
                                </div>
                                {canManage ? (
                                  <div className="mt-auto flex flex-wrap gap-1">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() => beginEditLevel(role)}
                                      disabled={pending}
                                    >
                                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                                      Editar nível
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant={role.active ? "outline" : "secondary"}
                                      onClick={() => toggleLevel(role)}
                                      disabled={pending}
                                    >
                                      {role.active ? "Inativar" : "Reativar"}
                                    </Button>
                                  </div>
                                ) : null}
                              </div>
                            )}
                          </article>
                        ))}
                      </div>
                    )}

                    {canManage && addingLevelTo === fn.id ? (
                      <LevelForm
                        idPrefix={`new-level-${fn.id}`}
                        showLocation={fn.client_id !== null}
                        allowedLevels={availableLevels}
                        draft={levelDraft}
                        locations={selectedClient?.locations ?? []}
                        pending={pending}
                        onChange={setLevelDraft}
                        onSubmit={(event) => submitLevel(event, fn.id)}
                        onCancel={() => {
                          setAddingLevelTo(null);
                          setLevelDraft(EMPTY_LEVEL);
                        }}
                        submitLabel="Cadastrar nível"
                      />
                    ) : null}

                    {canManage && availableLevels.length > 0 && addingLevelTo !== fn.id && editingFunctionId !== fn.id ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setAddingLevelTo(fn.id);
                          setEditingLevelId(null);
                          setLevelDraft(EMPTY_LEVEL);
                        }}
                        disabled={pending}
                      >
                        <Plus className="h-4 w-4" aria-hidden />
                        Adicionar nível
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

function LevelForm({
  idPrefix,
  allowedLevels,
  showLocation,
  draft,
  locations,
  pending,
  onChange,
  onSubmit,
  onCancel,
  submitLabel,
}: {
  idPrefix: string;
  allowedLevels?: readonly string[];
  showLocation: boolean;
  draft: LevelDraft;
  locations: WorkforceCostManagementData["clients"][number]["locations"];
  pending: boolean;
  onChange: (draft: LevelDraft) => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
  submitLabel: string;
}) {
  return (
    <form onSubmit={onSubmit} className="grid gap-3 rounded-md border border-dashed p-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-level`}>Nível</Label>
        {allowedLevels ? (
          <select
            id={`${idPrefix}-level`}
            value={draft.level}
            onChange={(event) => onChange({ ...draft, level: event.target.value })}
            className={SELECT_CLASS}
            required
            disabled={pending}
          >
            <option value="">Selecione</option>
            {allowedLevels.map((level) => (
              <option key={level} value={level}>{level}</option>
            ))}
          </select>
        ) : (
          <Input
            id={`${idPrefix}-level`}
            value={draft.level}
            onChange={(event) => onChange({ ...draft, level: event.target.value })}
            maxLength={60}
            required
            disabled={pending}
          />
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-salary`}>Salário-base mensal (R$)</Label>
        <Input
          id={`${idPrefix}-salary`}
          type="number"
          step="0.01"
          min="0"
          value={draft.baseSalary}
          onChange={(event) => onChange({ ...draft, baseSalary: event.target.value })}
          required
          disabled={pending}
        />
      </div>
      {showLocation ? <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-location`}>Sub-Obra padrão</Label>
        <select
          id={`${idPrefix}-location`}
          value={draft.allocationLocationId}
          onChange={(event) => onChange({ ...draft, allocationLocationId: event.target.value })}
          className={SELECT_CLASS}
          disabled={pending}
        >
          <option value="">Sem obra padrão</option>
          {locations.map((location) => (
            <option key={location.id} value={location.id}>{location.name}</option>
          ))}
        </select>
      </div> : null}
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-description`}>Descrição do nível</Label>
        <Input
          id={`${idPrefix}-description`}
          value={draft.description}
          onChange={(event) => onChange({ ...draft, description: event.target.value })}
          maxLength={2000}
          disabled={pending}
        />
      </div>
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
          {submitLabel}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={pending}>
          <X className="h-4 w-4" aria-hidden />
          Cancelar
        </Button>
      </div>
    </form>
  );
}

function RoleCostLine({ cost }: { cost: RoleCost | undefined }) {
  if (!cost || !cost.configured) {
    return <p className="mt-1 text-xs text-muted-foreground">Informe o salário-base para calcular o custo mensal.</p>;
  }
  const charges = roundMoney(cost.charges + cost.otherExpenses);
  return (
    <p className="mt-1 text-xs text-muted-foreground">
      Custo mensal estimado {formatCurrency(cost.monthlyTotal)} · hora {formatCurrency(cost.hourlyCost)} ·
      encargos {formatPercent(cost.baseSalary > 0 ? charges / cost.baseSalary : 0)} · benefícios{" "}
      {formatCurrency(cost.benefits)}
    </p>
  );
}
