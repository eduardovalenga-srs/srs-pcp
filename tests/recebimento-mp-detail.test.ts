import { describe, expect, it } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { RecebimentoMpDetail } from "@/components/recebimento-mp/RecebimentoMpDetail";
import type { MpReceiptDetail } from "@/lib/types/mp-receipt";

function html(node: ReactElement): string {
  return renderToStaticMarkup(node);
}

const entry: MpReceiptDetail = {
  id: "receipt-1",
  number: 12,
  orderId: "order-1",
  orderCode: "OF-100",
  customerName: "Cliente A",
  entryNumber: "NF-123",
  series: "1",
  entryDate: "2026-11-12",
  operationNature: "Retorno de industrialização",
  cfop: "1902",
  ncm: "73089010",
  cst: "050",
  cfopReturn: "5902",
  cfopBilling: "5124",
  accessKey: "1".repeat(44),
  notes: null,
  createdAt: "2026-11-12T10:00:00Z",
  userName: "Maria",
  materials: [
    {
      materialKey: "TUBO::KG",
      description: "TUBO",
      unit: "KG",
      quantityKg: 12.5,
      lineValue: 150,
    },
  ],
  freeItems: [{ description: "Perfil", unit: "UN", quantity: 2, lineValue: 19.9 }],
};

describe("detalhe do recebimento de MP", () => {
  it("exibe os campos fiscais e a chave de acesso somente no detalhe", () => {
    const markup = html(createElement(RecebimentoMpDetail, { entry }));

    expect(markup).toContain("Série da NF");
    expect(markup).toContain("Retorno de industrialização");
    expect(markup).toContain("CFOP Retorno");
    expect(markup).toContain("CFOP de Cobrança");
    expect(markup).toContain("Chave de acesso da NFe");
    expect(markup).toContain("1".repeat(44));
    expect(markup).toContain("R$ 150,00");
    expect(markup).toContain("R$ 19,90");
  });
});
