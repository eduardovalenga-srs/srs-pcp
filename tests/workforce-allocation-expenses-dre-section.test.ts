import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { WorkforceAllocationExpensesDreSection } from "@/components/gerencial/WorkforceAllocationExpensesDreSection";
import type { WorkforceAllocationExpenseDreResult } from "@/lib/workforce-allocation-expenses";

const result: WorkforceAllocationExpenseDreResult = {
  referenceDate: "2026-12-15",
  expenses: [
    {
      expenseId: "e-1",
      accountLabel: "Aluguel — Fábrica",
      expenseName: "Aluguel",
      description: "Fábrica",
      valueType: "FIXO",
      registeredValue: 300,
      allRoles: true,
      active: true,
      validFrom: "2026-01-01",
      validTo: null,
      subworkIds: ["sub-a", "sub-b"],
      subworkNames: ["Sub A", "Sub B"],
      roleIds: [],
      roleLabels: [],
      status: "PARCIAL",
      statusLabel: "Parcial",
      incomplete: true,
      targetCount: 2,
      calculatedTargetCount: 1,
      skippedTargetCount: 1,
      calculatedAmount: 150,
      unallocatedAmount: 150,
    },
  ],
  rows: [
    {
      expenseId: "e-1",
      accountLabel: "Aluguel — Fábrica",
      expenseName: "Aluguel",
      description: "Fábrica",
      valueType: "FIXO",
      registeredValue: 300,
      allRoles: true,
      workId: "work-a",
      workName: "Obra A",
      subworkId: "sub-a",
      subworkName: "Sub A",
      roleId: "role-a",
      roleName: "SERRALHEIRO",
      roleLevel: "I-A",
      projectedRevenue: 16000,
      amount: 150,
      status: "CALCULADO",
      statusLabel: "Calculado",
    },
    {
      expenseId: "e-1",
      accountLabel: "Aluguel — Fábrica",
      expenseName: "Aluguel",
      description: "Fábrica",
      valueType: "FIXO",
      registeredValue: 300,
      allRoles: true,
      workId: "work-b",
      workName: "Obra B",
      subworkId: "sub-b",
      subworkName: "Sub B",
      roleId: "role-b",
      roleName: "PINTOR",
      roleLevel: "I-A",
      projectedRevenue: 0,
      amount: null,
      status: "SEM_PRECO_FATURAMENTO",
      statusLabel: "Sem preço de faturamento vigente",
    },
  ],
  totals: {
    validExpenseCount: 1,
    calculatedAmount: 150,
    unallocatedAmount: 150,
    employeeUnallocatedAmount: 0,
    incompleteExpenseCount: 1,
    targetCount: 2,
  },
  employeeAllocationById: {},
  employeeUnallocatedBySubwork: {},
};

describe("seção de despesas rateadas nas DREs", () => {
  it("exibe totais, avisos e destinos sem rateio", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceAllocationExpensesDreSection, { result }),
    );
    expect(markup).toContain("Outras despesas rateadas");
    expect(markup).toContain("Aluguel — Fábrica");
    expect(markup).toContain("Sub-obra");
    expect(markup).toContain("Sub A");
    expect(markup).toContain("Sub B");
    expect(markup).toContain("Rateio");
    expect(markup).toContain("SERRALHEIRO");
    expect(markup).toContain("PINTOR");
    expect(markup).toContain("Não rateado");
    expect(markup).toContain("Fixos não rateados");
    expect(markup).toContain("Sem preço de faturamento vigente");
    expect(markup).toContain("1 despesa(s) de rateio sem base completa");
  });

  it("limita o detalhamento à obra filtrada", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceAllocationExpensesDreSection, {
        result,
        workId: "work-a",
      }),
    );
    expect(markup).toContain("SERRALHEIRO");
    expect(markup).not.toContain("PINTOR");
    expect(markup).not.toContain("Fixos não rateados");
  });

  it("limita o detalhamento à sub-obra filtrada", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceAllocationExpensesDreSection, {
        result,
        workId: "work-a",
        subworkId: "sub-a",
      }),
    );
    expect(markup).toContain("SERRALHEIRO");
    expect(markup).not.toContain("PINTOR");
    expect(markup).not.toContain("Sub B");
    expect(markup).not.toContain("Fixos não rateados");
  });

  it("informa que o rateio não se aplica ao filtro de não alocados", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceAllocationExpensesDreSection, {
        result,
        unallocatedOnly: true,
      }),
    );
    expect(markup).toContain("não se aplica ao filtro de funcionários não alocados");
    expect(markup).not.toContain("SERRALHEIRO");
  });
});
