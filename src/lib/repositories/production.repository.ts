import type { ProcessStatus, WeightGranularity } from "@/lib/constants/production";
import { CHILD_SCOPED_PROCESS_CODES } from "@/lib/constants/processes";
import type { ProductionOrderRowRecord, ProductionRowRecord, ProcessStatusValue } from "@/lib/types/database";
import type { SupabaseServer } from "@/lib/supabase/types";
import { collectAllPages, EXPORT_PAGE_SIZE } from "@/lib/utils/collect-pages";
import type {
  CompletedWeightStats,
  OrderProcessCell,
  ProductionEvent,
  ProductionFilteredSummary,
  ProductionFilters,
  ProductionOrderResult,
  ProductionOrderRow,
  ProductionResult,
  ProductionRow,
  ProductionStats,
  ProcessCell,
  ProcessDefinition,
} from "@/lib/types/production";
import { roundWeight, roundWeightOrNull } from "@/lib/utils/formatting";
import { assertOk } from "@/lib/utils/supabase-result";

function toNumber(value: number | string | null): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function mapProductionRow(raw: ProductionRowRecord): ProductionRow {
  const processes: Record<string, ProcessCell> = {};
  for (const [code, cell] of Object.entries(raw.processes ?? {})) {
    processes[code] = {
      // 039: célula KIT agregada dos filhos vem com id null (somente leitura).
      id: cell.id ?? null,
      status: cell.status,
      quantityPlanned: toNumber(cell.quantityPlanned),
      quantityCompleted: toNumber(cell.quantityCompleted),
      notes: cell.notes ?? null,
      completedAt: cell.completedAt ?? null,
      // 039: flag de agregado (KTI dos filhos na Fábrica 2).
      ...(cell.aggregated ? { aggregated: true } : {}),
    };
  }

  return {
    orderItemId: raw.order_item_id,
    orderId: raw.order_id,
    orderCode: raw.order_code,
    orderType: raw.order_type,
    customerName: raw.customer_name,
    orderStatus: raw.order_status,
    family: raw.family,
    parentItem: raw.parent_item,
    description: raw.description,
    quantity: toNumber(raw.quantity) ?? 0,
    unitWeightKg: toNumber(raw.unit_weight_kg),
    deliveryDate: raw.delivery_date,
    itemStatus: raw.item_status,
    op: raw.op ?? null,
    overdue: raw.overdue,
    // 036: sequência de fabricação do item (null = sem número).
    seq: toNumber(raw.seq),
    processes,
  };
}

/** Lista paginada da tela de gestão de entregas (filtros aplicados no banco). */
export async function getProductionRows(
  client: SupabaseServer,
  filters: ProductionFilters,
  today: string,
): Promise<ProductionResult> {
  const { data, error } = await client.rpc("get_production_rows", {
    p_search: filters.search || null,
    p_order_status:
      filters.orderStatus === "ATIVAS" || filters.orderStatus === "ALL"
        ? null
        : filters.orderStatus === "TODAS" ? "__ALL__" : filters.orderStatus,
    p_process_code: filters.processCode === "ALL" ? null : filters.processCode,
    p_process_status: filters.processStatus === "ALL" ? null : filters.processStatus,
    p_delivery_filter: filters.delivery,
    p_delivery_from: filters.deliveryFrom,
    p_delivery_to: filters.deliveryTo,
    p_today: today,
    p_sort: filters.sort,
    p_sort_dir: filters.sortDir,
    p_offset: (filters.page - 1) * filters.pageSize,
    p_limit: filters.pageSize,
    // filtros por coluna (007)
    p_order_code: filters.orderCode || null,
    p_customer: filters.customer || null,
    p_family: filters.family || null,
    p_parent_item: filters.parentItem || null,
    p_description: filters.description || null,
    p_qty_min: filters.qtyMin,
    p_qty_max: filters.qtyMax,
    p_weight_min: filters.weightMin,
    p_weight_max: filters.weightMax,
    // 038: seq por igualdade + coluna OP ("contém").
    p_seq: filters.seq,
    p_op: filters.op || null,
  });

  if (error) throw new Error(`Não foi possível carregar a gestão de OF: ${error.message}`);

  const rawRows = data ?? [];
  const total = rawRows.length > 0 ? Number(rawRows[0].total_count ?? 0) : 0;
  const weightTotal =
    rawRows.length > 0 ? roundWeight(Number(rawRows[0].weight_total ?? 0)) : 0;
  const qtyTotal = rawRows.length > 0 ? Number(rawRows[0].qty_total ?? 0) : 0;
  // 041: cards "Atrasados"/"Expedição" vêm do MESMO registro da primeira
  // linha (janela sobre o conjunto filtrado inteiro). Sem a migration o
  // campo vem undefined e o card degrada para 0.
  const overdue = rawRows.length > 0
    ? {
        records: Number(rawRows[0].overdue_count ?? 0),
        qty: Number(rawRows[0].overdue_qty ?? 0),
        weight: roundWeight(Number(rawRows[0].overdue_weight ?? 0)),
      }
    : { records: 0, qty: 0, weight: 0 };
  const expedition = rawRows.length > 0
    ? {
        records: Number(rawRows[0].expedition_count ?? 0),
        qty: Number(rawRows[0].expedition_qty ?? 0),
        weight: roundWeight(Number(rawRows[0].expedition_weight ?? 0)),
      }
    : { records: 0, qty: 0, weight: 0 };
  const rows = rawRows.map((row) => mapProductionRow(row));
  // A RPC ainda devolve `family_totals` (035/037) no registro da primeira
  // linha — a quebra por família não é mais exibida (somente os totais).
  return { rows, total, weightTotal, qtyTotal, overdue, expedition };
}

export interface ProductionScheduledPage {
  rows: ProductionRow[];
  total: number;
  qtyTotal: number;
  weightTotal: number;
  overdue: ProductionResult["overdue"];
  acabamento: ProductionResult["overdue"];
}

/**
 * Aplica os recortes das janelas do Sequenciamento no banco, antes da
 * paginação. A RPC base é executada uma vez para o conjunto filtrado inteiro;
 * a aplicação recebe apenas a página e os agregados.
 */
export async function getProductionRowsScheduled(
  client: SupabaseServer,
  filters: ProductionFilters,
  today: string,
  schedule: {
    filterAcabOverdue: boolean;
    acabOverdueOrderIds: readonly string[];
    processOverdueByCode: Readonly<Record<string, readonly string[]>>;
  },
): Promise<ProductionScheduledPage> {
  const { data, error } = await client.rpc("get_production_rows_scheduled", {
    p_search: filters.search || null,
    p_order_status:
      filters.orderStatus === "ATIVAS" || filters.orderStatus === "ALL"
        ? null
        : filters.orderStatus === "TODAS" ? "__ALL__" : filters.orderStatus,
    p_process_code: filters.processCode === "ALL" ? null : filters.processCode,
    p_process_status: filters.processStatus === "ALL" ? null : filters.processStatus,
    p_delivery_filter: filters.delivery,
    p_today: today,
    p_sort: filters.sort,
    p_sort_dir: filters.sortDir,
    p_offset: (filters.page - 1) * filters.pageSize,
    p_limit: filters.pageSize,
    p_order_code: filters.orderCode || null,
    p_customer: filters.customer || null,
    p_family: filters.family || null,
    p_parent_item: filters.parentItem || null,
    p_description: filters.description || null,
    p_qty_min: filters.qtyMin,
    p_qty_max: filters.qtyMax,
    p_weight_min: filters.weightMin,
    p_weight_max: filters.weightMax,
    p_delivery_from: filters.deliveryFrom,
    p_delivery_to: filters.deliveryTo,
    p_seq: filters.seq,
    p_op: filters.op || null,
    p_filter_acab_overdue: schedule.filterAcabOverdue,
    p_filter_process_overdue: filters.processOverdue,
    p_acab_overdue_order_ids: [...schedule.acabOverdueOrderIds],
    p_process_overdue_by_code: Object.fromEntries(
      Object.entries(schedule.processOverdueByCode).map(([code, orderIds]) => [
        code,
        [...orderIds],
      ]),
    ),
  });
  assertOk(error, "Não foi possível carregar a página agendada da Fábrica 2");

  const payload = (data ?? {}) as unknown as {
    rows?: ProductionRowRecord[];
    total?: number | string;
    qtyTotal?: number | string;
    weightTotal?: number | string;
    overdue?: { records?: number | string; qty?: number | string; weight?: number | string };
    acabamento?: { records?: number | string; qty?: number | string; weight?: number | string };
  };
  const totals = (value: typeof payload.overdue) => ({
    records: Number(value?.records ?? 0),
    qty: Number(value?.qty ?? 0),
    weight: roundWeight(Number(value?.weight ?? 0)),
  });

  return {
    rows: (payload.rows ?? []).map((row) => mapProductionRow(row)),
    total: Number(payload.total ?? 0),
    qtyTotal: Number(payload.qtyTotal ?? 0),
    weightTotal: roundWeight(Number(payload.weightTotal ?? 0)),
    overdue: totals(payload.overdue),
    acabamento: totals(payload.acabamento),
  };
}

/** Resumos dos cards da Fábrica 2 a partir do conjunto filtrado, sem carregar todas as linhas. */
export async function getFabrica2FilteredSummary(
  client: SupabaseServer,
  filters: ProductionFilters,
  today: string,
  acabOverdueOrderIds: readonly string[],
): Promise<ProductionFilteredSummary> {
  const { data, error } = await client.rpc("get_fabrica2_filtered_summary", {
    p_search: filters.search || null,
    p_order_status:
      filters.orderStatus === "ATIVAS" || filters.orderStatus === "ALL"
        ? null
        : filters.orderStatus === "TODAS" ? "__ALL__" : filters.orderStatus,
    p_process_code: filters.processCode === "ALL" ? null : filters.processCode,
    p_process_status: filters.processStatus === "ALL" ? null : filters.processStatus,
    p_delivery_filter: filters.delivery,
    p_today: today,
    p_order_code: filters.orderCode || null,
    p_customer: filters.customer || null,
    p_family: filters.family || null,
    p_parent_item: filters.parentItem || null,
    p_description: filters.description || null,
    p_qty_min: filters.qtyMin,
    p_qty_max: filters.qtyMax,
    p_weight_min: filters.weightMin,
    p_weight_max: filters.weightMax,
    p_delivery_from: filters.deliveryFrom,
    p_delivery_to: filters.deliveryTo,
    p_seq: filters.seq,
    p_op: filters.op || null,
    p_order_family_abbreviation: filters.orderFamilyAbbreviation || null,
    p_acab_overdue_order_ids: [...acabOverdueOrderIds],
  });
  assertOk(error, "Não foi possível carregar os indicadores da Fábrica 2");
  return (data ?? {
    overdue: { records: 0, qty: 0, weight: 0 },
    acabamento: { records: 0, qty: 0, weight: 0 },
  }) as unknown as ProductionFilteredSummary;
}

/** Indicador global do KIT da Fábrica 1, calculado sem carregar o dashboard inteiro. */
export async function getFabrica1ExpeditionTotals(
  client: SupabaseServer,
): Promise<{ count: number; qty: number; weight: number }> {
  const { data, error } = await client.rpc("get_fabrica1_expedition_totals");
  assertOk(error, "Não foi possível carregar o resumo do KIT");
  const result = (data ?? {}) as { count?: number | string; qty?: number | string; weight?: number | string };
  return {
    count: toNumber(result.count ?? null) ?? 0,
    qty: toNumber(result.qty ?? null) ?? 0,
    weight: roundWeight(toNumber(result.weight ?? null) ?? 0),
  };
}

function mapProductionOrderRow(raw: ProductionOrderRowRecord): ProductionOrderRow {
  const processes: Record<string, OrderProcessCell> = {};
  for (const [code, cell] of Object.entries(raw.processes ?? {})) {
    processes[code] = {
      status: cell.status,
      done: Number(cell.done ?? 0),
      applicable: Number(cell.applicable ?? 0),
      quantityPlanned: toNumber(cell.quantityPlanned),
      quantityCompleted: toNumber(cell.quantityCompleted),
      completedAt: cell.completedAt ?? null,
    };
  }

  return {
    orderId: raw.order_id,
    orderCode: raw.order_code,
    orderType: raw.order_type,
    customerName: raw.customer_name,
    orderStatus: raw.order_status,
    deliveryDate: raw.delivery_date,
    quantity: toNumber(raw.quantity) ?? 0,
    weightTotal: roundWeightOrNull(toNumber(raw.weight_kg)),
    overdue: raw.overdue,
    // 036: menor seq entre os itens raiz da OF (edição no nível OF propaga).
    seq: toNumber(raw.seq),
    processes,
  };
}

/**
 * Lista paginada CONSOLIDADA por OF (025) — uma linha por pedido, com
 * processos agregados. A tela da Fábrica 2 continua chamando
 * `getProductionRows` (uma linha por item): as duas visões coexistem.
 *
 * Os filtros de família/item pai/descrição não existem mais nesta tela
 * (as colunas foram removidas); a busca genérica continua varrendo esses
 * campos no servidor, então a OF aparece se qualquer item casar.
 */
export async function getProductionOrderRows(
  client: SupabaseServer,
  filters: ProductionFilters,
  today: string,
): Promise<ProductionOrderResult> {
  const { data, error } = await client.rpc("get_production_rows_by_order", {
    p_search: filters.search || null,
    // A gestão de entregas mantém o universo histórico; ATIVAS é o default
    // operacional exclusivo da tela da Fábrica 2.
    p_order_status:
      filters.orderStatus === "ALL" || filters.orderStatus === "ATIVAS" || filters.orderStatus === "TODAS"
        ? null
        : filters.orderStatus,
    p_process_code: filters.processCode === "ALL" ? null : filters.processCode,
    p_process_status: filters.processStatus === "ALL" ? null : filters.processStatus,
    p_delivery_filter: filters.delivery,
    p_delivery_from: filters.deliveryFrom,
    p_delivery_to: filters.deliveryTo,
    p_today: today,
    p_sort: filters.sort,
    p_sort_dir: filters.sortDir,
    p_offset: (filters.page - 1) * filters.pageSize,
    p_limit: filters.pageSize,
    // filtros por coluna (sobre os TOTAIS da OF)
    p_order_code: filters.orderCode || null,
    p_customer: filters.customer || null,
    p_qty_min: filters.qtyMin,
    p_qty_max: filters.qtyMax,
    p_weight_min: filters.weightMin,
    p_weight_max: filters.weightMax,
    // 038: seq da OF por igualdade (menor seq entre os itens raiz).
    p_seq: filters.seq,
  });

  if (error) throw new Error(`Não foi possível carregar a gestão de OF: ${error.message}`);

  const rawRows = data ?? [];
  const total = rawRows.length > 0 ? Number(rawRows[0].total_count ?? 0) : 0;
  const weightTotal =
    rawRows.length > 0 ? roundWeight(Number(rawRows[0].weight_total ?? 0)) : 0;
  const qtyTotal = rawRows.length > 0 ? Number(rawRows[0].qty_total ?? 0) : 0;
  // 041: cards "Atrasados"/"Expedição" — contam ITENS das OFs que passam
  // nos filtros (vêm agregados no registro da primeira linha). Sem a
  // migration o campo vem undefined e o card degrada para 0.
  const overdue = rawRows.length > 0
    ? {
        records: Number(rawRows[0].overdue_count ?? 0),
        qty: Number(rawRows[0].overdue_qty ?? 0),
        weight: roundWeight(Number(rawRows[0].overdue_weight ?? 0)),
      }
    : { records: 0, qty: 0, weight: 0 };
  const expedition = rawRows.length > 0
    ? {
        records: Number(rawRows[0].expedition_count ?? 0),
        qty: Number(rawRows[0].expedition_qty ?? 0),
        weight: roundWeight(Number(rawRows[0].expedition_weight ?? 0)),
      }
    : { records: 0, qty: 0, weight: 0 };
  const rows = rawRows.map((row) => mapProductionOrderRow(row));
  // A RPC ainda devolve `family_totals` (037) no registro da primeira
  // linha — a quebra por família não é mais exibida (somente os totais).
  return { rows, total, weightTotal, qtyTotal, overdue, expedition };
}

export interface OrderProcessTarget {
  id: string;
  orderItemId: string;
  status: ProcessStatus;
  quantityPlanned: number | null;
  quantityCompleted: number | null;
  notes: string | null;
}

/**
 * Registros de UM processo em todos os itens de uma OF — o alvo da edição
 * em lote da gestão de entregas (025).
 *
 * O escopo espelha a coluna exibida: a cadeia da Fábrica 1 (LASER…FICEP) e
 * o KIT (039) são rastreados nos ITENS FILHOS (é lá que a Fábrica 1 grava e
 * é de onde a gestão de OF lê); MP e os demais processos (PRÉ-MTG…EXPEDIÇÃO)
 * vêm dos itens RAIZ.
 */
export async function getOrderProcessTargets(
  client: SupabaseServer,
  orderId: string,
  processCode: string,
  /**
   * 033: escopo explícito de itens (linha agrupada da Fábrica 1) — filtra
   * as linhas de processo pelos ids informados e ignora a separação
   * pai/filho da OF. Quando vem nulo, o escopo é a OF inteira.
   */
  itemScope: readonly string[] | null = null,
): Promise<OrderProcessTarget[]> {
  const { data: process, error: processError } = await client
    .from("processes")
    .select("id")
    .eq("code", processCode)
    .maybeSingle();
  assertOk(processError, "Não foi possível carregar o processo");
  if (!process) return [];

  let itemIds: string[];
  if (itemScope !== null) {
    itemIds = [...itemScope];
  } else {
    const items = await collectAllPages(async (page) => {
      const from = (page - 1) * EXPORT_PAGE_SIZE;
      const { data, error, count } = await client
        .from("order_items")
        .select("id, parent_order_item_id", { count: "exact" })
        .eq("order_id", orderId)
        .order("id", { ascending: true })
        .range(from, from + EXPORT_PAGE_SIZE - 1);
      assertOk(error, "Não foi possível carregar os itens da OF");
      return { rows: data ?? [], total: count ?? 0 };
    });

    const isChildScope = CHILD_SCOPED_PROCESS_CODES.includes(processCode);
    itemIds = items
      .filter((item) =>
        isChildScope ? item.parent_order_item_id !== null : item.parent_order_item_id === null,
      )
      .map((item) => item.id);
  }
  if (itemIds.length === 0) return [];

  type Raw = {
    id: string;
    order_item_id: string;
    status: ProcessStatusValue;
    quantity_planned: number | string | null;
    quantity_completed: number | string | null;
    notes: string | null;
  };

  // Filtros `in` são enviados na URL do PostgREST. Manter cada lote pequeno
  // evita ultrapassar o limite de tamanho da URL em OFs com muitos itens.
  const PROCESS_READ_CHUNK_SIZE = 100;
  const rows: Raw[] = [];
  for (let index = 0; index < itemIds.length; index += PROCESS_READ_CHUNK_SIZE) {
    const itemIdChunk = itemIds.slice(index, index + PROCESS_READ_CHUNK_SIZE);
    const { data: batchRows, error: batchError } = await client
      .from("production_processes")
      .select("id, order_item_id, status, quantity_planned, quantity_completed, notes")
      .eq("process_id", process.id)
      .in("order_item_id", itemIdChunk);

    assertOk(batchError, "Não foi possível carregar os processos da OF");
    rows.push(...((batchRows ?? []) as unknown as Raw[]));
  }

  return rows.map((row) => ({
    id: row.id,
    orderItemId: row.order_item_id,
    status: row.status as ProcessStatus,
    quantityPlanned: toNumber(row.quantity_planned),
    quantityCompleted: toNumber(row.quantity_completed),
    notes: row.notes,
  }));
}

/** IDs das raízes da OF, paginados para montar a cadeia completa (raiz + filhos). */
export async function getOrderRootItemIdsByOrder(
  client: SupabaseServer,
  orderId: string,
): Promise<string[]> {
  const roots = await collectAllPages(async (page) => {
    const from = (page - 1) * EXPORT_PAGE_SIZE;
    const { data, error, count } = await client
      .from("order_items")
      .select("id", { count: "exact" })
      .eq("order_id", orderId)
      .is("parent_order_item_id", null)
      .order("id", { ascending: true })
      .range(from, from + EXPORT_PAGE_SIZE - 1);
    assertOk(error, "Não foi possível carregar os itens da OF");
    return { rows: data ?? [], total: count ?? 0 };
  });

  return roots.map((item) => item.id);
}

/** Estatísticas do dashboard e dos cards. */
export async function getProductionStats(client: SupabaseServer, today: string): Promise<ProductionStats> {
  const { data, error } = await client.rpc("get_production_stats", { p_today: today });
  if (error) throw new Error(`Não foi possível carregar o dashboard: ${error.message}`);
  // A RPC (037) ainda devolve as listas por família (overdue/expedition
  // families) — a quebra por família não é mais exibida nos cards.
  return data as unknown as ProductionStats;
}

/** Peso concluído por processo, matriz diária e série do dashboard (074/079). */
export async function getCompletedWeightStats(
  client: SupabaseServer,
  granularity: WeightGranularity,
  anchor: string,
  processCode: string | null,
  productGroupId: number | null = null,
  withoutProductGroup = false,
): Promise<CompletedWeightStats> {
  const { data, error } = await client.rpc("get_completed_weight_stats", {
    p_granularity: granularity,
    p_anchor: anchor,
    p_timezone: process.env.BUSINESS_TIMEZONE ?? "America/Sao_Paulo",
    p_process_code: processCode,
    p_product_group_id: productGroupId,
    p_without_product_group: withoutProductGroup,
  });
  assertOk(error, "Não foi possível carregar o peso concluído");
  return data as unknown as CompletedWeightStats;
}

/** Catálogo de processos ativos, na ordem de exibição. */
export async function getActiveProcesses(client: SupabaseServer): Promise<ProcessDefinition[]> {
  const { data, error } = await client
    .from("processes")
    .select("id, code, name, display_order, active, location, duration_days")
    .eq("active", true)
    .order("display_order", { ascending: true });

  assertOk(error, "Não foi possível carregar os processos");
  return (data ?? []).map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    displayOrder: row.display_order,
    active: row.active,
    location: row.location,
    durationDays: row.duration_days,
  }));
}

/** Catálogo completo (inclui inativos) — tela de configuração de processos. */
export async function getAllProcesses(client: SupabaseServer): Promise<ProcessDefinition[]> {
  const { data, error } = await client
    .from("processes")
    .select("id, code, name, display_order, active, location, duration_days")
    .order("display_order", { ascending: true });

  assertOk(error, "Não foi possível carregar os processos");
  return (data ?? []).map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    displayOrder: row.display_order,
    active: row.active,
    location: row.location,
    durationDays: row.duration_days,
  }));
}

/**
 * Próxima ordem de exibição: anexa o novo processo ao FINAL da cadeia
 * (maior ordem atual + 1). O número pode ter "buracos" (semente usa
 * 10, 20, 30…) — o que importa é a posição relativa.
 */
export async function getNextDisplayOrder(client: SupabaseServer): Promise<number> {
  const { data, error } = await client
    .from("processes")
    .select("display_order")
    .order("display_order", { ascending: false })
    .limit(1)
    .maybeSingle();

  assertOk(error, "Não foi possível calcular a ordem do processo");
  return (data?.display_order ?? 0) + 1;
}

/**
 * Reordena a cadeia de processos em uma única transação (RPC 009).
 * A função valida a lista completa e grava posição 1..N — os códigos
 * (LASER, SOLDA…) não são alterados.
 */
export async function reorderProcesses(client: SupabaseServer, orderedIds: string[]): Promise<void> {
  const { error } = await client.rpc("reorder_processes", { p_ids: orderedIds });
  assertOk(error, "Não foi possível reordenar os processos");
}

/**
 * Preenche linhas de produção ausentes (RPC 010): todo item precisa de
 * todo processo ativo — sem linha a célula fica "—" e sem data na
 * gestão de entregas. Idempotente e não altera status existente.
 * `processId` null = todos os processos ativos (usado após importar).
 * Retorna o nº de linhas criadas.
 */
export async function backfillProcess(
  client: SupabaseServer,
  processId?: string | null,
): Promise<number> {
  const { data, error } = await client.rpc("backfill_process", { p_process_id: processId ?? null });
  assertOk(error, "Não foi possível aplicar o processo aos itens");
  return Number(data ?? 0);
}

/** Cria um processo no catálogo (RLS: somente ADMIN). */
export async function insertProcess(
  client: SupabaseServer,
  input: { code: string; name: string; displayOrder: number; location: string | null; durationDays: number },
): Promise<ProcessDefinition> {
  const { data, error } = await client
    .from("processes")
    .insert({
      code: input.code,
      name: input.name,
      display_order: input.displayOrder,
      location: input.location,
      duration_days: input.durationDays,
    })
    .select("id, code, name, display_order, active, location, duration_days")
    .single();

  assertOk(error, "Não foi possível criar o processo");
  if (!data) throw new Error("Não foi possível criar o processo: registro não retornado.");
  return {
    id: data.id,
    code: data.code,
    name: data.name,
    displayOrder: data.display_order,
    active: data.active,
    location: data.location,
    durationDays: data.duration_days,
  };
}

/** Atualiza nome/situação/local/duração de um processo do catálogo (RLS: somente ADMIN). A posição na cadeia muda apenas pela RPC de reordenação. */
export async function updateProcessCatalog(
  client: SupabaseServer,
  processId: string,
  patch: {
    name: string;
    active: boolean;
    location: string | null;
    durationDays: number;
  },
): Promise<void> {
  const { error } = await client
    .from("processes")
    .update({
      name: patch.name,
      active: patch.active,
      location: patch.location,
      duration_days: patch.durationDays,
    })
    .eq("id", processId);

  assertOk(error, "Não foi possível atualizar o processo");
}

/** Registro de um processo específico (para a folha de edição). */
export async function getProductionProcessById(
  client: SupabaseServer,
  productionProcessId: string,
): Promise<{
  id: string;
  orderItemId: string;
  status: ProcessStatus;
  quantityPlanned: number | null;
  quantityCompleted: number | null;
  notes: string | null;
  process: { code: string; name: string };
  item: { description: string; quantity: number };
} | null> {
  const { data, error } = await client
    .from("production_processes")
    .select(
      `id, order_item_id, status, quantity_planned, quantity_completed, notes,
       processes!inner(code, name), order_items!inner(description, quantity)`,
    )
    .eq("id", productionProcessId)
    .maybeSingle();

  assertOk(error, "Não foi possível carregar o processo");
  if (!data) return null;

  type Raw = {
    id: string;
    order_item_id: string;
    status: ProcessStatusValue;
    quantity_planned: number | string | null;
    quantity_completed: number | string | null;
    notes: string | null;
    processes: { code: string; name: string };
    order_items: { description: string; quantity: number | string };
  };

  const row = data as unknown as Raw;
  return {
    id: row.id,
    orderItemId: row.order_item_id,
    status: row.status as ProcessStatus,
    quantityPlanned: toNumber(row.quantity_planned),
    quantityCompleted: toNumber(row.quantity_completed),
    notes: row.notes,
    process: { code: row.processes.code, name: row.processes.name },
    item: { description: row.order_items.description, quantity: toNumber(row.order_items.quantity) ?? 0 },
  };
}

export interface ProcessUpdatePatch {
  status: ProcessStatus;
  quantityPlanned: number | null;
  quantityCompleted: number | null;
  notes: string | null;
}

/** Atualiza a situação de um processo (retorna a linha anterior). */
export async function getAndLockProcessState(
  client: SupabaseServer,
  productionProcessId: string,
): Promise<{
  id: string;
  orderItemId: string;
  status: ProcessStatus;
  quantityPlanned: number | null;
  quantityCompleted: number | null;
  notes: string | null;
} | null> {
  const { data, error } = await client
    .from("production_processes")
    .select("id, order_item_id, status, quantity_planned, quantity_completed, notes")
    .eq("id", productionProcessId)
    .maybeSingle();

  assertOk(error, "Não foi possível carregar o processo");
  if (!data) return null;

  return {
    id: data.id,
    orderItemId: data.order_item_id,
    status: data.status as ProcessStatus,
    quantityPlanned: toNumber(data.quantity_planned),
    quantityCompleted: toNumber(data.quantity_completed),
    notes: data.notes,
  };
}

export async function updateProductionProcess(
  client: SupabaseServer,
  productionProcessId: string,
  patch: ProcessUpdatePatch,
): Promise<void> {
  const now = new Date().toISOString();
  const startedAt = patch.status === "NAO_INICIADO" || patch.status === "NAO_APLICAVEL" ? null : now;
  const completedAt = patch.status === "CONCLUIDO" ? now : null;

  const { error } = await client
    .from("production_processes")
    .update({
      status: patch.status,
      quantity_planned: patch.quantityPlanned,
      quantity_completed: patch.quantityCompleted,
      notes: patch.notes,
      started_at: startedAt,
      completed_at: completedAt,
    })
    .eq("id", productionProcessId);

  assertOk(error, "Não foi possível salvar o processo");
}

/**
 * Lotes de escrita: o filtro `id=in.(…)` viaja na URL do PostgREST e o
 * proxy corta URLs muito longas. 100 UUIDs (~3,7 KB) é seguro e mantém a
 * edição em lote de uma OF inteira em poucas requisições.
 */
const PROCESS_WRITE_CHUNK_SIZE = 100;

/** Lote do INSERT de histórico (payload JSON, não URL). */
const EVENT_INSERT_CHUNK_SIZE = 500;

/**
 * Atualiza a situação de VÁRIOS processos de uma vez (092 — cascata em
 * lote). Todos recebem o mesmo status; `started_at`/`completed_at` seguem a
 * mesma semântica de `updateProductionProcess`.
 *
 * A edição em lote sempre termina em um único status (CONCLUIDO no forward,
 * NAO_INICIADO no backward ou o status escolhido pelo usuário), então um
 * UPDATE por lote substitui N chamadas individuais.
 */
export async function updateProductionProcessesStatus(
  client: SupabaseServer,
  productionProcessIds: readonly string[],
  status: ProcessStatus,
): Promise<void> {
  const ids = [...new Set(productionProcessIds)];
  if (ids.length === 0) return;

  const now = new Date().toISOString();
  const startedAt = status === "NAO_INICIADO" || status === "NAO_APLICAVEL" ? null : now;
  const completedAt = status === "CONCLUIDO" ? now : null;

  for (let index = 0; index < ids.length; index += PROCESS_WRITE_CHUNK_SIZE) {
    const chunk = ids.slice(index, index + PROCESS_WRITE_CHUNK_SIZE);
    const { error } = await client
      .from("production_processes")
      .update({
        status,
        started_at: startedAt,
        completed_at: completedAt,
      })
      .in("id", chunk);

    assertOk(error, "Não foi possível salvar os processos");
  }
}

export interface ProductionEventInput {
  productionProcessId: string;
  userId: string;
  eventType: string;
  oldStatus: ProcessStatus | null;
  newStatus: ProcessStatus | null;
  oldQuantity: number | null;
  newQuantity: number | null;
  notes: string | null;
}

/** Registra VÁRIAS alterações no histórico em um INSERT por lote (092). */
export async function insertProductionEvents(
  client: SupabaseServer,
  events: readonly ProductionEventInput[],
): Promise<void> {
  if (events.length === 0) return;

  for (let index = 0; index < events.length; index += EVENT_INSERT_CHUNK_SIZE) {
    const chunk = events.slice(index, index + EVENT_INSERT_CHUNK_SIZE);
    const { error } = await client.from("production_events").insert(
      chunk.map((event) => ({
        production_process_id: event.productionProcessId,
        user_id: event.userId,
        event_type: event.eventType,
        old_status: event.oldStatus,
        new_status: event.newStatus,
        old_quantity: event.oldQuantity,
        new_quantity: event.newQuantity,
        notes: event.notes,
      })),
    );

    assertOk(error, "Não foi possível registrar o histórico");
  }
}

/** Registra uma alteração relevante no histórico (quem, quando, o que). */
export async function insertProductionEvent(
  client: SupabaseServer,
  event: ProductionEventInput,
): Promise<void> {
  await insertProductionEvents(client, [event]);
}

/** Histórico de alterações de um item. */
export async function getEventsByItemId(client: SupabaseServer, orderItemId: string): Promise<ProductionEvent[]> {
  const { data, error } = await client
    .from("production_events")
    .select(
      `id, production_process_id, event_type, old_status, new_status, old_quantity, new_quantity,
       notes, created_at,
       profiles!inner(name),
       production_processes!inner(order_item_id, processes!inner(code))`,
    )
    .eq("production_processes.order_item_id", orderItemId)
    .order("created_at", { ascending: false })
    .limit(100);

  assertOk(error, "Não foi possível carregar o histórico");

  type Raw = {
    id: string;
    production_process_id: string;
    event_type: string;
    old_status: ProcessStatusValue | null;
    new_status: ProcessStatusValue | null;
    old_quantity: number | string | null;
    new_quantity: number | string | null;
    notes: string | null;
    created_at: string;
    profiles: { name: string | null } | null;
    production_processes: { processes: { code: string } };
  };

  return ((data ?? []) as unknown as Raw[]).map((row) => ({
    id: row.id,
    productionProcessId: row.production_process_id,
    event_type: row.event_type,
    oldStatus: row.old_status as ProcessStatus | null,
    newStatus: row.new_status as ProcessStatus | null,
    oldQuantity: toNumber(row.old_quantity),
    newQuantity: toNumber(row.new_quantity),
    notes: row.notes,
    createdAt: row.created_at,
    userName: row.profiles?.name ?? null,
    processCode: row.production_processes?.processes?.code ?? null,
    itemDescription: null,
  }));
}
