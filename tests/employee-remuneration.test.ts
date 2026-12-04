import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";

import { parseEmployeeRemunerationFile } from "@/lib/import/employee-remuneration";
import { employeeRemunerationRowsSchema } from "@/lib/validators/employee-remuneration.schema";

const COMPANY_750 = "SRS PROJETOS E DESENVOLVIMENTOS LTDA";
const COMPANY_752 = "SRS DESENVOLVIMENTO LTDA";

const HEADER = [
  "Código",
  "Nome do Empregado",
  null,
  null,
  null,
  null,
  "Salário Cont.",
  "Dt. de Admissão",
  "Dt. Alteração Sal.",
  null,
  "Remuneração",
];

function companyHeader(code: 750 | 752, page: number) {
  return [
    code,
    page,
    code === 750 ? COMPANY_750 : COMPANY_752,
    null,
    null,
    null,
    null,
    null,
    "Páginas:",
    `${page} de 2`,
  ];
}

function writeWorkbook(rows: unknown[][]): ArrayBuffer {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), "Sheet1");
  return XLSX.write(workbook, { type: "array", bookType: "biff8" }) as ArrayBuffer;
}

function report(employeeRows: unknown[][]): ArrayBuffer {
  return writeWorkbook([
    companyHeader(750, 1),
    ["36.148.352/0001-36", null, null, null, null, null, null, null, "Emissão:", "01/12/2026 16:24:28"],
    ["Lista com Função e Salário por Função"],
    ["Filtros:", "Contratos Determinados/Indeterminados"],
    HEADER,
    ["Função:", 4, "ASSISTENTE ADMINISTRATIVO I"],
    ...employeeRows,
  ]);
}

describe("employee remuneration parser", () => {
  it("lê as colunas pelo rótulo e preserva empresa, base e vigência", () => {
    const preview = parseEmployeeRemunerationFile(
      report([
        [1191, "MATHEUS BRIDI", null, null, null, null, "MENSAL", "23/07/2026", "", null, 2438.37],
        [1240, "CLEVERSON ANTONIO DA SILVA", null, null, null, null, "SALARIO HORA", "16/11/2026", "01/12/2025", null, "2.532,91"],
        companyHeader(752, 2),
        ["Função:", 100, "SOLDADOR I"],
        [265, "ARILDO SANTOS DA SILVA", null, null, null, null, "MENSAL", "26/09/2022", "01/12/2025", null, 3127.86],
      ]),
    );

    expect(preview.totalRows).toBe(3);
    expect(preview.issues).toEqual([]);
    expect(preview.rows).toEqual([
      {
        company_code: "750",
        company_name: COMPANY_750,
        registration: "1191",
        name: "MATHEUS BRIDI",
        amount: 2438.37,
        basis: "MENSAL",
        effective_date: null,
      },
      {
        company_code: "750",
        company_name: COMPANY_750,
        registration: "1240",
        name: "CLEVERSON ANTONIO DA SILVA",
        amount: 2532.91,
        basis: "SALARIO HORA",
        effective_date: "2025-12-01",
      },
      {
        company_code: "752",
        company_name: COMPANY_752,
        registration: "265",
        name: "ARILDO SANTOS DA SILVA",
        amount: 3127.86,
        basis: "MENSAL",
        effective_date: "2025-12-01",
      },
    ]);
    expect(employeeRemunerationRowsSchema.safeParse(preview.rows).success).toBe(true);
  });

  it("bloqueia matrículas duplicadas sem escolher silenciosamente uma das linhas", () => {
    const preview = parseEmployeeRemunerationFile(
      report([
        [201, "FRANCIELE CAROLINE DE OLIVEIRA", null, null, null, null, "MENSAL", "10/06/2019", "01/11/2026", null, 3971.33],
        [201, "NELSON JUSTINO DOS SANTOS", null, null, null, null, "MENSAL", "05/05/2021", "01/12/2025", null, 4131.57],
        [1191, "MATHEUS BRIDI", null, null, null, null, "MENSAL", "23/07/2026", "", null, 2438.37],
      ]),
    );

    expect(preview.rows).toHaveLength(1);
    expect(preview.rows[0]?.registration).toBe("1191");
    expect(preview.issues).toHaveLength(2);
    expect(preview.issues.every((issue) => issue.reason === "DUPLICADA")).toBe(true);
    expect(preview.issues.map((issue) => issue.registration)).toEqual(["201", "201"]);
  });

  it("sinaliza remuneração, base e data inválidas", () => {
    const preview = parseEmployeeRemunerationFile(
      report([
        [1, "SEM SALARIO", null, null, null, null, "MENSAL", "01/01/2020", "", null, null],
        [2, "SEM BASE", null, null, null, null, "", "01/01/2020", "", null, 1000],
        [3, "DATA INVALIDA", null, null, null, null, "MENSAL", "01/01/2020", "31/02/2026", null, 1000],
      ]),
    );

    expect(preview.rows).toEqual([]);
    expect(preview.issues.map((issue) => issue.reason)).toEqual([
      "REMUNERACAO_INVALIDA",
      "BASE_INVALIDA",
      "DATA_INVALIDA",
    ]);
  });

  it("rejeita um arquivo sem o cabeçalho esperado", () => {
    expect(() =>
      parseEmployeeRemunerationFile(writeWorkbook([["Outro relatório"], [1, "FULANO"]])),
    ).toThrow(/colunas do relatório/i);
  });
});
