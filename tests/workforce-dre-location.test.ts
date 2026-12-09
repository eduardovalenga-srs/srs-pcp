import { describe, expect, it } from "vitest";

import {
  buildDre,
  buildRoleCostMap,
  resolveEffectiveTaxTableItems,
  roleCostMapKey,
} from "@/lib/workforce-costs";
import type {
  WorkforceTaxTableAssignmentRow,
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
  locationId: string,
  rate: number,
): WorkforceTaxTableAssignmentRow {
  return {
    id: `assignment-${locationId}`,
    client_id: "client-1",
    location_id: locationId,
    tax_table_id: rate === 20 ? table.id : "table-2",
    valid_from: "2026-01-01",
    valid_to: null,
    updated_at: "2026-01-01",
    updated_by: null,
  };
}

const nodes = [
  { id: "client-1", parent_id: null, node_type: "CLIENT" as const, active: true, name: "Obra A" },
  { id: "loc-1", parent_id: "client-1", node_type: "LOCATION" as const, active: true, name: "Sub-obra 1" },
  { id: "loc-2", parent_id: "client-1", node_type: "LOCATION" as const, active: true, name: "Sub-obra 2" },
  { id: "shift-1", parent_id: "loc-1", node_type: "SHIFT" as const, active: true, name: "Turno A" },
  { id: "area-1", parent_id: "shift-1", node_type: "AREA" as const, active: true, name: "Área A" },
  { id: "pos-1", parent_id: "area-1", node_type: "POSITION" as const, active: true, role_id: "role-a", name: "Posição 1" },
  { id: "pos-2", parent_id: "area-1", node_type: "POSITION" as const, active: true, role_id: "role-a", name: "Posição 2" },
  { id: "pos-3", parent_id: "loc-2", node_type: "POSITION" as const, active: true, role_id: "role-a", name: "Posição 3" },
];

const employees = [
  { id: "emp-1", name: "Funcionário 1", allocation_position_id: "pos-1" },
  { id: "emp-2", name: "Funcionário 2", allocation_position_id: "pos-2" },
  { id: "emp-3", name: "Funcionário 3", allocation_position_id: "pos-3" },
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
        client_id: "client-1",
        location_id: "loc-1",
        name: "Soldador",
        base_salary: 1000,
      },
      {
        id: "role-a",
        client_id: "client-1",
        location_id: "loc-2",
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

    const dre = buildDre({ nodes, employees, roleCostByRoleId });

    expect(dre.rows).toHaveLength(2);
    const locationOne = dre.rows.find((row) => row.locationId === "loc-1");
    const locationTwo = dre.rows.find((row) => row.locationId === "loc-2");
    expect(locationOne).toMatchObject({
      clientName: "Obra A",
      locationName: "Sub-obra 1",
      employees: 2,
      employeesWithoutRole: 0,
      monthlyCost: 2400,
    });
    expect(locationTwo).toMatchObject({
      clientName: "Obra A",
      locationName: "Sub-obra 2",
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

    const dre = buildDre({ nodes, employees, roleCostByRoleId });

    const locationTwo = dre.rows.find((row) => row.locationId === "loc-2");
    expect(locationTwo).toMatchObject({
      employees: 1,
      employeesWithoutRole: 1,
      monthlyCost: 0,
    });
    expect(dre.totals.employeesWithoutRole).toBe(1);
    expect(dre.totals.monthlyCost).toBe(2400);
  });

  it("lê o vínculo da nova estrutura sem duplicar quem ainda tem posição antiga", () => {
    const roleCostByRoleId = roleCostMap(30);
    const dre = buildDre({
      nodes,
      employees: [
        {
          id: "emp-novo",
          name: "Funcionário novo",
          allocation_position_id: null,
          workforce_assignment: {
            clientId: "client-1",
            locationId: "loc-2",
            areaId: "area-nova",
            areaName: "Área nova",
            shiftName: "Turno novo",
            roleId: "role-a",
          },
        },
        {
          id: "emp-transitorio",
          name: "Funcionário em transição",
          allocation_position_id: "pos-1",
          workforce_assignment: {
            clientId: "client-1",
            locationId: "loc-2",
            areaId: "area-nova",
            areaName: "Área nova",
            shiftName: "Turno novo",
            roleId: "role-a",
          },
        },
      ],
      roleCostByRoleId,
    });

    expect(dre.rows).toHaveLength(1);
    expect(dre.rows[0]).toMatchObject({
      locationId: "loc-2",
      areaName: "Área nova",
      shiftName: "Turno novo",
      employees: 2,
      monthlyCost: 2600,
    });
    expect(dre.totals.employees).toBe(2);
  });
});
