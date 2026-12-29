import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AppSidebar } from "@/components/layout/AppSidebar";
import { SidebarNav } from "@/components/layout/SidebarNav";
import { activeGroupIds, isItemActive, visibleEntries } from "@/lib/navigation";
import type { Role } from "@/lib/constants/orders";

let currentPath = "/gestao-entregas";

vi.mock("next/navigation", () => ({
  usePathname: () => currentPath,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("next/link", async () => {
  const { createElement: h } = await import("react");
  return {
    default: (props: {
      href: string;
      className?: string;
      title?: string;
      "aria-label"?: string;
      "aria-current"?: string;
      onClick?: () => void;
      children?: React.ReactNode;
    }) =>
      h(
        "a",
        {
          href: props.href,
          className: props.className,
          title: props.title,
          "aria-label": props["aria-label"],
          "aria-current": props["aria-current"],
          onClick: props.onClick,
        },
        props.children,
      ),
  };
});

vi.mock("@/lib/actions/auth.actions", () => ({ logoutAction: vi.fn() }));
vi.mock("@/lib/actions/users.actions", () => ({ changeMyPasswordAction: vi.fn() }));
// O Radix não renderiza em SSR estático (portal); o foco aqui é a árvore de links.
vi.mock("@/components/auth/ChangePasswordDialog", () => ({ ChangePasswordDialog: () => null }));

const user = { name: "Ana Souza", email: "ana@serralheria.com", role: "GESTOR" as Role };

function renderSidebar(role: Role, path = "/gestao-entregas"): string {
  currentPath = path;
  return renderToStaticMarkup(createElement(AppSidebar, { user: { ...user, role } }));
}

function renderNav(role: Role, path = "/gestao-entregas"): string {
  currentPath = path;
  return renderToStaticMarkup(
    createElement(SidebarNav, { role }),
  );
}

describe("AppSidebar (menu lateral, 043)", () => {
  it("renderiza a navegação lateral com os itens da Gestão de Fábrica (GESTOR)", () => {
    const markup = renderSidebar("GESTOR");

    expect(markup).toContain('aria-label="Navegação principal"');
    expect(markup).toContain('aria-label="Gestão de Fábrica"');
    expect(markup).toContain('href="/gestao-entregas"');
    expect(markup).toContain('aria-label="Gestão de OF"');
    expect(markup).toContain('href="/fabrica-1"');
    expect(markup).toContain('href="/fabrica-2"');
    expect(markup).toContain('href="/romaneio"');
    expect(markup).toContain('href="/sequenciamento"');
    expect(markup).not.toContain('href="/dashboard"');
    expect(markup).toContain('href="/processos"');
    expect(markup).toContain('href="/grupos-produtos"');
    expect(markup).toContain('aria-label="Cadastros"');
  });

  it("marca a página atual com aria-current=page", () => {
    const markup = renderSidebar("GESTOR", "/fabrica-2");

    const link = markup.match(/<a[^>]*href="\/fabrica-2"[^>]*>/)?.[0] ?? "";
    expect(link).toContain('aria-current="page"');

    const other = markup.match(/<a[^>]*href="\/gestao-entregas"[^>]*>/)?.[0] ?? "";
    expect(other).not.toContain('aria-current="page"');
  });

  it("mantém os grupos recolhidos ao acessar um cadastro", () => {
    const markup = renderSidebar("ADMIN", "/grupos-produtos");
    const factoryMenu = markup.match(/<button[^>]*aria-label="Gestão de Fábrica"[^>]*>/)?.[0] ?? "";
    const cadastrosMenu = markup.match(/<button[^>]*aria-label="Cadastros"[^>]*>/)?.[0] ?? "";
    const groupLink = markup.match(/<a[^>]*href="\/grupos-produtos"[^>]*>/)?.[0] ?? "";

    expect(factoryMenu).toContain('aria-expanded="false"');
    expect(cadastrosMenu).toContain('aria-expanded="false"');
    expect(groupLink).toContain('aria-current="page"');
  });

  it("carrega a página inicial com todos os grupos de navegação fechados", () => {
    const markup = renderSidebar("ADMIN", "/");
    const groups = [...markup.matchAll(/<button[^>]*aria-expanded="([^"]+)"[^>]*>/g)];

    expect(groups.length).toBeGreaterThan(0);
    expect(groups.every((match) => match[1] === "false")).toBe(true);
  });

  it("mantém a Configurações fora da sidebar (vive no menu do usuário)", () => {
    const markup = renderSidebar("ADMIN");

    expect(markup).not.toContain('href="/configuracoes"');
    expect(markup).not.toContain('href="/importacao"');
  });

  it("mantém os grupos recolhidos mesmo quando a rota atual pertence a um grupo", () => {
    const markup = renderSidebar("ADMIN", "/rh/funcionarios");

    const groups = [...markup.matchAll(/<button[^>]*aria-label="(Gestão de Fábrica|RH)"[^>]*>/g)].map(
      (match) => match[0],
    );
    const fabrica = groups.find((g) => g.includes("Gestão de Fábrica")) ?? "";
    const rh = groups.find((g) => g.includes('aria-label="RH"')) ?? "";

    expect(fabrica).toContain('aria-expanded="false"');
    expect(rh).toContain('aria-expanded="false"');
  });

  it("expande a sidebar por padrão (estado inicial do servidor)", () => {
    const markup = renderSidebar("GESTOR");

    expect(markup).toContain("w-60");
    expect(markup).toContain('aria-label="Recolher menu"');
  });
});

describe("filtragem por papel (capabilities da sidebar)", () => {
  it("OPERADOR_F1 vê Fábrica 1, Dashboard e RH — sem gestão de entregas nem edições", () => {
    const markup = renderSidebar("OPERADOR_F1");

    expect(markup).toContain('href="/fabrica-1"');
    expect(markup).not.toContain('href="/gestao-entregas"');
    expect(markup).not.toContain('href="/fabrica-2"');
    expect(markup).not.toContain('href="/romaneio"');
    expect(markup).not.toContain('href="/processos"');
    expect(markup).not.toContain('href="/grupos-produtos"');
    // 070: o operador não vê o sequenciamento.
    expect(markup).not.toContain('href="/sequenciamento"');
    // 043: Dashboard virou entrada de primeiro nível e o OPERADOR_F1 a vê.
    expect(markup).toContain('href="/dashboard"');
    // 043: RH passa a ser de ADMIN e operadores (F1).
    expect(markup).toContain('href="/rh/funcionarios"');
    expect(markup).not.toContain('href="/rh/vagas"');
    expect(markup).not.toContain('href="/rh/vagas"');
  });

  it("OPERADOR_F2 (055) vê somente a Fábrica 2", () => {
    const markup = renderSidebar("OPERADOR_F2");

    expect(markup).toContain('href="/fabrica-2"');
    expect(markup).not.toContain('href="/fabrica-1"');
    expect(markup).not.toContain('href="/gestao-entregas"');
    expect(markup).not.toContain('href="/romaneio"');
    expect(markup).not.toContain('href="/processos"');
    expect(markup).not.toContain('href="/grupos-produtos"');
    expect(markup).not.toContain('href="/sequenciamento"');
    expect(markup).not.toContain('href="/dashboard"');
    expect(markup).not.toContain('href="/rh/funcionarios"');
    expect(markup).not.toContain('href="/rh/alocacoes"');
  });

  it("VISUALIZADOR vê Gestão de OF, Fábrica 1 e Romaneio — sem RH", () => {
    const markup = renderSidebar("VISUALIZADOR");

    expect(markup).toContain('href="/gestao-entregas"');
    expect(markup).toContain('href="/fabrica-1"');
    expect(markup).toContain('href="/romaneio"');
    expect(markup).toContain('href="/sequenciamento"');
    expect(markup).not.toContain('href="/fabrica-2"');
    expect(markup).not.toContain('href="/dashboard"');
    expect(markup).not.toContain('href="/processos"');
    expect(markup).not.toContain('href="/grupos-produtos"');
    expect(markup).not.toContain('href="/rh/funcionarios"');
    expect(markup).not.toContain('href="/rh/alocacoes"');
  });

  it("ADMIN vê cadastro e vagas; GESTOR vê recrutamento e alocações", () => {
    for (const role of ["ADMIN", "OPERADOR_F1"] as const) {
      const markup = renderSidebar(role);
      expect(markup, `grupo RH para ${role}`).toContain('href="/rh/funcionarios"');
    }
    const managerMarkup = renderSidebar("GESTOR");
    expect(managerMarkup).toContain('href="/rh/alocacoes"');
    expect(managerMarkup).toContain('href="/rh/vagas"');
    expect(managerMarkup).not.toContain('href="/rh/cargos-aprovados"');
    expect(managerMarkup).toContain('href="/rh/cargos"');
    expect(managerMarkup).toContain('href="/rh/alocacoes"');
    expect(managerMarkup).not.toContain('href="/rh/obras"');
    expect(managerMarkup).toContain('href="/rh/encargos"');
    expect(managerMarkup).toContain('href="/rh/provisoes"');
    expect(managerMarkup).toContain('href="/rh/beneficios"');
    expect(managerMarkup).toContain('href="/rh/outras-despesas"');
    expect(managerMarkup).not.toContain('href="/rh/funcionarios"');
    expect(managerMarkup).not.toContain('href="/rh/funcionarios/importacao"');
    expect(renderSidebar("OPERADOR_F1")).not.toContain('href="/rh/cargos-aprovados"');
  });

  it("mantém os cadastros gerais no Gerencial e processos/grupos na Gestão de Fábrica", () => {
    const entries = visibleEntries("ADMIN");
    const factory = entries.find((entry) => entry.type === "group" && entry.id === "fabrica");
    const gerencial = entries.find((entry) => entry.type === "group" && entry.id === "gerencial");

    expect(
      factory?.type === "group" &&
        factory.items.some((item) => item.type === "group" && item.id === "cadastros"),
    ).toBe(false);

    expect(
      factory?.type === "group"
        ? factory.items.flatMap((item) => (item.type === "item" ? [item.href] : []))
        : [],
    ).toEqual([
      "/gestao-entregas",
      "/fabrica-2",
      "/fabrica-1",
      "/romaneio",
      "/recebimento-mp",
      "/sequenciamento",
      "/processos",
      "/grupos-produtos",
    ]);

    const cadastros =
      gerencial?.type === "group"
        ? gerencial.items.find((item) => item.type === "group" && item.id === "cadastros")
        : undefined;
    expect(cadastros?.type).toBe("group");
    expect(
      cadastros?.type === "group"
        ? cadastros.items.flatMap((item) => (item.type === "item" ? [item.href] : []))
        : [],
    ).toEqual([
      "/rh/cargos",
      "/rh/encargos",
      "/rh/provisoes",
      "/rh/beneficios",
      "/rh/outras-despesas",
      "/rh/funcionarios/importacao",
      "/rh/funcionarios/remuneracao/importacao",
    ]);

    const rh = entries.find((entry) => entry.type === "group" && entry.id === "rh");
    expect(
      rh?.type === "group" &&
        rh.items.some((item) => item.type === "item" && item.href === "/rh/cargos"),
    ).toBe(false);
  });

  it("mantém Vagas dentro do grupo RH, não em Gestão de Fábrica", () => {
    const entries = visibleEntries("GESTOR");
    const factory = entries.find((entry) => entry.type === "group" && entry.id === "fabrica");
    const rh = entries.find((entry) => entry.type === "group" && entry.id === "rh");

    expect(factory?.type === "group" && factory.items.some((item) => item.type === "item" && item.href === "/rh/vagas")).toBe(false);
    expect(rh?.type === "group" && rh.items.some((item) => item.type === "item" && item.href === "/rh/vagas")).toBe(true);
  });
});

describe("modo recolhido (trilha de ícones)", () => {
  it("esconde os rótulos do fluxo e os transforma em tooltip nativo", () => {
    const markup = renderToStaticMarkup(
      createElement(SidebarNav, { role: "GESTOR" as Role, collapsed: true }),
    );

    // Nenhum rótulo como TEXTO visível (>nome<) — só em atributos.
    expect(markup).not.toContain(">Gestão de OF<");
    expect(markup).not.toContain(">Fábrica 1<");
    // Continua legível para leitor de tela e tooltip nativo.
    expect(markup).toContain('title="Gestão de OF"');
    expect(markup).toContain('aria-label="Gestão de OF"');
    // Grupo recolhido não desdobra dentro da trilha (sem aria-expanded).
    expect(markup).not.toContain("aria-expanded");
  });

  it("mantém os rótulos visíveis no modo expandido", () => {
    const markup = renderNav("GESTOR");

    expect(markup).toContain("Gestão de OF");
    expect(markup).toContain("Gestão de Fábrica");
  });
});

describe("helpers de navegação", () => {
  it("oculta Romaneio quando o acesso à tela foi removido, mesmo com a chave legada do menu", () => {
    const entries = visibleEntries("GESTOR", ["menu.romaneio"]);
    const factory = entries.find((entry) => entry.type === "group" && entry.id === "fabrica");

    expect(
      factory?.type === "group" &&
        factory.items.some((item) => item.type === "item" && item.href === "/romaneio"),
    ).toBe(false);
  });

  it("mostra Romaneio quando o usuário tem permissão de visualização", () => {
    const entries = visibleEntries("GESTOR", ["romaneio.view"]);
    const factory = entries.find((entry) => entry.type === "group" && entry.id === "fabrica");

    expect(
      factory?.type === "group" &&
        factory.items.some((item) => item.type === "item" && item.href === "/romaneio"),
    ).toBe(true);
  });

  it("filtra cada item de RH pela permissão específica da tela", () => {
    const employeesOnly = visibleEntries("GESTOR", ["rh.employees.view"]);
    const rh = employeesOnly.find((entry) => entry.type === "group" && entry.id === "rh");

    expect(rh?.type).toBe("group");
    if (rh?.type !== "group") return;
    expect(rh.items.map((item) => item.type === "item" && item.label)).toEqual([
      "Funcionários",
    ]);

    const importOnly = visibleEntries("GESTOR", ["rh.employees.import"]);
    const gerencial = importOnly.find(
      (entry) => entry.type === "group" && entry.id === "gerencial",
    );
    const cadastros =
      gerencial?.type === "group"
        ? gerencial.items.find((item) => item.type === "group" && item.id === "cadastros")
        : undefined;
    expect(
      cadastros?.type === "group"
        ? cadastros.items.map((item) => item.type === "item" && item.label)
        : [],
    ).toEqual(["Importar funcionários"]);
    expect(importOnly.some((entry) => entry.type === "group" && entry.id === "rh")).toBe(false);
  });

  it("mostra Cargos e Salários em Gerencial → Cadastros, não em RH", () => {
    const entries = visibleEntries("GESTOR", ["rh.cargos.view"]);
    const gerencial = entries.find(
      (entry) => entry.type === "group" && entry.id === "gerencial",
    );
    const cadastros =
      gerencial?.type === "group"
        ? gerencial.items.find((item) => item.type === "group" && item.id === "cadastros")
        : undefined;

    expect(
      cadastros?.type === "group"
        ? cadastros.items.map((item) => item.type === "item" && item.label)
        : [],
    ).toEqual(["Cargos e Salários"]);
    expect(entries.some((entry) => entry.type === "group" && entry.id === "rh")).toBe(false);
  });

  it("isItemActive casa a rota exata e subrotas, sem falso positivo de prefixo", () => {
    expect(isItemActive("/fabrica-1", "/fabrica-1")).toBe(true);
    expect(isItemActive("/fabrica-1/editar", "/fabrica-1")).toBe(true);
    expect(isItemActive("/fabrica-10", "/fabrica-1")).toBe(false);
    expect(isItemActive("/gestao-entregas", "/fabrica-1")).toBe(false);
  });

  it("activeGroupIds devolve o grupo que contém a rota", () => {
    const entries = visibleEntries("ADMIN");

    expect(activeGroupIds("/gestao-entregas", entries)).toContain("fabrica");
    expect(activeGroupIds("/processos", entries)).toEqual(["fabrica"]);
    expect(activeGroupIds("/rh/cargos", entries)).toEqual(["gerencial", "cadastros"]);
    expect(activeGroupIds("/rh/funcionarios", entries)).toEqual(["rh"]);
    expect(activeGroupIds("/fora-do-menu", entries)).toEqual([]);
  });

  it("visibleEntries nunca devolve grupo sem itens", () => {
    for (const role of ["ADMIN", "GESTOR", "OPERADOR_F1", "OPERADOR_F2", "VISUALIZADOR"] as const) {
      const entries = visibleEntries(role);
      for (const entry of entries) {
        expect(entry.type === "group" ? entry.items.length > 0 : true, `${role} → ${entry.type}`).toBe(true);
      }
    }
  });

  it("VISUALIZADOR não recebe o grupo RH nem a capacidade de edição", () => {
    const entries = visibleEntries("VISUALIZADOR");

    expect(entries.some((entry) => entry.type === "group" && entry.id === "rh")).toBe(false);
  });
});
