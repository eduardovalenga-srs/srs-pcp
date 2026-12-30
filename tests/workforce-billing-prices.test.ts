import { describe, expect, it } from "vitest";

import type { WorkforceAllocationRoleBillingPriceRow } from "@/lib/types/database";
import {
  buildWorkforceRoleSubworkCostSuggestions,
  calculateProjectedMonthlyBilling,
  calculateSuggestedWorkforceBillingRate,
  calculateWorkforceHourlySalesScenarios,
  countAllocatedEmployeesForWorkforceRoleGroup,
  DEFAULT_WORKFORCE_BILLING_MARKUP_PERCENT,
  getWorkforceBillingPriceStatus,
  resolveEffectiveWorkforceBillingPrice,
} from "@/lib/workforce-billing-prices";
import { saveWorkforceRoleBillingPriceSchema } from "@/lib/validators/workforce-allocation.schema";

const WORK_ID = "11111111-1111-4111-8111-111111111111";
const ROLE_A = "22222222-2222-4222-8222-222222222222";
const ROLE_B = "33333333-3333-4333-8333-333333333333";
const SUBWORK_A = "44444444-4444-4444-8444-444444444444";
const SUBWORK_B = "55555555-5555-4555-8555-555555555555";

function price(
  overrides: Partial<WorkforceAllocationRoleBillingPriceRow> & { id: string },
): WorkforceAllocationRoleBillingPriceRow {
  return {
    work_id: WORK_ID,
    role_id: ROLE_A,
    subwork_id: SUBWORK_A,
    hourly_rate: 100,
    valid_from: "2026-01-01",
    valid_to: null,
    active: true,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    created_by: null,
    updated_by: null,
    ...overrides,
  };
}

describe("preço de faturamento por hora", () => {
  it("sugere o preço-hora com acréscimo de 11,11% sobre o custo por padrão", () => {
    expect(DEFAULT_WORKFORCE_BILLING_MARKUP_PERCENT).toBe(11.11);
    expect(calculateSuggestedWorkforceBillingRate(10)).toBe(11.11);
    expect(calculateSuggestedWorkforceBillingRate(0)).toBe(0);
    expect(calculateSuggestedWorkforceBillingRate(-1)).toBeNull();
    expect(calculateSuggestedWorkforceBillingRate(Number.NaN)).toBeNull();
  });

  it("aceita markup configurável sem mudar a regra de acréscimo sobre o custo", () => {
    expect(calculateSuggestedWorkforceBillingRate(10, 0)).toBe(10);
    expect(calculateSuggestedWorkforceBillingRate(10, 20)).toBe(12);
    expect(calculateSuggestedWorkforceBillingRate(13.5465, 12.5)).toBe(15.24);
    expect(calculateSuggestedWorkforceBillingRate(10, -1)).toBeNull();
    expect(calculateSuggestedWorkforceBillingRate(10, Number.NaN)).toBeNull();
  });

  it("projeta custo e venda nos cenários de 160 e 180 horas", () => {
    const scenarios = calculateWorkforceHourlySalesScenarios(1600, 11.11);
    expect(scenarios).toEqual({
      hours160: { costPerHour: 10, suggestedRate: 11.11 },
      hours180: { costPerHour: 8.89, suggestedRate: 9.88 },
    });
    expect(calculateWorkforceHourlySalesScenarios(1600, 0)).toEqual({
      hours160: { costPerHour: 10, suggestedRate: 10 },
      hours180: { costPerHour: 8.89, suggestedRate: 8.89 },
    });
    expect(calculateWorkforceHourlySalesScenarios(-1, 11.11)).toBeNull();
    expect(calculateWorkforceHourlySalesScenarios(Number.NaN, 11.11)).toBeNull();
  });

  it("expõe a composição do custo mensal usada na sugestão", () => {
    const stamp = {
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      created_by: null,
      updated_by: null,
    };
    const suggestions = buildWorkforceRoleSubworkCostSuggestions({
      roles: [
        {
          id: ROLE_A,
          work_id: WORK_ID,
          subwork_id: null,
          name: "Serralheiro",
          level: "I-A",
          description: null,
          base_salary: 1000,
          active: true,
          ...stamp,
        },
      ],
      subworks: [
        {
          id: SUBWORK_A,
          work_id: WORK_ID,
          name: "Sub-obra A",
          active: true,
          sort_order: 0,
          ...stamp,
        },
      ],
      items: [
        {
          id: "charge-1",
          work_id: WORK_ID,
          subwork_id: SUBWORK_A,
          role_id: null,
          category: "TRIBUTO",
          code: "ENCARGO",
          name: "Encargo",
          description: null,
          value_type: "PERCENTUAL",
          value: 10,
          base_groups: [],
          calc_group: null,
          valid_from: "2026-01-01",
          valid_to: null,
          active: true,
        },
        {
          id: "benefit-1",
          work_id: WORK_ID,
          subwork_id: SUBWORK_A,
          role_id: null,
          category: "BENEFICIO",
          code: "BENEFICIO",
          name: "Benefício",
          description: null,
          value_type: "FIXO",
          value: 200,
          base_groups: [],
          calc_group: null,
          valid_from: "2026-01-01",
          valid_to: null,
          active: true,
        },
      ],
      hoursByWork: { [WORK_ID]: 160 },
      epis: [],
      roleEpis: [],
    });

    const suggestion = suggestions.get(`${ROLE_A}::${SUBWORK_A}`);
    expect(suggestion).toMatchObject({
      baseSalary: 1000,
      charges: 100,
      benefits: 200,
      otherExpenses: 0,
      epiCost: 0,
      rateioCost: 0,
      monthlyCost: 1300,
      hourlyCost: 8.13,
      hoursPerMonth: 160,
      rateioDataAvailable: false,
    });
  });

  it("soma o rateio por nível/sub-obra ao custo mensal e à sugestão", () => {
    const stamp = {
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      created_by: null,
      updated_by: null,
    };
    const suggestions = buildWorkforceRoleSubworkCostSuggestions({
      roles: [
        {
          id: ROLE_A,
          work_id: WORK_ID,
          subwork_id: null,
          name: "Serralheiro",
          level: "I-A",
          description: null,
          base_salary: 1000,
          active: true,
          ...stamp,
        },
      ],
      subworks: [
        {
          id: SUBWORK_A,
          work_id: WORK_ID,
          name: "Sub-obra A",
          active: true,
          sort_order: 0,
          ...stamp,
        },
      ],
      items: [],
      hoursByWork: { [WORK_ID]: 160 },
      epis: [],
      roleEpis: [],
      rateioByRoleSubwork: new Map([[`${ROLE_A}::${SUBWORK_A}`, 300]]),
      rateioDataAvailable: true,
    });

    const suggestion = suggestions.get(`${ROLE_A}::${SUBWORK_A}`);
    expect(suggestion).toMatchObject({
      baseSalary: 1000,
      rateioCost: 300,
      monthlyCost: 1300,
      hourlyCost: 8.13,
      rateioDataAvailable: true,
    });
  });

  it("classifica o status pela vigência e pelo ativo", () => {
    expect(
      getWorkforceBillingPriceStatus(
        { active: true, valid_from: "2026-01-01", valid_to: "2026-12-31" },
        "2026-06-01",
      ),
    ).toBe("VIGENTE");
    expect(
      getWorkforceBillingPriceStatus(
        { active: true, valid_from: "2026-07-01", valid_to: null },
        "2026-06-01",
      ),
    ).toBe("FUTURO");
    expect(
      getWorkforceBillingPriceStatus(
        { active: true, valid_from: "2025-01-01", valid_to: "2025-12-31" },
        "2026-06-01",
      ),
    ).toBe("EXPIRADO");
    expect(
      getWorkforceBillingPriceStatus(
        { active: false, valid_from: "2026-01-01", valid_to: null },
        "2026-06-01",
      ),
    ).toBe("INATIVO");
  });

  it("resolve o preço vigente do cargo lógico em uma sub-obra", () => {
    const prices = [
      price({ id: "expired", valid_from: "2025-01-01", valid_to: "2025-12-31" }),
      price({ id: "current", valid_from: "2026-01-01", valid_to: null, hourly_rate: 120 }),
      price({ id: "future", valid_from: "2027-01-01", valid_to: null }),
      price({ id: "inactive", valid_from: "2026-02-01", valid_to: null, active: false }),
      price({ id: "other-subwork", subwork_id: SUBWORK_B, valid_from: "2026-01-01" }),
    ];

    const resolved = resolveEffectiveWorkforceBillingPrice({
      roleIds: [ROLE_A, ROLE_B],
      subworkId: SUBWORK_A,
      prices,
      referenceDate: "2026-06-01",
    });
    expect(resolved?.id).toBe("current");
    expect(resolved?.hourly_rate).toBe(120);

    expect(
      resolveEffectiveWorkforceBillingPrice({
        roleIds: [ROLE_B],
        subworkId: SUBWORK_A,
        prices,
        referenceDate: "2026-06-01",
      }),
    ).toBeNull();
  });

  it("conta funcionários alocados em qualquer nível do cargo e sem duplicar", () => {
    const assignments = [
      { employeeId: "emp-1", roleId: ROLE_A, subworkId: SUBWORK_A },
      { employeeId: "emp-2", roleId: ROLE_B, subworkId: SUBWORK_A },
      { employeeId: "emp-1", roleId: ROLE_B, subworkId: SUBWORK_A },
      { employeeId: "emp-3", roleId: ROLE_A, subworkId: SUBWORK_B },
      { employeeId: "emp-4", roleId: null, subworkId: SUBWORK_A },
    ];
    expect(
      countAllocatedEmployeesForWorkforceRoleGroup({
        roleIds: [ROLE_A, ROLE_B],
        subworkId: SUBWORK_A,
        assignments,
      }),
    ).toBe(2);
  });

  it("projeta faturamento mensal por preço/hora, horas e funcionários", () => {
    expect(
      calculateProjectedMonthlyBilling({
        hourlyRate: 123.45,
        hoursPerMonth: 160,
        employeeCount: 2,
      }),
    ).toBe(39_504);
    expect(
      calculateProjectedMonthlyBilling({
        hourlyRate: "100",
        hoursPerMonth: 0,
        employeeCount: 2,
      }),
    ).toBe(0);
    expect(
      calculateProjectedMonthlyBilling({
        hourlyRate: 0,
        hoursPerMonth: 160,
        employeeCount: 2,
      }),
    ).toBe(0);
  });

  it("valida o formulário de preço de faturamento", () => {
    const valid = saveWorkforceRoleBillingPriceSchema.safeParse({
      id: null,
      roleId: ROLE_A,
      subworkId: SUBWORK_A,
      hourlyRate: "123,45",
      validFrom: "2026-01-01",
      validTo: null,
      active: true,
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.hourlyRate).toBe(123.45);
    }

    expect(
      saveWorkforceRoleBillingPriceSchema.safeParse({
        roleId: ROLE_A,
        subworkId: SUBWORK_A,
        hourlyRate: "10",
        validFrom: "2026-02-01",
        validTo: "2026-01-31",
      }).success,
    ).toBe(false);

    expect(
      saveWorkforceRoleBillingPriceSchema.safeParse({
        roleId: ROLE_A,
        subworkId: SUBWORK_A,
        hourlyRate: "-1",
        validFrom: "2026-01-01",
      }).success,
    ).toBe(false);

    expect(
      saveWorkforceRoleBillingPriceSchema.safeParse({
        roleId: "invalid-id",
        subworkId: SUBWORK_A,
        hourlyRate: "10",
        validFrom: "2026-01-01",
      }).success,
    ).toBe(false);
  });
});
