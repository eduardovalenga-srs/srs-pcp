import { describe, expect, it } from "vitest";

import {
  mpReceiptFreeItemSchema,
  mpReceiptMaterialSchema,
  mpReceiptSchema,
} from "@/lib/validators/mp-receipt.schema";

describe("mpReceipt schemas — pesos em 2 casas", () => {
  it("normaliza kg recebidos e materiais livres em KG", () => {
    const received = mpReceiptMaterialSchema.safeParse({
      materialKey: "CHAPA::KG",
      description: "Chapa",
      unit: "KG",
      quantityKg: "1,005",
    });
    const freeKg = mpReceiptFreeItemSchema.safeParse({
      description: "Chapa avulsa",
      unit: "KG",
      quantity: "1,005",
    });

    expect(received.success && received.data.quantityKg).toBe(1.01);
    expect(freeKg.success && freeKg.data.quantity).toBe(1.01);
  });

  it("preserva a precisão de unidades não ponderais no material livre", () => {
    const result = mpReceiptFreeItemSchema.safeParse({
      description: "Perfil",
      unit: "M",
      quantity: "1,234",
    });
    expect(result.success && result.data.quantity).toBe(1.234);
  });

  it("valida os campos fiscais e arredonda o valor total da linha para centavos", () => {
    const result = mpReceiptSchema.safeParse({
      orderId: "order-1",
      entryNumber: "NF-123",
      entryDate: "2026-11-12",
      series: "1",
      operationNature: "Retorno de industrialização",
      cfop: "1902",
      ncm: "73089010",
      cst: "050",
      cfopReturn: "5902",
      cfopBilling: "5124",
      accessKey: "1".repeat(44),
      notes: "",
      materials: [
        {
          materialKey: "TUBO::KG",
          description: "TUBO",
          unit: "KG",
          quantityKg: "2",
          lineValue: "12,345",
        },
      ],
      freeItems: [
        {
          description: "Perfil",
          unit: "UN",
          quantity: "1",
          lineValue: "19,90",
        },
      ],
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.materials[0]?.lineValue).toBe(12.35);
    expect(result.data.freeItems[0]?.lineValue).toBe(19.9);
    expect(result.data.accessKey).toBe("1".repeat(44));
  });

  it("rejeita chave da NFe que não tem 44 dígitos", () => {
    const result = mpReceiptSchema.safeParse({
      orderId: "order-1",
      entryNumber: "NF-123",
      accessKey: "1".repeat(43),
      materials: [
        {
          materialKey: "TUBO::KG",
          description: "TUBO",
          unit: "KG",
          quantityKg: "2",
        },
      ],
    });

    expect(result.success).toBe(false);
  });
});
