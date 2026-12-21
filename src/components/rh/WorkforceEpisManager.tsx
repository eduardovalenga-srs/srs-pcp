"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  clearWorkforceRoleGroupEpiOverrideAction,
  deleteWorkforceEpiAction,
  saveWorkforceEpiAction,
  saveWorkforceRoleGroupEpisAction,
  setWorkforceEpiActiveAction,
} from "@/lib/actions/workforce-epi.actions";
import type {
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
  WorkforceEpiFrequencyValue,
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
  WorkforceRoleSubworkEpiOverrideRow,
  WorkforceRoleSubworkEpiRow,
} from "@/lib/types/database";
import { groupWorkforceRolesByCargo } from "@/lib/types/workforce-allocation";
import {
  hasWorkforceRoleSubworkEpiOverride,
  WORKFORCE_EPI_FREQUENCY_LABEL,
} from "@/lib/workforce-epis";
import { formatCurrency } from "@/lib/workforce-costs";

type EpiDraft = {
  id: string | null;
  name: string;
  ca: string;
  estimatedValue: string;
};

const EMPTY_DRAFT: EpiDraft = { id: null, name: "", ca: "", estimatedValue: "" };
const FREQUENCIES = Object.keys(
  WORKFORCE_EPI_FREQUENCY_LABEL,
) as WorkforceEpiFrequencyValue[];
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

function baseAssignmentDraftForRole(
  roleId: string,
  roleEpis: WorkforceRoleEpiRow[],
): Record<string, WorkforceEpiFrequencyValue> {
  return Object.fromEntries(
    roleEpis
      .filter((item) => item.role_id === roleId)
      .map((item) => [item.epi_id, item.replacement_frequency]),
  );
}

function subworkAssignmentDraftForRole(
  roleId: string,
  subworkId: string,
  subworkEpis: WorkforceRoleSubworkEpiRow[],
): Record<string, WorkforceEpiFrequencyValue> {
  return Object.fromEntries(
    subworkEpis
      .filter((item) => item.role_id === roleId && item.subwork_id === subworkId)
      .map((item) => [item.epi_id, item.replacement_frequency]),
  );
}

function effectiveAssignmentDraftForRole(input: {
  roleId: string;
  subworkId: string;
  roleEpis: WorkforceRoleEpiRow[];
  subworkEpis: WorkforceRoleSubworkEpiRow[];
  subworkOverrides: WorkforceRoleSubworkEpiOverrideRow[];
}): Record<string, WorkforceEpiFrequencyValue> {
  if (
    input.subworkId &&
    hasWorkforceRoleSubworkEpiOverride(
      input.subworkOverrides,
      input.roleId,
      input.subworkId,
    )
  ) {
    return subworkAssignmentDraftForRole(
      input.roleId,
      input.subworkId,
      input.subworkEpis,
    );
  }
  return baseAssignmentDraftForRole(input.roleId, input.roleEpis);
}

function sameAssignments(
  left: Record<string, WorkforceEpiFrequencyValue>,
  right: Record<string, WorkforceEpiFrequencyValue>,
): boolean {
  const leftEntries = Object.entries(left);
  return (
    leftEntries.length === Object.keys(right).length
    && leftEntries.every(([epiId, frequency]) => right[epiId] === frequency)
  );
}

export function WorkforceEpisManager({
  epis,
  roles,
  works,
  subworks,
  roleEpis,
  subworkEpis,
  subworkOverrides,
  canManage,
}: {
  epis: WorkforceEpiRow[];
  roles: WorkforceAllocationRoleRow[];
  works: WorkforceAllocationWorkRow[];
  subworks: WorkforceAllocationSubworkRow[];
  roleEpis: WorkforceRoleEpiRow[];
  subworkEpis: WorkforceRoleSubworkEpiRow[];
  subworkOverrides: WorkforceRoleSubworkEpiOverrideRow[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<EpiDraft>(EMPTY_DRAFT);
  const [search, setSearch] = useState("");
  const [workId, setWorkId] = useState(works.find((work) => work.active)?.id ?? "");
  const workSubworks = useMemo(
    () =>
      subworks.filter((subwork) => subwork.work_id === workId && subwork.active),
    [subworks, workId],
  );
  const workGroups = useMemo(
    () => groupWorkforceRolesByCargo(roles.filter((role) => role.work_id === workId)),
    [roles, workId],
  );
  const [groupKey, setGroupKey] = useState(workGroups[0]?.key ?? "");
  const [subworkId, setSubworkId] = useState("");
  const selectedGroup = workGroups.find((group) => group.key === groupKey) ?? workGroups[0];
  const groupRoleIds = useMemo(
    () => new Set(selectedGroup?.roles.map((role) => role.id) ?? []),
    [selectedGroup],
  );
  const representativeRoleId = selectedGroup?.roles[0]?.id ?? "";
  const [assignmentSearch, setAssignmentSearch] = useState("");
  const scopeKey = selectedGroup ? `${selectedGroup.key}::${subworkId || "default"}` : "";
  const [assignmentsDraft, setAssignmentsDraft] = useState<{
    scopeKey: string;
    items: Record<string, WorkforceEpiFrequencyValue>;
  }>(() => {
    const firstGroup = workGroups[0];
    return {
      scopeKey: firstGroup ? `${firstGroup.key}::default` : "",
      items: baseAssignmentDraftForRole(firstGroup?.roles[0]?.id ?? "", roleEpis),
    };
  });

  // Mantém a edição local no cargo/sub-obra selecionados; ao trocar de escopo,
  // a lista volta a ser a efetiva do novo escopo, sem efeito de sincronização.
  const assignments =
    assignmentsDraft.scopeKey === scopeKey
      ? assignmentsDraft.items
      : effectiveAssignmentDraftForRole({
          roleId: representativeRoleId,
          subworkId,
          roleEpis,
          subworkEpis,
          subworkOverrides,
        });

  function updateAssignments(
    updater: (
      current: Record<string, WorkforceEpiFrequencyValue>,
    ) => Record<string, WorkforceEpiFrequencyValue>,
  ) {
    setAssignmentsDraft({
      scopeKey,
      items: updater(assignments),
    });
  }

  const selectedSubwork = workSubworks.find((subwork) => subwork.id === subworkId);
  const overrideExists = Boolean(
    subworkId &&
      representativeRoleId &&
      hasWorkforceRoleSubworkEpiOverride(subworkOverrides, representativeRoleId, subworkId),
  );

  const divergentLevels = useMemo(() => {
    if (!selectedGroup || selectedGroup.roles.length <= 1) return [];
    const effectiveForRole = (roleId: string) =>
      effectiveAssignmentDraftForRole({
        roleId,
        subworkId,
        roleEpis,
        subworkEpis,
        subworkOverrides,
      });
    const reference = effectiveForRole(selectedGroup.roles[0].id);
    return selectedGroup.roles
      .slice(1)
      .filter((role) => !sameAssignments(reference, effectiveForRole(role.id)))
      .map((role) => role.level);
  }, [selectedGroup, subworkId, roleEpis, subworkEpis, subworkOverrides]);

  const scopeAssignedEpis = useMemo(
    () => [
      ...roleEpis.filter((item) => groupRoleIds.has(item.role_id)),
      ...(subworkId
        ? subworkEpis.filter(
            (item) => groupRoleIds.has(item.role_id) && item.subwork_id === subworkId,
          )
        : []),
    ],
    [roleEpis, subworkEpis, groupRoleIds, subworkId],
  );
  const filteredEpis = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("pt-BR");
    return epis.filter((epi) =>
      `${epi.name} ${epi.ca}`.toLocaleLowerCase("pt-BR").includes(query),
    );
  }, [epis, search]);
  const assignmentEpis = useMemo(() => {
    const query = assignmentSearch.trim().toLocaleLowerCase("pt-BR");
    return epis
      .filter(
        (epi) =>
          epi.active || scopeAssignedEpis.some((assignment) => assignment.epi_id === epi.id),
      )
      .filter((epi) =>
        `${epi.name} ${epi.ca}`.toLocaleLowerCase("pt-BR").includes(query),
      )
      .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
  }, [epis, scopeAssignedEpis, assignmentSearch]);

  function resetDraft() {
    setDraft(EMPTY_DRAFT);
  }

  function saveEpi(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      const result = await saveWorkforceEpiAction({
        ...draft,
        estimatedValue: draft.estimatedValue.trim() ? Number(draft.estimatedValue) : null,
      });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      resetDraft();
      router.refresh();
    });
  }

  function toggleEpi(epi: WorkforceEpiRow) {
    startTransition(async () => {
      const result = await setWorkforceEpiActiveAction({ id: epi.id, active: !epi.active });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  function removeEpi(epi: WorkforceEpiRow) {
    if (!window.confirm(`Excluir o EPI “${epi.name}” (CA ${epi.ca})?`)) return;
    startTransition(async () => {
      const result = await deleteWorkforceEpiAction({ id: epi.id });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      if (draft.id === epi.id) resetDraft();
      router.refresh();
    });
  }

  function saveGroupEpis(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedGroup) return;
    startTransition(async () => {
      const result = await saveWorkforceRoleGroupEpisAction({
        roleIds: selectedGroup.roles.map((role) => role.id),
        subworkId: subworkId || null,
        items: Object.entries(assignments).map(([epiId, replacementFrequency]) => ({
          epiId,
          replacementFrequency,
        })),
      });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  function clearOverride() {
    if (!selectedGroup || !subworkId) return;
    if (
      !window.confirm(
        `Restaurar a lista padrão do cargo na sub-obra “${selectedSubwork?.name ?? ""}”?`,
      )
    ) {
      return;
    }
    startTransition(async () => {
      const result = await clearWorkforceRoleGroupEpiOverrideAction({
        roleIds: selectedGroup.roles.map((role) => role.id),
        subworkId,
      });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      setAssignmentsDraft({
        scopeKey,
        items: baseAssignmentDraftForRole(representativeRoleId, roleEpis),
      });
      router.refresh();
    });
  }

  function changeWork(nextWorkId: string) {
    const nextGroups = groupWorkforceRolesByCargo(
      roles.filter((role) => role.work_id === nextWorkId),
    );
    setWorkId(nextWorkId);
    setSubworkId("");
    setGroupKey(nextGroups[0]?.key ?? "");
  }

  function changeGroup(nextGroupKey: string) {
    setGroupKey(nextGroupKey);
  }

  function startEditing(epi: WorkforceEpiRow) {
    setDraft({
      id: epi.id,
      name: epi.name,
      ca: epi.ca,
      estimatedValue:
        epi.estimated_value === null || epi.estimated_value === undefined
          ? ""
          : String(epi.estimated_value),
    });
    document.getElementById("workforce-epi-name")?.focus();
  }

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Catálogo de EPIs</h2>
          <p className="text-sm text-muted-foreground">
            Cadastre o nome, o CA e o valor estimado. Preços pendentes não entram no cálculo da DRE.
          </p>
        </div>

        {canManage ? (
          <form onSubmit={saveEpi} className="grid gap-4 rounded-lg border bg-card p-4 md:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="workforce-epi-name">Nome do EPI</Label>
              <Input
                id="workforce-epi-name"
                value={draft.name}
                onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
                maxLength={160}
                required
                disabled={pending}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="workforce-epi-ca">CA</Label>
              <Input
                id="workforce-epi-ca"
                value={draft.ca}
                onChange={(event) => setDraft((current) => ({ ...current, ca: event.target.value }))}
                maxLength={120}
                placeholder="Ex.: 33135, NA ou SEM CA"
                required
                disabled={pending}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="workforce-epi-value">Valor estimado (R$)</Label>
              <Input
                id="workforce-epi-value"
                type="number"
                min="0"
                step="0.01"
                value={draft.estimatedValue}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, estimatedValue: event.target.value }))
                }
                placeholder="Deixe vazio enquanto não souber"
                disabled={pending}
              />
            </div>
            <div className="flex items-end gap-2">
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                {draft.id ? "Salvar alterações" : "Cadastrar EPI"}
              </Button>
              {draft.id ? (
                <Button type="button" variant="outline" onClick={resetDraft} disabled={pending}>
                  <X className="h-4 w-4" aria-hidden />
                  Cancelar
                </Button>
              ) : null}
            </div>
          </form>
        ) : null}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            {epis.length} EPI(s) cadastrados · {epis.filter((epi) => epi.active).length} ativo(s)
          </p>
          <Input
            aria-label="Buscar EPI por nome ou CA"
            className="sm:max-w-xs"
            placeholder="Buscar por nome ou CA"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>

        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[650px] text-sm">
            <thead className="border-b bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">EPI</th>
                <th className="px-3 py-2 font-medium">CA</th>
                <th className="px-3 py-2 text-right font-medium">Valor estimado</th>
                <th className="px-3 py-2 font-medium">Situação</th>
                {canManage ? <th className="px-3 py-2 text-right font-medium">Ações</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y">
              {filteredEpis.length === 0 ? (
                <tr>
                  <td colSpan={canManage ? 5 : 4} className="px-3 py-8 text-center text-muted-foreground">
                    Nenhum EPI encontrado.
                  </td>
                </tr>
              ) : (
                filteredEpis.map((epi) => (
                  <tr key={epi.id} className={!epi.active ? "text-muted-foreground" : undefined}>
                    <td className="px-3 py-2 font-medium">{epi.name}</td>
                    <td className="px-3 py-2">{epi.ca}</td>
                    <td className="px-3 py-2 text-right">
                      {epi.estimated_value === null
                        ? <span className="text-amber-700 dark:text-amber-300">Pendente</span>
                        : formatCurrency(Number(epi.estimated_value))}
                    </td>
                    <td className="px-3 py-2">{epi.active ? "Ativo" : "Inativo"}</td>
                    {canManage ? (
                      <td className="px-3 py-2">
                        <div className="flex justify-end gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => startEditing(epi)}
                            disabled={pending}
                            aria-label={`Editar ${epi.name}`}
                          >
                            <Pencil className="h-4 w-4" aria-hidden />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => toggleEpi(epi)}
                            disabled={pending}
                          >
                            {epi.active ? "Inativar" : "Reativar"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => removeEpi(epi)}
                            disabled={pending}
                            aria-label={`Excluir ${epi.name}`}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden />
                          </Button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-4 border-t pt-6">
        <div>
          <h2 className="text-lg font-semibold">EPIs necessários por cargo</h2>
          <p className="text-sm text-muted-foreground">
            Configure a lista padrão do cargo, replicada para todos os níveis, ou uma lista
            específica para uma sub-obra. A lista específica substitui a padrão apenas para os
            funcionários alocados naquela sub-obra. O custo mensal considera uma unidade por
            funcionário em cada ciclo de troca.
          </p>
        </div>

        {roles.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
            Cadastre cargos na Estrutura Atual antes de configurar os EPIs.
          </p>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="workforce-epi-work">Obra</Label>
                <select
                  id="workforce-epi-work"
                  className={selectClass}
                  value={workId}
                  onChange={(event) => changeWork(event.target.value)}
                  disabled={pending}
                >
                  {works.filter((work) => work.active).map((work) => (
                    <option key={work.id} value={work.id}>{work.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="workforce-epi-role">Cargo / níveis</Label>
                <select
                  id="workforce-epi-role"
                  className={selectClass}
                  value={selectedGroup?.key ?? ""}
                  onChange={(event) => changeGroup(event.target.value)}
                  disabled={pending || workGroups.length === 0}
                >
                  {workGroups.map((group) => (
                    <option key={group.key} value={group.key}>
                      {group.name} — níveis {group.roles.map((role) => role.level).join(", ")}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="workforce-epi-subwork">Abrangência dos EPIs</Label>
                <select
                  id="workforce-epi-subwork"
                  className={selectClass}
                  value={subworkId}
                  onChange={(event) => setSubworkId(event.target.value)}
                  disabled={pending || workSubworks.length === 0}
                >
                  <option value="">Lista padrão do cargo (todas as sub-obras)</option>
                  {workSubworks.map((subwork) => (
                    <option key={subwork.id} value={subwork.id}>
                      {subwork.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedGroup ? (
              <form onSubmit={saveGroupEpis} className="space-y-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-medium">
                      {selectedGroup.name}
                      {selectedSubwork ? ` · ${selectedSubwork.name}` : " · lista padrão"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Níveis: {selectedGroup.roles.map((role) => role.level).join(", ")}
                    </p>
                  </div>
                  <Input
                    aria-label="Buscar EPI para vincular ao cargo"
                    className="sm:max-w-xs"
                    placeholder="Filtrar EPIs"
                    value={assignmentSearch}
                    onChange={(event) => setAssignmentSearch(event.target.value)}
                  />
                </div>

                {subworkId ? (
                  <p
                    className={
                      overrideExists
                        ? "rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                        : "rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200"
                    }
                  >
                    {overrideExists
                      ? "Esta sub-obra possui uma lista específica, que substitui a lista padrão do cargo."
                      : "Esta sub-obra ainda usa a lista padrão do cargo. Ao salvar, será criada uma lista específica para ela."}
                  </p>
                ) : (
                  <p className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                    Lista padrão usada por todas as sub-obras que não tenham uma lista específica.
                  </p>
                )}

                {divergentLevels.length > 0 ? (
                  <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                    Os níveis {divergentLevels.join(", ")} têm EPIs diferentes dos demais
                    {selectedSubwork ? ` na sub-obra ${selectedSubwork.name}` : " na lista padrão"}.
                    A lista abaixo é do nível {selectedGroup.roles[0].level} e, ao salvar, será
                    replicada para todos os níveis.
                  </p>
                ) : null}

                <div className="overflow-x-auto rounded-lg border bg-card">
                  <table className="w-full min-w-[880px] text-sm">
                    <thead className="border-b bg-muted/40 text-left">
                      <tr>
                        <th className="px-3 py-2 font-medium">Necessário</th>
                        <th className="px-3 py-2 font-medium">EPI / CA</th>
                        <th className="px-3 py-2 font-medium">Frequência de troca</th>
                        <th className="px-3 py-2 text-right font-medium">Valor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {assignmentEpis.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-3 py-8 text-center text-muted-foreground">
                            Nenhum EPI encontrado.
                          </td>
                        </tr>
                      ) : (
                        assignmentEpis.map((epi) => {
                          const frequency = assignments[epi.id];
                          return (
                            <tr key={epi.id}>
                              <td className="px-3 py-2">
                                <input
                                  type="checkbox"
                                  aria-label={`Necessário: ${epi.name}`}
                                  checked={Boolean(frequency)}
                                  disabled={!canManage || pending}
                                  onChange={(event) =>
                                    updateAssignments((current) => {
                                      const next = { ...current };
                                      if (event.target.checked) next[epi.id] = "MENSAL";
                                      else delete next[epi.id];
                                      return next;
                                    })
                                  }
                                  className="h-4 w-4 accent-primary"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <span className="font-medium">{epi.name}</span>
                                <span className="block text-xs text-muted-foreground">
                                  CA {epi.ca}{epi.active ? "" : " · inativo"}
                                </span>
                              </td>
                              <td className="px-3 py-2">
                                {frequency ? (
                                  <fieldset disabled={!canManage || pending}>
                                    <legend className="sr-only">Frequência de troca para {epi.name}</legend>
                                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                                      {FREQUENCIES.map((value) => (
                                        <label key={value} className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs">
                                          <input
                                            type="radio"
                                            name={`epi-frequency-${selectedGroup.key}-${subworkId || "default"}-${epi.id}`}
                                            value={value}
                                            checked={frequency === value}
                                            onChange={() =>
                                              updateAssignments((current) => ({ ...current, [epi.id]: value }))
                                            }
                                            className="h-3.5 w-3.5 accent-primary"
                                          />
                                          {WORKFORCE_EPI_FREQUENCY_LABEL[value]}
                                        </label>
                                      ))}
                                    </div>
                                  </fieldset>
                                ) : <span className="text-muted-foreground">—</span>}
                              </td>
                              <td className="px-3 py-2 text-right">
                                {epi.estimated_value === null
                                  ? <span className="text-amber-700 dark:text-amber-300">Pendente</span>
                                  : formatCurrency(Number(epi.estimated_value))}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                {canManage ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      {subworkId
                        ? overrideExists
                          ? `${selectedGroup.roles.length} nível(is) usam esta lista específica nesta sub-obra.`
                          : `Ao salvar, esta lista substituirá a padrão nesta sub-obra para ${selectedGroup.roles.length} nível(is).`
                        : `${selectedGroup.roles.length} nível(is) receberão esta lista padrão.`}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {subworkId && overrideExists ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={clearOverride}
                          disabled={pending}
                        >
                          <X className="h-4 w-4" aria-hidden />
                          Restaurar lista padrão
                        </Button>
                      ) : null}
                      <Button type="submit" disabled={pending || !selectedGroup.roles.length}>
                        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
                        {subworkId ? "Salvar EPIs da sub-obra" : "Salvar EPIs do cargo"}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </form>
            ) : (
              <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
                Nenhum cargo cadastrado para a obra selecionada.
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
