import type { SupabaseServer } from "@/lib/supabase/types";
import type { Json, MpReceiptCustomerRow } from "@/lib/types/database";
import type {
  MpReceiptCustomerOption,
  MpReceiptOfOption,
} from "@/lib/types/mp-receipt";
import { assertOk } from "@/lib/utils/supabase-result";
import { collectAllPages, EXPORT_PAGE_SIZE } from "@/lib/utils/collect-pages";

function toNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Seletor em cascata de /recebimento-mp: clientes com OFs que ainda
 * têm pendência de MP (RPC `get_mp_receipt_customers`, 056/059). Cliente
 * vazio vira um bucket único com `customerName: null`.
 */
export async function listMpReceiptCustomers(
  client: SupabaseServer,
): Promise<MpReceiptCustomerOption[]> {
  const { data, error } = await client.rpc("get_mp_receipt_customers");
  assertOk(error, "Não foi possível carregar os clientes");

  return ((data ?? []) as MpReceiptCustomerRow[]).map((row) => ({
    customerName: row.customer_name || null,
    ofCount: toNumber(row.of_count) ?? 0,
    ofs: (row.ofs ?? []).map(
      (of): MpReceiptOfOption => ({
        orderId: of.order_id,
        code: of.code,
        type: of.type as MpReceiptOfOption["type"],
        deliveryDate: of.delivery_date,
        status: of.status as MpReceiptOfOption["status"],
        pendingMaterials: toNumber(of.pending_materials) ?? 0,
        pendingKg: toNumber(of.pending_kg),
      }),
    ),
  }));
}

/**
 * MATÉRIAS-PRIMAS de uma OF para a tela de recebimento (059): uma linha
 * por material, com o peso total (soma dos itens que o consomem), o já
 * recebido (todas as notas de entrada) e o saldo.
 *
 * Toda a agregação acontece NO BANCO (`mp_order_materials`): o app não
 * recalcula peso — ele lê o que o Postgres derivou.
 */
export async function listMpReceiptMaterials(
  client: SupabaseServer,
  orderId: string,
): Promise<
  {
    materialKey: string;
    description: string;
    unit: string;
    totalKg: number;
    receivedKg: number;
    balanceKg: number;
  }[]
> {
  const { data, error } = await client.rpc("mp_order_materials", {
    p_order_id: orderId,
  });
  assertOk(error, "Não foi possível carregar as matérias-primas da OF");

  return (data ?? []).map((row) => ({
    materialKey: row.material_key as string,
    description: row.description as string,
    unit: row.unit as string,
    totalKg: toNumber(row.need_kg) ?? 0,
    receivedKg: toNumber(row.received_kg) ?? 0,
    balanceKg: toNumber(row.balance_kg) ?? 0,
  }));
}

/** Linha bruta de `mp_receipts` com cabeçalho e materiais embutidos (059). */
export interface MpReceiptHistoryRow {
  id: string;
  number: number | string;
  entry_number: string | null;
  series: string | null;
  entry_date: string | null;
  operation_nature: string | null;
  cfop: string | null;
  ncm: string | null;
  cst: string | null;
  cfop_return: string | null;
  cfop_billing: string | null;
  access_key: string | null;
  notes: string | null;
  created_at: string;
  profiles: { name: string | null } | null;
  mp_receipt_materials:
    | {
        material_key: string;
        material_description: string;
        material_unit: string;
        quantity_kg: number | string;
        line_value: number | string | null;
      }[]
    | null;
  /** Itens recebidos fora da OF nesta nota (060). */
  mp_receipt_free_items:
    | {
        description: string;
        unit: string;
        quantity: number | string;
        line_value: number | string | null;
      }[]
    | null;
}

/** Cabeçalho e materiais necessários à lista geral de recebimentos. */
export interface MpReceiptListRow {
  id: string;
  number: number | string;
  entry_number: string | null;
  series: string | null;
  entry_date: string | null;
  operation_nature: string | null;
  cfop: string | null;
  ncm: string | null;
  cst: string | null;
  cfop_return: string | null;
  cfop_billing: string | null;
  profiles: { name: string | null } | null;
  orders: { code: string; customer_name: string | null } | null;
  mp_receipt_materials:
    | {
        material_key: string;
        material_description: string;
        material_unit: string;
        quantity_kg: number | string;
        line_value: number | string | null;
      }[]
    | null;
}

/** Registro completo de uma nota, incluindo OF e itens fora da OF. */
export interface MpReceiptDetailRow extends MpReceiptHistoryRow {
  order_id: string;
  orders: { code: string; customer_name: string | null } | null;
}

/**
 * Todos os recebimentos de MP, do mais recente para o mais antigo.
 * A leitura é paginada para não ser truncada pelo limite do PostgREST.
 */
export async function listMpReceiptEntries(
  client: SupabaseServer,
): Promise<MpReceiptListRow[]> {
  return collectAllPages(async (page) => {
    const from = (page - 1) * EXPORT_PAGE_SIZE;
    const to = from + EXPORT_PAGE_SIZE - 1;
    const { data, error, count } = await client
      .from("mp_receipts")
      .select(
        `id, number, entry_number, series, entry_date,
         operation_nature, cfop, ncm, cst, cfop_return, cfop_billing,
         profiles ( name ),
         orders ( code, customer_name ),
         mp_receipt_materials ( material_key, material_description, material_unit, quantity_kg, line_value )`,
        { count: "exact" },
      )
      .order("number", { ascending: false })
      .range(from, to);

    assertOk(error, "Não foi possível carregar os recebimentos de matéria-prima");
    return {
      rows: (data ?? []) as unknown as MpReceiptListRow[],
      total: count ?? 0,
    };
  });
}

/** Consulta uma nota de entrada pelo identificador. */
export async function getMpReceiptEntryById(
  client: SupabaseServer,
  receiptId: string,
): Promise<MpReceiptDetailRow | null> {
  const { data, error } = await client
    .from("mp_receipts")
    .select(
        `id, number, order_id, entry_number, series, entry_date,
         operation_nature, cfop, ncm, cst, cfop_return, cfop_billing, access_key,
         notes, created_at,
         profiles ( name ),
         orders ( code, customer_name ),
        mp_receipt_materials ( material_key, material_description, material_unit, quantity_kg, line_value ),
        mp_receipt_free_items ( description, unit, quantity, line_value )`,
    )
    .eq("id", receiptId)
    .maybeSingle();

  assertOk(error, "Não foi possível carregar a nota de entrada");
  return data as unknown as MpReceiptDetailRow | null;
}

/** Grava uma NOTA DE ENTRADA (RPC transacional — 059/060). */
export async function saveMpReceiptRpc(
  client: SupabaseServer,
  input: {
    orderId: string;
    entryNumber: string;
    entryDate: string | null;
    series: string | null;
    operationNature: string | null;
    cfop: string | null;
    ncm: string | null;
    cst: string | null;
    cfopReturn: string | null;
    cfopBilling: string | null;
    accessKey: string | null;
    notes: string | null;
    materials: {
      materialKey: string;
      description: string;
      unit: string;
      quantityKg: number;
      lineValue: number | null;
    }[];
    /** Materiais fora da OF (só registro — 060). */
    freeItems: {
      description: string;
      unit: string;
      quantity: number;
      lineValue: number | null;
    }[];
  },
): Promise<{ id: string; number: number }> {
  const { data, error } = await client.rpc("save_mp_receipt", {
    p_order_id: input.orderId,
    p_entry_number: input.entryNumber,
    p_entry_date: input.entryDate,
    p_notes: input.notes,
    p_materials: input.materials as unknown as Json,
    p_free_items: input.freeItems as unknown as Json,
    p_header: {
      series: input.series,
      operationNature: input.operationNature,
      cfop: input.cfop,
      ncm: input.ncm,
      cst: input.cst,
      cfopReturn: input.cfopReturn,
      cfopBilling: input.cfopBilling,
      accessKey: input.accessKey,
    } as unknown as Json,
  });
  assertOk(error, "Não foi possível registrar a nota de entrada");
  const payload = data as { id?: string; number?: number } | null;
  if (!payload?.id) throw new Error("Não foi possível registrar a nota de entrada.");
  return { id: payload.id, number: Number(payload.number ?? 0) };
}

/** Atualiza uma NOTA DE ENTRADA e suas linhas atomicamente (076). */
export async function updateMpReceiptRpc(
  client: SupabaseServer,
  receiptId: string,
  input: {
    entryNumber: string;
    entryDate: string | null;
    series: string | null;
    operationNature: string | null;
    cfop: string | null;
    ncm: string | null;
    cst: string | null;
    cfopReturn: string | null;
    cfopBilling: string | null;
    accessKey: string | null;
    notes: string | null;
    materials: {
      materialKey: string;
      description: string;
      unit: string;
      quantityKg: number;
      lineValue: number | null;
    }[];
    freeItems: {
      description: string;
      unit: string;
      quantity: number;
      lineValue: number | null;
    }[];
  },
): Promise<void> {
  const { error } = await client.rpc("update_mp_receipt", {
    p_receipt_id: receiptId,
    p_entry_number: input.entryNumber,
    p_entry_date: input.entryDate,
    p_notes: input.notes,
    p_materials: input.materials as unknown as Json,
    p_free_items: input.freeItems as unknown as Json,
    p_header: {
      series: input.series,
      operationNature: input.operationNature,
      cfop: input.cfop,
      ncm: input.ncm,
      cst: input.cst,
      cfopReturn: input.cfopReturn,
      cfopBilling: input.cfopBilling,
      accessKey: input.accessKey,
    } as unknown as Json,
  });
  assertOk(error, "Não foi possível atualizar a nota de entrada");
}

/** Exclui uma nota de entrada (a RPC recalcula o espelho). */
export async function deleteMpReceiptRpc(
  client: SupabaseServer,
  receiptId: string,
): Promise<void> {
  const { error } = await client.rpc("delete_mp_receipt", { p_receipt_id: receiptId });
  assertOk(error, "Não foi possível excluir a nota de entrada");
}
