import { describe, expect, it } from "vitest";

import {
  WORKFORCE_ROLE_BASE_LEVEL,
  WORKFORCE_ROLE_LEVELS,
  buildWorkforcePositionRoleOptions,
  compareWorkforceRoleLevels,
  groupWorkforceRolesByCargo,
  normalizeWorkforceRoleName,
  workforceRoleGroupKey,
} from "@/lib/types/workforce-allocation";
import { calculateWorkforceRoleSalaries } from "@/lib/workforce-role-salaries";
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
    expect(normalizeWorkforceRoleName("  Mecânico   Manutenção ")).toBe(
      "mecanico manutencao",
    );
    expect(normalizeWorkforceRoleName("Eletrecista de manutenção")).toBe(
      "eletricista de manutencao",
    );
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
  it("aceita somente o salário-base I-A", () => {
    const parsed = createWorkforceRoleSchema.safeParse({
      workId: WORK_ID,
      name: "Soldador",
      baseSalary: "2500.12345",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.baseSalary).toBe(2500.12345);
    }
  });

  it("recusa o cadastro sem salário I-A", () => {
    const parsed = createWorkforceRoleSchema.safeParse({
      workId: WORK_ID,
      name: "Soldador",
      baseSalary: "",
    });
    expect(parsed.success).toBe(false);
  });

  it("recusa salário negativo", () => {
    const parsed = createWorkforceRoleSchema.safeParse({
      workId: WORK_ID,
      name: "Soldador",
      baseSalary: -1,
    });
    expect(parsed.success).toBe(false);
  });

  it("exige nome e obra válida", () => {
    expect(
      createWorkforceRoleSchema.safeParse({
        workId: "obra-invalida",
        name: "",
        baseSalary: 1000,
      }).success,
    ).toBe(false);
  });

  it("declara os nove subníveis da tabela em ordem", () => {
    expect(WORKFORCE_ROLE_LEVELS).toEqual([
      "I-A", "I-B", "I-C", "II-A", "II-B", "II-C", "III-A", "III-B", "III-C",
    ]);
    expect(WORKFORCE_ROLE_BASE_LEVEL).toBe("I-A");
  });

  it("calcula incrementos de 3% e usa 4% somente entre III-B e III-C", () => {
    expect(calculateWorkforceRoleSalaries(1000)).toEqual({
      "I-A": 1000,
      "I-B": 1030,
      "I-C": 1060.9,
      "II-A": 1092.727,
      "II-B": 1125.50881,
      "II-C": 1159.27407,
      "III-A": 1194.0523,
      "III-B": 1229.87387,
      "III-C": 1279.06882,
    });
  });

  it("preserva a precisão I-A da tabela e reproduz o arredondamento exibido", () => {
    const salaries = calculateWorkforceRoleSalaries(2438.37318);
    expect(salaries["I-B"]).toBe(2511.52438);
    expect(salaries["III-C"]).toBe(3118.84711);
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

  it("aceita somente I-A como salário de entrada e aceita atualização de metadados sem salário", () => {
    const parsed = updateWorkforceRoleGroupSchema.safeParse({
      roleIds,
      name: "Soldador",
      baseSalary: "1500.12345",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.baseSalary).toBe(1500.12345);
    }
    expect(updateWorkforceRoleGroupSchema.safeParse({
      roleIds,
      name: "Soldador",
      baseSalary: null,
    }).success).toBe(true);
  });

  it("recusa salário negativo na edição", () => {
    expect(
      updateWorkforceRoleGroupSchema.safeParse({
        roleIds,
        name: "Soldador",
        baseSalary: -10,
      }).success,
    ).toBe(false);
  });

  it("exige ao menos um nível e não repete níveis do cargo", () => {
    expect(
      updateWorkforceRoleGroupSchema.safeParse({
        roleIds: [],
        name: "Soldador",
        baseSalary: 1500,
      }).success,
    ).toBe(false);
    expect(
      updateWorkforceRoleGroupSchema.safeParse({
        roleIds: [roleIds[0], roleIds[0]],
        name: "Soldador",
        baseSalary: 1500,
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
