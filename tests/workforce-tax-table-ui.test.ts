import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/lib/actions/workforce-cost.actions", () => ({
  deleteWorkforceTaxTableAction: vi.fn(),
  deleteWorkforceTaxTableItemAction: vi.fn(),
  saveWorkforceTaxTableAction: vi.fn(),
  saveWorkforceTaxTableLocationsAction: vi.fn(),
  saveWorkforceTaxTableItemAction: vi.fn(),
  setWorkforceTaxTableActiveAction: vi.fn(),
  setWorkforceTaxTableItemActiveAction: vi.fn(),
}));

vi.mock("@/lib/actions/workforce-allocation.actions", () => ({
  saveWorkforceAllocationTableAssignmentsAction: vi.fn(),
}));

import { WorkforceTaxTablesManager } from "@/components/rh/WorkforceTaxTablesManager";

describe("WorkforceTaxTablesManager", () => {
  it("mostra as tabelas cadastradas e suas alíquotas em colunas", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceTaxTablesManager, {
        canManage: true,
        tableKind: "ENCARGOS",
        data: {
          works: [{
            id: "work-1",
            name: "Obra A",
            active: true,
            sort_order: 0,
            created_at: "2026-01-01",
            updated_at: "2026-01-01",
            created_by: null,
            updated_by: null,
          }],
          subworks: [{
            id: "subwork-1",
            work_id: "work-1",
            name: "Sub-obra A",
            active: true,
            sort_order: 0,
            created_at: "2026-01-01",
            updated_at: "2026-01-01",
            created_by: null,
            updated_by: null,
          }],
          roles: [],
          items: [],
          taxTables: [{
            id: "tax-table-1",
            table_kind: "ENCARGOS",
            name: "Encargos padrão",
            description: null,
            active: true,
            assigned_subwork_ids: ["subwork-1"],
            created_at: "2026-01-01",
            updated_at: "2026-01-01",
            created_by: null,
            updated_by: null,
          }],
          taxTableItems: [{
            id: "tax-cpp",
            tax_table_id: "tax-table-1",
            code: "CPP",
            name: "INSS Patronal (CPP)",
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
          }, {
            id: "tax-fgts",
            tax_table_id: "tax-table-1",
            code: "FGTS",
            name: "FGTS Mensal",
            description: null,
            value_type: "PERCENTUAL",
            value: 8,
            base_groups: [],
            calc_group: null,
            valid_from: "2026-01-01",
            valid_to: null,
            active: true,
            created_at: "2026-01-01",
            updated_at: "2026-01-01",
            created_by: null,
            updated_by: null,
          }, {
            id: "tax-terceiros",
            tax_table_id: "tax-table-1",
            code: "TERCEIROS",
            name: "Terceiros (Sistema S)",
            description: null,
            value_type: "PERCENTUAL",
            value: 5.8,
            base_groups: [],
            calc_group: null,
            valid_from: "2026-01-01",
            valid_to: null,
            active: false,
            created_at: "2026-01-01",
            updated_at: "2026-01-01",
            created_by: null,
            updated_by: null,
          }],
          taxAssignments: [{
            id: "assignment-1",
            work_id: "work-1",
            subwork_id: "subwork-1",
            tax_table_id: "tax-table-1",
            valid_from: "2026-01-01",
            valid_to: null,
            updated_at: "2026-01-01",
            updated_by: null,
          }],
          benefitTables: [],
          benefitAssignments: [],
          settings: [],
          hoursByWork: {},
        },
      }),
    );

    expect(markup).toContain("Tabelas de encargos cadastradas");
    expect(markup).toContain("INSS Patronal (CPP)");
    expect(markup).toContain("RAT / GILRAT Ajustado (FAP)");
    expect(markup).not.toContain("Multa Rescisória 40% FGTS");
    expect(markup).toContain("Encargos padrão");
    expect(markup).toContain("Editar");
    expect(markup).toContain("Excluir");
    expect(markup).toContain("Sub-obras");
    expect(markup).toContain("20,00%");
    // Soma apenas das alíquotas ativas: CPP 20% + FGTS 8% (Terceiros inativo fica fora).
    expect(markup).toContain("28,00%");
    expect(markup).not.toContain("33,80%");
  });

  it("apresenta os campos próprios e ações de edição/exclusão em Provisões", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkforceTaxTablesManager, {
        canManage: true,
        tableKind: "PROVISOES",
        data: {
          works: [],
          subworks: [],
          roles: [],
          items: [],
          taxTables: [{
            id: "provision-table",
            table_kind: "PROVISOES",
            name: "Provisões padrão",
            description: null,
            active: true,
            assigned_subwork_ids: [],
            created_at: "2026-01-01",
            updated_at: "2026-01-01",
            created_by: null,
            updated_by: null,
          }],
          taxTableItems: [{
            id: "provision-abono",
            tax_table_id: "provision-table",
            code: "ABONO_FINAL_ANO",
            name: "Abono Final de Ano (Provisão)",
            description: null,
            value_type: "FIXO",
            value: 200,
            base_groups: [],
            calc_group: null,
            valid_from: "2026-01-01",
            valid_to: null,
            active: true,
            created_at: "2026-01-01",
            updated_at: "2026-01-01",
            created_by: null,
            updated_by: null,
          }],
          taxAssignments: [],
          benefitTables: [],
          benefitAssignments: [],
          settings: [],
          hoursByWork: {},
        },
      }),
    );

    expect(markup).toContain("Tabelas de provisões cadastradas");
    expect(markup).toContain("13º Salário (Provisão)");
    expect(markup).toContain("Férias (Provisão)");
    expect(markup).toContain("1/3 Constitucional de Férias");
    expect(markup).toContain("INSS Patronal s/ 13º e Férias");
    expect(markup).toContain("FGTS s/ 13º e Férias");
    expect(markup).toContain("Aviso Prévio Indenizado (Prov.)");
    expect(markup).toContain("FGTS s/ Aviso Prévio Ind.");
    expect(markup).toContain("Multa Rescisória 40% FGTS");
    expect(markup).toContain("R$\u00a0200,00");
    expect(markup).toContain('aria-label="Editar tabela Provisões padrão"');
    expect(markup).toContain('aria-label="Excluir tabela Provisões padrão"');
  });
});
