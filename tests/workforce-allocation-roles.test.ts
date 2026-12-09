import { describe, expect, it } from "vitest";

import {
  WORKFORCE_ROLE_LEVELS,
  buildWorkforcePositionRoleOptions,
  compareWorkforceRoleLevels,
  groupWorkforceRolesByCargo,
  normalizeWorkforceRoleName,
  workforceRoleGroupKey,
} from "@/lib/types/workforce-allocation";
import {
  createWorkforceRoleSchema,
  createWorkforcePositionSchema,
  deleteWorkforceRoleGroupSchema,
  updateWorkforceRoleGroupSchema,
  updateWorkforceNodeSchema,
} from "@/lib/validators/workforce-allocation.schema";

const WORK_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_WORK_ID = "22222222-2222-4222-8222-222222222222";

type RoleFixture = {
  id: string;
  work_id: string;
  name: string;
  level: string;
  active: boolean;
};

function role(
  id: string,
  workId: string,
  name: string,
  level: string,
  active = true,
): RoleFixture {
  return { id, work_id: workId, name, level, active };
}

describe("agrupamento de cargos por níveis", () => {
  it("trata níveis com o mesmo nome como um único cargo e ordena I..IV", () => {
    const groups = groupWorkforceRolesByCargo([
      role("4", WORK_ID, "Soldador", "IV"),
      role("1", WORK_ID, "Soldador", "I"),
      role("3", WORK_ID, "  soldador ", "III"),
      role("2", WORK_ID, "Soldador", "II"),
      role("5", WORK_ID, "Montador", "II"),
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0]?.name).toBe("Montador");
    expect(groups[1]?.name).toBe("Soldador");
    expect(groups[1]?.roles.map((item) => item.level)).toEqual(["I", "II", "III", "IV"]);
  });

  it("não mistura cargos de obras diferentes", () => {
    const groups = groupWorkforceRolesByCargo([
      role("1", WORK_ID, "Soldador", "I"),
      role("2", OTHER_WORK_ID, "Soldador", "I"),
    ]);
    expect(groups).toHaveLength(2);
    expect(new Set(groups.map((group) => group.workId))).toEqual(
      new Set([WORK_ID, OTHER_WORK_ID]),
    );
  });

  it("normaliza espaços e caixa do nome", () => {
    expect(normalizeWorkforceRoleName("  Soldador ")).toBe("soldador");
    expect(workforceRoleGroupKey({ work_id: WORK_ID, name: " Soldador " })).toBe(
      `${WORK_ID}::soldador`,
    );
  });

  it("mantém níveis desconhecidos/legados depois dos oficiais", () => {
    expect(compareWorkforceRoleLevels("I", "IV")).toBeLessThan(0);
    expect(compareWorkforceRoleLevels("IV", "I")).toBeGreaterThan(0);
    expect(compareWorkforceRoleLevels("Pleno", "IV")).toBeGreaterThan(0);
  });
});

describe("opções de cargo da posição na árvore de alocação", () => {
  it("mostra um cargo principal por nome, sem níveis, usando o nível I", () => {
    const options = buildWorkforcePositionRoleOptions([
      role("2", WORK_ID, "Soldador", "II"),
      role("1", WORK_ID, "Soldador", "I"),
      role("3", WORK_ID, "Soldador", "III"),
      role("4", WORK_ID, "Montador", "II"),
    ]);

    expect(options.map((option) => option.name)).toEqual(["Montador", "Soldador"]);
    expect(options[1]?.roleId).toBe("1");
    expect(options[1]?.disabled).toBe(false);
    expect(options[1]?.inactive).toBe(false);
  });

  it("usa o primeiro nível ativo quando o nível I não existe ou está inativo", () => {
    const semNivelI = buildWorkforcePositionRoleOptions([
      role("2", WORK_ID, "Soldador", "II"),
      role("3", WORK_ID, "Soldador", "III"),
    ]);
    expect(semNivelI[0]?.roleId).toBe("2");

    const nivelIInativo = buildWorkforcePositionRoleOptions([
      role("1", WORK_ID, "Soldador", "I", false),
      role("2", WORK_ID, "Soldador", "II"),
    ]);
    expect(nivelIInativo[0]?.roleId).toBe("2");
  });

  it("mantém o nível já vinculado ao editar e troca só quando o cargo muda", () => {
    const roles = [
      role("1", WORK_ID, "Soldador", "I"),
      role("2", WORK_ID, "Soldador", "II"),
      role("3", WORK_ID, "Montador", "I"),
    ];
    const options = buildWorkforcePositionRoleOptions(roles, "2");

    expect(options.find((option) => option.name === "Soldador")?.roleId).toBe("2");
    expect(options.find((option) => option.name === "Montador")?.roleId).toBe("3");
  });

  it("desabilita o cargo sem nível ativo, preservando o vínculo atual", () => {
    const roles = [role("1", WORK_ID, "Soldador", "I", false)];

    const semVinculo = buildWorkforcePositionRoleOptions(roles);
    expect(semVinculo[0]?.disabled).toBe(true);
    expect(semVinculo[0]?.inactive).toBe(true);
    expect(semVinculo[0]?.roleId).toBe("1");

    const comVinculo = buildWorkforcePositionRoleOptions(roles, "1");
    expect(comVinculo[0]?.disabled).toBe(false);
    expect(comVinculo[0]?.inactive).toBe(true);
  });

  it("não agrupa cargos de obras diferentes nem perde o escopo recebido", () => {
    const options = buildWorkforcePositionRoleOptions([
      role("1", WORK_ID, "Soldador", "I"),
      role("2", OTHER_WORK_ID, "Soldador", "I"),
    ]);

    expect(options).toHaveLength(2);
    expect(new Set(options.map((option) => option.key))).toEqual(
      new Set([`${WORK_ID}::soldador`, `${OTHER_WORK_ID}::soldador`]),
    );
  });
});

describe("schema de cadastro de cargo da nova estrutura", () => {
  it("aceita qualquer subconjunto com ao menos um salário-base", () => {
    const parsed = createWorkforceRoleSchema.safeParse({
      workId: WORK_ID,
      name: "Soldador",
      levels: { I: "", II: "2500", III: "", IV: 4200.5 },
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.levels).toEqual({
        I: null,
        II: 2500,
        III: null,
        IV: 4200.5,
      });
    }
  });

  it("aceita os quatro níveis preenchidos", () => {
    const parsed = createWorkforceRoleSchema.safeParse({
      workId: WORK_ID,
      name: "Soldador",
      levels: { I: 1000, II: 2000, III: 3000, IV: 4000 },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(Object.values(parsed.data.levels)).toEqual([1000, 2000, 3000, 4000]);
    }
  });

  it("recusa o cadastro sem nenhum salário-base", () => {
    const parsed = createWorkforceRoleSchema.safeParse({
      workId: WORK_ID,
      name: "Soldador",
      levels: { I: "", II: null, III: "", IV: null },
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toMatch(/pelo menos um nível/i);
    }
  });

  it("recusa salário negativo", () => {
    const parsed = createWorkforceRoleSchema.safeParse({
      workId: WORK_ID,
      name: "Soldador",
      levels: { I: 1000, II: -1, III: null, IV: null },
    });
    expect(parsed.success).toBe(false);
  });

  it("exige nome e obra válida", () => {
    expect(
      createWorkforceRoleSchema.safeParse({
        workId: "obra-invalida",
        name: "",
        levels: { I: 1000 },
      }).success,
    ).toBe(false);
  });

  it("declara os quatro níveis oficiais", () => {
    expect(WORKFORCE_ROLE_LEVELS).toEqual(["I", "II", "III", "IV"]);
  });
});

describe("schema das posições da árvore de alocação", () => {
  const workCenterId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const roleId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const positionId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

  it("cria uma posição somente com o centro de trabalho e o cargo selecionado", () => {
    const parsed = createWorkforcePositionSchema.safeParse({ workCenterId, roleId });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).not.toHaveProperty("name");
    }
  });

  it("não usa um nome enviado junto com o cargo na criação", () => {
    const parsed = createWorkforcePositionSchema.safeParse({
      workCenterId,
      roleId,
      name: "Nome digitado",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).not.toHaveProperty("name");
    }
  });

  it("permite editar a posição sem informar nome, exigindo o cargo no fluxo", () => {
    const parsed = updateWorkforceNodeSchema.safeParse({ id: positionId, roleId });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.name).toBeUndefined();
    }
  });
});

describe("schema de edição do cargo da nova estrutura", () => {
  const roleIds = [
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  ];

  it("aceita salários dos níveis oficiais e de níveis livres", () => {
    const parsed = updateWorkforceRoleGroupSchema.safeParse({
      roleIds,
      name: "Soldador",
      levels: { I: "1500", II: 2500, III: "", IV: 4200, Pleno: "3100" },
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.levels).toEqual({
        I: 1500,
        II: 2500,
        III: null,
        IV: 4200,
        Pleno: 3100,
      });
    }
  });

  it("exige pelo menos um salário-base ao editar", () => {
    const parsed = updateWorkforceRoleGroupSchema.safeParse({
      roleIds,
      name: "Soldador",
      levels: { I: "", II: null, III: "", IV: null },
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toMatch(/pelo menos um nível/i);
    }
  });

  it("recusa salário negativo na edição", () => {
    expect(
      updateWorkforceRoleGroupSchema.safeParse({
        roleIds,
        name: "Soldador",
        levels: { I: 1500, II: -10 },
      }).success,
    ).toBe(false);
  });

  it("exige ao menos um nível e não repete níveis do cargo", () => {
    expect(
      updateWorkforceRoleGroupSchema.safeParse({
        roleIds: [],
        name: "Soldador",
        levels: { I: 1500 },
      }).success,
    ).toBe(false);
    expect(
      updateWorkforceRoleGroupSchema.safeParse({
        roleIds: [roleIds[0], roleIds[0]],
        name: "Soldador",
        levels: { I: 1500 },
      }).success,
    ).toBe(false);
  });
});

describe("schema de exclusão do cargo da nova estrutura", () => {
  it("exige os níveis do cargo", () => {
    expect(deleteWorkforceRoleGroupSchema.safeParse({ roleIds: [] }).success).toBe(false);
  });

  it("não repete os níveis informados", () => {
    const roleId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    expect(
      deleteWorkforceRoleGroupSchema.safeParse({ roleIds: [roleId, roleId] }).success,
    ).toBe(false);
  });

  it("aceita os níveis únicos do cargo", () => {
    expect(
      deleteWorkforceRoleGroupSchema.safeParse({
        roleIds: [
          "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        ],
      }).success,
    ).toBe(true);
  });
});
