"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { saveWorkforceAllocationTableAssignmentsAction } from "@/lib/actions/workforce-allocation.actions";
import type {
  WorkforceAllocationBenefitAssignmentRow,
  WorkforceAllocationTaxAssignmentRow,
  WorkforceBenefitTableRow,
  WorkforceTaxTableRow,
} from "@/lib/types/database";
import type { WorkforceAllocationCostLinks } from "@/lib/types/workforce-cost";

type TableKind = "ENCARGOS" | "PROVISOES" | "BENEFICIOS";

const INPUT_CLASS = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
const today = () => new Date().toISOString().slice(0, 10);

export function WorkforceAllocationTableAssignmentsManager({
  tableKind,
  tableId,
  tableName,
  tableActive,
  links,
  taxTables,
  benefitTables,
  canManage,
}: {
  tableKind: TableKind;
  tableId: string;
  tableName: string;
  tableActive: boolean;
  links: WorkforceAllocationCostLinks;
  taxTables: WorkforceTaxTableRow[];
  benefitTables: WorkforceBenefitTableRow[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [validFrom, setValidFrom] = useState(today);
  const [validTo, setValidTo] = useState("");
  const [selectedSubworkIds, setSelectedSubworkIds] = useState<string[]>(() => {
    const date = today();
    return getCurrentAssignments(links, tableKind, taxTables)
      .filter(
        (assignment) =>
          assignment.tableId === tableId &&
          assignment.validFrom <= date &&
          (!assignment.validTo || assignment.validTo >= date),
      )
      .map((assignment) => assignment.subworkId);
  });

  const subworks = useMemo(() => {
    const workById = new Map(links.works.map((work) => [work.id, work]));
    return [...links.subworks].sort((left, right) => {
      const leftWork = workById.get(left.work_id)?.name ?? "";
      const rightWork = workById.get(right.work_id)?.name ?? "";
      return `${leftWork} ${left.name}`.localeCompare(`${rightWork} ${right.name}`, "pt-BR");
    });
  }, [links.subworks, links.works]);

  const currentTableBySubwork = useMemo(() => {
    const assignments = getCurrentAssignments(links, tableKind, taxTables)
      .filter(
        (assignment) =>
          assignment.validFrom <= validFrom &&
          (!assignment.validTo || assignment.validTo >= validFrom),
      );
    return new Map(assignments.map((assignment) => [assignment.subworkId, assignment.tableId]));
  }, [links, tableKind, taxTables, validFrom]);

  const tableNameById = useMemo(() => {
    if (tableKind === "BENEFICIOS") {
      return new Map(benefitTables.map((table) => [table.id, table.name]));
    }
    return new Map(taxTables.map((table) => [table.id, table.name]));
  }, [benefitTables, tableKind, taxTables]);

  function changeStartDate(date: string) {
    setValidFrom(date);
    setSelectedSubworkIds(
      getCurrentAssignments(links, tableKind, taxTables)
        .filter(
          (assignment) =>
            assignment.tableId === tableId &&
            assignment.validFrom <= date &&
            (!assignment.validTo || assignment.validTo >= date),
        )
        .map((assignment) => assignment.subworkId),
    );
  }

  function toggleSubwork(subworkId: string, checked: boolean) {
    setSelectedSubworkIds((current) =>
      checked
        ? [...new Set([...current, subworkId])]
        : current.filter((id) => id !== subworkId),
    );
  }

  function save() {
    startTransition(async () => {
      const result = await saveWorkforceAllocationTableAssignmentsAction({
        tableKind,
        tableId,
        subworkIds: selectedSubworkIds,
        validFrom,
        validTo: validTo || null,
      });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  const activeSubworks = subworks.filter((subwork) => {
    const work = links.works.find((item) => item.id === subwork.work_id);
    return subwork.active && work?.active;
  });

  return (
    <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
      <div>
        <h2 className="font-semibold">Nova estrutura — sub-obras vinculadas</h2>
        <p className="text-sm text-muted-foreground">
          Selecione as sub-obras que usarão “{tableName}”. Os vínculos da estrutura antiga
          e as outras categorias de custo não serão alterados.
        </p>
      </div>
      <div className="grid gap-3 sm:max-w-xl sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`allocation-assignment-from-${tableId}`}>Vincular a partir de</Label>
          <input
            id={`allocation-assignment-from-${tableId}`}
            type="date"
            className={INPUT_CLASS}
            value={validFrom}
            onChange={(event) => changeStartDate(event.target.value)}
            disabled={pending || !canManage || !tableActive}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`allocation-assignment-to-${tableId}`}>Vigência até (opcional)</Label>
          <input
            id={`allocation-assignment-to-${tableId}`}
            type="date"
            className={INPUT_CLASS}
            value={validTo}
            onChange={(event) => setValidTo(event.target.value)}
            disabled={pending || !canManage || !tableActive}
            min={validFrom}
          />
        </div>
      </div>
      {activeSubworks.length === 0 ? (
        <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
          Cadastre uma obra e uma sub-obra ativa na nova estrutura antes de vincular a tabela.
        </p>
      ) : (
        <fieldset className="grid gap-2 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-3">
          <legend className="px-1 text-xs text-muted-foreground">
            Selecione sub-obras para esta tabela
          </legend>
          {subworks.map((subwork) => {
            const work = links.works.find((item) => item.id === subwork.work_id);
            const active = Boolean(subwork.active && work?.active);
            const otherTableId = currentTableBySubwork.get(subwork.id);
            const otherTable = otherTableId && otherTableId !== tableId
              ? tableNameById.get(otherTableId)
              : null;
            return (
              <label key={subwork.id} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={selectedSubworkIds.includes(subwork.id)}
                  onChange={(event) => toggleSubwork(subwork.id, event.target.checked)}
                  disabled={pending || !canManage || !tableActive || !active}
                />
                <span>
                  {subwork.name}
                  <span className="block text-xs text-muted-foreground">
                    {work?.name ?? "Obra não encontrada"}{!active ? " (inativa)" : ""}
                  </span>
                  {otherTable ? (
                    <span className="block text-xs text-amber-700 dark:text-amber-300">
                      Atualmente: {otherTable}; será substituída
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      {canManage ? (
        <Button
          type="button"
          variant="outline"
          onClick={save}
          disabled={pending || !tableActive || !validFrom || Boolean(validTo && validTo < validFrom)}
        >
          {pending
            ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            : <Save className="h-4 w-4" aria-hidden />}
          Salvar vínculos ({selectedSubworkIds.length})
        </Button>
      ) : null}
    </section>
  );
}

type CurrentAssignment = {
  subworkId: string;
  tableId: string;
  validFrom: string;
  validTo: string | null;
};

function getCurrentAssignments(
  links: WorkforceAllocationCostLinks,
  tableKind: TableKind,
  taxTables: WorkforceTaxTableRow[],
): CurrentAssignment[] {
  if (tableKind === "BENEFICIOS") {
    return links.benefitAssignments.map((assignment: WorkforceAllocationBenefitAssignmentRow) => ({
      subworkId: assignment.subwork_id,
      tableId: assignment.benefit_table_id,
      validFrom: assignment.valid_from,
      validTo: assignment.valid_to,
    }));
  }
  return links.taxAssignments
    .filter((assignment: WorkforceAllocationTaxAssignmentRow) => {
      const table = taxTables.find((candidate) => candidate.id === assignment.tax_table_id);
      return table?.table_kind === tableKind;
    })
    .map((assignment) => ({
      subworkId: assignment.subwork_id,
      tableId: assignment.tax_table_id,
      validFrom: assignment.valid_from,
      validTo: assignment.valid_to,
    }));
}
