import { describe, expect, it } from "vitest";

import { NAV_ENTRIES, visibleEntries } from "@/lib/navigation";
import {
  ACCESS_SCREENS,
  applyScreenSelection,
  defaultAccessConfig,
  homePathForAccess,
  isPermissionKey,
  normalizeAccessConfig,
  permissionAllowedForAccountType,
  permissionsForAccessEditor,
  roleDefaultPermissions,
  screenSelection,
} from "@/lib/auth/access";

describe("per-screen access", () => {
  it("uses explicit permissions for every factory menu item and hides an empty group", () => {
    const entries = visibleEntries("GESTOR", ["rh.employees.view"]);

    expect(entries.some((entry) => entry.type === "group" && entry.id === "fabrica")).toBe(
      false,
    );
  });

  it("shows only explicitly granted factory items for a customized user", () => {
    const entries = visibleEntries("GESTOR", ["menu.fabrica1"]);
    const factory = entries.find((entry) => entry.type === "group" && entry.id === "fabrica");

    expect(factory?.type).toBe("group");
    if (factory?.type !== "group") return;
    expect(factory.items.map((item) => item.type === "item" && item.href)).toEqual([
      "/fabrica-1",
    ]);
  });

  it("removes the legacy Romaneio menu grant when the screen is set to no access", () => {
    const romaneio = ACCESS_SCREENS.find((screen) => screen.id === "romaneio");
    expect(romaneio).toBeDefined();
    if (!romaneio) return;

    const denied = applyScreenSelection(
      roleDefaultPermissions("GESTOR"),
      romaneio,
      { view: false, operations: [] },
      "INTERNAL",
    );

    expect(denied).not.toContain("romaneio.view");
    expect(denied).not.toContain("romaneio.edit");
    expect(denied).not.toContain("menu.romaneio");
    expect(denied).toContain("production.view");

    const factory = visibleEntries("GESTOR", denied).find(
      (entry) => entry.type === "group" && entry.id === "fabrica",
    );
    expect(
      factory?.type === "group" &&
        factory.items.some((item) => item.type === "item" && item.href === "/romaneio"),
    ).toBe(false);
  });

  it("uses the first permitted route as the initial page", () => {
    expect(
      homePathForAccess(
        { accountType: "INTERNAL", permissions: ["rh.employees.view"] },
        "GESTOR",
      ),
    ).toBe("/rh/funcionarios");

    expect(
      homePathForAccess(
        {
          accountType: "INTERNAL",
          permissions: ["rh.recruitment.view", "rh.employees.view", "rh.allocations.view"],
        },
        "GESTOR",
      ),
    ).toBe("/rh/vagas");

    expect(
      homePathForAccess(
        { accountType: "INTERNAL", permissions: ["fabrica2.view", "rh.employees.view"] },
        "OPERADOR_F2",
      ),
    ).toBe("/fabrica-2");

    expect(homePathForAccess({ accountType: "INTERNAL", permissions: [] }, "GESTOR")).toBe(
      "/acesso-negado",
    );
  });

  it("keeps legacy roles as templates and expands RH operations", () => {
    const gestor = roleDefaultPermissions("GESTOR");
    expect(gestor).toContain("rh.allocations.view");
    expect(gestor).toContain("rh.allocations.create_position");
    expect(gestor).not.toContain("rh.employees.view");
    expect(roleDefaultPermissions("OPERADOR_F1")).toEqual(["menu.fabrica1"]);
    expect(defaultAccessConfig("OPERADOR_F2").permissions).toContain("fabrica2.view");
  });

  it("separa leitura e edição/criação de famílias de produtos", () => {
    const groups = ACCESS_SCREENS.find((screen) => screen.id === "grupos");
    expect(groups?.view).toEqual(["menu.product_groups"]);
    expect(groups?.operations).toContainEqual({
      key: "product_groups.manage",
      label: "Editar/criar famílias",
    });

    if (!groups) return;
    const viewOnly = applyScreenSelection(
      roleDefaultPermissions("GESTOR"),
      groups,
      { view: true, operations: [] },
      "INTERNAL",
    );
    expect(viewOnly).toContain("menu.product_groups");
    expect(viewOnly).not.toContain("product_groups.manage");

    const editor = applyScreenSelection(
      viewOnly,
      groups,
      { view: true, operations: ["product_groups.manage"] },
      "INTERNAL",
    );
    expect(editor).toContain("product_groups.manage");
  });

  it("deixa conceder a atualização de status de Fábrica 1 separadamente", () => {
    const fabrica1 = ACCESS_SCREENS.find((screen) => screen.id === "fabrica1");
    expect(fabrica1?.view).toEqual(["menu.fabrica1"]);
    expect(fabrica1?.operations).toContainEqual({
      key: "production.update_status",
      label: "Atualizar status",
    });
    expect(roleDefaultPermissions("OPERADOR_F1")).not.toContain("production.update_status");
  });

  it("keeps remuneration permissions restricted to ADMIN by default", () => {
    const admin = roleDefaultPermissions("ADMIN");
    expect(admin).toContain("rh.employees.remuneration.view");
    expect(admin).toContain("rh.employees.remuneration.import");

    for (const role of ["GESTOR", "OPERADOR_F1", "OPERADOR_F2", "VISUALIZADOR"] as const) {
      const permissions = roleDefaultPermissions(role);
      expect(permissions).not.toContain("rh.employees.remuneration.view");
      expect(permissions).not.toContain("rh.employees.remuneration.import");
    }
  });

  it("mantém a gestão de desligamentos restrita a contas internas", () => {
    const key = "rh.employees.dismissal.manage" as const;
    expect(isPermissionKey(key)).toBe(true);
    expect(permissionAllowedForAccountType(key, "INTERNAL")).toBe(true);
    expect(permissionAllowedForAccountType(key, "EXTERNAL")).toBe(false);
    expect(roleDefaultPermissions("ADMIN")).toContain(key);
    expect(roleDefaultPermissions("GESTOR")).not.toContain(key);
  });

  it("expõe a remuneração como uma tela própria no editor de acesso", () => {
    const remunerationView = ACCESS_SCREENS.find(
      (screen) => screen.id === "employee-remuneration-view",
    );
    const remunerationImport = ACCESS_SCREENS.find(
      (screen) => screen.id === "employee-remuneration-import",
    );
    expect(remunerationView?.view).toEqual(["rh.employees.remuneration.view"]);
    expect(remunerationView?.operations).toEqual([]);
    expect(remunerationImport?.view).toEqual(["rh.employees.remuneration.import"]);
    expect(remunerationImport?.operations).toEqual([]);
  });

  it("expõe a Projeção DRE como tela interna separada", () => {
    const screen = ACCESS_SCREENS.find((candidate) => candidate.id === "dre-costs");
    const group = NAV_ENTRIES.find((entry) => entry.type === "group" && entry.id === "gerencial");
    expect(screen?.view).toEqual(["gerencial.dre_costs.view"]);
    expect(screen?.label).toBe("Projeção DRE");
    expect(screen?.menu).toBe("Gerencial");
    expect(
      group?.type === "group" &&
        group.items.some(
          (item) => item.type === "item" && item.href === "/gerencial/dre-custos",
        ),
    ).toBe(true);
  });

  it("expõe a DRE por nível do cargo como tela separada", () => {
    const group = NAV_ENTRIES.find((entry) => entry.type === "group" && entry.id === "gerencial");
    const item =
      group?.type === "group"
        ? group.items.find(
            (entry) =>
              entry.type === "item" &&
              entry.href === "/gerencial/dre-projecao-custo-func-cargo",
          )
        : undefined;

    expect(item).toMatchObject({
      type: "item",
      label: "DRE Projeção Alocação",
      permission: "gerencial.dre_costs.view",
    });
  });

  it("expõe o custo individual por funcionário no submenu Gerencial", () => {
    const group = NAV_ENTRIES.find((entry) => entry.type === "group" && entry.id === "gerencial");
    const item =
      group?.type === "group"
        ? group.items.find(
            (entry) =>
              entry.type === "item" && entry.href === "/gerencial/custo-fun-sal-base",
          )
        : undefined;

    expect(item).toMatchObject({
      type: "item",
      label: "Custo Fun Sal Base",
      permission: "gerencial.dre_costs.view",
    });
  });

  it("não confunde o menu legado RH com acesso à lista de funcionários", () => {
    const employees = ACCESS_SCREENS.find((screen) => screen.id === "employees");
    expect(employees).toBeDefined();
    if (!employees) return;

    expect(screenSelection(employees, roleDefaultPermissions("GESTOR"))).toEqual({
      view: false,
      operations: [],
    });
    expect(employees.view).toEqual(["rh.employees.view"]);
  });

  it("converte permissões amplas legadas em telas específicas sem conceder Funcionários", () => {
    const permissions = permissionsForAccessEditor([
      "menu.rh",
      "rh.clients.manage",
      "rh.costs.manage",
    ]);

    expect(permissions).toContain("rh.obras.view");
    expect(permissions).toContain("rh.obras.manage");
    expect(permissions).toContain("rh.subobras.manage");
    expect(permissions).not.toContain("rh.tributos.manage");
    expect(permissions).toContain("rh.encargos.manage");
    expect(permissions).toContain("rh.provisoes.manage");
    expect(permissions).toContain("rh.beneficios.manage");
    expect(permissions).toContain("rh.despesas.manage");
    expect(permissions).not.toContain("menu.rh");
    expect(permissions).not.toContain("rh.clients.manage");
    expect(permissions).not.toContain("rh.costs.manage");
    expect(permissions).not.toContain("rh.employees.view");
  });

  it("mantém permissões de Obras e Sub-Obras isoladas ao alterar uma delas", () => {
    const obras = ACCESS_SCREENS.find((screen) => screen.id === "clients");
    const subobras = ACCESS_SCREENS.find((screen) => screen.id === "locations");
    expect(obras).toBeDefined();
    expect(subobras).toBeDefined();
    if (!obras || !subobras) return;

    const permissions = applyScreenSelection(
      ["rh.obras.view", "rh.subobras.view", "rh.subobras.manage"],
      obras,
      { view: false, operations: [] },
      "INTERNAL",
    );

    expect(permissions).not.toContain("rh.obras.view");
    expect(permissions).not.toContain("rh.obras.manage");
    expect(screenSelection(subobras, permissions)).toEqual({
      view: true,
      operations: ["rh.subobras.manage"],
    });
  });

  it("não aceita operação RH sem acesso de visualização à tela", () => {
    const normalized = normalizeAccessConfig({
      accountType: "INTERNAL",
      permissions: ["rh.employees.edit", "rh.beneficios.manage"],
      companyCodes: [],
    });

    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    expect(normalized.value.permissions).toContain("rh.employees.view");
    expect(normalized.value.permissions).toContain("rh.beneficios.view");
  });

  it("separa cada tela no editor e agrupa os cadastros junto ao Gerencial", () => {
    const rhScreens = ACCESS_SCREENS.filter((screen) => screen.menu === "RH");
    const ids = rhScreens.map((screen) => screen.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "employees",
        "employee-remuneration-view",
        "allocations",
        "vacancies",
        "epis",
      ]),
    );
    expect(ids).not.toContain("workforce-roles");

    const cadastrosIds = ACCESS_SCREENS.filter((screen) => screen.menu === "Cadastros").map(
      (screen) => screen.id,
    );
    expect(cadastrosIds).toEqual(
      expect.arrayContaining([
        "clients",
        "locations",
        "workforce-roles",
        "charges",
        "provisions",
        "benefits",
        "other-expenses",
        "employee-import",
        "employee-remuneration-import",
      ]),
    );
    expect(cadastrosIds).not.toEqual(expect.arrayContaining(["processos", "grupos"]));

    const fabricaIds = ACCESS_SCREENS.filter((screen) => screen.menu === "Gestão de Fábrica").map(
      (screen) => screen.id,
    );
    expect(fabricaIds).toEqual(expect.arrayContaining(["processos", "grupos"]));

    const viewKeys = ACCESS_SCREENS.map((screen) => screen.view[0]);
    expect(new Set(viewKeys).size).toBe(viewKeys.length);

    const navPermissions: string[] = [];
    const visit = (entries: typeof NAV_ENTRIES) => {
      for (const entry of entries) {
        if (entry.type === "item") {
          if (entry.permission) navPermissions.push(entry.permission);
        } else {
          visit(entry.items);
        }
      }
    };
    visit(NAV_ENTRIES);

    const editorKeys = new Set<string>(
      ACCESS_SCREENS.flatMap((screen) => [
        ...screen.view,
        ...screen.operations.map((operation) => operation.key),
      ]),
    );
    expect(navPermissions.filter((key) => !editorKeys.has(key))).toEqual([]);
  });

  it("não permite conceder remuneração a usuários externos", () => {
    for (const permission of [
      "rh.employees.remuneration.view",
      "rh.employees.remuneration.import",
    ]) {
      expect(
        normalizeAccessConfig({
          accountType: "EXTERNAL",
          permissions: [permission],
          workforceWorkIds: ["a1b2c3d4-e5f6-4789-8123-123456789abc"],
        }),
      ).toMatchObject({ ok: false });
    }
  });

  it("não deixa permissões legadas de custos virarem opções internas em contas externas", () => {
    expect(
      permissionsForAccessEditor(
        ["rh.employees.view", "rh.clients.view", "rh.costs.view"],
        "EXTERNAL",
      ),
    ).toEqual(["rh.employees.view"]);
  });

  it("supports no access, view-only, and edit per screen", () => {
    const employees = ACCESS_SCREENS.find((screen) => screen.id === "employees");
    expect(employees).toBeDefined();
    if (!employees) return;

    const viewOnly = applyScreenSelection(
      [],
      employees,
      { view: true, operations: [] },
      "INTERNAL",
    );
    expect(screenSelection(employees, viewOnly)).toEqual({ view: true, operations: [] });
    expect(viewOnly).toContain("rh.employees.view");

    const editable = applyScreenSelection(
      viewOnly,
      employees,
      { view: true, operations: ["rh.employees.create", "rh.employees.edit"] },
      "INTERNAL",
    );
    expect(screenSelection(employees, editable)).toEqual({
      view: true,
      operations: ["rh.employees.create", "rh.employees.edit"],
    });

    const denied = applyScreenSelection(
      editable,
      employees,
      { view: false, operations: [] },
      "INTERNAL",
    );
    expect(screenSelection(employees, denied)).toEqual({ view: false, operations: [] });
  });

  it("limits external users to approved employee, allocation and vacancy reads", () => {
    const normalized = normalizeAccessConfig({
      accountType: "EXTERNAL",
      permissions: [
        "rh.employees.view",
        "rh.allocations.view",
        "rh.allocations.create_location",
        "rh.recruitment.view",
      ],
      workforceWorkIds: ["a1b2c3d4-e5f6-4789-8123-123456789abc"],
      companyCodes: [],
    });
    expect(normalized.ok).toBe(true);

    expect(
      normalizeAccessConfig({
        accountType: "EXTERNAL",
        permissions: ["rh.employees.edit"],
        workforceWorkIds: ["a1b2c3d4-e5f6-4789-8123-123456789abc"],
      }),
    ).toMatchObject({ ok: false });
    expect(
      normalizeAccessConfig({
        accountType: "EXTERNAL",
        permissions: ["rh.recruitment.manage"],
        workforceWorkIds: ["a1b2c3d4-e5f6-4789-8123-123456789abc"],
      }),
    ).toMatchObject({ ok: false });
    expect(
      normalizeAccessConfig({
        accountType: "EXTERNAL",
        permissions: ["rh.employees.view"],
        workforceWorkIds: [],
      }),
    ).toMatchObject({ ok: false });

    expect(
      normalizeAccessConfig({
        accountType: "EXTERNAL",
        permissions: ["rh.allocations.create_work_center"],
        workforceWorkIds: ["a1b2c3d4-e5f6-4789-8123-123456789abc"],
      }),
    ).toMatchObject({ ok: true });
    expect(
      normalizeAccessConfig({
        accountType: "EXTERNAL",
        permissions: ["rh.allocations.manage_exceptions"],
        workforceWorkIds: ["a1b2c3d4-e5f6-4789-8123-123456789abc"],
      }),
    ).toMatchObject({ ok: false });

    expect(
      normalizeAccessConfig({
        accountType: "EXTERNAL",
        permissions: ["rh.allocations.view"],
        workforceWorkIds: ["a1b2c3d4-e5f6-4789-8123-123456789abc"],
      }),
    ).toMatchObject({
      ok: true,
      value: {
        workforceWorkIds: ["a1b2c3d4-e5f6-4789-8123-123456789abc"],
      },
    });
  });
});
