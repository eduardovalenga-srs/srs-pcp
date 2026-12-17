import { describe, expect, it } from "vitest";

import type {
  WorkforceAllocationBenefitAssignmentRow,
  WorkforceBenefitTableRow,
  WorkforceAllocationTaxAssignmentRow,
  WorkforceTaxTableItemRow,
  WorkforceTaxTableRow,
} from "@/lib/types/database";
import {
  buildRoleCostMap,
  roleCostMapKey,
  resolveEffectiveBenefitTableItems,
  resolveEffectiveTaxTableItems,
  sumActiveTaxTableRates,
  sumBenefitTableValues,
} from "@/lib/workforce-costs";

const table: WorkforceTaxTableRow = {
  id: "table-shared",
  table_kind: "ENCARGOS",
  name: "Encargos padrão",
  description: null,
  active: true,
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
  created_by: null,
  updated_by: null,
};

function taxItem(
  id: string,
  code: string,
  value: number,
  options: Partial<WorkforceTaxTableItemRow> = {},
): WorkforceTaxTableItemRow {
  return {
    id,
    tax_table_id: table.id,
    code,
    name: code,
    description: null,
    value_type: "PERCENTUAL",
    value,
    base_groups: [],
    calc_group: null,
    valid_from: "2026-01-01",
    valid_to: null,
    active: true,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
    created_by: null,
    updated_by: null,
    ...options,
  };
}

function assignment(
  id: string,
  workId: string,
  subworkId: string,
  validFrom: string,
  validTo: string | null = null,
): WorkforceAllocationTaxAssignmentRow {
  return {
    id,
    work_id: workId,
    subwork_id: subworkId,
    tax_table_id: table.id,
    valid_from: validFrom,
    valid_to: validTo,
    updated_at: "2026-01-01",
    updated_by: null,
  };
}

describe("tabelas tributárias reutilizáveis", () => {
  it("aplica a tabela compartilhada às sub-obras dos níveis e respeita vigência", () => {
    const items = resolveEffectiveTaxTableItems({
      tables: [table],
      assignments: [
        assignment("assignment-a", "client-a", "location-a", "2026-01-01"),
        assignment("assignment-b", "client-b", "location-b", "2026-01-01"),
      ],
      items: [
        taxItem("tax-cpp", "CPP", 20, { calc_group: "CONTRIBUICAO_PATRONAL" }),
        taxItem("tax-provision", "PROV", 10, { calc_group: "PROVISOES_13_FERIAS" }),
        taxItem("tax-compound", "INSS_PROV", 100, {
          base_groups: ["PROVISOES_13_FERIAS", "CONTRIBUICAO_PATRONAL"],
        }),
        taxItem("future", "FUTURO", 99, { valid_from: "2027-01-01" }),
        taxItem("disabled", "INATIVO", 99, { active: false }),
      ],
      referenceDate: "2026-06-01",
    });

    expect(items).toHaveLength(6);
    const costByRole = buildRoleCostMap({
      roles: [
        {
          id: "role-a",
          work_id: "client-a",
          subwork_id: "location-a",
          name: "Soldador — Júnior",
          base_salary: 1000,
        },
        {
          id: "role-b",
          work_id: "client-b",
          subwork_id: "location-b",
          name: "Soldador — Sênior",
          base_salary: 2000,
        },
      ],
      items: items.map((item) => ({ ...item, value: Number(item.value) })),
      referenceDate: "2026-06-01",
    });

    expect(costByRole.get(roleCostMapKey("role-a", "location-a"))?.charges).toBe(320);
    expect(costByRole.get(roleCostMapKey("role-a", "location-a"))?.monthlyTotal).toBe(1320);
    expect(costByRole.get(roleCostMapKey("role-b", "location-b"))?.charges).toBe(640);
    expect(costByRole.get(roleCostMapKey("role-b", "location-b"))?.monthlyTotal).toBe(2640);
  });

  it("não aplica uma tabela fora de sua vigência ou inativa", () => {
    const inactiveTable = { ...table, id: "inactive-table", active: false };
    const items = resolveEffectiveTaxTableItems({
      tables: [inactiveTable],
      assignments: [assignment("assignment-c", "client-c", "location-c", "2026-01-01")],
      items: [taxItem("tax", "FGTS", 8)],
      referenceDate: "2026-06-01",
    });

    expect(items).toEqual([]);
  });

  it("aplica a tabela somente à sub-obra explicitamente vinculada", () => {
    const items = resolveEffectiveTaxTableItems({
      tables: [table],
      assignments: [assignment("current", "client-a", "location-a", "2026-01-01")],
      items: [taxItem("tax", "FGTS", 8)],
      referenceDate: "2026-06-01",
    });

    expect(items.map((item) => item.subwork_id)).toEqual(["location-a"]);
  });

  it("não calcula custo quando a sub-obra não tem tabela configurada", () => {
    const costByRole = buildRoleCostMap({
      roles: [
        {
          id: "role-a",
          work_id: "client-a",
          subwork_id: "location-without-table",
          name: "Soldador — Júnior",
          base_salary: 1000,
        },
      ],
      items: [],
      referenceDate: "2026-06-01",
    });

    const cost = costByRole.get(roleCostMapKey("role-a", "location-without-table"));
    expect(cost?.configured).toBe(true);
    expect(cost?.charges).toBe(0);
    expect(cost?.monthlyTotal).toBe(1000);
  });

  it("aplica valores fixos da tabela de benefícios ao custo mensal da sub-obra", () => {
    const benefitTable: WorkforceBenefitTableRow = {
      id: "benefits-location-a",
      code: "AUTO-000001",
      name: "Benefícios sub-obra A",
      description: null,
      vale_alimentacao: 500,
      vale_refeicao: 300,
      vale_transporte: 150,
      plano_saude: 800,
      seguro_vida: 50,
      bonificacao: 100,
      outros_beneficios: 75,
      active: true,
      created_at: "2026-01-01",
      updated_at: "2026-01-01",
      created_by: null,
      updated_by: null,
    };
    const benefitAssignment: WorkforceAllocationBenefitAssignmentRow = {
      id: "benefit-assignment",
      work_id: "client-a",
      subwork_id: "location-a",
      benefit_table_id: benefitTable.id,
      valid_from: "2026-01-01",
      valid_to: null,
      updated_at: "2026-01-01",
      updated_by: null,
    };
    const benefits = resolveEffectiveBenefitTableItems({
      tables: [benefitTable],
      assignments: [benefitAssignment],
      referenceDate: "2026-06-01",
    });
    const costByRole = buildRoleCostMap({
      roles: [
        {
          id: "role-a",
          work_id: "client-a",
          subwork_id: "location-a",
          name: "Soldador — Pleno",
          base_salary: 3000,
        },
      ],
      items: benefits.map((item) => ({ ...item, value: Number(item.value) })),
      referenceDate: "2026-06-01",
    });

    expect(costByRole.get(roleCostMapKey("role-a", "location-a"))?.benefits).toBe(1975);
    expect(costByRole.get(roleCostMapKey("role-a", "location-a"))?.monthlyTotal).toBe(4975);
  });

  it("calcula o mesmo nível global com a tabela vigente de cada sub-obra", () => {
    const taxItems = [
      { workId: "client-a", subworkId: "location-a", rate: 20 },
      { workId: "client-b", subworkId: "location-b", rate: 30 },
    ].map(({ workId, subworkId, rate }) => ({
      id: `tax-${subworkId}`,
      work_id: workId,
      subwork_id: subworkId,
      role_id: null,
      category: "TRIBUTO" as const,
      code: "CPP",
      name: "INSS Patronal",
      description: null,
      value_type: "PERCENTUAL" as const,
      value: rate,
      base_groups: [],
      calc_group: null,
      valid_from: "2026-01-01",
      valid_to: null,
      active: true,
    }));
    const costByRole = buildRoleCostMap({
      roles: [
        {
          id: "shared-role-level",
          work_id: "client-a",
          subwork_id: "location-a",
          name: "Soldador — I",
          base_salary: 1000,
        },
        {
          id: "shared-role-level",
          work_id: "client-b",
          subwork_id: "location-b",
          name: "Soldador — I",
          base_salary: 1000,
        },
      ],
      items: taxItems,
      referenceDate: "2026-06-01",
    });

    expect(costByRole.get(roleCostMapKey("shared-role-level", "location-a"))?.charges).toBe(200);
    expect(costByRole.get(roleCostMapKey("shared-role-level", "location-b"))?.charges).toBe(300);
  });
});

describe("totais das tabelas de tributos e benefícios", () => {
  it("soma apenas as alíquotas ativas da tabela tributária", () => {
    expect(
      sumActiveTaxTableRates([
        taxItem("tax-cpp", "CPP", 20),
        taxItem("tax-fgts", "FGTS", 8),
        taxItem("tax-terceiros", "TERCEIROS", 5.8, { active: false }),
        taxItem("tax-abono", "ABONO_FINAL_ANO", 200, { value_type: "FIXO" }),
      ]),
    ).toBe(28);
    expect(sumActiveTaxTableRates([])).toBe(0);
  });

  it("soma todos os valores mensais da tabela de benefícios", () => {
    const benefitTable: WorkforceBenefitTableRow = {
      id: "benefits-total",
      code: "AUTO-000002",
      name: "Benefícios padrão",
      description: null,
      vale_alimentacao: 500,
      vale_refeicao: 300,
      vale_transporte: 150,
      plano_saude: 800,
      seguro_vida: 50,
      bonificacao: 100,
      outros_beneficios: 75,
      active: true,
      created_at: "2026-01-01",
      updated_at: "2026-01-01",
      created_by: null,
      updated_by: null,
    };

    expect(sumBenefitTableValues(benefitTable)).toBe(1975);
    expect(
      sumBenefitTableValues({
        ...benefitTable,
        vale_alimentacao: "",
        outros_beneficios: "",
      }),
    ).toBe(1400);
  });
});
