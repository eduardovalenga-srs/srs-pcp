import { describe, expect, it } from "vitest";

import type {
  EmployeeAllocationNodeRow,
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
  WorkforceBenefitTableRow,
  WorkforceTaxTableItemRow,
} from "@/lib/types/database";
import {
  buildWorkforceCostDre,
  monthlyRemuneration,
} from "@/lib/workforce-cost-dre";

const REFERENCE_DATE = "2026-12-03";

function node(
  id: string,
  node_type: EmployeeAllocationNodeRow["node_type"],
  name: string,
  parent_id: string | null,
): EmployeeAllocationNodeRow {
  return {
    id,
    company_code: "750",
    company_name: "SRS",
    parent_id,
    node_type,
    name,
    location_leader: null,
    location_supervisor: null,
    role_id: null,
    active: true,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    created_by: null,
    updated_by: null,
  };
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
  const nodes = [
    node("client", "CLIENT", "Obra A", null),
    node("location", "LOCATION", "Sub-obra 1", "client"),
    node("area", "AREA", "Área", "location"),
    node("position-1", "POSITION", "Posição 1", "area"),
    node("position-2", "POSITION", "Posição 2", "area"),
  ];
  return buildWorkforceCostDre({
    nodes,
    employees: [
      { id: "employee-1", name: "Ana", allocation_position_id: "position-1" },
      { id: "employee-2", name: "Bruno", allocation_position_id: "position-2" },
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
        nodes: [
          node("client", "CLIENT", "Obra A", null),
          node("location", "LOCATION", "Sub-obra 1", "client"),
          node("position", "POSITION", "Posição", "location"),
        ],
        employees: [
          { id: "without-salary", name: "Sem salário", allocation_position_id: "position" },
          { id: "unallocated", name: "Sem alocação", allocation_position_id: null },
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
        salary: 750,
        sourceAmount: 750,
        basis: "MENSAL",
      },
    ]);
    expect(result.unallocatedTotals).toEqual({
      employeeCount: 1,
      missingSalaryCount: 0,
      payroll: 750,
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
      nodes: [
        node("client", "CLIENT", "Obra A", null),
        node("location", "LOCATION", "Sub-obra 1", "client"),
      ],
      employees: [
        {
          id: "worker",
          name: "Funcionário",
          allocation_position_id: null,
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
    expect(result.totals).toMatchObject({ epi: 30, epiIncomplete: true });
  });
});
