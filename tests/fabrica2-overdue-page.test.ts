import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ProductionResult, ProductionRow, ProcessDefinition } from "@/lib/types/production";
import { parseProductionFilters } from "@/lib/utils/filters";

/**
 * Página da Fábrica 2: o card "Atrasados" usa a data da coluna ACAB e, com o
 * filtro ligado (`entrega=OVERDUE`), a lista é o próprio recorte, paginado no
 * banco com totais consistentes.
 */

vi.mock("server-only", () => ({}));

vi.mock("@/lib/repositories/orders.repository", () => ({
  getOrderFamilyAbbreviations: vi.fn().mockResolvedValue(new Map()),
}));

const {
  getProductionRowsMock,
  getProductionRowsScheduledMock,
  getActiveProcessesMock,
  getFabrica2SummaryMock,
} = vi.hoisted(() => ({
  getProductionRowsMock: vi.fn(),
  getProductionRowsScheduledMock: vi.fn(),
  getActiveProcessesMock: vi.fn(),
  getFabrica2SummaryMock: vi.fn(),
}));

vi.mock("@/lib/repositories/production.repository", () => ({
  getActiveProcesses: getActiveProcessesMock,
  getFabrica2FilteredSummary: getFabrica2SummaryMock,
  getProductionRows: getProductionRowsMock,
  getProductionRowsScheduled: getProductionRowsScheduledMock,
  getEventsByItemId: vi.fn(),
  getOrderProcessTargets: vi.fn(),
  getProductionOrderRows: vi.fn(),
  getProductionProcessById: vi.fn(),
  getProductionStats: vi.fn(),
  getAndLockProcessState: vi.fn(),
  insertProductionEvent: vi.fn(),
  updateProductionProcess: vi.fn(),
}));

vi.mock("@/lib/repositories/order-items.repository", () => ({
  getItemAggregate: vi.fn(),
  getItemProcessChain: vi.fn(),
  refreshOrderStatuses: vi.fn(),
}));
vi.mock("@/lib/services/scheduling.service", () => ({
  getScheduleIndex: vi.fn().mockResolvedValue({
    windowsByOrder: {
      order: { ACAB: { start: "2020-01-01", end: "2020-01-02" } },
    },
    expeditionByOrder: {},
  }),
}));

const { getProductionPage } = await import("@/lib/services/production.service");

const CATALOG: ProcessDefinition[] = [
  { id: "p-acab", code: "ACAB", name: "ACAB", displayOrder: 110, active: true, location: null, durationDays: 2 },
  { id: "p-qual", code: "QUALITY", name: "QUALITY", displayOrder: 120, active: true, location: null, durationDays: 1 },
  { id: "p-exp", code: "EXP", name: "EXP", displayOrder: 130, active: true, location: null, durationDays: 1 },
];

function cell(status: "NAO_INICIADO" | "CONCLUIDO" | "NAO_APLICAVEL") {
  return {
    id: `pp-${status}`,
    status,
    quantityPlanned: null,
    quantityCompleted: null,
    notes: null,
    completedAt: null,
  };
}

function row(
  overrides: Partial<ProductionRow> & {
    acab?: "NAO_INICIADO" | "CONCLUIDO" | "NAO_APLICAVEL";
    exp?: "NAO_INICIADO" | "CONCLUIDO";
  } = {},
): ProductionRow {
  const { acab = "NAO_INICIADO", exp = "NAO_INICIADO", ...rest } = overrides;
  return {
    orderItemId: rest.orderItemId ?? "item",
    orderId: "order",
    orderCode: "OF TT10",
    orderType: "OF",
    customerName: "ACME",
    orderStatus: "EM_PRODUCAO",
    family: "GUARDA CORPO",
    parentItem: "10GC45",
    description: "SUPORTE",
    quantity: 1,
    unitWeightKg: null,
    deliveryDate: "2020-01-10",
    itemStatus: "EM_PRODUCAO",
    op: null,
    overdue: false,
    seq: null,
    processes: {
      ACAB: cell(acab),
      QUALITY: cell("NAO_INICIADO"),
      EXP: cell(exp),
    },
    ...rest,
  };
}

function result(rows: ProductionRow[], total = rows.length): ProductionResult {
  return {
    rows,
    total,
    weightTotal: 0,
    qtyTotal: 0,
    overdue: { records: 0, qty: 0, weight: 0 },
    expedition: { records: 0, qty: 0, weight: 0 },
  };
}

/** Entrega no passado: ACAB (como os demais processos) fica vencido. */
const vencido1 = row({ orderItemId: "vencido-1", quantity: 4, unitWeightKg: 1.5 });
const vencido2 = row({ orderItemId: "vencido-2", quantity: 2 });
const vencido3 = row({ orderItemId: "vencido-3", quantity: 3, unitWeightKg: 2, exp: "CONCLUIDO" });
/** ACAB já concluído: data passada é esperada, não conta como atraso. */
const concluido = row({ orderItemId: "concluido", deliveryDate: "2020-01-10", acab: "CONCLUIDO" });
/** Outra linha da mesma OF: compartilha a janela agendada, apesar da entrega futura. */
const futuro = row({ orderItemId: "futuro", deliveryDate: "2099-01-02" });

const ALL_ROWS = [vencido1, vencido2, vencido3, concluido, futuro];

beforeEach(() => {
  getActiveProcessesMock.mockReset();
  getProductionRowsMock.mockReset();
  getProductionRowsScheduledMock.mockReset();
  getFabrica2SummaryMock.mockReset();
  getActiveProcessesMock.mockResolvedValue(CATALOG);
  getProductionRowsScheduledMock.mockImplementation(
    async (
      _client: unknown,
      filters: { page: number; pageSize: number },
      _today: string,
      schedule: { filterAcabOverdue: boolean; acabOverdueOrderIds: readonly string[] },
    ) => {
      const selected = schedule.filterAcabOverdue
        ? ALL_ROWS.filter(
            (item) =>
              schedule.acabOverdueOrderIds.includes(item.orderId) &&
              item.processes.ACAB?.status !== "NAO_APLICAVEL" &&
              item.processes.ACAB?.status !== "CONCLUIDO",
          )
        : ALL_ROWS;
      const qty = selected.reduce((sum, item) => sum + item.quantity, 0);
      const weight = selected.reduce(
        (sum, item) => sum + item.quantity * (item.unitWeightKg ?? 0),
        0,
      );
      const start = (filters.page - 1) * filters.pageSize;
      return {
        rows: selected.slice(start, start + filters.pageSize),
        total: selected.length,
        qtyTotal: qty,
        weightTotal: weight,
        overdue: { records: selected.length, qty, weight },
        acabamento: { records: 0, qty: 0, weight: 0 },
      };
    },
  );
  getFabrica2SummaryMock.mockResolvedValue({
    overdue: { records: 4, qty: 10, weight: 12 },
    acabamento: { records: 1, qty: 1, weight: 0 },
  });
});

describe("getProductionPage — card Atrasados pela data do ACAB", () => {
  it("carrega os cards na consulta inicial sem varrer todas as páginas", async () => {
    getProductionRowsMock.mockImplementation(
      async (_client: unknown, filters: { pageSize: number }) =>
        filters.pageSize === 1000 ? result(ALL_ROWS) : result(ALL_ROWS.slice(0, 2), ALL_ROWS.length),
    );

    const page = await getProductionPage({} as never, parseProductionFilters({}));

    expect(page.overdue).toEqual({ records: 4, qty: 10, weight: 12 });
    expect(page.acabamento).toEqual({ records: 1, qty: 1, weight: 0 });
    expect(getProductionRowsMock).toHaveBeenCalledTimes(1);
    expect(getFabrica2SummaryMock).toHaveBeenCalledTimes(1);
    expect(getFabrica2SummaryMock.mock.calls[0][3]).toEqual(["order"]);
    expect(getProductionRowsMock.mock.calls[0][1]).toMatchObject({
      page: 1,
      pageSize: parseProductionFilters({}).pageSize,
    });
    // A página continua vindo da RPC, com os filtros do usuário.
    expect(page.rows).toHaveLength(2);
    expect(page.total).toBe(5);
  });

  it("com entrega=OVERDUE a lista é o recorte do ACAB, paginado no banco", async () => {
    const page = await getProductionPage(
      {} as never,
      parseProductionFilters({ entrega: "OVERDUE", pagina: "2", porpagina: "2" }),
    );

    // O recorte antigo do banco é desligado para não perder itens antes da
    // comparação da data do ACAB.
    expect(getProductionRowsScheduledMock).toHaveBeenCalledTimes(1);
    expect(getProductionRowsScheduledMock.mock.calls[0]?.[1]).toMatchObject({
      delivery: "ALL",
      page: 2,
      pageSize: 2,
    });
    expect(getProductionRowsScheduledMock.mock.calls[0]?.[3]).toMatchObject({
      filterAcabOverdue: true,
      acabOverdueOrderIds: ["order"],
    });

    expect(page.total).toBe(4);
    expect(page.rows).toEqual([vencido3, futuro]);
    expect(page.overdue).toEqual({ records: 4, qty: 10, weight: 12 });
    expect(page.qtyTotal).toBe(10);
    expect(page.weightTotal).toBe(12);
    // Acabamento dentro do recorte: nenhum dos atrasados concluiu o ACAB.
    expect(page.acabamento).toEqual({ records: 0, qty: 0, weight: 0 });
    expect(getFabrica2SummaryMock).not.toHaveBeenCalled();
  });

  it("envia o tamanho da página da tela para a RPC agendada", async () => {
    const filters = parseProductionFilters({ entrega: "OVERDUE", pagina: "1", porpagina: "2" });
    await getProductionPage({} as never, filters);

    expect(getProductionRowsScheduledMock).toHaveBeenCalledTimes(1);
    expect(getProductionRowsScheduledMock.mock.calls[0]?.[1]).toMatchObject({
      page: 1,
      pageSize: 2,
    });
    expect(getProductionRowsMock).not.toHaveBeenCalled();
  });
});
