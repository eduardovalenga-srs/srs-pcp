import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/actions/employee-allocation.actions", () => ({
  assignEmployeeToPositionAction: vi.fn(),
  createEmployeeAllocationNodeAction: vi.fn(),
  deleteEmployeeAllocationNodeAction: vi.fn(),
  updateEmployeeAllocationNodeAction: vi.fn(),
}));

import { allocationEmployeeComboboxOptions } from "@/components/rh/EmployeeAllocationTree";
import { Combobox } from "@/components/shared/combobox";
import { dialogContentClassName } from "@/components/ui/dialog";
import type { AllocationEmployee } from "@/lib/types/employee-allocation";

const employees: AllocationEmployee[] = [
  {
    id: "employee-2",
    registration: "002",
    name: "João da Silva",
    status: "ATIVO",
    allocation_position_id: "position-1",
  },
  {
    id: "employee-1",
    registration: "001",
    name: "Ana Souza",
    status: "ATIVO",
    allocation_position_id: null,
  },
  {
    id: "employee-3",
    registration: "003",
    name: "Maria Aparecida de Oliveira Santos",
    status: "ATIVO",
    allocation_position_id: "position-2",
  },
];

describe("seletor de funcionário da árvore de alocação", () => {
  it("ordena por nome e sinaliza quem já ocupa outra posição", () => {
    const options = allocationEmployeeComboboxOptions(employees, "position-1");

    expect(options.map((option) => option.value)).toEqual([
      "employee-1",
      "employee-2",
      "employee-3",
    ]);
    expect(options.map((option) => option.badge)).toEqual([
      undefined,
      undefined,
      "Em outra posição",
    ]);
    expect(options[2].label).toBe("Maria Aparecida de Oliveira Santos — matrícula 003");
  });

  it("mantém o nome selecionado truncado em vez de alargar o diálogo", () => {
    const options = allocationEmployeeComboboxOptions(employees, "position-1");
    const markup = renderToStaticMarkup(
      createElement(Combobox, {
        id: "allocation-employee",
        label: "Funcionário",
        placeholder: "Selecione um funcionário",
        options,
        value: "employee-3",
        onChange: () => {},
      }),
    );

    expect(markup).not.toContain("<select");
    expect(markup).toContain("Maria Aparecida de Oliveira Santos");
    expect(markup).toContain("truncate");
  });
});

describe("largura do diálogo", () => {
  it("trava a coluna do grid para o conteúdo não empurrar o rodapé", () => {
    expect(dialogContentClassName).toContain("grid-cols-1");
  });
});
