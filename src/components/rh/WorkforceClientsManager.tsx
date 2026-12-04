"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, Pencil, Plus, Save, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createCostClientAction,
  setCostClientActiveAction,
  updateCostClientAction,
} from "@/lib/actions/workforce-cost.actions";
import type {
  WorkforceClientSummary,
  WorkforceCostManagementData,
} from "@/lib/types/workforce-cost";

export function WorkforceClientsManager({
  data,
  canManage,
  canCreate,
  canViewCosts,
}: {
  data: WorkforceCostManagementData;
  canManage: boolean;
  canCreate: boolean;
  canManageCosts: boolean;
  canViewCosts: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [error, setError] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  const chargeTableIds = new Set(
    data.taxTables.filter((table) => table.table_kind === "ENCARGOS").map((table) => table.id),
  );
  const provisionTableIds = new Set(
    data.taxTables.filter((table) => table.table_kind === "PROVISOES").map((table) => table.id),
  );
  const chargeTableByLocation = new Map(
    data.taxAssignments
      .filter(
        (assignment) =>
          assignment.location_id !== null &&
          chargeTableIds.has(assignment.tax_table_id) &&
          assignment.valid_from <= today &&
          (!assignment.valid_to || assignment.valid_to >= today),
      )
      .map((assignment) => [assignment.location_id as string, assignment.tax_table_id]),
  );
  const provisionTableByLocation = new Map(
    data.taxAssignments
      .filter(
        (assignment) =>
          assignment.location_id !== null &&
          provisionTableIds.has(assignment.tax_table_id) &&
          assignment.valid_from <= today &&
          (!assignment.valid_to || assignment.valid_to >= today),
      )
      .map((assignment) => [assignment.location_id as string, assignment.tax_table_id]),
  );
  const benefitTableByLocation = new Map(
    data.benefitAssignments
      .filter(
        (assignment) =>
          assignment.location_id !== null &&
          assignment.valid_from <= today &&
          (!assignment.valid_to || assignment.valid_to >= today),
      )
      .map((assignment) => [assignment.location_id as string, assignment.benefit_table_id]),
  );

  function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    startTransition(async () => {
      const result = await createCostClientAction({ name });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      setName("");
      toast.success(result.message);
      router.refresh();
    });
  }

  function beginEdit(client: WorkforceClientSummary) {
    setEditingId(client.id);
    setEditingName(client.name);
    setError("");
  }

  function save(event: React.FormEvent<HTMLFormElement>, client: WorkforceClientSummary) {
    event.preventDefault();
    setError("");
    startTransition(async () => {
      const result = await updateCostClientAction({ id: client.id, name: editingName });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      setEditingId(null);
      toast.success(result.message);
      router.refresh();
    });
  }

  function toggle(id: string, active: boolean) {
    setError("");
    startTransition(async () => {
      const result = await setCostClientActiveAction({ id, active });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      {canCreate ? (
        <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
          <div>
            <h2 className="font-semibold">Nova obra</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              A obra é a raiz da árvore de alocação. As tabelas de Encargos, Provisões e Benefícios são
              configuradas em cada sub-obra.
            </p>
          </div>
          <form
            onSubmit={create}
            className="grid gap-4 sm:grid-cols-[minmax(14rem,1fr)_auto] sm:items-end"
          >
            <div className="space-y-1.5">
              <Label htmlFor="newCostClient">Nome</Label>
              <Input
                id="newCostClient"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={120}
                required
                disabled={pending}
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" disabled={pending || !name.trim()}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
                Salvar
              </Button>
            </div>
          </form>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="font-semibold">Obras</h2>
        {data.clients.length === 0 ? (
          <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            Nenhuma obra cadastrada.
          </div>
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {data.clients.map((client) => {
              const activeLocations = client.locations.filter((location) => location.active);
              const configuredLocations = activeLocations.filter(
                  (location) =>
                    chargeTableByLocation.has(location.id) &&
                    provisionTableByLocation.has(location.id) &&
                    benefitTableByLocation.has(location.id),
              );
              const missingConfiguration =
                canViewCosts &&
                activeLocations.length > 0 &&
                configuredLocations.length < activeLocations.length;
              return (
                <li key={client.id} className="p-3 sm:px-4">
                  {editingId === client.id ? (
                    <form
                      onSubmit={(event) => save(event, client)}
                      className="grid gap-3 rounded-md border border-dashed p-3 sm:grid-cols-2 lg:grid-cols-4"
                    >
                      <div className="space-y-1.5">
                        <Label htmlFor={`edit-work-${client.id}`}>Nome da obra</Label>
                        <Input
                          id={`edit-work-${client.id}`}
                          value={editingName}
                          onChange={(event) => setEditingName(event.target.value)}
                          maxLength={120}
                          required
                          autoFocus
                          disabled={pending}
                        />
                      </div>
                      <div className="flex items-end gap-2">
                        <Button type="submit" size="sm" disabled={pending}>
                          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                          Salvar
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditingId(null);
                            setError("");
                          }}
                          disabled={pending}
                        >
                          <X className="h-4 w-4" aria-hidden />
                          Cancelar
                        </Button>
                      </div>
                      {error ? <p role="alert" className="text-sm text-destructive sm:col-span-2 lg:col-span-4">{error}</p> : null}
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium">{client.name}</p>
                        <p className="text-sm text-muted-foreground">
                          {client.locations.length} sub-obra(s)
                          {!client.active ? " · obra inativa" : ""}
                        </p>
                        {canViewCosts ? (
                          <p className={`text-xs ${missingConfiguration ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}>
                            {activeLocations.length === 0
                              ? "Nenhuma sub-obra ativa"
                              : `${configuredLocations.length} de ${activeLocations.length} sub-obra(s) com Encargos, Provisões e Benefícios`}
                          </p>
                        ) : null}
                        {missingConfiguration ? (
                          <p className="mt-1 flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                            Configure as tabelas nas sub-obras para calcular os custos.
                          </p>
                        ) : null}
                      </div>
                      {canManage ? (
                        <div className="flex flex-wrap items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => beginEdit(client)}
                            disabled={pending}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                            Editar
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={client.active ? "outline" : "secondary"}
                            onClick={() => toggle(client.id, !client.active)}
                            disabled={pending}
                          >
                            {client.active ? "Inativar" : "Reativar"}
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
