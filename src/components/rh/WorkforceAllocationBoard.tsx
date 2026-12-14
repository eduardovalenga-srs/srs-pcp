"use client";

import { startTransition, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  Copy,
  FolderTree,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  UserRoundPlus,
  UserRoundX,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import {
  copyWorkforceAllocationSimulationScopeAction,
  createWorkforceAllocationSimulationAction,
} from "@/lib/actions/workforce-allocation-simulation.actions";
import {
  createWorkforceSubworkAction,
  createWorkforceWorkAction,
  createWorkforceAreaAction,
  createWorkforcePositionAction,
  createWorkforceShiftAction,
  createWorkforceWorkCenterAction,
  deleteWorkforceNodeAction,
  deleteWorkforceSubworkAction,
  deleteWorkforceWorkAction,
  endWorkforceAllocationAction,
  registerWorkforceExceptionAction,
  setWorkforceNodeActiveAction,
  setWorkforceSubworkActiveAction,
  setWorkforceWorkActiveAction,
  transferEmployeeWorkforceAllocationAction,
  updateWorkforceSubworkAction,
  updateWorkforceWorkAction,
  updateWorkforceNodeAction,
} from "@/lib/actions/workforce-allocation.actions";
import { Button } from "@/components/ui/button";
import { EmployeeAllocationPhoto } from "@/components/rh/EmployeeAllocationPhoto";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Combobox, type ComboboxOption } from "@/components/shared/combobox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { EmployeeAllocationNodeRow } from "@/lib/types/database";
import { listAllocationShiftNames } from "@/lib/utils/allocation-shifts";
import {
  WORKFORCE_ALLOCATION_CHILD_KIND,
  WORKFORCE_ALLOCATION_KIND_LABEL,
  buildWorkforcePositionRoleOptions,
  type WorkforceAllocationException,
  type WorkforceAllocationNode,
  type WorkforceAllocationNodeType,
  type WorkforceAllocationRoleOption,
  type WorkforceBoardEmployee,
  type WorkforceAllocationSubwork,
  type WorkforceAllocationWork,
} from "@/lib/types/workforce-allocation";

type TreeDialog =
  | { kind: "create-work" }
  | { kind: "create-subwork"; work: WorkforceAllocationWork }
  | { kind: "edit-work"; work: WorkforceAllocationWork }
  | { kind: "edit-subwork"; subwork: WorkforceAllocationSubwork }
  | { kind: "create-area"; work: WorkforceAllocationWork; subwork: WorkforceAllocationSubwork }
  | { kind: "create"; parent: WorkforceAllocationNode; childType: WorkforceAllocationNodeType }
  | { kind: "edit"; node: WorkforceAllocationNode }
  | { kind: "assign"; positionId: string | null }
  | { kind: "exceptions" };

type NodeSummary = { positions: number; occupied: number };

const EMPTY_SUMMARY: NodeSummary = { positions: 0, occupied: 0 };
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
// Sentinela do seletor: escolher esta opção libera o campo de nome do novo turno.
const NEW_SHIFT_VALUE = "__new_shift__";

const CREATE_LABEL: Record<WorkforceAllocationNodeType, string> = {
  AREA: "área",
  SHIFT: "turno",
  WORK_CENTER: "centro de trabalho",
  POSITION: "posição",
};

function classNames(...values: (string | false | null | undefined)[]) {
  return values.filter(Boolean).join(" ");
}

function toggleId(current: Set<string>, id: string) {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

function nodeTypeLabel(type: WorkforceAllocationNodeType): string {
  return WORKFORCE_ALLOCATION_KIND_LABEL[type];
}

function childTypeOf(node: WorkforceAllocationNode): WorkforceAllocationNodeType | null {
  return WORKFORCE_ALLOCATION_CHILD_KIND[node.node_type];
}

export function WorkforceAllocationBoard({
  legacyNodes,
  works,
  subworks,
  nodes,
  employees,
  roleOptions,
  exceptions,
  canCreate,
  canManageWorks,
  canCreateSubworks,
  canManageSubworks,
  canEdit,
  canDeactivate,
  canDelete,
  canAssign,
  simulatedWorkIds,
  canManageExceptions,
}: {
  legacyNodes: EmployeeAllocationNodeRow[];
  works: WorkforceAllocationWork[];
  subworks: WorkforceAllocationSubwork[];
  nodes: WorkforceAllocationNode[];
  employees: WorkforceBoardEmployee[];
  roleOptions: WorkforceAllocationRoleOption[];
  exceptions: WorkforceAllocationException[];
  canCreate: Record<WorkforceAllocationNodeType, boolean>;
  canManageWorks: boolean;
  canCreateSubworks: boolean;
  canManageSubworks: boolean;
  canEdit: boolean;
  canDeactivate: boolean;
  canDelete: boolean;
  canAssign: boolean;
  simulatedWorkIds: string[];
  canManageExceptions: boolean;
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [expandedWorks, setExpandedWorks] = useState<Set<string>>(() => new Set());
  const [expandedSubworks, setExpandedSubworks] = useState<Set<string>>(() => new Set());
  const [dialog, setDialog] = useState<TreeDialog | null>(null);
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState("");
  const simulatedWorkIdSet = new Set(simulatedWorkIds);

  // Seletores em cascata do diálogo de alocação.
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("");
  const [selectedWorkId, setSelectedWorkId] = useState("");
  const [selectedSubworkId, setSelectedSubworkId] = useState("");
  const [selectedAreaId, setSelectedAreaId] = useState("");
  const [selectedShiftId, setSelectedShiftId] = useState("");
  const [selectedWorkCenterId, setSelectedWorkCenterId] = useState("");
  const [selectedPositionId, setSelectedPositionId] = useState("");
  // Turno: reaproveitar um nome já cadastrado ou cadastrar um novo.
  const [selectedShiftName, setSelectedShiftName] = useState("");
  const [creatingNewShift, setCreatingNewShift] = useState(false);

  const legacyById = useMemo(
    () => new Map(legacyNodes.map((node) => [node.id, node])),
    [legacyNodes],
  );
  const nodesById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const workById = useMemo(() => new Map(works.map((work) => [work.id, work])), [works]);

  const subworksByWork = useMemo(() => {
    const map = new Map<string, WorkforceAllocationSubwork[]>();
    for (const subwork of subworks) {
      const list = map.get(subwork.work_id) ?? [];
      list.push(subwork);
      map.set(subwork.work_id, list);
    }
    return map;
  }, [subworks]);

  const areasBySubwork = useMemo(() => {
    const map = new Map<string, WorkforceAllocationNode[]>();
    for (const node of nodes) {
      if (node.node_type !== "AREA") continue;
      if (!node.subwork_id) continue;
      const list = map.get(node.subwork_id) ?? [];
      list.push(node);
      map.set(node.subwork_id, list);
    }
    for (const list of map.values()) {
      list.sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
    }
    return map;
  }, [nodes]);

  const childrenByParent = useMemo(() => {
    const map = new Map<string, WorkforceAllocationNode[]>();
    for (const node of nodes) {
      if (!node.parent_id) continue;
      const list = map.get(node.parent_id) ?? [];
      list.push(node);
      map.set(node.parent_id, list);
    }
    for (const list of map.values()) {
      list.sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
    }
    return map;
  }, [nodes]);

  const employeeById = useMemo(
    () => new Map(employees.map((employee) => [employee.id, employee])),
    [employees],
  );
  const employeeByWorkforcePosition = useMemo(
    () =>
      new Map(
        employees
          .filter((employee) => employee.workforcePositionId)
          .map((employee) => [employee.workforcePositionId as string, employee]),
      ),
    [employees],
  );
  const openExceptionEmployeeIds = useMemo(
    () =>
      new Set(
        exceptions
          .filter((exception) => exception.status === "OPEN")
          .map((exception) => exception.employee_id),
      ),
    [exceptions],
  );
  const employeeOptions = useMemo(
    () =>
      workforceEmployeeComboboxOptions(
        employees,
        nodesById,
        legacyById,
        openExceptionEmployeeIds,
      ),
    [employees, legacyById, nodesById, openExceptionEmployeeIds],
  );

  const roleById = useMemo(
    () => new Map(roleOptions.map((role) => [role.id, role])),
    [roleOptions],
  );

  const summaryByNode = useMemo(() => {
    const summaries = new Map<string, NodeSummary>();
    const summarize = (node: WorkforceAllocationNode): NodeSummary => {
      if (node.node_type === "POSITION") {
        const occupied = node.active && employeeByWorkforcePosition.has(node.id) ? 1 : 0;
        const summary = { positions: node.active ? 1 : 0, occupied };
        summaries.set(node.id, summary);
        return summary;
      }
      const summary = (childrenByParent.get(node.id) ?? []).reduce<NodeSummary>(
        (total, child) => {
          const childSummary = summarize(child);
          return {
            positions: total.positions + childSummary.positions,
            occupied: total.occupied + childSummary.occupied,
          };
        },
        EMPTY_SUMMARY,
      );
      summaries.set(node.id, node.active ? summary : EMPTY_SUMMARY);
      return node.active ? summary : EMPTY_SUMMARY;
    };

    for (const area of nodes.filter((node) => node.node_type === "AREA")) {
      summarize(area);
    }
    return summaries;
  }, [childrenByParent, employeeByWorkforcePosition, nodes]);

  const summaryBySubwork = useMemo(() => {
    const summaries = new Map<string, NodeSummary>();

    for (const subwork of subworks) {
      const work = workById.get(subwork.work_id);
      const summary =
        work?.active && subwork.active
          ? (areasBySubwork.get(subwork.id) ?? []).reduce<NodeSummary>(
              (total, area) => {
                const areaSummary = summaryByNode.get(area.id) ?? EMPTY_SUMMARY;
                return {
                  positions: total.positions + areaSummary.positions,
                  occupied: total.occupied + areaSummary.occupied,
                };
              },
              EMPTY_SUMMARY,
            )
          : EMPTY_SUMMARY;
      summaries.set(subwork.id, summary);
    }

    return summaries;
  }, [areasBySubwork, summaryByNode, subworks, workById]);

  const summaryByWork = useMemo(() => {
    const summaries = new Map<string, NodeSummary>();

    for (const work of works) {
      const summary = work.active
        ? (subworksByWork.get(work.id) ?? []).reduce<NodeSummary>(
            (total, subwork) => {
              const subworkSummary = summaryBySubwork.get(subwork.id) ?? EMPTY_SUMMARY;
              return {
                positions: total.positions + subworkSummary.positions,
                occupied: total.occupied + subworkSummary.occupied,
              };
            },
            EMPTY_SUMMARY,
          )
        : EMPTY_SUMMARY;
      summaries.set(work.id, summary);
    }

    return summaries;
  }, [subworksByWork, summaryBySubwork, works]);

  const migratedCount = employees.filter((employee) => employee.workforcePositionId).length;
  const pendingLegacyCount = employees.filter(
    (employee) =>
      !employee.workforcePositionId &&
      employee.legacyPositionId &&
      !openExceptionEmployeeIds.has(employee.id),
  ).length;
  const openExceptions = exceptions.filter((exception) => exception.status === "OPEN");
  const unregisteredCount = employees.filter(
    (employee) =>
      !employee.workforcePositionId &&
      !employee.legacyPositionId &&
      !openExceptionEmployeeIds.has(employee.id),
  ).length;

  const anyExpanded =
    expanded.size > 0 || expandedWorks.size > 0 || expandedSubworks.size > 0;

  function toggleExpanded(id: string) {
    setExpanded((current) => toggleId(current, id));
  }

  function toggleWorkExpanded(id: string) {
    setExpandedWorks((current) => toggleId(current, id));
  }

  function toggleSubworkExpanded(id: string) {
    setExpandedSubworks((current) => toggleId(current, id));
  }

  function resetSelection() {
    setSelectedEmployeeId("");
    setSelectedWorkId("");
    setSelectedSubworkId("");
    setSelectedAreaId("");
    setSelectedShiftId("");
    setSelectedWorkCenterId("");
    setSelectedPositionId("");
  }

  function openAssign(positionId: string | null = null) {
    resetSelection();
    setFormError("");
    if (positionId) {
      const position = nodesById.get(positionId);
      if (position) {
        const workCenter = position.parent_id ? nodesById.get(position.parent_id) : undefined;
        const shift = workCenter?.parent_id ? nodesById.get(workCenter.parent_id) : undefined;
        const area = shift?.parent_id ? nodesById.get(shift.parent_id) : undefined;
        setSelectedPositionId(position.id);
        setSelectedWorkCenterId(workCenter?.id ?? "");
        setSelectedShiftId(shift?.id ?? "");
        setSelectedAreaId(area?.id ?? "");
         setSelectedSubworkId(position.subwork_id ?? "");
         setSelectedWorkId(position.work_id ?? "");
      }
    }
    setDialog({ kind: "assign", positionId });
  }

  function openCreateArea(work: WorkforceAllocationWork, subwork: WorkforceAllocationSubwork) {
    setFormError("");
    setDialog({ kind: "create-area", work, subwork });
  }

  function openCreateChild(parent: WorkforceAllocationNode) {
    const childType = childTypeOf(parent);
    if (!childType) return;
    setFormError("");
    setSelectedShiftName("");
    // Sem turnos disponíveis para reaproveitar, já abre o cadastro de um novo.
    setCreatingNewShift(
      childType === "SHIFT" && listAllocationShiftNames(nodes, parent.id).length === 0,
    );
    setDialog({ kind: "create", parent, childType });
  }

  function openEdit(node: WorkforceAllocationNode) {
    setFormError("");
    setDialog({ kind: "edit", node });
  }

  async function submitCreateOrEdit(formData: FormData) {
    if (!dialog || pending) return;
    if (
      dialog.kind !== "create-work" &&
      dialog.kind !== "create-subwork" &&
      dialog.kind !== "edit-work" &&
      dialog.kind !== "edit-subwork" &&
      dialog.kind !== "create-area" &&
      dialog.kind !== "create" &&
      dialog.kind !== "edit"
    ) {
      return;
    }

    const isShiftCreation =
      dialog.kind === "create" && dialog.childType === "SHIFT";
    if (isShiftCreation && !creatingNewShift && !selectedShiftName) {
      setFormError("Selecione um turno já cadastrado ou escolha cadastrar um novo turno.");
      return;
    }

    setPending(true);
    setFormError("");
    try {
      const name = isShiftCreation && !creatingNewShift
        ? selectedShiftName
        : String(formData.get("name") ?? "");
      let result: { success: boolean; message: string };

      if (dialog.kind === "create-work") {
        result = await createWorkforceWorkAction({ name });
      } else if (dialog.kind === "create-subwork") {
        result = await createWorkforceSubworkAction({ workId: dialog.work.id, name });
      } else if (dialog.kind === "edit-work") {
        result = await updateWorkforceWorkAction({ id: dialog.work.id, name });
      } else if (dialog.kind === "edit-subwork") {
        result = await updateWorkforceSubworkAction({ id: dialog.subwork.id, name });
      } else if (dialog.kind === "create-area") {
        result = await createWorkforceAreaAction({
          workId: dialog.work.id,
          subworkId: dialog.subwork.id,
          name,
          leader: String(formData.get("leader") ?? ""),
          supervisor: String(formData.get("supervisor") ?? ""),
        });
      } else if (dialog.kind === "create") {
        if (dialog.childType === "SHIFT") {
          result = await createWorkforceShiftAction({ areaId: dialog.parent.id, name });
        } else if (dialog.childType === "WORK_CENTER") {
          result = await createWorkforceWorkCenterAction({ shiftId: dialog.parent.id, name });
        } else if (dialog.childType === "POSITION") {
          result = await createWorkforcePositionAction({
            workCenterId: dialog.parent.id,
            roleId: String(formData.get("roleId") ?? ""),
          });
        } else {
          result = { success: false, message: "Nível inválido." };
        }
      } else {
        result = await updateWorkforceNodeAction({
          id: dialog.node.id,
          name: dialog.node.node_type === "POSITION" ? undefined : name,
          leader: String(formData.get("leader") ?? ""),
          supervisor: String(formData.get("supervisor") ?? ""),
          roleId: dialog.node.node_type === "POSITION"
            ? String(formData.get("roleId") ?? "") || null
            : undefined,
        });
      }

      if (!result.success) {
        setFormError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      setDialog(null);
      router.refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível salvar.";
      setFormError(message);
      toast.error(message);
    } finally {
      setPending(false);
    }
  }

  async function toggleActive(node: WorkforceAllocationNode) {
    if (pending) return;
    setPending(true);
    try {
      const result = await setWorkforceNodeActiveAction({ id: node.id, active: !node.active });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível alterar o status.");
    } finally {
      setPending(false);
    }
  }

  async function toggleWorkActive(work: WorkforceAllocationWork) {
    if (pending) return;
    setPending(true);
    try {
      const result = await setWorkforceWorkActiveAction({ id: work.id, active: !work.active });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  async function toggleSubworkActive(subwork: WorkforceAllocationSubwork) {
    if (pending) return;
    setPending(true);
    try {
      const result = await setWorkforceSubworkActiveAction({
        id: subwork.id,
        active: !subwork.active,
      });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  function copyAllocationToSimulation(
    work: WorkforceAllocationWork,
    scopeType: "WORK" | "SUBWORK" | "NODE",
    sourceId: string,
    itemLabel: string,
  ) {
    if (pending) return;
    if (scopeType === "WORK" && !work.active) {
      toast.error("Ative a obra antes de gerar uma nova cópia completa.");
      return;
    }

    const alreadyHasSimulation = simulatedWorkIdSet.has(work.id);
    const confirmation =
      scopeType === "WORK"
        ? alreadyHasSimulation
          ? `Recriar a simulação completa de "${work.name}"? Todas as alterações e alocações deste cenário serão substituídas pela estrutura oficial atual.`
          : `Copiar toda a estrutura e as alocações atuais da obra "${work.name}" para uma nova simulação?`
        : alreadyHasSimulation
          ? `Copiar "${itemLabel}" para a simulação de "${work.name}"? Este item e seus níveis abaixo serão atualizados com os dados oficiais; o restante do cenário será preservado.`
          : `Criar uma simulação de "${work.name}" a partir de "${itemLabel}"? Serão copiados este item, seus níveis abaixo e os ancestrais necessários para manter a árvore válida.`;
    if (!window.confirm(confirmation)) return;

    setPending(true);
    startTransition(() => {
      void (async () => {
        try {
          const result =
            scopeType === "WORK"
              ? await createWorkforceAllocationSimulationAction({ workId: work.id })
              : await copyWorkforceAllocationSimulationScopeAction({
                  workId: work.id,
                  scopeType,
                  sourceId,
                });
          if (!result.success) {
            toast.error(result.message);
            return;
          }
          toast.success(result.message);
          router.refresh();
        } catch (error) {
          toast.error(
            error instanceof Error ? error.message : "Não foi possível copiar para a simulação.",
          );
        } finally {
          setPending(false);
        }
      })();
    });
  }

  async function deleteWork(work: WorkforceAllocationWork) {
    if (pending) return;
    const subworkCount = subworks.filter((subwork) => subwork.work_id === work.id).length;
    const impact = subworkCount > 0
      ? ` A obra possui ${subworkCount} sub-obra(s); remova-as antes de excluí-la.`
      : "";
    if (
      !window.confirm(
        `Excluir a obra "${work.name}" permanentemente? Obras com sub-obras, cargos ou histórico não podem ser excluídas — nesse caso, inative-a.${impact}`,
      )
    ) {
      return;
    }

    setPending(true);
    try {
      const result = await deleteWorkforceWorkAction({ id: work.id });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível excluir a obra.");
    } finally {
      setPending(false);
    }
  }

  async function deleteSubwork(subwork: WorkforceAllocationSubwork) {
    if (pending) return;
    const areaCount = (areasBySubwork.get(subwork.id) ?? []).length;
    const impact = areaCount > 0
      ? ` A sub-obra possui ${areaCount} área(s) e estrutura abaixo; remova-as antes de excluí-la.`
      : "";
    if (
      !window.confirm(
        `Excluir a sub-obra "${subwork.name}" permanentemente? Sub-obras com estrutura ou custos não podem ser excluídas — nesse caso, inative-a.${impact}`,
      )
    ) {
      return;
    }

    setPending(true);
    try {
      const result = await deleteWorkforceSubworkAction({ id: subwork.id });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível excluir a sub-obra.");
    } finally {
      setPending(false);
    }
  }

  async function deleteNode(node: WorkforceAllocationNode) {
    if (pending) return;
    const countDescendants = (nodeId: string): number =>
      (childrenByParent.get(nodeId) ?? []).reduce(
        (count, child) => count + 1 + countDescendants(child.id),
        0,
      );
    const descendants = countDescendants(node.id);
    const countPositions = (nodeId: string): number =>
      (childrenByParent.get(nodeId) ?? []).reduce(
        (count, child) =>
          count + (child.node_type === "POSITION" ? 1 : 0) + countPositions(child.id),
        0,
      );
    const positionCount = node.node_type === "WORK_CENTER" ? countPositions(node.id) : 0;
    if (node.node_type === "WORK_CENTER") {
      const positionLabel = positionCount === 1 ? "posição" : "posições";
      if (
        !window.confirm(
          `Excluir o centro de trabalho "${node.name}" permanentemente? Serão excluídas ${positionCount} ${positionLabel} e os vínculos históricos dessas posições. A exclusão só será permitida se não houver funcionários alocados.`,
        )
      ) {
        return;
      }
      if (
        !window.confirm(
          `Confirmação final: excluir "${node.name}" e suas ${positionCount} ${positionLabel}? Esta ação não pode ser desfeita.`,
        )
      ) {
        return;
      }
    } else {
      const impact = descendants > 0
        ? ` A exclusão também removerá permanentemente ${descendants} item(ns) abaixo.`
        : "";
      if (
        !window.confirm(
          `Excluir "${node.name}" permanentemente? Estruturas com funcionários alocados ou histórico impedem a exclusão.${impact}`,
        )
      ) {
        return;
      }
    }

    setPending(true);
    try {
      const result = await deleteWorkforceNodeAction({ id: node.id });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(
        node.node_type === "WORK_CENTER"
          ? `Centro de trabalho excluído com sucesso; ${positionCount} ${positionCount === 1 ? "posição" : "posições"} e seus vínculos históricos também foram removidos.`
          : result.message,
      );
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível excluir o item.");
    } finally {
      setPending(false);
    }
  }

  async function submitAssignment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !selectedEmployeeId) {
      setFormError("Selecione um funcionário.");
      return;
    }
    if (!selectedPositionId) {
      setFormError("Selecione a posição de destino.");
      return;
    }
    const employee = employeeById.get(selectedEmployeeId);
    if (!employee) {
      setFormError("Funcionário não encontrado.");
      return;
    }
    if (employee.workforcePositionId && employee.workforcePositionId !== selectedPositionId) {
      if (!window.confirm(`${employee.name} será transferido da posição atual. Continuar?`)) {
        return;
      }
    }
    if (employee.legacyPositionId && !employee.workforcePositionId) {
      if (
        !window.confirm(
          `${employee.name} será migrado da estrutura anterior e a posição antiga será liberada. Continuar?`,
        )
      ) {
        return;
      }
    }

    setPending(true);
    setFormError("");
    try {
      const result = await transferEmployeeWorkforceAllocationAction({
        employeeId: employee.id,
        positionId: selectedPositionId,
      });
      if (!result.success) {
        setFormError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      setDialog(null);
      router.refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível alocar o funcionário.";
      setFormError(message);
      toast.error(message);
    } finally {
      setPending(false);
    }
  }

  async function unassign(employee: WorkforceBoardEmployee) {
    if (pending) return;
    if (!window.confirm(`Desalocar ${employee.name}? A posição ficará vaga.`)) return;
    setPending(true);
    try {
      const result = await endWorkforceAllocationAction({ employeeId: employee.id });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível desalocar.");
    } finally {
      setPending(false);
    }
  }

  async function submitException(formData: FormData) {
    if (pending) return;
    const employeeId = String(formData.get("employeeId") ?? "");
    if (!employeeId) {
      setFormError("Selecione um funcionário.");
      return;
    }
    setPending(true);
    setFormError("");
    try {
      const result = await registerWorkforceExceptionAction({
        employeeId,
        reason: "SEM_POSICAO_ANTERIOR",
        notes: String(formData.get("notes") ?? ""),
      });
      if (!result.success) {
        setFormError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível registrar a exceção.";
      setFormError(message);
      toast.error(message);
    } finally {
      setPending(false);
    }
  }

  const eligibleExceptionEmployees = employees
    .filter(
      (employee) =>
        !employee.legacyPositionId &&
        !employee.workforcePositionId &&
        !openExceptionEmployeeIds.has(employee.id),
    )
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));

  // Opções em cascata (somente itens pré-cadastrados).
  const workOptions = works.filter((work) => work.active);
  const subworkOptions = selectedWorkId
    ? (subworksByWork.get(selectedWorkId) ?? []).filter((subwork) => subwork.active)
    : [];
  const areaOptions = selectedSubworkId
    ? (areasBySubwork.get(selectedSubworkId) ?? []).filter(
        (node) => node.node_type === "AREA" && node.active,
      )
    : [];
  const shiftOptions = selectedAreaId
    ? (childrenByParent.get(selectedAreaId) ?? []).filter(
        (node) => node.node_type === "SHIFT" && node.active,
      )
    : [];
  const workCenterOptions = selectedShiftId
    ? (childrenByParent.get(selectedShiftId) ?? []).filter(
        (node) => node.node_type === "WORK_CENTER" && node.active,
      )
    : [];
  const positionOptions = selectedWorkCenterId
    ? (childrenByParent.get(selectedWorkCenterId) ?? []).filter(
        (node) => node.node_type === "POSITION" && node.active,
      )
    : [];
  // Turnos já cadastrados na nova estrutura, exceto os que a área de destino já possui.
  const shiftNameOptions = useMemo(
    () =>
      listAllocationShiftNames(
        nodes,
        dialog?.kind === "create" && dialog.childType === "SHIFT" ? dialog.parent.id : null,
      ),
    [dialog, nodes],
  );

  function selectWork(workId: string) {
    setSelectedWorkId(workId);
    setSelectedSubworkId("");
    setSelectedAreaId("");
    setSelectedShiftId("");
    setSelectedWorkCenterId("");
    setSelectedPositionId("");
  }
  function selectSubwork(subworkId: string) {
    setSelectedSubworkId(subworkId);
    setSelectedAreaId("");
    setSelectedShiftId("");
    setSelectedWorkCenterId("");
    setSelectedPositionId("");
  }
  function selectArea(areaId: string) {
    setSelectedAreaId(areaId);
    setSelectedShiftId("");
    setSelectedWorkCenterId("");
    setSelectedPositionId("");
  }
  function selectShift(shiftId: string) {
    setSelectedShiftId(shiftId);
    setSelectedWorkCenterId("");
    setSelectedPositionId("");
  }
  function selectWorkCenter(workCenterId: string) {
    setSelectedWorkCenterId(workCenterId);
    setSelectedPositionId("");
  }

  function renderWorkforceNode(
    node: WorkforceAllocationNode,
    inheritedActive = true,
  ): React.ReactNode {
    const children = childrenByParent.get(node.id) ?? [];
    const isOpen = expanded.has(node.id);
    const effectiveActive = inheritedActive && node.active;
    const summary = summaryByNode.get(node.id) ?? EMPTY_SUMMARY;
    const occupant = employeeByWorkforcePosition.get(node.id);
    const childType = childTypeOf(node);
    const isPosition = node.node_type === "POSITION";
    const role = node.workforce_role_id ? roleById.get(node.workforce_role_id) : null;

    return (
      <li key={node.id} className="min-w-0">
        <div
          className={classNames(
            "flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border bg-card px-2 py-1.5 sm:px-3",
            !effectiveActive && "border-dashed bg-muted/40 text-muted-foreground",
          )}
        >
          <button
            type="button"
            className={classNames(
              "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded hover:bg-muted",
              children.length === 0 && "invisible",
            )}
            onClick={() => toggleExpanded(node.id)}
            aria-label={`${isOpen ? "Recolher" : "Expandir"} ${node.name}`}
            aria-expanded={isOpen}
            disabled={children.length === 0}
          >
            {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          {isPosition ? (
            occupant ? (
              <EmployeeAllocationPhoto
                employeeName={occupant.name}
                photoUrl={occupant.photoUrl}
                fallback={<CircleUserRound className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden />}
              />
            ) : (
              <UserRoundPlus className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            )
          ) : (
            <FolderTree className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className="min-w-0 flex-1">
            <span className="font-medium">{node.name}</span>
            <span className="ml-2 text-xs text-muted-foreground">{nodeTypeLabel(node.node_type)}</span>
            {node.node_type === "AREA" && (node.leader || node.supervisor) ? (
              <span className="block text-xs text-muted-foreground">
                {node.leader ? `Líder: ${node.leader}` : null}
                {node.leader && node.supervisor ? " · " : null}
                {node.supervisor ? `Encarregado: ${node.supervisor}` : null}
              </span>
            ) : null}
            {isPosition && role ? (
              <span className="block text-xs text-muted-foreground">
                Cargo: {role.name} — {role.level}
                {role.active ? "" : " (inativo)"}
              </span>
            ) : null}
            {isPosition && occupant ? (
              <span className="ml-2 text-sm text-muted-foreground">
                — {occupant.name} ({occupant.registration})
              </span>
            ) : null}
          </span>

          {!isPosition ? (
            <span className="whitespace-nowrap text-xs text-muted-foreground">
              {summary.occupied}/{summary.positions} ocupadas
            </span>
          ) : (
            <span
              className={classNames(
                "whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium",
                occupant
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                  : "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
              )}
            >
              {occupant ? "Ocupada" : "Vaga"}
            </span>
          )}

          {!effectiveActive ? (
            <span className="whitespace-nowrap rounded-full bg-muted px-2 py-0.5 text-xs">Inativa</span>
          ) : null}

          {canAssign && node.work_id ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8"
              onClick={() =>
                copyAllocationToSimulation(workById.get(node.work_id!)!, "NODE", node.id, node.name)
              }
              disabled={pending}
              aria-label={`Copiar ${nodeTypeLabel(node.node_type)} ${node.name} e níveis abaixo para simulação`}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden />
              <span className="hidden sm:inline">Copiar</span>
            </Button>
          ) : null}

          {effectiveActive && childType && canCreate[childType] ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8"
              onClick={() => openCreateChild(node)}
              disabled={pending}
              aria-label={`Adicionar ${nodeTypeLabel(childType)} abaixo de ${node.name}`}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              <span className="hidden sm:inline">Adicionar</span>
            </Button>
          ) : null}

          {canAssign && isPosition && effectiveActive ? (
            occupant ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8"
                  onClick={() => openAssign(node.id)}
                  disabled={pending}
                >
                  Transferir
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8"
                  onClick={() => void unassign(occupant)}
                  disabled={pending}
                  aria-label={`Desalocar ${occupant.name}`}
                >
                  <UserRoundX className="h-4 w-4" aria-hidden />
                </Button>
              </>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8"
                onClick={() => openAssign(node.id)}
                disabled={pending}
              >
                Alocar funcionário
              </Button>
            )
          ) : null}

          {canEdit || (canDeactivate && node.active) ? (
            <>
              {canEdit ? (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8"
                  onClick={() => openEdit(node)}
                  disabled={pending}
                  aria-label={`Editar ${node.name}`}
                >
                  <Pencil className="h-4 w-4" aria-hidden />
                </Button>
              ) : null}
              {canDeactivate && node.active ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8"
                  onClick={() => void toggleActive(node)}
                  disabled={pending}
                >
                  Inativar
                </Button>
              ) : null}
            </>
          ) : null}
          {canDelete ? (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-destructive hover:text-destructive"
              onClick={() => void deleteNode(node)}
              disabled={pending}
              aria-label={`Excluir ${node.name}`}
            >
              <Trash2 className="h-4 w-4" aria-hidden />
            </Button>
          ) : null}
          {canDeactivate && !node.active ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8"
              onClick={() => void toggleActive(node)}
              disabled={pending}
            >
              Reativar
            </Button>
          ) : null}
        </div>

        {isOpen && children.length > 0 ? (
          <ul className="ml-4 mt-1 space-y-1 border-l pl-3 sm:ml-6 sm:pl-4">
            {children.map((child) => renderWorkforceNode(child, effectiveActive))}
          </ul>
        ) : null}
      </li>
    );
  }

  const dialogNodeType =
    dialog?.kind === "create-area"
      ? "AREA"
      : dialog?.kind === "create"
        ? dialog.childType
        : dialog?.kind === "edit"
          ? dialog.node.node_type
          : null;
  const dialogShiftCreation = dialog?.kind === "create" && dialog.childType === "SHIFT";
  const dialogWorkId =
    dialog?.kind === "create-area"
      ? dialog.work.id
      : dialog?.kind === "create"
        ? dialog.parent.work_id
        : dialog?.kind === "edit"
          ? dialog.node.work_id
          : null;
  const dialogSubworkId =
    dialog?.kind === "create-area"
      ? dialog.subwork.id
      : dialog?.kind === "create"
        ? dialog.parent.subwork_id
        : dialog?.kind === "edit"
          ? dialog.node.subwork_id
          : null;
  const dialogRoles = dialogWorkId
    ? roleOptions.filter(
        (role) =>
          role.work_id === dialogWorkId &&
          (role.subwork_id === null || role.subwork_id === dialogSubworkId),
      )
    : [];
  // Um cargo por nome: os níveis são agrupados e o vínculo atual é preservado.
  const dialogRoleOptions = buildWorkforcePositionRoleOptions(
    dialogRoles,
    dialog?.kind === "edit" && dialog.node.node_type === "POSITION"
      ? dialog.node.workforce_role_id
      : null,
  );

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3">
        <div>
          <p className="font-medium">
            Nova estrutura: {migratedCount} migrado(s), {pendingLegacyCount} pendente(s) na estrutura anterior
            {openExceptions.length > 0 ? `, ${openExceptions.length} exceção(ões) aberta(s)` : ""}
            {unregisteredCount > 0 ? `, ${unregisteredCount} sem posição anterior` : ""}
          </p>
          <p className="text-sm text-muted-foreground">
            Obras, sub-obras, cargos e custos desta aba são próprios da nova estrutura; cadastros antigos não
            aparecem aqui nem são alterados. Use “Copiar” em qualquer nível para atualizar apenas aquele ramo
            na simulação, preservando o restante do cenário.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canAssign ? (
            <Button type="button" size="sm" onClick={() => openAssign(null)} disabled={pending}>
              <Users className="h-3.5 w-3.5" aria-hidden />
              Alocar / transferir
            </Button>
          ) : null}
          {canManageExceptions ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setFormError("");
                setDialog({ kind: "exceptions" });
              }}
              disabled={pending}
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
              Exceções ({openExceptions.length})
            </Button>
          ) : null}
          {works.length > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                if (anyExpanded) {
                  setExpanded(new Set());
                  setExpandedWorks(new Set());
                  setExpandedSubworks(new Set());
                  return;
                }
                setExpanded(new Set(nodes.map((node) => node.id)));
                setExpandedWorks(new Set(works.map((work) => work.id)));
                setExpandedSubworks(new Set(subworks.map((subwork) => subwork.id)));
              }}
            >
              {anyExpanded ? "Recolher tudo" : "Expandir tudo"}
            </Button>
          ) : null}
        </div>
      </div>

      {pendingLegacyCount > 0 || openExceptions.length > 0 || unregisteredCount > 0 ? (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
          {pendingLegacyCount > 0
            ? `${pendingLegacyCount} funcionário(s) ainda estão somente na estrutura anterior. Transfira-os para a nova estrutura. `
            : null}
          {openExceptions.length > 0
            ? `${openExceptions.length} funcionário(s) sem posição anterior foram registrados como exceção; resolva alocando-os. `
            : null}
          {unregisteredCount > 0
            ? `${unregisteredCount} funcionário(s) ativo(s) sem posição anterior ainda não foram registrados como exceção.`
            : null}
        </div>
      ) : null}

      {canManageWorks ? (
        <div className="flex justify-end">
          <Button
            type="button"
            size="sm"
            onClick={() => setDialog({ kind: "create-work" })}
            disabled={pending}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            Cadastrar obra
          </Button>
        </div>
      ) : null}

      {works.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          Nenhuma obra cadastrada na nova estrutura. Cadastre uma obra para começar.
        </div>
      ) : (
        <div className="space-y-4">
          {works.map((work) => {
            const childSubworks = subworksByWork.get(work.id) ?? [];
            const isWorkOpen = expandedWorks.has(work.id);
            const workSummary = summaryByWork.get(work.id) ?? EMPTY_SUMMARY;
            return (
              <section
                key={work.id}
                className={classNames(
                  "rounded-lg border bg-muted/20 p-3",
                  !work.active && "border-dashed opacity-70",
                )}
              >
                <div
                  className={classNames(
                    "flex flex-wrap items-center gap-2",
                    isWorkOpen && "mb-3",
                  )}
                >
                  <button
                    type="button"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded hover:bg-muted"
                    onClick={() => toggleWorkExpanded(work.id)}
                    aria-label={`${isWorkOpen ? "Recolher" : "Expandir"} obra ${work.name}`}
                    aria-expanded={isWorkOpen}
                  >
                    {isWorkOpen ? (
                      <ChevronDown className="h-4 w-4" />
                    ) : (
                      <ChevronRight className="h-4 w-4" />
                    )}
                  </button>
                  <Building2 className="h-4 w-4 text-muted-foreground" aria-hidden />
                  <h2 className="font-semibold">{work.name}</h2>
                  <span className="text-xs text-muted-foreground">
                    {childSubworks.length} sub-obra(s){work.active ? "" : " · obra inativa"}
                  </span>
                  <span className="whitespace-nowrap text-xs text-muted-foreground">
                    {workSummary.occupied}/{workSummary.positions} ocupadas
                  </span>
                  {canAssign ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8"
                      onClick={() =>
                        copyAllocationToSimulation(work, "WORK", work.id, work.name)
                      }
                      disabled={pending || !work.active}
                      aria-label={`Copiar toda a obra ${work.name} para simulação`}
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden />
                      <span className="hidden sm:inline">Copiar para simulação</span>
                    </Button>
                  ) : null}
                  {canManageWorks ? (
                    <>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8"
                        onClick={() => setDialog({ kind: "edit-work", work })}
                        disabled={pending}
                        aria-label={`Renomear obra ${work.name}`}
                      >
                        <Pencil className="h-4 w-4" aria-hidden />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8"
                        onClick={() => void toggleWorkActive(work)}
                        disabled={pending}
                      >
                        {work.active ? "Inativar" : "Reativar"}
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 text-destructive hover:text-destructive"
                        onClick={() => void deleteWork(work)}
                        disabled={pending}
                        aria-label={`Excluir obra ${work.name}`}
                        title="Excluir obra sem sub-obras, cargos ou histórico"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </Button>
                    </>
                  ) : null}
                  {canCreateSubworks && work.active ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="ml-auto h-8"
                      onClick={() => setDialog({ kind: "create-subwork", work })}
                      disabled={pending}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden />
                      Adicionar sub-obra
                    </Button>
                  ) : null}
                </div>
                {isWorkOpen ? (
                  childSubworks.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Nenhuma sub-obra cadastrada.</p>
                  ) : (
                    <div className="space-y-3">
                      {childSubworks.map((subwork) => {
                        const areas = areasBySubwork.get(subwork.id) ?? [];
                        const activeParent = work.active && subwork.active;
                        const isSubworkOpen = expandedSubworks.has(subwork.id);
                        const subworkSummary = summaryBySubwork.get(subwork.id) ?? EMPTY_SUMMARY;
                        return (
                          <div
                            key={subwork.id}
                            className={classNames(
                              "rounded-md border bg-card p-3",
                              !activeParent && "border-dashed opacity-70",
                            )}
                          >
                            <div
                              className={classNames(
                                "flex flex-wrap items-center gap-2",
                                isSubworkOpen && "mb-2",
                              )}
                            >
                              <button
                                type="button"
                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded hover:bg-muted"
                                onClick={() => toggleSubworkExpanded(subwork.id)}
                                aria-label={`${isSubworkOpen ? "Recolher" : "Expandir"} sub-obra ${subwork.name}`}
                                aria-expanded={isSubworkOpen}
                              >
                                {isSubworkOpen ? (
                                  <ChevronDown className="h-4 w-4" />
                                ) : (
                                  <ChevronRight className="h-4 w-4" />
                                )}
                              </button>
                              <MapPin className="h-4 w-4 text-muted-foreground" aria-hidden />
                              <span className="font-medium">{subwork.name}</span>
                              <span className="text-xs text-muted-foreground">Sub-obra</span>
                              <span className="whitespace-nowrap text-xs text-muted-foreground">
                                {subworkSummary.occupied}/{subworkSummary.positions} ocupadas
                              </span>
                              {!subwork.active ? (
                                <span className="text-xs text-muted-foreground">· inativa</span>
                              ) : null}
                              {canAssign ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-8"
                                  onClick={() =>
                                    copyAllocationToSimulation(
                                      workById.get(subwork.work_id)!,
                                      "SUBWORK",
                                      subwork.id,
                                      subwork.name,
                                    )
                                  }
                                  disabled={pending}
                                  aria-label={`Copiar sub-obra ${subwork.name} e sua árvore para simulação`}
                                >
                                  <Copy className="h-3.5 w-3.5" aria-hidden />
                                  <span className="hidden sm:inline">Copiar</span>
                                </Button>
                              ) : null}
                              {canManageSubworks ? (
                                <>
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="h-8 w-8"
                                    onClick={() => setDialog({ kind: "edit-subwork", subwork })}
                                    disabled={pending}
                                    aria-label={`Renomear sub-obra ${subwork.name}`}
                                  >
                                    <Pencil className="h-4 w-4" aria-hidden />
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-8"
                                    onClick={() => void toggleSubworkActive(subwork)}
                                    disabled={pending}
                                  >
                                    {subwork.active ? "Inativar" : "Reativar"}
                                  </Button>
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="h-8 w-8 text-destructive hover:text-destructive"
                                    onClick={() => void deleteSubwork(subwork)}
                                    disabled={pending}
                                    aria-label={`Excluir sub-obra ${subwork.name}`}
                                    title="Excluir sub-obra sem estrutura ou custos"
                                  >
                                    <Trash2 className="h-4 w-4" aria-hidden />
                                  </Button>
                                </>
                              ) : null}
                              {activeParent && canCreate.AREA ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="ml-auto h-8"
                                  onClick={() => openCreateArea(work, subwork)}
                                  disabled={pending}
                                >
                                  <Plus className="h-3.5 w-3.5" aria-hidden />
                                  Adicionar área
                                </Button>
                              ) : null}
                            </div>
                            {isSubworkOpen ? (
                              areas.length === 0 ? (
                                <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
                                  Nenhuma área cadastrada nesta sub-obra.
                                </p>
                              ) : (
                                <ul className="space-y-1">
                                  {areas.map((area) => renderWorkforceNode(area, activeParent))}
                                </ul>
                              )
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : null}
              </section>
            );
          })}
        </div>
      )}

      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open && !pending) {
            setDialog(null);
            setFormError("");
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          {dialog?.kind === "create-work" ||
          dialog?.kind === "create-subwork" ||
          dialog?.kind === "edit-work" ||
          dialog?.kind === "edit-subwork" ||
          dialog?.kind === "create-area" ||
          dialog?.kind === "create" ||
          dialog?.kind === "edit" ? (
            <form action={submitCreateOrEdit} className="space-y-4">
              <DialogHeader>
                <DialogTitle>
                  {dialog.kind === "create-work"
                    ? "Cadastrar obra na nova estrutura"
                    : dialog.kind === "create-subwork"
                      ? `Cadastrar sub-obra em ${dialog.work.name}`
                      : dialog.kind === "edit-work"
                        ? "Renomear obra"
                        : dialog.kind === "edit-subwork"
                          ? "Renomear sub-obra"
                          : dialog.kind === "create-area"
                            ? `Adicionar área em ${dialog.subwork.name}`
                            : dialog.kind === "create"
                              ? `Adicionar ${CREATE_LABEL[dialog.childType]} em ${dialog.parent.name}`
                              : `Editar ${nodeTypeLabel(dialog.node.node_type).toLowerCase()}`}
                </DialogTitle>
                <DialogDescription>
                  {dialog.kind === "edit" ||
                  dialog.kind === "edit-work" ||
                  dialog.kind === "edit-subwork"
                    ? "A alteração vale para os próximos vínculos; vínculos atuais são preservados."
                    : dialog.kind === "create-work"
                      ? "Esta obra pertence somente à nova estrutura e não será adicionada à árvore antiga."
                      : "Os níveis superiores são sempre escolhidos por seleção; não há digitação livre de pais."}
                </DialogDescription>
              </DialogHeader>

              {dialogNodeType === "POSITION" ? (
                <p className="text-sm text-muted-foreground">
                  O nome da posição será definido automaticamente pelo cargo selecionado.
                </p>
              ) : dialogShiftCreation ? (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="workforce-shift-choice">Turno</Label>
                    <select
                      id="workforce-shift-choice"
                      className={selectClass}
                      value={creatingNewShift ? NEW_SHIFT_VALUE : selectedShiftName}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (value === NEW_SHIFT_VALUE) {
                          setCreatingNewShift(true);
                          setSelectedShiftName("");
                          return;
                        }
                        setCreatingNewShift(false);
                        setSelectedShiftName(value);
                      }}
                      required
                      disabled={pending}
                    >
                      <option value="">Selecione um turno cadastrado</option>
                      {shiftNameOptions.map((shiftName) => (
                        <option key={shiftName} value={shiftName}>
                          {shiftName}
                        </option>
                      ))}
                      <option value={NEW_SHIFT_VALUE}>Cadastrar novo turno…</option>
                    </select>
                    <p className="text-xs text-muted-foreground">
                      Reaproveite um turno já cadastrado na nova estrutura ou cadastre um novo nome.
                    </p>
                  </div>
                  {creatingNewShift ? (
                    <div className="space-y-1.5">
                      <Label htmlFor="workforce-node-name">Nome do novo turno</Label>
                      <Input
                        id="workforce-node-name"
                        name="name"
                        maxLength={120}
                        placeholder="Ex.: 1º turno"
                        autoComplete="off"
                        required
                        autoFocus
                      />
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="workforce-node-name">Nome</Label>
                  <Input
                    id="workforce-node-name"
                    name="name"
                    defaultValue={
                      dialog.kind === "edit"
                        ? dialog.node.name
                        : dialog.kind === "edit-work"
                          ? dialog.work.name
                          : dialog.kind === "edit-subwork"
                            ? dialog.subwork.name
                            : ""
                    }
                    maxLength={120}
                    autoComplete="off"
                    required
                    autoFocus
                  />
                </div>
              )}

              {dialogNodeType === "AREA" ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="workforce-area-leader">Líder da área</Label>
                    <Input
                      id="workforce-area-leader"
                      name="leader"
                      defaultValue={dialog.kind === "edit" ? dialog.node.leader ?? "" : ""}
                      maxLength={150}
                      placeholder="Nome do líder (texto livre)"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="workforce-area-supervisor">Encarregado da área</Label>
                    <Input
                      id="workforce-area-supervisor"
                      name="supervisor"
                      defaultValue={dialog.kind === "edit" ? dialog.node.supervisor ?? "" : ""}
                      maxLength={150}
                      placeholder="Nome do encarregado (texto livre)"
                    />
                  </div>
                </div>
              ) : null}

              {dialogNodeType === "POSITION" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="workforce-position-role">Cargo</Label>
                  <select
                    id="workforce-position-role"
                    name="roleId"
                    defaultValue={dialog.kind === "edit" ? dialog.node.workforce_role_id ?? "" : ""}
                    className={selectClass}
                    required
                  >
                    <option value="">Selecione o cargo</option>
                    {dialogRoleOptions.map((option) => (
                      <option key={option.key} value={option.roleId} disabled={option.disabled}>
                        {option.name}
                        {option.inactive ? " (inativo)" : ""}
                      </option>
                    ))}
                  </select>
                  {dialogRoleOptions.length === 0 ? (
                    <p className="text-xs text-destructive">
                      Nenhum cargo cadastrado para esta obra. Cadastre o cargo em Cargos e salários antes de
                      criar a posição.
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Somente cargos vinculados a esta obra são aceitos.
                    </p>
                  )}
                </div>
              ) : null}

              {formError ? (
                <p role="alert" className="text-sm text-destructive">
                  {formError}
                </p>
              ) : null}
              <DialogFooter>
                <Button
                  type="submit"
                  disabled={pending || (dialogNodeType === "POSITION" && dialogRoleOptions.length === 0)}
                >
                  {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  Salvar
                </Button>
              </DialogFooter>
            </form>
          ) : dialog?.kind === "assign" ? (
            <form onSubmit={(event) => void submitAssignment(event)} className="space-y-4">
              <DialogHeader>
                <DialogTitle>Alocar / transferir funcionário</DialogTitle>
                <DialogDescription>
                  Pesquise o funcionário pelo nome ou matrícula e percorra a estrutura pelas listas. As
                  posições devem estar pré-cadastradas.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-1.5">
                <Label htmlFor="workforce-assign-employee">Funcionário</Label>
                <Combobox
                  id="workforce-assign-employee"
                  label="Funcionário"
                  placeholder="Selecione um funcionário"
                  options={employeeOptions}
                  value={selectedEmployeeId || null}
                  onChange={setSelectedEmployeeId}
                  disabled={pending}
                  emptyMessage="Nenhum funcionário encontrado."
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <SelectField
                  id="workforce-assign-work"
                  label="Obra"
                  value={selectedWorkId}
                  onChange={selectWork}
                  options={workOptions.map((work) => ({ value: work.id, label: work.name }))}
                  disabled={pending}
                />
                <SelectField
                  id="workforce-assign-subwork"
                  label="Sub-obra"
                  value={selectedSubworkId}
                  onChange={selectSubwork}
                  options={subworkOptions.map((subwork) => ({
                    value: subwork.id,
                    label: subwork.name,
                  }))}
                  disabled={pending || !selectedWorkId}
                />
                <SelectField
                  id="workforce-assign-area"
                  label="Área"
                  value={selectedAreaId}
                  onChange={selectArea}
                  options={areaOptions.map((area) => ({ value: area.id, label: area.name }))}
                  disabled={pending || !selectedSubworkId}
                />
                <SelectField
                  id="workforce-assign-shift"
                  label="Turno"
                  value={selectedShiftId}
                  onChange={selectShift}
                  options={shiftOptions.map((shift) => ({ value: shift.id, label: shift.name }))}
                  disabled={pending || !selectedAreaId}
                />
                <SelectField
                  id="workforce-assign-work-center"
                  label="Centro de trabalho"
                  value={selectedWorkCenterId}
                  onChange={selectWorkCenter}
                  options={workCenterOptions.map((center) => ({
                    value: center.id,
                    label: center.name,
                  }))}
                  disabled={pending || !selectedShiftId}
                />
                <SelectField
                  id="workforce-assign-position"
                  label="Posição"
                  value={selectedPositionId}
                  onChange={setSelectedPositionId}
                  options={positionOptions.map((position) => ({
                    value: position.id,
                    label: position.name,
                  }))}
                  disabled={pending || !selectedWorkCenterId}
                />
              </div>

              {selectedPositionId ? (
                <div className="rounded-md border bg-muted/30 p-3 text-sm">
                  <span className="font-medium">Destino: </span>
                  {positionPath(selectedPositionId, nodesById)}
                  {employeeByWorkforcePosition.has(selectedPositionId) ? (
                    <span className="ml-2 text-amber-700 dark:text-amber-300">
                      (ocupada — o funcionário atual será transferido)
                    </span>
                  ) : null}
                </div>
              ) : null}

              {formError ? (
                <p role="alert" className="text-sm text-destructive">
                  {formError}
                </p>
              ) : null}
              <DialogFooter>
                <Button type="submit" disabled={pending || !selectedEmployeeId || !selectedPositionId}>
                  {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  Confirmar alocação
                </Button>
              </DialogFooter>
            </form>
          ) : dialog?.kind === "exceptions" ? (
            <div className="space-y-4">
              <DialogHeader>
                <DialogTitle>Exceções de migração</DialogTitle>
                <DialogDescription>
                  Funcionários ativos sem posição na estrutura anterior não são considerados migrados por
                  omissão. Registre a exceção explicitamente.
                </DialogDescription>
              </DialogHeader>

              {eligibleExceptionEmployees.length > 0 ? (
                <form action={submitException} className="space-y-3 rounded-md border p-3">
                  <p className="text-sm font-medium">Registrar nova exceção</p>
                  <div className="space-y-1.5">
                    <Label htmlFor="workforce-exception-employee">Funcionário sem posição anterior</Label>
                    <select
                      id="workforce-exception-employee"
                      name="employeeId"
                      className={selectClass}
                      required
                    >
                      <option value="">Selecione um funcionário</option>
                      {eligibleExceptionEmployees.map((employee) => (
                        <option key={employee.id} value={employee.id}>
                          {employee.name} — matrícula {employee.registration}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="workforce-exception-notes">Observação</Label>
                    <Input
                      id="workforce-exception-notes"
                      name="notes"
                      maxLength={500}
                      placeholder="Motivo/observação (opcional)"
                    />
                  </div>
                  {formError ? (
                    <p role="alert" className="text-sm text-destructive">
                      {formError}
                    </p>
                  ) : null}
                  <Button type="submit" size="sm" disabled={pending}>
                    {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                    Registrar exceção
                  </Button>
                </form>
              ) : (
                <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
                  Nenhum funcionário pendente de exceção.
                </p>
              )}

              <div className="space-y-2">
                <p className="text-sm font-medium">Exceções abertas</p>
                {openExceptions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nenhuma exceção aberta.</p>
                ) : (
                  <ul className="space-y-2">
                    {openExceptions.map((exception) => {
                      const employee = employeeById.get(exception.employee_id);
                      return (
                        <li key={exception.id} className="rounded-md border p-2 text-sm">
                          <p className="font-medium">
                            {employee?.name ?? exception.employee_id}
                            {employee ? ` — matrícula ${employee.registration}` : ""}
                          </p>
                          <p className="text-muted-foreground">
                            {exception.notes || "Sem observação"} · registrada em{" "}
                            {new Date(exception.created_at).toLocaleDateString("pt-BR")}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Aloque o funcionário na nova estrutura para resolver esta exceção.
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDialog(null)}>
                  Fechar
                </Button>
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function SelectField({
  id,
  label,
  value,
  onChange,
  options,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        className={selectClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      >
        <option value="">Selecione</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function legacyPositionPath(
  positionId: string,
  legacyById: ReadonlyMap<string, EmployeeAllocationNodeRow>,
): string {
  const parts: string[] = [];
  let current = legacyById.get(positionId);
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    parts.unshift(current.name);
    current = current.parent_id ? legacyById.get(current.parent_id) : undefined;
  }
  return parts.join(" → ");
}

function positionPath(
  positionId: string,
  nodesById: ReadonlyMap<string, WorkforceAllocationNode>,
): string {
  const parts: string[] = [];
  let current = nodesById.get(positionId);
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    parts.unshift(current.name);
    current = current.parent_id ? nodesById.get(current.parent_id) : undefined;
  }
  return parts.join(" → ");
}

export function workforceEmployeeComboboxOptions(
  employees: readonly WorkforceBoardEmployee[],
  nodesById: ReadonlyMap<string, WorkforceAllocationNode>,
  legacyById: ReadonlyMap<string, EmployeeAllocationNodeRow>,
  openExceptionEmployeeIds: ReadonlySet<string>,
): ComboboxOption[] {
  return employees
    .slice()
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"))
    .map((employee) => {
      const current = employee.workforcePositionId
        ? `nova estrutura: ${positionPath(employee.workforcePositionId, nodesById)}`
        : employee.legacyPositionId
          ? `estrutura anterior: ${legacyPositionPath(employee.legacyPositionId, legacyById)}`
          : "sem alocação";
      const exception = openExceptionEmployeeIds.has(employee.id) ? " · exceção aberta" : "";

      return {
        value: employee.id,
        label: `${employee.name} — matrícula ${employee.registration} (${current}${exception})`,
      };
    });
}
