import { randomUUID } from "node:crypto";

/**
 * Prefixo reservado para matrículas geradas pelo sistema.
 * As matrículas importadas da folha são numéricas, então o prefixo alfanumérico
 * impede colisão mesmo antes da restrição única por empresa.
 */
export const EMPLOYEE_REGISTRATION_PREFIX = "SIS-";

/** Gera uma matrícula alfanumérica única para cadastros manuais. */
export function generateEmployeeRegistration(): string {
  const suffix = randomUUID().replace(/-/g, "").toUpperCase();
  return `${EMPLOYEE_REGISTRATION_PREFIX}${suffix}`;
}
