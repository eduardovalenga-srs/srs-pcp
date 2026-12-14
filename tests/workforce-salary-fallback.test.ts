import { describe, expect, it } from "vitest";

import type { WorkforceAllocationRoleRow } from "@/lib/types/database";
import {
  resolveWorkforceSalaryFallback,
  withWorkforceSalaryFallbacks,
} from "@/lib/workforce-salary-fallback";

const referenceDate = "2026-12-14";

function role(input: Partial<WorkforceAllocationRoleRow> & Pick<WorkforceAllocationRoleRow, "id" | "level" | "name">): WorkforceAllocationRoleRow {
  return {
    id: input.id,
    work_id: input.work_id ?? "work-1",
    subwork_id: input.subwork_id ?? null,
    name: input.name,
    level: input.level,
    description: null,
    base_salary: input.base_salary ?? 0,
    active: input.active ?? true,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    created_by: null,
    updated_by: null,
  };
}

describe("workforce salary fallback", () => {
  const roles = [
    role({ id: "base", level: "I-A", name: "Soldador", base_salary: 2800 }),
    role({ id: "assigned", level: "II-B", name: "soldador", base_salary: 3500 }),
    role({ id: "other-base", level: "I-A", name: "Eletricista", base_salary: 3100 }),
  ];

  it("uses the I-A salary of the employee's assigned role only when imported amount is zero", () => {
    expect(
      resolveWorkforceSalaryFallback({
        amount: 0,
        basis: "MENSAL",
        effectiveDate: null,
        referenceDate,
        roleId: "assigned",
        roles,
      }),
    ).toEqual({
      amount: 2800,
      fallbackRoleName: "Soldador",
      fallbackUnavailable: false,
    });

    expect(
      resolveWorkforceSalaryFallback({
        amount: 1900,
        basis: "MENSAL",
        effectiveDate: null,
        referenceDate,
        roleId: "assigned",
        roles,
      }),
    ).toEqual({
      amount: 1900,
      fallbackRoleName: null,
      fallbackUnavailable: false,
    });
  });

  it("does not use a future, missing, or zero I-A salary", () => {
    const common = {
      amount: 0,
      basis: "MENSAL",
      referenceDate,
      roleId: "assigned",
      roles,
    };
    expect(
      resolveWorkforceSalaryFallback({
        ...common,
        effectiveDate: "2027-01-01",
      }),
    ).toEqual({
      amount: 0,
      fallbackRoleName: null,
      fallbackUnavailable: false,
    });
    expect(
      resolveWorkforceSalaryFallback({
        ...common,
        effectiveDate: null,
        roleId: null,
      }),
    ).toEqual({
      amount: 0,
      fallbackRoleName: null,
      fallbackUnavailable: true,
    });
    expect(
      resolveWorkforceSalaryFallback({
        ...common,
        effectiveDate: null,
        roles: [role({ id: "assigned", level: "II-B", name: "Soldador" })],
      }),
    ).toEqual({
      amount: 0,
      fallbackRoleName: null,
      fallbackUnavailable: true,
    });
  });

  it("applies the fallback to display/export rows without mutating the source array", () => {
    const imported = [
      {
        employee_id: "employee-1",
        amount: 0,
        basis: "MENSAL",
        effective_date: null,
      },
    ];
    const result = withWorkforceSalaryFallbacks(
      imported,
      [{ employeeId: "employee-1", roleId: "assigned" }],
      roles,
      referenceDate,
    );

    expect(result[0]).toMatchObject({
      amount: 2800,
      fallbackRoleName: "Soldador",
    });
    expect(imported[0]?.amount).toBe(0);
  });
});
