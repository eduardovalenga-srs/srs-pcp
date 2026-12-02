import type { DeliveryFilter } from "@/lib/constants/pagination";
import type { OrderStatus } from "@/lib/constants/orders";
import type { ProcessStatus, WeightGranularity } from "@/lib/constants/production";

/** Situação de um processo em um item (célula da tabela). */
export interface ProcessCell {
  /**
   * 039: o `id` é null na célula KIT agregada dos filhos (Fábrica 2) —
   * não aponta para nenhuma linha de `production_processes` e a célula
   * é somente leitura (a marcação do kit acontece na Fábrica 1).
   */
  id: string | null;
  status: ProcessStatus;
  quantityPlanned: number | null;
  quantityCompleted: number | null;
  notes: string | null;
  /** 031: data/hora efetiva da conclusão (production_processes.completed_at). */
  completedAt: string | null;
  /**
   * 039: true quando a célula é um AGREGADO das linhas dos filhos (só o
   * KIT, na Fábrica 2) — exibição sem edição, para não apontar gravação
   * para a linha do pai (que não é onde o kit mora).
   */
  aggregated?: boolean;
}

/**
 * Célula de processo AGREGADA por OF (025): soma quantidades e situações
 * de todos os itens aplicáveis da OF naquele processo. A edição em lote
 * aplica a mesma situação a todos eles — os números ficam aqui para o
 * tooltip e para o contador "feito/aplicável".
 */
export interface OrderProcessCell {
  /** Pior situação entre os itens aplicáveis (NAO_INICIADO > CONCLUIDO). */
  status: ProcessStatus;
  /** Quantos itens aplicáveis estão CONCLUIDO (numerador do contador). */
  done: number;
  /** Quantos itens têm o processo aplicável (0 => a célula vira "—"). */
  applicable: number;
  quantityPlanned: number | null;
  quantityCompleted: number | null;
  /** 031: maior data/hora efetiva entre os itens concluídos (031). */
  completedAt: string | null;
}

/** Linha da tela de gestão de entregas — UMA por pedido (OF/OS) (025). */
export interface ProductionOrderRow {
  orderId: string;
  orderCode: string;
  orderType: string;
  /** Abreviação da família de produto vinculada à OF. */
  orderFamilyAbbreviation?: string | null;
  customerName: string;
  orderStatus: OrderStatus;
  /** Entrega exibida = data do PEDIDO (orders.delivery_date). */
  deliveryDate: string | null;
  /** Soma das quantidades dos itens raiz da OF. */
  quantity: number;
  /** Soma do peso total (qtd × peso unit.) dos itens raiz da OF. */
  weightTotal: number | null;
  /** Entrega do pedido vencida e algum item raiz sem EXPEDIÇÃO concluída. */
  overdue: boolean;
  /** 036: menor seq entre os itens raiz da OF (null = sem número). */
  seq: number | null;
  /** Todas as etapas do catálogo, agregadas pela OF (código -> célula). */
  processes: Record<string, OrderProcessCell>;
}

/** Linha da tela de gestão de entregas. */
export interface ProductionRow {
  orderItemId: string;
  orderId: string;
  orderCode: string;
  orderType: string;
  /** Abreviação da família de produto vinculada à OF (não é o tipo do item). */
  orderFamilyAbbreviation?: string | null;
  customerName: string;
  orderStatus: OrderStatus;
  family: string;
  parentItem: string;
  description: string;
  quantity: number;
  unitWeightKg: number | null;
  deliveryDate: string | null;
  itemStatus: OrderStatus;
  /** Código da Ordem de Produção (013) — null = em espera. */
  op: string | null;
  overdue: boolean;
  /** 036: sequência de fabricação do item (null = sem número). */
  seq: number | null;
  processes: Record<string, ProcessCell>;
}

export interface ProductionFilters {
  search: string;
  /** ATIVAS é o escopo padrão das fábricas; ALL inclui também OFs encerradas. */
  orderStatus: OrderStatus | "ATIVAS" | "TODAS" | "ALL";
  processCode: string | "ALL";
  processStatus: ProcessStatus | "ALL";
  /**
   * Nova opção dos filtros de PROCESSO da Fábrica 2: "Atrasados" — itens
   * cujo INÍCIO previsto da janela daquele processo já passou e o processo
   * ainda não concluiu (mesma regra da cor vermelha da célula).
   *
   * É um VALOR por filtro de processo (substitui `processStatus`), não um
   * status do banco: por isso mora numa flag própria e a RPC nunca a vê.
   * Só a Fábrica 2 aplica o recorte (em memória); a Gestão de OF ignora.
   */
  processOverdue: boolean;
  delivery: DeliveryFilter;
  /**
   * Período de entrega (014): datas YYYY-MM-DD ou null (lado aberto).
   * Inclusivo nos dois limites; itens sem data ficam de fora quando
   * o lado correspondente está definido.
   */
  deliveryFrom: string | null;
  deliveryTo: string | null;
  /** Filtro por coluna — texto ("contém"). */
  orderCode: string;
  /** Filtro por abreviação da família de produto vinculada à OF ("contém"). */
  orderFamilyAbbreviation: string;
  customer: string;
  family: string;
  parentItem: string;
  description: string;
  /** 038: coluna OP ("contém") — só a Fábrica 2 exibe a coluna. */
  op: string;
  /** Filtro por coluna — faixa numérica (null = sem limite). */
  qtyMin: number | null;
  qtyMax: number | null;
  weightMin: number | null;
  weightMax: number | null;
  /**
   * 038: coluna Seq. por IGUALDADE (seq = N). O número é exclusivo por
   * OF (trigger da 038) — o filtro devolve a linha do planejamento.
   */
  seq: number | null;
  sort: string;
  sortDir: "asc" | "desc";
  page: number;
  pageSize: number;
}

/**
 * Totais de um recorte do conjunto filtrado (janela inteira, todas as
 * páginas) — 041: cards "Atrasados"/"Expedição" das telas de produção;
 * 065: na Fábrica 2 o terceiro card é "Acabamento" (ACAB concluído).
 */
export interface FilteredKpiTotals {
  /** Nº de ITENS (raiz) do recorte. */
  records: number;
  /** Soma da coluna "Qtd." dos itens do recorte. */
  qty: number;
  /** Soma da coluna "Peso" (kg) dos itens do recorte. */
  weight: number;
}

/** Cards de resumo da Fábrica 2, carregados juntos sob demanda. */
export interface ProductionFilteredSummary {
  overdue: FilteredKpiTotals;
  acabamento: FilteredKpiTotals;
}

/** Resultado da listagem da Fábrica 2 (uma linha por item raiz). */
export interface ProductionResult {
  rows: ProductionRow[];
  total: number;
  /** Peso total (kg) da lista filtrada inteira — soma da coluna "Peso" de todas as páginas. */
  weightTotal: number;
  /** Soma da coluna "Qtd." da lista filtrada inteira — de todas as páginas. */
  qtyTotal: number;
  /**
   * 041: itens atrasados do conjunto FILTRADO. Na Fábrica 2 a regra é a
   * data da coluna ACAB (início previsto anterior a hoje) com o processo
   * ainda não concluído, calculada em memória pelo serviço.
   */
  overdue: FilteredKpiTotals;
  /**
   * 041: itens com EXPEDIÇÃO concluída do conjunto filtrado (card
   * "Expedição"). 065: a Fábrica 2 não lê mais este campo — o card dela é
   * "Acabamento" (`ProductionPage.acabamento`, ACAB concluído em memória).
   */
  expedition: FilteredKpiTotals;
}

/** Resultado da listagem consolidada por OF (025). */
export interface ProductionOrderResult {
  rows: ProductionOrderRow[];
  total: number;
  /** Peso total (kg) da lista filtrada inteira — soma dos pesos das OFs. */
  weightTotal: number;
  /** Soma das quantidades da lista filtrada inteira — de todas as páginas. */
  qtyTotal: number;
  /**
   * 041: ITENS atrasados dentro das OFs que passam nos filtros — o card
   * "Atrasados" conta itens (como antes), mas só do recorte filtrado.
   */
  overdue: FilteredKpiTotals;
  /** 041: ITENS com EXPEDIÇÃO concluída dentro das OFs filtradas (card "Expedição"). */
  expedition: FilteredKpiTotals;
}

/** Processo do catálogo (ordem de exibição). */
export interface ProcessDefinition {
  id: string;
  code: string;
  name: string;
  displayOrder: number;
  active: boolean;
  /** Onde o processo acontece (ex.: "Fábrica 1"). */
  location: string | null;
  /** Duração mínima do processo em dias úteis — base das datas previstas. */
  durationDays: number;
}

/** Estatísticas do dashboard. */
export interface ProcessStat {
  code: string;
  name: string;
  displayOrder: number;
  total: number;
  pending: number;
  done: number;
}

export interface ProductionStats {
  totalOrders: number;
  ordersByStatus: Record<string, number>;
  totalItems: number;
  itemsByStatus: Record<string, number>;
  itemsInProduction: number;
  itemsDone: number;
  itemsOverdue: number;
  delivery: {
    overdue: number;
    /** Soma da coluna "Qtd." dos itens em atraso (019). */
    overdueQty: number;
    /** Soma da coluna "Peso" dos itens em atraso (019). */
    overdueWeight: number;
    today: number;
    next7: number;
    next30: number;
  };
  /** Itens com EXPEDIÇÃO concluída (020): contagem, peças e peso. */
  expedition: {
    count: number;
    qty: number;
    weight: number;
  };
  processes: ProcessStat[];
}

/** Processo com peso concluído no período selecionado do dashboard (074). */
export interface CompletedWeightProcessStat {
  code: string;
  name: string;
  displayOrder: number;
  /**
   * kg do período. Nos processos normais é quantidade concluída × peso
   * unitário; no MP é a soma de `mp_receipt_materials.quantity_kg` das
   * notas de entrada (já em kg, sem multiplicação).
   */
  weightKg: number;
  /** Peças concluídas no processo. MP não tem peças (sempre 0). */
  quantity: number;
  /** Células concluídas (processo × item); no MP, linhas de material. */
  cells: number;
  /** Quantos itens/OFs tiveram produção neste período. */
  items: number;
}

/** Célula da matriz Dia × processo: produção de um processo em um dia. */
export interface CompletedWeightCell {
  code: string;
  /** kg do dia (no MP: kg recebidos nas notas com `entry_date` nesse dia). */
  weightKg: number;
  /** Peças concluídas no dia; MP não tem peças (sempre 0). */
  quantity: number;
  /** Células concluídas — permite distinguir "sem peso" de "sem produção". */
  cells: number;
}

/** Bucket da série de evolução do painel de peso concluído (074). */
export interface CompletedWeightBucket {
  /** Início do bucket (AAAA-MM-DD): o dia, a segunda da semana ou o 1º. */
  bucket: string;
  weightKg: number;
  quantity: number;
  /** Peso por processo dentro do bucket. */
  processes: CompletedWeightCell[];
}

/** Totais de um período (peso/peças) — período atual ou anterior. */
export interface CompletedWeightTotals {
  weightKg: number;
  quantity: number;
}

/** Montante de uma família de produto no período (079). */
export interface CompletedWeightGroupStat {
  /** `product_groups.id`; null = OFs sem família. */
  id: number | null;
  name: string;
  /** Abreviação da família ("—" quando sem família). */
  abbreviation: string;
  weightKg: number;
  quantity: number;
  /** Quantas células (processo × item) foram concluídas no grupo. */
  cells: number;
  /** Quantos itens do grupo tiveram produção no período. */
  items: number;
}

/** Um dia do período com a produção concluída de cada processo. */
export interface CompletedWeightDay {
  /** Dia no formato AAAA-MM-DD (calendário do fuso do negócio). */
  date: string;
  processes: CompletedWeightCell[];
}

/**
 * Peso (kg) concluído por processo no período (074 — aba Dia/Semana/Mês
 * do dashboard). `periodEnd` é INCLUSIVO; a série cobre 14 dias,
 * 12 semanas ou 12 meses terminando no período do `anchor`.
 *
 * `processCode` ecoa o filtro master aplicado: quando preenchido, todos
 * os recortes (totais, comparação, série e matriz) são só daquele processo.
 */
export interface CompletedWeightStats {
  granularity: WeightGranularity;
  anchor: string;
  periodStart: string;
  periodEnd: string;
  processCode: string | null;
  /** Família única selecionada; null quando são todas ou há múltiplas famílias. */
  productGroupId: number | null;
  /** true quando o recorte inclui OFs sem família, possivelmente com outros grupos. */
  withoutProductGroup: boolean;
  processes: CompletedWeightProcessStat[];
  /**
   * Montante por família no período (079). Ignora o filtro de família,
   * mas respeita o de processo — alimenta as opções do seletor.
   */
  groups: CompletedWeightGroupStat[];
  total: CompletedWeightTotals;
  previous: CompletedWeightTotals;
  /** Matriz: um registro por dia do período, inclusive dias sem produção. */
  days: CompletedWeightDay[];
  series: CompletedWeightBucket[];
}

/** Coluna do catálogo de processos exibida na matriz do dashboard. */
export interface CompletedWeightColumn {
  code: string;
  name: string;
  displayOrder: number;
}

/** Evento de histórico de produção. */
export interface ProductionEvent {
  id: string;
  productionProcessId: string;
  event_type: string;
  oldStatus: ProcessStatus | null;
  newStatus: ProcessStatus | null;
  oldQuantity: number | null;
  newQuantity: number | null;
  notes: string | null;
  createdAt: string;
  userName: string | null;
  processCode: string | null;
  itemDescription: string | null;
}
