"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight } from "lucide-react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  assignEmployeeToWorkforceAllocationSimulationAction,
  createWorkforceAllocationSimulationAction,
  createWorkforceAllocationSimulationNodeAction,
  createWorkforceAllocationSimulationSubworkAction,
  deleteWorkforceAllocationSimulationSubtreeAction,
  deleteWorkforceAllocationSimulationSubworkAction,
  endEmployeeWorkforceAllocationSimulationAction,
  updateWorkforceAllocationSimulationNodeAction,
  updateWorkforceAllocationSimulationSubworkAction,
} from "@/lib/actions/workforce-allocation-simulation.actions";
import { Button } from "@/components/ui/button";
import type {
  WorkforceAllocationNodeType,
  WorkforceAllocationRoleOptionRow,
  WorkforceAllocationSimulationAssignmentRow,
  WorkforceAllocationSimulationNodeRow,
  WorkforceAllocationSimulationRow,
  WorkforceAllocationSimulationSubworkRow,
  WorkforceAllocationNodeRow,
  WorkforceAllocationWorkRow,
} from "@/lib/types/database";
import {
  buildWorkforcePositionRoleOptions,
  type WorkforceBoardEmployee,
} from "@/lib/types/workforce-allocation";
import { listAllocationShiftNames } from "@/lib/utils/allocation-shifts";

const NODE_LABEL: Record<WorkforceAllocationNodeType, string> = {
  AREA: "Área",
  SHIFT: "Turno",
  WORK_CENTER: "Centro de trabalho",
  POSITION: "Posição",
};

const CHILD_TYPE: Record<WorkforceAllocationNodeType, WorkforceAllocationNodeType | null> = {
  AREA: "SHIFT",
  SHIFT: "WORK_CENTER",
  WORK_CENTER: "POSITION",
  POSITION: null,
};

function toggleId(current: Set<string>, id: string) {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

type Props = {
  works: WorkforceAllocationWorkRow[];
  simulations: WorkforceAllocationSimulationRow[];
  subworks: WorkforceAllocationSimulationSubworkRow[];
  nodes: WorkforceAllocationSimulationNodeRow[];
  sourceNodes: WorkforceAllocationNodeRow[];
  roleOptions: WorkforceAllocationRoleOptionRow[];
  assignments: WorkforceAllocationSimulationAssignmentRow[];
  employees: WorkforceBoardEmployee[];
  canGenerateSimulation: boolean;
  canAssign: boolean;
  canCreateSubworks: boolean;
  canManageSubworks: boolean;
  canCreate: Record<WorkforceAllocationNodeType, boolean>;
  canEdit: boolean;
  canDeactivate: boolean;
  canDelete: boolean;
};

type AllocationSummary = { positions: number; allocated: number };

const EMPTY_SUMMARY: AllocationSummary = { positions: 0, allocated: 0 };

export function buildSimulationPositionRoleOptions(
  roles: readonly WorkforceAllocationRoleOptionRow[],
  workId: string,
  sourceSubworkId: string | null,
) {
  return buildWorkforcePositionRoleOptions(
    roles.filter(
      (role) =>
        role.work_id === workId &&
        (role.subwork_id === null || role.subwork_id === sourceSubworkId),
    ),
  );
}

export function summarizeWorkforceAllocationSimulation(
  subworks: WorkforceAllocationSimulationSubworkRow[],
  nodes: WorkforceAllocationSimulationNodeRow[],
  assignments: WorkforceAllocationSimulationAssignmentRow[],
) {
  const childrenByParent = new Map<string, WorkforceAllocationSimulationNodeRow[]>();
  const rootsBySubwork = new Map<string, WorkforceAllocationSimulationNodeRow[]>();
  for (const node of nodes) {
    if (node.parent_id) {
      const children = childrenByParent.get(node.parent_id) ?? [];
      children.push(node);
      childrenByParent.set(node.parent_id, children);
    } else {
      const roots = rootsBySubwork.get(node.subwork_id) ?? [];
      roots.push(node);
      rootsBySubwork.set(node.subwork_id, roots);
    }
  }

  const assignedPositionIds = new Set(assignments.map((assignment) => assignment.position_id));
  const byNode = new Map<string, AllocationSummary>();
  const summarizeNode = (
    node: WorkforceAllocationSimulationNodeRow,
    ancestorsActive = true,
  ): AllocationSummary => {
    const effectiveActive = ancestorsActive && node.active;
    let summary: AllocationSummary;
    if (node.node_type === "POSITION") {
      summary = {
        positions: effectiveActive ? 1 : 0,
        allocated: effectiveActive && assignedPositionIds.has(node.id) ? 1 : 0,
      };
    } else {
      const childSummary = (childrenByParent.get(node.id) ?? []).reduce<AllocationSummary>(
        (total, child) => {
          const childResult = summarizeNode(child, effectiveActive);
          return {
            positions: total.positions + childResult.positions,
            allocated: total.allocated + childResult.allocated,
          };
        },
        EMPTY_SUMMARY,
      );
      summary = effectiveActive ? childSummary : EMPTY_SUMMARY;
    }
    byNode.set(node.id, summary);
    return summary;
  };

  const subworkById = new Map(subworks.map((subwork) => [subwork.id, subwork]));
  for (const [subworkId, roots] of rootsBySubwork) {
    const subworkActive = subworkById.get(subworkId)?.active ?? false;
    for (const root of roots) summarizeNode(root, subworkActive);
  }

  const bySubwork = new Map<string, AllocationSummary>();
  for (const subwork of subworks) {
    const summary = subwork.active
      ? (rootsBySubwork.get(subwork.id) ?? []).reduce<AllocationSummary>(
          (total, root) => {
            const rootSummary = byNode.get(root.id) ?? EMPTY_SUMMARY;
            return {
              positions: total.positions + rootSummary.positions,
              allocated: total.allocated + rootSummary.allocated,
            };
          },
          EMPTY_SUMMARY,
        )
      : EMPTY_SUMMARY;
    bySubwork.set(subwork.id, summary);
  }

  const total = [...bySubwork.values()].reduce<AllocationSummary>(
    (sum, summary) => ({
      positions: sum.positions + summary.positions,
      allocated: sum.allocated + summary.allocated,
    }),
    EMPTY_SUMMARY,
  );

  return { byNode, bySubwork, total };
}

export function WorkforceAllocationSimulation({
  works,
  simulations,
  subworks,
  nodes,
  sourceNodes,
  roleOptions,
  assignments,
  employees,
  canGenerateSimulation,
  canAssign,
  canCreateSubworks,
  canManageSubworks,
  canCreate,
  canEdit,
  canDeactivate,
  canDelete,
}: Props) {
  const router = useRouter();
  const [selectedWorkId, setSelectedWorkId] = useState(
    () => simulations[0]?.source_work_id ?? works.find((work) => work.active)?.id ?? "",
  );
  const [selectedEmployeeByPosition, setSelectedEmployeeByPosition] = useState<
    Record<string, string>
  >({});
  const [expandedSubworks, setExpandedSubworks] = useState<Set<string>>(() => new Set());
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(() => new Set());
  const [pending, setPending] = useState(false);
  const [shiftCreation, setShiftCreation] = useState<{
    subworkId: string;
    parentId: string;
  } | null>(null);
  const [selectedShiftName, setSelectedShiftName] = useState("");
  const [creatingNewShift, setCreatingNewShift] = useState(false);
  const [newShiftName, setNewShiftName] = useState("");
  const [positionCreation, setPositionCreation] = useState<{
    subworkId: string;
    parentId: string;
  } | null>(null);
  const [selectedRoleId, setSelectedRoleId] = useState("");

  const simulationByWork = useMemo(
    () => new Map(simulations.map((simulation) => [simulation.source_work_id, simulation])),
    [simulations],
  );
  const simulation = simulationByWork.get(selectedWorkId);
  const simulationSubworks = useMemo(
    () => subworks.filter((subwork) => subwork.simulation_id === simulation?.id),
    [simulation?.id, subworks],
  );
  const simulationNodes = useMemo(
    () => nodes.filter((node) => node.simulation_id === simulation?.id),
    [nodes, simulation?.id],
  );
  const availableShiftNames = useMemo(
    () =>
      listAllocationShiftNames(
        [...sourceNodes, ...simulationNodes],
        shiftCreation?.parentId ?? null,
      ),
    [shiftCreation?.parentId, simulationNodes, sourceNodes],
  );
  const positionRoleOptions = useMemo(() => {
    if (!simulation || !positionCreation) return [];
    const sourceSubworkId =
      simulationSubworks.find((item) => item.id === positionCreation.subworkId)?.source_subwork_id ??
      null;
    return buildSimulationPositionRoleOptions(
      roleOptions,
      simulation.source_work_id,
      sourceSubworkId,
    );
  }, [positionCreation, roleOptions, simulation, simulationSubworks]);
  const simulationAssignments = useMemo(
    () => assignments.filter((assignment) => assignment.simulation_id === simulation?.id),
    [assignments, simulation?.id],
  );
  const allocationSummaries = useMemo(
    () =>
      summarizeWorkforceAllocationSimulation(
        simulationSubworks,
        simulationNodes,
        simulationAssignments,
      ),
    [simulationAssignments, simulationNodes, simulationSubworks],
  );
  const anyExpanded = expandedSubworks.size > 0 || expandedNodes.size > 0;
  const employeeById = useMemo(
    () => new Map(employees.map((employee) => [employee.id, employee])),
    [employees],
  );
  const employeeByPosition = useMemo(
    () => new Map(simulationAssignments.map((assignment) => [assignment.position_id, assignment])),
    [simulationAssignments],
  );
  const childrenByParent = useMemo(() => {
    const result = new Map<string, WorkforceAllocationSimulationNodeRow[]>();
    for (const node of simulationNodes) {
      if (!node.parent_id) continue;
      const children = result.get(node.parent_id) ?? [];
      children.push(node);
      result.set(node.parent_id, children);
    }
    return result;
  }, [simulationNodes]);
  const nodesBySubwork = useMemo(() => {
    const result = new Map<string, WorkforceAllocationSimulationNodeRow[]>();
    for (const node of simulationNodes) {
      const children = result.get(node.subwork_id) ?? [];
      children.push(node);
      result.set(node.subwork_id, children);
    }
    return result;
  }, [simulationNodes]);

  async function perform(
    action: () => Promise<{ success: boolean; message: string }>,
    successMessage?: string,
  ): Promise<boolean> {
    if (pending) return false;
    setPending(true);
    try {
      const result = await action();
      if (!result.success) {
        toast.error(result.message);
        return false;
      }
      toast.success(successMessage ?? result.message);
      router.refresh();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar a simulação.");
      return false;
    } finally {
      setPending(false);
    }
  }

  function askText(label: string, initial = ""): string | null {
    const value = window.prompt(label, initial);
    if (value === null) return null;
    const trimmed = value.trim();
    if (!trimmed) {
      toast.error("Preencha este campo.");
      return null;
    }
    return trimmed;
  }

  function generateSimulation() {
    if (!selectedWorkId) {
      toast.error("Selecione uma obra.");
      return;
    }
    const selectedWork = works.find((work) => work.id === selectedWorkId);
    if (!selectedWork?.active) {
      toast.error("Selecione uma obra ativa.");
      return;
    }
    if (
      simulation &&
      !window.confirm(
        `Recriar a simulação de "${selectedWork.name}"? As alterações e alocações feitas neste cenário serão substituídas pela cópia oficial atual.`,
      )
    ) {
      return;
    }
    void perform(
      () => createWorkforceAllocationSimulationAction({ workId: selectedWorkId }),
      "Cópia gerada. As alocações simuladas não alteram a estrutura oficial.",
    );
  }

  function addSubwork() {
    if (!simulation) return;
    const name = askText("Nome da nova sub-obra:");
    if (!name) return;
    void perform(() =>
      createWorkforceAllocationSimulationSubworkAction({ simulationId: simulation.id, name }),
    );
  }

  function editSubwork(subwork: WorkforceAllocationSimulationSubworkRow) {
    const name = askText("Nome da sub-obra:", subwork.name);
    if (!name) return;
    void perform(() =>
      updateWorkforceAllocationSimulationSubworkAction({
        subworkId: subwork.id,
        name,
        active: subwork.active,
      }),
    );
  }

  function toggleSubwork(subwork: WorkforceAllocationSimulationSubworkRow) {
    if (
      subwork.active &&
      !window.confirm(`Inativar "${subwork.name}" na simulação?`)
    ) {
      return;
    }
    void perform(() =>
      updateWorkforceAllocationSimulationSubworkAction({
        subworkId: subwork.id,
        name: subwork.name,
        active: !subwork.active,
      }),
    );
  }

  function deleteSubwork(subwork: WorkforceAllocationSimulationSubworkRow) {
    if (!window.confirm(`Excluir "${subwork.name}" da simulação? A sub-obra precisa estar vazia.`)) {
      return;
    }
    void perform(() => deleteWorkforceAllocationSimulationSubworkAction({ subworkId: subwork.id }));
  }

  function addNode(
    subworkId: string,
    parent: WorkforceAllocationSimulationNodeRow | null,
    nodeType: WorkforceAllocationNodeType,
  ) {
    if (!simulation) return;
    if (nodeType === "SHIFT" && parent) {
      const shiftNames = listAllocationShiftNames(
        [...sourceNodes, ...simulationNodes],
        parent.id,
      );
      setShiftCreation({ subworkId, parentId: parent.id });
      setSelectedShiftName("");
      setCreatingNewShift(shiftNames.length === 0);
      setNewShiftName("");
      return;
    }
    if (nodeType === "POSITION" && parent) {
      setPositionCreation({ subworkId, parentId: parent.id });
      setSelectedRoleId("");
      return;
    }
    const name = askText(`Nome da nova ${NODE_LABEL[nodeType].toLocaleLowerCase("pt-BR")}:`);
    if (!name) return;
    let leader: string | undefined;
    let supervisor: string | undefined;
    if (nodeType === "AREA") {
      leader = window.prompt("Líder (opcional):") ?? "";
      supervisor = window.prompt("Encarregado (opcional):") ?? "";
    }
    void perform(() =>
      createWorkforceAllocationSimulationNodeAction({
        simulationId: simulation.id,
        subworkId,
        parentId: parent?.id ?? null,
        nodeType,
        name,
        leader,
        supervisor,
      }),
    );
  }

  async function submitShiftCreation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!simulation || !shiftCreation) return;
    const name = creatingNewShift ? newShiftName.trim() : selectedShiftName;
    if (!name) {
      toast.error("Selecione um turno cadastrado ou informe o nome do novo turno.");
      return;
    }
    const created = await perform(
      () =>
        createWorkforceAllocationSimulationNodeAction({
          simulationId: simulation.id,
          subworkId: shiftCreation.subworkId,
          parentId: shiftCreation.parentId,
          nodeType: "SHIFT",
          name,
        }),
      "Turno adicionado à simulação.",
    );
    if (created) setShiftCreation(null);
  }

  async function submitPositionCreation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!simulation || !positionCreation) return;
    const selectedRole = positionRoleOptions.find((option) => option.roleId === selectedRoleId);
    const role = roleOptions.find((option) => option.id === selectedRoleId);
    if (!selectedRole || !role || selectedRole.disabled) {
      toast.error("Selecione um cargo ativo para a posição.");
      return;
    }
    const created = await perform(
      () =>
        createWorkforceAllocationSimulationNodeAction({
          simulationId: simulation.id,
          subworkId: positionCreation.subworkId,
          parentId: positionCreation.parentId,
          nodeType: "POSITION",
          name: selectedRole.name,
          roleName: role.name,
          roleLevel: role.level,
        }),
      "Posição adicionada à simulação.",
    );
    if (created) setPositionCreation(null);
  }

  function editNode(node: WorkforceAllocationSimulationNodeRow) {
    const name = askText(`Nome da ${NODE_LABEL[node.node_type].toLocaleLowerCase("pt-BR")}:`, node.name);
    if (!name) return;
    let leader = node.leader ?? "";
    let supervisor = node.supervisor ?? "";
    let roleName = node.role_name ?? "";
    let roleLevel = node.role_level ?? "";
    if (node.node_type === "AREA") {
      leader = window.prompt("Líder (opcional):", leader) ?? leader;
      supervisor = window.prompt("Encarregado (opcional):", supervisor) ?? supervisor;
    }
    if (node.node_type === "POSITION") {
      roleName = window.prompt("Cargo (opcional):", roleName) ?? roleName;
      roleLevel = window.prompt("Nível do cargo (opcional):", roleLevel) ?? roleLevel;
    }
    void perform(() =>
      updateWorkforceAllocationSimulationNodeAction({
        nodeId: node.id,
        name,
        active: node.active,
        leader,
        supervisor,
        roleName,
        roleLevel,
      }),
    );
  }

  function toggleNode(node: WorkforceAllocationSimulationNodeRow) {
    if (node.active && !window.confirm(`Inativar "${node.name}" na simulação?`)) return;
    void perform(() =>
      updateWorkforceAllocationSimulationNodeAction({
        nodeId: node.id,
        name: node.name,
        active: !node.active,
        leader: node.leader ?? "",
        supervisor: node.supervisor ?? "",
        roleName: node.role_name ?? "",
        roleLevel: node.role_level ?? "",
      }),
    );
  }

  function deleteNode(node: WorkforceAllocationSimulationNodeRow) {
    if (
      !window.confirm(
        `Excluir "${node.name}", todos os níveis abaixo e as alocações correspondentes apenas da simulação?`,
      )
    ) return;
    void perform(() => deleteWorkforceAllocationSimulationSubtreeAction({ nodeId: node.id }));
  }

  function assign(positionId: string) {
    if (!simulation) return;
    const employeeId = selectedEmployeeByPosition[positionId] ?? "";
    if (!employeeId) {
      toast.error("Selecione um funcionário.");
      return;
    }
    const currentOccupant = employeeByPosition.get(positionId);
    const currentEmployee = currentOccupant ? employeeById.get(currentOccupant.employee_id) : null;
    if (
      currentEmployee &&
      currentEmployee.id !== employeeId &&
      !window.confirm(
        `${currentEmployee.name} será desalocado desta posição somente na simulação. Continuar?`,
      )
    ) {
      return;
    }
    void perform(() =>
      assignEmployeeToWorkforceAllocationSimulationAction({
        simulationId: simulation.id,
        employeeId,
        positionId,
      }),
    );
  }

  function unassign(employeeId: string, name: string) {
    if (!simulation || !window.confirm(`Desalocar ${name} apenas na simulação?`)) return;
    void perform(() =>
      endEmployeeWorkforceAllocationSimulationAction({
        simulationId: simulation.id,
        employeeId,
      }),
    );
  }

  function renderNode(
    node: WorkforceAllocationSimulationNodeRow,
    ancestorsActive = true,
  ): React.ReactNode {
    const occupant = employeeByPosition.get(node.id);
    const employee = occupant ? employeeById.get(occupant.employee_id) : null;
    const childType = CHILD_TYPE[node.node_type];
    const children = childrenByParent.get(node.id) ?? [];
    const isOpen = expandedNodes.has(node.id);
    const effectiveActive = ancestorsActive && node.active;
    const summary = effectiveActive
      ? allocationSummaries.byNode.get(node.id) ?? EMPTY_SUMMARY
      : EMPTY_SUMMARY;

    return (
      <li key={node.id} className="space-y-1">
        <div className={`flex flex-wrap items-center gap-2 rounded-md border bg-card p-2 ${!effectiveActive ? "border-dashed text-muted-foreground" : ""}`}>
          <button
            type="button"
            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded hover:bg-muted ${children.length === 0 ? "invisible" : ""}`}
            onClick={() => setExpandedNodes((current) => toggleId(current, node.id))}
            aria-label={`${isOpen ? "Recolher" : "Expandir"} ${node.name}`}
            aria-expanded={isOpen}
            disabled={children.length === 0}
          >
            {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          <span className="min-w-0 flex-1">
            <span className="font-medium">{node.name}</span>
            <span className="ml-2 text-xs text-muted-foreground">{NODE_LABEL[node.node_type]}</span>
            {node.node_type === "AREA" && (node.leader || node.supervisor) ? (
              <span className="block text-xs text-muted-foreground">
                {node.leader ? `Líder: ${node.leader}` : ""}
                {node.leader && node.supervisor ? " · " : ""}
                {node.supervisor ? `Encarregado: ${node.supervisor}` : ""}
              </span>
            ) : null}
            {node.node_type === "POSITION" && (node.role_name || node.role_level) ? (
              <span className="block text-xs text-muted-foreground">
                Cargo: {[node.role_name, node.role_level].filter(Boolean).join(" — ")}
              </span>
            ) : null}
            {employee ? (
              <span className="ml-2 text-sm text-muted-foreground">
                — {employee.name} ({employee.registration})
              </span>
            ) : null}
          </span>
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {summary.allocated}/{summary.positions} ocupadas
          </span>
          {!node.active ? <span className="text-xs">Inativa</span> : null}
          {childType && canCreate[childType] && effectiveActive ? (
            <Button type="button" size="sm" variant="outline" onClick={() => addNode(node.subwork_id, node, childType)} disabled={pending}>
              Adicionar {NODE_LABEL[childType].toLocaleLowerCase("pt-BR")}
            </Button>
          ) : null}
          {node.node_type === "POSITION" && canAssign && effectiveActive ? (
            <div className="flex flex-wrap items-center gap-1">
              <select
                className="h-9 max-w-64 rounded-md border border-input bg-background px-2 text-sm"
                aria-label={`Funcionário para ${node.name}`}
                value={selectedEmployeeByPosition[node.id] ?? employee?.id ?? ""}
                onChange={(event) =>
                  setSelectedEmployeeByPosition((current) => ({
                    ...current,
                    [node.id]: event.target.value,
                  }))
                }
              >
                <option value="">Selecionar funcionário…</option>
                {employees.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name} ({option.registration})
                    {option.workforcePositionId ? " · alocado oficialmente" : ""}
                  </option>
                ))}
              </select>
              <Button type="button" size="sm" variant="outline" onClick={() => assign(node.id)} disabled={pending}>
                {employee ? "Trocar" : "Alocar"}
              </Button>
              {employee ? (
                <Button type="button" size="sm" variant="ghost" onClick={() => unassign(employee.id, employee.name)} disabled={pending}>
                  Desalocar
                </Button>
              ) : null}
            </div>
          ) : null}
          {canEdit ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => editNode(node)} disabled={pending}>
              Editar
            </Button>
          ) : null}
          {canDeactivate ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => toggleNode(node)} disabled={pending}>
              {node.active ? "Inativar" : "Reativar"}
            </Button>
          ) : null}
          {canDelete ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => deleteNode(node)} disabled={pending}>
              Excluir
            </Button>
          ) : null}
        </div>
        {children.length > 0 && isOpen ? (
          <ul className="ml-4 space-y-1 border-l pl-3 sm:ml-6 sm:pl-4">
            {children.map((child) => renderNode(child, effectiveActive))}
          </ul>
        ) : null}
      </li>
    );
  }

  const selectableWorks = works.filter(
    (work) => work.active || simulationByWork.has(work.id),
  );
  const selectedWork = works.find((work) => work.id === selectedWorkId);
  const activeEmployees = employees;

  return (
    <section className="space-y-4">
      <div className="rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-64 flex-1 space-y-2">
            <label htmlFor="allocation-simulation-work" className="text-sm font-medium">
              Obra para simular
            </label>
            <select
              id="allocation-simulation-work"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={selectedWorkId}
              onChange={(event) => {
                setSelectedWorkId(event.target.value);
                setExpandedSubworks(new Set());
                setExpandedNodes(new Set());
              }}
            >
              <option value="">Selecione uma obra…</option>
              {selectableWorks.map((work) => (
                <option key={work.id} value={work.id}>
                  {work.name}{work.active ? "" : " (obra oficial inativa — cópia disponível)"}
                </option>
              ))}
            </select>
          </div>
          {canGenerateSimulation ? (
            <Button type="button" onClick={generateSimulation} disabled={pending || !selectedWorkId}>
              {simulation ? "Recriar cópia da obra" : "Gerar simulação"}
            </Button>
          ) : null}
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          A simulação é compartilhada. A cópia inclui a estrutura e as alocações atuais da obra selecionada.
          Alterações feitas aqui nunca alteram a estrutura ou as alocações oficiais; funcionários já alocados
          oficialmente também podem ser usados neste cenário.
        </p>
      </div>

      {!selectedWorkId ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          Selecione uma obra para gerar ou abrir sua simulação.
        </p>
      ) : !simulation ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          {selectedWork?.name ?? "Esta obra"} ainda não possui uma simulação.
          {canGenerateSimulation ? " Gere uma cópia para começar." : ""}
        </p>
      ) : (
        <div className="space-y-4 rounded-lg border p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold">Simulação — {simulation.work_name}</h2>
              <p className="text-sm text-muted-foreground">
                Cenário independente · {allocationSummaries.total.allocated}/
                {allocationSummaries.total.positions} posições ocupadas
              </p>
            </div>
            {canCreateSubworks ? (
              <Button type="button" size="sm" variant="outline" onClick={addSubwork} disabled={pending}>
                Adicionar sub-obra
              </Button>
            ) : null}
            {simulationSubworks.length > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  if (anyExpanded) {
                    setExpandedSubworks(new Set());
                    setExpandedNodes(new Set());
                    return;
                  }
                  setExpandedSubworks(new Set(simulationSubworks.map((item) => item.id)));
                  setExpandedNodes(new Set(simulationNodes.map((item) => item.id)));
                }}
              >
                {anyExpanded ? "Recolher tudo" : "Expandir tudo"}
              </Button>
            ) : null}
          </div>
          {simulationSubworks.length === 0 ? (
            <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
              Nenhuma sub-obra nesta cópia.
            </p>
          ) : (
            <div className="space-y-3">
              {simulationSubworks.map((subwork) => {
                const roots = (nodesBySubwork.get(subwork.id) ?? []).filter((node) => !node.parent_id);
                const isSubworkOpen = expandedSubworks.has(subwork.id);
                const summary = allocationSummaries.bySubwork.get(subwork.id) ?? EMPTY_SUMMARY;
                return (
                  <section key={subwork.id} className="space-y-2 rounded-md border p-3">
                    <div className={`flex flex-wrap items-center gap-2 ${subwork.active ? "" : "text-muted-foreground"}`}>
                      <button
                        type="button"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded hover:bg-muted"
                        onClick={() => setExpandedSubworks((current) => toggleId(current, subwork.id))}
                        aria-label={`${isSubworkOpen ? "Recolher" : "Expandir"} sub-obra ${subwork.name}`}
                        aria-expanded={isSubworkOpen}
                      >
                        {isSubworkOpen ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </button>
                      <h3 className="min-w-0 flex-1 font-medium">{subwork.name}</h3>
                      <span className="text-xs text-muted-foreground">Sub-obra</span>
                      <span className="whitespace-nowrap text-xs text-muted-foreground">
                        {summary.allocated}/{summary.positions} ocupadas
                      </span>
                      {!subwork.active ? <span className="text-xs">Inativa</span> : null}
                      {canCreate.AREA && subwork.active ? (
                        <Button type="button" size="sm" variant="outline" onClick={() => addNode(subwork.id, null, "AREA")} disabled={pending}>
                          Adicionar área
                        </Button>
                      ) : null}
                      {canEdit || canManageSubworks ? (
                        <Button type="button" size="sm" variant="ghost" onClick={() => editSubwork(subwork)} disabled={pending}>
                          Editar
                        </Button>
                      ) : null}
                      {canDeactivate || canManageSubworks ? (
                        <Button type="button" size="sm" variant="ghost" onClick={() => toggleSubwork(subwork)} disabled={pending}>
                          {subwork.active ? "Inativar" : "Reativar"}
                        </Button>
                      ) : null}
                      {canDelete || canManageSubworks ? (
                        <Button type="button" size="sm" variant="ghost" onClick={() => deleteSubwork(subwork)} disabled={pending}>
                          Excluir
                        </Button>
                      ) : null}
                    </div>
                    {isSubworkOpen ? (
                      roots.length > 0 ? (
                        <ul className="space-y-1">
                          {roots.map((root) => renderNode(root, subwork.active))}
                        </ul>
                      ) : (
                        <p className="text-sm text-muted-foreground">Nenhuma área nesta sub-obra.</p>
                      )
                    ) : null}
                  </section>
                );
              })}
            </div>
          )}
          {activeEmployees.length === 0 ? (
            <p className="text-sm text-muted-foreground">Não há funcionários ativos disponíveis para simulação.</p>
          ) : null}
        </div>
      )}
      <Dialog
        open={shiftCreation !== null}
        onOpenChange={(open) => {
          if (!open && !pending) setShiftCreation(null);
        }}
      >
        <DialogContent>
          <form onSubmit={(event) => void submitShiftCreation(event)} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Adicionar turno à simulação</DialogTitle>
              <DialogDescription>
                Reaproveite um turno já cadastrado ou informe um novo nome. A alteração ficará somente
                neste cenário.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <label htmlFor="simulation-shift-choice" className="text-sm font-medium">
                Turno
              </label>
              <select
                id="simulation-shift-choice"
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={creatingNewShift ? "__new_shift__" : selectedShiftName}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "__new_shift__") {
                    setCreatingNewShift(true);
                    setSelectedShiftName("");
                  } else {
                    setCreatingNewShift(false);
                    setSelectedShiftName(value);
                  }
                }}
                disabled={pending}
                required
              >
                <option value="">Selecione um turno cadastrado</option>
                {availableShiftNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
                <option value="__new_shift__">Cadastrar novo turno…</option>
              </select>
            </div>
            {creatingNewShift ? (
              <div className="space-y-1.5">
                <label htmlFor="simulation-new-shift-name" className="text-sm font-medium">
                  Nome do novo turno
                </label>
                <Input
                  id="simulation-new-shift-name"
                  value={newShiftName}
                  onChange={(event) => setNewShiftName(event.target.value)}
                  maxLength={120}
                  placeholder="Ex.: 1º turno"
                  autoComplete="off"
                  autoFocus
                  required
                  disabled={pending}
                />
              </div>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShiftCreation(null)}
                disabled={pending}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={pending || (!creatingNewShift && !selectedShiftName)}>
                {pending ? "Salvando…" : "Adicionar turno"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={positionCreation !== null}
        onOpenChange={(open) => {
          if (!open && !pending) setPositionCreation(null);
        }}
      >
        <DialogContent>
          <form onSubmit={(event) => void submitPositionCreation(event)} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Adicionar posição à simulação</DialogTitle>
              <DialogDescription>
                O nome da posição será definido pelo cargo selecionado. Essa alteração ficará somente
                neste cenário.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <label htmlFor="simulation-position-role" className="text-sm font-medium">
                Cargo
              </label>
              <select
                id="simulation-position-role"
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={selectedRoleId}
                onChange={(event) => setSelectedRoleId(event.target.value)}
                required
                disabled={pending || positionRoleOptions.length === 0}
              >
                <option value="">Selecione o cargo</option>
                {positionRoleOptions.map((option) => (
                  <option key={option.key} value={option.roleId} disabled={option.disabled}>
                    {option.name}
                    {option.inactive ? " (inativo)" : ""}
                  </option>
                ))}
              </select>
              {positionRoleOptions.length === 0 ? (
                <p className="text-xs text-destructive">
                  Nenhum cargo cadastrado para esta obra/sub-obra. Cadastre o cargo em Cargos e
                  salários antes de criar a posição.
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Somente cargos pré-cadastrados para esta obra ou sub-obra são aceitos.
                </p>
              )}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setPositionCreation(null)}
                disabled={pending}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={
                  pending ||
                  !selectedRoleId ||
                  positionRoleOptions.length === 0 ||
                  positionRoleOptions.every((option) => option.disabled)
                }
              >
                {pending ? "Salvando…" : "Adicionar posição"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
