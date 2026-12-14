import type {
  WorkforceAllocationExceptionRow,
  WorkforceAllocationLinkRow,
  WorkforceAllocationNodeRow,
  WorkforceAllocationNodeType,
  WorkforceAllocationRoleOptionRow,
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
} from "@/lib/types/database";

export type { WorkforceAllocationNodeType } from "@/lib/types/database";

export type WorkforceAllocationNode = WorkforceAllocationNodeRow;
export type WorkforceAllocationLink = WorkforceAllocationLinkRow;
export type WorkforceAllocationException = WorkforceAllocationExceptionRow;
export type WorkforceAllocationRoleOption = WorkforceAllocationRoleOptionRow;
export type WorkforceAllocationRole = WorkforceAllocationRoleRow;
export type WorkforceAllocationWork = WorkforceAllocationWorkRow;
export type WorkforceAllocationSubwork = WorkforceAllocationSubworkRow;

/** Subníveis da tabela salarial de referência, em ordem de cálculo. */
export const WORKFORCE_ROLE_LEVELS = [
  "I-A",
  "I-B",
  "I-C",
  "II-A",
  "II-B",
  "II-C",
  "III-A",
  "III-B",
  "III-C",
] as const;
export type WorkforceRoleLevel = (typeof WORKFORCE_ROLE_LEVELS)[number];
export const WORKFORCE_ROLE_BASE_LEVEL: WorkforceRoleLevel = "I-A";

type WorkforceRoleLike = {
  id: string;
  work_id: string;
  name: string;
  level: string;
};

/** Cargo lógico da nova estrutura: um ou mais níveis com o mesmo nome na obra. */
export type WorkforceRoleGroup<T extends WorkforceRoleLike = WorkforceRoleLike> = {
  key: string;
  workId: string;
  name: string;
  roles: T[];
};

/** Normaliza o nome para agrupar os níveis, espelhando a unicidade do banco. */
export function normalizeWorkforceRoleName(name: string): string {
  const normalized = name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  return normalized.replace(
    "eletrecista de manutencao",
    "eletricista de manutencao",
  );
}

export function workforceRoleGroupKey(role: Pick<WorkforceRoleLike, "work_id" | "name">): string {
  return `${role.work_id}::${normalizeWorkforceRoleName(role.name)}`;
}

/** Ordena os níveis do cargo (I, II, III, IV) antes de níveis livres/legados. */
export function compareWorkforceRoleLevels(left: string, right: string): number {
  const knownIndex = (level: string) => {
    const index = WORKFORCE_ROLE_LEVELS.indexOf(level.trim().toUpperCase() as WorkforceRoleLevel);
    if (index !== -1) return index;
    const legacyIndex = ["I", "II", "III", "IV"].indexOf(level.trim().toUpperCase());
    return legacyIndex === -1
      ? WORKFORCE_ROLE_LEVELS.length + 4
      : WORKFORCE_ROLE_LEVELS.length + legacyIndex;
  };
  const diff = knownIndex(left) - knownIndex(right);
  return diff !== 0 ? diff : left.localeCompare(right, "pt-BR");
}

/**
 * Agrupa os cargos por obra e nome. A nova estrutura grava um registro por
 * nível; a edição de EPIs e a exibição tratam o conjunto como um único cargo.
 */
export function groupWorkforceRolesByCargo<T extends WorkforceRoleLike>(
  roles: readonly T[],
): WorkforceRoleGroup<T>[] {
  const groups = new Map<string, WorkforceRoleGroup<T>>();
  for (const role of roles) {
    const key = workforceRoleGroupKey(role);
    const current = groups.get(key);
    if (current) current.roles.push(role);
    else {
      groups.set(key, {
        key,
        workId: role.work_id,
        name: role.name,
        roles: [role],
      });
    }
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      roles: [...group.roles].sort((left, right) =>
        compareWorkforceRoleLevels(left.level, right.level),
      ),
    }))
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
}

/** Opção do seletor de cargo da posição: um cargo principal por nome, sem níveis. */
export type WorkforcePositionRoleOption<T extends WorkforceRoleLike & { active: boolean }> = {
  key: string;
  name: string;
  /** Registro (nível) enviado ao salvar a posição. */
  roleId: string;
  /** Sem nível ativo e sem vínculo atual: opção indisponível para novas posições. */
  disabled: boolean;
  /** Cargo sem nenhum nível ativo. */
  inactive: boolean;
  roles: T[];
};

/**
 * Escolhe o nível que representa o cargo. Prefere o nível I ativo e, na falta
 * dele, o primeiro nível ativo; se o cargo estiver todo inativo, mantém a
 * ordenação dos níveis para não inviabilizar posições já vinculadas.
 */
function preferredWorkforceRole<T extends { level: string; active: boolean }>(
  roles: readonly T[],
): T {
  const activeRoles = roles.filter((role) => role.active);
  const pool = activeRoles.length > 0 ? activeRoles : roles;
  return (
    pool.find((role) => role.level.trim().toUpperCase() === WORKFORCE_ROLE_BASE_LEVEL) ??
    pool.find((role) => role.level.trim().toUpperCase() === "I") ??
    pool[0]
  );
}

/**
 * Monta as opções do seletor de cargo ao criar/editar uma posição. Cada cargo
 * aparece uma única vez e o `roleId` continua sendo o de um nível, pois é isso
 * que a posição armazena. Ao editar, o nível já vinculado é preservado.
 */
export function buildWorkforcePositionRoleOptions<
  T extends WorkforceRoleLike & { active: boolean },
>(
  roles: readonly T[],
  selectedRoleId?: string | null,
): WorkforcePositionRoleOption<T>[] {
  return groupWorkforceRolesByCargo(roles).map((group) => {
    const selected = selectedRoleId
      ? (group.roles.find((role) => role.id === selectedRoleId) ?? null)
      : null;
    const inactive = !group.roles.some((role) => role.active);
    return {
      key: group.key,
      name: group.name,
      roleId: (selected ?? preferredWorkforceRole(group.roles)).id,
      disabled: inactive && selected === null,
      inactive,
      roles: group.roles,
    };
  });
}

/** Próximo nível permitido abaixo de cada item da nova estrutura. */
export const WORKFORCE_ALLOCATION_CHILD_KIND: Record<
  WorkforceAllocationNodeType,
  WorkforceAllocationNodeType | null
> = {
  AREA: "SHIFT",
  SHIFT: "WORK_CENTER",
  WORK_CENTER: "POSITION",
  POSITION: null,
};

export const WORKFORCE_ALLOCATION_KIND_LABEL: Record<WorkforceAllocationNodeType, string> = {
  AREA: "Área",
  SHIFT: "Turno",
  WORK_CENTER: "Centro de trabalho",
  POSITION: "Posição",
};

/** Permissão de criação exigida por nível (espelha a RLS da migration 140). */
export const WORKFORCE_ALLOCATION_CREATE_PERMISSION = {
  AREA: "rh.allocations.create_area",
  SHIFT: "rh.allocations.create_shift",
  WORK_CENTER: "rh.allocations.create_work_center",
  POSITION: "rh.allocations.create_position",
} as const;

/** Funcionário exibido no quadro de alocação. */
export type WorkforceBoardEmployee = {
  id: string;
  registration: string;
  name: string;
  /** Posição na árvore antiga (fonte da migração). */
  legacyPositionId: string | null;
  /** Posição atual na nova estrutura. */
  workforcePositionId: string | null;
  /** Início do vínculo atual na nova estrutura. */
  workforceStartedAt: string | null;
  /** URL temporária da foto, ausente para perfis externos ou sem foto. */
  photoUrl?: string | null;
};

/** Vínculo ativo enriquecido com o caminho na nova estrutura. */
export type WorkforceAllocationAssignment = {
  employeeId: string;
  positionId: string;
  clientId: string;
  locationId: string;
  clientName: string;
  locationName: string;
  areaId: string | null;
  areaName: string;
  shiftName: string | null;
  workCenterName: string | null;
  positionName: string;
  leaderName: string | null;
  supervisorName: string | null;
  roleId: string | null;
};

/** Situação de um funcionário ativo no processo de migração. */
export type WorkforceMigrationStatus =
  | "MIGRADO"
  | "PENDENTE_MIGRACAO"
  | "EXCECAO_ABERTA"
  | "EXCECAO_RESOLVIDA"
  | "SEM_POSICAO_ANTERIOR";

export function resolveWorkforceMigrationStatus(
  employee: WorkforceBoardEmployee,
  openExceptionEmployeeIds: ReadonlySet<string>,
): WorkforceMigrationStatus {
  if (employee.workforcePositionId) return "MIGRADO";
  if (openExceptionEmployeeIds.has(employee.id)) return "EXCECAO_ABERTA";
  if (employee.legacyPositionId) return "PENDENTE_MIGRACAO";
  return "SEM_POSICAO_ANTERIOR";
}

/** Caminho exibido em seletores e resumos. */
export function formatWorkforceAllocationPath(
  assignment: Pick<
    WorkforceAllocationAssignment,
    "areaName" | "shiftName" | "workCenterName" | "positionName"
  >,
): string {
  return [
    assignment.areaName,
    assignment.shiftName,
    assignment.workCenterName,
    assignment.positionName,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" → ");
}
