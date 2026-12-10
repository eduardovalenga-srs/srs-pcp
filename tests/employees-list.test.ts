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
} from "@/lib/utils/employee-list";
import type { EmployeeRow } from "@/lib/types/database";

function html(node: ReactElement): string {
  return renderToStaticMarkup(node);
}

const emptyFilters: EmployeeListFilters = {
  registration: "",
  name: "",
  company: "",
  status: "ALL",
  registeredClient: "",
  registeredFunction: "",
  location: "",
  shift: "",
  area: "",
  client: "",
  responsible1: "",
  responsible2: "",
  admissionFrom: null,
  admissionTo: null,
  dismissalFrom: null,
  dismissalTo: null,
};

function employee(overrides: Partial<EmployeeRow> = {}): EmployeeRow {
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
    allocation_position_id: null,
    last_allocation_position_id: null,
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
  admission_date: "2024-01-10",
  dismissal_date: "2024-06-01",
  registered_client: "GERAL/FABRICA SRS",
  registered_function: "SERRALHEIRO II",
  location: "FÁBRICA SRS",
  status: "INATIVO",
  shift: "2º TURNO",
  area: "CALDEIRARIA",
  client: "CLIENTE B",
  responsible_1: "CARLOS LÍDER",
  responsible_2: "ANA ENCARREGADA",
});

const employees = [employee(), second];

describe("filterEmployees", () => {
  it("filtra por matrícula e nome sem diferenciar maiúsculas ou acentos", () => {
    expect(filterEmployees(employees, { ...emptyFilters, registration: "7" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, name: "joarez" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, name: "ADRIANO" })).toEqual([employees[0]]);
    expect(filterEmployees(employees, { ...emptyFilters, responsible1: "joao" })).toEqual([employees[0]]);
  });

  it("filtra empresa e status", () => {
    expect(filterEmployees(employees, { ...emptyFilters, company: "750" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, status: "ATIVO" })).toEqual([employees[0]]);
    expect(filterEmployees(employees, { ...emptyFilters, status: "INATIVO" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, status: "ALL" })).toHaveLength(2);
  });

  it("filtra cliente cadastrado, local, turno, área, cliente, líder e encarregado", () => {
    expect(filterEmployees(employees, { ...emptyFilters, registeredClient: "brafer" })).toEqual([employees[0]]);
    expect(filterEmployees(employees, { ...emptyFilters, registeredFunction: "auxiliar" })).toEqual([employees[0]]);
    expect(filterEmployees(employees, { ...emptyFilters, location: "unidade" })).toEqual([employees[0]]);
    expect(filterEmployees(employees, { ...emptyFilters, shift: "2º" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, area: "caldeiraria" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, client: "cliente b" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, responsible1: "carlos" })).toEqual([second]);
    expect(filterEmployees(employees, { ...emptyFilters, responsible2: "maria" })).toEqual([employees[0]]);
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
  });
});

describe("parseEmployeeListFilters", () => {
  it("usa somente ativos como status padrão e aceita o recorte de todos", () => {
    expect(parseEmployeeListFilters({})).toEqual(DEFAULT_EMPLOYEE_FILTERS);
    expect(parseEmployeeListFilters({ status: "ALL" }).status).toBe("ALL");
    expect(parseEmployeeListFilters({ status: "invalid" }).status).toBe("ATIVO");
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
      "Modelo de cobrança",
      "Admissão",
      "Demissão",
      "Fase de experiência",
      "Desligamento previsto",
      "Status",
      "Cliente Cadastrado",
      "Função Cadastrada",
      "Cliente",
      "Local",
      "Turno",
      "Área",
      "Líder",
      "Encarregado",
    ]);
    expect(sheet.rows[0]?.[3]).toBe("SRS DESENVOLVIMENTO LTDA");
    expect(sheet.rows[0]?.[4]).toBe("Hora");
    expect(sheet.rows[1]?.[4]).toBe("KG");
    expect(sheet.rows[0]?.[7]).toBe("Fora da experiência");
    expect(sheet.rows[0]?.[8]).toBe("—");
    expect(sheet.rows[0]?.[9]).toBe("Ativo");
    expect(sheet.rows[0]?.[10]).toBe("GERAL/BRAFER");
    expect(sheet.rows[0]?.[11]).toBe("AUXILIAR DE PRODUÇÃO I");
    expect(sheet.rows[0]?.[12]).toBe("CLIENTE A");
    expect(sheet.rows[0]?.[13]).toBe("UNIDADE A");
    expect(sheet.rows[0]?.[5]).toBeInstanceOf(Date);
    expect(sheet.rows[0]?.[6]).toBe("—");
    expect(sheet.dateColumns).toEqual([5, 6, 8]);
  });

  it("exporta a fase de experiência e a recomendação somente para marcados", () => {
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
          updated_at: "2026-02-10T12:00:00Z",
        },
      },
    });

    expect(sheet.rows[0]?.[7]).toBe("45 dias · faltam 9 dia(s)");
    expect(sheet.rows[0]?.[8]).toBeInstanceOf(Date);
    expect((sheet.rows[0]?.[8] as Date).getDate()).toBe(18);
  });
});

describe("EmployeesList", () => {
  it("mantém a remuneração oculta por padrão e oferece controle no cabeçalho apenas a usuários autorizados", () => {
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
    expect(unauthorizedMarkup).not.toContain("4.200");
  });

  it("inicia mostrando ativos, disponibiliza ordenação e exporta para Excel", () => {
    const markup = html(createElement(EmployeesList, { employees, canManage: false }));

    expect(markup).toContain("Lid.");
    expect(markup).toContain("Enc.");
    expect(markup).toContain("Líder");
    expect(markup).toContain("Encarregado");
    expect(markup).toContain("1 funcionário(s)");
    expect(markup).not.toContain("JOAREZ DE OLIVEIRA");
    expect(markup).toContain("Exportar Excel");
    expect(markup).toContain("Modelo de cobrança");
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
    expect(markup).not.toContain("Modelo de cobrança");
    expect(markup).not.toContain("Cob.");
    expect(markup).not.toContain(">Hora<");
    expect(markup).not.toContain(">KG<");
    expect(markup).not.toContain("Telefone");
    expect(markup).not.toContain(">Foto<");
    expect(markup).toContain("Líder");
    expect(markup).toContain("Encarregado");
    expect(markup).toContain("JOÃO LÍDER");
    expect(markup).toContain("MARIA ENCARREGADA");
  });

  it("exporta somente as colunas operacionais aprovadas para a visão externa", () => {
    const sheet = employeesSheet(employees, { restricted: true });

    expect(sheet.headers).toEqual([
      "Matrícula",
      "Nome",
      "Status",
      "Obra",
      "Sub-Obra",
      "Turno",
      "Área",
      "Líder",
      "Encarregado",
    ]);
    expect(sheet.headers).not.toContain("Modelo de cobrança");
    expect(sheet.headers).not.toContain("Empresa");
    expect(sheet.headers).not.toContain("Admissão");
    expect(sheet.headers).not.toContain("Demissão");
    expect(sheet.rows[0]).toEqual([
      "2",
      "ADRIANO CARDOSO DE OLIVEIRA",
      "Ativo",
      "CLIENTE A",
      "UNIDADE A",
      "1º TURNO",
      "ESTRUTURAS",
      "JOÃO LÍDER",
      "MARIA ENCARREGADA",
    ]);
    expect(sheet.dateColumns).toEqual([]);
  });

  it("mostra a fase de experiência e a data recomendada de desligamento", () => {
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
            updated_at: "2026-02-10T12:00:00Z",
          },
        },
      }),
    );

    expect(markup).toContain("Experiência 45 dias");
    expect(markup).toContain("faltam 9 dia(s)");
    expect(markup).toContain("Desligamento previsto");
    expect(markup).toContain("18/02/2026");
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
