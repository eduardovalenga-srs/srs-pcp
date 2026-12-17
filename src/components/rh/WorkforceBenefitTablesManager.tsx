"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Plus, Save, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WorkforceAllocationTableAssignmentsManager } from "@/components/rh/WorkforceAllocationTableAssignmentsManager";
import {
  saveWorkforceBenefitTableAction,
  setWorkforceBenefitTableActiveAction,
} from "@/lib/actions/workforce-cost.actions";
import type { WorkforceBenefitTableRow } from "@/lib/types/database";
import type {
  WorkforceAllocationCostLinks,
  WorkforceBenefitTableSummary,
  WorkforceCostManagementData,
} from "@/lib/types/workforce-cost";
import {
  BENEFIT_TABLE_FIELDS,
  formatCurrency,
  sumBenefitTableValues,
  type BenefitTableFieldCode,
} from "@/lib/workforce-costs";

type BenefitDraft = {
  name: string;
  description: string;
  benefits: Record<BenefitTableFieldCode, string>;
};

function emptyDraft(): BenefitDraft {
  return {
    name: "",
    description: "",
    benefits: Object.fromEntries(BENEFIT_TABLE_FIELDS.map((field) => [field.key, ""])) as Record<
      BenefitTableFieldCode,
      string
    >,
  };
}

function draftFromTable(table: WorkforceBenefitTableRow): BenefitDraft {
  return {
    name: table.name,
    description: table.description ?? "",
    benefits: Object.fromEntries(
      BENEFIT_TABLE_FIELDS.map((field) => [field.key, String(table[field.column])]),
    ) as Record<BenefitTableFieldCode, string>,
  };
}

const SELECT_CLASS = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

export function WorkforceBenefitTablesManager({
  data,
  canManage,
  allocationLinks,
}: {
  data: WorkforceCostManagementData;
  canManage: boolean;
  allocationLinks?: WorkforceAllocationCostLinks;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selectedTableId, setSelectedTableId] = useState(
    data.benefitTables.find((table) => table.active)?.id ?? data.benefitTables[0]?.id ?? "",
  );
  const [draft, setDraft] = useState<BenefitDraft>(emptyDraft);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");

  const selectedTable = data.benefitTables.find((table) => table.id === selectedTableId);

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

  function selectTable(id: string) {
    setSelectedTableId(id);
    setEditing(false);
    setDraft(emptyDraft());
    setError("");
  }

  function startCreate() {
    setSelectedTableId("");
    setDraft(emptyDraft());
    setEditing(true);
    setError("");
  }

  function startEdit(table: WorkforceBenefitTableRow) {
    setDraft(draftFromTable(table));
    setEditing(true);
    setError("");
  }

  function submitTable(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    runAction(
      () => saveWorkforceBenefitTableAction({
        id: editing && selectedTable ? selectedTable.id : null,
        ...draft,
      }),
      (id) => {
        if (id) setSelectedTableId(id);
        setEditing(false);
        setDraft(emptyDraft());
      },
    );
  }

  function toggleTable(table: WorkforceBenefitTableSummary) {
    runAction(
      () => setWorkforceBenefitTableActiveAction({ id: table.id, active: !table.active }),
      () => undefined,
    );
  }

  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <div>
          <h2 className="font-semibold">Tabelas de benefícios cadastradas</h2>
          <p className="text-sm text-muted-foreground">
            Valores mensais por tabela. Cada tabela pode ser compartilhada por várias sub-obras.
          </p>
        </div>
        {data.benefitTables.length === 0 ? (
          <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            Nenhuma tabela de benefícios cadastrada.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full min-w-[2050px] text-sm">
              <thead className="border-b bg-muted/40 text-left">
                <tr>
                  <th className="sticky left-0 z-10 min-w-64 bg-muted/90 px-3 py-2 font-medium">Código / tabela</th>
                  {BENEFIT_TABLE_FIELDS.map((field) => (
                    <th key={field.key} className="min-w-40 px-3 py-2 text-right font-medium">{field.label}</th>
                  ))}
                  <th className="min-w-36 px-3 py-2 text-right font-medium">Total de benefícios</th>
                  <th className="min-w-24 px-3 py-2 text-right font-medium">Sub-obras</th>
                  <th className="min-w-24 px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.benefitTables.map((table) => (
                  <tr
                    key={table.id}
                    className={selectedTableId === table.id ? "bg-accent/40" : undefined}
                  >
                    <td className="sticky left-0 z-10 bg-card px-3 py-2">
                      <button
                        type="button"
                        className="text-left font-medium text-primary underline-offset-4 hover:underline disabled:no-underline"
                        onClick={() => selectTable(table.id)}
                        disabled={pending || editing}
                        aria-label={`Gerenciar tabela de benefícios ${table.name}`}
                      >
                        <span className="mr-1 rounded bg-muted px-1.5 py-0.5 text-xs">{table.code}</span>
                        {table.name}
                      </button>
                      {table.description ? (
                        <span className="block max-w-64 truncate text-xs text-muted-foreground">
                          {table.description}
                        </span>
                      ) : null}
                    </td>
                    {BENEFIT_TABLE_FIELDS.map((field) => (
                      <td key={field.key} className="px-3 py-2 text-right tabular-nums">
                        {formatCurrency(Number(table[field.column]))}
                      </td>
                    ))}
                    <td
                      className="px-3 py-2 text-right font-medium tabular-nums"
                      title="Soma dos valores mensais dos benefícios da tabela"
                    >
                      {formatCurrency(sumBenefitTableValues(table))}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{table.assigned_subwork_ids.length}</td>
                    <td className="px-3 py-2">{table.active ? "Ativa" : "Inativa"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-[min(100%,20rem)] flex-1 space-y-1.5">
            <Label htmlFor="benefitTableSelect">Tabela de benefícios</Label>
            <select
              id="benefitTableSelect"
              value={selectedTableId}
              onChange={(event) => selectTable(event.target.value)}
              className={SELECT_CLASS}
              disabled={pending || editing}
            >
              <option value="">Selecione uma tabela</option>
              {data.benefitTables.map((table) => (
                <option key={table.id} value={table.id}>
                  {table.code} — {table.name}{table.active ? "" : " (inativa)"}
                </option>
              ))}
            </select>
          </div>
          {canManage ? (
            <div className="flex gap-2">
              {selectedTable && !editing ? (
                <>
                  <Button type="button" variant="outline" onClick={() => startEdit(selectedTable)} disabled={pending}>
                    <Pencil className="h-4 w-4" aria-hidden />
                    Editar tabela
                  </Button>
                  <Button
                    type="button"
                    variant={selectedTable.active ? "outline" : "secondary"}
                    onClick={() => toggleTable(selectedTable)}
                    disabled={pending}
                  >
                    {selectedTable.active ? "Inativar" : "Reativar"}
                  </Button>
                </>
              ) : null}
              {!editing ? (
                <Button type="button" onClick={startCreate} disabled={pending}>
                  <Plus className="h-4 w-4" aria-hidden />
                  Nova tabela
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>

        {editing ? (
          <form onSubmit={submitTable} className="space-y-4 border-t pt-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="benefitTableName">Nome da tabela</Label>
                <Input
                  id="benefitTableName"
                  value={draft.name}
                  onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
                  maxLength={120}
                  required
                  disabled={pending}
                  placeholder="Ex.: Benefícios padrão"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="benefitTableDescription">Descrição</Label>
                <Input
                  id="benefitTableDescription"
                  value={draft.description}
                  onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))}
                  maxLength={2000}
                  disabled={pending}
                />
              </div>
            </div>
            <div>
              <h3 className="text-sm font-medium">Valores mensais (R$)</h3>
              <p className="mb-3 text-xs text-muted-foreground">
                Informe o custo líquido da empresa para cada benefício. O código da tabela é gerado automaticamente.
              </p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {BENEFIT_TABLE_FIELDS.map((field) => (
                  <div key={field.key} className="space-y-1.5">
                    <Label htmlFor={`benefit-${field.key}`}>{field.label}</Label>
                    <Input
                      id={`benefit-${field.key}`}
                      type="number"
                      step="0.01"
                      min="0"
                      value={draft.benefits[field.key]}
                      onChange={(event) => setDraft((current) => ({
                        ...current,
                        benefits: { ...current.benefits, [field.key]: event.target.value },
                      }))}
                      required
                      disabled={pending}
                    />
                  </div>
                ))}
              </div>
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                Salvar tabela
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEditing(false);
                  setDraft(emptyDraft());
                  if (!selectedTable) setSelectedTableId(data.benefitTables[0]?.id ?? "");
                }}
                disabled={pending}
              >
                <X className="h-4 w-4" aria-hidden />
                Cancelar
              </Button>
            </div>
          </form>
        ) : null}

        {selectedTable && !editing && allocationLinks ? (
          <WorkforceAllocationTableAssignmentsManager
            key={selectedTable.id}
            tableKind="BENEFICIOS"
            tableId={selectedTable.id}
            tableName={selectedTable.name}
            tableActive={selectedTable.active}
            links={allocationLinks}
            taxTables={data.taxTables}
            benefitTables={data.benefitTables}
            canManage={canManage}
          />
        ) : null}
        {error && !editing ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </section>
    </div>
  );
}
