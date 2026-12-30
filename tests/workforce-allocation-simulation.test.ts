import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/actions/workforce-allocation-simulation.actions", () => ({
  assignEmployeeToWorkforceAllocationSimulationAction: vi.fn(),
  createWorkforceAllocationSimulationAction: vi.fn(),
  createWorkforceAllocationSimulationNodeAction: vi.fn(),
  createWorkforceAllocationSimulationSubworkAction: vi.fn(),
  deleteWorkforceAllocationSimulationSubtreeAction: vi.fn(),
  deleteWorkforceAllocationSimulationSubworkAction: vi.fn(),
  endEmployeeWorkforceAllocationSimulationAction: vi.fn(),
  updateWorkforceAllocationSimulationNodeAction: vi.fn(),
  updateWorkforceAllocationSimulationSubworkAction: vi.fn(),
}));

import {
  buildSimulationPositionRoleOptions,
  summarizeWorkforceAllocationSimulation,
  WorkforceAllocationSimulation,
} from "@/components/rh/WorkforceAllocationSimulation";
import type {
  WorkforceAllocationSimulationAssignmentRow,
  WorkforceAllocationSimulationNodeRow,
  WorkforceAllocationSimulationRow,
  WorkforceAllocationSimulationSubworkRow,
  WorkforceAllocationRoleOptionRow,
  WorkforceAllocationWorkRow,
} from "@/lib/types/database";
import type { WorkforceBoardEmployee } from "@/lib/types/workforce-allocation";

const timestamp = "2026-01-01T00:00:00Z";
const work: WorkforceAllocationWorkRow = {
  id: "work-1",
  name: "Obra Alfa",
  active: true,
  sort_order: 0,
  created_at: timestamp,
  updated_at: timestamp,
  created_by: null,
  updated_by: null,
};
const simulation: WorkforceAllocationSimulationRow = {
  id: "simulation-1",
  source_work_id: work.id,
  work_name: work.name,
  created_at: timestamp,
  updated_at: timestamp,
  created_by: null,
  updated_by: null,
};
const subwork: WorkforceAllocationSimulationSubworkRow = {
  id: "subwork-1",
  simulation_id: simulation.id,
  source_subwork_id: "official-subwork-1",
  name: "Sub-obra Beta",
  active: true,
  sort_order: 0,
  created_at: timestamp,
  updated_at: timestamp,
  created_by: null,
  updated_by: null,
};
const position: WorkforceAllocationSimulationNodeRow = {
  id: "position-1",
  simulation_id: simulation.id,
  source_node_id: "official-position-1",
  subwork_id: subwork.id,
  parent_id: "center-1",
  node_type: "POSITION",
  name: "Posição Soldador",
  leader: null,
  supervisor: null,
  role_name: "Soldador",
  role_level: "I",
  active: true,
  sort_order: 0,
  created_at: timestamp,
  updated_at: timestamp,
  created_by: null,
  updated_by: null,
};
const area: WorkforceAllocationSimulationNodeRow = {
  ...position,
  id: "area-1",
  source_node_id: "official-area-1",
  parent_id: null,
  node_type: "AREA",
  name: "Área de Solda",
  role_name: null,
  role_level: null,
};
const employee: WorkforceBoardEmployee = {
  id: "employee-1",
  registration: "001",
  name: "João da Silva",
  workforcePositionId: "official-position-1",
  workforceStartedAt: timestamp,
};
const assignment: WorkforceAllocationSimulationAssignmentRow = {
  id: "assignment-1",
  simulation_id: simulation.id,
  employee_id: employee.id,
  position_id: position.id,
  created_at: timestamp,
  updated_at: timestamp,
  created_by: null,
  updated_by: null,
};

function render(overrides: Partial<Parameters<typeof WorkforceAllocationSimulation>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(WorkforceAllocationSimulation, {
      works: [work],
      simulations: [simulation],
      subworks: [subwork],
      nodes: [area, { ...position, parent_id: area.id }],
      sourceNodes: [],
      roleOptions: [],
      assignments: [assignment],
      employees: [employee],
      canGenerateSimulation: true,
      canAssign: true,
      canCreateSubworks: true,
      canManageSubworks: true,
      canCreate: { AREA: true, SHIFT: true, WORK_CENTER: true, POSITION: true },
      canEdit: true,
      canDeactivate: true,
      canDelete: true,
      ...overrides,
    }),
  );
}

describe("simulação da estrutura de alocação", () => {
  it("lista somente cargos gerais da obra e cargos da sub-obra de origem", () => {
    const roles: WorkforceAllocationRoleOptionRow[] = [
      { id: "role-global", work_id: work.id, subwork_id: null, name: "Cargo geral", level: "I", active: true },
      { id: "role-current", work_id: work.id, subwork_id: "official-subwork-1", name: "Cargo local", level: "I", active: true },
      { id: "role-other-subwork", work_id: work.id, subwork_id: "official-subwork-2", name: "Outro local", level: "I", active: true },
      { id: "role-other-work", work_id: "other-work", subwork_id: null, name: "Outra obra", level: "I", active: true },
    ];

    const options = buildSimulationPositionRoleOptions(roles, work.id, "official-subwork-1");

    expect(options.map((option) => option.name)).toEqual(["Cargo geral", "Cargo local"]);
  });

  it("mostra as contagens gerais e da sub-obra mesmo com a árvore recolhida", () => {
    const markup = render();

    expect(markup).toContain("1/1 posições ocupadas");
    expect(markup).toContain("1/1 ocupadas");
  });

  it("calcula posições e alocações em todos os níveis da árvore", () => {
    const shift: WorkforceAllocationSimulationNodeRow = {
      ...position,
      id: "shift-1",
      parent_id: area.id,
      node_type: "SHIFT",
      name: "Turno A",
    };
    const workCenter: WorkforceAllocationSimulationNodeRow = {
      ...position,
      id: "center-1",
      parent_id: shift.id,
      node_type: "WORK_CENTER",
      name: "Centro de Solda",
    };
    const treePosition = { ...position, parent_id: workCenter.id };
    const summaries = summarizeWorkforceAllocationSimulation(
      [subwork],
      [area, shift, workCenter, treePosition],
      [assignment],
    );

    for (const id of [area.id, shift.id, workCenter.id, treePosition.id]) {
      expect(summaries.byNode.get(id)).toEqual({ positions: 1, allocated: 1 });
    }
    expect(summaries.bySubwork.get(subwork.id)).toEqual({ positions: 1, allocated: 1 });
    expect(summaries.total).toEqual({ positions: 1, allocated: 1 });
  });

  it("não conta posições nem alocações em subárvores inativas", () => {
    const inactiveSubwork = { ...subwork, active: false };
    const inactiveSubworkSummaries = summarizeWorkforceAllocationSimulation(
      [inactiveSubwork],
      [area, { ...position, parent_id: area.id }],
      [assignment],
    );

    expect(inactiveSubworkSummaries.byNode.get(area.id)).toEqual({ positions: 0, allocated: 0 });
    expect(inactiveSubworkSummaries.byNode.get(position.id)).toEqual({ positions: 0, allocated: 0 });
    expect(inactiveSubworkSummaries.bySubwork.get(subwork.id)).toEqual({ positions: 0, allocated: 0 });
    expect(inactiveSubworkSummaries.total).toEqual({ positions: 0, allocated: 0 });

    const inactiveArea = { ...area, active: false };
    const inactiveNodeSummaries = summarizeWorkforceAllocationSimulation(
      [subwork],
      [inactiveArea, { ...position, parent_id: inactiveArea.id }],
      [assignment],
    );
    expect(inactiveNodeSummaries.byNode.get(inactiveArea.id)).toEqual({ positions: 0, allocated: 0 });
    expect(inactiveNodeSummaries.byNode.get(position.id)).toEqual({ positions: 0, allocated: 0 });
    expect(inactiveNodeSummaries.bySubwork.get(subwork.id)).toEqual({ positions: 0, allocated: 0 });
  });

  it("inicia a árvore recolhida e sinaliza que a simulação é uma cópia independente", () => {
    const markup = render();

    expect(markup).toContain('id="allocation-simulation-work"');
    expect(markup).toContain("Obra Alfa");
    expect(markup).toContain("Recriar cópia da obra");
    expect(markup).toContain("A simulação é compartilhada");
    expect(markup).toContain("Sub-obra Beta");
    expect(markup).toContain('aria-label="Expandir sub-obra Sub-obra Beta"');
    expect(markup).not.toContain("Área de Solda");
    expect(markup).not.toContain("Posição Soldador");
    expect(markup).not.toContain("João da Silva");
  });

  it("mantém os controles das posições ocultos enquanto a árvore está recolhida", () => {
    const markup = render();

    expect(markup).toContain('aria-label="Expandir sub-obra Sub-obra Beta"');
    expect(markup).not.toContain("Funcionário para Posição Soldador");
    expect(markup).not.toContain("Trocar");
    expect(markup).not.toContain("Desalocar");
  });

  it("não expõe controles de alteração quando as permissões estão ausentes", () => {
    const markup = render({
      canGenerateSimulation: false,
      canAssign: false,
      canCreateSubworks: false,
      canManageSubworks: false,
      canCreate: { AREA: false, SHIFT: false, WORK_CENTER: false, POSITION: false },
      canEdit: false,
      canDeactivate: false,
      canDelete: false,
    });

    expect(markup).not.toContain("Recriar cópia da obra");
    expect(markup).not.toContain("Gerar simulação");
    expect(markup).not.toContain("Adicionar área");
    expect(markup).not.toContain("Trocar");
    expect(markup).not.toContain("Editar");
    expect(markup).not.toContain("Excluir");
  });

  it("oculta gerar/recriar para externos mantendo a criação de estrutura", () => {
    const markup = render({
      canGenerateSimulation: false,
      canAssign: false,
      canCreateSubworks: true,
      canManageSubworks: false,
      canCreate: { AREA: true, SHIFT: true, WORK_CENTER: true, POSITION: true },
      canEdit: false,
      canDeactivate: false,
      canDelete: false,
    });

    expect(markup).not.toContain("Recriar cópia da obra");
    expect(markup).not.toContain("Gerar simulação");
    expect(markup).toContain("Adicionar sub-obra");
    expect(markup).not.toContain("Trocar");
    expect(markup).not.toContain("Editar");
    expect(markup).not.toContain("Excluir");
  });

  it("não oferece gerar simulação sem permissão quando a obra ainda não tem cópia", () => {
    const markup = render({
      simulations: [],
      subworks: [],
      nodes: [],
      assignments: [],
      canGenerateSimulation: false,
      canAssign: false,
      canCreateSubworks: true,
      canManageSubworks: false,
      canCreate: { AREA: true, SHIFT: true, WORK_CENTER: true, POSITION: true },
      canEdit: false,
      canDeactivate: false,
      canDelete: false,
    });

    expect(markup).not.toContain("Gerar simulação");
    expect(markup).not.toContain("Gere uma cópia para começar");
  });
});
