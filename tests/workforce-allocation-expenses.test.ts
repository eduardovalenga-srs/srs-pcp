import { describe, expect, it } from "vitest";

import type {
  WorkforceAllocationExpenseValueType,
  WorkforceAllocationRoleBillingPriceRow,
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
} from "@/lib/types/database";
import {
  buildWorkforceAllocationExpenseDre,
  formatWorkforceExpenseAccountLabel,
  getSelectedRoleGroupNames,
  getWorkforceAllocationExpenseStatus,
  type WorkforceAllocationExpense,
} from "@/lib/workforce-allocation-expenses";

const REFERENCE_DATE = "2026-12-15";
const CREATED_AT = "2026-01-01T00:00:00Z";
const BASE_ROW = {
  created_at: CREATED_AT,
  updated_at: CREATED_AT,
  created_by: null,
  updated_by: null,
};

function work(id: string, name: string, active = true): WorkforceAllocationWorkRow {
  return { id, name, active, sort_order: 0, ...BASE_ROW };
}

function subwork(
  id: string,
  work_id: string,
  name: string,
  active = true,
): WorkforceAllocationSubworkRow {
  return { id, work_id, name, active, sort_order: 0, ...BASE_ROW };
}

function role(input: {
  id: string;
  work_id: string;
  subwork_id?: string | null;
  name?: string;
  level?: string;
  active?: boolean;
}): WorkforceAllocationRoleRow {
  return {
    id: input.id,
    work_id: input.work_id,
    subwork_id: input.subwork_id ?? null,
    name: input.name ?? "SERRALHEIRO",
    level: input.level ?? "I-A",
    description: null,
    base_salary: 3000,
    active: input.active ?? true,
    ...BASE_ROW,
  };
}

function price(input: {
  id: string;
  work_id: string;
  role_id: string;
  subwork_id: string;
  hourly_rate: number;
  valid_from?: string;
  valid_to?: string | null;
  active?: boolean;
}): WorkforceAllocationRoleBillingPriceRow {
  return {
    id: input.id,
    work_id: input.work_id,
    role_id: input.role_id,
    subwork_id: input.subwork_id,
    hourly_rate: input.hourly_rate,
    valid_from: input.valid_from ?? "2026-01-01",
    valid_to: input.valid_to ?? null,
    active: input.active ?? true,
    ...BASE_ROW,
  };
}

function expense(input: {
  id: string;
  name?: string;
  description?: string | null;
  value: number;
  value_type?: WorkforceAllocationExpenseValueType;
  active?: boolean;
  all_roles?: boolean;
  valid_from?: string;
  valid_to?: string | null;
  subwork_ids: string[];
  role_ids?: string[];
}): WorkforceAllocationExpense {
  return {
    id: input.id,
    name: input.name ?? "Aluguel máquina",
    description: input.description ?? "Corte de perfil",
    value_type: input.value_type ?? "FIXO",
    value: input.value,
    all_roles: input.all_roles ?? true,
    valid_from: input.valid_from ?? "2026-01-01",
    valid_to: input.valid_to ?? null,
    active: input.active ?? true,
    ...BASE_ROW,
    subwork_ids: input.subwork_ids,
    role_ids: input.role_ids ?? [],
  };
}

describe("despesas de rateio — rótulo e vigência", () => {
  it("deriva a conta contábil do nome e da descrição", () => {
    expect(
      formatWorkforceExpenseAccountLabel({
        name: "Energia elétrica",
        description: "Fábrica",
      }),
    ).toBe("Energia elétrica — Fábrica");
    expect(
      formatWorkforceExpenseAccountLabel({ name: "  Internet  ", description: "   " }),
    ).toBe("Internet");
    expect(
      formatWorkforceExpenseAccountLabel({ name: "Internet", description: null }),
    ).toBe("Internet");
  });

  it("classifica a vigência da despesa", () => {
    const base = { active: true, valid_from: "2026-01-01", valid_to: null };
    expect(getWorkforceAllocationExpenseStatus(base, REFERENCE_DATE)).toBe("ATIVO");
    expect(
      getWorkforceAllocationExpenseStatus({ ...base, active: false }, REFERENCE_DATE),
    ).toBe("INATIVO");
    expect(
      getWorkforceAllocationExpenseStatus(
        { ...base, valid_from: "2026-12-16" },
        REFERENCE_DATE,
      ),
    ).toBe("FUTURO");
    expect(
      getWorkforceAllocationExpenseStatus(
        { ...base, valid_to: "2026-12-14" },
        REFERENCE_DATE,
      ),
    ).toBe("EXPIRADO");
    expect(
      getWorkforceAllocationExpenseStatus(
        { ...base, valid_to: "2026-12-15" },
        REFERENCE_DATE,
      ),
    ).toBe("ATIVO");
  });

  it("ignora despesas inativas, futuras e expiradas no cálculo da DRE", () => {
    const workA = work("work-a", "Obra A");
    const result = buildWorkforceAllocationExpenseDre({
      expenses: [
        expense({ id: "e-inactive", value: 10, active: false, subwork_ids: ["sub-a"] }),
        expense({ id: "e-future", value: 10, valid_from: "2027-01-01", subwork_ids: ["sub-a"] }),
        expense({ id: "e-expired", value: 10, valid_to: "2026-12-14", subwork_ids: ["sub-a"] }),
        expense({ id: "e-valid", value: 10, subwork_ids: ["sub-a"] }),
      ],
      works: [workA],
      subworks: [subwork("sub-a", "work-a", "Sub A")],
      roles: [role({ id: "role-a", work_id: "work-a" })],
      billingPrices: [
        price({
          id: "price-a",
          work_id: "work-a",
          role_id: "role-a",
          subwork_id: "sub-a",
          hourly_rate: 100,
        }),
      ],
      employees: [
        {
          id: "emp-1",
          workforce_assignment: { workId: "work-a", subworkId: "sub-a", roleId: "role-a" },
        },
      ],
      hoursByWork: { "work-a": 160 },
      referenceDate: REFERENCE_DATE,
    });

    expect(result.totals.validExpenseCount).toBe(1);
    expect(result.expenses.map((item) => item.expenseId)).toEqual(["e-valid"]);
  });
});

describe("despesas de rateio — cálculo por faturamento projetado", () => {
  it("rateia um valor fixo proporcionalmente ao faturamento e distribui centavos residuais", () => {
    const works = [
      work("work-a", "Obra A"),
      work("work-b", "Obra B"),
      work("work-c", "Obra C"),
    ];
    const result = buildWorkforceAllocationExpenseDre({
      expenses: [
        expense({
          id: "e-fixed",
          name: "Rateio geral",
          value: 100,
          subwork_ids: works.map((item) => `sub-${item.id}`),
        }),
      ],
      works,
      subworks: works.map((item) => subwork(`sub-${item.id}`, item.id, `Sub ${item.name}`)),
      roles: works.map((item) => role({ id: `role-${item.id}`, work_id: item.id })),
      billingPrices: works.map((item) =>
        price({
          id: `price-${item.id}`,
          work_id: item.id,
          role_id: `role-${item.id}`,
          subwork_id: `sub-${item.id}`,
          hourly_rate: 100,
        }),
      ),
      employees: works.map((item) => ({
        id: `emp-${item.id}`,
        workforce_assignment: {
          workId: item.id,
          subworkId: `sub-${item.id}`,
          roleId: `role-${item.id}`,
        },
      })),
      hoursByWork: Object.fromEntries(works.map((item) => [item.id, 160])),
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows.map((row) => row.projectedRevenue)).toEqual([16000, 16000, 16000]);
    expect(result.rows.map((row) => row.amount)).toEqual([33.34, 33.33, 33.33]);
    expect(result.rows.map((row) => row.subworkName)).toEqual([
      "Sub Obra A",
      "Sub Obra B",
      "Sub Obra C",
    ]);
    expect(result.totals.calculatedAmount).toBe(100);
    expect(result.totals.unallocatedAmount).toBe(0);
    expect(result.expenses[0]?.status).toBe("CALCULADO");
    expect(result.expenses[0]?.accountLabel).toBe("Rateio geral — Corte de perfil");
    expect(result.expenses[0]?.subworkIds).toEqual(["sub-work-a", "sub-work-b", "sub-work-c"]);
    expect(result.expenses[0]?.subworkNames).toEqual([
      "Sub Obra A",
      "Sub Obra B",
      "Sub Obra C",
    ]);
  });

  it("trata percentual como aplicação sobre o faturamento por cargo lógico", () => {
    const workA = work("work-a", "Obra A");
    const result = buildWorkforceAllocationExpenseDre({
      expenses: [
        expense({
          id: "e-percent",
          name: "Comissão",
          value: 10,
          value_type: "PERCENTUAL",
          all_roles: false,
          subwork_ids: ["sub-a"],
          role_ids: ["role-ia"],
        }),
      ],
      works: [workA],
      subworks: [subwork("sub-a", "work-a", "Sub A")],
      roles: [
        role({ id: "role-ia", work_id: "work-a", level: "I-A" }),
        role({ id: "role-ib", work_id: "work-a", level: "I-B" }),
      ],
      // O preço fica no nível canônico I-A e vale para o cargo lógico inteiro.
      billingPrices: [
        price({
          id: "price-a",
          work_id: "work-a",
          role_id: "role-ia",
          subwork_id: "sub-a",
          hourly_rate: 100,
        }),
      ],
      employees: [
        {
          id: "emp-1",
          workforce_assignment: {
            workId: "work-a",
            subworkId: "sub-a",
            roleId: "role-ia",
          },
        },
        {
          id: "emp-2",
          workforce_assignment: {
            workId: "work-a",
            subworkId: "sub-a",
            roleId: "role-ib",
          },
        },
      ],
      hoursByWork: { "work-a": 160 },
      referenceDate: REFERENCE_DATE,
    });

    // Dois funcionários (níveis I-A e I-B) compõem um único destino de cargo.
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      workId: "work-a",
      workName: "Obra A",
      subworkId: "sub-a",
      subworkName: "Sub A",
      roleName: "SERRALHEIRO",
      roleLevel: "I-A, I-B",
      projectedRevenue: 32000,
      amount: 3200,
      status: "CALCULADO",
    });
  });

  it("expande “Todos os cargos” dinamicamente e sinaliza destinos sem base", () => {
    const result = buildWorkforceAllocationExpenseDre({
      expenses: [
        expense({
          id: "e-all",
          name: "Aluguel",
          value: 300,
          subwork_ids: ["sub-a", "sub-b", "sub-c"],
        }),
      ],
      works: [
        work("work-a", "Obra A"),
        work("work-b", "Obra B"),
        work("work-c", "Obra C"),
      ],
      subworks: [
        subwork("sub-a", "work-a", "Sub A"),
        subwork("sub-b", "work-b", "Sub B"),
        subwork("sub-c", "work-c", "Sub C"),
      ],
      roles: [
        role({ id: "role-a", work_id: "work-a", name: "SERRALHEIRO" }),
        role({ id: "role-b", work_id: "work-b", name: "PINTOR" }),
        role({ id: "role-c", work_id: "work-c", name: "SOLDADOR" }),
      ],
      billingPrices: [
        price({
          id: "price-a",
          work_id: "work-a",
          role_id: "role-a",
          subwork_id: "sub-a",
          hourly_rate: 100,
        }),
        price({
          id: "price-b",
          work_id: "work-b",
          role_id: "role-b",
          subwork_id: "sub-b",
          hourly_rate: 100,
        }),
      ],
      employees: [
        {
          id: "emp-a",
          workforce_assignment: { workId: "work-a", subworkId: "sub-a", roleId: "role-a" },
        },
        {
          id: "emp-b",
          workforce_assignment: { workId: "work-b", subworkId: "sub-b", roleId: "role-b" },
        },
      ],
      hoursByWork: { "work-a": 160, "work-b": 160, "work-c": 160 },
      referenceDate: REFERENCE_DATE,
    });

    const amountByWork = Object.fromEntries(
      result.rows.map((row) => [row.workId, { amount: row.amount, status: row.status }]),
    );
    expect(amountByWork).toEqual({
      "work-a": { amount: 150, status: "CALCULADO" },
      "work-b": { amount: 150, status: "CALCULADO" },
      "work-c": { amount: null, status: "SEM_PRECO_FATURAMENTO" },
    });
    expect(result.expenses[0]).toMatchObject({
      status: "PARCIAL",
      incomplete: true,
      calculatedTargetCount: 2,
      skippedTargetCount: 1,
      calculatedAmount: 300,
      unallocatedAmount: 0,
    });
  });

  it("sinaliza falta de funcionários e de base sem transformar destinos em zero", () => {
    const result = buildWorkforceAllocationExpenseDre({
      expenses: [
        expense({
          id: "e-no-employee",
          value: 200,
          all_roles: false,
          subwork_ids: ["sub-a"],
          role_ids: ["role-a"],
        }),
        expense({
          id: "e-no-price",
          name: "Sem preço",
          value: 500,
          all_roles: false,
          subwork_ids: ["sub-b"],
          role_ids: ["role-b"],
        }),
      ],
      works: [work("work-a", "Obra A"), work("work-b", "Obra B")],
      subworks: [subwork("sub-a", "work-a", "Sub A"), subwork("sub-b", "work-b", "Sub B")],
      roles: [
        role({ id: "role-a", work_id: "work-a" }),
        role({ id: "role-b", work_id: "work-b" }),
      ],
      billingPrices: [
        price({
          id: "price-a",
          work_id: "work-a",
          role_id: "role-a",
          subwork_id: "sub-a",
          hourly_rate: 100,
        }),
      ],
      employees: [],
      hoursByWork: { "work-a": 160, "work-b": 160 },
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows.map((row) => row.workId).sort()).toEqual(["work-a", "work-b"]);
    expect(result.rows.every((row) => row.amount === null)).toBe(true);
    expect(result.rows.find((row) => row.workId === "work-a")?.status).toBe(
      "SEM_FUNCIONARIOS",
    );
    expect(result.rows.find((row) => row.workId === "work-b")?.status).toBe(
      "SEM_PRECO_FATURAMENTO",
    );
    expect(result.totals.calculatedAmount).toBe(0);
    expect(result.totals.unallocatedAmount).toBe(700);
    expect(result.expenses.every((item) => item.status === "SEM_BASE")).toBe(true);
    expect(result.expenses.every((item) => item.incomplete)).toBe(true);
  });

  it("marca sem destinos elegíveis quando não há cargo ativo nas aplicações", () => {
    const result = buildWorkforceAllocationExpenseDre({
      expenses: [
        expense({
          id: "e-no-target",
          value: 400,
          subwork_ids: ["sub-a"],
        }),
      ],
      works: [work("work-a", "Obra A")],
      subworks: [subwork("sub-a", "work-a", "Sub A")],
      roles: [role({ id: "role-a", work_id: "work-a", active: false })],
      billingPrices: [],
      employees: [],
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows).toHaveLength(0);
    expect(result.expenses[0]).toMatchObject({
      status: "SEM_DESTINOS",
      incomplete: true,
      targetCount: 0,
      unallocatedAmount: 400,
    });
  });

  it("ignora obras, sub-obras, cargos e preços fora da vigência ou inativos", () => {
    const result = buildWorkforceAllocationExpenseDre({
      expenses: [
        expense({
          id: "e-active",
          value: 10,
          value_type: "PERCENTUAL",
          subwork_ids: ["sub-a", "sub-inactive", "sub-work-inactive"],
        }),
      ],
      works: [work("work-a", "Obra A"), work("work-inactive", "Obra Inativa", false)],
      subworks: [
        subwork("sub-a", "work-a", "Sub A"),
        subwork("sub-inactive", "work-a", "Sub inativa", false),
        subwork("sub-work-inactive", "work-inactive", "Sub obra inativa", true),
      ],
      roles: [
        role({ id: "role-a", work_id: "work-a" }),
        role({ id: "role-inactive", work_id: "work-a", name: "CARGO INATIVO", active: false }),
      ],
      billingPrices: [
        price({
          id: "price-expired",
          work_id: "work-a",
          role_id: "role-a",
          subwork_id: "sub-a",
          hourly_rate: 999,
          valid_to: "2026-12-14",
        }),
        price({
          id: "price-inactive",
          work_id: "work-a",
          role_id: "role-a",
          subwork_id: "sub-a",
          hourly_rate: 888,
          active: false,
        }),
        price({
          id: "price-in-sub-inactive",
          work_id: "work-a",
          role_id: "role-a",
          subwork_id: "sub-inactive",
          hourly_rate: 777,
        }),
        price({
          id: "price-valid",
          work_id: "work-a",
          role_id: "role-a",
          subwork_id: "sub-a",
          hourly_rate: 100,
          valid_from: "2026-12-01",
        }),
      ],
      employees: [
        {
          id: "emp-valid",
          workforce_assignment: { workId: "work-a", subworkId: "sub-a", roleId: "role-a" },
        },
        {
          id: "emp-inactive-subwork",
          workforce_assignment: {
            workId: "work-a",
            subworkId: "sub-inactive",
            roleId: "role-a",
          },
        },
        {
          id: "emp-inactive-role",
          workforce_assignment: {
            workId: "work-a",
            subworkId: "sub-a",
            roleId: "role-inactive",
          },
        },
      ],
      hoursByWork: { "work-a": 160 },
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      workId: "work-a",
      subworkId: "sub-a",
      projectedRevenue: 16000,
      amount: 1600,
      status: "CALCULADO",
    });
  });

  it("limita o rateio às sub-obras selecionadas mesmo dentro da mesma obra", () => {
    const result = buildWorkforceAllocationExpenseDre({
      expenses: [
        expense({
          id: "e-sub-a",
          value: 100,
          subwork_ids: ["sub-a"],
        }),
      ],
      works: [work("work-a", "Obra A")],
      subworks: [
        subwork("sub-a", "work-a", "Sub A"),
        subwork("sub-b", "work-a", "Sub B"),
      ],
      roles: [role({ id: "role-a", work_id: "work-a" })],
      billingPrices: [
        price({
          id: "price-a",
          work_id: "work-a",
          role_id: "role-a",
          subwork_id: "sub-a",
          hourly_rate: 100,
        }),
        price({
          id: "price-b",
          work_id: "work-a",
          role_id: "role-a",
          subwork_id: "sub-b",
          hourly_rate: 200,
        }),
      ],
      employees: [
        {
          id: "emp-a",
          workforce_assignment: { workId: "work-a", subworkId: "sub-a", roleId: "role-a" },
        },
        {
          id: "emp-b",
          workforce_assignment: { workId: "work-a", subworkId: "sub-b", roleId: "role-a" },
        },
      ],
      hoursByWork: { "work-a": 160 },
      referenceDate: REFERENCE_DATE,
    });

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      workId: "work-a",
      subworkId: "sub-a",
      subworkName: "Sub A",
      projectedRevenue: 16000,
      amount: 100,
      status: "CALCULADO",
    });
    expect(result.expenses[0]).toMatchObject({
      status: "CALCULADO",
      targetCount: 1,
      calculatedTargetCount: 1,
      calculatedAmount: 100,
      unallocatedAmount: 0,
    });
  });

  it("considera cargos compatíveis com cada sub-obra selecionada", () => {
    const result = buildWorkforceAllocationExpenseDre({
      expenses: [
        expense({
          id: "e-roles",
          value: 300,
          all_roles: false,
          subwork_ids: ["sub-a", "sub-b"],
          role_ids: ["role-global", "role-sub-b"],
        }),
      ],
      works: [work("work-a", "Obra A")],
      subworks: [
        subwork("sub-a", "work-a", "Sub A"),
        subwork("sub-b", "work-a", "Sub B"),
      ],
      roles: [
        role({ id: "role-global", work_id: "work-a", name: "SERRALHEIRO" }),
        role({
          id: "role-sub-b",
          work_id: "work-a",
          subwork_id: "sub-b",
          name: "PINTOR",
        }),
      ],
      billingPrices: [
        price({
          id: "price-global-a",
          work_id: "work-a",
          role_id: "role-global",
          subwork_id: "sub-a",
          hourly_rate: 100,
        }),
        price({
          id: "price-global-b",
          work_id: "work-a",
          role_id: "role-global",
          subwork_id: "sub-b",
          hourly_rate: 100,
        }),
        price({
          id: "price-painter-b",
          work_id: "work-a",
          role_id: "role-sub-b",
          subwork_id: "sub-b",
          hourly_rate: 100,
        }),
      ],
      employees: [
        {
          id: "emp-global",
          workforce_assignment: {
            workId: "work-a",
            subworkId: "sub-a",
            roleId: "role-global",
          },
        },
        {
          id: "emp-painter",
          workforce_assignment: {
            workId: "work-a",
            subworkId: "sub-b",
            roleId: "role-sub-b",
          },
        },
      ],
      hoursByWork: { "work-a": 160 },
      referenceDate: REFERENCE_DATE,
    });

    expect(
      result.rows.map((row) => `${row.subworkId}:${row.roleName}:${row.projectedRevenue}`),
    ).toEqual([
      "sub-a:SERRALHEIRO:16000",
      "sub-b:PINTOR:16000",
      "sub-b:SERRALHEIRO:0",
    ]);
  });
});

describe("despesas de rateio — rótulos de seleção", () => {
  it("lista os cargos lógicos selecionados sem repetir níveis", () => {
    const roles = [
      role({ id: "r1", work_id: "w1", name: "SERRALHEIRO", level: "I-A" }),
      role({ id: "r2", work_id: "w1", name: "serralheiro", level: "I-B" }),
      role({ id: "r3", work_id: "w1", name: "PINTOR", level: "I-A" }),
    ];
    expect(
      getSelectedRoleGroupNames({
        allRoles: true,
        roleIds: [],
        roles,
      }),
    ).toEqual(["Todos os cargos"]);
    expect(
      getSelectedRoleGroupNames({
        allRoles: false,
        roleIds: ["r1", "r2"],
        roles,
      }),
    ).toEqual(["SERRALHEIRO"]);
  });
});
