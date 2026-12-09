"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WorkforceAllocationTableAssignmentsManager } from "@/components/rh/WorkforceAllocationTableAssignmentsManager";
import {
  deleteWorkforceTaxTableAction,
  deleteWorkforceTaxTableItemAction,
  saveWorkforceTaxTableAction,
  saveWorkforceTaxTableLocationsAction,
  saveWorkforceTaxTableItemAction,
  setWorkforceTaxTableActiveAction,
  setWorkforceTaxTableItemActiveAction,
} from "@/lib/actions/workforce-cost.actions";
import type { CostItemGroupValue, WorkforceTaxTableItemRow } from "@/lib/types/database";
import type {
  WorkforceAllocationCostLinks,
  WorkforceCostManagementData,
  WorkforceTaxTableSummary,
} from "@/lib/types/workforce-cost";
import {
  COST_GROUP_LABEL,
  COST_GROUPS,
  ENCARGO_RATE_FIELDS,
  PROVISION_RATE_FIELDS,
  TAX_TABLE_RATE_FIELDS,
  formatCurrency,
  formatPercent,
  sumActiveTaxTableRates,
  type TaxTableRateCode,
  type TaxTableKind,
} from "@/lib/workforce-costs";

type TableDraft = {
  name: string;
  description: string;
  rates: Record<TaxTableRateCode, string>;
};
type ItemDraft = {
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

function emptyTableDraft(): TableDraft {
  return {
    name: "",
    description: "",
    rates: Object.fromEntries(TAX_TABLE_RATE_FIELDS.map((field) => [field.code, ""])) as Record<
      TaxTableRateCode,
      string
    >,
  };
}
const EMPTY_ITEM: ItemDraft = {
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
const SELECT_CLASS = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

function itemDraftFromRow(item: WorkforceTaxTableItemRow): ItemDraft {
  return {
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

export function WorkforceTaxTablesManager({
  data,
  canManage,
  tableKind,
  allocationLinks,
}: {
  data: WorkforceCostManagementData;
  canManage: boolean;
  tableKind: TaxTableKind;
  allocationLinks?: WorkforceAllocationCostLinks;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const tables = useMemo(
    () => data.taxTables.filter((table) => table.table_kind === tableKind),
    [data.taxTables, tableKind],
  );
  const rateFields = tableKind === "ENCARGOS" ? ENCARGO_RATE_FIELDS : PROVISION_RATE_FIELDS;
  const tableLabel = tableKind === "ENCARGOS" ? "encargos" : "provisões";
  const componentLabel = tableKind === "ENCARGOS" ? "encargo" : "provisão";
  const tableIds = useMemo(() => new Set(tables.map((table) => table.id)), [tables]);
  const [selectedTableId, setSelectedTableId] = useState(
    tables.find((table) => table.active)?.id ?? tables[0]?.id ?? "",
  );
  const [tableDraft, setTableDraft] = useState<TableDraft>(emptyTableDraft);
  const [editingTable, setEditingTable] = useState(false);
  const [editingTableId, setEditingTableId] = useState<string | null>(null);
  const [selectedLocationIds, setSelectedLocationIds] = useState<string[]>(() => {
    const table = tables.find((item) => item.id === selectedTableId);
    return table?.assigned_location_ids ?? [];
  });
  const [assignmentValidFrom, setAssignmentValidFrom] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [assignmentValidTo, setAssignmentValidTo] = useState("");
  const [itemDraft, setItemDraft] = useState<ItemDraft>(EMPTY_ITEM);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [addingItem, setAddingItem] = useState(false);
  const [error, setError] = useState("");

  const selectedTable = tables.find((table) => table.id === selectedTableId);
  const allLocations = useMemo(
    () =>
      data.clients.flatMap((client) =>
        client.locations.map((location) => ({
          ...location,
          clientName: client.name,
          clientActive: client.active,
        })),
      ),
    [data.clients],
  );
  const tableItems = useMemo(
    () =>
      data.taxTableItems
        .filter((item) => item.tax_table_id === selectedTableId)
        .sort((left, right) => left.code.localeCompare(right.code, "pt-BR")),
    [data.taxTableItems, selectedTableId],
  );
  const currentTableByLocation = useMemo(
    () => new Map(
      data.taxAssignments
        .filter((assignment) =>
          assignment.location_id !== null &&
          tableIds.has(assignment.tax_table_id) &&
          assignment.valid_from <= assignmentValidFrom &&
          (!assignment.valid_to || assignment.valid_to >= assignmentValidFrom),
        )
        .map((assignment) => [assignment.location_id as string, assignment.tax_table_id]),
    ),
    [data.taxAssignments, assignmentValidFrom, tableIds],
  );
  const ratesByTable = useMemo(() => {
    const rates = new Map<string, Map<string, WorkforceTaxTableItemRow>>();
    for (const item of data.taxTableItems) {
      const byCode = rates.get(item.tax_table_id) ?? new Map<string, WorkforceTaxTableItemRow>();
      byCode.set(item.code, item);
      rates.set(item.tax_table_id, byCode);
    }
    return rates;
  }, [data.taxTableItems]);

  function runAction(
    action: () => Promise<{ success: boolean; message: string; id?: string }>,
    onSuccess: (id?: string) => void,
  ) {
    setError("");
    startTransition(async () => {
      const result = await action();
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      onSuccess(result.id);
      toast.success(result.message);
      router.refresh();
    });
  }

  function selectTable(tableId: string) {
    setSelectedTableId(tableId);
    const table = tables.find((item) => item.id === tableId);
    setSelectedLocationIds(table?.assigned_location_ids ?? []);
    setAssignmentValidFrom(new Date().toISOString().slice(0, 10));
    setAssignmentValidTo("");
    setEditingItemId(null);
    setAddingItem(false);
    setTableDraft(emptyTableDraft());
    setEditingTable(false);
    setEditingTableId(null);
    setTableDraft(emptyTableDraft());
    setError("");
  }

  function startCreateTable() {
    setSelectedTableId("");
    setSelectedLocationIds([]);
    setAssignmentValidFrom(new Date().toISOString().slice(0, 10));
    setAssignmentValidTo("");
    setTableDraft(emptyTableDraft());
    setEditingTable(true);
    setEditingTableId(null);
    setEditingItemId(null);
    setAddingItem(false);
  }

  function startEditTable(table: WorkforceTaxTableSummary) {
    setSelectedTableId(table.id);
    setSelectedLocationIds(table.assigned_location_ids);
    setEditingTable(false);
    setEditingTableId(table.id);
    setTableDraft({
      name: table.name,
      description: table.description ?? "",
      rates: Object.fromEntries(
        rateFields.map((field) => {
          const item = data.taxTableItems.find(
            (taxItem) => taxItem.tax_table_id === table.id && taxItem.code === field.code,
          );
          return [field.code, item ? String(item.value) : ""];
        }),
      ) as Record<TaxTableRateCode, string>,
    });
    setEditingItemId(null);
    setAddingItem(false);
    setError("");
  }

  function submitTable(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    runAction(
      () => saveWorkforceTaxTableAction({
        tableKind,
        id: editingTable ? null : editingTableId,
        ...tableDraft,
      }),
      (id) => {
        if (id) setSelectedTableId(id);
        setEditingTable(false);
        setEditingTableId(null);
        setTableDraft(emptyTableDraft());
      },
    );
  }

  function cancelEditTable() {
    setEditingTable(false);
    setEditingTableId(null);
    setTableDraft(emptyTableDraft());
    if (!selectedTableId) setSelectedTableId(tables[0]?.id ?? "");
  }

  function deleteTable(table: WorkforceTaxTableSummary) {
    if (
      pending ||
      !window.confirm(
        `Excluir permanentemente a tabela “${table.name}” e seus ${tableLabel}? Vínculos atuais ou futuros precisam ser removidos antes.`,
      )
    ) return;
    runAction(
      () => deleteWorkforceTaxTableAction({ id: table.id, tableKind }),
      () => {
        if (selectedTableId === table.id) {
          const nextTable = tables.find((candidate) => candidate.id !== table.id);
          setSelectedTableId(nextTable?.id ?? "");
          setSelectedLocationIds(nextTable?.assigned_location_ids ?? []);
        }
        if (editingTableId === table.id) {
          setEditingTableId(null);
          setTableDraft(emptyTableDraft());
        }
      },
    );
  }

  function toggleTable(table: WorkforceTaxTableSummary) {
    runAction(
      () => setWorkforceTaxTableActiveAction({ id: table.id, active: !table.active }),
      () => undefined,
    );
  }

  function saveLocations(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTableId) return;
    runAction(
      () => saveWorkforceTaxTableLocationsAction({
        taxTableId: selectedTableId,
        locationIds: selectedLocationIds,
        validFrom: assignmentValidFrom,
        validTo: assignmentValidTo || null,
      }),
      () => undefined,
    );
  }

  function toggleLocation(locationId: string, checked: boolean) {
    setSelectedLocationIds((current) =>
      checked
        ? [...new Set([...current, locationId])]
        : current.filter((id) => id !== locationId),
    );
  }

  function changeAssignmentStart(date: string) {
    setAssignmentValidFrom(date);
    if (!selectedTableId) return;
    setSelectedLocationIds(
      data.taxAssignments
        .filter((assignment) =>
          assignment.location_id !== null &&
          assignment.tax_table_id === selectedTableId &&
          assignment.valid_from <= date &&
          (!assignment.valid_to || assignment.valid_to >= date),
        )
        .map((assignment) => assignment.location_id as string),
    );
  }

  function submitItem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTableId) return;
    runAction(
      () => saveWorkforceTaxTableItemAction({
        id: editingItemId,
        taxTableId: selectedTableId,
        ...itemDraft,
        code: editingItemId ? itemDraft.code : "",
        baseGroups: itemDraft.valueType === "PERCENTUAL" ? itemDraft.baseGroups : [],
        calcGroup: itemDraft.valueType === "PERCENTUAL" && itemDraft.calcGroup
          ? (itemDraft.calcGroup as CostItemGroupValue)
          : null,
        validTo: itemDraft.validTo || null,
      }),
      () => {
        setEditingItemId(null);
        setAddingItem(false);
        setItemDraft(EMPTY_ITEM);
      },
    );
  }

  function startEditItem(item: WorkforceTaxTableItemRow) {
    setEditingItemId(item.id);
    setAddingItem(false);
    setItemDraft(itemDraftFromRow(item));
  }

  function toggleItem(item: WorkforceTaxTableItemRow) {
    runAction(
      () => setWorkforceTaxTableItemActiveAction({ id: item.id, active: !item.active }),
      () => undefined,
    );
  }

  function deleteItem(item: WorkforceTaxTableItemRow) {
    if (pending || !window.confirm(`Excluir “${item.name}” desta tabela?`)) return;
    runAction(
      () => deleteWorkforceTaxTableItemAction({ id: item.id }),
      () => {
        if (editingItemId === item.id) {
          setEditingItemId(null);
          setItemDraft(EMPTY_ITEM);
        }
      },
    );
  }

  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">Tabelas de {tableLabel} cadastradas</h2>
            <p className="text-sm text-muted-foreground">
              Selecione uma tabela para gerenciar os vínculos. O total considera apenas as alíquotas ativas.
              Role a tabela horizontalmente para consultar todos os campos.
            </p>
          </div>
          {canManage && !editingTable && !editingTableId ? (
            <Button type="button" onClick={startCreateTable} disabled={pending}>
              <Plus className="h-4 w-4" aria-hidden />
              Nova tabela
            </Button>
          ) : null}
        </div>
        {tables.length === 0 ? (
          <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            Nenhuma tabela cadastrada.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full min-w-[2450px] text-sm">
              <thead className="border-b bg-muted/40 text-left">
                <tr>
                  <th className="sticky left-0 z-10 min-w-64 bg-muted/90 px-3 py-2 font-medium">
                    Tabela
                  </th>
                  {rateFields.map((field) => (
                    <th key={field.code} className="min-w-40 px-3 py-2 text-right font-medium">
                      {field.label}
                    </th>
                  ))}
                  <th className="min-w-36 px-3 py-2 text-right font-medium">
                    Total
                  </th>
                  <th className="min-w-28 px-3 py-2 text-right font-medium">Sub-obras</th>
                  <th className="min-w-24 px-3 py-2 font-medium">Status</th>
                  {canManage ? <th className="min-w-56 px-3 py-2 font-medium">Ações</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y">
                {tables.map((table) => {
                  const tableRates = ratesByTable.get(table.id);
                  const isEditing = editingTableId === table.id;
                  const formId = `tax-table-form-${table.id}`;
                  const rateItems = rateFields.flatMap((field) => {
                    const item = tableRates?.get(field.code);
                    return item ? [item] : [];
                  });
                  const draftTotal = rateFields.reduce((sum, field) => {
                    if (field.code === "ABONO_FINAL_ANO") return sum;
                    const value = Number(tableDraft.rates[field.code]);
                    return sum + (Number.isFinite(value) ? value : 0);
                  }, 0);
                  return (
                    <tr
                      key={table.id}
                      className={selectedTableId === table.id ? "bg-accent/40" : undefined}
                    >
                      <td className="sticky left-0 z-10 bg-card px-3 py-2">
                        {isEditing ? (
                          <div className="space-y-1.5">
                            <Input
                              form={formId}
                              aria-label="Nome da tabela"
                              value={tableDraft.name}
                              onChange={(event) =>
                                setTableDraft((current) => ({ ...current, name: event.target.value }))
                              }
                              maxLength={120}
                              required
                              disabled={pending}
                              className="min-w-52"
                            />
                            <Input
                              form={formId}
                              aria-label="Descrição da tabela"
                              value={tableDraft.description}
                              onChange={(event) =>
                                setTableDraft((current) => ({ ...current, description: event.target.value }))
                              }
                              maxLength={2000}
                              disabled={pending}
                              placeholder="Descrição (opcional)"
                              className="min-w-52 text-xs"
                            />
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="text-left font-medium text-primary underline-offset-4 hover:underline disabled:no-underline"
                              onClick={() => selectTable(table.id)}
                              disabled={pending || editingTable || editingTableId !== null}
                              aria-label={`Gerenciar tabela ${table.name}`}
                              aria-pressed={selectedTableId === table.id}
                            >
                              {table.name}
                            </button>
                            {table.description ? (
                              <span className="block max-w-64 truncate text-xs text-muted-foreground">
                                {table.description}
                              </span>
                            ) : null}
                          </>
                        )}
                      </td>
                      {rateFields.map((field) => {
                        const rateItem = tableRates?.get(field.code);
                        const fixedAmount = field.code === "ABONO_FINAL_ANO";
                        return (
                          <td
                            key={field.code}
                            className={`px-3 py-2 text-right tabular-nums ${
                              rateItem && !rateItem.active ? "text-muted-foreground line-through" : ""
                            }`}
                            title={rateItem && !rateItem.active ? "Alíquota inativa" : undefined}
                          >
                            {isEditing ? (
                              <Input
                                form={formId}
                                aria-label={`${field.label} (${fixedAmount ? "R$" : "%"})`}
                                type="number"
                                step={fixedAmount ? "0.01" : "0.0001"}
                                min="0"
                                value={tableDraft.rates[field.code]}
                                onChange={(event) =>
                                  setTableDraft((current) => ({
                                    ...current,
                                    rates: { ...current.rates, [field.code]: event.target.value },
                                  }))
                                }
                                required
                                disabled={pending}
                                className="h-9 min-w-32 text-right"
                              />
                            ) : rateItem
                              ? fixedAmount
                                ? formatCurrency(Number(rateItem.value))
                                : formatPercent(Number(rateItem.value) / 100)
                              : "—"}
                          </td>
                        );
                      })}
                      <td
                        className="px-3 py-2 text-right font-medium tabular-nums"
                        title="Soma das alíquotas ativas da tabela"
                      >
                        {isEditing
                          ? formatPercent(draftTotal / 100)
                          : rateItems.length > 0
                            ? formatPercent(sumActiveTaxTableRates(rateItems) / 100)
                            : "—"}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {table.assigned_location_ids.length}
                      </td>
                      <td className="px-3 py-2">
                        {table.active ? "Ativa" : "Inativa"}
                      </td>
                      {canManage ? (
                        <td className="px-3 py-2">
                          {isEditing ? (
                            <div className="flex gap-1">
                              <Button type="submit" size="sm" form={formId} disabled={pending}>
                                {pending
                                  ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                                  : <Save className="h-4 w-4" aria-hidden />}
                                Salvar
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={cancelEditTable}
                                disabled={pending}
                              >
                                <X className="h-4 w-4" aria-hidden />
                                Cancelar
                              </Button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => startEditTable(table)}
                                disabled={pending || editingTable || editingTableId !== null}
                                aria-label={`Editar tabela ${table.name}`}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden />
                                Editar
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant={table.active ? "outline" : "secondary"}
                                onClick={() => toggleTable(table)}
                                disabled={pending || editingTable || editingTableId !== null}
                              >
                                {table.active ? "Inativar" : "Reativar"}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="text-destructive hover:text-destructive"
                                onClick={() => deleteTable(table)}
                                disabled={pending || editingTable || editingTableId !== null}
                                aria-label={`Excluir tabela ${table.name}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden />
                                Excluir
                              </Button>
                            </div>
                          )}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {editingTableId ? (
          <form id={`tax-table-form-${editingTableId}`} onSubmit={submitTable} />
        ) : null}
        {editingTable ? (
          <form onSubmit={submitTable} className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="taxTableName">Nome da tabela</Label>
              <Input
                id="taxTableName"
                value={tableDraft.name}
                onChange={(event) => setTableDraft((current) => ({ ...current, name: event.target.value }))}
                maxLength={120}
                required
                disabled={pending}
                placeholder="Ex.: Encargos patronais — regime padrão"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="taxTableDescription">Descrição</Label>
              <Input
                id="taxTableDescription"
                value={tableDraft.description}
                onChange={(event) =>
                  setTableDraft((current) => ({ ...current, description: event.target.value }))
                }
                maxLength={2000}
                disabled={pending}
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <div>
                <h3 className="text-sm font-medium">Valores da tabela</h3>
                <p className="text-xs text-muted-foreground">
                  {tableKind === "PROVISOES"
                    ? "Informe os percentuais das provisões. O Abono Final de Ano é um valor mensal fixo em reais."
                    : `Informe os percentuais de ${tableLabel}.`}
                  {" "}Bases compostas são calculadas automaticamente.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {rateFields.map((field) => (
                  <div key={field.code} className="space-y-1.5">
                    <Label htmlFor={`tax-rate-${field.code}`}>
                      {field.label} ({field.code === "ABONO_FINAL_ANO" ? "R$" : "%"})
                    </Label>
                    <Input
                      id={`tax-rate-${field.code}`}
                      type="number"
                      step={field.code === "ABONO_FINAL_ANO" ? "0.01" : "0.0001"}
                      min="0"
                      value={tableDraft.rates[field.code]}
                      onChange={(event) =>
                        setTableDraft((current) => ({
                          ...current,
                          rates: { ...current.rates, [field.code]: event.target.value },
                        }))
                      }
                      placeholder="Informe a alíquota"
                      required
                      disabled={pending}
                    />
                  </div>
                ))}
              </div>
            </div>
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                Cadastrar tabela
              </Button>
              <Button type="button" variant="outline" onClick={cancelEditTable} disabled={pending}>
                <X className="h-4 w-4" aria-hidden />
                Cancelar
              </Button>
            </div>
          </form>
        ) : null}
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
        {selectedTable && !editingTable ? (
          <div className="border-t pt-4">
            {selectedTable.description ? (
              <p className="mb-3 text-sm text-muted-foreground">{selectedTable.description}</p>
            ) : null}
            {canManage ? (
              <form onSubmit={saveLocations} className="space-y-3">
                <div>
                  <h2 className="font-medium">Sub-obras vinculadas</h2>
                  <p className="text-sm text-muted-foreground">
                    Cada sub-obra usa uma única tabela por período. Ao trocar a tabela, o vínculo anterior
                    termina no dia anterior à nova vigência.
                  </p>
                </div>
                <div className="grid gap-3 sm:max-w-xl sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="taxAssignmentFrom">Vincular a partir de</Label>
                    <Input
                      id="taxAssignmentFrom"
                      type="date"
                      value={assignmentValidFrom}
                      onChange={(event) => changeAssignmentStart(event.target.value)}
                      required
                      disabled={pending}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="taxAssignmentTo">Vigência até (opcional)</Label>
                    <Input
                      id="taxAssignmentTo"
                      type="date"
                      value={assignmentValidTo}
                      onChange={(event) => setAssignmentValidTo(event.target.value)}
                      disabled={pending}
                    />
                  </div>
                </div>
                {allLocations.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Cadastre sub-obras antes de vincular a tabela.
                  </p>
                ) : (
                  <fieldset className="grid gap-2 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-3">
                    <legend className="px-1 text-xs text-muted-foreground">
                      Selecione uma ou mais sub-obras
                    </legend>
                    {allLocations.map((location) => {
                      const currentlyAssignedTable = currentTableByLocation.get(location.id);
                      const otherTable = currentlyAssignedTable && currentlyAssignedTable !== selectedTable.id
                        ? tables.find((table) => table.id === currentlyAssignedTable)
                        : null;
                      return (
                        <label key={location.id} className="flex items-start gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={selectedLocationIds.includes(location.id)}
                            onChange={(event) => toggleLocation(location.id, event.target.checked)}
                            disabled={pending || !location.active || !location.clientActive}
                          />
                          <span>
                            {location.name}
                            <span className="block text-xs text-muted-foreground">
                              {location.clientName}
                              {!location.active || !location.clientActive ? " (inativa)" : ""}
                            </span>
                            {otherTable ? (
                              <span className="block text-xs text-amber-700 dark:text-amber-300">
                          Atualmente: {otherTable.name}; será substituída
                              </span>
                            ) : null}
                          </span>
                        </label>
                      );
                    })}
                  </fieldset>
                )}
              <Button type="submit" variant="outline" disabled={pending || !selectedTable.active}>
                  {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                  Salvar vínculos ({selectedLocationIds.length})
                </Button>
                {!selectedTable.active ? (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    Reative a tabela para vincular sub-obras.
                  </p>
                ) : null}
              </form>
            ) : (
              <p className="text-sm text-muted-foreground">
                  Sub-obras vinculadas: {selectedTable.assigned_location_ids.length}
              </p>
            )}
          </div>
        ) : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </section>

      {selectedTable && !editingTable && editingTableId === null && allocationLinks ? (
        <WorkforceAllocationTableAssignmentsManager
          key={selectedTable.id}
          tableKind={tableKind}
          tableId={selectedTable.id}
          tableName={selectedTable.name}
          tableActive={selectedTable.active}
          links={allocationLinks}
          taxTables={data.taxTables}
          benefitTables={data.benefitTables}
          canManage={canManage}
        />
      ) : null}

      {selectedTable && !editingTable ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">Encargos da tabela</h2>
              <p className="text-sm text-muted-foreground">
                Os percentuais e as bases compostas são aplicados ao salário-base de cada nível de função
                das obras vinculadas.
              </p>
            </div>
            {canManage && !addingItem ? (
              <Button
                type="button"
                onClick={() => {
                  setAddingItem(true);
                  setEditingItemId(null);
                  setItemDraft(EMPTY_ITEM);
                }}
                disabled={pending || !selectedTable.active}
              >
                <Plus className="h-4 w-4" aria-hidden />
                Adicionar {componentLabel}
              </Button>
            ) : null}
          </div>

          {addingItem || editingItemId ? (
            <TaxItemForm
              draft={itemDraft}
              pending={pending}
              editing={Boolean(editingItemId)}
              componentLabel={componentLabel}
              onChange={setItemDraft}
              onSubmit={submitItem}
              onCancel={() => {
                setAddingItem(false);
                setEditingItemId(null);
                setItemDraft(EMPTY_ITEM);
              }}
            />
          ) : null}

          {tableItems.length === 0 ? (
            <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
              Esta tabela ainda não possui {tableLabel} cadastrados.
            </div>
          ) : (
            <ul className="divide-y rounded-lg border bg-card">
              {tableItems.map((item) => (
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
                      {item.base_groups.length
                        ? ` · base: ${item.base_groups.map((group) => COST_GROUP_LABEL[group]).join(" × ")}`
                        : ""}
                      {item.calc_group ? ` · grupo: ${COST_GROUP_LABEL[item.calc_group]}` : ""}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Vigência: {item.valid_from}{item.valid_to ? ` até ${item.valid_to}` : " em diante"}
                    </p>
                    {item.description ? (
                      <p className="text-xs text-muted-foreground">{item.description}</p>
                    ) : null}
                  </div>
                  {canManage ? (
                    <div className="flex flex-wrap gap-1">
                      <Button type="button" size="sm" variant="outline" onClick={() => startEditItem(item)} disabled={pending}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden />
                        Editar
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={item.active ? "outline" : "secondary"}
                        onClick={() => toggleItem(item)}
                        disabled={pending}
                      >
                        {item.active ? "Inativar" : "Reativar"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        onClick={() => deleteItem(item)}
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
        </section>
      ) : null}
    </div>
  );
}

function TaxItemForm({
  draft,
  pending,
  editing,
  componentLabel,
  onChange,
  onSubmit,
  onCancel,
}: {
  draft: ItemDraft;
  pending: boolean;
  editing: boolean;
  componentLabel: string;
  onChange: (draft: ItemDraft) => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-lg border bg-card p-4">
      <div>
        <h3 className="font-medium">
          {editing ? `Editar ${componentLabel}` : `Nova ${componentLabel}`}
        </h3>
        <p className="text-xs text-muted-foreground">O código é gerado automaticamente ao cadastrar.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5 lg:col-span-2">
          <Label htmlFor="taxItemName">Componente</Label>
          <Input
            id="taxItemName"
            value={draft.name}
            onChange={(event) => onChange({ ...draft, name: event.target.value })}
            maxLength={120}
            required
            disabled={pending}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="taxItemType">Tipo de cálculo</Label>
          <select
            id="taxItemType"
            value={draft.valueType}
            onChange={(event) => onChange({
              ...draft,
              valueType: event.target.value as "FIXO" | "PERCENTUAL",
              baseGroups: event.target.value === "FIXO" ? [] : draft.baseGroups,
              calcGroup: event.target.value === "FIXO" ? "" : draft.calcGroup,
            })}
            className={SELECT_CLASS}
            disabled={pending}
          >
            <option value="PERCENTUAL">Percentual (%)</option>
            <option value="FIXO">Valor fixo (R$/mês)</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="taxItemValue">{draft.valueType === "PERCENTUAL" ? "Alíquota (%)" : "Valor mensal"}</Label>
          <Input
            id="taxItemValue"
            type="number"
            step="0.0001"
            min="0"
            value={draft.value}
            onChange={(event) => onChange({ ...draft, value: event.target.value })}
            required
            disabled={pending}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="taxItemFrom">Vigência de</Label>
          <Input
            id="taxItemFrom"
            type="date"
            value={draft.validFrom}
            onChange={(event) => onChange({ ...draft, validFrom: event.target.value })}
            required
            disabled={pending}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="taxItemTo">Vigência até</Label>
          <Input
            id="taxItemTo"
            type="date"
            value={draft.validTo}
            onChange={(event) => onChange({ ...draft, validTo: event.target.value })}
            disabled={pending}
          />
        </div>
        <div className="space-y-1.5 lg:col-span-2">
          <Label htmlFor="taxItemGroup">Grupo alimentado pelo componente</Label>
          <select
            id="taxItemGroup"
            value={draft.calcGroup}
            onChange={(event) => onChange({ ...draft, calcGroup: event.target.value })}
            className={SELECT_CLASS}
            disabled={pending || draft.valueType === "FIXO"}
          >
            <option value="">Não alimenta grupo</option>
            {COST_GROUPS.map((group) => (
              <option key={group} value={group}>{COST_GROUP_LABEL[group]}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
          <Label htmlFor="taxItemDescription">Descrição</Label>
          <Input
            id="taxItemDescription"
            value={draft.description}
            onChange={(event) => onChange({ ...draft, description: event.target.value })}
            maxLength={2000}
            disabled={pending}
          />
        </div>
      </div>

      {draft.valueType === "PERCENTUAL" ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Grupos na base (multiplicados pelo salário-base)</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {COST_GROUPS.map((group) => (
              <label key={group} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={draft.baseGroups.includes(group)}
                  onChange={(event) => onChange({
                    ...draft,
                    baseGroups: event.target.checked
                      ? [...draft.baseGroups, group]
                      : draft.baseGroups.filter((selected) => selected !== group),
                  })}
                  disabled={pending}
                />
                {COST_GROUP_LABEL[group]}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
          {editing ? `Salvar ${componentLabel}` : `Cadastrar ${componentLabel}`}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          <X className="h-4 w-4" aria-hidden />
          Cancelar
        </Button>
      </div>
    </form>
  );
}
