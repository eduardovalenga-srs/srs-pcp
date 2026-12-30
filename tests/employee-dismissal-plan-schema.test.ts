import { describe, expect, it } from "vitest";

import { firstZodMessage } from "@/lib/validators/common";
import { employeeDismissalPlanSchema } from "@/lib/validators/employee-dismissal-plan.schema";

const employeeId = "11111111-1111-4111-8111-111111111111";

describe("employeeDismissalPlanSchema", () => {
  it("exige a data prevista ao marcar o desligamento", () => {
    const missing = employeeDismissalPlanSchema.safeParse({
      employeeId,
      marked: true,
      note: "Avaliação reprovada",
      expectedDismissalDate: "",
    });
    expect(missing.success).toBe(false);
    if (!missing.success) {
      expect(firstZodMessage(missing.error)).toBe("Informe a data prevista de desligamento.");
    }

    expect(
      employeeDismissalPlanSchema.safeParse({
        employeeId,
        marked: true,
        expectedDismissalDate: null,
      }).success,
    ).toBe(false);
  });

  it("aceita a data prevista válida na marcação", () => {
    const parsed = employeeDismissalPlanSchema.safeParse({
      employeeId,
      marked: true,
      note: "  Avaliação reprovada  ",
      expectedDismissalDate: "2026-03-10",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toMatchObject({
        marked: true,
        note: "Avaliação reprovada",
        expectedDismissalDate: "2026-03-10",
      });
    }
  });

  it("recusa data prevista em formato ou calendário inválido", () => {
    const parsed = employeeDismissalPlanSchema.safeParse({
      employeeId,
      marked: true,
      expectedDismissalDate: "2026-02-30",
    });

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(firstZodMessage(parsed.error)).toBe("Data prevista de desligamento inválida.");
    }
  });

  it("permite cancelar sem informar a data prevista", () => {
    const parsed = employeeDismissalPlanSchema.safeParse({
      employeeId,
      marked: false,
      note: "",
      expectedDismissalDate: null,
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.expectedDismissalDate).toBeNull();
      expect(parsed.data.note).toBeNull();
    }
  });
});
