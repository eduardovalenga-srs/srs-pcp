import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { filterComboboxOptions } from "@/components/shared/combobox";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/actions/workforce-allocation.actions", () => ({
  createWorkforceSubworkAction: vi.fn(),
  createWorkforceWorkAction: vi.fn(),
  createWorkforceAreaAction: vi.fn(),
  createWorkforcePositionAction: vi.fn(),
  createWorkforceShiftAction: vi.fn(),
  createWorkforceWorkCenterAction: vi.fn(),
  deleteWorkforceNodeAction: vi.fn(),
  deleteWorkforceSubworkAction: vi.fn(),
  deleteWorkforceWorkAction: vi.fn(),
  endWorkforceAllocationAction: vi.fn(),
  registerWorkforceExceptionAction: vi.fn(),
  setWorkforceNodeActiveAction: vi.fn(),
  setWorkforceSubworkActiveAction: vi.fn(),
  setWorkforceWorkActiveAction: vi.fn(),
  transferEmployeeWorkforceAllocationAction: vi.fn(),
  updateWorkforceSubworkAction: vi.fn(),
  updateWorkforceWorkAction: vi.fn(),
  updateWorkforceNodeAction: vi.fn(),
}));

vi.mock("@/lib/actions/workforce-allocation-simulation.actions", () => ({
  copyWorkforceAllocationSimulationScopeAction: vi.fn(),
  createWorkforceAllocationSimulationAction: vi.fn(),
}));

import {
  WorkforceAllocationBoard,
  workforceEmployeeComboboxOptions,
} from "@/components/rh/WorkforceAllocationBoard";
import { listAllocationShiftNames } from "@/lib/utils/allocation-shifts";
import type { EmployeeAllocationNodeRow } from "@/lib/types/database";
import type {
  WorkforceAllocationNode,
  WorkforceAllocationSubwork,
  WorkforceAllocationWork,
  WorkforceBoardEmployee,
} from "@/lib/types/workforce-allocation";

const timestamp = "2026-01-01T00:00:00Z";

const work: WorkforceAllocationWork = {
  id: "work-1",
  name: "Obra Alpha",
  active: true,
  sort_order: 0,
  created_at: timestamp,
  updated_at: timestamp,
  created_by: null,
  updated_by: null,
};

const subwork: WorkforceAllocationSubwork = {
  ...work,
  id: "subwork-1",
  work_id: work.id,
  name: "Subobra Beta",
};

const area: WorkforceAllocationNode = {
  id: "area-1",
  node_type: "AREA",
  parent_id: null,
  work_id: work.id,
  subwork_id: subwork.id,
  client_id: null,
  location_id: null,
  name: "Área Gama",
  leader: null,
  supervisor: null,
  role_id: null,
  workforce_role_id: null,
  active: true,
  sort_order: 0,
  created_at: timestamp,
  updated_at: timestamp,
  created_by: null,
  updated_by: null,
};

function renderBoard(overrides: Partial<Parameters<typeof WorkforceAllocationBoard>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(WorkforceAllocationBoard, {
      legacyNodes: [],
      works: [work],
      subworks: [subwork],
      nodes: [area],
      employees: [],
      roleOptions: [],
      exceptions: [],
      canCreate: { AREA: false, SHIFT: false, WORK_CENTER: false, POSITION: false },
      canManageWorks: false,
      canCreateSubworks: false,
      canManageSubworks: false,
      canEdit: false,
      canDeactivate: false,
      canDelete: false,
      canAssign: false,
      canManageExceptions: false,
      ...overrides,
      simulatedWorkIds: overrides.simulatedWorkIds ?? [],
    }),
  );
}

describe("WorkforceAllocationBoard — nova estrutura recolhida", () => {
  it("mostra somente as obras na abertura da aba", () => {
    const html = renderBoard();

    expect(html).toContain("Obra Alpha");
    expect(html).toContain("1 sub-obra(s)");
    expect(html).toContain('aria-label="Expandir obra Obra Alpha"');
    expect(html).toContain("Expandir tudo");

    expect(html).not.toContain("Subobra Beta");
    expect(html).not.toContain("Área Gama");
  });

  it("mostra no cabeçalho da obra o total de posições e quantas estão ocupadas", () => {
    const shift: WorkforceAllocationNode = {
      ...area,
      id: "shift-1",
      node_type: "SHIFT",
      parent_id: area.id,
      name: "Turno 1",
    };
    const workCenter: WorkforceAllocationNode = {
      ...shift,
      id: "work-center-1",
      node_type: "WORK_CENTER",
      parent_id: shift.id,
      name: "Centro 1",
    };
    const positions: WorkforceAllocationNode[] = [
      {
        ...workCenter,
        id: "position-1",
        node_type: "POSITION",
        parent_id: workCenter.id,
        name: "Posição 1",
      },
      {
        ...workCenter,
        id: "position-2",
        node_type: "POSITION",
        parent_id: workCenter.id,
        name: "Posição 2",
      },
    ];
    const html = renderBoard({
      nodes: [area, shift, workCenter, ...positions],
      employees: [
        {
          id: "employee-1",
          name: "João da Silva",
          registration: "001",
          legacyPositionId: null,
          workforcePositionId: "position-1",
          workforceStartedAt: timestamp,
        },
      ],
    });

    expect(html).toContain("1/2 ocupadas");
    expect(html).not.toContain("Subobra Beta");
  });

  it("não exibe os conteúdos internos nem mensagens de vazio enquanto fechada", () => {
    const html = renderBoard();

    expect(html).not.toContain("Nenhuma sub-obra cadastrada.");
    expect(html).not.toContain("Nenhuma área cadastrada nesta sub-obra.");
    expect(html).not.toContain("Adicionar área");
  });
});

describe("exclusão de obra na nova estrutura", () => {
  it("mostra o botão de excluir quando o usuário gerencia obras", () => {
    const html = renderBoard({ canManageWorks: true });

    expect(html).toContain('aria-label="Excluir obra Obra Alpha"');
  });

  it("oculta o botão de excluir sem permissão de gerenciar obras", () => {
    const html = renderBoard();

    expect(html).not.toContain('aria-label="Excluir obra Obra Alpha"');
  });
});

describe("turnos disponíveis ao adicionar um turno", () => {
  const shift = (overrides: Partial<WorkforceAllocationNode>): WorkforceAllocationNode => ({
    ...area,
    id: "shift-1",
    node_type: "SHIFT",
    parent_id: area.id,
    name: "1º turno",
    ...overrides,
  });

  it("lista nomes únicos e ordenados de todas as áreas da nova estrutura", () => {
    const nodes = [
      shift({ id: "shift-2", parent_id: "area-2", name: "2º turno" }),
      shift({ id: "shift-1", parent_id: "area-1", name: "1º turno" }),
      shift({ id: "shift-3", parent_id: "area-3", name: " 1º TURNO " }),
      shift({ id: "shift-4", parent_id: "area-2", name: "3º turno", active: false }),
      area,
    ];

    expect(listAllocationShiftNames(nodes)).toEqual(["1º turno", "2º turno"]);
  });

  it("omite os turnos que a área de destino já possui", () => {
    const nodes = [
      shift({ id: "shift-1", parent_id: "area-1", name: "1º turno" }),
      shift({ id: "shift-2", parent_id: "area-2", name: "2º turno" }),
    ];

    expect(listAllocationShiftNames(nodes, "area-1")).toEqual(["2º turno"]);
  });
});

describe("busca de funcionário para alocação", () => {
  it("filtra por nome sem diferenciar acentos, matrícula e alocação atual", () => {
    const employees: WorkforceBoardEmployee[] = [
      {
        id: "employee-1",
        name: "João da Silva",
        registration: "002",
        legacyPositionId: null,
        workforcePositionId: null,
        workforceStartedAt: null,
      },
      {
        id: "employee-2",
        name: "Ana Souza",
        registration: "001",
        legacyPositionId: null,
        workforcePositionId: null,
        workforceStartedAt: null,
      },
    ];
    const options = workforceEmployeeComboboxOptions(
      employees,
      new Map<string, WorkforceAllocationNode>(),
      new Map<string, EmployeeAllocationNodeRow>(),
      new Set(),
    );

    expect(options.map((option) => option.value)).toEqual(["employee-2", "employee-1"]);
    expect(filterComboboxOptions(options, "joao").map((option) => option.value)).toEqual([
      "employee-1",
    ]);
    expect(filterComboboxOptions(options, "002").map((option) => option.value)).toEqual([
      "employee-1",
    ]);
    expect(filterComboboxOptions(options, "sem alocação").map((option) => option.value)).toEqual([
      "employee-2",
      "employee-1",
    ]);
  });
});
