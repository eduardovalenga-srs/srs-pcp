import "server-only";

import type { SessionUser } from "@/lib/auth/session";
import { PROCESS_STATUS_LABELS, type ProcessStatus, type WeightGranularity } from "@/lib/constants/production";
import { ACAB_PROCESS_CODE, MP_PROCESS_CODE, SHIPMENT_PROCESS_CODE } from "@/lib/constants/processes";
import type { SupabaseServer } from "@/lib/supabase/types";
import type { CompletedWeightStats, FilteredKpiTotals, ProductionEvent, ProductionFilters, ProductionOrderResult, ProductionResult, ProductionRow, ProductionStats, ProcessDefinition } from "@/lib/types/production";
import type { OrderScheduleIndex } from "@/lib/types/scheduling";
import { getScheduleIndex } from "@/lib/services/scheduling.service";
import {
  getActiveProcesses,
  getCompletedWeightStats as getCompletedWeightStatsFromRepository,
  getFabrica2FilteredSummary as getFabrica2FilteredSummaryFromRepository,
  getProductionRowsScheduled,
  getEventsByItemId,
  getOrderProcessTargets,
  getOrderRootItemIdsByOrder,
  getProductionOrderRows,
  getProductionProcessById,
  getProductionRows,
  getProductionStats,
  getAndLockProcessState,
  insertProductionEvents,
  updateProductionProcess,
  updateProductionProcessesStatus,
} from "@/lib/repositories/production.repository";
import { getOrderFamilyAbbreviations } from "@/lib/repositories/orders.repository";
import {
  getItemAggregates,
  getItemProcessChain,
  getItemProcessChainWithChildren,
  getItemProcessChains,
  refreshOrderStatusesBulk,
  type ItemProcessChainEntry,
} from "@/lib/repositories/order-items.repository";
import {
  allowedProcessStatuses,
  concludedProcessesToReset,
  deriveOrderItemStatus,
  isAcabOverdue,
  isProcessOverdue,
  predecessorsBeforeProcess,
  predecessorsToComplete,
  productionRowsTotals,
} from "@/lib/utils/production";
import { collectAllPages, EXPORT_PAGE_SIZE } from "@/lib/utils/collect-pages";
import { mergeCompletedWeightStats } from "@/lib/utils/completed-weight";
import { todayISODate } from "@/lib/utils/dates";
import { filterAndSortByOrderFamily } from "@/lib/utils/order-family";
import { roundWeight } from "@/lib/utils/formatting";
import { DEFAULT_PRODUCTION_SORT } from "@/lib/utils/filters";
import {
  scheduleIndexForOrders,
  scheduledOrderIdsOverdue,
} from "@/lib/utils/sequenced-schedule";
import {
  processStatusUpdateSchema,
  processUpdateSchema,
  type ProcessStatusUpdateInput,
  type ProcessUpdateInput,
} from "@/lib/validators/production.schema";
import { firstZodMessage } from "@/lib/validators/common";

export interface ProductionPage extends Omit<ProductionResult, "expedition" | "overdue"> {
  /** KPI de itens cujo início de ACAB previsto já venceu. */
  overdue: FilteredKpiTotals;
  processes: ProcessDefinition[];
  /**
   * 065: itens do recorte com o ACABAMENTO (ACAB) concluído — card
   * "Acabamento" da Fábrica 2 (substituiu o card "Expedição").
   */
  acabamento: FilteredKpiTotals;
  /** Data de referência (AAAA-MM-DD) usada pela RPC — mesma base da regra de atraso. */
  today: string;
  /** Datas previstas por OF, vindas do sequenciamento (093). */
  schedule: OrderScheduleIndex;
}

/**
 * Varredura do conjunto filtrado INTEIRO com os recortes EM MEMÓRIA da
 * Fábrica 2 aplicados. Mantida para exportações e para a família da OF:
 *
 *  1. `entrega=OVERDUE` → recorte pela data da coluna ACAB anterior a hoje
 *     (regra do card "Atrasados"); a janela do banco é DESLIGADA antes da
 *     varredura para não descartar itens antes da comparação;
 *  2. 051 — filtro de processo "Atrasados" → recorte pelo INÍCIO previsto da
 *     janela do processo escolhido (ou de qualquer um, no filtro do grupo).
 *
 * Os dois combinam por E. A janela não existe no banco: a tela paginada
 * converte as janelas em conjuntos de OFs para filtrar antes da página; a
 * exportação ainda aplica o mesmo predicado sobre a varredura completa.
 */
export async function listFabrica2FilteredRows(
  client: SupabaseServer,
  filters: ProductionFilters,
  today: string,
  schedule: OrderScheduleIndex,
): Promise<ProductionRow[]> {
  const rows = await collectAllPages((page) =>
    getProductionRows(
      client,
      {
        ...filters,
        // Recorte do ACAB é em memória: a janela do banco ficaria de fora
        // (ou cortaria) itens que a comparação ainda precisa ver.
        delivery: filters.delivery === "OVERDUE" ? "ALL" : filters.delivery,
        page,
        pageSize: EXPORT_PAGE_SIZE,
      },
      today,
    ),
  );

  const deliveryCut =
    filters.delivery === "OVERDUE" ? rows.filter((row) => isAcabOverdue(row, schedule, today)) : rows;

  return filters.processOverdue
    ? deliveryCut.filter((row) => isProcessOverdue(row, schedule, filters.processCode, today))
    : deliveryCut;
}

/**
 * Card "Atrasados" da Fábrica 2 sobre um conjunto já filtrado: recorte pela
 * data da coluna ACAB (início previsto anterior a hoje).
 */
function acabOverdueTotalsOf(
  rows: readonly ProductionRow[],
  schedule: OrderScheduleIndex,
  today: string,
) {
  return productionRowsTotals(rows.filter((row) => isAcabOverdue(row, schedule, today)));
}

/** Itens do recorte com o ACABAMENTO concluído — card "Acabamento" da Fábrica 2. */
function acabamentoTotalsOf(rows: readonly ProductionRow[]) {
  return productionRowsTotals(
    rows.filter((row) => row.processes[ACAB_PROCESS_CODE]?.status === "CONCLUIDO"),
  );
}

/**
 * Página da Fábrica 2 (uma linha por item).
 *
 * O card "Atrasados" desta tela usa a data da coluna ACAB (início previsto
 * anterior a hoje), não a entrega. No caminho padrão, os dois cards são
 * agregados em SQL durante o carregamento inicial. Filtros dependentes do
 * calendário são empurrados para a RPC agendada; ordenação/filtro por família
 * ainda precisa do conjunto completo em memória.
 *
 * 051: o mesmo caminho vale para a opção "Atrasados" dos filtros de PROCESSO
 * (`procsatrasado=1`) — com ela ligada, a RPC recorta pelo processo escolhido
 * (ou por qualquer processo no filtro do grupo), combinando por E com ACAB.
 *
 * 065: o card "Acabamento" conta os itens com o processo ACAB marcado como
 * concluído dentro do mesmo recorte; seu resumo também vem da RPC.
 *
 * A gestão de OF continua usando `getProductionOrdersPage` (regra de atraso
 * por entrega, calculada na RPC).
 */
export async function getProductionPage(
  client: SupabaseServer,
  filters: ProductionFilters,
): Promise<ProductionPage> {
  const today = todayISODate();
  const processesPromise = getActiveProcesses(client);
  const schedulePromise = getScheduleIndex(client, processesPromise);

  const familySort = filters.sort === "product_family";
  const needsFamilyProcessing = Boolean(filters.orderFamilyAbbreviation) || familySort;

  // Recortes que precisam percorrer o conjunto inteiro: atraso da F2 e filtro
  // ou ordenação da família da OF. A paginação acontece após esses recortes.
  if (filters.delivery === "OVERDUE" || filters.processOverdue || needsFamilyProcessing) {
    const [processes, schedule] = await Promise.all([processesPromise, schedulePromise]);

    // Os recortes que dependem do Sequenciamento são aplicados em SQL antes
    // da paginação. A exceção é família da OF, cujo filtro/ordenação ainda
    // precisa do conjunto completo e segue pelo caminho abaixo.
    if (!needsFamilyProcessing) {
      const processCodes = filters.processOverdue
        ? filters.processCode === "ALL"
          ? processes.map((process) => process.code)
          : [filters.processCode]
        : [];
      const processOverdueByCode = Object.fromEntries(
        processCodes.map((code) => [
          code,
          scheduledOrderIdsOverdue(schedule, code, today),
        ]),
      );
      const baseFilters = {
        ...filters,
        delivery: filters.delivery === "OVERDUE" ? "ALL" as const : filters.delivery,
      };
      const result = await getProductionRowsScheduled(client, baseFilters, today, {
        filterAcabOverdue: filters.delivery === "OVERDUE",
        acabOverdueOrderIds: scheduledOrderIdsOverdue(schedule, ACAB_PROCESS_CODE, today),
        processOverdueByCode,
      });
      const familyAbbreviations = await getOrderFamilyAbbreviations(
        client,
        result.rows.map((row) => row.orderId),
      );
      const rows = result.rows.map((row) => ({
        ...row,
        ...(familyAbbreviations.has(row.orderId)
          ? { orderFamilyAbbreviation: familyAbbreviations.get(row.orderId) }
          : {}),
      }));

      return {
        rows,
        total: result.total,
        qtyTotal: result.qtyTotal,
        weightTotal: result.weightTotal,
        overdue: result.overdue,
        acabamento: result.acabamento,
        processes,
        today,
        schedule: scheduleIndexForOrders(schedule, rows.map((row) => row.orderId)),
      };
    }

    const baseFilters = {
      ...filters,
      orderFamilyAbbreviation: "",
      sort: familySort ? DEFAULT_PRODUCTION_SORT : filters.sort,
    };
    const cut = await listFabrica2FilteredRows(client, baseFilters, today, schedule);
    const familyAbbreviations = needsFamilyProcessing
      ? await getOrderFamilyAbbreviations(
          client,
          cut.map((row) => row.orderId),
        )
      : new Map<string, string>();
    const annotated = cut.map((row) => ({
      ...row,
      ...(familyAbbreviations.has(row.orderId)
        ? { orderFamilyAbbreviation: familyAbbreviations.get(row.orderId) }
        : {}),
    }));
    const filteredCut = filterAndSortByOrderFamily(
      annotated,
      filters.orderFamilyAbbreviation,
      filters.sortDir,
      familySort,
    );
    const totals = productionRowsTotals(filteredCut);
    const from = (filters.page - 1) * filters.pageSize;
    const pageRows = filteredCut.slice(from, from + filters.pageSize);
    return {
      rows: pageRows,
      total: filteredCut.length,
      qtyTotal: totals.qty,
      weightTotal: totals.weight,
      // Card "Atrasados": regra do ACAB sobre o conjunto filtrado — com
      // `entrega=OVERDUE` a própria lista já é esse recorte.
      overdue:
        filters.delivery === "OVERDUE" ? totals : acabOverdueTotalsOf(filteredCut, schedule, today),
      // Card "Acabamento": itens com o ACAB concluído dentro do MESMO recorte.
      acabamento: acabamentoTotalsOf(filteredCut),
      processes,
      today,
      schedule: scheduleIndexForOrders(schedule, pageRows.map((row) => row.orderId)),
    };
  }

  // A página começa a buscar as linhas imediatamente. Quando o índice global
  // fica pronto, a RPC compacta dos cards recebe só as OFs cuja janela ACAB
  // está vencida; ambas as leituras seguem em paralelo sempre que possível.
  const rowsPromise = getProductionRows(client, filters, today);
  const summaryPromise = schedulePromise.then((schedule) =>
    getFabrica2FilteredSummaryFromRepository(
      client,
      filters,
      today,
      scheduledOrderIdsOverdue(schedule, ACAB_PROCESS_CODE, today),
    ),
  );
  const [processes, schedule, result, summary] = await Promise.all([
    processesPromise,
    schedulePromise,
    rowsPromise,
    summaryPromise,
  ]);
  const familyAbbreviations = await getOrderFamilyAbbreviations(
    client,
    result.rows.map((row) => row.orderId),
  );
  const rows = result.rows.map((row) => ({
    ...row,
    ...(familyAbbreviations.has(row.orderId)
      ? { orderFamilyAbbreviation: familyAbbreviations.get(row.orderId) }
      : {}),
  }));
  const { total, qtyTotal, weightTotal } = result;
  return {
    rows,
    total,
    qtyTotal,
    weightTotal,
    overdue: summary.overdue,
    acabamento: summary.acabamento,
    processes,
    today,
    schedule: scheduleIndexForOrders(schedule, rows.map((row) => row.orderId)),
  };
}

export interface ProductionOrderPage extends ProductionOrderResult {
  processes: ProcessDefinition[];
  /** Data de referência (AAAA-MM-DD) usada pela RPC — mesma base da regra de atraso. */
  today: string;
  /** Datas previstas por OF, vindas do sequenciamento (093). */
  schedule: OrderScheduleIndex;
}

/**
 * Página da gestão de entregas CONSOLIDADA por OF (025): uma linha por
 * pedido, com quantidades/pesos somados e todos os processos agregados.
 * A Fábrica 2 continua usando `getProductionPage` (uma linha por item).
 */
export async function getProductionOrdersPage(
  client: SupabaseServer,
  filters: ProductionFilters,
): Promise<ProductionOrderPage> {
  const today = todayISODate();
  const familySort = filters.sort === "product_family";
  if (filters.orderFamilyAbbreviation || familySort) {
    const processesPromise = getActiveProcesses(client);
    const schedulePromise = getScheduleIndex(client, processesPromise);
    const [processes, schedule] = await Promise.all([
      processesPromise,
      schedulePromise,
    ]);
    const allOrders = await collectAllPages((page) =>
      getProductionOrderRows(
        client,
        {
          ...filters,
          orderFamilyAbbreviation: "",
          sort: familySort ? DEFAULT_PRODUCTION_SORT : filters.sort,
          page,
          pageSize: EXPORT_PAGE_SIZE,
        },
        today,
      ).then((result) => ({ rows: result.rows, total: result.total })),
    );
    const familyAbbreviations = await getOrderFamilyAbbreviations(
      client,
      allOrders.map((row) => row.orderId),
    );
    const annotated = allOrders.map((row) => ({
      ...row,
      ...(familyAbbreviations.has(row.orderId)
        ? { orderFamilyAbbreviation: familyAbbreviations.get(row.orderId) }
        : {}),
    }));
    const filteredOrders = filterAndSortByOrderFamily(
      annotated,
      filters.orderFamilyAbbreviation,
      filters.sortDir,
      familySort,
    );
    const from = (filters.page - 1) * filters.pageSize;
    const rows = filteredOrders.slice(from, from + filters.pageSize);

    // Os cards da Gestão contam itens raiz. Reutilizamos a visão por item para
    // manter os indicadores coerentes com o recorte por família da OF.
    const selectedOrderIds = new Set(filteredOrders.map((row) => row.orderId));
    const itemRows =
      selectedOrderIds.size === 0
        ? []
        : await collectAllPages((page) =>
            getProductionRows(
              client,
              {
                ...filters,
                // A gestão de OF pode incluir históricos; sua RPC de itens
                // precisa preservar o mesmo escopo das OFs agregadas.
                orderStatus: filters.orderStatus === "ALL" ? "TODAS" : filters.orderStatus,
                orderFamilyAbbreviation: "",
                sort: DEFAULT_PRODUCTION_SORT,
                page,
                pageSize: EXPORT_PAGE_SIZE,
              },
              today,
            ).then((result) => ({ rows: result.rows, total: result.total })),
          );
    const selectedItems = itemRows.filter((row) => selectedOrderIds.has(row.orderId));
    const overdueTotals = productionRowsTotals(selectedItems.filter((row) => row.overdue));
    const expeditionTotals = productionRowsTotals(
      selectedItems.filter((row) => row.processes[SHIPMENT_PROCESS_CODE]?.status === "CONCLUIDO"),
    );

    return {
      rows,
      total: filteredOrders.length,
      qtyTotal: filteredOrders.reduce((sum, row) => sum + row.quantity, 0),
      weightTotal: roundWeight(filteredOrders.reduce((sum, row) => sum + (row.weightTotal ?? 0), 0)),
      overdue: overdueTotals,
      expedition: expeditionTotals,
      processes,
      today,
      schedule: scheduleIndexForOrders(schedule, rows.map((row) => row.orderId)),
    };
  }

  const processesPromise = getActiveProcesses(client);
  const [result, processes, schedule] = await Promise.all([
    getProductionOrderRows(client, filters, today),
    processesPromise,
    getScheduleIndex(client, processesPromise),
  ]);
  const familyAbbreviations = await getOrderFamilyAbbreviations(
    client,
    result.rows.map((row) => row.orderId),
  );
  return {
    ...result,
    rows: result.rows.map((row) => ({
      ...row,
      ...(familyAbbreviations.has(row.orderId)
        ? { orderFamilyAbbreviation: familyAbbreviations.get(row.orderId) }
        : {}),
    })),
    processes,
    today,
    schedule: scheduleIndexForOrders(
      schedule,
      result.rows.map((row) => row.orderId),
    ),
  };
}

/** Indicadores do dashboard. */
export async function getDashboardData(client: SupabaseServer): Promise<ProductionStats> {
  return getProductionStats(client, todayISODate());
}

/** Peso marcado como concluído por processo, com matriz e série do período. */
export async function getDashboardCompletedWeight(
  client: SupabaseServer,
  granularity: WeightGranularity,
  anchor: string,
  processCode: string | null = null,
  productGroupIds: readonly number[] = [],
  withoutProductGroup = false,
): Promise<CompletedWeightStats> {
  if (productGroupIds.length === 0 && !withoutProductGroup) {
    return getCompletedWeightStatsFromRepository(client, granularity, anchor, processCode);
  }

  const selectedGroups: Array<number | null> = [
    ...productGroupIds,
    ...(withoutProductGroup ? [null] : []),
  ];
  const results = await Promise.all(
    selectedGroups.map((productGroupId) =>
      getCompletedWeightStatsFromRepository(
        client,
        granularity,
        anchor,
        processCode,
        productGroupId,
        productGroupId === null,
      ),
    ),
  );
  const merged = mergeCompletedWeightStats(results, productGroupIds, withoutProductGroup);
  if (!merged) {
    // Parser normalizes an empty selection to "all", so this is defensive.
    return getCompletedWeightStatsFromRepository(client, granularity, anchor, processCode);
  }
  return merged;
}

/** Histórico de alterações de um item. */
export async function getItemHistory(client: SupabaseServer, orderItemId: string): Promise<ProductionEvent[]> {
  return getEventsByItemId(client, orderItemId);
}

export interface UpdateProcessResult {
  changed: boolean;
  message: string;
}

/** Direção da cascata da linha do tempo de um item. */
type CascadeDirection = "forward" | "backward";

/** Cascata decidida em memória: processos a ajustar, itens atingidos e nota. */
interface CascadeComputation {
  targets: ItemProcessChainEntry[];
  /** Itens que tiveram algum processo ajustado (inclui os FILHOS no forward). */
  itemIds: string[];
  note: string;
}

/**
 * Cascata da linha do tempo (regra 62 revisada, 090): decide QUEM muda,
 * sem tocar no banco. A gravação fica a cargo do chamador, que pode fazer
 * tudo em lote (092).
 *
 *  - forward (o processo virou CONCLUIDO): os predecessores não iniciados
 *    da cadeia também viram CONCLUIDO. A cadeia é CONJUNTA — item RAIZ +
 *    seus itens FILHOS —, então concluir uma etapa da Fábrica 2 puxa a
 *    cadeia da Fábrica 1 (LASER…FICEP e KIT) dos filhos. O MP fica fora:
 *    é espelho do Recebimento de MP;
 *  - backward (o processo saiu de CONCLUIDO para NAO_INICIADO): só o
 *    PRÓPRIO item reinicia — todos os concluídos aplicáveis, ANTES e
 *    DEPOIS do alvo, voltam a NAO_INICIADO (o trabalho da outra fábrica
 *    não é desfeito).
 *
 * `NAO_APLICAVEL` fica fora da linha do tempo e nunca é tocado; quantidades
 * e observações de cada processo são preservadas.
 */
function computeCascade(
  chain: readonly ItemProcessChainEntry[],
  target: { productionProcessId: string; processCode: string },
  direction: CascadeDirection,
): CascadeComputation {
  const targets =
    direction === "forward"
      ? predecessorsToComplete(chain, target.productionProcessId)
      : concludedProcessesToReset(chain, target.processCode);

  return {
    targets,
    itemIds: [...new Set(targets.map((entry) => entry.orderItemId))],
    note:
      direction === "forward"
        ? `Concluído automaticamente ao concluir ${target.processCode}`
        : `Devolvido a não iniciado ao desmarcar ${target.processCode}`,
  };
}

/** Lê a cadeia do item e decide a cascata (edição unitária). */
async function loadCascade(
  client: SupabaseServer,
  target: {
    orderItemId: string;
    productionProcessId: string;
    processCode: string;
  },
  direction: CascadeDirection,
): Promise<CascadeComputation> {
  const chain =
    direction === "forward"
      ? await getItemProcessChainWithChildren(client, target.orderItemId)
      : await getItemProcessChain(client, target.orderItemId);
  return computeCascade(chain, target, direction);
}

/** Sufixo da mensagem quando a cascata ajustou processos ("" se nada mudou). */
function cascadeSuffix(count: number, direction: CascadeDirection): string {
  if (count === 0) return "";
  return direction === "forward"
    ? ` · +${count} concluído${count === 1 ? "" : "s"} automaticamente`
    : ` · ${count} processo${count === 1 ? "" : "s"} devolvido${count === 1 ? "" : "s"}`;
}

/**
 * Re-deriva o status agregado dos itens a partir dos processos + OP (013) e
 * grava item/OF em uma única RPC (092). Cancelado nunca é sobrescrito.
 */
async function refreshItemStatuses(
  client: SupabaseServer,
  orderItemIds: readonly string[],
): Promise<void> {
  if (orderItemIds.length === 0) return;

  const aggregates = await getItemAggregates(client, orderItemIds);
  const updates: { itemId: string; status: "PLANEJADO" | "EM_PRODUCAO" | "CONCLUIDO" }[] = [];

  for (const [itemId, aggregate] of aggregates) {
    if (aggregate.status === "CANCELADO") continue;
    const derived = deriveOrderItemStatus(
      aggregate.processStatuses.map((status) => ({ processCode: "", status })),
      aggregate.op,
    );
    if (derived !== aggregate.status) updates.push({ itemId, status: derived });
  }

  await refreshOrderStatusesBulk(client, updates);
}

interface ProcessStatusCascadeResult {
  cascadeDirection: CascadeDirection | null;
  cascadeCount: number;
}

/**
 * Aplica a cascata da situação e registra histórico + status derivado.
 * O chamador já gravou a nova situação do processo alvo — aqui só se decide
 * quem mais muda na linha do tempo, de forma idêntica à edição completa e à
 * ação rápida de conclusão.
 */
async function applyStatusCascadeAndRecord(
  client: SupabaseServer,
  sessionUser: SessionUser,
  current: {
    id: string;
    orderItemId: string;
    status: ProcessStatus;
    process: { code: string; name: string };
  },
  next: ProcessStatus,
  targetEvent: {
    eventType: "STATUS_CHANGE" | "DATA_CHANGE";
    oldQuantity: number | null;
    newQuantity: number | null;
    notes: string | null;
  },
): Promise<ProcessStatusCascadeResult> {
  // Cascata da linha do tempo (regra 62 revisada) — decidida ANTES da
  // derivação, que lê o estado final dos processos do item.
  let cascadeDirection: CascadeDirection | null = null;
  let cascade: CascadeComputation = { targets: [], itemIds: [], note: "" };
  if (current.status !== next) {
    if (next === "CONCLUIDO") {
      cascadeDirection = "forward";
    } else if (current.status === "CONCLUIDO" && next === "NAO_INICIADO") {
      cascadeDirection = "backward";
    }
    if (cascadeDirection) {
      cascade = await loadCascade(
        client,
        {
          orderItemId: current.orderItemId,
          productionProcessId: current.id,
          processCode: current.process.code,
        },
        cascadeDirection,
      );
    }
  }

  const cascadeStatus: ProcessStatus | null = cascadeDirection
    ? cascadeDirection === "forward"
      ? "CONCLUIDO"
      : "NAO_INICIADO"
    : null;

  // 092: a cascata inteira em um UPDATE (só a situação muda; quantidades e
  // observações de cada processo são preservadas).
  if (cascadeStatus && cascade.targets.length > 0) {
    await updateProductionProcessesStatus(
      client,
      cascade.targets.map((entry) => entry.id),
      cascadeStatus,
    );
  }

  // O evento do alvo e os da cascata saem no mesmo INSERT.
  await insertProductionEvents(client, [
    {
      productionProcessId: current.id,
      userId: sessionUser.id,
      eventType: targetEvent.eventType,
      oldStatus: current.status,
      newStatus: next,
      oldQuantity: targetEvent.oldQuantity,
      newQuantity: targetEvent.newQuantity,
      notes: targetEvent.notes,
    },
    ...cascade.targets.map((entry) => ({
      productionProcessId: entry.id,
      userId: sessionUser.id,
      eventType: "STATUS_CHANGE",
      oldStatus: entry.status,
      newStatus: cascadeStatus,
      oldQuantity: entry.quantityCompleted,
      newQuantity: entry.quantityCompleted,
      notes: cascade.note,
    })),
  ]);

  // 090: a cascata forward pode concluir processos dos itens FILHOS — o
  // status agregado deles também precisa ser re-derivado (e o da OF, via RPC).
  await refreshItemStatuses(
    client,
    [...new Set([current.orderItemId, ...cascade.itemIds])],
  );

  return { cascadeDirection, cascadeCount: cascade.targets.length };
}

/** Montagem da mensagem de uma alteração unitária de situação. */
function statusChangeMessage(
  current: {
    status: ProcessStatus;
    process: { name: string };
    item: { description: string };
  },
  next: ProcessStatus,
  cascade: ProcessStatusCascadeResult,
): string {
  const statusChanged = current.status !== next;
  const suffix = cascade.cascadeDirection
    ? cascadeSuffix(cascade.cascadeCount, cascade.cascadeDirection)
    : "";
  return statusChanged
    ? `${current.process.name}: ${current.item.description} → ${next.replace("_", " ").toLowerCase()}${suffix}`
    : `${current.process.name} atualizado.`;
}

/**
 * Atualização rápida de um processo (célula da tabela).
 *
 * Regras:
 *  - o avanço de status é explícito e a conclusão arrasta os predecessores
 *    da linha do tempo (cascata — regra 62 revisada; atravessa as fábricas,
 *    090: a cadeia F1+KIT dos itens filhos entra junto);
 *  - devolver o processo a "não iniciado" devolve os sucessores concluídos;
 *  - toda alteração gera um production_event;
 *  - o status agregado do item é derivado dos processos.
 */
export async function updateProcess(
  client: SupabaseServer,
  sessionUser: SessionUser,
  input: ProcessUpdateInput,
  options: { canEditQuantities: boolean },
): Promise<UpdateProcessResult> {
  const parsed = processUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(firstZodMessage(parsed.error));
  }

  const current = await getProductionProcessById(client, parsed.data.productionProcessId);
  if (!current) {
    throw new Error("Processo não encontrado.");
  }

  // 056: o MP é um espelho do recebimento de matéria-prima — a marcação
  // manual saiu de todas as telas e o serviço rejeita por cima.
  if (current.process.code === MP_PROCESS_CODE) {
    throw new Error(
      "A matéria-prima é registrada em Recebimento de MP (/recebimento-mp) — esta coluna é somente leitura.",
    );
  }

  const quantityPlanned = options.canEditQuantities ? parsed.data.quantityPlanned : current.quantityPlanned;
  const next: ProcessStatus = parsed.data.status;

  // Processo com situação restrita (regra do MP: só não iniciado/concluído).
  // O schema valida o ENUM; quem sabe qual status o processo aceita é aqui.
  const allowedStatuses = allowedProcessStatuses(current.process.code);
  if (!allowedStatuses.includes(next)) {
    const labels = allowedStatuses.map((value) => PROCESS_STATUS_LABELS[value].toLowerCase()).join(", ");
    throw new Error(`${current.process.name} aceita apenas as situações: ${labels}.`);
  }

  const changes: string[] = [];
  if (current.status !== next) changes.push("status");
  if (current.quantityPlanned !== quantityPlanned) changes.push("quantidade planejada");
  if (current.quantityCompleted !== parsed.data.quantityCompleted) changes.push("quantidade produzida");
  if ((current.notes ?? null) !== (parsed.data.notes ?? null)) changes.push("observações");

  if (changes.length === 0) {
    return { changed: false, message: "Nenhuma alteração para salvar." };
  }

  await updateProductionProcess(client, current.id, {
    status: next,
    quantityPlanned,
    quantityCompleted: parsed.data.quantityCompleted,
    notes: parsed.data.notes,
  });

  const cascade = await applyStatusCascadeAndRecord(client, sessionUser, current, next, {
    eventType: changes.includes("status") ? "STATUS_CHANGE" : "DATA_CHANGE",
    oldQuantity: current.quantityCompleted,
    newQuantity: parsed.data.quantityCompleted,
    notes: parsed.data.notes,
  });

  return {
    changed: true,
    message: statusChangeMessage(current, next, cascade),
  };
}

/**
 * Ação rápida de situação (clique na célula): grava SOMENTE a situação do
 * processo alvo, sem enviar quantidades ou observações possivelmente
 * desatualizadas. Reaproveita exatamente a cascata e o histórico da edição
 * completa (regra 62 revisada/090/092).
 */
export async function updateProcessStatus(
  client: SupabaseServer,
  sessionUser: SessionUser,
  input: ProcessStatusUpdateInput,
): Promise<UpdateProcessResult> {
  const parsed = processStatusUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(firstZodMessage(parsed.error));
  }

  const current = await getProductionProcessById(client, parsed.data.productionProcessId);
  if (!current) {
    throw new Error("Processo não encontrado.");
  }

  // 056: o MP é um espelho do recebimento de matéria-prima — sem edição manual.
  if (current.process.code === MP_PROCESS_CODE) {
    throw new Error(
      "A matéria-prima é registrada em Recebimento de MP (/recebimento-mp) — esta coluna é somente leitura.",
    );
  }

  const next: ProcessStatus = parsed.data.status;
  const allowedStatuses = allowedProcessStatuses(current.process.code);
  if (!allowedStatuses.includes(next)) {
    const labels = allowedStatuses.map((value) => PROCESS_STATUS_LABELS[value].toLowerCase()).join(", ");
    throw new Error(`${current.process.name} aceita apenas as situações: ${labels}.`);
  }

  if (current.status === next) {
    return { changed: false, message: "Nenhuma alteração para salvar." };
  }

  // Diferente de updateProcess, aqui não há patch de quantidades/observações:
  // só a situação e os carimbos de início/conclusão são atualizados.
  await updateProductionProcessesStatus(client, [current.id], next);

  const cascade = await applyStatusCascadeAndRecord(client, sessionUser, current, next, {
    eventType: "STATUS_CHANGE",
    oldQuantity: current.quantityCompleted,
    newQuantity: current.quantityCompleted,
    notes: current.notes,
  });

  return {
    changed: true,
    message: statusChangeMessage(current, next, cascade),
  };
}

export interface UpdateProcessBatchResult {
  changed: boolean;
  /** Itens cuja situação realmente mudou. */
  updated: number;
  /** Itens com o processo aplicável na OF (denominador do lote). */
  total: number;
  message: string;
}

/**
 * Edição EM LOTE de um processo (025 — célula da gestão de entregas
 * consolidada): aplica a mesma situação a TODOS os itens aplicáveis daquele
 * processo na OF inteira — ou somente aos itens de `orderItemIds` (033,
 * linha da Fábrica 1).
 *
 * Regras:
 *  - o escopo espelha a coluna exibida: cadeia F1 (LASER…FICEP) e KIT (039)
 *    grava nos itens FILHOS; MP e os demais (PRÉ-MTG…EXP) grava nos RAIZ;
 *  - `orderItemIds` (033) restringe o escopo a itens explícitos — é o que
 *    a célula AGRUPADA da Fábrica 1 usa (linhas repetidas do mesmo
 *    componente viram um lote naqueles itens, nunca na OF inteira);
 *  - itens NAO_APLICAVEL ficam de fora — o lote nunca recria um processo
 *    desmarcado no pedido (a célula "—" não é editável);
 *  - quantidades e observações por item NÃO mudam (seguem na Fábrica 2 e
 *    no detalhe do pedido) — só a situação;
 *  - a conclusão/desconclusão dispara a cascata da linha do tempo em cada
 *    item atingido (regra 62 revisada), antes da re-derivação; sem escopo
 *    explícito, concluir atravessa as fábricas (090) — o item raiz leva
 *    junto a cadeia F1 e o KIT dos seus filhos; com `orderItemIds`, a
 *    cascata fica restrita aos itens selecionados e às cadeias deles;
 *  - cada item alterado gera seu production_event e re-deriva o status
 *    agregado do item/OF, igual à edição unitária.
 */
export async function updateProcessBatch(
  client: SupabaseServer,
  sessionUser: SessionUser,
  input: {
    orderId: string;
    processCode: string;
    status: ProcessStatus;
    /** 033: escopo explícito de itens (linha agrupada da Fábrica 1). */
    orderItemIds?: readonly string[];
  },
): Promise<UpdateProcessBatchResult> {
  // 056: a edição em lote do MP saiu — o recebimento é registrado em
  // /recebimento-mp e o espelho recalcula a coluna de todas as listas.
  if (input.processCode === MP_PROCESS_CODE) {
    throw new Error(
      "A matéria-prima é registrada em Recebimento de MP (/recebimento-mp) — esta coluna é somente leitura.",
    );
  }

  // Processo com situação restrita (MP): mesma regra da edição unitária.
  const allowedStatuses = allowedProcessStatuses(input.processCode);
  if (!allowedStatuses.includes(input.status)) {
    const labels = allowedStatuses.map((value) => PROCESS_STATUS_LABELS[value].toLowerCase()).join(", ");
    throw new Error(`Este processo aceita apenas as situações: ${labels}.`);
  }

  const targets = await getOrderProcessTargets(
    client,
    input.orderId,
    input.processCode,
    input.orderItemIds ?? null,
  );
  const applicable = targets.filter((target) => target.status !== "NAO_APLICAVEL");
  if (applicable.length === 0) {
    throw new Error("Nenhum item desta OF tem este processo aplicável.");
  }

  // Só a situação muda: quantidades/observações do item são preservadas.
  const changedTargets = applicable.filter((target) => target.status !== input.status);
  const updated = changedTargets.length;

  // Cascata da linha do tempo decidida em memória — antes de re-derivar,
  // porque a derivação lê o estado final dos processos. Forward sem escopo
  // explícito atravessa as fábricas (item raiz + filhos, 090); com escopo
  // explícito (linha da Fábrica 1), fica restrito aos itens selecionados e
  // às cadeias deles — nunca aos demais itens da OF. Concluir em lote sempre
  // reconcilia os predecessores do escopo, inclusive quando o alvo já estava
  // concluído. Reabrir continua limitado aos alvos realmente alterados.
  const explicitItemScope = input.orderItemIds !== undefined;
  let cascadeDirection: CascadeDirection | null = null;
  if (input.status === "CONCLUIDO") {
    cascadeDirection = "forward";
  } else if (changedTargets.length > 0 && input.status === "NAO_INICIADO") {
    cascadeDirection = "backward";
  }

  const cascadeTargetsById = new Map<string, ItemProcessChainEntry>();
  const cascadeItemIds = new Set<string>();
  let cascadeNote = "";

  if (cascadeDirection === "forward") {
    // Na Fábrica 1 (escopo explícito), só entram os itens selecionados em que
    // o processo-alvo existe e é aplicável. Cada um é lido na própria
    // cadeia, sem filhos adicionais, então os predecessores sempre pertencem
    // ao mesmo item do alvo. Sem escopo (Gestão de OF), preserva a cadeia
    // conjunta da OF inteira — inclusive itens em que o alvo não se aplica.
    const chainItemIds = explicitItemScope
      ? [...new Set(applicable.map((target) => target.orderItemId))]
      : await getOrderRootItemIdsByOrder(client, input.orderId);
    const chains = await getItemProcessChains(client, chainItemIds, {
      includeChildren: !explicitItemScope,
    });

    cascadeNote = `Concluído automaticamente ao concluir ${input.processCode}`;
    for (const chain of chains.values()) {
      for (const entry of predecessorsBeforeProcess(chain, input.processCode)) {
        cascadeTargetsById.set(entry.id, entry);
        cascadeItemIds.add(entry.orderItemId);
      }
    }
  } else if (cascadeDirection === "backward") {
    // 092: uma leitura de cadeias para todos os alvos que realmente reabriram.
    const chains = await getItemProcessChains(
      client,
      changedTargets.map((target) => target.orderItemId),
      { includeChildren: false },
    );

    for (const target of changedTargets) {
      const cascade = computeCascade(
        chains.get(target.orderItemId) ?? [],
        { productionProcessId: target.id, processCode: input.processCode },
        cascadeDirection,
      );
      cascadeNote = cascade.note;
      for (const entry of cascade.targets) cascadeTargetsById.set(entry.id, entry);
      for (const orderItemId of cascade.itemIds) cascadeItemIds.add(orderItemId);
    }
  }

  // Alvos + cascata terminam no MESMO status: um único UPDATE por lote.
  const changesById = new Map<
    string,
    { oldStatus: ProcessStatus; quantityCompleted: number | null; eventNote: string | null }
  >();

  for (const target of changedTargets) {
    changesById.set(target.id, {
      oldStatus: target.status,
      quantityCompleted: target.quantityCompleted,
      eventNote: target.notes,
    });
  }
  for (const entry of cascadeTargetsById.values()) {
    if (changesById.has(entry.id)) continue;
    changesById.set(entry.id, {
      oldStatus: entry.status,
      quantityCompleted: entry.quantityCompleted,
      eventNote: cascadeNote,
    });
  }

  if (changesById.size > 0) {
    await updateProductionProcessesStatus(client, [...changesById.keys()], input.status);
    await insertProductionEvents(
      client,
      [...changesById.entries()].map(([productionProcessId, change]) => ({
        productionProcessId,
        userId: sessionUser.id,
        eventType: "STATUS_CHANGE",
        oldStatus: change.oldStatus,
        newStatus: input.status,
        oldQuantity: change.quantityCompleted,
        newQuantity: change.quantityCompleted,
        notes: change.eventNote,
      })),
    );
  }

  const cascadeCount = cascadeTargetsById.size;
  const changed = changesById.size > 0;

  // Status agregado re-derivado dos itens que mudaram — incluindo os FILHOS
  // alcançados pela cascata forward sem escopo explícito (090), para o
  // item/OF fecharem certo.
  await refreshItemStatuses(client, [
    ...new Set([
      ...changedTargets.map((target) => target.orderItemId),
      ...cascadeItemIds,
    ]),
  ]);

  const label = PROCESS_STATUS_LABELS[input.status].toLowerCase();
  const suffix = cascadeDirection ? cascadeSuffix(cascadeCount, cascadeDirection) : "";
  return {
    changed,
    updated,
    total: applicable.length,
    message:
      updated > 0
        ? `${input.processCode} → ${label} em ${updated} de ${applicable.length} ${applicable.length === 1 ? "item" : "itens"}${suffix}.`
        : cascadeCount > 0
          ? `${input.processCode} já estava concluído${suffix}.`
        : "Nenhuma alteração para salvar.",
  };
}

/** Detalhe de um processo para a folha de edição. */
export async function getProcessDetail(
  client: SupabaseServer,
  productionProcessId: string,
): Promise<Awaited<ReturnType<typeof getProductionProcessById>>> {
  return getProductionProcessById(client, productionProcessId);
}

/** Estado atual antes de editar (comparações do serviço). */
export async function getProcessState(
  client: SupabaseServer,
  productionProcessId: string,
): Promise<Awaited<ReturnType<typeof getAndLockProcessState>>> {
  return getAndLockProcessState(client, productionProcessId);
}
