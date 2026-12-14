import {
  Boxes,
  BriefcaseBusiness,
  Building2,
  ChartColumn,
  CircleDollarSign,
  ClipboardList,
  FileUp,
  Factory,
  Gift,
  HardHat,
  LayoutDashboard,
  ListOrdered,
  MapPin,
  Network,
  PackageCheck,
  Receipt,
  Truck,
  UserRound,
  Users,
  Wallet,
  Warehouse,
  Workflow,
} from "lucide-react";

import { can, type Capability } from "@/lib/auth/permissions";
import {
  roleDefaultPermissions,
  type PermissionKey,
} from "@/lib/auth/access";
import type { Role } from "@/lib/constants/orders";

/** Ícone de navegação. */
export type NavIcon = typeof Factory;

/**
 * Item de primeiro nível — uma rota direta, sem sub itens.
 */
export interface NavItem {
  type: "item";
  href: string;
  label: string;
  icon: NavIcon;
  /** Capacidade de menu ausente = sempre visível. */
  capability?: Capability;
  /** 101: permissão efetiva (tem precedência sobre a capability). */
  permission?: PermissionKey;
}

/**
 * Grupo expansível da sidebar (043). Uma capability no GRUPO esconde o bloco
 * inteiro; sem ela, o grupo aparece conforme os itens visíveis.
 */
export interface NavGroup {
  type: "group";
  /** Chave estável — usada no `aria-controls` e no estado expandido. */
  id: string;
  label: string;
  icon: NavIcon;
  capability?: Capability;
  permission?: PermissionKey;
  items: NavEntry[];
}

export type NavEntry = NavItem | NavGroup;

export function isNavGroup(entry: NavEntry): entry is NavGroup {
  return entry.type === "group";
}

/**
 * Árvore de navegação (043) — fonte única da sidebar.
 *
 * NOVOS MÓDULOS (RH, almoxarifado, …): acrescente um `NavGroup` aqui e, se
 * precisar, as capabilities em `permissions.ts`. Nenhum componente muda.
 *
 * Agrupamento de produto: "Gestão de Fábrica" concentra o dia a dia fabril,
 * incluindo os cadastros de processos e grupos de produtos. Os demais
 * cadastros vivem num submenu do Gerencial (junto de RH e obras);
 * módulos que não são fabricação nascem em grupos próprios (RH).
 */
export const NAV_ENTRIES: NavEntry[] = [
  {
    type: "item",
    href: "/dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    permission: "dashboard.view",
  },
  {
    type: "group",
    id: "fabrica",
    label: "Gestão de Fábrica",
    icon: Factory,
    items: [
      {
        type: "item",
        href: "/gestao-entregas",
        label: "Gestão de OF",
        icon: ClipboardList,
        permission: "production.view",
      },
      { type: "item", href: "/fabrica-2", label: "Fábrica 2", icon: Warehouse, permission: "fabrica2.view" },
      { type: "item", href: "/fabrica-1", label: "Fábrica 1", icon: Boxes, capability: "menu.fabrica1" },
      {
        type: "item",
        href: "/romaneio",
        label: "Romaneio",
        icon: Truck,
        // Acesso personalizado usa a permissão da tela. O papel legado
        // OPERADOR_F1 mantém acesso por URL, sem exibir este item no menu.
        capability: "menu.romaneio",
        permission: "romaneio.view",
      },
      // 056/057: recebimento de MP (kg por item filho, com o pai sem
      // filhos como fallback) — a coluna MP das listas é o espelho
      // deste fluxo (pai = agregado dos filhos).
      {
        type: "item",
        href: "/recebimento-mp",
        label: "Recebimento MP",
        icon: PackageCheck,
        capability: "menu.recebimento_mp",
      },
      {
        type: "item",
        href: "/sequenciamento",
        label: "Sequenciamento",
        icon: ListOrdered,
        capability: "menu.sequenciamento",
      },
      {
        type: "item",
        href: "/processos",
        label: "Processos",
        icon: Workflow,
        permission: "processes.view",
      },
      {
        type: "item",
        href: "/grupos-produtos",
        label: "Grupos de Produtos",
        icon: Boxes,
        capability: "menu.product_groups",
      },
    ],
  },
  {
    type: "group",
    id: "rh",
    label: "RH",
    icon: Users,
    items: [
      {
        type: "item",
        href: "/rh/vagas",
        label: "Vagas",
        icon: BriefcaseBusiness,
        permission: "rh.recruitment.view",
      },
      {
        type: "item",
        href: "/rh/cargos",
        label: "Cargos e Salários",
        icon: Wallet,
        permission: "rh.cargos.view",
      },
      {
        type: "item",
        href: "/rh/epis",
        label: "EPIs",
        icon: HardHat,
        permission: "rh.epis.view",
      },
      {
        type: "item",
        href: "/rh/funcionarios",
        label: "Funcionários",
        icon: UserRound,
        permission: "rh.employees.view",
      },
      {
        type: "item",
        href: "/rh/alocacoes",
        label: "Alocações",
        icon: Network,
        permission: "rh.allocations.view",
      },
    ],
  },
  {
    type: "group",
    id: "gerencial",
    label: "Gerencial",
    icon: ChartColumn,
    items: [
      {
        type: "item",
        href: "/gerencial/dre",
        label: "DRE de mão de obra",
        icon: ChartColumn,
        permission: "gerencial.dre.view",
      },
      {
        type: "item",
        href: "/gerencial/dre-custos",
        label: "Projeção DRE",
        icon: ChartColumn,
        permission: "gerencial.dre_costs.view",
      },
      {
        type: "item",
        href: "/gerencial/dre-projecao-custo-func-cargo",
        label: "DRE Projeção Custo Func Cargo",
        icon: ChartColumn,
        permission: "gerencial.dre_costs.view",
      },
      {
        type: "item",
        href: "/gerencial/custo-fun-sal-base",
        label: "Custo Fun Sal Base",
        icon: CircleDollarSign,
        permission: "gerencial.dre_costs.view",
      },
      {
        type: "group",
        id: "cadastros",
        label: "Cadastros",
        icon: ClipboardList,
        items: [
          {
            type: "item",
            href: "/rh/clientes",
            label: "Obras",
            icon: Building2,
            permission: "rh.obras.view",
          },
          {
            type: "item",
            href: "/rh/obras",
            label: "Sub-Obras",
            icon: MapPin,
            permission: "rh.subobras.view",
          },
          {
            type: "item",
            href: "/rh/encargos",
            label: "Encargos",
            icon: Receipt,
            permission: "rh.encargos.view",
          },
          {
            type: "item",
            href: "/rh/provisoes",
            label: "Provisões",
            icon: Receipt,
            permission: "rh.provisoes.view",
          },
          {
            type: "item",
            href: "/rh/beneficios",
            label: "Benefícios",
            icon: Gift,
            permission: "rh.beneficios.view",
          },
          {
            type: "item",
            href: "/rh/outras-despesas",
            label: "Outras despesas",
            icon: CircleDollarSign,
            permission: "rh.despesas.view",
          },
          {
            type: "item",
            href: "/rh/funcionarios/importacao",
            label: "Importar funcionários",
            icon: FileUp,
            permission: "rh.employees.import",
          },
          {
            type: "item",
            href: "/rh/funcionarios/remuneracao/importacao",
            label: "Importar remuneração",
            icon: CircleDollarSign,
            permission: "rh.employees.remuneration.import",
          },
        ],
      },
    ],
  },
];

/**
 * Entradas visíveis para o papel.
 *
 * Regras: o item some sem a sua permissão/capability; o GRUPO some quando
 * nenhum item sobra — assim um módulo sem permissão nunca deixa um grupo
 * vazio na tela. Quando `permissions` é informado (sessão com acesso
 * personalizado), ele é a fonte de verdade; caso contrário, usa o padrão
 * legado do papel.
 */
export function visibleEntries(
  role: Role | null | undefined,
  permissions?: readonly PermissionKey[],
): NavEntry[] {
  const granted = new Set<PermissionKey>(permissions ?? roleDefaultPermissions(role));

  const isAllowed = (entry: NavItem | NavGroup): boolean => {
    if (permissions) {
      const permission = entry.permission ?? entry.capability;
      if (permission) return granted.has(permission);
    }
    if (entry.capability) {
      return can(role, entry.capability);
    }
    if (entry.permission) return granted.has(entry.permission);
    return true;
  };

  const filterEntries = (source: readonly NavEntry[]): NavEntry[] => {
    const entries: NavEntry[] = [];
    for (const entry of source) {
      if (entry.type === "item") {
        if (isAllowed(entry)) entries.push(entry);
        continue;
      }
      if (!isAllowed(entry)) continue;
      const items = filterEntries(entry.items);
      if (items.length === 0) continue;
      entries.push({ ...entry, items });
    }
    return entries;
  };
  return filterEntries(NAV_ENTRIES);
}

/**
 * Rota atual casa com o item? prefixo com "/" final — "/fabrica-1" não pode
 * casar com "/fabrica-10".
 */
export function isItemActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Um item ou grupo contém a rota atual? */
export function navEntryContainsPath(entry: NavEntry, pathname: string): boolean {
  if (entry.type === "item") return isItemActive(pathname, entry.href);
  return entry.items.some((item) => navEntryContainsPath(item, pathname));
}

/** Grupos ancestrais da rota atual (usados para abrir os submenus necessários). */
export function activeGroupIds(pathname: string, entries: readonly NavEntry[]): string[] {
  const activeIds: string[] = [];
  const visit = (items: readonly NavEntry[]) => {
    for (const entry of items) {
      if (!isNavGroup(entry) || !navEntryContainsPath(entry, pathname)) continue;
      activeIds.push(entry.id);
      visit(entry.items);
    }
  };
  visit(entries);
  return activeIds;
}
