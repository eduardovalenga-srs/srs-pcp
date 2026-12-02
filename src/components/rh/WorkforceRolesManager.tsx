"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Plus, Save, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createWorkforceRoleAction,
  saveWorkforceCostSettingsAction,
  seedReferenceCostItemsAction,
  setWorkforceRoleActiveAction,
  updateWorkforceRoleAction,
} from "@/lib/actions/workforce-cost.actions";
import type { WorkforceCostManagementData, WorkforceRoleSummary } from "@/lib/types/workforce-cost";
import {
  buildRoleCostMap,
  formatCurrency,
  formatPercent,
  roundMoney,
  roleCostMapKey,
  type RoleCost,
} from "@/lib/workforce-costs";

type RoleForm = {
  name: string;
  level: string;
  baseSalary: string;
  allocationLocationId: string;
  description: string;
};

const emptyForm: RoleForm = {
  name: "",
  level: "",
  baseSalary: "",
  allocationLocationId: "",
  description: "",
};
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

export function WorkforceRolesManager({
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
  const [form, setForm] = useState<RoleForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<RoleForm>(emptyForm);
  const [hours, setHours] = useState(
    String(data.hoursByClient[clientId] ?? 160),
  );
  const [error, setError] = useState("");

  const selectedClient = useMemo(
    () => data.clients.find((client) => client.id === clientId),
    [data.clients, clientId],
  );
  const clientRoles = useMemo(
    () => data.roles.filter((role) => role.client_id === null || role.client_id === clientId),
    [data.roles, clientId],
  );

  const fallbackLocationId =
    selectedClient?.locations.find((location) => location.active)?.id ??
    selectedClient?.locations[0]?.id ??
    "";
  const costByRole = useMemo(() => {
    return buildRoleCostMap({
      roles: data.roles
        .filter((role) => role.client_id === null || role.client_id === clientId)
        .map((role) => ({
        id: role.id,
        client_id: clientId,
        location_id: role.allocation_location_id ?? fallbackLocationId,
        name: role.name,
        base_salary: role.base_salary,
        })),
      items: data.items.map((item) => ({ ...item, value: Number(item.value) })),
      hoursByClient: new Map(Object.entries(data.hoursByClient)),
    });
  }, [data.roles, data.items, data.hoursByClient, clientId, fallbackLocationId]);

  function resetForms(nextClientId = clientId) {
    setForm(emptyForm);
    setEditingId(null);
    setEditForm(emptyForm);
    setError("");
    setHours(String(data.hoursByClient[nextClientId] ?? 160));
  }

  function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    startTransition(async () => {
      const result = await createWorkforceRoleAction({
        clientId,
        name: form.name,
        level: form.level || null,
        baseSalary: form.baseSalary || null,
        allocationLocationId: form.allocationLocationId || null,
        description: form.description || null,
      });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      setForm(emptyForm);
      toast.success(result.message);
      router.refresh();
    });
  }

  function save(event: React.FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    setError("");
    startTransition(async () => {
      const result = await updateWorkforceRoleAction({
        id,
        name: editForm.name,
        level: editForm.level || null,
        baseSalary: editForm.baseSalary || null,
        allocationLocationId: editForm.allocationLocationId || null,
        description: editForm.description || null,
      });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      resetForms();
      toast.success(result.message);
      router.refresh();
    });
  }

  function toggle(role: WorkforceRoleSummary) {
    setError("");
    startTransition(async () => {
    const result = await setWorkforceRoleActiveAction({ id: role.id, active: !role.active });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  function saveHours(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    startTransition(async () => {
      const result = await saveWorkforceCostSettingsAction({ clientId, hoursPerMonth: hours });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  function seedReference() {
    if (pending || !clientId) return;
    setError("");
    startTransition(async () => {
      const result = await seedReferenceCostItemsAction({ clientId });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  function beginEdit(role: WorkforceRoleSummary) {
    setEditingId(role.id);
    setEditForm({
      name: role.name,
      level: role.level ?? "",
      baseSalary: role.base_salary === null ? "" : String(role.base_salary),
      allocationLocationId: role.allocation_location_id ?? "",
      description: role.description ?? "",
    });
    setError("");
  }

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="roleClient">Obra</Label>
            <select
              id="roleClient"
              value={clientId}
              onChange={(event) => {
                const next = event.target.value;
                setClientId(next);
                resetForms(next);
              }}
              className={selectClass}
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
              <Label htmlFor="roleHours">Horas por mês</Label>
              <Input
                id="roleHours"
                type="number"
                step="0.01"
                min="1"
                max="744"
                value={hours}
                onChange={(event) => setHours(event.target.value)}
                disabled={pending || !clientId}
              />
            </div>
            <Button type="submit" variant="outline" disabled={pending || !clientId}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
              Salvar horas
            </Button>
          </form>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed p-3">
          <p className="text-sm text-muted-foreground">
            Aplicar os encargos e benefícios de referência (76,10% de encargos + R$ 1.551,23 de
            benefícios) nas sub-obras desta obra que ainda não têm tabela. Itens já existentes são preservados.
          </p>
          <Button type="button" variant="outline" onClick={seedReference} disabled={pending || !clientId}>
            <Plus className="h-4 w-4" aria-hidden />
            Aplicar referência
          </Button>
        </div>
      </section>

      {canManage ? (
        <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
          <div>
            <h2 className="font-semibold">Novo cargo</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              O salário-base alimenta o custo mensal e a hora do cargo.
            </p>
          </div>
          <form onSubmit={create} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="roleName">Cargo</Label>
              <Input
                id="roleName"
                value={form.name}
                onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                maxLength={120}
                required
                disabled={pending || !selectedClient?.active}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="roleLevel">Nível</Label>
              <Input
                id="roleLevel"
                value={form.level}
                onChange={(event) => setForm((current) => ({ ...current, level: event.target.value }))}
                maxLength={60}
                placeholder="Ex.: Pleno"
                disabled={pending || !selectedClient?.active}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="roleSalary">Salário-base (R$)</Label>
              <Input
                id="roleSalary"
                type="number"
                step="0.01"
                min="0"
                value={form.baseSalary}
                onChange={(event) => setForm((current) => ({ ...current, baseSalary: event.target.value }))}
                disabled={pending || !selectedClient?.active}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="roleLocation">Sub-Obra padrão</Label>
              <select
                id="roleLocation"
                value={form.allocationLocationId}
                onChange={(event) =>
                  setForm((current) => ({ ...current, allocationLocationId: event.target.value }))
                }
                className={selectClass}
                disabled={pending || !selectedClient?.active}
              >
                <option value="">Sem obra padrão</option>
                {(selectedClient?.locations ?? []).map((location) => (
                  <option key={location.id} value={location.id}>{location.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
              <Label htmlFor="roleDescription">Descrição</Label>
              <Input
                id="roleDescription"
                value={form.description}
                onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
                maxLength={2000}
                disabled={pending || !selectedClient?.active}
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <Button type="submit" disabled={pending || !clientId || !selectedClient?.active}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
                Cadastrar cargo
              </Button>
            </div>
          </form>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="font-semibold">
          {selectedClient ? `Cargos de ${selectedClient.name}` : "Cargos cadastrados"}
        </h2>
        {clientRoles.length === 0 ? (
          <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            Nenhum cargo cadastrado para esta obra.
          </div>
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {clientRoles.map((role) => {
              const cost = costByRole.get(
                roleCostMapKey(role.id, role.allocation_location_id ?? fallbackLocationId),
              );
              return (
                <li key={role.id} className="p-3 sm:px-4">
                  {editingId === role.id ? (
                    <form onSubmit={(event) => save(event, role.id)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="space-y-1.5">
                        <Label htmlFor={`edit-role-name-${role.id}`}>Cargo</Label>
                        <Input
                          id={`edit-role-name-${role.id}`}
                          value={editForm.name}
                          onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))}
                          maxLength={120}
                          required
                          autoFocus
                          disabled={pending}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`edit-role-level-${role.id}`}>Nível</Label>
                        <Input
                          id={`edit-role-level-${role.id}`}
                          value={editForm.level}
                          onChange={(event) => setEditForm((current) => ({ ...current, level: event.target.value }))}
                          maxLength={60}
                          disabled={pending}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`edit-role-salary-${role.id}`}>Salário-base (R$)</Label>
                        <Input
                          id={`edit-role-salary-${role.id}`}
                          type="number"
                          step="0.01"
                          min="0"
                          value={editForm.baseSalary}
                          onChange={(event) => setEditForm((current) => ({ ...current, baseSalary: event.target.value }))}
                          disabled={pending}
                        />
                      </div>
                      <div className="space-y-1.5">
                          <Label htmlFor={`edit-role-location-${role.id}`}>Sub-Obra padrão</Label>
                        <select
                          id={`edit-role-location-${role.id}`}
                          value={editForm.allocationLocationId}
                          onChange={(event) =>
                            setEditForm((current) => ({ ...current, allocationLocationId: event.target.value }))
                          }
                          className={selectClass}
                          disabled={pending}
                        >
                          <option value="">Sem obra padrão</option>
                          {(selectedClient?.locations ?? []).map((location) => (
                            <option key={location.id} value={location.id}>{location.name}</option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
                        <Label htmlFor={`edit-role-description-${role.id}`}>Descrição</Label>
                        <Input
                          id={`edit-role-description-${role.id}`}
                          value={editForm.description}
                          onChange={(event) => setEditForm((current) => ({ ...current, description: event.target.value }))}
                          maxLength={2000}
                          disabled={pending}
                        />
                      </div>
                      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-4">
                        <Button type="submit" size="sm" disabled={pending}>
                          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                          Salvar
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => resetForms()} disabled={pending}>
                          <X className="h-4 w-4" aria-hidden />
                          Cancelar
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {role.name}
                          {role.level ? <span className="ml-2 text-xs text-muted-foreground">{role.level}</span> : null}
                          {!role.active ? <span className="ml-2 text-xs text-muted-foreground">inativo</span> : null}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {role.location_name ? `Obra: ${role.location_name} · ` : ""}
                          Salário {role.base_salary === null ? "não informado" : formatCurrency(Number(role.base_salary))}
                        </p>
                        {role.description ? (
                          <p className="text-xs text-muted-foreground">{role.description}</p>
                        ) : null}
                        <RoleCostLine cost={cost} />
                      </div>
                      {canManage ? (
                        <div className="flex flex-wrap items-center gap-1">
                          <Button type="button" size="sm" variant="outline" onClick={() => beginEdit(role)} disabled={pending}>
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                            Editar
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={role.active ? "outline" : "secondary"}
                            onClick={() => toggle(role)}
                            disabled={pending}
                          >
                            {role.active ? "Inativar" : "Reativar"}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function RoleCostLine({ cost }: { cost: RoleCost | undefined }) {
  if (!cost || !cost.configured) {
    return (
      <p className="mt-1 text-xs text-muted-foreground">
        Informe o salário-base para calcular o custo mensal.
      </p>
    );
  }
  const encargos = roundMoney(cost.charges + cost.otherExpenses);
  return (
    <p className="mt-1 text-xs text-muted-foreground">
      Custo mensal {formatCurrency(cost.monthlyTotal)} · hora {formatCurrency(cost.hourlyCost)} ·
      encargos {formatPercent(cost.baseSalary > 0 ? encargos / cost.baseSalary : 0)} · benefícios{" "}
      {formatCurrency(cost.benefits)}
    </p>
  );
}
