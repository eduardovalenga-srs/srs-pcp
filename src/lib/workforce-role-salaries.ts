import {
  WORKFORCE_ROLE_LEVELS,
  type WorkforceRoleLevel,
} from "@/lib/types/workforce-allocation";

const INTERMEDIATE_DECIMALS = 10;

function roundTo(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}

/**
 * Gera os nove subníveis a partir do salário I-A.
 *
 * A cadeia mantém dez casas intermediárias e normaliza o resultado para cinco,
 * como a escala adotada no banco para a tabela de referência. A interface
 * continua exibindo moeda com duas casas.
 */
export function calculateWorkforceRoleSalaries(
  baseSalary: number,
): Record<WorkforceRoleLevel, number> {
  if (!Number.isFinite(baseSalary) || baseSalary < 0) {
    throw new Error("Informe um salário-base I-A válido.");
  }

  const result = {} as Record<WorkforceRoleLevel, number>;
  let value = roundTo(baseSalary, 5);

  WORKFORCE_ROLE_LEVELS.forEach((level, index) => {
    if (index > 0) {
      value *= index === WORKFORCE_ROLE_LEVELS.length - 1 ? 1.04 : 1.03;
      value = roundTo(value, INTERMEDIATE_DECIMALS);
    }
    result[level] = roundTo(value, 5);
  });

  return result;
}

