import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/actions/employees.actions", () => ({
  saveEmployeeAction: vi.fn(),
  setEmployeeDismissalPlanAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import {
  EmployeesList,
  filterEmployees,
  type EmployeeListFilters,
} from "@/components/rh/EmployeesList";
import { EmployeeForm } from "@/components/rh/EmployeeForm";
import { employeesSheet } from "@/lib/export/columns";
import {
  DEFAULT_EMPLOYEE_FILTERS,
  parseEmployeeListFilters,
  sortEmployees,
  toggleDismissalWindow,
  withWorkforceAllocations,
} from "@/lib/utils/employee-list";
import type { EmployeeListDataRow } from "@/lib/utils/employee-list";
import type { WorkforceAllocationAssignment } from "@/lib/types/workforce-allocation";

function html(node: ReactElement): string {
  return renderToStaticMarkup(node);
}

const emptyFilters: EmployeeListFilters = {
  registration: "",
  name: "",
  company: "",
  status: "ALL",
  experience: "ALL",
  dismissalWindow: "ALL",
  registeredClient: "",
  registeredFunction: "",
  allocationWork: "",
  allocationSubwork: "",
  allocationArea: "",
  allocationShift: "",
  allocationWorkCenter: "",
  allocationPosition: "",
  allocationLeader: "",
  allocationSupervisor: "",
  admissionFrom: null,
  admissionTo: null,
  dismissalFrom: null,
  dismissalTo: null,
};

function employee(overrides: Partial<EmployeeListDataRow> = {}): EmployeeListDataRow {
  return {
    id: "employee-1",
    company_code: "752",
    company_name: "SRS DESENVOLVIMENTO LTDA",
    registration: "2",
    name: "ADRIANO CARDOSO DE OLIVEIRA",
    phone: null,
    photo_path: null,
    billing_model: "HORA",
    admission_date: "2023-04-13",
    dismissal_date: null,
    registered_client: "GERAL/BRAFER",
    registered_function: "AUXILIAR DE PRODUÇÃO I",
    location: "UNIDADE A",
    status: "ATIVO",
    shift: "1º TURNO",
    area: "ESTRUTURAS",
    client: "CLIENTE A",
    responsible_1: "JOÃO LÍDER",
    responsible_2: "MARIA ENCARREGADA",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    created_by: null,
    updated_by: null,
    payroll_basis: "SALARIO HORA",
    allocation_work: "OBRA NOVA A",
    allocation_subwork: "SUB-OBRA NOVA",
    allocation_area: "ESTRUTURAS NOVA",
    allocation_shift: "NOVO 1º TURNO",
    allocation_work_center: "CENTRO DE TRABALHO A",
    allocation_position: "SOLDADOR I",
    allocation_leader: "NOVO LÍDER",
    allocation_supervisor: "NOVO ENCARREGADO",
    ...overrides,
  };
}

const second = employee({
  id: "employee-2",
  company_code: "750",
  company_name: "SRS PROJETOS E DESENVOLVIMENTOS LTDA",
  registration: "7",
  name: "JOAREZ DE OLIVEIRA",
  billing_model: "KG",
  payroll_basis: "MENSAL",
  admission_date: "2024-01-10",
  dismissal_date: "2024-06-01",
  registered_client: "GERAL/FABRICA SRS",
  registered_function: "SERRALHEIRO II",
  location: "FÁBRICA SRS",
  status: "INATIVO",
  shift: "2º TURNO",
  area: "CALDEIRARIA",
  allocation_work: "OBRA NOVA B",
  allocation_subwork: "SUB-OBRA NOVA B",
  allocation_area: "CALDEIRARIA NOVA",
  allocation_shift: "NOVO 2º TURNO",
  allocation_work_center: "CENTRO DE TRABALHO B",
  allocation_position: "SERRALHEIRO II",
  allocation_leader: "NOVO LÍDER B",
  allocation_supervisor: "NOVO ENCARREGADO B",
  responsible_1: "CARLOS LÍDER",
  responsible_2: "ANA ENCARREGADA",
});

const employees = [employee(), second];

describe("filterEmployees", () => {
  it("filtra por matrícula e nome sem diferenciar maiúsculas ou acentos", () => {
    expect(filterEmployees(employees, { ...emptyFilters, registration: "7" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, name: "joarez" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, name: "ADRIANO" })).toEqual([employees[0]]);
    expect(filterEmployees(employees, { ...emptyFilters, allocationLeader: "novo líder b" })).toEqual([second]);
  });

  it("filtra empresa e status", () => {
    expect(filterEmployees(employees, { ...emptyFilters, company: "750" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, status: "ATIVO" })).toEqual([employees[0]]);
    expect(filterEmployees(employees, { ...emptyFilters, status: "INATIVO" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, status: "ALL" })).toHaveLength(2);
  });

  it("filtra as fases de experiência usando a data corrente informada", () => {
    const first45 = employee({
      id: "experience-first-45",
      admission_date: "2026-01-10",
      status: "ATIVO",
    });
    const second90 = employee({
      id: "experience-second-90",
      admission_date: "2026-01-01",
      status: "ATIVO",
    });
    const completed = employee({
      id: "experience-completed",
      admission_date: "2025-11-01",
      status: "ATIVO",
    });
    const inactive = employee({
      id: "experience-inactive",
      admission_date: "2026-01-10",
      status: "INATIVO",
    });
    const list = [first45, second90, completed, inactive];

    expect(
      filterEmployees(list, { ...emptyFilters, experience: "IN_EXPERIENCE" }, "2026-02-20"),
    ).toEqual([first45, second90]);
    expect(
      filterEmployees(list, { ...emptyFilters, experience: "FIRST_45" }, "2026-02-20"),
    ).toEqual([first45]);
    expect(
      filterEmployees(list, { ...emptyFilters, experience: "SECOND_90" }, "2026-02-20"),
    ).toEqual([second90]);
  });

  it("filtra desligamentos previstos por janela, somente para intenções abertas e datas futuras", () => {
    const within45 = employee({ id: "dismissal-45", admission_date: "2026-02-10" });
    const within90 = employee({ id: "dismissal-90", admission_date: "2026-03-01" });
    const expired = employee({ id: "dismissal-expired", admission_date: "2025-11-01" });
    const withoutPlan = employee({ id: "dismissal-unmarked", admission_date: "2026-02-10" });
    const list = [within45, within90, expired, withoutPlan];
    const plans = {
      [within45.id]: {
        employee_id: within45.id,
        status: "OPEN" as const,
        note: null,
        expected_dismissal_date: "2026-03-20",
        updated_at: "2026-02-10T12:00:00Z",
      },
      [within90.id]: {
        employee_id: within90.id,
        status: "OPEN" as const,
        note: null,
        expected_dismissal_date: "2026-04-20",
        updated_at: "2026-02-10T12:00:00Z",
      },
      [expired.id]: {
        employee_id: expired.id,
        status: "OPEN" as const,
        note: null,
        expected_dismissal_date: "2026-02-01",
        updated_at: "2026-02-10T12:00:00Z",
      },
      [withoutPlan.id]: {
        employee_id: withoutPlan.id,
        status: "CANCELED" as const,
        note: null,
        expected_dismissal_date: "2026-03-01",
        updated_at: "2026-02-10T12:00:00Z",
      },
    };

    expect(
      filterEmployees(
        list,
        { ...emptyFilters, dismissalWindow: "NEXT_45" },
        "2026-02-10",
        plans,
      ),
    ).toEqual([within45]);
    expect(
      filterEmployees(
        list,
        { ...emptyFilters, dismissalWindow: "NEXT_90" },
        "2026-02-10",
        plans,
      ),
    ).toEqual([within45, within90]);
    expect(
      filterEmployees(
        list,
        { ...emptyFilters, dismissalWindow: "NEXT_45_AND_90" },
        "2026-02-10",
        plans,
      ),
    ).toEqual([within45, within90]);
  });

  it("alterna independentemente os filtros de 45 e 90 dias", () => {
    expect(toggleDismissalWindow("ALL", "NEXT_45")).toBe("NEXT_45");
    expect(toggleDismissalWindow("NEXT_45", "NEXT_90")).toBe("NEXT_45_AND_90");
    expect(toggleDismissalWindow("NEXT_45_AND_90", "NEXT_45")).toBe("NEXT_90");
    expect(toggleDismissalWindow("NEXT_90", "NEXT_90")).toBe("ALL");
  });

  it("filtra os campos cadastrados e os níveis da nova estrutura de alocação", () => {
    expect(filterEmployees(employees, { ...emptyFilters, registeredClient: "brafer" })).toEqual([employees[0]]);
    expect(filterEmployees(employees, { ...emptyFilters, registeredFunction: "auxiliar" })).toEqual([employees[0]]);
    expect(filterEmployees(employees, { ...emptyFilters, allocationWork: "obra nova b" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, allocationSubwork: "sub-obra nova" })).toEqual(employees);
    expect(filterEmployees(employees, { ...emptyFilters, allocationShift: "2º" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, allocationArea: "caldeiraria" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, allocationWorkCenter: "centro de trabalho b" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, allocationPosition: "serralheiro" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, allocationLeader: "novo líder b" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, allocationSupervisor: "novo encarregado" })).toEqual(employees);
  });

  it("não usa os campos legados como fallback quando não há alocação ativa", () => {
    const assignment: WorkforceAllocationAssignment = {
      employeeId: "employee-1",
      positionId: "position-1",
      workId: "work-1",
      subworkId: "subwork-1",
      workName: "Obra nova",
      subworkName: "Sub-obra nova",
      areaId: "area-1",
      areaName: "Área nova",
      shiftName: "Turno novo",
      workCenterName: "Centro novo",
      positionName: "Posição nova",
      leaderName: "Líder novo",
      supervisorName: "Encarregado novo",
      roleId: null,
    };
    const [assigned] = withWorkforceAllocations([employee()], [assignment]);
    expect(assigned).toMatchObject({
      allocation_work: "Obra nova",
      allocation_subwork: "Sub-obra nova",
      allocation_area: "Área nova",
      allocation_shift: "Turno novo",
      allocation_work_center: "Centro novo",
      allocation_position: "Posição nova",
      allocation_leader: "Líder novo",
      allocation_supervisor: "Encarregado novo",
    });

    const [withoutAllocation] = withWorkforceAllocations([employee()], []);
    expect(withoutAllocation).toMatchObject({
      allocation_work: null,
      allocation_subwork: null,
      allocation_area: null,
      allocation_shift: null,
      allocation_work_center: null,
      allocation_position: null,
      allocation_leader: null,
      allocation_supervisor: null,
    });

    expect(filterEmployees([withoutAllocation], { ...emptyFilters, allocationWork: "cliente a" })).toEqual([]);
  });

  it("filtra admissão e demissão por período inclusivo", () => {
    expect(
      filterEmployees(employees, { ...emptyFilters, admissionFrom: "2024-01-10" }),
    ).toEqual([second]);
    expect(
      filterEmployees(employees, { ...emptyFilters, admissionTo: "2023-12-31" }),
    ).toEqual([employees[0]]);
    expect(
      filterEmployees(employees, {
        ...emptyFilters,
        admissionFrom: "2023-04-13",
        admissionTo: "2024-01-10",
      }),
    ).toHaveLength(2);
    expect(
      filterEmployees(employees, { ...emptyFilters, dismissalFrom: "2024-06-01" }),
    ).toEqual([second]);
    expect(
      filterEmployees(employees, { ...emptyFilters, dismissalTo: "2024-06-01" }),
    ).toEqual([second]);
  });
});

describe("sortEmployees", () => {
  it("ordena colunas nos dois sentidos e mantém valores vazios no fim", () => {
    expect(
      sortEmployees(employees, { key: "registration", direction: "asc" }),
    ).toEqual([employees[0], second]);
    expect(
      sortEmployees(employees, { key: "registration", direction: "desc" }),
    ).toEqual([second, employees[0]]);
    expect(
      sortEmployees(employees, { key: "dismissal_date", direction: "desc" }),
    ).toEqual([second, employees[0]]);
    expect(
      sortEmployees(employees, { key: "payroll_basis", direction: "asc" }),
    ).toEqual([second, employees[0]]);
  });
});

describe("parseEmployeeListFilters", () => {
  it("usa somente ativos como status padrão e aceita o recorte de todos", () => {
    expect(parseEmployeeListFilters({})).toEqual(DEFAULT_EMPLOYEE_FILTERS);
    expect(parseEmployeeListFilters({ status: "ALL" }).status).toBe("ALL");
    expect(parseEmployeeListFilters({ status: "invalid" }).status).toBe("ATIVO");
    expect(parseEmployeeListFilters({ experience: "FIRST_45" }).experience).toBe("FIRST_45");
    expect(parseEmployeeListFilters({ experience: "invalid" }).experience).toBe("ALL");
    expect(parseEmployeeListFilters({ dismissalWindow: "NEXT_45" }).dismissalWindow).toBe("NEXT_45");
    expect(parseEmployeeListFilters({ dismissalWindow: "NEXT_90" }).dismissalWindow).toBe("NEXT_90");
    expect(parseEmployeeListFilters({ dismissalWindow: "invalid" }).dismissalWindow).toBe("ALL");
    expect(
      parseEmployeeListFilters({
        allocationWork: "Obra A",
        allocationWorkCenter: "Centro 1",
        allocationPosition: "Soldador",
      }),
    ).toMatchObject({
      allocationWork: "Obra A",
      allocationWorkCenter: "Centro 1",
      allocationPosition: "Soldador",
    });
  });
});

describe("employeesSheet", () => {
  it("monta a planilha com todas as colunas de dados e datas tipadas", () => {
    const sheet = employeesSheet(employees, { today: "2026-12-09" });

    expect(sheet.headers).toEqual([
      "Matrícula",
      "Nome",
      "Telefone",
      "Empresa",
      "Tipo de cobrança",
      "Admissão",
      "Demissão",
      "Fase de experiência",
      "Desligamento previsto",
      "Status",
      "Cliente Cadastrado",
      "Função Cadastrada",
      "Obra",
      "Sub-Obra",
      "Área",
      "Turno",
      "Centro de trabalho",
      "Posição",
      "Líder",
      "Encarregado",
    ]);
    expect(sheet.rows[0]?.[3]).toBe("SRS DESENVOLVIMENTO LTDA");
    expect(sheet.rows[0]?.[4]).toBe("Hora");
    expect(sheet.rows[1]?.[4]).toBe("Mensal");
    expect(sheet.rows[0]?.[7]).toBe("Fora da experiência");
    expect(sheet.rows[0]?.[8]).toBe("—");
    expect(sheet.rows[0]?.[9]).toBe("Ativo");
    expect(sheet.rows[0]?.[10]).toBe("GERAL/BRAFER");
    expect(sheet.rows[0]?.[11]).toBe("AUXILIAR DE PRODUÇÃO I");
    expect(sheet.rows[0]?.[12]).toBe("OBRA NOVA A");
    expect(sheet.rows[0]?.[13]).toBe("SUB-OBRA NOVA");
    expect(sheet.rows[0]?.[14]).toBe("ESTRUTURAS NOVA");
    expect(sheet.rows[0]?.[5]).toBeInstanceOf(Date);
    expect(sheet.rows[0]?.[6]).toBe("—");
    expect(sheet.dateColumns).toEqual([5, 6, 8]);
  });

  it("exporta a fase de experiência e a data prevista informada somente para marcados", () => {
    const recent = employee({
      id: "employee-3",
      admission_date: "2026-01-05",
      status: "ATIVO",
    });
    const sheet = employeesSheet([recent], {
      today: "2026-02-10",
      dismissalPlans: {
        "employee-3": {
          employee_id: "employee-3",
          status: "OPEN",
          note: "Avaliação reprovada",
          expected_dismissal_date: "2026-03-10",
          updated_at: "2026-02-10T12:00:00Z",
        },
      },
    });

    expect(sheet.rows[0]?.[7]).toBe("45 dias · faltam 9 dia(s)");
    expect(sheet.rows[0]?.[8]).toBeInstanceOf(Date);
    expect((sheet.rows[0]?.[8] as Date).getDate()).toBe(10);
  });

  it("exporta remuneração e identifica o salário I-A de referência quando autorizado", () => {
    const sheet = employeesSheet([employee()], {
      today: "2026-12-09",
      remunerations: {
        "employee-1": {
          employee_id: "employee-1",
          amount: 2800,
          basis: "MENSAL",
          effective_date: null,
          fallbackRoleName: "Soldador",
        },
      },
    });

    expect(sheet.headers).toContain("Remuneração");
    expect(sheet.headers).toContain("Origem da remuneração");
    expect(sheet.rows[0]?.[5]).toBe(2800);
    expect(sheet.rows[0]?.[6]).toBe("Salário-base I-A — Soldador");
    expect(sheet.dateColumns).toEqual([7, 8, 10]);

    const withoutRemunerationPermission = employeesSheet([employee()]);
    expect(withoutRemunerationPermission.headers).not.toContain("Remuneração");
  });
});

describe("EmployeesList", () => {
  it("exibe somente a base da folha sem permissão salarial e mantém o valor protegido", () => {
    const remuneration = {
      employee_id: "employee-1",
      amount: 4200,
      basis: "MENSAL",
      effective_date: "2026-01-01",
    };
    const authorizedMarkup = html(
      createElement(EmployeesList, {
        employees: [employees[0]],
        canViewRemuneration: true,
        remunerations: { "employee-1": remuneration },
      }),
    );
    const unauthorizedMarkup = html(
      createElement(EmployeesList, {
        employees: [employees[0]],
        remunerations: { "employee-1": remuneration },
      }),
    );

    expect(authorizedMarkup).toContain("Remuneração");
    expect(authorizedMarkup).toContain('aria-label="Mostrar remunerações"');
    expect(authorizedMarkup).toContain('aria-pressed="false"');
    expect(authorizedMarkup).toContain("••••••");
    expect(authorizedMarkup).not.toContain("R$\u00a04.200,00");
    expect(authorizedMarkup).not.toContain("Base: MENSAL");

    expect(unauthorizedMarkup).not.toContain("Remuneração");
    expect(unauthorizedMarkup).not.toContain("Mostrar remunerações");
    expect(unauthorizedMarkup).toContain(">Hora<");
    expect(unauthorizedMarkup).not.toContain("4.200");

    const payrollOnlyMarkup = html(
      createElement(EmployeesList, {
        employees: [employee({ payroll_basis: "MENSAL" })],
      }),
    );
    expect(payrollOnlyMarkup).toContain(">Mensal<");
    expect(payrollOnlyMarkup).not.toContain("4.200");
  });

  it("inicia mostrando ativos, disponibiliza ordenação e exporta para Excel", () => {
    const markup = html(createElement(EmployeesList, { employees, canManage: false }));

    expect(markup).toContain("Lid.");
    expect(markup).toContain("Enc.");
    expect(markup).toContain("Líder");
    expect(markup).toContain("Encarregado");
    expect(markup).toContain("CENTRO DE TRABALHO A");
    expect(markup).toContain("SOLDADOR I");
    expect(markup).toContain("NOVO LÍDER");
    expect(markup).not.toContain(">CLIENTE A<");
    expect(markup).toContain("1 funcionário(s)");
    expect(markup).not.toContain("JOAREZ DE OLIVEIRA");
    expect(markup).toContain("Exportar Excel");
    expect(markup).toContain('aria-label="Filtrar primeiros 45 dias de experiência"');
    expect(markup).toContain('aria-label="Filtrar de 46 a 90 dias de experiência"');
    expect(markup).toContain(">45</button>");
    expect(markup).toContain(">90</button>");
    expect(markup).toContain("Tipo de cobrança");
    expect(markup).toContain("Cob.");
    expect(markup).toContain("Função Cadastrada");
    expect(markup).toContain("752 - SRS");
    expect(markup).toContain("min-w-72 whitespace-nowrap");
    expect(markup.indexOf("Matrícula")).toBeLessThan(markup.indexOf("Foto"));
    expect(markup.indexOf("Foto")).toBeLessThan(markup.indexOf("Nome"));
    expect(markup.indexOf("Nome")).toBeLessThan(markup.indexOf("Telefone"));
    expect(markup.indexOf("Telefone")).toBeLessThan(markup.indexOf("Função Cadastrada"));
    expect(markup.indexOf("Nome")).toBeLessThan(markup.indexOf("Função Cadastrada"));
    expect(markup.indexOf("Função Cadastrada")).toBeLessThan(markup.indexOf("Empresa"));
    expect(markup.indexOf("Empresa")).toBeLessThan(markup.indexOf("Cob."));
    expect(markup).toContain("Hora");
    expect(markup).toContain("Sem foto cadastrada");
    expect(markup).toContain("Ordenar por Matrícula");
    expect(markup).toContain('aria-sort="ascending"');
  });

  it("mostra a miniatura e o telefone quando cadastrados", () => {
    const withPhoto = {
      ...employee({
      id: "employee-photo",
      phone: "(11) 99999-0000",
      }),
      photo_url: "https://example.com/foto-assinada.jpg",
    };
    const markup = html(createElement(EmployeesList, { employees: [withPhoto] }));

    expect(markup).toContain("(11) 99999-0000");
    expect(markup).toContain('aria-label="Ampliar Foto de ADRIANO CARDOSO DE OLIVEIRA"');
    expect(markup).toContain("https://example.com/foto-assinada.jpg");
    expect(markup).not.toContain("Sem foto cadastrada");
  });

  it("mostra a foto maior nos detalhes e permite ampliá-la", () => {
    const markup = html(
      createElement(EmployeeForm, {
        employee: employee({ photo_path: "employee-1/photo.jpg" }),
        photoUrl: "https://example.com/foto-assinada.jpg",
      }),
    );

    expect(markup).toContain("h-40 w-40");
    expect(markup).toContain('aria-label="Ampliar Foto de ADRIANO CARDOSO DE OLIVEIRA"');
    expect(markup).toContain("https://example.com/foto-assinada.jpg");
  });

  it("não envia o modelo de cobrança na visão externa restrita", () => {
    const markup = html(
      createElement(EmployeesList, { employees, canManage: false, restricted: true }),
    );

    expect(markup).toContain("Exportar Excel");
    expect(markup).not.toContain("Tipo de cobrança");
    expect(markup).not.toContain("Cob.");
    expect(markup).not.toContain(">Hora<");
    expect(markup).not.toContain(">KG<");
    expect(markup).not.toContain("Telefone");
    expect(markup).not.toContain(">Foto<");
    expect(markup).not.toContain("Filtrar primeiros 45 dias de experiência");
    expect(markup).not.toContain("Filtrar de 46 a 90 dias de experiência");
    expect(markup).toContain("Líder");
    expect(markup).toContain("Encarregado");
    expect(markup).toContain("NOVO LÍDER");
    expect(markup).toContain("NOVO ENCARREGADO");
    expect(markup).not.toContain("JOÃO LÍDER");
    expect(markup).not.toContain("MARIA ENCARREGADA");
  });

  it("exporta somente as colunas operacionais aprovadas para a visão externa", () => {
    const sheet = employeesSheet(employees, { restricted: true });

    expect(sheet.headers).toEqual([
      "Matrícula",
      "Nome",
      "Status",
      "Obra",
      "Sub-Obra",
      "Área",
      "Turno",
      "Centro de trabalho",
      "Posição",
      "Líder",
      "Encarregado",
    ]);
    expect(sheet.headers).not.toContain("Tipo de cobrança");
    expect(sheet.headers).not.toContain("Empresa");
    expect(sheet.headers).not.toContain("Admissão");
    expect(sheet.headers).not.toContain("Demissão");
    expect(sheet.rows[0]).toEqual([
      "2",
      "ADRIANO CARDOSO DE OLIVEIRA",
      "Ativo",
      "OBRA NOVA A",
      "SUB-OBRA NOVA",
      "ESTRUTURAS NOVA",
      "NOVO 1º TURNO",
      "CENTRO DE TRABALHO A",
      "SOLDADOR I",
      "NOVO LÍDER",
      "NOVO ENCARREGADO",
    ]);
    expect(sheet.dateColumns).toEqual([]);
  });

  it("mostra a fase de experiência e a data prevista informada no desligamento", () => {
    const recent = employee({
      id: "employee-3",
      admission_date: "2026-01-05",
      status: "ATIVO",
    });
    const markup = html(
      createElement(EmployeesList, {
        employees: [recent],
        today: "2026-02-10",
        canManageDismissalPlan: true,
        dismissalPlans: {
          "employee-3": {
            employee_id: "employee-3",
            status: "OPEN",
            note: null,
            expected_dismissal_date: "2026-03-10",
            updated_at: "2026-02-10T12:00:00Z",
          },
        },
      }),
    );

    expect(markup).toContain("Experiência 45 dias");
    expect(markup).toContain("faltam 9 dia(s)");
    expect(markup).toContain("Desligamento previsto");
    expect(markup).toContain("10/03/2026");
    expect(markup).not.toContain("18/02/2026");
    expect(markup).toContain("Desmarcar");
  });

  it("oferece a marcação para funcionário ativo com admissão", () => {
    const recent = employee({
      id: "employee-4",
      admission_date: "2026-01-05",
      status: "ATIVO",
    });
    const markup = html(
      createElement(EmployeesList, {
        employees: [recent],
        today: "2026-02-10",
        canManageDismissalPlan: true,
      }),
    );

    expect(markup).toContain("Marcar");
    expect(markup).not.toContain("Desmarcar");
    expect(markup).toContain("—");
  });

  it("não expõe experiência nem marcação na visão externa restrita", () => {
    const recent = employee({
      id: "employee-5",
      admission_date: "2026-01-05",
      status: "ATIVO",
    });
    const markup = html(
      createElement(EmployeesList, {
        employees: [recent],
        today: "2026-02-10",
        restricted: true,
        canManageDismissalPlan: true,
      }),
    );

    expect(markup).not.toContain("Experiência");
    expect(markup).not.toContain("Desligamento previsto");
    expect(markup).not.toContain("Marcar");
  });
});
