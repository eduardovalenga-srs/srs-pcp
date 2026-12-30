"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, PackageCheck, PackagePlus, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { WorkforceHourlySalesManager } from "@/components/rh/WorkforceHourlySalesManager";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  createWorkforceRoleAction,
  deleteWorkforceRoleGroupAction,
  saveWorkforceAllocationCostSettingsAction,
  saveWorkforceRoleSubworkSalaryAction,
  updateWorkforceRoleGroupAction,
} from "@/lib/actions/workforce-allocation.actions";
import {
  WORKFORCE_ROLE_LEVELS,
  WORKFORCE_ROLE_BASE_LEVEL,
  compareWorkforceRoleLevels,
  groupWorkforceRolesByCargo,
  type WorkforceAllocationAssignment,
  type WorkforceAllocationRole,
  type WorkforceAllocationSubwork,
  type WorkforceAllocationWork,
  type WorkforceRoleLevel,
} from "@/lib/types/workforce-allocation";
import type {
  WorkforceAllocationRoleBillingPriceRow,
  WorkforceAllocationRoleSubworkSalaryRow,
  WorkforceEpiFrequencyValue,
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
} from "@/lib/types/database";
import { formatCurrency } from "@/lib/workforce-costs";
import { calculateWorkforceRoleSalaries } from "@/lib/workforce-role-salaries";
import { WORKFORCE_EPI_FREQUENCY_LABEL } from "@/lib/workforce-epis";
import { saveWorkforceGlobalRoleEpisAction } from "@/lib/actions/workforce-epi.actions";
import type { WorkforceRoleSubworkCostSuggestion } from "@/lib/workforce-billing-prices";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
const EPI_FREQUENCY_INTERVAL: Record<WorkforceEpiFrequencyValue, number> = {
  DIARIA: 1,
  SEMANAL: 2,
  MENSAL: 3,
  TRIMESTRAL: 4,
  SEMESTRAL: 5,
};
const EPI_FREQUENCIES = Object.keys(
  WORKFORCE_EPI_FREQUENCY_LABEL,
) as WorkforceEpiFrequencyValue[];

type EditDraft = {
  groupKey: string;
  roleIds: string[];
  name: string;
  subworkId: string;
  description: string;
  levels: string[];
  salaries: Record<string, string>;
  baseSalary: string;
};

function uniqueGroupLevels(roles: WorkforceAllocationRole[]): string[] {
  const present = new Map<string, string>();
  for (const role of roles) {
    const normalized = role.level.trim().toUpperCase();
    if (!present.has(normalized)) present.set(normalized, role.level.trim());
  }
  const extras = [...present.values()]
    .filter(
      (level) =>
        !WORKFORCE_ROLE_LEVELS.includes(level.toUpperCase() as WorkforceRoleLevel),
    )
    .sort(compareWorkforceRoleLevels);
  return [...WORKFORCE_ROLE_LEVELS, ...extras];
}

export function WorkforceAllocationRolesManager({
  works,
  subworks,
  roles,
  billingPrices,
  costSuggestions,
  subworkSalaries,
  assignments,
  epis,
  roleEpis,
  hoursByWork,
  canManage,
  canViewEpis,
  canManageEpis,
  canManageCosts,
}: {
  works: WorkforceAllocationWork[];
  subworks: WorkforceAllocationSubwork[];
  roles: WorkforceAllocationRole[];
  billingPrices: WorkforceAllocationRoleBillingPriceRow[];
  costSuggestions: Record<string, WorkforceRoleSubworkCostSuggestion>;
  subworkSalaries: WorkforceAllocationRoleSubworkSalaryRow[];
  assignments: WorkforceAllocationAssignment[];
  epis: WorkforceEpiRow[];
  roleEpis: WorkforceRoleEpiRow[];
  hoursByWork: Record<string, number>;
  canManage: boolean;
  canViewEpis: boolean;
  canManageEpis: boolean;
  canManageCosts: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [workId, setWorkId] = useState(works.find((work) => work.active)?.id ?? "");
  const [subworkId, setSubworkId] = useState("");
  const [name, setName] = useState("");
  const [baseSalary, setBaseSalary] = useState("");
  const [description, setDescription] = useState("");
  const [hoursDrafts, setHoursDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [editError, setEditError] = useState("");
  const [epiGroup, setEpiGroup] = useState<{
    name: string;
  } | null>(null);
  const [epiDraft, setEpiDraft] = useState<Record<string, WorkforceEpiFrequencyValue>>({});
  const [epiSearch, setEpiSearch] = useState("");
  const [salaryDraft, setSalaryDraft] = useState<{
    roleId: string;
    subworkId: string;
    baseSalary: string;
  } | null>(null);
  const savedHours = hoursByWork[workId] ?? 160;
  const hours = hoursDrafts[workId] ?? String(savedHours >= 170 ? 180 : 160);

  const workSubworks = useMemo(
    () => subworks.filter((subwork) => subwork.work_id === workId && subwork.active),
    [subworks, workId],
  );
  const workRoleGroups = useMemo(
    () => groupWorkforceRolesByCargo(roles.filter((role) => role.work_id === workId)),
    [roles, workId],
  );
  // Níveis legados/livres ganham colunas extras depois dos níveis oficiais.
  const extraLevels = useMemo(() => {
    const byNormalized = new Map<string, string>();
    for (const group of workRoleGroups) {
      for (const role of group.roles) {
        const normalized = role.level.trim().toUpperCase();
        if (
          !WORKFORCE_ROLE_LEVELS.includes(normalized as WorkforceRoleLevel)
          && !byNormalized.has(normalized)
        ) {
          byNormalized.set(normalized, role.level);
        }
      }
    }
    return [...byNormalized.values()].sort(compareWorkforceRoleLevels);
  }, [workRoleGroups]);
  const parsedBaseSalary = Number(baseSalary);
  const salaryPreview =
    baseSalary.trim() && Number.isFinite(parsedBaseSalary) && parsedBaseSalary >= 0
      ? calculateWorkforceRoleSalaries(parsedBaseSalary)
      : null;
  const parsedEditBaseSalary = Number(editDraft?.baseSalary);
  const editSalaryPreview =
    editDraft?.baseSalary.trim() &&
    Number.isFinite(parsedEditBaseSalary) &&
    parsedEditBaseSalary >= 0
      ? calculateWorkforceRoleSalaries(parsedEditBaseSalary)
      : null;
  const availableRoleEpis = useMemo(() => {
    const query = epiSearch.trim().toLocaleLowerCase("pt-BR");
    return epis
      .filter((epi) => epi.active || Boolean(epiDraft[epi.id]))
      .filter((epi) =>
        `${epi.name} ${epi.ca}`.toLocaleLowerCase("pt-BR").includes(query),
      )
      .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
  }, [epis, epiDraft, epiSearch]);

  function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    startTransition(async () => {
      const result = await createWorkforceRoleAction({
        workId,
        subworkId: subworkId || null,
        name,
        baseSalary: Number(baseSalary),
        description: description || null,
      });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      setName("");
      setBaseSalary("");
      setDescription("");
      toast.success(result.message);
      router.refresh();
    });
  }

  function startEditing(group: {
    key: string;
    name: string;
    roles: WorkforceAllocationRole[];
  }) {
    const levels = uniqueGroupLevels(group.roles).filter(
      (level) => level !== WORKFORCE_ROLE_BASE_LEVEL,
    );
    const salaries: Record<string, string> = {};
    for (const level of levels) {
      const role = roleAtLevel(group, level);
      salaries[level] =
        role?.base_salary === null || role?.base_salary === undefined
          ? ""
          : String(role.base_salary);
    }
    setEditError("");
    setEditDraft({
      groupKey: group.key,
      roleIds: group.roles.map((role) => role.id),
      name: group.name,
      subworkId: group.roles[0]?.subwork_id ?? "",
      description: group.roles[0]?.description ?? "",
      levels,
      salaries,
      baseSalary:
        roleAtLevel(group, WORKFORCE_ROLE_BASE_LEVEL)?.base_salary === null ||
        roleAtLevel(group, WORKFORCE_ROLE_BASE_LEVEL)?.base_salary === undefined
          ? ""
          : String(roleAtLevel(group, WORKFORCE_ROLE_BASE_LEVEL)?.base_salary),
    });
  }

  function closeEditing() {
    setEditDraft(null);
    setEditError("");
  }

  function saveEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editDraft) return;
    setEditError("");
    startTransition(async () => {
      const result = await updateWorkforceRoleGroupAction({
        roleIds: editDraft.roleIds,
        subworkId: editDraft.subworkId || null,
        name: editDraft.name,
        description: editDraft.description || null,
        baseSalary: editDraft.baseSalary.trim() === "" ? null : Number(editDraft.baseSalary),
      });
      if (!result.success) {
        setEditError(result.message);
        toast.error(result.message);
        return;
      }
      closeEditing();
      toast.success(result.message);
      router.refresh();
    });
  }

  function removeGroup(group: { key: string; name: string; roles: WorkforceAllocationRole[] }) {
    if (
      !window.confirm(
        `Excluir o cargo “${group.name}” e todos os seus níveis? Esta ação não pode ser desfeita.`,
      )
    ) {
      return;
    }
    startTransition(async () => {
      const result = await deleteWorkforceRoleGroupAction({
        roleIds: group.roles.map((role) => role.id),
      });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      if (editDraft?.groupKey === group.key) closeEditing();
      toast.success(result.message);
      router.refresh();
    });
  }

  function saveHours(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      const result = await saveWorkforceAllocationCostSettingsAction({
        workId,
        hoursPerMonth: Number(hours),
      });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  function openSalaryEditor() {
    const role = workRoleGroups
      .flatMap((group) => group.roles)
      .find((entry) => entry.active);
    if (!role) return;
    const eligibleSubworks = workSubworks.filter(
      (subwork) => !role.subwork_id || role.subwork_id === subwork.id,
    );
    const selectedSubwork = eligibleSubworks[0];
    if (!selectedSubwork) return;
    const currentSalary = subworkSalaries.find(
      (salary) =>
        salary.role_id === role.id && salary.subwork_id === selectedSubwork.id,
    );
    setSalaryDraft({
      roleId: role.id,
      subworkId: selectedSubwork.id,
      baseSalary: currentSalary ? String(currentSalary.base_salary) : "",
    });
  }

  function saveSubworkSalary(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!salaryDraft) return;
    startTransition(async () => {
      const result = await saveWorkforceRoleSubworkSalaryAction({
        roleId: salaryDraft.roleId,
        subworkId: salaryDraft.subworkId,
        baseSalary: salaryDraft.baseSalary.trim() ? Number(salaryDraft.baseSalary) : null,
      });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      setSalaryDraft(null);
      toast.success(result.message);
      router.refresh();
    });
  }

  function openEpiManager(group: {
    key: string;
    name: string;
    roles: WorkforceAllocationRole[];
  }) {
    const roleIds = group.roles.map((role) => role.id);
    const nextDraft: Record<string, WorkforceEpiFrequencyValue> = {};
    for (const assignment of roleEpis) {
      if (!roleIds.includes(assignment.role_id)) continue;
      const current = nextDraft[assignment.epi_id];
      if (
        !current ||
        EPI_FREQUENCY_INTERVAL[assignment.replacement_frequency] >
          EPI_FREQUENCY_INTERVAL[current]
      ) {
        nextDraft[assignment.epi_id] = assignment.replacement_frequency;
      }
    }
    setEpiGroup({ name: group.name });
    setEpiDraft(nextDraft);
    setEpiSearch("");
  }

  function saveGlobalRoleEpis(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!epiGroup) return;
    startTransition(async () => {
      const result = await saveWorkforceGlobalRoleEpisAction({
        roleName: epiGroup.name,
        items: Object.entries(epiDraft).map(([epiId, replacementFrequency]) => ({
          epiId,
          replacementFrequency,
        })),
      });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      setEpiGroup(null);
      router.refresh();
    });
  }

  function groupSubworkLabel(group: { roles: WorkforceAllocationRole[] }): string {
    const names = new Set(
      group.roles.map(
        (role) =>
          subworks.find((subwork) => subwork.id === role.subwork_id)?.name ?? "Toda a obra",
      ),
    );
    return [...names].join(" · ");
  }

  function roleAtLevel(
    group: { roles: WorkforceAllocationRole[] },
    level: string,
  ): WorkforceAllocationRole | undefined {
    const normalized = level.trim().toUpperCase();
    return group.roles.find((role) => role.level.trim().toUpperCase() === normalized);
  }

  const roleById = new Map(
    workRoleGroups.flatMap((group) => group.roles.map((role) => [role.id, role] as const)),
  );
  const workSalaryRows = subworkSalaries.filter((salary) => salary.work_id === workId);
  const salaryEditorRole = salaryDraft ? roleById.get(salaryDraft.roleId) : undefined;
  const salaryEditorGroup = salaryEditorRole
    ? workRoleGroups.find((group) => group.roles.some((role) => role.id === salaryEditorRole.id))
    : undefined;
  const salaryEditorSubworks = salaryEditorRole
    ? workSubworks.filter(
        (subwork) =>
          !salaryEditorRole.subwork_id || salaryEditorRole.subwork_id === subwork.id,
      )
    : [];

  function renderLevelCell(role: WorkforceAllocationRole | undefined) {
    if (!role) {
      return <span className="text-muted-foreground">—</span>;
    }
    return (
      <div className="flex flex-col items-end gap-1">
        <span className={role.active ? "font-medium" : "font-medium text-muted-foreground"}>
          {role.base_salary === null
            ? "Sem salário"
            : formatCurrency(Number(role.base_salary))}
        </span>
        {role.active ? null : (
          <span className="text-xs text-muted-foreground">inativo</span>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {works.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
          Cadastre uma obra na aba Alocações → Estrutura Atual antes de cadastrar cargos.
        </p>
      ) : (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="workforce-role-work">Obra da Estrutura Atual</Label>
            <select
              id="workforce-role-work"
              className={selectClass}
              value={workId}
              onChange={(event) => {
                setWorkId(event.target.value);
                setSubworkId("");
                closeEditing();
              }}
              disabled={pending}
            >
              {works.map((work) => (
                <option key={work.id} value={work.id} disabled={!work.active}>
                  {work.name}{work.active ? "" : " (inativa)"}
                </option>
              ))}
            </select>
          </div>

          {canManageCosts ? (
            <form onSubmit={saveHours} className="flex items-end gap-2 sm:col-span-2">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="workforce-allocation-hours">Jornada mensal para custos e venda</Label>
                <select
                  id="workforce-allocation-hours"
                  value={hours}
                  className={selectClass}
                  onChange={(event) =>
                    setHoursDrafts((current) => ({ ...current, [workId]: event.target.value }))
                  }
                  disabled={pending || !workId}
                >
                  <option value="160">160 horas</option>
                  <option value="180">180 horas</option>
                </select>
              </div>
              <Button type="submit" variant="outline" disabled={pending || !workId || !hours}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                Salvar horas
              </Button>
            </form>
          ) : null}

          <Tabs defaultValue="cargos" className="space-y-4">
            <TabsList>
              <TabsTrigger value="cargos">Cargos e salários</TabsTrigger>
              <TabsTrigger value="venda">Venda por hora</TabsTrigger>
            </TabsList>
            <TabsContent value="cargos" className="space-y-5">
          {canManage ? (
            <form onSubmit={create} className="grid gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="workforce-role-name">Cargo / função</Label>
                <Input
                  id="workforce-role-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={120}
                  required
                  disabled={pending || !workId}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="workforce-role-salary-I-A">
                  Nível I-A — salário-base mensal (R$)
                </Label>
                <Input
                  id="workforce-role-salary-I-A"
                  type="number"
                  min="0"
                  step="0.00001"
                  value={baseSalary}
                  onChange={(event) => setBaseSalary(event.target.value)}
                  placeholder="Informe o salário do nível I-A"
                  required
                  disabled={pending || !workId}
                />
              </div>
              {salaryPreview ? (
                <div className="grid gap-2 sm:col-span-2 sm:grid-cols-4 lg:grid-cols-8">
                  {WORKFORCE_ROLE_LEVELS.filter((level) => level !== WORKFORCE_ROLE_BASE_LEVEL).map(
                    (level) => (
                      <div key={level} className="rounded-md border px-3 py-2 text-sm">
                        <div className="text-xs text-muted-foreground">Nível {level}</div>
                        <div className="font-medium">{formatCurrency(salaryPreview[level])}</div>
                      </div>
                    ),
                  )}
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Somente I-A é editável. Os demais subníveis são calculados automaticamente:
                multiplicador de 1,03 em cada etapa e 1,04 na etapa final para III-C.
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="workforce-role-subwork">Sub-obra (opcional)</Label>
                <select
                  id="workforce-role-subwork"
                  className={selectClass}
                  value={subworkId}
                  onChange={(event) => setSubworkId(event.target.value)}
                  disabled={pending || !workId}
                >
                  <option value="">Disponível para toda a obra</option>
                  {workSubworks.map((subwork) => (
                    <option key={subwork.id} value={subwork.id}>{subwork.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="workforce-role-description">Descrição (opcional)</Label>
                <Input
                  id="workforce-role-description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={500}
                  disabled={pending || !workId}
                />
              </div>
              {error ? <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p> : null}
              <div className="sm:col-span-2">
                <Button
                  type="submit"
                  disabled={pending || !workId || !name.trim() || !baseSalary.trim()}
                >
                  {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
                  Cadastrar cargo
                </Button>
              </div>
            </form>
          ) : null}

          <section className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold">Cargos da obra</h2>
              {workRoleGroups.length > 0 ? (
                <p className="text-xs text-muted-foreground">
                  {workRoleGroups.length} cargo(s) · níveis e salários-base mensais
                </p>
              ) : null}
            </div>
            {workRoleGroups.length === 0 ? (
              <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
                  Nenhum cargo cadastrado nesta obra da Estrutura Atual.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full min-w-[1580px] text-sm">
                  <thead className="border-b bg-muted/40 text-left">
                    <tr>
                      <th className="px-3 py-2 font-medium">Cargo</th>
                      <th className="px-3 py-2 font-medium">Sub-obra</th>
                      {canViewEpis ? (
                        <th className="px-3 py-2 text-center font-medium">EPIs</th>
                      ) : null}
                      {WORKFORCE_ROLE_LEVELS.map((level) => (
                        <th key={level} className="px-3 py-2 text-right font-medium">
                          Nível {level}
                        </th>
                      ))}
                      {extraLevels.map((level) => (
                        <th key={level} className="px-3 py-2 text-right font-medium">
                          Nível {level}
                        </th>
                      ))}
                      {canManage ? (
                        <th className="px-3 py-2 text-right font-medium">Ações</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {workRoleGroups.map((group) => {
                      const groupRoleIds = new Set(group.roles.map((role) => role.id));
                      const assignedEpiCount = new Set(
                        roleEpis
                          .filter((assignment) => groupRoleIds.has(assignment.role_id))
                          .map((assignment) => assignment.epi_id),
                      ).size;
                      return (
                      <tr key={group.key}>
                        <td className="px-3 py-2 font-medium">{group.name}</td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {groupSubworkLabel(group)}
                        </td>
                        {canViewEpis ? (
                          <td className="px-3 py-2 text-center">
                            <Button
                              type="button"
                              size="sm"
                              variant={assignedEpiCount > 0 ? "outline" : "ghost"}
                              onClick={() => openEpiManager(group)}
                              disabled={pending}
                              aria-label={`${canManageEpis ? "Gerenciar" : "Ver"} EPIs de ${group.name}`}
                              title={
                                assignedEpiCount > 0
                                  ? `${assignedEpiCount} EPI(s) global(is) cadastrado(s)`
                                  : "Nenhum EPI cadastrado para este cargo"
                              }
                            >
                              {assignedEpiCount > 0 ? (
                                <PackageCheck className="h-4 w-4 text-emerald-600" aria-hidden />
                              ) : (
                                <PackagePlus className="h-4 w-4 text-muted-foreground" aria-hidden />
                              )}
                              {assignedEpiCount > 0
                                ? `${assignedEpiCount} EPI(s)`
                                : canManageEpis
                                  ? "Adicionar"
                                  : "Ver"}
                            </Button>
                          </td>
                        ) : null}
                        {WORKFORCE_ROLE_LEVELS.map((level) => (
                          <td key={level} className="px-3 py-2 text-right align-top">
                            {renderLevelCell(roleAtLevel(group, level))}
                          </td>
                        ))}
                        {extraLevels.map((level) => (
                          <td key={level} className="px-3 py-2 text-right align-top">
                            {renderLevelCell(roleAtLevel(group, level))}
                          </td>
                        ))}
                        {canManage ? (
                          <td className="px-3 py-2 align-top">
                            <div className="flex justify-end gap-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => startEditing(group)}
                                disabled={pending}
                                aria-label={`Editar ${group.name}`}
                              >
                                <Pencil className="h-4 w-4" aria-hidden />
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => removeGroup(group)}
                                disabled={pending}
                                aria-label={`Excluir ${group.name}`}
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
          </section>

          {canManage ? (
            <section className="space-y-3 rounded-lg border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="font-semibold">Salários-base por sub-obra</h2>
                  <p className="text-sm text-muted-foreground">
                    Opcional. Quando configurado, substitui o salário-base da obra para aquele
                    nível e sub-obra; os EPIs continuam globais por cargo.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={openSalaryEditor}
                  disabled={pending || !workRoleGroups.some((group) => group.roles.some((role) => role.active)) || workSubworks.length === 0}
                >
                  <Plus className="h-4 w-4" aria-hidden />
                  Configurar salário
                </Button>
              </div>
              {workSalaryRows.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhum salário local cadastrado. Será usado o salário-base do cargo.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full min-w-[600px] text-sm">
                    <thead className="border-b bg-muted/40 text-left">
                      <tr>
                        <th className="px-3 py-2 font-medium">Cargo / nível</th>
                        <th className="px-3 py-2 font-medium">Sub-obra</th>
                        <th className="px-3 py-2 text-right font-medium">Salário mensal</th>
                        <th className="px-3 py-2 text-right font-medium">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {workSalaryRows.map((salary) => {
                        const role = roleById.get(salary.role_id);
                        return (
                          <tr key={`${salary.role_id}:${salary.subwork_id}`}>
                            <td className="px-3 py-2 font-medium">
                              {role ? `${role.name} — ${role.level}` : "Nível indisponível"}
                            </td>
                            <td className="px-3 py-2">
                              {subworks.find((subwork) => subwork.id === salary.subwork_id)?.name ?? "Sub-obra"}
                            </td>
                            <td className="px-3 py-2 text-right">{formatCurrency(Number(salary.base_salary))}</td>
                            <td className="px-3 py-2 text-right">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  role &&
                                  setSalaryDraft({
                                    roleId: role.id,
                                    subworkId: salary.subwork_id,
                                    baseSalary: String(salary.base_salary),
                                  })
                                }
                                disabled={pending || !role}
                              >
                                Editar
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : null}

            </TabsContent>
            <TabsContent value="venda">
              <WorkforceHourlySalesManager
                workId={workId}
                subworks={subworks}
                roles={roles}
                prices={billingPrices}
                costSuggestions={costSuggestions}
                hoursPerMonth={savedHours}
                assignments={assignments}
                canManage={canManage}
              />
            </TabsContent>
          </Tabs>

          <Dialog
            open={salaryDraft !== null}
            onOpenChange={(open) => !open && !pending && setSalaryDraft(null)}
          >
            <DialogContent className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>Salário-base por sub-obra</DialogTitle>
                <DialogDescription>
                  Informe o salário mensal para este nível e sub-obra. Deixe em branco para remover
                  o ajuste e usar o salário-base cadastrado no cargo.
                </DialogDescription>
              </DialogHeader>
              {salaryDraft ? (
                <form onSubmit={saveSubworkSalary} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="workforce-local-salary-role">Cargo e nível</Label>
                    <select
                      id="workforce-local-salary-role"
                      className={selectClass}
                      value={salaryDraft.roleId}
                      disabled={pending}
                      onChange={(event) => {
                        const nextRole = roleById.get(event.target.value);
                        if (!nextRole) return;
                        const nextSubwork = workSubworks.find(
                          (subwork) =>
                            !nextRole.subwork_id || nextRole.subwork_id === subwork.id,
                        );
                        const existing = nextSubwork
                          ? subworkSalaries.find(
                              (salary) =>
                                salary.role_id === nextRole.id &&
                                salary.subwork_id === nextSubwork.id,
                            )
                          : undefined;
                        setSalaryDraft({
                          roleId: nextRole.id,
                          subworkId: nextSubwork?.id ?? "",
                          baseSalary: existing ? String(existing.base_salary) : "",
                        });
                      }}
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
                    <Label htmlFor="workforce-local-salary-subwork">Sub-obra</Label>
                    <select
                      id="workforce-local-salary-subwork"
                      className={selectClass}
                      value={salaryDraft.subworkId}
                      disabled={pending}
                      onChange={(event) => {
                        const nextSubworkId = event.target.value;
                        const existing = subworkSalaries.find(
                          (salary) =>
                            salary.role_id === salaryDraft.roleId &&
                            salary.subwork_id === nextSubworkId,
                        );
                        setSalaryDraft((current) =>
                          current
                            ? {
                                ...current,
                                subworkId: nextSubworkId,
                                baseSalary: existing ? String(existing.base_salary) : "",
                              }
                            : current,
                        );
                      }}
                      required
                    >
                      {salaryEditorSubworks.map((subwork) => (
                        <option key={subwork.id} value={subwork.id}>{subwork.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="workforce-local-salary-amount">Salário mensal (R$)</Label>
                    <Input
                      id="workforce-local-salary-amount"
                      type="number"
                      min="0"
                      step="0.00001"
                      value={salaryDraft.baseSalary}
                      onChange={(event) =>
                        setSalaryDraft((current) =>
                          current ? { ...current, baseSalary: event.target.value } : current,
                        )
                      }
                      placeholder={
                        salaryEditorRole?.base_salary === null ||
                        salaryEditorRole?.base_salary === undefined
                          ? "Sem salário-base do cargo"
                          : String(salaryEditorRole.base_salary)
                      }
                      disabled={pending}
                    />
                  </div>
                  {salaryEditorGroup && salaryEditorRole ? (
                    <p className="text-xs text-muted-foreground">
                      Cargo: {salaryEditorGroup.name} · nível {salaryEditorRole.level}
                    </p>
                  ) : null}
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setSalaryDraft(null)} disabled={pending}>
                      Cancelar
                    </Button>
                    <Button type="submit" disabled={pending || !salaryDraft.subworkId}>
                      {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                      Salvar salário
                    </Button>
                  </DialogFooter>
                </form>
              ) : null}
            </DialogContent>
          </Dialog>

          <Dialog
            open={editDraft !== null}
            onOpenChange={(open) => {
              if (!open) closeEditing();
            }}
          >
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
              <DialogHeader>
                <DialogTitle>Editar cargo</DialogTitle>
                <DialogDescription>
                  Atualize os dados do cargo. Somente o salário I-A pode ser alterado; os demais
                  subníveis são recalculados sem remover níveis nem modificar vínculos existentes.
                </DialogDescription>
              </DialogHeader>
              {editDraft ? (
                <form onSubmit={saveEdit} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="workforce-role-edit-name">Cargo / função</Label>
                    <Input
                      id="workforce-role-edit-name"
                      value={editDraft.name}
                      onChange={(event) =>
                        setEditDraft((current) =>
                          current ? { ...current, name: event.target.value } : current,
                        )
                      }
                      maxLength={120}
                      required
                      disabled={pending}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="workforce-role-edit-salary-I-A">
                      Nível I-A — salário-base mensal (R$)
                    </Label>
                    <Input
                      id="workforce-role-edit-salary-I-A"
                      type="number"
                      min="0"
                      step="0.00001"
                      value={editDraft.baseSalary}
                      onChange={(event) =>
                        setEditDraft((current) =>
                          current ? { ...current, baseSalary: event.target.value } : current,
                        )
                      }
                      placeholder="Sem salário-base I-A"
                      disabled={pending}
                    />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    {editDraft.levels.map((level) => (
                      <div key={level} className="rounded-md border px-3 py-2 text-sm">
                        <div className="text-xs text-muted-foreground">Nível {level}</div>
                        <div className="font-medium">
                          {editSalaryPreview && WORKFORCE_ROLE_LEVELS.includes(
                            level as (typeof WORKFORCE_ROLE_LEVELS)[number],
                          )
                            ? formatCurrency(
                                editSalaryPreview[level as (typeof WORKFORCE_ROLE_LEVELS)[number]],
                              )
                            : editDraft.salaries[level] === ""
                              ? "Sem salário"
                              : formatCurrency(Number(editDraft.salaries[level]))}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="workforce-role-edit-subwork">Sub-obra (opcional)</Label>
                      <select
                        id="workforce-role-edit-subwork"
                        className={selectClass}
                        value={editDraft.subworkId}
                        onChange={(event) =>
                          setEditDraft((current) =>
                            current ? { ...current, subworkId: event.target.value } : current,
                          )
                        }
                        disabled={pending}
                      >
                        <option value="">Disponível para toda a obra</option>
                        {workSubworks.map((subwork) => (
                          <option key={subwork.id} value={subwork.id}>
                            {subwork.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="workforce-role-edit-description">Descrição (opcional)</Label>
                      <Input
                        id="workforce-role-edit-description"
                        value={editDraft.description}
                        onChange={(event) =>
                          setEditDraft((current) =>
                            current
                              ? { ...current, description: event.target.value }
                              : current,
                          )
                        }
                        maxLength={500}
                        disabled={pending}
                      />
                    </div>
                  </div>

                  <p className="text-xs text-muted-foreground">
                    Os salários dos subníveis são somente leitura. Níveis históricos fora da tabela
                    permanecem preservados e não alteram as posições já vinculadas.
                  </p>

                  {editError ? (
                    <p role="alert" className="text-sm text-destructive">{editError}</p>
                  ) : null}

                  <DialogFooter>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={closeEditing}
                      disabled={pending}
                    >
                      Cancelar
                    </Button>
                    <Button
                      type="submit"
                      disabled={
                        pending
                        || !editDraft.name.trim()
                      }
                    >
                      {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                      Salvar cargo
                    </Button>
                  </DialogFooter>
                </form>
              ) : null}
            </DialogContent>
          </Dialog>

          <Dialog
            open={epiGroup !== null}
            onOpenChange={(open) => {
              if (!open) setEpiGroup(null);
            }}
          >
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
              <DialogHeader>
                <DialogTitle>EPIs do cargo{epiGroup ? ` · ${epiGroup.name}` : ""}</DialogTitle>
                <DialogDescription>
                  Esta lista é global: vale para todos os níveis, obras e sub-obras onde este cargo
                  existir.
                </DialogDescription>
              </DialogHeader>
              {epiGroup ? (
                <form onSubmit={saveGlobalRoleEpis} className="space-y-4">
                  <Input
                    aria-label="Buscar EPI para o cargo"
                    placeholder="Buscar por EPI ou CA"
                    value={epiSearch}
                    onChange={(event) => setEpiSearch(event.target.value)}
                  />
                  <div className="max-h-[50vh] space-y-2 overflow-y-auto">
                    {availableRoleEpis.length === 0 ? (
                      <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                        Nenhum EPI encontrado.
                      </p>
                    ) : (
                      availableRoleEpis.map((epi) => {
                        const frequency = epiDraft[epi.id];
                        return (
                          <div
                            key={epi.id}
                            className="grid gap-3 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_12rem]"
                          >
                            <label className="flex min-w-0 items-start gap-3">
                              <input
                                type="checkbox"
                                aria-label={`Necessário: ${epi.name}`}
                                checked={Boolean(frequency)}
                                disabled={!canManageEpis || pending}
                                onChange={(event) =>
                                  setEpiDraft((current) => {
                                    const next = { ...current };
                                    if (event.target.checked) next[epi.id] = "MENSAL";
                                    else delete next[epi.id];
                                    return next;
                                  })
                                }
                                className="mt-1 h-4 w-4 accent-primary"
                              />
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-medium">{epi.name}</span>
                                <span className="block text-xs text-muted-foreground">
                                  CA {epi.ca}{epi.active ? "" : " · inativo"}
                                </span>
                                {epi.estimated_value === null ? (
                                  <span className="block text-xs text-amber-700 dark:text-amber-300">
                                    Valor estimado pendente
                                  </span>
                                ) : (
                                  <span className="block text-xs text-muted-foreground">
                                    {formatCurrency(Number(epi.estimated_value))}
                                  </span>
                                )}
                              </span>
                            </label>
                            <div className="space-y-1">
                              <Label htmlFor={`role-epi-frequency-${epi.id}`}>
                                Frequência de troca
                              </Label>
                              <select
                                id={`role-epi-frequency-${epi.id}`}
                                className={selectClass}
                                value={frequency ?? "MENSAL"}
                                disabled={!frequency || !canManageEpis || pending}
                                onChange={(event) =>
                                  setEpiDraft((current) => ({
                                    ...current,
                                    [epi.id]: event.target.value as WorkforceEpiFrequencyValue,
                                  }))
                                }
                              >
                                {EPI_FREQUENCIES.map((value) => (
                                  <option key={value} value={value}>
                                    {WORKFORCE_EPI_FREQUENCY_LABEL[value]}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                  <DialogFooter>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setEpiGroup(null)}
                      disabled={pending}
                    >
                      Fechar
                    </Button>
                    {canManageEpis ? (
                      <Button type="submit" disabled={pending}>
                        {pending ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                        ) : (
                          <PackageCheck className="h-4 w-4" aria-hidden />
                        )}
                        Salvar lista global
                      </Button>
                    ) : null}
                  </DialogFooter>
                </form>
              ) : null}
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
