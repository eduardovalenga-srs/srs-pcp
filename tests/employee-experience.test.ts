import { describe, expect, it } from "vitest";

import {
  differenceInISODays,
  dismissalRecommendationFor,
  experiencePhaseFor,
} from "@/lib/utils/employee-experience";

/**
 * Admissão em 2026-01-05 (segunda):
 *  - marco de 45 dias: 2026-02-19 (quinta);
 *  - marco de 90 dias: 2026-04-05 (domingo) → último dia útil 2026-04-03 (sexta).
 */
const ADMISSION = "2026-01-05";

describe("experiencePhaseFor", () => {
  it("usa o ciclo de 45 dias antes do primeiro marco", () => {
    const phase = experiencePhaseFor(ADMISSION, "ATIVO", "2026-02-18");

    expect(phase).toMatchObject({
      kind: "FIRST_45",
      daysSinceAdmission: 44,
      milestoneDays: 45,
      milestoneDate: "2026-02-19",
      daysUntilMilestone: 1,
    });
  });

  it("troca para o ciclo de 90 dias exatamente no marco de 45", () => {
    const phase = experiencePhaseFor(ADMISSION, "ATIVO", "2026-02-19");

    expect(phase).toMatchObject({
      kind: "SECOND_90",
      daysSinceAdmission: 45,
      milestoneDays: 90,
      milestoneDate: "2026-04-05",
      daysUntilMilestone: 45,
    });
  });

  it("permanece no ciclo de 90 até o dia anterior ao marco", () => {
    expect(experiencePhaseFor(ADMISSION, "ATIVO", "2026-04-04")).toMatchObject({
      kind: "SECOND_90",
      daysUntilMilestone: 1,
    });
  });

  it("conclui a experiência exatamente no marco de 90", () => {
    expect(experiencePhaseFor(ADMISSION, "ATIVO", "2026-04-05")).toMatchObject({
      kind: "COMPLETED",
      daysSinceAdmission: 90,
    });
  });

  it("não calcula para inativos, sem admissão ou data inválida", () => {
    expect(experiencePhaseFor(ADMISSION, "INATIVO", "2026-02-18")).toBeNull();
    expect(experiencePhaseFor(null, "ATIVO", "2026-02-18")).toBeNull();
    expect(experiencePhaseFor("2026-02-30", "ATIVO", "2026-03-01")).toBeNull();
    expect(experiencePhaseFor(ADMISSION, "ATIVO", "2026-02-30")).toBeNull();
  });

  it("atravessa ano e considera ano bissexto nos dias corridos", () => {
    expect(experiencePhaseFor("2025-12-01", "ATIVO", "2025-12-31")).toMatchObject({
      daysSinceAdmission: 30,
      milestoneDate: "2026-01-15",
    });
    expect(experiencePhaseFor("2028-01-15", "ATIVO", "2028-01-20")).toMatchObject({
      milestoneDate: "2028-02-29",
    });
  });
});

describe("dismissalRecommendationFor", () => {
  it("antes do marco de 45 recomenda o último dia útil anterior a ele", () => {
    const recommendation = dismissalRecommendationFor(ADMISSION, "2026-02-10");

    expect(recommendation).toEqual({
      milestoneDays: 45,
      milestoneDate: "2026-02-19",
      recommendedDate: "2026-02-18",
      expired: false,
      daysUntilRecommended: 8,
    });
  });

  it("a partir do marco de 45 passa a recomendar o ciclo de 90", () => {
    expect(dismissalRecommendationFor(ADMISSION, "2026-02-19")).toEqual({
      milestoneDays: 90,
      milestoneDate: "2026-04-05",
      recommendedDate: "2026-04-03",
      expired: false,
      daysUntilRecommended: 43,
    });
  });

  it("pula o fim de semana do marco de 90 (domingo → sexta)", () => {
    expect(dismissalRecommendationFor(ADMISSION, "2026-04-04")?.recommendedDate).toBe(
      "2026-04-03",
    );
  });

  it("marca a recomendação como vencida depois da data, sem recalcular", () => {
    const recommendation = dismissalRecommendationFor(ADMISSION, "2026-04-10");

    expect(recommendation).toMatchObject({
      milestoneDays: 90,
      recommendedDate: "2026-04-03",
      expired: true,
      daysUntilRecommended: -7,
    });
  });

  it("é estritamente anterior quando o marco cai em dia útil", () => {
    // 2026-01-06 (terça) + 45 = 2026-02-20 (sexta) → recomenda quinta 02-19.
    expect(
      dismissalRecommendationFor("2026-01-06", "2026-02-01")?.recommendedDate,
    ).toBe("2026-02-19");
  });

  it("não calcula sem admissão válida", () => {
    expect(dismissalRecommendationFor(null, "2026-02-18")).toBeNull();
    expect(dismissalRecommendationFor("2026-13-01", "2026-02-18")).toBeNull();
  });
});

describe("differenceInISODays", () => {
  it("conta dias corridos sem deslocamento de fuso", () => {
    expect(differenceInISODays("2026-01-05", "2026-01-06")).toBe(1);
    expect(differenceInISODays("2026-03-01", "2026-02-28")).toBe(-1);
    expect(differenceInISODays("2026-01-05", "2026-02-19")).toBe(45);
  });
});
