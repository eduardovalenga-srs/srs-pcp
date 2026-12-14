"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight } from "lucide-react";
import { toast } from "sonner";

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
  WorkforceAllocationSimulationAssignmentRow,
  WorkforceAllocationSimulationNodeRow,
  WorkforceAllocationSimulationRow,
  WorkforceAllocationSimulationSubworkRow,
  WorkforceAllocationWorkRow,
} from "@/lib/types/database";
import type { WorkforceBoardEmployee } from "@/lib/types/workforce-allocation";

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
  assignments: WorkforceAllocationSimulationAssignmentRow[];
  employees: WorkforceBoardEmployee[];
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
  assignments,
  employees,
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
  ) {
    if (pending) return;
    setPending(true);
    try {
      const result = await action();
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(successMessage ?? result.message);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar a simulação.");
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
    const name = askText(`Nome da nova ${NODE_LABEL[nodeType].toLocaleLowerCase("pt-BR")}:`);
    if (!name) return;
    let leader: string | undefined;
    let supervisor: string | undefined;
    let roleName: string | undefined;
    let roleLevel: string | undefined;
    if (nodeType === "AREA") {
      leader = window.prompt("Líder (opcional):") ?? "";
      supervisor = window.prompt("Encarregado (opcional):") ?? "";
    }
    if (nodeType === "POSITION") {
      roleName = window.prompt("Cargo (opcional):") ?? "";
      roleLevel = window.prompt("Nível do cargo (opcional):") ?? "";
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
        roleName,
        roleLevel,
      }),
    );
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
                    {option.legacyPositionId || option.workforcePositionId ? " · alocado oficialmente" : ""}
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
          {canAssign ? (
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
          {selectedWork?.name ?? "Esta obra"} ainda não possui uma simulação. Gere uma cópia para começar.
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
    </section>
  );
}
