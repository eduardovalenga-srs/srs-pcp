import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  hasPermissionMock,
  isExternalAccessMock,
  getSessionUserMock,
  createClientMock,
  getEmployeesMock,
  getEmployeeDismissalPlansMock,
  getActiveWorkforceAllocationAssignmentsMock,
  getEmployeePayrollBasesMock,
  workbookResponseMock,
} = vi.hoisted(() => ({
  hasPermissionMock: vi.fn(),
  isExternalAccessMock: vi.fn(),
  getSessionUserMock: vi.fn(),
  createClientMock: vi.fn(),
  getEmployeesMock: vi.fn(),
  getEmployeeDismissalPlansMock: vi.fn(),
  getActiveWorkforceAllocationAssignmentsMock: vi.fn(),
  getEmployeePayrollBasesMock: vi.fn(),
  workbookResponseMock: vi.fn(),
}));

vi.mock("@/lib/auth/access", () => ({
  hasPermission: hasPermissionMock,
  isExternalAccess: isExternalAccessMock,
}));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: getSessionUserMock }));
vi.mock("@/lib/repositories/employees.repository", () => ({
  getEmployees: getEmployeesMock,
  getEmployeeDismissalPlans: getEmployeeDismissalPlansMock,
}));
vi.mock("@/lib/repositories/workforce-allocation.repository", () => ({
  getActiveWorkforceAllocationAssignments: getActiveWorkforceAllocationAssignmentsMock,
}));
vi.mock("@/lib/repositories/employee-payroll-basis.repository", () => ({
  getEmployeePayrollBases: getEmployeePayrollBasesMock,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/export/workbook", () => ({ workbookResponse: workbookResponseMock }));
vi.mock("@/lib/utils/dates", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/utils/dates")>();
  return { ...actual, todayISODate: () => "2026-02-10" };
});

const { GET } = await import("@/app/api/export/funcionarios/route");

const employees = [
  {
    id: "employee-b",
    company_code: "999",
    company_name: "EMPRESA INTERNA",
    registration: "2",
    name: "ZÉ FUNCIONÁRIO",
    billing_model: "KG",
    admission_date: "2020-01-01",
    dismissal_date: null,
    registered_client: "OBRA INTERNA",
    registered_function: "FUNÇÃO INTERNA",
    location: "SUB-OBRA",
    status: "ATIVO",
    shift: "TURNO",
    area: "ÁREA",
    client: "OBRA EXTERNA",
    responsible_1: null,
    responsible_2: null,
    allocation_position_id: null,
    created_at: "",
    updated_at: "",
    created_by: null,
    updated_by: null,
  },
  {
    id: "employee-a",
    company_code: "111",
    company_name: "OUTRA EMPRESA INTERNA",
    registration: "1",
    name: "ANA FUNCIONÁRIA",
    billing_model: "HORA",
    admission_date: "2022-01-01",
    dismissal_date: null,
    registered_client: "OUTRA OBRA INTERNA",
    registered_function: "OUTRA FUNÇÃO INTERNA",
    location: "OUTRA SUB-OBRA",
    status: "ATIVO",
    shift: "OUTRO TURNO",
    area: "OUTRA ÁREA",
    client: "OBRA EXTERNA",
    responsible_1: null,
    responsible_2: null,
    allocation_position_id: null,
    created_at: "",
    updated_at: "",
    created_by: null,
    updated_by: null,
  },
];

beforeEach(() => {
  hasPermissionMock.mockReset().mockReturnValue(true);
  isExternalAccessMock.mockReset().mockReturnValue(false);
  getSessionUserMock.mockReset().mockResolvedValue({
    access: { permissions: ["rh.employees.view"] },
  });
  createClientMock.mockReset().mockResolvedValue({});
  getEmployeesMock.mockReset().mockResolvedValue(employees);
  getEmployeeDismissalPlansMock.mockReset().mockResolvedValue([]);
  getActiveWorkforceAllocationAssignmentsMock.mockReset().mockResolvedValue([]);
  getEmployeePayrollBasesMock.mockReset().mockResolvedValue([
    { employee_id: "employee-b", basis: "MENSAL" },
  ]);
  workbookResponseMock.mockReset().mockImplementation((_name, sheet) => {
    return new Response(JSON.stringify(sheet), {
      headers: { "Content-Type": "application/json" },
    });
  });
});

describe("GET /api/export/funcionarios", () => {
  it("permite a exportação externa sem aceitar filtros ou ordenação por campos internos", async () => {
    isExternalAccessMock.mockReturnValue(true);
    getEmployeesMock.mockResolvedValue([
      { ...employees[0], admission_date: "2026-02-01" },
      employees[1],
    ]);

    const response = await GET(
      new Request(
        "http://localhost/api/export/funcionarios?company=999&registeredClient=OBRA%20INTERNA&registeredFunction=FUN%C3%87%C3%83O%20INTERNA&admissionFrom=2021-01-01&experience=FIRST_45&sort=payroll_basis",
      ),
    );

    expect(response.status).toBe(200);
    const sheet = await response.json();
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
    expect(sheet.rows.map((row: string[]) => row[1])).toEqual([
      "ANA FUNCIONÁRIA",
      "ZÉ FUNCIONÁRIO",
    ]);
    expect(JSON.stringify(sheet)).not.toContain("EMPRESA INTERNA");
    expect(JSON.stringify(sheet)).not.toContain("OBRA INTERNA");
    expect(JSON.stringify(sheet)).not.toContain("FUNÇÃO INTERNA");
    expect(JSON.stringify(sheet)).not.toContain("2020-01-01");
    expect(getEmployeeDismissalPlansMock).not.toHaveBeenCalled();
    expect(getEmployeePayrollBasesMock).not.toHaveBeenCalled();
  });

  it("inclui fase de experiência e recomendação na exportação interna", async () => {
    getEmployeesMock.mockResolvedValue([
      {
        ...employees[0],
        admission_date: "2026-01-05",
        dismissal_date: null,
        status: "ATIVO",
      },
    ]);
    getEmployeeDismissalPlansMock.mockResolvedValue([
      {
        employee_id: "employee-b",
        status: "OPEN",
        note: "Avaliação reprovada",
        expected_dismissal_date: "2026-03-10",
        updated_at: "2026-02-10T12:00:00Z",
      },
    ]);

    const response = await GET(
      new Request("http://localhost/api/export/funcionarios?experience=FIRST_45"),
    );
    const sheet = await response.json();

    expect(sheet.headers).toContain("Fase de experiência");
    expect(sheet.headers).toContain("Tipo de cobrança");
    expect(sheet.headers).toContain("Desligamento previsto");
    expect(sheet.rows[0][7]).toBe("45 dias · faltam 9 dia(s)");
    expect(sheet.rows[0][8]).toContain("2026-03-10");
    expect(sheet.rows[0][4]).toBe("Mensal");
    expect(sheet.dateColumns).toEqual([5, 6, 8]);
    expect(getEmployeeDismissalPlansMock).toHaveBeenCalledTimes(1);
    expect(getEmployeePayrollBasesMock).toHaveBeenCalledTimes(1);
  });

  it("continua exigindo a permissão de visualização", async () => {
    hasPermissionMock.mockReturnValue(false);

    const response = await GET(
      new Request("http://localhost/api/export/funcionarios"),
    );

    expect(response.status).toBe(403);
    expect(getEmployeesMock).not.toHaveBeenCalled();
    expect(workbookResponseMock).not.toHaveBeenCalled();
  });
});
