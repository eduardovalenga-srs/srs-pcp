import { capabilitiesFor, type Capability } from "@/lib/auth/permissions";
import type { Role } from "@/lib/constants/orders";

/**
 * Catálogo de acessos personalizados (migration 101).
 *
 * O papel (`profiles.role`) continua existindo como perfil-modelo legado.
 * A autorização efetiva usa as permissões abaixo, resolvidas por
 * perfil-modelo + overrides individuais e limitadas pelo tipo de conta.
 */

export const ACCOUNT_TYPES = ["INTERNAL", "EXTERNAL"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  INTERNAL: "Usuário interno",
  EXTERNAL: "Usuário externo (cliente)",
};

/** Operações granulares de RH (não existiam como capabilities). */
export type RhPermissionKey =
  | "rh.employees.view"
  | "rh.employees.create"
  | "rh.employees.edit"
  | "rh.employees.import"
  | "rh.employees.dismissal.manage"
  | "rh.employees.remuneration.view"
  | "rh.employees.remuneration.import"
  | "rh.allocations.view"
  | "rh.allocations.create_client"
  | "rh.allocations.create_location"
  | "rh.allocations.create_shift"
  | "rh.allocations.create_area"
  | "rh.allocations.create_work_center"
  | "rh.allocations.create_position"
  | "rh.allocations.manage_exceptions"
  | "rh.allocations.edit"
  | "rh.allocations.deactivate"
  | "rh.allocations.delete"
  | "rh.allocations.assign"
  // 134: cada item de menu tem permissões próprias. As chaves amplas antigas
  // ficam apenas para compatibilidade dos gates legados no banco.
  | "rh.obras.view"
  | "rh.obras.manage"
  | "rh.subobras.view"
  | "rh.subobras.manage"
  | "rh.cargos.view"
  | "rh.cargos.manage"
  | "rh.encargos.view"
  | "rh.encargos.manage"
  | "rh.provisoes.view"
  | "rh.provisoes.manage"
  | "rh.tributos.view"
  | "rh.tributos.manage"
  | "rh.beneficios.view"
  | "rh.beneficios.manage"
   | "rh.despesas.view"
   | "rh.despesas.manage"
   | "rh.epis.view"
   | "rh.epis.manage"
   | "rh.clients.view"
  | "rh.clients.manage"
  | "rh.costs.view"
  | "rh.costs.manage"
  | "gerencial.dre.view"
  | "gerencial.dre_costs.view";

export type PermissionKey = Capability | RhPermissionKey;

export interface PermissionDefinition {
  key: PermissionKey;
  label: string;
  /** Tipos de conta que podem receber a permissão. */
  accountTypes: readonly AccountType[];
}

const INTERNAL_ONLY: readonly AccountType[] = ["INTERNAL"];
const EVERYONE: readonly AccountType[] = ["INTERNAL", "EXTERNAL"];

/**
 * Permissões exclusivas do escopo externo nesta primeira entrega:
 * consultar funcionários/alocações e criar níveis da própria operação.
 */
export const EXTERNAL_PERMISSION_KEYS: readonly PermissionKey[] = [
  "rh.employees.view",
  "rh.allocations.view",
  "rh.allocations.create_location",
  "rh.allocations.create_shift",
  "rh.allocations.create_area",
  "rh.allocations.create_work_center",
  "rh.allocations.create_position",
  "rh.recruitment.view",
];

const PERMISSION_DEFINITIONS: readonly PermissionDefinition[] = [
  // Produção / pedidos
  { key: "production.view", label: "Produção — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "production.edit", label: "Produção — editar", accountTypes: INTERNAL_ONLY },
  { key: "production.update_status", label: "Produção — atualizar status", accountTypes: INTERNAL_ONLY },
  { key: "production.view_history", label: "Produção — ver histórico", accountTypes: INTERNAL_ONLY },
  { key: "orders.view", label: "Pedidos — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "orders.create", label: "Pedidos — criar", accountTypes: INTERNAL_ONLY },
  { key: "orders.edit", label: "Pedidos — editar", accountTypes: INTERNAL_ONLY },
  { key: "orders.delete", label: "Pedidos — excluir", accountTypes: INTERNAL_ONLY },
  { key: "dashboard.view", label: "Dashboard — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "import.access", label: "Importação de OF", accountTypes: INTERNAL_ONLY },
  { key: "processes.view", label: "Processos — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "processes.manage", label: "Processos — gerenciar", accountTypes: INTERNAL_ONLY },
  { key: "settings.manage", label: "Configurações — acessar", accountTypes: INTERNAL_ONLY },
  { key: "users.manage", label: "Usuários — gerenciar", accountTypes: INTERNAL_ONLY },
  { key: "romaneio.view", label: "Romaneio — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "romaneio.edit", label: "Romaneio — editar", accountTypes: INTERNAL_ONLY },
  { key: "menu.gestao", label: "Menu: Gestão de OF", accountTypes: INTERNAL_ONLY },
  { key: "menu.dashboard", label: "Menu: Dashboard", accountTypes: INTERNAL_ONLY },
  { key: "menu.processes", label: "Menu: Processos", accountTypes: INTERNAL_ONLY },
  { key: "menu.product_groups", label: "Menu: Grupos de produtos", accountTypes: INTERNAL_ONLY },
  { key: "menu.fabrica1", label: "Menu: Fábrica 1", accountTypes: INTERNAL_ONLY },
  { key: "fabrica2.view", label: "Fábrica 2 — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "menu.fabrica2", label: "Menu: Fábrica 2", accountTypes: INTERNAL_ONLY },
  { key: "menu.settings", label: "Menu: Configurações", accountTypes: INTERNAL_ONLY },
  { key: "menu.romaneio", label: "Menu: Romaneio", accountTypes: INTERNAL_ONLY },
  { key: "menu.recebimento_mp", label: "Menu: Recebimento MP", accountTypes: INTERNAL_ONLY },
  { key: "mp_receipt.edit", label: "Recebimento MP — editar", accountTypes: INTERNAL_ONLY },
  { key: "menu.sequenciamento", label: "Menu: Sequenciamento", accountTypes: INTERNAL_ONLY },
  // RH — funcionários
  { key: "rh.employees.view", label: "Funcionários — visualizar", accountTypes: EVERYONE },
  { key: "rh.employees.create", label: "Funcionários — cadastrar", accountTypes: INTERNAL_ONLY },
  { key: "rh.employees.edit", label: "Funcionários — editar", accountTypes: INTERNAL_ONLY },
  { key: "rh.employees.import", label: "Funcionários — importar", accountTypes: INTERNAL_ONLY },
  {
    key: "rh.employees.dismissal.manage",
    label: "Funcionários — gerenciar desligamentos",
    accountTypes: INTERNAL_ONLY,
  },
  { key: "rh.employees.remuneration.view", label: "Remuneração — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "rh.employees.remuneration.import", label: "Remuneração — importar", accountTypes: INTERNAL_ONLY },
  // RH — alocações
  { key: "rh.allocations.view", label: "Alocações — visualizar", accountTypes: EVERYONE },
  { key: "rh.allocations.create_client", label: "Alocações — criar obra", accountTypes: INTERNAL_ONLY },
  { key: "rh.allocations.create_location", label: "Alocações — criar local", accountTypes: EVERYONE },
  { key: "rh.allocations.create_shift", label: "Alocações — criar turno", accountTypes: EVERYONE },
  { key: "rh.allocations.create_area", label: "Alocações — criar área", accountTypes: EVERYONE },
  {
    key: "rh.allocations.create_work_center",
    label: "Alocações — criar centro de trabalho",
    accountTypes: EVERYONE,
  },
  { key: "rh.allocations.create_position", label: "Alocações — criar posição", accountTypes: EVERYONE },
  {
    key: "rh.allocations.manage_exceptions",
    label: "Alocações — exceções de migração",
    accountTypes: INTERNAL_ONLY,
  },
  { key: "rh.allocations.edit", label: "Alocações — editar itens", accountTypes: INTERNAL_ONLY },
  { key: "rh.allocations.deactivate", label: "Alocações — inativar/reativar", accountTypes: INTERNAL_ONLY },
  { key: "rh.allocations.delete", label: "Alocações — excluir estrutura", accountTypes: INTERNAL_ONLY },
  { key: "rh.allocations.assign", label: "Alocações — alocar/transferir funcionário", accountTypes: INTERNAL_ONLY },
  // RH — recrutamento
  { key: "rh.recruitment.view", label: "Vagas — visualizar", accountTypes: EVERYONE },
  { key: "rh.recruitment.manage", label: "Vagas — gerenciar", accountTypes: INTERNAL_ONLY },
  // RH — cadastros por item de menu (migração 134)
  { key: "rh.obras.view", label: "Obras — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "rh.obras.manage", label: "Obras — gerenciar", accountTypes: INTERNAL_ONLY },
  { key: "rh.subobras.view", label: "Sub-obras — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "rh.subobras.manage", label: "Sub-obras — gerenciar", accountTypes: INTERNAL_ONLY },
  { key: "rh.cargos.view", label: "Cargos e salários — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "rh.cargos.manage", label: "Cargos e salários — gerenciar", accountTypes: INTERNAL_ONLY },
  { key: "rh.encargos.view", label: "Encargos — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "rh.encargos.manage", label: "Encargos — gerenciar", accountTypes: INTERNAL_ONLY },
  { key: "rh.provisoes.view", label: "Provisões — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "rh.provisoes.manage", label: "Provisões — gerenciar", accountTypes: INTERNAL_ONLY },
  { key: "rh.tributos.view", label: "Tributos e encargos — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "rh.tributos.manage", label: "Tributos e encargos — gerenciar", accountTypes: INTERNAL_ONLY },
  { key: "rh.beneficios.view", label: "Benefícios — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "rh.beneficios.manage", label: "Benefícios — gerenciar", accountTypes: INTERNAL_ONLY },
  { key: "rh.despesas.view", label: "Outras despesas — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "rh.despesas.manage", label: "Outras despesas — gerenciar", accountTypes: INTERNAL_ONLY },
  { key: "rh.epis.view", label: "EPIs — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "rh.epis.manage", label: "EPIs — gerenciar", accountTypes: INTERNAL_ONLY },
  // RH — chaves amplas legadas de dados (não exibidas no editor).
  { key: "rh.clients.view", label: "Obras/sub-obras — legado", accountTypes: EVERYONE },
  { key: "rh.clients.manage", label: "Obras/sub-obras — gestão legada", accountTypes: INTERNAL_ONLY },
  { key: "rh.costs.view", label: "Custos — legado", accountTypes: EVERYONE },
  { key: "rh.costs.manage", label: "Custos — gestão legada", accountTypes: INTERNAL_ONLY },
  // Gerencial
  { key: "gerencial.dre.view", label: "DRE gerencial — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "gerencial.dre_costs.view", label: "Projeção DRE — visualizar", accountTypes: INTERNAL_ONLY },
  // RH — legado (mantido para compatibilidade das telas antigas)
  { key: "menu.rh", label: "Menu: RH", accountTypes: INTERNAL_ONLY },
  { key: "rh.view", label: "RH (legado) — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "rh.manage", label: "RH (legado) — gerenciar", accountTypes: INTERNAL_ONLY },
  { key: "rh.allocation.view", label: "Alocações (legado) — visualizar", accountTypes: INTERNAL_ONLY },
  { key: "rh.allocation.manage", label: "Alocações (legado) — gerenciar", accountTypes: INTERNAL_ONLY },
];

export const PERMISSIONS: Record<PermissionKey, PermissionDefinition> = Object.fromEntries(
  PERMISSION_DEFINITIONS.map((definition) => [definition.key, definition]),
) as Record<PermissionKey, PermissionDefinition>;

export const ALL_PERMISSION_KEYS = PERMISSION_DEFINITIONS.map(
  (definition) => definition.key,
) as readonly PermissionKey[];

export function isPermissionKey(value: string): value is PermissionKey {
  return Object.prototype.hasOwnProperty.call(PERMISSIONS, value);
}

export function permissionAllowedForAccountType(
  key: PermissionKey,
  accountType: AccountType,
): boolean {
  return PERMISSIONS[key]?.accountTypes.includes(accountType) ?? false;
}

// ------------------------------------------------------------------
// Telas do editor de permissões
// ------------------------------------------------------------------

export interface AccessOperation {
  key: PermissionKey;
  label: string;
}

export interface AccessScreen {
  id: string;
  menu: string;
  label: string;
  description: string;
  /** Permissões necessárias para a tela/menu aparecer. */
  view: readonly PermissionKey[];
  /** Operações de escrita configuráveis. */
  operations: readonly AccessOperation[];
}

export const ACCESS_SCREENS: readonly AccessScreen[] = [
  {
    id: "dashboard",
    menu: "Dashboard",
    label: "Dashboard",
    description: "Indicadores gerais da fábrica.",
    view: ["dashboard.view"],
    operations: [],
  },
  {
    id: "gestao",
    menu: "Gestão de Fábrica",
    label: "Gestão de OF",
    description: "Pedidos, itens, prazos e entregas.",
    view: ["production.view"],
    operations: [
      { key: "orders.create", label: "Criar pedidos" },
      { key: "orders.edit", label: "Editar pedidos" },
      { key: "orders.delete", label: "Excluir pedidos" },
      { key: "production.edit", label: "Editar produção" },
      { key: "production.update_status", label: "Atualizar status" },
      { key: "production.view_history", label: "Ver histórico" },
    ],
  },
  {
    id: "fabrica1",
    menu: "Gestão de Fábrica",
    label: "Fábrica 1",
    description: "Itens filhos, materiais e processos.",
    view: ["menu.fabrica1"],
    operations: [
      { key: "production.edit", label: "Editar produção" },
      { key: "production.update_status", label: "Atualizar status" },
    ],
  },
  {
    id: "fabrica2",
    menu: "Gestão de Fábrica",
    label: "Fábrica 2",
    description: "Réplica da gestão fabril na Fábrica 2.",
    view: ["fabrica2.view"],
    operations: [{ key: "production.update_status", label: "Atualizar status" }],
  },
  {
    id: "romaneio",
    menu: "Gestão de Fábrica",
    label: "Romaneio",
    description: "Expedição e conferência de carga.",
    // `menu.romaneio` é a chave legada dos perfis-modelo. Gerenciá-la junto
    // com a permissão da tela evita que "Sem acesso" deixe o menu legado ativo.
    view: ["romaneio.view", "menu.romaneio"],
    operations: [{ key: "romaneio.edit", label: "Criar/editar romaneio" }],
  },
  {
    id: "recebimento",
    menu: "Gestão de Fábrica",
    label: "Recebimento MP",
    description: "Recebimento de matéria-prima.",
    view: ["menu.recebimento_mp"],
    operations: [{ key: "mp_receipt.edit", label: "Registrar recebimento" }],
  },
  {
    id: "sequenciamento",
    menu: "Gestão de Fábrica",
    label: "Sequenciamento",
    description: "Fila de produção por processo.",
    view: ["menu.sequenciamento"],
    operations: [{ key: "production.edit", label: "Gravar sequenciamento" }],
  },
  {
    id: "processos",
    menu: "Gestão de Fábrica",
    label: "Processos",
    description: "Catálogo de processos fabris.",
    view: ["processes.view"],
    operations: [{ key: "processes.manage", label: "Cadastrar/editar processos" }],
  },
  {
    id: "grupos",
    menu: "Gestão de Fábrica",
    label: "Grupos de produtos",
    description: "Grupos, itens e capacidades.",
    view: ["menu.product_groups"],
    operations: [],
  },
  {
    id: "importacao",
    menu: "Gestão de Fábrica",
    label: "Importação de OF",
    description: "Importar planilhas/PDF de ordens.",
    view: ["import.access"],
    operations: [],
  },
  {
    id: "employees",
    menu: "RH",
    label: "Funcionários",
    description: "Lista e cadastro de funcionários.",
    view: ["rh.employees.view"],
    operations: [
      { key: "rh.employees.create", label: "Cadastrar funcionário" },
      { key: "rh.employees.edit", label: "Editar funcionário" },
      { key: "rh.employees.dismissal.manage", label: "Marcar desligamento" },
    ],
  },
  {
    id: "employee-import",
    menu: "Cadastros",
    label: "Importar funcionários",
    description: "Importação do cadastro de funcionários.",
    view: ["rh.employees.import"],
    operations: [],
  },
  {
    id: "employee-remuneration-view",
    menu: "RH",
    label: "Remuneração",
    description: "Visualizar a remuneração importada da folha.",
    view: ["rh.employees.remuneration.view"],
    operations: [],
  },
  {
    id: "employee-remuneration-import",
    menu: "Cadastros",
    label: "Importar remuneração",
    description: "Importar remunerações da folha sem conceder leitura da coluna salarial.",
    view: ["rh.employees.remuneration.import"],
    operations: [],
  },
  {
    id: "allocations",
    menu: "RH",
    label: "Alocações",
    description: "Estrutura obra → sub-obra → área → turno → centro de trabalho → posição.",
    view: ["rh.allocations.view"],
    operations: [
      { key: "rh.allocations.create_client", label: "Criar obra" },
      { key: "rh.allocations.create_location", label: "Criar sub-obra" },
      { key: "rh.allocations.create_shift", label: "Criar turno" },
      { key: "rh.allocations.create_area", label: "Criar área" },
      { key: "rh.allocations.create_work_center", label: "Criar centro de trabalho" },
      { key: "rh.allocations.create_position", label: "Criar posição" },
      { key: "rh.allocations.edit", label: "Editar itens" },
      { key: "rh.allocations.deactivate", label: "Inativar/reativar" },
      { key: "rh.allocations.delete", label: "Excluir estrutura" },
      { key: "rh.allocations.assign", label: "Alocar/transferir funcionário" },
      { key: "rh.allocations.manage_exceptions", label: "Registrar exceções de migração" },
    ],
  },
  {
    id: "vacancies",
    menu: "RH",
    label: "Vagas",
    description: "Vagas e candidatos do recrutamento.",
    view: ["rh.recruitment.view"],
    operations: [{ key: "rh.recruitment.manage", label: "Gerenciar vagas" }],
  },
  {
    id: "clients",
    menu: "Cadastros",
    label: "Obras",
    description: "Cadastro das obras principais.",
    view: ["rh.obras.view"],
    operations: [{ key: "rh.obras.manage", label: "Gerenciar obras" }],
  },
  {
    id: "locations",
    menu: "Cadastros",
    label: "Sub-Obras",
    description: "Cadastro das sub-obras.",
    view: ["rh.subobras.view"],
    operations: [{ key: "rh.subobras.manage", label: "Gerenciar sub-obras" }],
  },
  {
    id: "workforce-roles",
    menu: "RH",
    label: "Cargos e salários",
    description: "Cargos, funções, níveis e parâmetros associados.",
    view: ["rh.cargos.view"],
    operations: [{ key: "rh.cargos.manage", label: "Gerenciar cargos e salários" }],
  },
  {
    id: "charges",
    menu: "Cadastros",
    label: "Encargos",
    description: "Tabelas de encargos patronais e seus componentes.",
    view: ["rh.encargos.view"],
    operations: [{ key: "rh.encargos.manage", label: "Gerenciar encargos" }],
  },
  {
    id: "provisions",
    menu: "Cadastros",
    label: "Provisões",
    description: "Tabelas de provisões trabalhistas e seus componentes.",
    view: ["rh.provisoes.view"],
    operations: [{ key: "rh.provisoes.manage", label: "Gerenciar provisões" }],
  },
  {
    id: "benefits",
    menu: "Cadastros",
    label: "Benefícios",
    description: "Tabelas de benefícios e suas vinculações.",
    view: ["rh.beneficios.view"],
    operations: [{ key: "rh.beneficios.manage", label: "Gerenciar benefícios" }],
  },
  {
    id: "other-expenses",
    menu: "Cadastros",
    label: "Outras despesas",
    description: "Componentes de custo classificados como outras despesas.",
    view: ["rh.despesas.view"],
    operations: [{ key: "rh.despesas.manage", label: "Gerenciar outras despesas" }],
  },
  {
    id: "epis",
    menu: "RH",
    label: "EPIs",
    description: "Catálogo de EPIs e requisitos por cargo.",
    view: ["rh.epis.view"],
    operations: [{ key: "rh.epis.manage", label: "Gerenciar EPIs e vínculos por cargo" }],
  },
  {
    id: "dre",
    menu: "Gerencial",
    label: "DRE de mão de obra",
    description: "Custo mensal dos funcionários alocados por obra/sub-obra.",
    view: ["gerencial.dre.view"],
    operations: [],
  },
  {
    id: "dre-costs",
    menu: "Gerencial",
    label: "Projeção DRE",
    description: "Folha importada, encargos, provisões e benefícios por obra/sub-obra.",
    view: ["gerencial.dre_costs.view"],
    operations: [],
  },
  {
    id: "settings",
    menu: "Configurações",
    label: "Usuários e configurações",
    description: "Cadastro de usuários e catálogos do sistema.",
    view: ["settings.manage"],
    operations: [{ key: "users.manage", label: "Gerenciar usuários" }],
  },
];

export function screenKeys(screen: AccessScreen): PermissionKey[] {
  return [...screen.view, ...screen.operations.map((operation) => operation.key)];
}

export interface ScreenSelection {
  view: boolean;
  operations: PermissionKey[];
}

export function screenSelection(
  screen: AccessScreen,
  permissions: readonly string[],
): ScreenSelection {
  const granted = new Set(permissions);
  return {
    view: screen.view.some((key) => granted.has(key)),
    operations: screen.operations
      .filter((operation) => granted.has(operation.key))
      .map((operation) => operation.key),
  };
}

/** Aplica a seleção de uma tela mantendo as permissões das outras telas. */
export function applyScreenSelection(
  permissions: readonly string[],
  screen: AccessScreen,
  selection: ScreenSelection,
  accountType: AccountType,
): PermissionKey[] {
  const managed = new Set(screenKeys(screen));
  const next = new Set<PermissionKey>();
  for (const key of permissions) {
    if (!isPermissionKey(key)) continue;
    if (managed.has(key)) continue;
    if (!permissionAllowedForAccountType(key, accountType)) continue;
    next.add(key);
  }

  if (selection.view) {
    for (const key of screen.view) {
      if (permissionAllowedForAccountType(key, accountType)) next.add(key);
    }
  }
  for (const key of selection.operations) {
    if (
      managed.has(key) &&
      permissionAllowedForAccountType(key, accountType) &&
      screen.operations.some((operation) => operation.key === key)
    ) {
      next.add(key);
    }
  }
  return [...next];
}

// ------------------------------------------------------------------
// Contexto resolvido por sessão
// ------------------------------------------------------------------

export interface AccessContext {
  accountType: AccountType;
  permissions: PermissionKey[];
  /** Empresas visíveis para usuários internos. */
  companyCodes: string[];
  /** Obras (raízes CLIENT) visíveis para usuários externos. */
  clientIds: string[];
}

export const EMPTY_ACCESS: AccessContext = {
  accountType: "INTERNAL",
  permissions: [],
  companyCodes: [],
  clientIds: [],
};

export function hasPermission(
  access: { permissions: readonly PermissionKey[] } | null | undefined,
  key: PermissionKey,
): boolean {
  return access?.permissions.includes(key) ?? false;
}

const LEGACY_GROUPED_PERMISSION_KEYS: readonly PermissionKey[] = [
  "menu.rh",
  "rh.clients.view",
  "rh.clients.manage",
  "rh.costs.view",
  "rh.costs.manage",
  "rh.tributos.view",
  "rh.tributos.manage",
];

const RH_OPERATION_VIEW_REQUIREMENTS: Partial<Record<PermissionKey, PermissionKey>> = {
  "rh.employees.create": "rh.employees.view",
  "rh.employees.edit": "rh.employees.view",
  "rh.employees.dismissal.manage": "rh.employees.view",
  "rh.allocations.create_client": "rh.allocations.view",
  "rh.allocations.create_location": "rh.allocations.view",
  "rh.allocations.create_shift": "rh.allocations.view",
  "rh.allocations.create_area": "rh.allocations.view",
  "rh.allocations.create_work_center": "rh.allocations.view",
  "rh.allocations.create_position": "rh.allocations.view",
  "rh.allocations.manage_exceptions": "rh.allocations.view",
  "rh.allocations.edit": "rh.allocations.view",
  "rh.allocations.deactivate": "rh.allocations.view",
  "rh.allocations.delete": "rh.allocations.view",
  "rh.allocations.assign": "rh.allocations.view",
  "rh.recruitment.manage": "rh.recruitment.view",
  "rh.obras.manage": "rh.obras.view",
  "rh.subobras.manage": "rh.subobras.view",
  "rh.cargos.manage": "rh.cargos.view",
  "rh.tributos.manage": "rh.tributos.view",
  "rh.encargos.manage": "rh.encargos.view",
  "rh.provisoes.manage": "rh.provisoes.view",
  "rh.beneficios.manage": "rh.beneficios.view",
  "rh.despesas.manage": "rh.despesas.view",
  "rh.epis.manage": "rh.epis.view",
};

export function permissionPrerequisites(key: PermissionKey): PermissionKey[] {
  const view = RH_OPERATION_VIEW_REQUIREMENTS[key];
  return view ? [view] : [];
}

/** Expande permissões amplas já existentes em permissões específicas. */
export function expandLegacyAccessPermissions(
  input: readonly PermissionKey[],
): PermissionKey[] {
  const permissions = new Set<PermissionKey>(input);

  if (permissions.has("rh.clients.view") || permissions.has("rh.clients.manage")) {
    permissions.add("rh.obras.view");
    permissions.add("rh.subobras.view");
  }
  if (permissions.has("rh.clients.manage")) {
    permissions.add("rh.obras.manage");
    permissions.add("rh.subobras.manage");
  }
  if (permissions.has("rh.costs.view") || permissions.has("rh.costs.manage")) {
    for (const key of [
      "rh.cargos.view",
      "rh.encargos.view",
      "rh.provisoes.view",
      "rh.tributos.view",
      "rh.beneficios.view",
      "rh.despesas.view",
      "rh.epis.view",
    ] as const) {
      permissions.add(key);
    }
  }
  if (permissions.has("rh.tributos.view") || permissions.has("rh.tributos.manage")) {
    permissions.add("rh.encargos.view");
    permissions.add("rh.provisoes.view");
  }
  if (permissions.has("rh.tributos.manage")) {
    permissions.add("rh.encargos.manage");
    permissions.add("rh.provisoes.manage");
  }
  if (permissions.has("rh.costs.manage")) {
    for (const key of [
      "rh.cargos.manage",
      "rh.encargos.manage",
      "rh.provisoes.manage",
      "rh.tributos.manage",
      "rh.beneficios.manage",
      "rh.despesas.manage",
      "rh.epis.manage",
    ] as const) {
      permissions.add(key);
    }
  }
  return [...permissions];
}

/**
 * Converte permissões antigas para a configuração por tela e remove os
 * gates amplos/legados do estado editável. `menu.rh` não concede acesso a
 * nenhuma tela específica.
 */
export function permissionsForAccessEditor(
  input: readonly PermissionKey[],
  accountType?: AccountType,
): PermissionKey[] {
  const permissions = new Set(
    expandLegacyAccessPermissions(input).filter(
    (key) =>
      !LEGACY_GROUPED_PERMISSION_KEYS.includes(key) &&
      key !== "rh.view" &&
      key !== "rh.manage",
    ),
  );
  for (const [operation, view] of Object.entries(RH_OPERATION_VIEW_REQUIREMENTS) as [
    PermissionKey,
    PermissionKey,
  ][]) {
    if (permissions.has(operation)) permissions.add(view);
  }
  return [...permissions].filter(
    (key) => !accountType || permissionAllowedForAccountType(key, accountType),
  );
}

export function isExternalAccess(
  access: Pick<AccessContext, "accountType"> | null | undefined,
): boolean {
  return access?.accountType === "EXTERNAL";
}

/**
 * Permissões padrão por papel legado. Mantém o comportamento atual e serve
 * de fallback quando o contexto do banco não está disponível.
 */
export function roleDefaultPermissions(role: Role | null | undefined): PermissionKey[] {
  if (!role) return [];
  if (role === "ADMIN") return [...ALL_PERMISSION_KEYS];

  const legacy = new Set<Capability>(capabilitiesFor(role));
  const permissions = new Set<PermissionKey>(legacy);

  if (legacy.has("rh.view")) permissions.add("rh.employees.view");
  if (legacy.has("rh.manage")) {
    permissions.add("rh.employees.create");
    permissions.add("rh.employees.edit");
    permissions.add("rh.employees.import");
  }
  if (legacy.has("rh.allocation.view")) permissions.add("rh.allocations.view");
  if (legacy.has("rh.allocation.manage")) {
    permissions.add("rh.allocations.create_client");
    permissions.add("rh.allocations.create_location");
    permissions.add("rh.allocations.create_shift");
    permissions.add("rh.allocations.create_area");
    permissions.add("rh.allocations.create_work_center");
    permissions.add("rh.allocations.create_position");
    permissions.add("rh.allocations.edit");
    permissions.add("rh.allocations.deactivate");
    permissions.add("rh.allocations.delete");
    permissions.add("rh.allocations.assign");
    permissions.add("rh.allocations.manage_exceptions");
  }
  // 119: gestão de custos/cadastros acompanha a gestão de alocações.
  if (legacy.has("rh.allocation.manage")) {
    permissions.add("rh.clients.view");
    permissions.add("rh.clients.manage");
    permissions.add("rh.costs.view");
    permissions.add("rh.costs.manage");
    permissions.add("gerencial.dre.view");
  }
  return expandLegacyAccessPermissions([...permissions]);
}

/** Configuração inicial de acesso derivada do papel (perfil-modelo). */
export function defaultAccessConfig(
  role: Role | null | undefined,
  accountType: AccountType = "INTERNAL",
): AccessConfig {
  return {
    accountType,
    accessProfileId: null,
    permissions: permissionsForAccessEditor(roleDefaultPermissions(role), accountType),
    clientIds: [],
    workforceWorkIds: [],
    companyCodes: [],
  };
}

/** Rotas em ordem de navegação, para encontrar a primeira tela autorizada. */
const HOME_ROUTES: readonly { permission: PermissionKey; href: string }[] = [
  // Mantém a prioridade fabril histórica dos perfis internos.
  { permission: "production.view", href: "/gestao-entregas" },
  { permission: "fabrica2.view", href: "/fabrica-2" },
  { permission: "menu.fabrica1", href: "/fabrica-1" },
  { permission: "dashboard.view", href: "/dashboard" },
  { permission: "romaneio.view", href: "/romaneio" },
  { permission: "menu.recebimento_mp", href: "/recebimento-mp" },
  { permission: "menu.sequenciamento", href: "/sequenciamento" },
  { permission: "processes.view", href: "/processos" },
  { permission: "menu.product_groups", href: "/grupos-produtos" },
  // RH — mesma ordem dos itens visíveis no menu.
  { permission: "rh.recruitment.view", href: "/rh/vagas" },
  { permission: "rh.cargos.view", href: "/rh/cargos" },
  { permission: "rh.epis.view", href: "/rh/epis" },
  { permission: "rh.employees.view", href: "/rh/funcionarios" },
  { permission: "rh.allocations.view", href: "/rh/alocacoes" },
  // Gerencial e Cadastros.
  { permission: "gerencial.dre.view", href: "/gerencial/dre" },
  { permission: "gerencial.dre_costs.view", href: "/gerencial/dre-custos" },
  { permission: "rh.obras.view", href: "/rh/clientes" },
  { permission: "rh.subobras.view", href: "/rh/obras" },
  { permission: "rh.encargos.view", href: "/rh/encargos" },
  { permission: "rh.provisoes.view", href: "/rh/provisoes" },
  { permission: "rh.beneficios.view", href: "/rh/beneficios" },
  { permission: "rh.despesas.view", href: "/rh/outras-despesas" },
  { permission: "rh.employees.import", href: "/rh/funcionarios/importacao" },
  {
    permission: "rh.employees.remuneration.import",
    href: "/rh/funcionarios/remuneracao/importacao",
  },
  { permission: "import.access", href: "/importacao" },
];

const EXTERNAL_HOME_ROUTES: readonly { permission: PermissionKey; href: string }[] = [
  { permission: "rh.recruitment.view", href: "/rh/vagas" },
  { permission: "rh.employees.view", href: "/rh/funcionarios" },
  { permission: "rh.allocations.view", href: "/rh/alocacoes" },
];

function firstPermittedHome(
  permissions: readonly PermissionKey[],
  routes: readonly { permission: PermissionKey; href: string }[],
): string {
  const granted = new Set(permissions);
  return routes.find((route) => granted.has(route.permission))?.href ?? "/acesso-negado";
}

/** Primeira rota coerente com o acesso efetivo do usuário. */
export function homePathForAccess(
  access: Pick<AccessContext, "accountType" | "permissions"> | null | undefined,
  role: Role | null | undefined,
): string {
  if (access?.accountType === "EXTERNAL") {
    if (access.permissions) return firstPermittedHome(access.permissions, EXTERNAL_HOME_ROUTES);
    return "/rh/alocacoes";
  }
  if (access?.permissions) return firstPermittedHome(access.permissions, HOME_ROUTES);

  // Fallback para callers legados que ainda não fornecem o contexto de acesso.
  if (role && !roleDefaultPermissions(role).includes("production.view")) {
    return role === "OPERADOR_F2" ? "/fabrica-2" : "/fabrica-1";
  }
  return "/gestao-entregas";
}

// ------------------------------------------------------------------
// Validação da configuração salva pelo ADMIN
// ------------------------------------------------------------------

export interface AccessConfig {
  accountType: AccountType;
  accessProfileId: string | null;
  permissions: PermissionKey[];
  clientIds: string[];
  workforceWorkIds: string[];
  companyCodes: string[];
}

export type AccessConfigValidation =
  | { ok: true; value: AccessConfig }
  | { ok: false; message: string };

export function normalizeAccessConfig(input: {
  accountType?: string | null;
  accessProfileId?: string | null;
  permissions?: readonly string[] | null;
  clientIds?: readonly string[] | null;
  workforceWorkIds?: readonly string[] | null;
  companyCodes?: readonly string[] | null;
}): AccessConfigValidation {
  const accountType = (input.accountType ?? "INTERNAL") as AccountType;
  if (!ACCOUNT_TYPES.includes(accountType)) {
    return { ok: false, message: "Tipo de conta inválido." };
  }

  const permissions: PermissionKey[] = [];
  for (const raw of input.permissions ?? []) {
    if (!isPermissionKey(raw)) {
      return { ok: false, message: `Permissão desconhecida: ${raw}.` };
    }
    if (!permissionAllowedForAccountType(raw, accountType)) {
      return {
        ok: false,
        message: `A permissão "${PERMISSIONS[raw].label}" não está disponível para este tipo de conta.`,
      };
    }
    if (!permissions.includes(raw)) permissions.push(raw);
  }

  const clientIds = [...new Set((input.clientIds ?? []).filter(Boolean))];
  const workforceWorkIds = [...new Set((input.workforceWorkIds ?? []).filter(Boolean))];
  const companyCodes = [...new Set((input.companyCodes ?? []).filter(Boolean))];

  if (accountType === "EXTERNAL") {
    if (clientIds.length === 0 && workforceWorkIds.length === 0) {
      return { ok: false, message: "Selecione ao menos uma obra de uma das estruturas para o usuário externo." };
    }
    if (companyCodes.length > 0) {
      return { ok: false, message: "Usuário externo não possui escopo por empresa empregadora." };
    }
  }

  const normalizedPermissions = permissionsForAccessEditor(permissions, accountType);

  if (accountType === "EXTERNAL" && normalizedPermissions.length === 0) {
    return { ok: false, message: "Conceda ao menos a visualização de funcionários ou alocações." };
  }

  return {
    ok: true,
    value: {
      accountType,
      accessProfileId: input.accessProfileId || null,
      permissions: normalizedPermissions,
      clientIds,
      workforceWorkIds: accountType === "EXTERNAL" ? workforceWorkIds : [],
      companyCodes,
    },
  };
}
