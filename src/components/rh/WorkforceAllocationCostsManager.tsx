"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { saveWorkforceSubworkCostTablesAction } from "@/lib/actions/workforce-allocation.actions";
import type {
  WorkforceAllocationBenefitAssignmentRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationTaxAssignmentRow,
  WorkforceAllocationWorkRow,
  WorkforceBenefitTableRow,
  WorkforceTaxTableRow,
} from "@/lib/types/database";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
const today = () => new Date().toISOString().slice(0, 10);
type CostAssignmentDraft = {
  chargeTableId: string;
  provisionTableId: string;
  benefitTableId: string;
  validFrom: string;
};

export function WorkforceAllocationCostsManager({
  works,
  subworks,
  taxTables,
  benefitTables,
  taxAssignments,
  benefitAssignments,
  canManage,
}: {
  works: WorkforceAllocationWorkRow[];
  subworks: WorkforceAllocationSubworkRow[];
  taxTables: WorkforceTaxTableRow[];
  benefitTables: WorkforceBenefitTableRow[];
  taxAssignments: WorkforceAllocationTaxAssignmentRow[];
  benefitAssignments: WorkforceAllocationBenefitAssignmentRow[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const activeSubworks = useMemo(
    () => subworks.filter((subwork) => subwork.active),
    [subworks],
  );
  const [selectedSubworkId, setSelectedSubworkId] = useState(activeSubworks[0]?.id ?? "");
  const selectedSubwork = activeSubworks.find((subwork) => subwork.id === selectedSubworkId);
  const selectedWork = works.find((work) => work.id === selectedSubwork?.work_id);
  const defaultDraft: CostAssignmentDraft = {
    chargeTableId: taxAssignments.find((assignment) => {
      const table = taxTables.find((item) => item.id === assignment.tax_table_id);
      return assignment.subwork_id === selectedSubworkId &&
        table?.table_kind === "ENCARGOS" &&
        assignment.valid_from <= today() &&
        (!assignment.valid_to || assignment.valid_to >= today());
    })?.tax_table_id ?? "",
    provisionTableId: taxAssignments.find((assignment) => {
      const table = taxTables.find((item) => item.id === assignment.tax_table_id);
      return assignment.subwork_id === selectedSubworkId &&
        table?.table_kind === "PROVISOES" &&
        assignment.valid_from <= today() &&
        (!assignment.valid_to || assignment.valid_to >= today());
    })?.tax_table_id ?? "",
    benefitTableId: benefitAssignments.find(
      (assignment) =>
        assignment.subwork_id === selectedSubworkId &&
        assignment.valid_from <= today() &&
        (!assignment.valid_to || assignment.valid_to >= today()),
    )?.benefit_table_id ?? "",
    validFrom: today(),
  };
  const [draftBySubwork, setDraftBySubwork] = useState<Record<string, CostAssignmentDraft>>({});
  const draft = draftBySubwork[selectedSubworkId] ?? defaultDraft;

  function updateDraft(patch: Partial<CostAssignmentDraft>) {
    setDraftBySubwork((current) => ({
      ...current,
      [selectedSubworkId]: { ...draft, ...patch },
    }));
  }

  function save() {
    if (!selectedSubworkId) return;
    startTransition(async () => {
      const result = await saveWorkforceSubworkCostTablesAction({
        subworkId: selectedSubworkId,
        chargeTableId: draft.chargeTableId,
        provisionTableId: draft.provisionTableId,
        benefitTableId: draft.benefitTableId,
        validFrom: draft.validFrom,
      });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  if (works.length === 0 || activeSubworks.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
        Cadastre uma obra e uma sub-obra na Estrutura Atual antes de vincular custos.
      </p>
    );
  }

  const activeChargeTables = taxTables.filter((table) => table.table_kind === "ENCARGOS" && table.active);
  const activeProvisionTables = taxTables.filter((table) => table.table_kind === "PROVISOES" && table.active);
  const activeBenefitTables = benefitTables.filter((table) => table.active);

  return (
    <div className="space-y-5">
      <section className="grid gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2">
        <div className="space-y-1.5 sm:col-span-2">
          <h2 className="font-semibold">Custos da Estrutura Atual</h2>
          <p className="text-sm text-muted-foreground">
            As definições de tabelas continuam reutilizáveis; estes vínculos são novos e independentes das
            sub-obras antigas.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="workforce-cost-subwork">Sub-obra</Label>
          <select
            id="workforce-cost-subwork"
            className={selectClass}
            value={selectedSubworkId}
            onChange={(event) => setSelectedSubworkId(event.target.value)}
            disabled={pending}
          >
            {activeSubworks.map((subwork) => {
              const work = works.find((item) => item.id === subwork.work_id);
              return (
                <option key={subwork.id} value={subwork.id}>
                  {work?.name ?? "Obra"} — {subwork.name}
                </option>
              );
            })}
          </select>
          {selectedWork ? <p className="text-xs text-muted-foreground">Obra: {selectedWork.name}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="workforce-cost-valid-from">Vigência a partir de</Label>
          <input
            id="workforce-cost-valid-from"
            type="date"
            className={selectClass}
            value={draft.validFrom}
            onChange={(event) => updateDraft({ validFrom: event.target.value })}
            disabled={pending || !canManage}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="workforce-cost-charge-table">Encargos</Label>
          <select id="workforce-cost-charge-table" className={selectClass} value={draft.chargeTableId}
            onChange={(event) => updateDraft({ chargeTableId: event.target.value })} disabled={pending || !canManage}>
            <option value="">Selecione</option>
            {activeChargeTables.map((table) => <option key={table.id} value={table.id}>{table.name}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="workforce-cost-provision-table">Provisões</Label>
          <select id="workforce-cost-provision-table" className={selectClass} value={draft.provisionTableId}
            onChange={(event) => updateDraft({ provisionTableId: event.target.value })} disabled={pending || !canManage}>
            <option value="">Selecione</option>
            {activeProvisionTables.map((table) => <option key={table.id} value={table.id}>{table.name}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="workforce-cost-benefit-table">Benefícios</Label>
          <select id="workforce-cost-benefit-table" className={selectClass} value={draft.benefitTableId}
            onChange={(event) => updateDraft({ benefitTableId: event.target.value })} disabled={pending || !canManage}>
            <option value="">Selecione</option>
            {activeBenefitTables.map((table) => <option key={table.id} value={table.id}>{table.name}</option>)}
          </select>
        </div>
        {canManage ? (
          <div className="flex items-end sm:col-span-2">
            <Button
              type="button"
              onClick={save}
              disabled={
                pending || !selectedSubworkId || !draft.chargeTableId || !draft.provisionTableId ||
                !draft.benefitTableId || !draft.validFrom
              }
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
              Salvar vínculos
            </Button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
