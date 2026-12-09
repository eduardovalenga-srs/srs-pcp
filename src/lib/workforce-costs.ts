import type {
  CostItemCategoryValue,
  CostItemGroupValue,
  CostItemValueType,
  CostItemRow,
  WorkforceBenefitTableAssignmentRow,
  WorkforceBenefitTableRow,
  WorkforceTaxTableAssignmentRow,
  WorkforceTaxTableItemRow,
  WorkforceTaxTableRow,
} from "@/lib/types/database";

/**
 * Cálculo de custo de mão de obra (migração 119).
 *
 * Regras reproduzem a planilha "Custo Real Funcionário":
 *   custo mensal = salário-base + tributos/encargos + benefícios + outras despesas
 *   custo hora   = custo mensal / horas do mês (padrão 160)
 *
 * Percentuais podem incidir sobre o salário ou sobre o produto de grupos de
 * provisões (13º + férias + 1/3, contribuição patronal, FGTS, aviso prévio).
 * Nada aqui é fixo no código: os itens vêm do cadastro.
 */

export const COST_CATEGORY_LABEL: Record<CostItemCategoryValue, string> = {
  TRIBUTO: "Tributo / encargo",
  BENEFICIO: "Benefício",
  OUTRA_DESPESA: "Outra despesa",
};

export const COST_VALUE_TYPE_LABEL: Record<CostItemValueType, string> = {
  FIXO: "Valor fixo (R$/mês)",
  PERCENTUAL: "Percentual (%)",
};

export const COST_GROUP_LABEL: Record<CostItemGroupValue, string> = {
  CONTRIBUICAO_PATRONAL: "Contribuição patronal (INSS/RAT/Terceiros)",
  FGTS: "FGTS",
  PROVISOES_13_FERIAS: "Provisões de 13º, férias e 1/3",
  AVISO_PREVIO: "Aviso prévio",
};

export const COST_GROUPS = Object.keys(COST_GROUP_LABEL) as CostItemGroupValue[];

export function isCostGroup(value: string): value is CostItemGroupValue {
  return (COST_GROUPS as string[]).includes(value);
}

export type ReferenceCostItem = {
  code: string;
  name: string;
  category: CostItemCategoryValue;
  valueType: CostItemValueType;
  value: number;
  baseGroups: CostItemGroupValue[];
  calcGroup: CostItemGroupValue | null;
  description: string;
};

/**
 * Semente de referência da planilha "Custo Real Funcionário".
 * Reproduz 76,10% de encargos usando o modelo de base composta
 * (salário × grupos). Todos os percentuais são editáveis no cadastro.
 */
export const REFERENCE_COST_ITEMS: readonly ReferenceCostItem[] = [
  {
    code: "CPP",
    name: "CPP — contribuição previdenciária patronal",
    category: "TRIBUTO",
    valueType: "PERCENTUAL",
    value: 20,
    baseGroups: [],
    calcGroup: "CONTRIBUICAO_PATRONAL",
    description: "20% sobre o salário (referência).",
  },
  {
    code: "RAT",
    name: "RAT — risco ambiental do trabalho",
    category: "TRIBUTO",
    valueType: "PERCENTUAL",
    value: 2.9,
    baseGroups: [],
    calcGroup: "CONTRIBUICAO_PATRONAL",
    description: "2,90% sobre o salário (referência).",
  },
  {
    code: "TERCEIROS",
    name: "Terceiros — Sistema S",
    category: "TRIBUTO",
    valueType: "PERCENTUAL",
    value: 5.8,
    baseGroups: [],
    calcGroup: "CONTRIBUICAO_PATRONAL",
    description: "5,80% sobre o salário (referência).",
  },
  {
    code: "FGTS",
    name: "FGTS",
    category: "TRIBUTO",
    valueType: "PERCENTUAL",
    value: 8,
    baseGroups: [],
    calcGroup: "FGTS",
    description: "8% sobre o salário (referência).",
  },
  {
    code: "PROV_13",
    name: "Provisão de 13º salário",
    category: "TRIBUTO",
    valueType: "PERCENTUAL",
    value: 8.33,
    baseGroups: [],
    calcGroup: "PROVISOES_13_FERIAS",
    description: "8,33% sobre o salário (referência).",
  },
  {
    code: "PROV_FERIAS",
    name: "Provisão de férias",
    category: "TRIBUTO",
    valueType: "PERCENTUAL",
    value: 8.33,
    baseGroups: [],
    calcGroup: "PROVISOES_13_FERIAS",
    description: "8,33% sobre o salário (referência).",
  },
  {
    code: "PROV_1_3",
    name: "Provisão de 1/3 de férias",
    category: "TRIBUTO",
    valueType: "PERCENTUAL",
    value: 2.78,
    baseGroups: [],
    calcGroup: "PROVISOES_13_FERIAS",
    description: "2,78% sobre o salário (referência).",
  },
  {
    code: "INSS_PROV",
    name: "INSS sobre provisões de 13º/férias",
    category: "TRIBUTO",
    valueType: "PERCENTUAL",
    value: 100,
    baseGroups: ["PROVISOES_13_FERIAS", "CONTRIBUICAO_PATRONAL"],
    calcGroup: null,
    description: "Contribuição patronal sobre as provisões (referência).",
  },
  {
    code: "FGTS_PROV",
    name: "FGTS sobre provisões de 13º/férias",
    category: "TRIBUTO",
    valueType: "PERCENTUAL",
    value: 100,
    baseGroups: ["PROVISOES_13_FERIAS", "FGTS"],
    calcGroup: null,
    description: "FGTS sobre as provisões (referência).",
  },
  {
    code: "AVISO_PREVIO",
    name: "Provisão de aviso prévio",
    category: "TRIBUTO",
    valueType: "PERCENTUAL",
    value: 8.33,
    baseGroups: [],
    calcGroup: "AVISO_PREVIO",
    description: "8,33% sobre o salário (referência).",
  },
  {
    code: "FGTS_AVISO",
    name: "FGTS sobre aviso prévio",
    category: "TRIBUTO",
    valueType: "PERCENTUAL",
    value: 100,
    baseGroups: ["AVISO_PREVIO", "FGTS"],
    calcGroup: null,
    description: "FGTS sobre o aviso prévio (referência).",
  },
  {
    code: "MULTA_FGTS",
    name: "Multa de 40% do FGTS",
    category: "TRIBUTO",
    valueType: "PERCENTUAL",
    value: 40,
    baseGroups: ["FGTS"],
    calcGroup: null,
    description: "40% sobre o FGTS do mês (referência).",
  },
  {
    code: "MULTA_FGTS_PROV",
    name: "Multa de 40% do FGTS sobre provisões",
    category: "TRIBUTO",
    valueType: "PERCENTUAL",
    value: 40,
    baseGroups: ["FGTS", "PROVISOES_13_FERIAS"],
    calcGroup: null,
    description: "40% sobre o FGTS das provisões (referência).",
  },
  {
    code: "BENEFICIOS",
    name: "Benefícios (referência)",
    category: "BENEFICIO",
    valueType: "FIXO",
    value: 1551.23,
    baseGroups: [],
    calcGroup: null,
    description: "Valor mensal de benefícios da planilha de referência.",
  },
];

export const ENCARGO_RATE_FIELDS = [
  { code: "CPP", label: "INSS Patronal (CPP)" },
  { code: "RAT", label: "RAT / GILRAT Ajustado (FAP)" },
  { code: "TERCEIROS", label: "Terceiros (Sistema S)" },
  { code: "FGTS", label: "FGTS Mensal" },
] as const;

export const PROVISION_RATE_FIELDS = [
  { code: "ABONO_FINAL_ANO", label: "Abono Final de Ano (Provisão)", valueType: "FIXO", unit: "R$" },
  { code: "PROV_13", label: "13º Salário (Provisão)" },
  { code: "PROV_FERIAS", label: "Férias (Provisão)" },
  { code: "PROV_1_3", label: "1/3 Constitucional de Férias" },
  { code: "INSS_PROV", label: "INSS Patronal s/ 13º e Férias" },
  { code: "FGTS_PROV", label: "FGTS s/ 13º e Férias" },
  { code: "AVISO_PREVIO", label: "Aviso Prévio Indenizado (Prov.)" },
  { code: "FGTS_AVISO", label: "FGTS s/ Aviso Prévio Ind." },
  { code: "MULTA_FGTS", label: "Multa Rescisória 40% FGTS" },
] as const;

export const TAX_TABLE_RATE_FIELDS = [
  ...ENCARGO_RATE_FIELDS,
  ...PROVISION_RATE_FIELDS,
] as const;

export type TaxTableRateCode = (typeof TAX_TABLE_RATE_FIELDS)[number]["code"];
export type TaxTableKind = "ENCARGOS" | "PROVISOES";
export type TaxTableRates = Record<TaxTableRateCode, number>;

export const REFERENCE_TAX_TABLE_RATES: TaxTableRates = {
  CPP: 20,
  RAT: 2.9,
  TERCEIROS: 5.8,
  FGTS: 8,
  PROV_13: 8.33,
  PROV_FERIAS: 8.33,
  PROV_1_3: 2.78,
  INSS_PROV: 100,
  FGTS_PROV: 100,
  AVISO_PREVIO: 8.33,
  FGTS_AVISO: 100,
  MULTA_FGTS: 40,
  ABONO_FINAL_ANO: 0,
};

export const BENEFIT_TABLE_FIELDS = [
  { key: "VALE_ALIMENTACAO", column: "vale_alimentacao", label: "Vale Alimentação" },
  { key: "VALE_REFEICAO", column: "vale_refeicao", label: "Vale Refeição (Custo Líq. Empresa)" },
  { key: "VALE_TRANSPORTE", column: "vale_transporte", label: "Vale Transporte / Combustível (Líq.)" },
  { key: "PLANO_SAUDE", column: "plano_saude", label: "Plano de Saúde (Cota Empresa)" },
  { key: "SEGURO_VIDA", column: "seguro_vida", label: "Seguro de Vida" },
  { key: "BONIFICACAO", column: "bonificacao", label: "Bonificação Mensal" },
  { key: "OUTROS_BENEFICIOS", column: "outros_beneficios", label: "Outros Benefícios" },
] as const;

export type BenefitTableFieldCode = (typeof BENEFIT_TABLE_FIELDS)[number]["key"];

/** Soma das alíquotas ativas da tabela tributária, em pontos percentuais. */
export function sumActiveTaxTableRates(
  items: Iterable<WorkforceTaxTableItemRow>,
): number {
  let total = 0;
  for (const item of items) {
    if (!item.active || item.value_type !== "PERCENTUAL") continue;
    total += toNumber(item.value);
  }
  return roundMoney(total);
}

/** Soma dos valores mensais dos benefícios configurados na tabela. */
export function sumBenefitTableValues(table: WorkforceBenefitTableRow): number {
  return roundMoney(
    BENEFIT_TABLE_FIELDS.reduce(
      (total, field) => total + toNumber(table[field.column]),
      0,
    ),
  );
}

/** Expande os valores de benefícios da tabela vigente em itens do motor de custo. */
export function resolveEffectiveBenefitTableItems(input: {
  tables: readonly WorkforceBenefitTableRow[];
  assignments: readonly WorkforceBenefitTableAssignmentRow[];
  referenceDate: string;
}): CostItemRow[] {
  const activeTables = new Map(
    input.tables.filter((table) => table.active).map((table) => [table.id, table]),
  );
  return input.assignments.flatMap((assignment) => {
    if (!assignment.location_id) return [];
    if (
      assignment.valid_from > input.referenceDate ||
      (assignment.valid_to && assignment.valid_to < input.referenceDate)
    ) {
      return [];
    }
    const table = activeTables.get(assignment.benefit_table_id);
    if (!table) return [];
    return BENEFIT_TABLE_FIELDS.map((field) => ({
      id: `${table.id}:${field.key}:${assignment.location_id}`,
      client_id: assignment.client_id,
      location_id: assignment.location_id,
      role_id: null,
      category: "BENEFICIO" as const,
      code: field.key,
      name: field.label,
      description: null,
      value_type: "FIXO" as const,
      value: toNumber(table[field.column]),
      base_groups: [],
      calc_group: null,
      valid_from: assignment.valid_from,
      valid_to: assignment.valid_to,
      active: true,
      created_at: table.created_at,
      updated_at: table.updated_at,
      created_by: table.created_by,
      updated_by: table.updated_by,
    }));
  });
}

export type WorkforceCostItem = Pick<
  CostItemRow,
  | "id"
  | "client_id"
  | "location_id"
  | "role_id"
  | "category"
  | "code"
  | "name"
  | "description"
  | "value_type"
  | "base_groups"
  | "calc_group"
  | "valid_from"
  | "valid_to"
  | "active"
> & { value: number };

/** Expande os itens da tabela única vigente de cada sub-obra para o motor. */
export function resolveEffectiveTaxTableItems(input: {
  tables: readonly WorkforceTaxTableRow[];
  items: readonly WorkforceTaxTableItemRow[];
  assignments: readonly WorkforceTaxTableAssignmentRow[];
  referenceDate: string;
}): CostItemRow[] {
  const activeTableIds = new Set(
    input.tables.filter((table) => table.active).map((table) => table.id),
  );
  const effectiveAssignments = input.assignments.filter(
    (assignment) =>
      assignment.location_id !== null &&
      assignment.valid_from <= input.referenceDate &&
      (!assignment.valid_to || assignment.valid_to >= input.referenceDate) &&
      activeTableIds.has(assignment.tax_table_id),
  );
  const effectiveItemsByTable = new Map<string, WorkforceTaxTableItemRow[]>();
  for (const item of input.items) {
    if (
      !item.active ||
      item.valid_from > input.referenceDate ||
      (item.valid_to && item.valid_to < input.referenceDate)
    ) {
      continue;
    }
    const tableItems = effectiveItemsByTable.get(item.tax_table_id) ?? [];
    tableItems.push(item);
    effectiveItemsByTable.set(item.tax_table_id, tableItems);
  }

  return effectiveAssignments.flatMap((assignment) =>
    (effectiveItemsByTable.get(assignment.tax_table_id) ?? []).map((item) => ({
      id: `${item.id}:${assignment.location_id}`,
      client_id: assignment.client_id,
      location_id: assignment.location_id,
      role_id: null,
      category: "TRIBUTO",
      code: item.code,
      name: item.name,
      description: item.description,
      value_type: item.value_type,
      base_groups: item.base_groups,
      calc_group: item.calc_group,
      valid_from: item.valid_from,
      valid_to: item.valid_to,
      active: item.active,
      value: toNumber(item.value),
      created_at: item.created_at,
      updated_at: item.updated_at,
      created_by: item.created_by,
      updated_by: item.updated_by,
    })),
  );
}

export type RoleForCost = {
  id: string;
  client_id: string;
  /** 130: sub-obra que define as tabelas de tributos, benefícios e despesas. */
  location_id: string;
  name: string;
  base_salary: number | string | null;
};

export type RoleCostLine = {
  itemId: string;
  code: string;
  name: string;
  category: CostItemCategoryValue;
  valueType: CostItemValueType;
  /** Valor cadastrado (percentual em pontos ou R$ fixo). */
  value: number;
  /** Base calculada no mês, em R$. */
  baseAmount: number;
  /** Valor calculado no mês, em R$. */
  amount: number;
};

export type RoleCost = {
  roleId: string;
  roleName: string;
  baseSalary: number;
  charges: number;
  benefits: number;
  otherExpenses: number;
  monthlyTotal: number;
  hoursPerMonth: number;
  hourlyCost: number;
  /** Soma das frações por grupo (0,1944 = 19,44%). */
  groups: Record<CostItemGroupValue, number>;
  lines: RoleCostLine[];
  /** Sem salário-base não há custo calculável. */
  configured: boolean;
};

export const DEFAULT_HOURS_PER_MONTH = 160;

export function roleCostMapKey(roleId: string, locationId: string): string {
  return `${roleId}::${locationId}`;
}

export function toNumber(value: number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatCurrency(value: number): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function formatPercent(fraction: number): string {
  return `${(fraction * 100).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}%`;
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function isCostItemEffective(item: WorkforceCostItem, referenceDate: string): boolean {
  if (!item.active) return false;
  if (item.valid_from && item.valid_from > referenceDate) return false;
  if (item.valid_to && item.valid_to < referenceDate) return false;
  return true;
}

function normalizedCode(item: WorkforceCostItem): string {
  return item.code.trim().toUpperCase();
}

/**
 * Itens efetivos de um cargo em uma sub-obra: valores da sub-obra (role_id nulo)
 * com sobrescrita pelo mesmo `code` cadastrado no cargo. Sem dupla contagem.
 */
export function resolveRoleCostItems(
  role: Pick<RoleForCost, "id" | "client_id" | "location_id">,
  items: readonly WorkforceCostItem[],
  referenceDate: string = todayIso(),
): WorkforceCostItem[] {
  const candidates = items.filter(
    (item) =>
      item.client_id === role.client_id &&
      item.location_id === role.location_id &&
      (item.role_id === null || item.role_id === role.id) &&
      isCostItemEffective(item, referenceDate),
  );

  const byCode = new Map<string, WorkforceCostItem>();
  for (const item of candidates) {
    const key = normalizedCode(item);
    const current = byCode.get(key);
    if (!current) {
      byCode.set(key, item);
      continue;
    }
    const itemIsRole = item.role_id !== null;
    const currentIsRole = current.role_id !== null;
    if (itemIsRole !== currentIsRole) {
      if (itemIsRole) byCode.set(key, item);
      continue;
    }
    if (item.valid_from !== current.valid_from) {
      if (item.valid_from > current.valid_from) byCode.set(key, item);
      continue;
    }
    if (item.id > current.id) byCode.set(key, item);
  }

  return [...byCode.values()].sort(
    (left, right) =>
      left.category.localeCompare(right.category) || left.name.localeCompare(right.name, "pt-BR"),
  );
}

function baseAmountFor(
  item: WorkforceCostItem,
  baseSalary: number,
  groups: Record<CostItemGroupValue, number>,
): number {
  if (item.value_type === "FIXO") return 0;
  let multiplier = 1;
  for (const group of item.base_groups ?? []) {
    if (!isCostGroup(group)) return 0;
    multiplier *= groups[group];
  }
  return baseSalary * multiplier;
}

export function calculateRoleCost(input: {
  role: Pick<RoleForCost, "id" | "name" | "base_salary">;
  items: readonly WorkforceCostItem[];
  hoursPerMonth?: number;
}): RoleCost {
  const baseSalary = roundMoney(toNumber(input.role.base_salary));
  const hoursPerMonth =
    input.hoursPerMonth && input.hoursPerMonth > 0 ? input.hoursPerMonth : DEFAULT_HOURS_PER_MONTH;

  const groups: Record<CostItemGroupValue, number> = {
    CONTRIBUICAO_PATRONAL: 0,
    FGTS: 0,
    PROVISOES_13_FERIAS: 0,
    AVISO_PREVIO: 0,
  };
  for (const item of input.items) {
    if (item.value_type !== "PERCENTUAL" || !item.calc_group) continue;
    if (!isCostGroup(item.calc_group)) continue;
    groups[item.calc_group] += item.value / 100;
  }

  const lines: RoleCostLine[] = input.items.map((item) => {
    if (item.value_type === "FIXO") {
      return {
        itemId: item.id,
        code: item.code,
        name: item.name,
        category: item.category,
        valueType: item.value_type,
        value: item.value,
        baseAmount: 0,
        amount: roundMoney(item.value),
      };
    }
    const baseAmount = baseAmountFor(item, baseSalary, groups);
    return {
      itemId: item.id,
      code: item.code,
      name: item.name,
      category: item.category,
      valueType: item.value_type,
      value: item.value,
      baseAmount: roundMoney(baseAmount),
      amount: roundMoney((baseAmount * item.value) / 100),
    };
  });

  const sum = (category: CostItemCategoryValue) =>
    roundMoney(
      lines.filter((line) => line.category === category).reduce((total, line) => total + line.amount, 0),
    );

  const charges = sum("TRIBUTO");
  const benefits = sum("BENEFICIO");
  const otherExpenses = sum("OUTRA_DESPESA");
  const monthlyTotal = roundMoney(baseSalary + charges + benefits + otherExpenses);

  return {
    roleId: input.role.id,
    roleName: input.role.name,
    baseSalary,
    charges,
    benefits,
    otherExpenses,
    monthlyTotal,
    hoursPerMonth,
    hourlyCost: roundMoney(monthlyTotal / hoursPerMonth),
    groups,
    lines,
    configured: baseSalary > 0,
  };
}

/** Custo de todos os cargos de um conjunto (por sub-obra, com parâmetros). */
export function buildRoleCostMap(input: {
  roles: readonly (RoleForCost & { active?: boolean })[];
  items: readonly WorkforceCostItem[];
  hoursByClient?: ReadonlyMap<string, number>;
  referenceDate?: string;
}): Map<string, RoleCost> {
  const referenceDate = input.referenceDate ?? todayIso();
  const result = new Map<string, RoleCost>();
  for (const role of input.roles) {
    const items = resolveRoleCostItems(role, input.items, referenceDate);
    result.set(
      roleCostMapKey(role.id, role.location_id),
      calculateRoleCost({
        role,
        items,
        hoursPerMonth: input.hoursByClient?.get(role.client_id),
      }),
    );
  }
  return result;
}

// ------------------------------------------------------------------
// Resumo da árvore: alocado + provisão de vagas
// ------------------------------------------------------------------

export type AllocationCostNode = {
  id: string;
  parent_id: string | null;
  node_type: "COMPANY" | "CLIENT" | "LOCATION" | "AREA" | "SHIFT" | "POSITION";
  active: boolean;
  role_id?: string | null;
};

export type AllocationCostSummary = {
  positions: number;
  occupied: number;
  /** Posições ativas sem funcionário (provisão). */
  vacant: number;
  /** Posições ativas sem cargo configurado (não entram no custo). */
  pendingRole: number;
  allocatedMonthly: number;
  provisionMonthly: number;
  totalMonthly: number;
  /** Vagas de recrutamento em aberto ligadas às posições do ramo. */
  openVacancies: number;
};

export const EMPTY_ALLOCATION_COST: AllocationCostSummary = {
  positions: 0,
  occupied: 0,
  vacant: 0,
  pendingRole: 0,
  allocatedMonthly: 0,
  provisionMonthly: 0,
  totalMonthly: 0,
  openVacancies: 0,
};

/**
 * Agrega custo dos ocupados e provisão das posições ativas vagas.
 * Posições inativas não entram. Posição ocupada nunca entra como provisão.
 */
export function buildAllocationCostSummaries(input: {
  nodes: readonly AllocationCostNode[];
  occupiedPositionIds: ReadonlySet<string>;
  openVacancyCountByPosition: ReadonlyMap<string, number>;
  roleCostByRoleId: ReadonlyMap<string, RoleCost>;
}): Map<string, AllocationCostSummary> {
  const childrenByParent = new Map<string, AllocationCostNode[]>();
  const nodesById = new Map(input.nodes.map((node) => [node.id, node]));
  const locationIdForNode = (nodeId: string): string | null => {
    let current = nodesById.get(nodeId);
    const visited = new Set<string>();
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      if (current.node_type === "LOCATION") return current.id;
      current = current.parent_id ? nodesById.get(current.parent_id) : undefined;
    }
    return null;
  };
  for (const node of input.nodes) {
    if (!node.parent_id) continue;
    const siblings = childrenByParent.get(node.parent_id) ?? [];
    siblings.push(node);
    childrenByParent.set(node.parent_id, siblings);
  }

  const summaries = new Map<string, AllocationCostSummary>();

  const summarize = (node: AllocationCostNode): AllocationCostSummary => {
    if (node.node_type === "POSITION") {
      if (!node.active) {
        const inactive = { ...EMPTY_ALLOCATION_COST };
        summaries.set(node.id, inactive);
        return inactive;
      }
      const occupied = input.occupiedPositionIds.has(node.id) ? 1 : 0;
      const locationId = locationIdForNode(node.id);
      const roleCost =
        node.role_id && locationId
          ? input.roleCostByRoleId.get(roleCostMapKey(node.role_id, locationId))
          : undefined;
      const monthly = roleCost?.configured ? roleCost.monthlyTotal : 0;
      const summary: AllocationCostSummary = {
        positions: 1,
        occupied,
        vacant: occupied ? 0 : 1,
        pendingRole: roleCost?.configured ? 0 : 1,
        allocatedMonthly: occupied ? monthly : 0,
        provisionMonthly: occupied ? 0 : monthly,
        totalMonthly: monthly,
        openVacancies: input.openVacancyCountByPosition.get(node.id) ?? 0,
      };
      summaries.set(node.id, summary);
      return summary;
    }

    const total = (childrenByParent.get(node.id) ?? []).reduce<AllocationCostSummary>(
      (accumulator, child) => {
        const childSummary = summarize(child);
        return {
          positions: accumulator.positions + childSummary.positions,
          occupied: accumulator.occupied + childSummary.occupied,
          vacant: accumulator.vacant + childSummary.vacant,
          pendingRole: accumulator.pendingRole + childSummary.pendingRole,
          allocatedMonthly: roundMoney(accumulator.allocatedMonthly + childSummary.allocatedMonthly),
          provisionMonthly: roundMoney(accumulator.provisionMonthly + childSummary.provisionMonthly),
          totalMonthly: roundMoney(accumulator.totalMonthly + childSummary.totalMonthly),
          openVacancies: accumulator.openVacancies + childSummary.openVacancies,
        };
      },
      { ...EMPTY_ALLOCATION_COST },
    );
    const summary = node.active ? total : { ...EMPTY_ALLOCATION_COST };
    summaries.set(node.id, summary);
    return summary;
  };

  for (const root of input.nodes.filter((node) => !node.parent_id)) {
    summarize(root);
  }
  return summaries;
}

// ------------------------------------------------------------------
// DRE: somente funcionários alocados
// ------------------------------------------------------------------

export type DreEmployeeInput = {
  id: string;
  name: string;
  allocation_position_id: string | null;
  /** 140: vínculo ativo na nova estrutura. Prevalece sobre a árvore antiga. */
  workforce_assignment?: {
    clientId: string;
    locationId: string;
    areaId: string | null;
    areaName: string;
    shiftName: string | null;
    roleId: string | null;
  } | null;
};

export type DreRow = {
  clientId: string;
  clientName: string;
  locationId: string | null;
  locationName: string;
  areaId: string | null;
  areaName: string;
  shiftName: string | null;
  employees: number;
  employeesWithoutRole: number;
  monthlyCost: number;
  costPerEmployee: number;
};

export type DreResult = {
  rows: DreRow[];
  totals: {
    employees: number;
    employeesWithoutRole: number;
    monthlyCost: number;
    costPerEmployee: number;
  };
};

/**
 * Consolida o custo dos funcionários alocados por cliente, obra (local),
 * turno e área. Posições vagas e provisões NÃO entram na DRE.
 */
export function buildDre(input: {
  nodes: readonly (AllocationCostNode & { name: string })[];
  employees: readonly DreEmployeeInput[];
  roleCostByRoleId: ReadonlyMap<string, RoleCost>;
}): DreResult {
  const byId = new Map(input.nodes.map((node) => [node.id, node]));
  const buckets = new Map<string, DreRow>();

  const accumulate = (entry: {
    clientId: string;
    clientName: string;
    locationId: string;
    locationName: string;
    areaId: string | null;
    areaName: string;
    shiftName: string | null;
    roleId: string | null;
    employees: number;
  }) => {
    const roleCost = entry.roleId
      ? input.roleCostByRoleId.get(roleCostMapKey(entry.roleId, entry.locationId))
      : undefined;
    const configured = roleCost?.configured ?? false;
    const key = `${entry.clientId}|${entry.locationId}|${entry.areaId ?? ""}|${entry.shiftName ?? ""}`;
    const bucket =
      buckets.get(key) ??
      ({
        clientId: entry.clientId,
        clientName: entry.clientName,
        locationId: entry.locationId,
        locationName: entry.locationName,
        areaId: entry.areaId,
        areaName: entry.areaName,
        shiftName: entry.shiftName,
        employees: 0,
        employeesWithoutRole: 0,
        monthlyCost: 0,
        costPerEmployee: 0,
      } satisfies DreRow);

    bucket.employees += entry.employees;
    bucket.employeesWithoutRole += configured ? 0 : entry.employees;
    bucket.monthlyCost = roundMoney(
      bucket.monthlyCost + (configured ? roleCost!.monthlyTotal * entry.employees : 0),
    );
    buckets.set(key, bucket);
  };

  for (const employee of input.employees) {
    // 140: quem foi transferido para a nova estrutura é lido por ela; a
    // posição antiga já foi liberada na mesma transação.
    if (employee.workforce_assignment) {
      const assignment = employee.workforce_assignment;
      const client = byId.get(assignment.clientId);
      const location = byId.get(assignment.locationId);
      if (!client || !location) continue;
      accumulate({
        clientId: client.id,
        clientName: client.name,
        locationId: location.id,
        locationName: location.name,
        areaId: assignment.areaId,
        areaName: assignment.areaName,
        shiftName: assignment.shiftName,
        roleId: assignment.roleId,
        employees: 1,
      });
      continue;
    }

    if (!employee.allocation_position_id) continue;
    const position = byId.get(employee.allocation_position_id);
    if (!position || position.node_type !== "POSITION") continue;

    let area: (AllocationCostNode & { name: string }) | undefined;
    let shift: (AllocationCostNode & { name: string }) | undefined;
    let location: (AllocationCostNode & { name: string }) | undefined;
    let client: (AllocationCostNode & { name: string }) | undefined;

    let current: (AllocationCostNode & { name: string }) | undefined = position;
    const visited = new Set<string>();
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      if (current.node_type === "AREA") area = current;
      if (current.node_type === "SHIFT") shift = current;
      if (current.node_type === "LOCATION") location = current;
      if (current.node_type === "CLIENT") client = current;
      current = current.parent_id ? byId.get(current.parent_id) : undefined;
    }
    if (!client || !location) continue;

    accumulate({
      clientId: client.id,
      clientName: client.name,
      locationId: location.id,
      locationName: location.name,
      areaId: area?.id ?? null,
      areaName: area?.name ?? "Sem área",
      shiftName: shift?.name ?? null,
      roleId: position.role_id ?? null,
      employees: 1,
    });
  }

  const rows = [...buckets.values()]
    .map((row) => ({
      ...row,
      costPerEmployee: roundMoney(row.monthlyCost / Math.max(row.employees, 1)),
    }))
    .sort((left, right) =>
      `${left.clientName} ${left.locationName} ${left.shiftName ?? ""} ${left.areaName}`.localeCompare(
        `${right.clientName} ${right.locationName} ${right.shiftName ?? ""} ${right.areaName}`,
        "pt-BR",
      ),
    );

  const totals = rows.reduce(
    (accumulator, row) => ({
      employees: accumulator.employees + row.employees,
      employeesWithoutRole: accumulator.employeesWithoutRole + row.employeesWithoutRole,
      monthlyCost: roundMoney(accumulator.monthlyCost + row.monthlyCost),
      costPerEmployee: 0,
    }),
    { employees: 0, employeesWithoutRole: 0, monthlyCost: 0, costPerEmployee: 0 },
  );
  totals.costPerEmployee = roundMoney(totals.monthlyCost / Math.max(totals.employees, 1));

  return { rows, totals };
}
