"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Plus, Save, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createWorkLocationAction,
  saveWorkforceLocationCostTablesAction,
  setWorkLocationActiveAction,
  updateWorkLocationAction,
} from "@/lib/actions/workforce-cost.actions";
import type { WorkforceCostManagementData } from "@/lib/types/workforce-cost";

type LocationForm = {
  name: string;
  locationLeader: string;
  locationSupervisor: string;
};

const emptyForm: LocationForm = { name: "", locationLeader: "", locationSupervisor: "" };
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

export function WorkforceLocationsManager({
  data,
  canManage,
  canManageCosts,
}: {
  data: WorkforceCostManagementData;
  canManage: boolean;
  canManageCosts: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [clientId, setClientId] = useState(
    data.clients.find((client) => client.active)?.id ?? data.clients[0]?.id ?? "",
  );
  const [form, setForm] = useState<LocationForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<LocationForm>(emptyForm);
  const [configuringId, setConfiguringId] = useState<string | null>(null);
  const [configChargeTableId, setConfigChargeTableId] = useState("");
  const [configProvisionTableId, setConfigProvisionTableId] = useState("");
  const [configBenefitTableId, setConfigBenefitTableId] = useState("");
  const [configValidFrom, setConfigValidFrom] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState("");

  const today = new Date().toISOString().slice(0, 10);
  const chargeTableIds = useMemo(
    () => new Set(data.taxTables.filter((table) => table.table_kind === "ENCARGOS").map((table) => table.id)),
    [data.taxTables],
  );
  const provisionTableIds = useMemo(
    () => new Set(data.taxTables.filter((table) => table.table_kind === "PROVISOES").map((table) => table.id)),
    [data.taxTables],
  );
  const chargeTableByLocation = useMemo(
    () =>
      new Map(
        data.taxAssignments
          .filter(
            (assignment) =>
              assignment.location_id !== null &&
              chargeTableIds.has(assignment.tax_table_id) &&
              assignment.valid_from <= today &&
              (!assignment.valid_to || assignment.valid_to >= today),
          )
          .map((assignment) => [assignment.location_id as string, assignment.tax_table_id]),
      ),
    [data.taxAssignments, today, chargeTableIds],
  );
  const provisionTableByLocation = useMemo(
    () =>
      new Map(
        data.taxAssignments
          .filter(
            (assignment) =>
              assignment.location_id !== null &&
              provisionTableIds.has(assignment.tax_table_id) &&
              assignment.valid_from <= today &&
              (!assignment.valid_to || assignment.valid_to >= today),
          )
          .map((assignment) => [assignment.location_id as string, assignment.tax_table_id]),
      ),
    [data.taxAssignments, today, provisionTableIds],
  );
  const benefitTableByLocation = useMemo(
    () =>
      new Map(
        data.benefitAssignments
          .filter(
            (assignment) =>
              assignment.location_id !== null &&
              assignment.valid_from <= today &&
              (!assignment.valid_to || assignment.valid_to >= today),
          )
          .map((assignment) => [assignment.location_id as string, assignment.benefit_table_id]),
      ),
    [data.benefitAssignments, today],
  );
  const taxTablesById = useMemo(
    () => new Map(data.taxTables.map((table) => [table.id, table])),
    [data.taxTables],
  );
  const benefitTablesById = useMemo(
    () => new Map(data.benefitTables.map((table) => [table.id, table])),
    [data.benefitTables],
  );

  const selectedClient = useMemo(
    () => data.clients.find((client) => client.id === clientId),
    [data.clients, clientId],
  );

  function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    startTransition(async () => {
      const result = await createWorkLocationAction({
        clientId,
        name: form.name,
        locationLeader: form.locationLeader,
        locationSupervisor: form.locationSupervisor,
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
      const result = await updateWorkLocationAction({
        id,
        name: editForm.name,
        locationLeader: editForm.locationLeader,
        locationSupervisor: editForm.locationSupervisor,
      });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      setEditingId(null);
      setEditForm(emptyForm);
      toast.success(result.message);
      router.refresh();
    });
  }

  function toggle(id: string, active: boolean) {
    setError("");
    startTransition(async () => {
      const result = await setWorkLocationActiveAction({ id, active });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  function startConfigure(locationId: string) {
    setConfiguringId(locationId);
    setConfigChargeTableId(chargeTableByLocation.get(locationId) ?? "");
    setConfigProvisionTableId(provisionTableByLocation.get(locationId) ?? "");
    setConfigBenefitTableId(benefitTableByLocation.get(locationId) ?? "");
    setConfigValidFrom(today);
    setError("");
  }

  function saveConfiguration(event: React.FormEvent<HTMLFormElement>, locationId: string) {
    event.preventDefault();
    setError("");
    startTransition(async () => {
      const result = await saveWorkforceLocationCostTablesAction({
        locationId,
        chargeTableId: configChargeTableId,
        provisionTableId: configProvisionTableId,
        benefitTableId: configBenefitTableId,
        validFrom: configValidFrom,
      });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      setConfiguringId(null);
      toast.success(result.message);
      router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
        <div>
          <h2 className="font-semibold">Sub-Obras</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Cada sub-obra representa o local de trabalho dentro de uma obra. Áreas, turnos e posições
            continuam sendo cadastrados em Alocações.
          </p>
        </div>
        <div className="space-y-1.5 sm:max-w-sm">
          <Label htmlFor="locationClient">Obra</Label>
          <select
            id="locationClient"
            value={clientId}
            onChange={(event) => {
              setClientId(event.target.value);
              setForm(emptyForm);
              setEditingId(null);
              setError("");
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

        {canManage ? (
          <form onSubmit={create} className="grid gap-4 border-t pt-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="locationName">Nome da sub-obra</Label>
              <Input
                id="locationName"
                value={form.name}
                onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                maxLength={120}
                required
                disabled={pending || !selectedClient?.active}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="locationLeader">Líder</Label>
              <Input
                id="locationLeader"
                value={form.locationLeader}
                onChange={(event) => setForm((current) => ({ ...current, locationLeader: event.target.value }))}
                maxLength={150}
                disabled={pending || !selectedClient?.active}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="locationSupervisor">Encarregado</Label>
              <Input
                id="locationSupervisor"
                value={form.locationSupervisor}
                onChange={(event) => setForm((current) => ({ ...current, locationSupervisor: event.target.value }))}
                maxLength={150}
                disabled={pending || !selectedClient?.active}
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" disabled={pending || !clientId || !selectedClient?.active}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
                Cadastrar sub-obra
              </Button>
            </div>
          </form>
        ) : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">
          {selectedClient ? `Sub-obras de ${selectedClient.name}` : "Sub-obras cadastradas"}
        </h2>
        {!selectedClient || selectedClient.locations.length === 0 ? (
          <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            Nenhuma sub-obra cadastrada para esta obra.
          </div>
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {selectedClient.locations.map((location) => (
              <li key={location.id} className="p-3 sm:px-4">
                {editingId === location.id ? (
                  <form onSubmit={(event) => save(event, location.id)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="space-y-1.5">
                      <Label htmlFor={`edit-location-${location.id}`}>Nome</Label>
                      <Input
                        id={`edit-location-${location.id}`}
                        value={editForm.name}
                        onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))}
                        maxLength={120}
                        required
                        autoFocus
                        disabled={pending}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`edit-leader-${location.id}`}>Líder</Label>
                      <Input
                        id={`edit-leader-${location.id}`}
                        value={editForm.locationLeader}
                        onChange={(event) => setEditForm((current) => ({ ...current, locationLeader: event.target.value }))}
                        maxLength={150}
                        disabled={pending}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`edit-supervisor-${location.id}`}>Encarregado</Label>
                      <Input
                        id={`edit-supervisor-${location.id}`}
                        value={editForm.locationSupervisor}
                        onChange={(event) => setEditForm((current) => ({ ...current, locationSupervisor: event.target.value }))}
                        maxLength={150}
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
                          setEditForm(emptyForm);
                        }}
                        disabled={pending}
                      >
                        <X className="h-4 w-4" aria-hidden />
                        Cancelar
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-medium">
                          {location.name}
                          {!location.active ? <span className="ml-2 text-xs text-muted-foreground">inativa</span> : null}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Encargos:{" "}
                          {chargeTableByLocation.get(location.id)
                            ? taxTablesById.get(chargeTableByLocation.get(location.id) as string)?.name ?? "Vinculada"
                            : "não configurada"}
                          {" · "}
                          Provisões:{" "}
                          {provisionTableByLocation.get(location.id)
                            ? taxTablesById.get(provisionTableByLocation.get(location.id) as string)?.name ?? "Vinculada"
                            : "não configurada"}
                          {" · "}
                          Benefícios:{" "}
                          {benefitTableByLocation.get(location.id)
                            ? benefitTablesById.get(benefitTableByLocation.get(location.id) as string)?.name ?? "Vinculada"
                            : "não configurada"}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {canManageCosts ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              configuringId === location.id
                                ? setConfiguringId(null)
                                : startConfigure(location.id)
                            }
                            disabled={pending || !location.active}
                          >
                            {configuringId === location.id ? (
                              <X className="h-3.5 w-3.5" aria-hidden />
                            ) : (
                              <Pencil className="h-3.5 w-3.5" aria-hidden />
                            )}
                            {configuringId === location.id ? "Fechar" : "Tabelas de custo"}
                          </Button>
                        ) : null}
                        {canManage ? (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setEditingId(location.id);
                                setEditForm({
                                  name: location.name,
                                  locationLeader: location.location_leader ?? "",
                                  locationSupervisor: location.location_supervisor ?? "",
                                });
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
                              variant={location.active ? "outline" : "secondary"}
                              onClick={() => toggle(location.id, !location.active)}
                              disabled={pending}
                            >
                              {location.active ? "Inativar" : "Reativar"}
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </div>

                    {canManageCosts && configuringId === location.id ? (
                      <form
                        onSubmit={(event) => saveConfiguration(event, location.id)}
                        className="grid gap-3 rounded-md border border-dashed p-3 sm:grid-cols-2 lg:grid-cols-4"
                      >
                        <div className="space-y-1.5">
                          <Label htmlFor={`config-charge-${location.id}`}>Tabela de encargos</Label>
                          <select
                            id={`config-charge-${location.id}`}
                            value={configChargeTableId}
                            onChange={(event) => setConfigChargeTableId(event.target.value)}
                            className={selectClass}
                            required
                            disabled={pending}
                          >
                            <option value="">Selecione</option>
                            {data.taxTables
                              .filter((table) => table.active && table.table_kind === "ENCARGOS")
                              .map((table) => (
                                <option key={table.id} value={table.id}>{table.name}</option>
                              ))}
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor={`config-provision-${location.id}`}>Tabela de provisões</Label>
                          <select
                            id={`config-provision-${location.id}`}
                            value={configProvisionTableId}
                            onChange={(event) => setConfigProvisionTableId(event.target.value)}
                            className={selectClass}
                            required
                            disabled={pending}
                          >
                            <option value="">Selecione</option>
                            {data.taxTables
                              .filter((table) => table.active && table.table_kind === "PROVISOES")
                              .map((table) => (
                                <option key={table.id} value={table.id}>{table.name}</option>
                              ))}
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor={`config-benefit-${location.id}`}>Tabela de benefícios</Label>
                          <select
                            id={`config-benefit-${location.id}`}
                            value={configBenefitTableId}
                            onChange={(event) => setConfigBenefitTableId(event.target.value)}
                            className={selectClass}
                            required
                            disabled={pending}
                          >
                            <option value="">Selecione</option>
                            {data.benefitTables
                              .filter((table) => table.active)
                              .map((table) => (
                                <option key={table.id} value={table.id}>{table.name}</option>
                              ))}
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor={`config-from-${location.id}`}>Aplicar a partir de</Label>
                          <Input
                            id={`config-from-${location.id}`}
                            type="date"
                            value={configValidFrom}
                            onChange={(event) => setConfigValidFrom(event.target.value)}
                            required
                            disabled={pending}
                          />
                        </div>
                        <div className="flex items-end">
                          <Button
                            type="submit"
                            size="sm"
                            disabled={
                              pending ||
                              !configChargeTableId ||
                              !configProvisionTableId ||
                              !configBenefitTableId
                            }
                          >
                            {pending ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                            ) : (
                              <Save className="h-4 w-4" aria-hidden />
                            )}
                            Salvar tabelas
                          </Button>
                        </div>
                        {data.taxTables.every((table) => !table.active || table.table_kind !== "ENCARGOS") ||
                        data.taxTables.every((table) => !table.active || table.table_kind !== "PROVISOES") ||
                        data.benefitTables.every((table) => !table.active) ? (
                          <p className="text-xs text-amber-700 dark:text-amber-300 sm:col-span-2 lg:col-span-4">
                            Cadastre e ative tabelas de Encargos, Provisões e Benefícios antes de configurar a sub-obra.
                          </p>
                        ) : null}
                      </form>
                    ) : null}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
