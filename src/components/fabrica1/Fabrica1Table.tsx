"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { coreFeatures, createColumnHelper, flexRender, useTable, type CoreFeatures } from "@tanstack/react-table";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { updateProcessBatchAction, updateProcessStatusAction } from "@/lib/actions/production.actions";
import { FABRICA1_EDITABLE_PROCESS_CODES, MP_PROCESS_CODE } from "@/lib/constants/processes";
import { PROCESS_STATUS_LABELS, PROCESS_STATUS_SYMBOLS, type ProcessStatus } from "@/lib/constants/production";
import type { ChildItemFilters, ChildItemGroup, ChildItemProcess } from "@/lib/types/order";
import type { MpCellReceipt } from "@/lib/types/mp-receipt";
import type { ProcessDefinition } from "@/lib/types/production";
import type { OrderScheduleIndex, ProcessScheduleWindow } from "@/lib/types/scheduling";
import { formatBusinessDate, formatBusinessDayMonth, formatDate, formatDayMonth } from "@/lib/utils/dates";
import { formatQuantity, formatWeight } from "@/lib/utils/formatting";
import { mpReceiptClass, MP_RECEIPT_STATE_LABELS } from "@/lib/utils/mp-receipt";
import { EMPTY_SCHEDULE_INDEX, windowsForOrder } from "@/lib/utils/sequenced-schedule";
import { fabrica1ItemProcesses, fabrica1ProcessColumns, isProcessStartOverdue } from "@/lib/utils/production";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/shared/EmptyState";
import { MaterialsList } from "@/components/shared/MaterialsList";
import {
  ProcessDetailsSheet,
  type ProcessSelection,
  type ProductionCapabilities,
} from "@/components/producao/ProcessDetailsSheet";
import {
  Fabrica1ChildItemFilter,
  Fabrica1ColumnHeader,
  Fabrica1DeliveryFilter,
  Fabrica1NumericFilter,
  Fabrica1ProcessColumnFilter,
  Fabrica1ProcessGroupFilter,
  Fabrica1SeqFilter,
  Fabrica1TextFilter,
} from "@/components/fabrica1/Fabrica1ColumnHeaders";

interface Fabrica1TableProps {
  /** Linhas agrupadas por código do filho dentro da OF (033). */
  items: ChildItemGroup[];
  /** Catálogo ativo — colunas do grupo PROCESSOS e datas previstas. */
  processes: ProcessDefinition[];
  filters: ChildItemFilters;
  capabilities: ProductionCapabilities;
  canViewOrderDetails?: boolean;
  /** Data de referência (AAAA-MM-DD) — início anterior a ela fica em vermelho. */
  today: string;
  /** Datas previstas por OF, vindas do sequenciamento (093). */
  schedule?: OrderScheduleIndex;
}

const helper = createColumnHelper<CoreFeatures, ChildItemGroup>();

/**
 * 043: id da coluna (TanStack) → chave de ordenação aceita pela RPC.
 * As colunas de processo usam o próprio código (id = código = chave).
 */
const SORT_KEY_BY_COLUMN_ID: Record<string, string> = {
  seq: "seq",
  order: "order_code",
  customer: "customer",
  childItem: "child_item",
  materials: "materials",
  quantity: "quantity",
  unitWeightKg: "unit_weight_kg",
  totalWeight: "weight_total",
  deliveryDate: "delivery_date",
};

/** Chave de ordenação de uma coluna folha (null = não ordenável). */
function sortKeyForHeader(headerId: string, isLeaf: boolean): string | null {
  if (!isLeaf) return null;
  return SORT_KEY_BY_COLUMN_ID[headerId] ?? headerId;
}

/** Processo editável nesta tela: as etapas de sub-item e o KIT (nunca o MP). */
function isEditableProcess(code: string): boolean {
  return (FABRICA1_EDITABLE_PROCESS_CODES as readonly string[]).includes(code);
}

function statusClass(status: ProcessStatus): string {
  switch (status) {
    case "CONCLUIDO":
      return "border-status-done/40 bg-status-done-bg text-status-done";
    case "NAO_APLICAVEL":
      return "border-border bg-muted text-muted-foreground";
    default:
      return "border-border bg-background text-muted-foreground";
  }
}

interface ProcessCellButtonProps {
  cell: ChildItemProcess | undefined;
  processName: string;
  disabled: boolean;
  onSelect: (selection: ProcessSelection) => void;
  /** Ação rápida de conclusão — ausente quando já concluído/não aplicável. */
  onConclude?: () => void;
  concludeBusy?: boolean;
  concludeDisabled?: boolean;
  /** Itens do grupo (para o rótulo acessível do escopo em lote). */
  memberCount: number;
  /**
   * Seleção pronta da linha (033: grupo de N membros vira lote de
   * situação; 1 membro mantém a edição completa). Null → sem registro.
   */
  selection: ProcessSelection | null;
  /** Janela prevista de execução vinda do sequenciamento da OF. */
  plan: ProcessScheduleWindow | null;
  /** Data de referência (AAAA-MM-DD) — início anterior a ela fica em vermelho. */
  today: string;
  /** Descrição exibida nos textos da célula (a do grupo quando agrupada). */
  itemLabel: string;
}

function ProcessCellButton({
  cell,
  processName,
  disabled,
  onSelect,
  onConclude,
  concludeBusy = false,
  concludeDisabled = false,
  memberCount,
  selection,
  plan,
  today,
  itemLabel,
}: ProcessCellButtonProps) {
  if (!cell || !selection) {
    return (
      <span
        className="inline-flex h-8 w-full items-center justify-center rounded border border-border bg-background text-[10px] text-muted-foreground"
        title={`${processName} de ${itemLabel}: sem registro`}
      >
        —
      </span>
    );
  }

  const label = PROCESS_STATUS_LABELS[cell.status];
  const quantity =
    cell.quantityPlanned !== null || cell.quantityCompleted !== null
      ? `${formatQuantity(cell.quantityCompleted ?? 0)}/${formatQuantity(cell.quantityPlanned ?? 0)}`
      : null;
  const plannedDay = plan ? formatDayMonth(plan.start) : null;
  // Início vencido (anterior à data de referência) → fonte vermelha;
  // processo CONCLUIDO nunca fica vermelho (regra em utils/production).
  const plannedDayPast = isProcessStartOverdue(plan?.start ?? null, cell.status, today);

  const canConclude =
    !!onConclude && cell.status !== "CONCLUIDO" && cell.status !== "NAO_APLICAVEL";
  const concludeLabel = `Concluir ${processName} de ${itemLabel}${
    memberCount > 1 ? ` para ${memberCount} itens deste grupo` : ""
  }`;
  const concludeTitle = `${concludeLabel} — os processos predecessores também serão concluídos`;

  return (
    <div className="process-cell relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => onSelect(selection)}
        className={cn(
          "inline-flex h-8 w-full flex-col items-center justify-center gap-0.5 rounded border px-1 text-[10px] font-semibold leading-none transition-colors",
          "hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-70",
          statusClass(cell.status),
        )}
        title={`${processName} — ${itemLabel}: ${label}${quantity ? ` (${quantity})` : ""}${plan ? ` · previsto de ${formatDate(plan.start)} a ${formatDate(plan.end)}` : ""}`}
        aria-label={`${processName} de ${itemLabel}: ${label}${quantity ? `, produzido ${quantity}` : ""}${plan ? `, previsto de ${formatDate(plan.start)} a ${formatDate(plan.end)}` : ""}`}
      >
        <span className="inline-flex items-center gap-1">
          <span aria-hidden>{PROCESS_STATUS_SYMBOLS[cell.status]}</span>
          {quantity ? <span className="tabular-nums">{quantity}</span> : null}
        </span>
        {plannedDay ? (
          <span className={cn("tabular-nums text-[10px]", plannedDayPast && "text-status-late")}>
            {plannedDay}
          </span>
        ) : null}
        <span className="sr-only">{label}</span>
      </button>
      {canConclude ? (
        <button
          type="button"
          onClick={onConclude}
          disabled={concludeDisabled || concludeBusy}
          title={concludeTitle}
          aria-label={concludeLabel}
          className={cn(
            "quick-conclude absolute -right-1 -top-1 z-10 inline-flex h-6 w-6 items-center justify-center rounded-full border border-status-done/50 bg-card text-status-done shadow-sm transition-opacity",
            "hover:bg-status-done-bg focus-visible:opacity-100 disabled:cursor-not-allowed disabled:opacity-70",
            concludeBusy && "quick-conclude--busy",
          )}
        >
          {concludeBusy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <Check className="h-3.5 w-3.5" aria-hidden />
          )}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Célula do MP: somente leitura, com o espelho do RECEBIMENTO do ITEM PAI
 * (056) — verde = total, amarelo = parcial, padrão = nada recebido. A
 * janela prevista vem do sequenciamento da OF e, concluído (031), a data efetiva do recebimento
 * aparece ACIMA da prevista — mesmo desenho das demais células.
 */
function InheritedProcessCell({
  status,
  receipt,
  completedAt,
  plan,
  today,
}: {
  status: ProcessStatus | undefined;
  /** 056: espelho do recebimento do pai (kg × planejado) — pinta a célula. */
  receipt: MpCellReceipt | null;
  completedAt: string | null;
  /** Janela prevista do MP no sequenciamento da OF. */
  plan: ProcessScheduleWindow | null;
  /** Data de referência (AAAA-MM-DD) — início anterior a ela fica em vermelho. */
  today: string;
}) {
  if (!status) {
    return (
      <span
        className="inline-flex h-8 w-full items-center justify-center rounded border border-border bg-background text-[10px] text-muted-foreground"
        title="Matéria-prima: sem registro no item pai"
      >
        —
      </span>
    );
  }

  const receivedDay =
    status === "CONCLUIDO" && completedAt ? formatBusinessDayMonth(completedAt) : null;
  const plannedDay = plan ? formatDayMonth(plan.start) : null;
  // Início vencido (anterior à data de referência) → fonte vermelha;
  // MP CONCLUIDO nunca fica vermelho (regra em utils/production).
  const plannedDayPast = isProcessStartOverdue(plan?.start ?? null, status, today);
  // 056: cor do espelho — sem espelho (pai sem linha de MP) fica padrão.
  const receiptState = receipt?.state ?? "NONE";
  const receiptLabel = MP_RECEIPT_STATE_LABELS[receiptState];

  return (
    <span
      className={cn(
        "inline-flex h-8 w-full flex-col items-center justify-center rounded border px-1 text-[10px] font-semibold leading-none",
        // 3 linhas (símbolo + recebida + prevista) cabem no h-8 sem folga.
        receivedDay && plannedDay ? "gap-0" : "gap-0.5",
        mpReceiptClass(receiptState),
      )}
      title={`Matéria-prima — ${receiptLabel} (item pai)${
        receipt && receipt.receivedKg > 0
          ? ` · ${formatWeight(receipt.receivedKg)} kg de ${formatWeight(receipt.plannedKg)} kg`
          : ""
      }${plan ? ` · previsto de ${formatDate(plan.start)} a ${formatDate(plan.end)}` : ""}${receivedDay ? ` · recebida em ${formatBusinessDate(completedAt)}` : ""}`}
    >
      <span aria-hidden>{PROCESS_STATUS_SYMBOLS[status]}</span>
      {/* 031: recebimento efetivo em CIMA da prevista (mesmo formato das listas). */}
      {receivedDay ? <span className="tabular-nums text-[10px]">{receivedDay}</span> : null}
      {plannedDay ? (
        <span className={cn("tabular-nums text-[10px]", plannedDayPast && "text-status-late")}>
          {plannedDay}
        </span>
      ) : null}
      <span className="sr-only">
        Matéria-prima: {receiptLabel} — {PROCESS_STATUS_LABELS[status]} (item pai)
      </span>
    </span>
  );
}

/**
 * Chip do MP no card (mobile): rótulo `MP` + datas empilhadas à direita —
 * o recebimento efetivo (031) em cima da prevista, sem as palavras.
 */
function InheritedMpChip({
  item,
  plan,
  today,
}: {
  /** Linha agrupada (033) — a coluna MP agrega os pais do grupo. */
  item: ChildItemGroup;
  plan: ProcessScheduleWindow | null;
  today: string;
}) {
  const status = item.parentProcessStatuses[MP_PROCESS_CODE];
  if (!status) return null;

  const receivedDay =
    status === "CONCLUIDO" && item.parentMpCompletedAt
      ? formatBusinessDayMonth(item.parentMpCompletedAt)
      : null;
  const plannedDay = plan ? formatDayMonth(plan.start) : null;
  const plannedDayPast = isProcessStartOverdue(plan?.start ?? null, status, today);
  // 056: espelho do recebimento do pai (amarelo = parcial, verde = total).
  const receiptState = item.parentMpReceipt?.state ?? "NONE";
  const receiptLabel = MP_RECEIPT_STATE_LABELS[receiptState];

  return (
    <li>
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] tabular-nums",
          mpReceiptClass(receiptState),
        )}
        title={`Matéria-prima — ${receiptLabel} (item pai)${
          item.parentMpReceipt && item.parentMpReceipt.receivedKg > 0
            ? ` · ${formatWeight(item.parentMpReceipt.receivedKg)} kg de ${formatWeight(item.parentMpReceipt.plannedKg)} kg`
            : ""
        }${plan ? ` · previsto de ${formatDate(plan.start)} a ${formatDate(plan.end)}` : ""}${receivedDay ? ` · recebida em ${formatBusinessDate(item.parentMpCompletedAt)}` : ""}`}
      >
        <span aria-hidden>{PROCESS_STATUS_SYMBOLS[status]}</span>
        MP
        {receivedDay || plannedDay ? (
          <span className="flex flex-col items-end leading-none text-[10px]">
            {receivedDay ? <span className="tabular-nums">{receivedDay}</span> : null}
            {plannedDay ? (
              <span className={cn("tabular-nums", plannedDayPast && "text-status-late")}>
                {plannedDay}
              </span>
            ) : null}
          </span>
        ) : null}
        <span className="sr-only">
          Matéria-prima: {receiptLabel} — {PROCESS_STATUS_LABELS[status]} (item pai)
        </span>
      </span>
    </li>
  );
}

/**
 * Seleção de uma célula de processo da Fábrica 1 (033): a linha agrupada
 * com N membros abre a folha em modo LOTE (só a situação, aplicada a
 * todos os itens do grupo); com 1 membro, a edição completa de antes.
 */
function cellSelection(row: ChildItemGroup, process: ChildItemProcess): ProcessSelection {
  const grouped = row.memberCount > 1;
  return {
    // id do primeiro membro: serve de chave de remontagem da folha; a
    // gravação do grupo usa os memberIds, nunca este id.
    productionProcessId: process.id,
    orderItemId: row.memberIds[0] ?? row.id,
    orderId: row.orderId,
    orderCode: row.orderCode,
    itemDescription: grouped ? `${row.description} (×${row.memberCount})` : row.description,
    processName: process.name,
    processCode: process.code,
    deliveryDate: row.deliveryDate,
    status: process.status,
    quantityPlanned: process.quantityPlanned,
    quantityCompleted: process.quantityCompleted,
    notes: process.notes,
    // Só o MP tem data efetiva e nesta tela ele nunca é editável
    // (célula herdada do pai) — a folha daqui nunca abre o MP.
    completedAt: null,
    ...(grouped ? { groupItemIds: row.memberIds } : {}),
  };
}

/** Tabela da Fábrica 1 (desktop) + cards (mobile), no mesmo desenho da gestão de entregas. */
export function Fabrica1Table({
  items,
  processes,
  filters,
  capabilities,
  canViewOrderDetails = false,
  today,
  schedule = EMPTY_SCHEDULE_INDEX,
}: Fabrica1TableProps) {
  const [selection, setSelection] = useState<ProcessSelection | null>(null);
  const [concludingKey, setConcludingKey] = useState<string | null>(null);

  const concludeProcess = useCallback(
    async (row: ChildItemGroup, process: ChildItemProcess) => {
      if (!capabilities.canUpdateStatus) return;
      if (process.status === "CONCLUIDO" || process.status === "NAO_APLICAVEL") return;
      if (concludingKey !== null) return;

      const key = `${row.id}:${process.code}`;
      setConcludingKey(key);
      try {
        // Linha agrupada: só os membros daquela linha, nunca a OF inteira.
        // Item único: ação de situação pura, sem sobrescrever quantidades/notas.
        const result =
          row.memberCount > 1
            ? await updateProcessBatchAction({
                orderId: row.orderId,
                processCode: process.code,
                status: "CONCLUIDO",
                orderItemIds: row.memberIds,
              })
            : await updateProcessStatusAction({
                productionProcessId: process.id,
                status: "CONCLUIDO",
              });

        if (!result.success) {
          toast.error(result.message);
          return;
        }
        if (result.changed) {
          toast.success(result.message);
        } else {
          toast.info(result.message);
        }
      } catch {
        toast.error("Não foi possível concluir o processo. Tente novamente.");
      } finally {
        setConcludingKey(null);
      }
    },
    [capabilities.canUpdateStatus, concludingKey],
  );

  // Colunas de processo da cadeia F1: MP primeiro, depois as etapas de
  // sub-item e o KIT. O que vem depois do KIT continua na gestão de entregas.
  const processColumns = useMemo(() => fabrica1ProcessColumns(processes), [processes]);

  const columns = useMemo(() => {
    const orderColumns = [
      // 036: prioridade do planejamento — primeiro campo da linha. A
      // edição em lote aplica o número a TODOS os membros do grupo.
      helper.accessor("seq", {
        id: "seq",
        header: () => (
          <Fabrica1ColumnHeader
            label="Seq."
            fullLabel="Sequência de fabricação"
            columnId="seq"
            filters={filters}
            filter={<Fabrica1SeqFilter filters={filters} />}
          />
        ),
        cell: (info) => {
          const row = info.row.original;
          // 036: sequência definida no Sequenciamento — somente leitura aqui.
          return (
            <span
              className="block w-full text-center tabular-nums"
              title={`Sequência de fabricação de ${row.orderCode} — ${row.description}`}
            >
              {info.getValue() ?? "—"}
            </span>
          );
        },
      }),
      helper.accessor((row) => row, {
        id: "order",
        header: () => (
          <Fabrica1ColumnHeader
            label="OF/OS"
            columnId="order_code"
            filters={filters}
            filter={
              <Fabrica1TextFilter filters={filters} field="orderCode" column="OF/OS" context="OF/OS" />
            }
          />
        ),
        // O código só é link quando a sessão também tem acesso aos detalhes.
        cell: (info) =>
          canViewOrderDetails ? (
            <Link
              href={`/pedidos/${info.row.original.orderId}`}
              className="block whitespace-nowrap font-medium tabular-nums underline decoration-dotted underline-offset-2 hover:text-primary"
              title={info.row.original.customerName ?? info.row.original.orderCode}
              aria-label={`Ver detalhes do pedido ${info.row.original.orderCode}`}
            >
              {info.row.original.orderCode}
            </Link>
          ) : (
            <span className="block whitespace-nowrap font-medium tabular-nums">
              {info.row.original.orderCode}
            </span>
          ),
      }),
      helper.accessor("orderFamilyAbbreviation", {
        id: "product_family",
        header: () => (
          <Fabrica1ColumnHeader
            label="Fam."
            fullLabel="Família do produto"
            columnId="product_family"
            filters={filters}
            filter={
              <Fabrica1TextFilter
                filters={filters}
                field="orderFamilyAbbreviation"
                column="Família"
                context="abreviação da família da OF"
              />
            }
          />
        ),
        cell: (info) => (
          <span className="block whitespace-nowrap" title="Família do produto vinculada à OF">
            {info.getValue() || "—"}
          </span>
        ),
      }),
      helper.accessor("customerName", {
        id: "customer",
        header: () => (
          <Fabrica1ColumnHeader
            label="Cli."
            fullLabel="Cliente"
            columnId="customer"
            filters={filters}
            filter={
              <Fabrica1TextFilter filters={filters} field="customer" column="Cliente" context="cliente" />
            }
          />
        ),
        cell: (info) => <span className="block max-w-[120px] truncate">{info.getValue() || "—"}</span>,
      }),
      // Coluna "Item pai" oculta na lista do desktop (decisão de layout —
      // o código do pai segue no card mobile; o filtro `itempai` continua
      // aceito na URL para links antigos).
      helper.accessor("childItem", {
        id: "childItem",
        header: () => (
          <Fabrica1ColumnHeader
            label="Filho"
            columnId="child_item"
            filters={filters}
            filter={<Fabrica1ChildItemFilter filters={filters} />}
          />
        ),
        cell: (info) => {
          const row = info.row.original;
          // Coluna só com o CÓDIGO — sem descrição nem "×N" para não poluir
          // a lista. Código vazio cai para a descrição (a chave do grupo).
          if (!row.childItem) {
            return <span className="block max-w-[220px] truncate">{row.description || "—"}</span>;
          }
          return (
            <Badge variant="secondary" className="px-1 py-0 tabular-nums">
              {row.childItem}
            </Badge>
          );
        },
      }),
      helper.accessor("materials", {
        id: "materials",
        header: () => (
          <Fabrica1ColumnHeader
            label="Matérias-primas"
            columnId="materials"
            filters={filters}
            filter={
              <Fabrica1TextFilter
                filters={filters}
                field="material"
                column="Matérias-primas"
                context="matéria-prima"
              />
            }
          />
        ),
        cell: (info) => <MaterialsList materials={info.getValue()} />,
      }),
      helper.accessor("quantity", {
        id: "quantity",
        header: () => (
          <Fabrica1ColumnHeader
            label="Qtd."
            columnId="quantity"
            filters={filters}
            filter={
              <Fabrica1NumericFilter
                filters={filters}
                minField="qtyMin"
                maxField="qtyMax"
                column="Qtd."
                context="quantidade do grupo"
              />
            }
          />
        ),
        cell: (info) => <span className="tabular-nums">{formatQuantity(info.getValue())}</span>,
      }),
      helper.accessor("unitWeightKg", {
        id: "unitWeightKg",
        header: () => (
          <Fabrica1ColumnHeader
            label="Peso un."
            fullLabel="Peso unitário"
            columnId="unit_weight_kg"
            filters={filters}
            filter={
              <Fabrica1NumericFilter
                filters={filters}
                minField="weightUnitMin"
                maxField="weightUnitMax"
                column="Peso un."
                context="peso unitário"
                step="0.01"
              />
            }
          />
        ),
        cell: (info) => <span className="tabular-nums">{formatWeight(info.getValue())}</span>,
      }),
      helper.accessor((row) => row.weightTotal, {
        id: "totalWeight",
        header: () => (
          <Fabrica1ColumnHeader
            label="Peso total"
            columnId="weight_total"
            filters={filters}
            filter={
              <Fabrica1NumericFilter
                filters={filters}
                minField="weightMin"
                maxField="weightMax"
                column="Peso total"
                context="peso total do grupo"
                step="0.01"
              />
            }
          />
        ),
        cell: (info) => (
          <span className="whitespace-nowrap tabular-nums">
            {info.getValue() === null ? "—" : `${formatWeight(info.getValue())} kg`}
          </span>
        ),
      }),
      helper.accessor("deliveryDate", {
        id: "deliveryDate",
        header: () => (
          <Fabrica1ColumnHeader
            label="Ent."
            fullLabel="Entrega"
            columnId="delivery_date"
            filters={filters}
            filter={<Fabrica1DeliveryFilter filters={filters} />}
          />
        ),
        cell: (info) => (
          <span className="whitespace-nowrap tabular-nums">{formatDate(info.getValue())}</span>
        ),
      }),
    ];

    const processGroupColumns = processColumns.map((process) => {
      const editable = isEditableProcess(process.code);
      return helper.accessor(
        (row) =>
          editable
            ? (row.processes.find((entry) => entry.code === process.code) ?? undefined)
            : undefined,
        {
          id: process.code,
          header: () => (
            <Fabrica1ColumnHeader
              label={process.code}
              columnId={process.code}
              filters={filters}
              filter={<Fabrica1ProcessColumnFilter filters={filters} code={process.code} />}
            />
          ),
          cell: (info) => {
            const row = info.row.original;
            if (!editable) {
              return (
                <InheritedProcessCell
                  status={row.parentProcessStatuses[process.code]}
                  receipt={process.code === MP_PROCESS_CODE ? row.parentMpReceipt : null}
                  completedAt={row.parentMpCompletedAt}
                  plan={windowsForOrder(schedule, row.orderId)[MP_PROCESS_CODE] ?? null}
                  today={today}
                />
              );
            }
            const cell = info.getValue();
            const key = `${row.id}:${process.code}`;
            return (
              <ProcessCellButton
                cell={cell}
                processName={process.name}
                disabled={!capabilities.canUpdateStatus}
                onSelect={setSelection}
                onConclude={
                  cell && capabilities.canUpdateStatus
                    ? () => void concludeProcess(row, cell)
                    : undefined
                }
                concludeBusy={concludingKey === key}
                concludeDisabled={concludingKey !== null}
                memberCount={row.memberCount}
                selection={cell ? cellSelection(row, cell) : null}
                plan={windowsForOrder(schedule, row.orderId)[process.code] ?? null}
                today={today}
                itemLabel={row.description}
              />
            );
          },
        },
      );
    });

    return helper.columns([
      helper.group({
        id: "order-data",
        header: () => <span>DADOS DOS PEDIDOS</span>,
        columns: helper.columns(orderColumns),
      }),
      helper.group({
        id: "process-data",
        header: () => (
          <span className="flex items-center justify-center gap-2">
            <span>PROCESSOS</span>
            <Fabrica1ProcessGroupFilter filters={filters} />
          </span>
        ),
        columns: helper.columns(processGroupColumns),
      }),
    ]);
  }, [
    filters,
    processColumns,
    canViewOrderDetails,
    capabilities.canUpdateStatus,
    schedule,
    today,
    concludeProcess,
    concludingKey,
  ]);

  const table = useTable({
    features: coreFeatures,
    columns,
    data: items,
    getRowId: (row) => row.id,
  });

  if (items.length === 0) {
    return (
      <div className="p-3">
        <EmptyState
          title="Nenhum item filho encontrado"
          description="Ajuste os filtros ou importe uma planilha para começar."
        />
      </div>
    );
  }

  return (
    <>
      {/* Desktop / tablet: tabela (quadro e rolagem no ListScroll) */}
      <div className="hidden lg:block">
        <table className="w-full caption-bottom text-[10px]">
          <caption className="sr-only">
            Itens filhos das OFs agrupados por código: uma coluna por processo da cadeia da
            Fábrica 1, com matérias-primas e quantidades somadas.
          </caption>
          <thead>
            {table.getHeaderGroups().map((headerGroup, groupIndex) => (
              <tr key={headerGroup.id} className="border-b bg-muted/40">
                {headerGroup.headers.map((header) => {
                  const isLeaf = header.subHeaders.length === 0;
                  const isFirstLeaf = isLeaf && header.index === 0;
                  // 043: sinaliza a coluna ordenada para leitores de tela.
                  const sortKey = sortKeyForHeader(header.id, isLeaf);
                  return (
                    <th
                      key={header.id}
                      colSpan={header.colSpan}
                      scope={isLeaf ? "col" : "colgroup"}
                      aria-sort={
                        sortKey && filters.sort === sortKey
                          ? filters.sortDir === "asc"
                            ? "ascending"
                            : "descending"
                          : undefined
                      }
                      className={cn(
                        "h-9 whitespace-nowrap px-1.5 text-left align-middle text-[10px] font-semibold uppercase tracking-wide text-muted-foreground",
                        // Cabeçalho fixo: as duas linhas grudam no topo da rolagem.
                        "sticky z-30",
                        groupIndex === 0 ? "top-0" : "top-9",
                        groupIndex === 0 ? "bg-muted" : "bg-card",
                        header.depth === 0 && "border-b text-center text-foreground",
                        isFirstLeaf && "left-0",
                      )}
                    >
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr key={row.id} className="border-b align-top transition-colors last:border-0 hover:bg-muted/30">
                {row.getAllCells().map((cell, index) => (
                  <td
                    key={cell.id}
                    className={cn(
                      "px-1 py-1 align-middle",
                      index === 0 && "sticky left-0 z-10 bg-card",
                      index === 0 && "border-r",
                    )}
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile: cards */}
      <div className="space-y-2 p-3 lg:hidden">
        {items.map((item) => (
          <article key={item.id} className="rounded border bg-card p-3">
            <header className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
                {canViewOrderDetails ? (
                  <Link
                    href={`/pedidos/${item.orderId}`}
                    className="font-medium tabular-nums underline decoration-dotted underline-offset-2 hover:text-primary"
                    aria-label={`Ver detalhes do pedido ${item.orderCode}`}
                  >
                    {item.orderCode}
                  </Link>
                ) : (
                  <span className="font-medium tabular-nums">{item.orderCode}</span>
                )}
                <Badge variant="secondary" className="px-1 py-0">
                  {item.orderFamilyAbbreviation || "—"}
                </Badge>
                {item.parentItem ? (
                  <Badge variant="outline" className="px-1 py-0 tabular-nums">
                    {item.parentItem}
                  </Badge>
                ) : null}
                {item.childItem ? (
                  <Badge variant="secondary" className="px-1 py-0 tabular-nums">
                    {item.childItem}
                  </Badge>
                ) : null}
                {item.memberCount > 1 ? (
                  <span
                    className="whitespace-nowrap text-[10px] text-muted-foreground"
                    title={`${item.memberCount} itens agrupados neste card — quantidades somadas.`}
                  >
                    ×{item.memberCount}
                  </span>
                ) : null}
              </span>
              <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                {formatDate(item.deliveryDate)}
              </span>
            </header>

            <p className="mt-1 text-sm">{item.description}</p>
            {item.parentDescription ? (
              <p
                className="truncate text-xs text-muted-foreground"
                title={
                  item.parentItems.length > 1
                    ? `${item.parentDescription} (+${item.parentItems.length - 1}: ${item.parentItems.join(", ")})`
                    : item.parentDescription
                }
              >
                Item pai: {item.parentDescription}
                {item.parentItems.length > 1 ? ` (+${item.parentItems.length - 1})` : ""}
              </p>
            ) : null}
            {item.customerName ? (
              <p className="truncate text-xs text-muted-foreground">{item.customerName}</p>
            ) : null}

            <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <div>
                <dt className="inline">Seq.: </dt>
                <dd className="inline tabular-nums text-foreground">
                  <span title={`Sequência de fabricação de ${item.orderCode} — ${item.description}`}>
                    {item.seq ?? "—"}
                  </span>
                </dd>
              </div>
              <div>
                <dt className="inline">Qtd.: </dt>
                <dd className="inline tabular-nums text-foreground">{formatQuantity(item.quantity)}</dd>
              </div>
              <div>
                <dt className="inline">Peso un.: </dt>
                <dd className="inline tabular-nums text-foreground">
                  {item.unitWeightKg === null ? "—" : `${formatWeight(item.unitWeightKg)} kg`}
                </dd>
              </div>
              <div>
                <dt className="inline">Peso total: </dt>
                <dd className="inline tabular-nums text-foreground">
                  {item.weightTotal === null ? "—" : `${formatWeight(item.weightTotal)} kg`}
                </dd>
              </div>
            </dl>

            <div className="mt-2 border-t pt-2">
              <h4 className="text-xs font-semibold uppercase text-muted-foreground">
                Matérias-primas
              </h4>
              <div className="mt-1">
                <MaterialsList materials={item.materials} />
              </div>
            </div>

            <div className="mt-2 border-t pt-2">
              <h4 className="text-xs font-semibold uppercase text-muted-foreground">Processos</h4>
              <ul className="mt-1 flex flex-wrap gap-1">
                {fabrica1ItemProcesses(item.processes).map((process) => {
                  const editable = isEditableProcess(process.code);
                  const key = `${item.id}:${process.code}`;
                  const busy = concludingKey === key;
                  const canConclude =
                    editable &&
                    capabilities.canUpdateStatus &&
                    process.status !== "CONCLUIDO" &&
                    process.status !== "NAO_APLICAVEL";
                  const processSelection = editable ? cellSelection(item, process) : null;
                  const statusLabel = PROCESS_STATUS_LABELS[process.status];
                  const chipContent = (
                    <>
                      <span aria-hidden>{PROCESS_STATUS_SYMBOLS[process.status]}</span>
                      {process.code}
                      <span className="sr-only">{statusLabel}</span>
                    </>
                  );
                  const chipClass =
                    "inline-flex items-center gap-1 rounded border bg-muted/40 px-1.5 py-0.5 text-[11px] tabular-nums";

                  return (
                    <li key={process.code} className="flex flex-wrap items-center gap-1">
                      {processSelection && capabilities.canUpdateStatus ? (
                        <button
                          type="button"
                          onClick={() => setSelection(processSelection)}
                          className={cn(
                            chipClass,
                            "transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          )}
                          title={`${process.name} — ${statusLabel} · abrir detalhes`}
                          aria-label={`${process.name} de ${item.description}: ${statusLabel}`}
                        >
                          {chipContent}
                        </button>
                      ) : (
                        <span
                          className={chipClass}
                          title={`${process.name} — ${statusLabel}`}
                        >
                          {chipContent}
                        </span>
                      )}
                      {canConclude ? (
                        <button
                          type="button"
                          onClick={() => void concludeProcess(item, process)}
                          disabled={concludingKey !== null}
                          className="inline-flex min-h-6 items-center gap-1 rounded border border-status-done/50 bg-status-done-bg px-1.5 py-0.5 text-[11px] font-medium text-status-done transition-colors hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-70"
                          title={`Concluir ${process.name} de ${item.description} — os processos predecessores também serão concluídos`}
                          aria-label={`Concluir ${process.name} de ${item.description}${
                            item.memberCount > 1
                              ? ` para ${item.memberCount} itens deste grupo`
                              : ""
                          }`}
                        >
                          {busy ? (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                          ) : (
                            <Check className="h-3 w-3" aria-hidden />
                          )}
                          {busy ? "Concluindo…" : "Concluir"}
                        </button>
                      ) : null}
                    </li>
                  );
                })}
                <InheritedMpChip
                  item={item}
                  plan={windowsForOrder(schedule, item.orderId)[MP_PROCESS_CODE] ?? null}
                  today={today}
                />
              </ul>
            </div>
          </article>
        ))}
      </div>

      <ProcessDetailsSheet
        selection={selection}
        processes={processes}
        schedule={schedule}
        capabilities={capabilities}
        onOpenChange={(open) => {
          if (!open) setSelection(null);
        }}
      />
    </>
  );
}
