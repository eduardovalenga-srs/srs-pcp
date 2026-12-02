import { describe, expect, it } from "vitest";

import { saveEmployeeSchema } from "@/lib/validators/employee.schema";

const employeeInput = {
  companyCode: "752",
  companyName: "SRS DESENVOLVIMENTO LTDA",
  name: "Ana Funcionária",
};

describe("modelo de cobrança do funcionário", () => {
  it("usa HORA como padrão e aceita KG", () => {
    expect(saveEmployeeSchema.parse(employeeInput).billingModel).toBe("HORA");
    expect(saveEmployeeSchema.parse({ ...employeeInput, billingModel: "KG" }).billingModel).toBe("KG");
  });

  it("rejeita modelos fora de HORA e KG", () => {
    expect(
      saveEmployeeSchema.safeParse({ ...employeeInput, billingModel: "DIARIA" }).success,
    ).toBe(false);
  });

  it("não exige nem aceita matrícula enviada pelo formulário", () => {
    const parsed = saveEmployeeSchema.parse({
      ...employeeInput,
      registration: "MATRICULA-ESCOLHIDA-PELO-USUARIO",
    });

    expect(parsed).not.toHaveProperty("registration");
  });
});
