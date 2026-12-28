import { describe, expect, it } from "vitest";

import type {
  WorkforceAllocationRoleRow,
  WorkforceAllocationRoleSubworkSalaryRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
  WorkforceBenefitTableRow,
  WorkforceTaxTableItemRow,
} from "@/lib/types/database";
import {
  buildWorkforceCostDre,
  calculateCostPerHour,
  DEFAULT_ADMINISTRATIVE_ALLOCATION,
  DEFAULT_ROLE_SALARY_LEVEL,
  filterWorkforceCostDreRows,
  formatAdministrativeAllocationAmount,
  includeUnallocatedWorkforceCostDreTotals,
  monthlyRemuneration,
  parseAdministrativeAllocationAmount,
} from "@/lib/workforce-cost-dre";

const REFERENCE_DATE = "2026-12-03";

function work(id: string, name: string): WorkforceAllocationWorkRow {
  return {
    id,
    name,
    active: true,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    created_by: null,
    updated_by: null,
  };
}

function subwork(
  id: string,
  work_id: string,
  name: string,
): WorkforceAllocationSubworkRow {
  return { ...work(id, name), work_id };
}

function taxItem(
  id: string,
  code: string,
  value: number,
  valid_from = "2026-01-01",
  overrides: Partial<WorkforceTaxTableItemRow> = {},
): WorkforceTaxTableItemRow {
  return {
    id,
    tax_table_id: "tax-table",
    code,
    name: code,
    description: null,
    value_type: "PERCENTUAL",
    value,
    base_groups: [],
    calc_group: null,
    valid_from,
    valid_to: null,
    active: true,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    created_by: null,
    updated_by: null,
    ...overrides,
  };
}

const benefitTable: WorkforceBenefitTableRow = {
  id: "benefit-table",
  code: "BEN-1",
  name: "Benefícios obra",
  description: null,
  vale_alimentacao: 100,
  vale_refeicao: 0,
  vale_transporte: 0,
  plano_saude: 0,
  seguro_vida: 0,
  bonificacao: 0,
  outros_beneficios: 25,
  active: true,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  created_by: null,
  updated_by: null,
};

function role(
  id: string,
  work_id: string,
  name: string,
  level: string,
  base_salary: number | null,
  active = true,
): WorkforceAllocationRoleRow {
  return {
    id,
    work_id,
    subwork_id: null,
    name,
    level,
    description: null,
    base_salary,
    active,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    created_by: null,
    updated_by: null,
  };
}

function fixture() {
  return buildWorkforceCostDre({
    works: [work("client", "Obra A")],
    subworks: [subwork("location", "client", "Sub-obra 1")],
    employees: [
      {
        id: "employee-1",
        name: "Ana",
        registered_function: "Soldador",
        workforce_assignment: {
          workId: "client",
          subworkId: "location",
        },
      },
      {
        id: "employee-2",
        name: "Bruno",
        workforce_assignment: { workId: "client", subworkId: "location" },
      },
    ],
    remunerations: [
      {
        employee_id: "employee-1",
        amount: 2500,
        basis: "MENSAL",
        effective_date: null,
      },
      {
        employee_id: "employee-2",
        amount: 20,
        basis: "SALARIO HORA",
        effective_date: "2026-01-01",
      },
    ],
    taxTables: [
      {
        id: "tax-table",
        table_kind: "ENCARGOS",
        name: "Encargos obra",
        description: null,
        active: true,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        created_by: null,
        updated_by: null,
      },
      {
        id: "provision-table",
        table_kind: "PROVISOES",
        name: "Provisões obra",
        description: null,
        active: true,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        created_by: null,
        updated_by: null,
      },
    ],
    taxTableItems: [
      taxItem("cpp", "CPP", 20),
      taxItem("fgts", "FGTS", 8),
      taxItem("prov-13", "PROV_13", 10, "2026-01-01", {
        tax_table_id: "provision-table",
        calc_group: "PROVISOES_13_FERIAS",
      }),
      taxItem("abono", "ABONO_FINAL_ANO", 50, "2026-01-01", {
        tax_table_id: "provision-table",
        value_type: "FIXO",
      }),
    ],
    taxAssignments: [
      {
        id: "tax-assignment",
        work_id: "client",
        subwork_id: "location",
        tax_table_id: "tax-table",
        valid_from: "2026-01-01",
        valid_to: null,
        updated_at: "2026-01-01T00:00:00Z",
        updated_by: null,
      },
      {
        id: "provision-assignment",
        work_id: "client",
        subwork_id: "location",
        tax_table_id: "provision-table",
        valid_from: "2026-01-01",
        valid_to: null,
        updated_at: "2026-01-01T00:00:00Z",
        updated_by: null,
      },
    ],
    benefitTables: [benefitTable],
    benefitAssignments: [
      {
        id: "benefit-assignment",
        work_id: "client",
        subwork_id: "location",
        benefit_table_id: "benefit-table",
        valid_from: "2026-01-01",
        valid_to: null,
        updated_at: "2026-01-01T00:00:00Z",
        updated_by: null,
      },
    ],
    referenceDate: REFERENCE_DATE,
  });
}

describe("Projeção DRE", () => {
  it("usa R$ 140.000,00 como padrão e aceita valores de rateio em formato brasileiro", () => {
    expect(DEFAULT_ADMINISTRATIVE_ALLOCATION).toBe(140_000);
    expect(parseAdministrativeAllocationAmount(undefined)).toBe(140_000);
    expect(parseAdministrativeAllocationAmount("R$ 140.000,00")).toBe(140_000);
    expect(parseAdministrativeAllocationAmount("1.250,50")).toBe(1250.5);
    expect(parseAdministrativeAllocationAmount("invalid")).toBe(140_000);
    expect(formatAdministrativeAllocationAmount(140_000)).toBe("140.000,00");
  });

  it("calcula o custo por hora com o divisor padrão ou informado", () => {
    expect(calculateCostPerHour(3200, 160)).toBe(20);
    expect(calculateCostPerHour(3200, 200)).toBe(16);
    expect(calculateCostPerHour(100, 0)).toBeNull();
  });

  it("filtra linhas e subtotais por obra e sub-obra", () => {
    const row = fixture().rows[0]!;
    const otherWorkRow = {
      ...row,
      workId: "other-work",
      workName: "Obra B",
      subworkId: "other-subwork",
      subworkName: "Sub-obra 2",
    };

    expect(filterWorkforceCostDreRows([row, otherWorkRow], { workId: "client" })).toEqual([row]);
    expect(
      filterWorkforceCostDreRows([row, otherWorkRow], {
        workId: "client",
        subworkId: "location",
      }),
    ).toEqual([row]);
    expect(
      filterWorkforceCostDreRows([row, otherWorkRow], { workId: "other-work" }),
    ).toEqual([otherWorkRow]);
  });

  it("inclui funcionários não alocados nos totais gerais e propaga dados incompletos", () => {
    const totals = includeUnallocatedWorkforceCostDreTotals(
      {
        employeeCount: 2,
        missingSalaryCount: 0,
        payroll: 2520,
        charges: 705.6,
        chargesIncomplete: false,
        provisions: 352,
        provisionsIncomplete: false,
        benefits: 250,
        benefitsIncomplete: false,
        total: 3827.6,
        totalIncomplete: false,
        epi: 100,
        epiIncomplete: true,
        rent: null,
        services: null,
        administrativeAllocation: 200,
      },
      {
        employeeCount: 1,
        missingSalaryCount: 1,
        payroll: 750,
        charges: null,
        chargesIncomplete: true,
        provisions: 90,
        provisionsIncomplete: false,
        benefits: null,
        benefitsIncomplete: true,
        total: 840,
        totalIncomplete: true,
        administrativeAllocation: 50,
      },
    );

    expect(totals).toEqual({
      employeeCount: 3,
      missingSalaryCount: 1,
      payroll: 3270,
      charges: 705.6,
      chargesIncomplete: true,
      provisions: 442,
      provisionsIncomplete: false,
      benefits: 250,
      benefitsIncomplete: true,
      total: 4667.6,
      totalIncomplete: true,
      epi: 100,
      epiIncomplete: true,
      rent: null,
      services: null,
      administrativeAllocation: 250,
    });
  });

  it("distribui o valor informado entre ativos, incluindo não alocados e excluindo SRS-ADM RATEIO", () => {
    const result = buildWorkforceCostDre({
      works: [work("srs", "SRS"), work("other", "Outra obra")],
      subworks: [
        subwork("srs-admin", "srs", "SRS-ADM RATEIO"),
        subwork("other-subwork", "other", "Sub-obra operacional"),
      ],
      employees: [
        {
          id: "worker-admin",
          name: "Funcionário administrativo",
          workforce_assignment: { workId: "srs", subworkId: "srs-admin" },
        },
        {
          id: "worker-allocated",
          name: "Funcionário alocado",
          workforce_assignment: { workId: "other", subworkId: "other-subwork" },
        },
        { id: "worker-unallocated", name: "Funcionário sem alocação", workforce_assignment: null },
      ],
      remunerations: [],
      taxTables: [],
      taxTableItems: [],
      taxAssignments: [],
      benefitTables: [],
      benefitAssignments: [],
      administrativeAllocationAmount: 100,
      referenceDate: REFERENCE_DATE,
    });

    const employees = result.rows.flatMap((row) => row.employees);
    const adminEmployee = employees.find((employee) => employee.id === "worker-admin");
    const allocatedEmployee = employees.find((employee) => employee.id === "worker-allocated");
    const unallocatedEmployee = result.unallocatedEmployees.find(
      (employee) => employee.id === "worker-unallocated",
    );

    expect(adminEmployee?.administrativeAllocation).toBe(0);
    expect(allocatedEmployee?.administrativeAllocation).toBe(50);
    expect(unallocatedEmployee?.administrativeAllocation).toBe(50);
    expect(result.rows.find((row) => row.subworkId === "srs-admin")?.administrativeAllocation).toBe(0);
    expect(
      result.rows.find((row) => row.subworkId === "other-subwork")?.administrativeAllocation,
    ).toBe(50);
    expect(result.unallocatedTotals.administrativeAllocation).toBe(50);
    expect(
      includeUnallocatedWorkforceCostDreTotals(result.totals, result.unallocatedTotals)
        .administrativeAllocation,
    ).toBe(100);
  });

  it("reconcilia o rateio em centavos quando a divisão não é exata", () => {
    const result = buildWorkforceCostDre({
      works: [],
      subworks: [],
      employees: [
        { id: "worker-c", name: "C", workforce_assignment: null },
        { id: "worker-a", name: "A", workforce_assignment: null },
        { id: "worker-b", name: "B", workforce_assignment: null },
      ],
      remunerations: [],
      taxTables: [],
      taxTableItems: [],
      taxAssignments: [],
      benefitTables: [],
      benefitAssignments: [],
      administrativeAllocationAmount: 10,
      referenceDate: REFERENCE_DATE,
    });

    expect(
      result.unallocatedEmployees.map((employee) => employee.administrativeAllocation),
    ).toEqual([3.33, 3.34, 3.33]);
    expect(result.unallocatedTotals.administrativeAllocation).toBe(10);
  });

  it("não associa funcionário a sub-obra de outra obra ou a obra inativa", () => {
    const result = buildWorkforceCostDre({
      works: [work("work-a", "Obra A"), { ...work("work-b", "Obra B"), active: false }],
      subworks: [
        subwork("subwork-a", "work-a", "Sub-obra A"),
        subwork("subwork-b", "work-b", "Sub-obra B"),
      ],
      employees: [
        {
          id: "worker",
          name: "Funcionário",
          workforce_assignment: { workId: "work-a", subworkId: "subwork-b" },
        },
      ],
      remunerations: [],
      taxTables: [],
      taxTableItems: [],
      taxAssignments: [],
      benefitTables: [],
      benefitAssignments: [],
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows.map((row) => row.subworkId)).toEqual(["subwork-a"]);
    expect(result.unallocatedEmployees.map((employee) => employee.id)).toEqual(["worker"]);
  });

  it("usa o valor importado da remuneração e respeita sua vigência", () => {
    expect(
      monthlyRemuneration({
        amount: 2500,
        basis: "MENSAL",
        effectiveDate: null,
        referenceDate: REFERENCE_DATE,
      }),
    ).toBe(2500);
    expect(
      monthlyRemuneration({
        amount: 20,
        basis: "SALARIO HORA",
        effectiveDate: "2026-01-01",
        referenceDate: REFERENCE_DATE,
      }),
    ).toBe(20);
    expect(
      monthlyRemuneration({
        amount: 100,
        basis: "MENSAL",
        effectiveDate: "2027-01-01",
        referenceDate: REFERENCE_DATE,
      }),
    ).toBeNull();
  });

  it("separa encargos e provisões, aplica percentuais à folha e provisões fixas ao quadro", () => {
    const result = fixture();
    const row = result.rows[0];
    expect(row).toMatchObject({
      workName: "Obra A",
      subworkName: "Sub-obra 1",
      employeeCount: 2,
      payroll: 2520,
      chargeRatePercent: 28,
      charges: 705.6,
      provisionRatePercent: 10,
      provisionFixedPerEmployee: 50,
      provisions: 352,
      benefitsPerEmployee: 125,
      benefits: 250,
      total: 3827.6,
      totalIncomplete: false,
    });
    expect(row.employees).toMatchObject([
      {
        name: "Ana",
        registeredFunction: "Soldador",
        salary: 2500,
        charges: 700,
        provisions: 300,
        benefits: 125,
        epi: 0,
        total: 3625,
        totalIncomplete: false,
      },
      {
        name: "Bruno",
        salary: 20,
        charges: 5.6,
        provisions: 52,
        benefits: 125,
        epi: 0,
        total: 202.6,
        totalIncomplete: false,
      },
    ]);
    expect(result.totals).toMatchObject({
      employeeCount: 2,
      payroll: 2520,
      charges: 705.6,
      provisions: 352,
      benefits: 250,
      total: 3827.6,
      totalIncomplete: false,
      missingSalaryCount: 0,
    });
  });

  it("calcula o modo por cargo usando o salário do nível alocado sem fallback para remuneração", () => {
    const result = buildWorkforceCostDre({
      works: [work("client", "Obra A")],
      subworks: [subwork("location", "client", "Sub-obra 1")],
      workforceRoles: [
        {
          id: "role-1",
          work_id: "client",
          subwork_id: null,
          name: "Soldador",
          level: "II-B",
          description: null,
          base_salary: "3500.25",
          active: true,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
          created_by: null,
          updated_by: null,
        },
      ],
      employees: [
        {
          id: "assigned",
          name: "Alocado",
          registered_function: "Soldador",
          workforce_assignment: {
            workId: "client",
            subworkId: "location",
            roleId: "role-1",
          },
        },
        {
          id: "without-role",
          name: "Sem cargo",
          workforce_assignment: { workId: "client", subworkId: "location" },
        },
      ],
      remunerations: [
        {
          employee_id: "assigned",
          amount: 2700,
          basis: "MENSAL",
          effective_date: null,
        },
        {
          employee_id: "without-role",
          amount: 1800,
          basis: "MENSAL",
          effective_date: null,
        },
      ],
      taxTables: [],
      taxTableItems: [],
      taxAssignments: [],
      benefitTables: [],
      benefitAssignments: [],
      salaryBasis: "ROLE",
      administrativeAllocationAmount: 0,
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows[0]?.payroll).toBe(3500.25);
    expect(result.rows[0]?.missingSalaryCount).toBe(1);
    expect(result.rows[0]?.employees).toMatchObject([
      {
        id: "assigned",
        salary: 3500.25,
        sourceAmount: 3500.25,
        basis: "Cargo cadastrado — nível II-B",
        roleName: "Soldador",
        roleLevel: "II-B",
      },
      {
        id: "without-role",
        salary: null,
        sourceAmount: null,
        roleName: null,
        roleLevel: null,
      },
    ]);
  });

  it("projeta o salário do nível selecionado para o cargo do funcionário", () => {
    const result = buildWorkforceCostDre({
      works: [work("client", "Obra A")],
      subworks: [subwork("location", "client", "Sub-obra 1")],
      workforceRoles: [
        {
          id: "role-base",
          work_id: "client",
          subwork_id: null,
          name: "Soldador",
          level: "I-A",
          description: null,
          base_salary: 2800,
          active: true,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
          created_by: null,
          updated_by: null,
        },
        {
          id: "role-assigned",
          work_id: "client",
          subwork_id: null,
          name: "soldador",
          level: "II-B",
          description: null,
          base_salary: 3500,
          active: true,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
          created_by: null,
          updated_by: null,
        },
      ],
      employees: [
        {
          id: "employee-1",
          name: "Funcionário",
          workforce_assignment: {
            workId: "client",
            subworkId: "location",
            roleId: "role-assigned",
          },
        },
      ],
      remunerations: [
        {
          employee_id: "employee-1",
          amount: 5000,
          basis: "MENSAL",
          effective_date: null,
        },
      ],
      taxTables: [],
      taxTableItems: [],
      taxAssignments: [],
      benefitTables: [],
      benefitAssignments: [],
      salaryBasis: "ROLE",
      roleSalaryLevel: "I-A",
      administrativeAllocationAmount: 0,
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows[0]?.employees[0]).toMatchObject({
      salary: 2800,
      sourceAmount: 2800,
      basis: "Cargo cadastrado — nível I-A",
      roleName: "Soldador",
      roleLevel: "I-A",
    });
    expect(result.rows[0]?.payroll).toBe(2800);
  });

  it("define II-A como nível padrão da projeção por cargo", () => {
    expect(DEFAULT_ROLE_SALARY_LEVEL).toBe("II-A");
  });

  it("usa o salário do nível configurado para a sub-obra na projeção por cargo", () => {
    const localSalary: WorkforceAllocationRoleSubworkSalaryRow = {
      role_id: "welder-2a",
      work_id: "client",
      subwork_id: "location",
      base_salary: 4200,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      created_by: null,
      updated_by: null,
    };
    const result = buildWorkforceCostDre({
      works: [work("client", "Obra A")],
      subworks: [subwork("location", "client", "Sub-obra 1")],
      workforceRoles: [role("welder-2a", "client", "Soldador", "II-A", 3500)],
      roleSubworkSalaries: [localSalary],
      employees: [
        {
          id: "employee-local-salary",
          name: "Funcionário",
          registered_function: "Soldador",
          workforce_assignment: {
            workId: "client",
            subworkId: "location",
            roleId: "welder-2a",
          },
        },
      ],
      remunerations: [],
      taxTables: [],
      taxTableItems: [],
      taxAssignments: [],
      benefitTables: [],
      benefitAssignments: [],
      salaryBasis: "ROLE",
      roleSalaryLevel: "II-A",
      administrativeAllocationAmount: 0,
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows[0]?.employees[0]?.salary).toBe(4200);
    expect(result.rows[0]?.payroll).toBe(4200);
  });

  it("inclui todos os alocados da função no nível selecionado, mesmo vinculados a níveis diferentes", () => {
    const result = buildWorkforceCostDre({
      works: [work("client", "Obra A")],
      subworks: [subwork("location", "client", "Sub-obra 1")],
      workforceRoles: [
        role("welder-1a", "client", "Soldador", "I-A", 2000),
        role("welder-2a", "client", "Soldador", "II-A", 3000),
        role("welder-2b", "client", "Soldador", "II-B", 3500),
        role("electrician-2a", "client", "Eletricista", "II-A", 4000),
      ],
      employees: [
        {
          id: "welder-at-1a",
          name: "Soldador I-A",
          registered_function: "Soldador",
          workforce_assignment: {
            workId: "client",
            subworkId: "location",
            roleId: "welder-1a",
          },
        },
        {
          id: "welder-at-2b",
          name: "Soldador II-B",
          registered_function: "Soldador",
          workforce_assignment: {
            workId: "client",
            subworkId: "location",
            roleId: "welder-2b",
          },
        },
        {
          id: "electrician-at-2a",
          name: "Eletricista II-A",
          registered_function: "Eletricista",
          workforce_assignment: {
            workId: "client",
            subworkId: "location",
            roleId: "electrician-2a",
          },
        },
      ],
      remunerations: [],
      taxTables: [],
      taxTableItems: [],
      taxAssignments: [],
      benefitTables: [],
      benefitAssignments: [],
      salaryBasis: "ROLE",
      roleSalaryLevel: "II-A",
      administrativeAllocationAmount: 0,
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows[0]?.employeeCount).toBe(3);
    expect(result.rows[0]?.missingSalaryCount).toBe(0);
    expect(result.rows[0]?.payroll).toBe(10000);
    expect(result.rows[0]?.employees).toMatchObject([
      { id: "welder-at-1a", salary: 3000, roleName: "Soldador", roleLevel: "II-A" },
      { id: "welder-at-2b", salary: 3000, roleName: "Soldador", roleLevel: "II-A" },
      { id: "electrician-at-2a", salary: 4000, roleName: "Eletricista", roleLevel: "II-A" },
    ]);
  });

  it("resolve o salário pela função cadastrada quando a posição não tem cargo vinculado", () => {
    const result = buildWorkforceCostDre({
      works: [work("client", "Obra A")],
      subworks: [subwork("location", "client", "Sub-obra 1")],
      workforceRoles: [
        role("welder-2a", "client", "Soldador", "II-A", 3000),
        role("electrician-2a", "client", "Eletricista", "II-A", 4000),
      ],
      employees: [
        {
          id: "by-registered-function",
          name: "Sem cargo na posição",
          registered_function: "SOLDADOR",
          workforce_assignment: { workId: "client", subworkId: "location" },
        },
        {
          id: "role-name-first",
          name: "Cargo da posição tem prioridade",
          registered_function: "Eletricista",
          workforce_assignment: {
            workId: "client",
            subworkId: "location",
            roleId: "electrician-2a",
          },
        },
      ],
      remunerations: [],
      taxTables: [],
      taxTableItems: [],
      taxAssignments: [],
      benefitTables: [],
      benefitAssignments: [],
      salaryBasis: "ROLE",
      roleSalaryLevel: "II-A",
      administrativeAllocationAmount: 0,
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows[0]?.missingSalaryCount).toBe(0);
    expect(result.rows[0]?.employees).toMatchObject([
      {
        id: "by-registered-function",
        salary: 3000,
        roleName: "Soldador",
        roleLevel: "II-A",
        basis: "Cargo cadastrado — nível II-A",
      },
      { id: "role-name-first", salary: 4000, roleName: "Eletricista", roleLevel: "II-A" },
    ]);
  });

  it("não usa folha quando o cargo não tem salário cadastrado no nível selecionado", () => {
    const result = buildWorkforceCostDre({
      works: [work("client", "Obra A")],
      subworks: [subwork("location", "client", "Sub-obra 1")],
      workforceRoles: [
        {
          id: "role-assigned",
          work_id: "client",
          subwork_id: null,
          name: "Soldador",
          level: "II-B",
          description: null,
          base_salary: 3500,
          active: true,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
          created_by: null,
          updated_by: null,
        },
      ],
      employees: [
        {
          id: "employee-1",
          name: "Funcionário",
          workforce_assignment: {
            workId: "client",
            subworkId: "location",
            roleId: "role-assigned",
          },
        },
      ],
      remunerations: [
        {
          employee_id: "employee-1",
          amount: 5000,
          basis: "MENSAL",
          effective_date: null,
        },
      ],
      taxTables: [],
      taxTableItems: [],
      taxAssignments: [],
      benefitTables: [],
      benefitAssignments: [],
      salaryBasis: "ROLE",
      roleSalaryLevel: "I-A",
      administrativeAllocationAmount: 0,
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows[0]?.employees[0]).toMatchObject({
      salary: null,
      sourceAmount: null,
      roleName: "Soldador",
      roleLevel: "I-A",
    });
    expect(result.rows[0]?.missingSalaryCount).toBe(1);
    expect(result.rows[0]?.payroll).toBe(0);
  });

  it("usa o salário I-A do cargo quando a remuneração importada está zerada", () => {
    const result = buildWorkforceCostDre({
      works: [work("client", "Obra A")],
      subworks: [subwork("location", "client", "Sub-obra 1")],
      workforceRoles: [
        {
          id: "role-base",
          work_id: "client",
          subwork_id: null,
          name: "Soldador",
          level: "I-A",
          description: null,
          base_salary: 2800,
          active: true,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
          created_by: null,
          updated_by: null,
        },
        {
          id: "role-assigned",
          work_id: "client",
          subwork_id: null,
          name: "soldador",
          level: "II-B",
          description: null,
          base_salary: 3500,
          active: true,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
          created_by: null,
          updated_by: null,
        },
      ],
      employees: [
        {
          id: "zero-pay",
          name: "Remuneração zerada",
          registered_function: "Soldador",
          workforce_assignment: {
            workId: "client",
            subworkId: "location",
            roleId: "role-assigned",
          },
        },
      ],
      remunerations: [
        {
          employee_id: "zero-pay",
          amount: 0,
          basis: "MENSAL",
          effective_date: null,
        },
      ],
      taxTables: [],
      taxTableItems: [],
      taxAssignments: [],
      benefitTables: [],
      benefitAssignments: [],
      salaryBasis: "PAYROLL",
      administrativeAllocationAmount: 0,
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows[0]?.payroll).toBe(2800);
    expect(result.rows[0]?.missingSalaryCount).toBe(0);
    expect(result.rows[0]?.employees[0]).toMatchObject({
      salary: 2800,
      sourceAmount: 0,
      fallbackRoleName: "Soldador",
      fallbackUnavailable: false,
      basis: "MENSAL",
    });
  });

  it("marca valores sem tabela e despesas sem fonte como não apurados", () => {
    const result = buildWorkforceCostDre({
      ...{
        works: [work("client", "Obra A")],
        subworks: [subwork("location", "client", "Sub-obra 1")],
        employees: [
          {
            id: "without-salary",
            name: "Sem salário",
            workforce_assignment: { workId: "client", subworkId: "location" },
          },
          { id: "unallocated", name: "Sem alocação", workforce_assignment: null },
        ],
        remunerations: [
          {
            employee_id: "unallocated",
            amount: 750,
            basis: "MENSAL",
            effective_date: "2026-01-01",
          },
        ],
        taxTables: [],
        taxTableItems: [],
        taxAssignments: [],
        benefitTables: [],
        benefitAssignments: [],
        referenceDate: REFERENCE_DATE,
      },
    });
    expect(result.rows[0]).toMatchObject({
      employeeCount: 1,
      missingSalaryCount: 1,
      payroll: 0,
      charges: null,
      provisions: null,
      benefits: null,
      total: 0,
      totalIncomplete: true,
      epi: 0,
      epiIncomplete: false,
      rent: null,
      services: null,
      administrativeAllocation: 70_000,
    });
    expect(result.totals.chargesIncomplete).toBe(true);
    expect(result.totals.provisionsIncomplete).toBe(true);
    expect(result.totals.benefitsIncomplete).toBe(true);
    expect(result.employeesWithoutActiveSubwork).toBe(1);
    expect(result.unallocatedEmployees).toEqual([
      {
        id: "unallocated",
        name: "Sem alocação",
        registeredFunction: null,
        roleName: null,
        roleLevel: null,
        salary: 750,
        sourceAmount: 750,
        basis: "MENSAL",
        fallbackRoleName: null,
        fallbackUnavailable: false,
        charges: null,
        provisions: null,
        benefits: null,
        epi: 0,
        epiIncomplete: false,
        administrativeAllocation: 70_000,
        total: 750,
        totalIncomplete: true,
      },
    ]);
    expect(result.unallocatedTotals).toEqual({
      employeeCount: 1,
      missingSalaryCount: 0,
      payroll: 750,
      charges: null,
      chargesIncomplete: true,
      provisions: null,
      provisionsIncomplete: true,
      benefits: null,
      benefitsIncomplete: true,
      total: 750,
      totalIncomplete: true,
      administrativeAllocation: 70_000,
    });
  });

  it("aplica aos não alocados as tabelas vigentes de Brafer / Expedição", () => {
    const result = buildWorkforceCostDre({
      works: [work("brafer", "Brafer - Araucária")],
      subworks: [subwork("expedition", "brafer", "Expedição")],
      employees: [
        { id: "with-salary", name: "Com remuneração", workforce_assignment: null },
        { id: "without-salary", name: "Sem remuneração", workforce_assignment: null },
      ],
      remunerations: [
        {
          employee_id: "with-salary",
          amount: 1000,
          basis: "MENSAL",
          effective_date: "2026-01-01",
        },
      ],
      taxTables: [
        {
          id: "charge-table",
          table_kind: "ENCARGOS",
          name: "Encargos Brafer",
          description: null,
          active: true,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
          created_by: null,
          updated_by: null,
        },
        {
          id: "provision-table",
          table_kind: "PROVISOES",
          name: "Provisões Brafer",
          description: null,
          active: true,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
          created_by: null,
          updated_by: null,
        },
      ],
      taxTableItems: [
        taxItem("charge-item", "ENCARGOS", 10, "2026-01-01", {
          tax_table_id: "charge-table",
        }),
        taxItem("provision-item", "PROVISOES", 5, "2026-01-01", {
          tax_table_id: "provision-table",
        }),
        taxItem("fixed-provision", "FIXO", 20, "2026-01-01", {
          tax_table_id: "provision-table",
          value_type: "FIXO",
        }),
      ],
      taxAssignments: [
        {
          id: "charge-assignment",
          work_id: "brafer",
          subwork_id: "expedition",
          tax_table_id: "charge-table",
          valid_from: "2026-01-01",
          valid_to: null,
          updated_at: "2026-01-01T00:00:00Z",
          updated_by: null,
        },
        {
          id: "provision-assignment",
          work_id: "brafer",
          subwork_id: "expedition",
          tax_table_id: "provision-table",
          valid_from: "2026-01-01",
          valid_to: null,
          updated_at: "2026-01-01T00:00:00Z",
          updated_by: null,
        },
      ],
      benefitTables: [benefitTable],
      benefitAssignments: [
        {
          id: "benefit-assignment",
          work_id: "brafer",
          subwork_id: "expedition",
          benefit_table_id: "benefit-table",
          valid_from: "2026-01-01",
          valid_to: null,
          updated_at: "2026-01-01T00:00:00Z",
          updated_by: null,
        },
      ],
      referenceDate: REFERENCE_DATE,
    });

    expect(result.unallocatedTotals).toMatchObject({
      employeeCount: 2,
      missingSalaryCount: 1,
      payroll: 1000,
      charges: 100,
      chargesIncomplete: true,
      provisions: 90,
      provisionsIncomplete: true,
      benefits: 250,
      benefitsIncomplete: false,
      total: 1440,
      totalIncomplete: true,
    });
  });

  it("inclui o custo mensal de EPIs do cargo e identifica itens sem preço", () => {
    const epi: WorkforceEpiRow = {
      id: "epi",
      name: "Luva",
      ca: "12345",
      estimated_value: 90,
      active: true,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      created_by: null,
      updated_by: null,
    };
    const unpricedEpi: WorkforceEpiRow = {
      ...epi,
      id: "epi-unpriced",
      name: "Óculos",
      estimated_value: null,
    };
    const roleEpis: WorkforceRoleEpiRow[] = [
      {
        id: "role-epi",
        role_id: "role",
        epi_id: epi.id,
        replacement_frequency: "TRIMESTRAL",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        created_by: null,
        updated_by: null,
      },
      {
        id: "role-epi-unpriced",
        role_id: "role",
        epi_id: unpricedEpi.id,
        replacement_frequency: "MENSAL",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        created_by: null,
        updated_by: null,
      },
    ];
    const result = buildWorkforceCostDre({
      works: [work("client", "Obra A")],
      subworks: [subwork("location", "client", "Sub-obra 1")],
      employees: [
        {
          id: "worker",
          name: "Funcionário",
          workforce_assignment: { workId: "client", subworkId: "location", roleId: "role" },
        },
      ],
      remunerations: [],
      taxTables: [],
      taxTableItems: [],
      taxAssignments: [],
      benefitTables: [],
      benefitAssignments: [],
      epis: [epi, unpricedEpi],
      roleEpis,
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows[0]).toMatchObject({
      epi: 30,
      epiIncomplete: true,
      total: 30,
      totalIncomplete: true,
    });
    expect(result.rows[0]?.employees[0]).toMatchObject({
      epi: 30,
      epiIncomplete: true,
      total: 30,
      totalIncomplete: true,
    });
    expect(result.totals).toMatchObject({ epi: 30, epiIncomplete: true });
  });

  it("aplica a lista global de EPIs a todas as obras e níveis sem duplicar vínculos", () => {
    const roles = [
      role("safety-role-a", "work-a", "Técnico em Segurança", "I-A", 0),
      role("safety-role-b", "work-b", "tecnico em seguranca", "III-C", 0),
    ];
    const epis: WorkforceEpiRow[] = [
      {
        id: "epi-abafador",
        name: "Abafador concha",
        ca: "111",
        estimated_value: 120,
        active: true,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        created_by: null,
        updated_by: null,
      },
      {
        id: "epi-apito",
        name: "Apito",
        ca: "222",
        estimated_value: 45,
        active: true,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        created_by: null,
        updated_by: null,
      },
    ];
    const roleEpis: WorkforceRoleEpiRow[] = [
      {
        id: "role-a-abafador",
        role_id: "safety-role-a",
        epi_id: "epi-abafador",
        replacement_frequency: "MENSAL",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        created_by: null,
        updated_by: null,
      },
      {
        id: "role-a-apito",
        role_id: "safety-role-a",
        epi_id: "epi-apito",
        replacement_frequency: "MENSAL",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        created_by: null,
        updated_by: null,
      },
      // Simula uma replicação parcial: o EPI repetido não pode ser contado
      // duas vezes e o outro continua vindo da lista global do cargo.
      {
        id: "role-b-abafador",
        role_id: "safety-role-b",
        epi_id: "epi-abafador",
        replacement_frequency: "MENSAL",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        created_by: null,
        updated_by: null,
      },
    ];
    const result = buildWorkforceCostDre({
      works: [work("work-a", "Obra A"), work("work-b", "Obra B")],
      subworks: [
        subwork("subwork-a", "work-a", "Sub-obra A"),
        subwork("subwork-b", "work-b", "Sub-obra B"),
      ],
      workforceRoles: roles,
      employees: [
        {
          id: "worker-a",
          name: "Funcionário A",
          workforce_assignment: {
            workId: "work-a",
            subworkId: "subwork-a",
            roleId: "safety-role-a",
          },
        },
        {
          id: "worker-b",
          name: "Funcionário B",
          workforce_assignment: {
            workId: "work-b",
            subworkId: "subwork-b",
            roleId: "safety-role-b",
          },
        },
      ],
      remunerations: [],
      taxTables: [],
      taxTableItems: [],
      taxAssignments: [],
      benefitTables: [],
      benefitAssignments: [],
      epis,
      roleEpis,
      administrativeAllocationAmount: 0,
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows).toMatchObject([
      { workId: "work-a", epi: 165, employees: [{ epi: 165 }] },
      { workId: "work-b", epi: 165, employees: [{ epi: 165 }] },
    ]);
    expect(result.totals.epi).toBe(330);
  });
});
