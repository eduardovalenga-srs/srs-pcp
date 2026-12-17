import { describe, expect, it } from "vitest";

import {
  buildDre,
  buildRoleCostMap,
  resolveEffectiveTaxTableItems,
  roleCostMapKey,
} from "@/lib/workforce-costs";
import type {
  WorkforceAllocationTaxAssignmentRow,
  WorkforceTaxTableItemRow,
  WorkforceTaxTableRow,
} from "@/lib/types/database";

const table: WorkforceTaxTableRow = {
  id: "table-1",
  table_kind: "ENCARGOS",
  name: "Encargos",
  description: null,
  active: true,
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
  created_by: null,
  updated_by: null,
};

const taxItem: WorkforceTaxTableItemRow = {
  id: "tax-cpp",
  tax_table_id: table.id,
  code: "CPP",
  name: "CPP",
  description: null,
  value_type: "PERCENTUAL",
  value: 20,
  base_groups: [],
  calc_group: "CONTRIBUICAO_PATRONAL",
  valid_from: "2026-01-01",
  valid_to: null,
  active: true,
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
  created_by: null,
  updated_by: null,
};

function assignment(
  subworkId: string,
  rate: number,
): WorkforceAllocationTaxAssignmentRow {
  return {
    id: `assignment-${subworkId}`,
    work_id: "client-1",
    subwork_id: subworkId,
    tax_table_id: rate === 20 ? table.id : "table-2",
    valid_from: "2026-01-01",
    valid_to: null,
    updated_at: "2026-01-01",
    updated_by: null,
  };
}

const works = [{ id: "work-1", name: "Obra A" }];
const subworks = [
  { id: "loc-1", work_id: "work-1", name: "Sub-obra 1" },
  { id: "loc-2", work_id: "work-1", name: "Sub-obra 2" },
];

const employees = [
  {
    id: "emp-1",
    name: "Funcionário 1",
    workforce_assignment: {
      workId: "work-1",
      subworkId: "loc-1",
      areaId: "area-1",
      areaName: "Área A",
      shiftName: "Turno A",
      roleId: "role-a",
    },
  },
  {
    id: "emp-2",
    name: "Funcionário 2",
    workforce_assignment: {
      workId: "work-1",
      subworkId: "loc-1",
      areaId: "area-1",
      areaName: "Área A",
      shiftName: "Turno A",
      roleId: "role-a",
    },
  },
  {
    id: "emp-3",
    name: "Funcionário 3",
    workforce_assignment: {
      workId: "work-1",
      subworkId: "loc-2",
      areaId: null,
      areaName: "Sem área",
      shiftName: null,
      roleId: "role-a",
    },
  },
];

function roleCostMap(secondTableRate: number) {
  const secondTable: WorkforceTaxTableRow = { ...table, id: "table-2" };
  const items = [
    ...resolveEffectiveTaxTableItems({
      tables: [table],
      items: [taxItem],
      assignments: [assignment("loc-1", 20)],
      referenceDate: "2026-06-01",
    }),
    ...resolveEffectiveTaxTableItems({
      tables: [secondTable],
      items: [{ ...taxItem, id: "tax-cpp-2", tax_table_id: "table-2", value: secondTableRate }],
      assignments: [assignment("loc-2", secondTableRate)],
      referenceDate: "2026-06-01",
    }),
  ].map((item) => ({ ...item, value: Number(item.value) }));

  return buildRoleCostMap({
    roles: [
      {
        id: "role-a",
        work_id: "client-1",
        subwork_id: "loc-1",
        name: "Soldador",
        base_salary: 1000,
      },
      {
        id: "role-a",
        work_id: "client-1",
        subwork_id: "loc-2",
        name: "Soldador",
        base_salary: 1000,
      },
    ],
    items,
    referenceDate: "2026-06-01",
  });
}

describe("DRE por sub-obra", () => {
  it("usa o custo da sub-obra de cada posição e consolida por obra", () => {
    const roleCostByRoleId = roleCostMap(30);
    expect(roleCostByRoleId.get(roleCostMapKey("role-a", "loc-1"))?.charges).toBe(200);
    expect(roleCostByRoleId.get(roleCostMapKey("role-a", "loc-2"))?.charges).toBe(300);

    const dre = buildDre({ works, subworks, employees, roleCostByRoleId });

    expect(dre.rows).toHaveLength(2);
    const locationOne = dre.rows.find((row) => row.subworkId === "loc-1");
    const locationTwo = dre.rows.find((row) => row.subworkId === "loc-2");
    expect(locationOne).toMatchObject({
      workName: "Obra A",
      subworkName: "Sub-obra 1",
      employees: 2,
      employeesWithoutRole: 0,
      monthlyCost: 2400,
    });
    expect(locationTwo).toMatchObject({
      workName: "Obra A",
      subworkName: "Sub-obra 2",
      employees: 1,
      employeesWithoutRole: 0,
      monthlyCost: 1300,
    });
    expect(dre.totals).toMatchObject({
      employees: 3,
      employeesWithoutRole: 0,
      monthlyCost: 3700,
    });
  });

  it("não calcula custo para posição em sub-obra sem configuração", () => {
    const roleCostByRoleId = roleCostMap(30);
    roleCostByRoleId.delete(roleCostMapKey("role-a", "loc-2"));

    const dre = buildDre({ works, subworks, employees, roleCostByRoleId });

    const locationTwo = dre.rows.find((row) => row.subworkId === "loc-2");
    expect(locationTwo).toMatchObject({
      employees: 1,
      employeesWithoutRole: 1,
      monthlyCost: 0,
    });
    expect(dre.totals.employeesWithoutRole).toBe(1);
    expect(dre.totals.monthlyCost).toBe(2400);
  });

  it("conta somente funcionários com vínculo na Estrutura Atual", () => {
    const roleCostByRoleId = roleCostMap(30);
    const dre = buildDre({
      works,
      subworks,
      employees: [
        {
          id: "emp-novo",
          name: "Funcionário novo",
          workforce_assignment: {
            workId: "work-1",
            subworkId: "loc-2",
            areaId: "area-nova",
            areaName: "Área nova",
            shiftName: "Turno novo",
            roleId: "role-a",
          },
        },
        { id: "emp-sem-vinculo", name: "Funcionário sem vínculo", workforce_assignment: null },
      ],
      roleCostByRoleId,
    });

    expect(dre.rows).toHaveLength(1);
    expect(dre.rows[0]).toMatchObject({
      subworkId: "loc-2",
      areaName: "Área nova",
      shiftName: "Turno novo",
      employees: 1,
      monthlyCost: 1300,
    });
    expect(dre.totals.employees).toBe(1);
  });
});
