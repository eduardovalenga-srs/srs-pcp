"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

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
  createWorkforceRoleAction,
  deleteWorkforceRoleGroupAction,
  saveWorkforceAllocationCostSettingsAction,
  updateWorkforceRoleGroupAction,
} from "@/lib/actions/workforce-allocation.actions";
import {
  WORKFORCE_ROLE_LEVELS,
  compareWorkforceRoleLevels,
  groupWorkforceRolesByCargo,
  type WorkforceAllocationRole,
  type WorkforceAllocationSubwork,
  type WorkforceAllocationWork,
  type WorkforceRoleLevel,
} from "@/lib/types/workforce-allocation";
import { formatCurrency } from "@/lib/workforce-costs";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

const EMPTY_SALARIES: Record<WorkforceRoleLevel, string> = {
  I: "",
  II: "",
  III: "",
  IV: "",
};

type EditDraft = {
  groupKey: string;
  roleIds: string[];
  name: string;
  subworkId: string;
  description: string;
  levels: string[];
  salaries: Record<string, string>;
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
  hoursByWork,
  canManage,
  canManageCosts,
}: {
  works: WorkforceAllocationWork[];
  subworks: WorkforceAllocationSubwork[];
  roles: WorkforceAllocationRole[];
  hoursByWork: Record<string, number>;
  canManage: boolean;
  canManageCosts: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [workId, setWorkId] = useState(works.find((work) => work.active)?.id ?? "");
  const [subworkId, setSubworkId] = useState("");
  const [name, setName] = useState("");
  const [salaries, setSalaries] = useState<Record<WorkforceRoleLevel, string>>(EMPTY_SALARIES);
  const [description, setDescription] = useState("");
  const [hoursDrafts, setHoursDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [editError, setEditError] = useState("");
  const hours = hoursDrafts[workId] ?? String(hoursByWork[workId] ?? 160);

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
  const hasSalary = WORKFORCE_ROLE_LEVELS.some((level) => salaries[level].trim() !== "");

  function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    startTransition(async () => {
      const levels = WORKFORCE_ROLE_LEVELS.reduce(
        (current, level) => {
          const value = salaries[level].trim();
          current[level] = value === "" ? null : Number(value);
          return current;
        },
        {} as Record<WorkforceRoleLevel, number | null>,
      );
      const result = await createWorkforceRoleAction({
        workId,
        subworkId: subworkId || null,
        name,
        levels,
        description: description || null,
      });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      setName("");
      setSalaries(EMPTY_SALARIES);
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
    const levels = uniqueGroupLevels(group.roles);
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
      const levels = Object.fromEntries(
        editDraft.levels.map((level) => {
          const value = editDraft.salaries[level]?.trim() ?? "";
          return [level, value === "" ? null : Number(value)];
        }),
      );
      const result = await updateWorkforceRoleGroupAction({
        roleIds: editDraft.roleIds,
        subworkId: editDraft.subworkId || null,
        name: editDraft.name,
        description: editDraft.description || null,
        levels,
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
          Cadastre uma obra na aba Alocações → Nova estrutura antes de cadastrar cargos.
        </p>
      ) : (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="workforce-role-work">Obra da nova estrutura</Label>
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
                <Label htmlFor="workforce-allocation-hours">Horas mensais para custos</Label>
                <Input
                  id="workforce-allocation-hours"
                  type="number"
                  min="1"
                  max="744"
                  step="0.01"
                  value={hours}
                  onChange={(event) =>
                    setHoursDrafts((current) => ({ ...current, [workId]: event.target.value }))
                  }
                  disabled={pending || !workId}
                />
              </div>
              <Button type="submit" variant="outline" disabled={pending || !workId || !hours}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                Salvar horas
              </Button>
            </form>
          ) : null}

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
              {WORKFORCE_ROLE_LEVELS.map((level) => (
                <div key={level} className="space-y-1.5">
                  <Label htmlFor={`workforce-role-salary-${level}`}>
                    Nível {level} — salário-base mensal (R$)
                  </Label>
                  <Input
                    id={`workforce-role-salary-${level}`}
                    type="number"
                    min="0"
                    step="0.01"
                    value={salaries[level]}
                    onChange={(event) =>
                      setSalaries((current) => ({ ...current, [level]: event.target.value }))
                    }
                    placeholder={`Salário do nível ${level}`}
                    disabled={pending || !workId}
                  />
                </div>
              ))}
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Preencha os níveis usados por este cargo; pelo menos um salário-base é obrigatório.
                Cada nível preenchido é cadastrado com o mesmo nome e escopo.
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
                  disabled={pending || !workId || !name.trim() || !hasSalary}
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
                Nenhum cargo cadastrado nesta obra da nova estrutura.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full min-w-[760px] text-sm">
                  <thead className="border-b bg-muted/40 text-left">
                    <tr>
                      <th className="px-3 py-2 font-medium">Cargo</th>
                      <th className="px-3 py-2 font-medium">Sub-obra</th>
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
                    {workRoleGroups.map((group) => (
                      <tr key={group.key}>
                        <td className="px-3 py-2 font-medium">{group.name}</td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {groupSubworkLabel(group)}
                        </td>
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
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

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
                  Atualize nome, escopo e salários do cargo. Deixe um nível em branco para
                  removê-lo; níveis novos recebem os EPIs já configurados no cargo.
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

                  <div className="grid gap-4 sm:grid-cols-2">
                    {editDraft.levels.map((level) => (
                      <div key={level} className="space-y-1.5">
                        <Label htmlFor={`workforce-role-edit-salary-${level}`}>
                          Nível {level} — salário-base mensal (R$)
                        </Label>
                        <Input
                          id={`workforce-role-edit-salary-${level}`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={editDraft.salaries[level] ?? ""}
                          onChange={(event) =>
                            setEditDraft((current) =>
                              current
                                ? {
                                    ...current,
                                    salaries: {
                                      ...current.salaries,
                                      [level]: event.target.value,
                                    },
                                  }
                                : current,
                            )
                          }
                          placeholder="Em branco remove o nível"
                          disabled={pending}
                        />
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
                    Pelo menos um salário-base é obrigatório. Ao remover um nível com posições
                    vinculadas, a atualização é recusada para não quebrar as alocações.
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
                        || !editDraft.levels.some(
                          (level) => (editDraft.salaries[level] ?? "").trim() !== "",
                        )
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
        </>
      )}
    </div>
  );
}
