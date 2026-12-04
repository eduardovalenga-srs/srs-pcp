import * as XLSX from "xlsx";

import type { EmployeeRemunerationImportRow } from "@/lib/types/employee";

const COMPANY_NAMES: Record<string, string> = {
  "752": "SRS DESENVOLVIMENTO LTDA",
  "750": "SRS PROJETOS E DESENVOLVIMENTOS LTDA",
};

export type EmployeeRemunerationIssueReason =
  | "SEM_EMPRESA"
  | "SEM_MATRICULA"
  | "SEM_NOME"
  | "REMUNERACAO_INVALIDA"
  | "BASE_INVALIDA"
  | "DATA_INVALIDA"
  | "DUPLICADA";

export type EmployeeRemunerationIssue = {
  /** Linha da planilha (1-based), para o usuário localizar o problema. */
  row: number;
  company_code: string;
  registration: string;
  name: string;
  reason: EmployeeRemunerationIssueReason;
};

export type EmployeeRemunerationPreview = {
  /** Linhas válidas e sem duplicidade — somente elas podem ser importadas. */
  rows: EmployeeRemunerationImportRow[];
  /** Problemas bloqueantes. Enquanto houver qualquer item, a importação não é liberada. */
  issues: EmployeeRemunerationIssue[];
  warnings: string[];
  totalRows: number;
};

type ColumnIndexes = {
  code: number;
  name: number;
  basis: number;
  effectiveDate: number;
  amount: number;
};

type Candidate = {
  row: number;
  companyCode: string;
  companyName: string;
  registration: string;
  name: string;
  amount: number | null;
  basis: string;
  effectiveDate: string | null;
  effectiveDateRaw: string;
};

function cleanCell(value: unknown): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

function normalizeText(value: unknown): string {
  return cleanCell(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .toUpperCase();
}

function registrationText(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(Math.trunc(value));
  return cleanCell(value).replace(/\.0$/, "");
}

function parseExcelDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) {
      return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    }
  }
  const text = cleanCell(value);
  const brDate = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (brDate) return `${brDate[3]}-${brDate[2].padStart(2, "0")}-${brDate[1].padStart(2, "0")}`;
  const isoDate = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return isoDate ? `${isoDate[1]}-${isoDate[2]}-${isoDate[3]}` : null;
}

function isValidIsoDate(value: string): boolean {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function parseMoney(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = cleanCell(value).replace(/R\$\s*/gi, "").replace(/\s/g, "");
  if (!text) return null;

  let normalized = text;
  if (text.includes(",")) {
    // Formato brasileiro: ponto como milhar e vírgula como decimal.
    normalized = text.replace(/\./g, "").replace(",", ".");
  } else if ((text.match(/\./g) ?? []).length > 1) {
    // Sem vírgula e com vários pontos: pontos são separadores de milhar.
    normalized = text.replace(/\./g, "");
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Cabeçalho de empresa/página repetido no topo de cada página do relatório. */
function readCompanyHeader(row: unknown[]): { code: string; name: string } | null {
  const code = registrationText(row[0]);
  if (!/^\d+$/.test(code)) return null;

  const page = cleanCell(row[1]);
  if (!/^\d+$/.test(page)) return null;

  const name = cleanCell(row[2]);
  if (!name) return null;

  return { code, name };
}

function findColumnIndexes(row: unknown[]): ColumnIndexes | null {
  const labels = row.map(normalizeText);
  const indexOf = (label: string) => labels.indexOf(label);

  const code = indexOf("CODIGO");
  const name = indexOf("NOME DO EMPREGADO");
  const basis = indexOf("SALARIO CONT");
  const effectiveDate = indexOf("DT ALTERACAO SAL");
  const amount = indexOf("REMUNERACAO");

  if (code < 0 || name < 0 || basis < 0 || effectiveDate < 0 || amount < 0) return null;
  return { code, name, basis, effectiveDate, amount };
}

function issueFor(candidate: Candidate, reason: EmployeeRemunerationIssueReason): EmployeeRemunerationIssue {
  return {
    row: candidate.row,
    company_code: candidate.companyCode,
    registration: candidate.registration,
    name: candidate.name,
    reason,
  };
}

export function parseEmployeeRemunerationFile(buffer: ArrayBuffer): EmployeeRemunerationPreview {
  const workbook = XLSX.read(new Uint8Array(buffer), {
    type: "array",
    cellDates: true,
    cellFormula: false,
    bookVBA: false,
  });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error("A planilha não contém uma aba legível.");

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: null,
    blankrows: false,
  });

  let columns: ColumnIndexes | null = null;
  let companyCode = "";
  let companyName = "";
  const candidates: Candidate[] = [];

  for (let index = 0; index < matrix.length; index += 1) {
    const row = matrix[index] ?? [];

    const header = readCompanyHeader(row);
    if (header) {
      companyCode = header.code;
      companyName = header.name || COMPANY_NAMES[header.code] || "";
      continue;
    }

    if (!columns) {
      columns = findColumnIndexes(row);
      continue;
    }

    const registration = registrationText(row[columns.code]);
    const name = cleanCell(row[columns.name]);
    if (!/^\d+$/.test(registration) || !name || /^\d+$/.test(name)) continue;

    const effectiveDateRaw = cleanCell(row[columns.effectiveDate]);
    const parsedEffectiveDate = effectiveDateRaw
      ? parseExcelDate(row[columns.effectiveDate])
      : null;
    candidates.push({
      row: index + 1,
      companyCode,
      companyName,
      registration,
      name,
      amount: parseMoney(row[columns.amount]),
      basis: cleanCell(row[columns.basis]),
      effectiveDate:
        parsedEffectiveDate && isValidIsoDate(parsedEffectiveDate) ? parsedEffectiveDate : null,
      effectiveDateRaw,
    });
  }

  if (!columns) {
    throw new Error(
      "Não identifiquei as colunas do relatório de remuneração. Confira se o arquivo é a listagem com Função e Salário.",
    );
  }
  if (candidates.length === 0) {
    throw new Error("Não encontrei linhas de funcionários na planilha enviada.");
  }

  const issues: EmployeeRemunerationIssue[] = [];
  const valid: Candidate[] = [];

  for (const candidate of candidates) {
    if (!candidate.companyCode || !candidate.companyName) {
      issues.push(issueFor(candidate, "SEM_EMPRESA"));
      continue;
    }
    if (!candidate.registration) {
      issues.push(issueFor(candidate, "SEM_MATRICULA"));
      continue;
    }
    if (!candidate.name) {
      issues.push(issueFor(candidate, "SEM_NOME"));
      continue;
    }
    if (candidate.amount === null) {
      issues.push(issueFor(candidate, "REMUNERACAO_INVALIDA"));
      continue;
    }
    if (!candidate.basis) {
      issues.push(issueFor(candidate, "BASE_INVALIDA"));
      continue;
    }
    if (candidate.effectiveDateRaw && !candidate.effectiveDate) {
      issues.push(issueFor(candidate, "DATA_INVALIDA"));
      continue;
    }
    valid.push(candidate);
  }

  // Duplicidade dentro do arquivo: bloqueia todas as linhas daquela matrícula.
  // Não escolhemos "a última" nem "a primeira" — isso aplicaria salário na
  // pessoa errada sem o usuário perceber.
  const groups = new Map<string, Candidate[]>();
  for (const candidate of valid) {
    const key = `${candidate.companyCode}:${candidate.registration.replace(/^0+(?=\d)/, "")}`;
    const group = groups.get(key) ?? [];
    group.push(candidate);
    groups.set(key, group);
  }

  const duplicateKeys = new Set<string>();
  for (const [key, group] of groups) {
    if (group.length <= 1) continue;
    duplicateKeys.add(key);
    for (const candidate of group) issues.push(issueFor(candidate, "DUPLICADA"));
  }

  const rows: EmployeeRemunerationImportRow[] = valid
    .filter((candidate) => {
      const key = `${candidate.companyCode}:${candidate.registration.replace(/^0+(?=\d)/, "")}`;
      return !duplicateKeys.has(key);
    })
    .map((candidate) => ({
      company_code: candidate.companyCode,
      company_name: candidate.companyName,
      registration: candidate.registration,
      name: candidate.name,
      amount: candidate.amount as number,
      basis: candidate.basis,
      effective_date: candidate.effectiveDate,
    }));

  issues.sort((left, right) => left.row - right.row);

  return {
    rows,
    issues,
    warnings: [],
    totalRows: candidates.length,
  };
}
