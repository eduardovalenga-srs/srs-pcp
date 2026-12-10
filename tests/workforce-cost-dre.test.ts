import { describe, expect, it } from "vitest";

import type {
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
  filterWorkforceCostDreRows,
  monthlyRemuneration,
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
          clientId: "client",
          locationId: "location",
        },
      },
      {
        id: "employee-2",
        name: "Bruno",
        workforce_assignment: { clientId: "client", locationId: "location" },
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
        client_id: "client",
        location_id: "location",
        tax_table_id: "tax-table",
        valid_from: "2026-01-01",
        valid_to: null,
        updated_at: "2026-01-01T00:00:00Z",
        updated_by: null,
      },
      {
        id: "provision-assignment",
        client_id: "client",
        location_id: "location",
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
        client_id: "client",
        location_id: "location",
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
  it("calcula o custo por hora com o divisor padrão ou informado", () => {
    expect(calculateCostPerHour(3200, 160)).toBe(20);
    expect(calculateCostPerHour(3200, 200)).toBe(16);
    expect(calculateCostPerHour(100, 0)).toBeNull();
  });

  it("filtra linhas e subtotais por obra e sub-obra", () => {
    const row = fixture().rows[0]!;
    const otherWorkRow = {
      ...row,
      clientId: "other-work",
      clientName: "Obra B",
      locationId: "other-subwork",
      locationName: "Sub-obra 2",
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
          workforce_assignment: { clientId: "work-a", locationId: "subwork-b" },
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

    expect(result.rows.map((row) => row.locationId)).toEqual(["subwork-a"]);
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
      clientName: "Obra A",
      locationName: "Sub-obra 1",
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

  it("marca valores sem tabela e despesas sem fonte como não apurados", () => {
    const result = buildWorkforceCostDre({
      ...{
        works: [work("client", "Obra A")],
        subworks: [subwork("location", "client", "Sub-obra 1")],
        employees: [
          {
            id: "without-salary",
            name: "Sem salário",
            workforce_assignment: { clientId: "client", locationId: "location" },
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
      administrativeAllocation: null,
    });
    expect(result.totals.chargesIncomplete).toBe(true);
    expect(result.totals.provisionsIncomplete).toBe(true);
    expect(result.totals.benefitsIncomplete).toBe(true);
    expect(result.employeesWithoutActiveLocation).toBe(1);
    expect(result.unallocatedEmployees).toEqual([
      {
        id: "unallocated",
        name: "Sem alocação",
        registeredFunction: null,
        salary: 750,
        sourceAmount: 750,
        basis: "MENSAL",
        charges: null,
        provisions: null,
        benefits: null,
        epi: 0,
        epiIncomplete: false,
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
          client_id: "brafer",
          location_id: "expedition",
          tax_table_id: "charge-table",
          valid_from: "2026-01-01",
          valid_to: null,
          updated_at: "2026-01-01T00:00:00Z",
          updated_by: null,
        },
        {
          id: "provision-assignment",
          client_id: "brafer",
          location_id: "expedition",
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
          client_id: "brafer",
          location_id: "expedition",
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
          workforce_assignment: { clientId: "client", locationId: "location", roleId: "role" },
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
});
