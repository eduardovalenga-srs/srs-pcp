"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, PackageCheck } from "lucide-react";
import { toast } from "sonner";

import {
  loadMpReceiptOrderAction,
  saveMpReceiptAction,
  updateMpReceiptAction,
} from "@/lib/actions/mp-receipt.actions";
import type {
  MpReceiptCustomerOption,
  MpReceiptDetail,
  MpReceiptMaterial,
} from "@/lib/types/mp-receipt";
import { formatDate, todayISODate } from "@/lib/utils/dates";
import { errorMessage } from "@/lib/utils/supabase-result";
import { formatWeight, parseQuantity, roundTo, roundWeight } from "@/lib/utils/formatting";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Combobox, type ComboboxOption } from "@/components/shared/combobox";
import { OrderStatusBadge } from "@/components/shared/StatusBadges";
import {
  MpFreeItemsEditor,
  invalidMpFreeItemMessage,
  markedMpFreeItems,
  newMpFreeItem,
  type MpFreeItemDraft,
} from "@/components/recebimento-mp/MpFreeItemsEditor";

const NO_CUSTOMER_KEY = "__sem_cliente__";

function customerKey(customer: MpReceiptCustomerOption): string {
  return customer.customerName ?? NO_CUSTOMER_KEY;
}

/** Opções do combobox de clientes (nome + nº de OFs com pendência). */
export function customerComboboxOptions(
  customers: readonly MpReceiptCustomerOption[],
): ComboboxOption[] {
  return customers.map((customer) => ({
    value: customerKey(customer),
    label: customer.customerName ?? "Cliente não informado",
    hint: `${customer.ofCount} ${customer.ofCount === 1 ? "OF" : "OFs"} com pendência`,
  }));
}

/** Opções do combobox de OFs do cliente escolhido (pendências de MP). */
export function orderComboboxOptions(ofs: MpReceiptCustomerOption["ofs"]): ComboboxOption[] {
  return ofs.map((of) => ({
    value: of.orderId,
    label: of.code,
    hint: of.deliveryDate ? `Entrega ${formatDate(of.deliveryDate)}` : "Sem data de entrega",
    badge:
      of.pendingKg !== null
        ? `${formatWeight(of.pendingKg)} pendentes`
        : `${of.pendingMaterials} ${of.pendingMaterials === 1 ? "matéria-prima" : "matérias-primas"}`,
  }));
}

/** Lê um texto de input ("2,5" / "2.5" / "") como kg. */
function parseKg(text: string | undefined): number {
  const quantity = Number.parseFloat((text ?? "").replace(",", "."));
  return Number.isFinite(quantity) && quantity > 0 ? roundWeight(quantity) : 0;
}

function parseLineValue(text: string | undefined): number | null {
  if (!text?.trim()) return null;
  const parsed = parseQuantity(text);
  return parsed === null || parsed < 0 ? null : roundTo(parsed, 2);
}

function invalidMaterialLineValue(
  materials: readonly MpReceiptMaterial[],
  values: Record<string, string>,
): string | null {
  for (const material of materials) {
    const raw = values[material.materialKey];
    if (raw?.trim() && parseLineValue(raw) === null) {
      return `Informe um valor válido para ${material.description}.`;
    }
  }
  return null;
}

/**
 * Materiais com kg informado (> 0) — o payload da nota de entrada.
 * A chave do material (`materialKey`) identifica a linha.
 */
export function markedMpMaterials(
  materials: readonly MpReceiptMaterial[],
  quantities: Record<string, string>,
  lineValues: Record<string, string> = {},
): {
  materialKey: string;
  description: string;
  unit: string;
  quantityKg: number;
  lineValue: number | null;
}[] {
  return materials.flatMap((material) => {
    const quantityKg = parseKg(quantities[material.materialKey]);
    return quantityKg > 0
      ? [
          {
            materialKey: material.materialKey,
            description: material.description,
            unit: material.unit,
            quantityKg,
            lineValue: parseLineValue(lineValues[material.materialKey]),
          },
        ]
      : [];
  });
}

/**
 * Pelo menos uma coisa para registrar: material da OF com kg válido OU
 * item fora da OF preenchido (060). Item fora da OF começado e
 * incompleto também habilita o botão — o clique mostra o que falta, em
 * vez de deixar o botão desabilitado sem explicação.
 */
export function canSaveMpReceipt(
  materials: readonly MpReceiptMaterial[],
  quantities: Record<string, string>,
  freeItems: readonly MpFreeItemDraft[] = [],
  lineValues: Record<string, string> = {},
): boolean {
  if (markedMpMaterials(materials, quantities, lineValues).length > 0) return true;
  if (markedMpFreeItems(freeItems).length > 0) return true;
  return freeItems.some((item) => item.description.trim() !== "" || item.quantity.trim() !== "");
}

/**
 * Campos de uma NOVA nota: TODOS vazios.
 *
 * Deliberado: um default preenchido (o Saldo) entrava na nota junto —
 * o material que não tinha chegado era gravado como recebido por
 * completo, zerava o saldo e liberava a produção sem o material. O
 * que entra na nota é só o que o clerk DIGITOU.
 */
export function initialMpQuantities(): Record<string, string> {
  return {};
}

/**
 * Valor EXIBIDO no campo de um material: **0** enquanto o clerk não
 * digita nada (o campo nunca fica em branco — "zerado" é o estado de
 * "não veio nesta nota"), e o que foi digitado depois disso.
 *
 * Campo LIMPADO volta a 0 (não fica em branco): limpar é o mesmo que
 * dizer "zero nesta nota".
 *
 * O estado interno continua vazio (`initialMpQuantities`): o 0 é
 * apresentação, não um recebimento.
 */
export function mpQuantityValue(
  quantities: Record<string, string>,
  materialKey: string,
): string {
  const raw = quantities[materialKey];
  return raw === undefined || raw === "" ? "0" : raw;
}

/** Saldo disponível para preencher; na edição soma de volta o valor da nota atual. */
export function mpReceiptBalanceToFill(
  material: MpReceiptMaterial,
  currentEntryQuantityKg = 0,
): number {
  return roundWeight(Math.max(0, material.balanceKg + currentEntryQuantityKg));
}

interface RecebimentoMpFormProps {
  customers: MpReceiptCustomerOption[];
  /** Escrita liberada (`mp_receipt.edit`) — sem ela a tela é consulta. */
  canEdit: boolean;
  /** Nota existente: ativa o modo de edição, sem permitir trocar a OF. */
  initialEntry?: MpReceiptDetail;
  /** Materiais atuais da OF carregados no servidor para o modo de edição. */
  initialMaterials?: MpReceiptMaterial[];
}

/**
 * /recebimento-mp/novo: seletor em cascata (cliente → OFs com pendência) +
 * NOTA DE ENTRADA (nº + data) + o peso recebido de cada MATÉRIA-PRIMA
 * (campos ZERADOS — só entra na nota o que foi digitado) + itens
 * opcionais FORA DA OF (descrição + UM + quantidade, só registro).
 *
 * O salvamento é uma nota por ação (RPC transacional) e o espelho da
 * coluna MP é recalculado no banco — por preenchimento sequencial do
 * material na ordem de produção dos itens (059).
 */
export function RecebimentoMpForm({
  customers,
  canEdit,
  initialEntry,
  initialMaterials,
}: RecebimentoMpFormProps) {
  const router = useRouter();

  const [customerValue, setCustomerValue] = useState<string | null>(null);
  const [orderId, setOrderId] = useState<string | null>(initialEntry?.orderId ?? null);
  const [materials, setMaterials] = useState<MpReceiptMaterial[] | null>(initialMaterials ?? null);
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (initialEntry?.materials ?? []).map((material) => [
        material.materialKey,
        String(material.quantityKg),
      ]),
    ),
  );
  const [lineValues, setLineValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (initialEntry?.materials ?? []).map((material) => [
        material.materialKey,
        material.lineValue === null ? "" : String(material.lineValue),
      ]),
    ),
  );
  const [freeItems, setFreeItems] = useState<MpFreeItemDraft[]>(() =>
    (initialEntry?.freeItems ?? []).map((item) => ({
      ...newMpFreeItem(),
      description: item.description,
      unit: item.unit as MpFreeItemDraft["unit"],
      quantity: String(item.quantity),
      lineValue: item.lineValue === null ? "" : String(item.lineValue),
    })),
  );
  const [entryNumber, setEntryNumber] = useState(initialEntry?.entryNumber ?? "");
  const [entryDate, setEntryDate] = useState(initialEntry?.entryDate ?? todayISODate());
  const [series, setSeries] = useState(initialEntry?.series ?? "");
  const [operationNature, setOperationNature] = useState(initialEntry?.operationNature ?? "");
  const [cfop, setCfop] = useState(initialEntry?.cfop ?? "");
  const [ncm, setNcm] = useState(initialEntry?.ncm ?? "");
  const [cst, setCst] = useState(initialEntry?.cst ?? "");
  const [cfopReturn, setCfopReturn] = useState(initialEntry?.cfopReturn ?? "");
  const [cfopBilling, setCfopBilling] = useState(initialEntry?.cfopBilling ?? "");
  const [accessKey, setAccessKey] = useState(initialEntry?.accessKey ?? "");
  const [notes, setNotes] = useState(initialEntry?.notes ?? "");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const customer = useMemo(
    () => customers.find((entry) => customerKey(entry) === customerValue) ?? null,
    [customerValue, customers],
  );
  const customerOptions = useMemo(() => customerComboboxOptions(customers), [customers]);
  const orderOptions = useMemo(
    () => orderComboboxOptions(customer?.ofs ?? []),
    [customer],
  );
  const selectedOf = useMemo(
    () => customer?.ofs.find((of) => of.orderId === orderId) ?? null,
    [customer, orderId],
  );
  const saveOrderId = initialEntry?.orderId ?? selectedOf?.orderId ?? null;
  const selectedOrderCode = initialEntry?.orderCode ?? selectedOf?.code ?? null;
  const selectedCustomerName = initialEntry?.customerName ?? customer?.customerName ?? null;
  const hasOrderLoaded = initialEntry ? materials !== null : Boolean(selectedOf && materials);

  // Zera a cascata (OF, materiais e nota).
  const resetEntry = () => {
    setMaterials(null);
    setQuantities({});
    setLineValues({});
    setFreeItems([]);
    setEntryNumber("");
    setEntryDate(todayISODate());
    setSeries("");
    setOperationNature("");
    setCfop("");
    setNcm("");
    setCst("");
    setCfopReturn("");
    setCfopBilling("");
    setAccessKey("");
    setNotes("");
  };

  // Troca de cliente zera a cascata.
  const onCustomerChange = (next: string) => {
    setCustomerValue(next);
    setOrderId(null);
    resetEntry();
  };

  // Troca de OF recarrega os materiais e zera os campos da nova nota.
  const onOrderChange = async (next: string) => {
    setOrderId(next);
    resetEntry();

    if (!next) return;

    setLoading(true);
    try {
      const result = await loadMpReceiptOrderAction(next);
      if (!result.success) {
        toast.error(result.message || "Não foi possível carregar as matérias-primas da OF.");
        return;
      }
      setMaterials(result.materials);
      setQuantities(initialMpQuantities());
      setLineValues({});
    } catch (error) {
      console.error("[RecebimentoMpForm]", error);
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (saving || !saveOrderId || !materials) return;

    const invalidFreeItem = invalidMpFreeItemMessage(freeItems);
    if (invalidFreeItem) {
      toast.error(invalidFreeItem);
      return;
    }
    const invalidMaterialValue = invalidMaterialLineValue(materials, lineValues);
    if (invalidMaterialValue) {
      toast.error(invalidMaterialValue);
      return;
    }

    const marked = markedMpMaterials(materials, quantities, lineValues);
    const markedFree = markedMpFreeItems(freeItems);
    if (marked.length === 0 && markedFree.length === 0) {
      toast.error("Informe o peso de uma matéria-prima da OF ou adicione um item fora da OF.");
      return;
    }
    if (!entryNumber.trim()) {
      toast.error("Informe o número da nota de entrada.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        orderId: saveOrderId,
        entryNumber: entryNumber.trim(),
        entryDate: entryDate || null,
        series,
        operationNature,
        cfop,
        ncm,
        cst,
        cfopReturn,
        cfopBilling,
        accessKey,
        notes,
        materials: marked,
        freeItems: markedFree,
      };
      const result = initialEntry
        ? await updateMpReceiptAction(initialEntry.id, payload)
        : await saveMpReceiptAction(payload);
      if (!result.success) {
        toast.error(result.message || "Não foi possível registrar a nota de entrada.");
        return;
      }
      toast.success(result.message);
      router.push(initialEntry ? `/recebimento-mp/${initialEntry.id}` : "/recebimento-mp");
    } catch (error) {
      console.error("[RecebimentoMpForm]", error);
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const marked = materials ? markedMpMaterials(materials, quantities, lineValues) : [];
  const markedKg = marked.reduce((total, material) => total + material.quantityKg, 0);
  const markedFree = markedMpFreeItems(freeItems);

  return (
    <section aria-label="Recebimento de matéria-prima" className="space-y-3">
      <div className="rounded border bg-card p-3">
        {initialEntry ? (
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Cliente</Label>
              <p className="text-sm">{selectedCustomerName || "Cliente não informado"}</p>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">OF</Label>
              <p className="text-sm tabular-nums">{selectedOrderCode ?? "—"}</p>
            </div>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="mp-recebimento-cliente" className="text-xs text-muted-foreground">
                Cliente
              </Label>
              <Combobox
                id="mp-recebimento-cliente"
                label="Cliente"
                placeholder="Selecione o cliente…"
                options={customerOptions}
                value={customerValue}
                onChange={onCustomerChange}
                disabled={customers.length === 0}
                emptyMessage="Nenhum cliente encontrado."
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="mp-recebimento-of" className="text-xs text-muted-foreground">
                OF
              </Label>
              <Combobox
                id="mp-recebimento-of"
                label="OF"
                placeholder={customer ? "Selecione a OF…" : "Escolha primeiro o cliente…"}
                options={orderOptions}
                value={orderId}
                onChange={(next) => void onOrderChange(next)}
                disabled={!customer || loading}
                emptyMessage="Nenhuma OF com pendência para este cliente."
              />
            </div>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1 text-sm text-muted-foreground">
            <p>
              {hasOrderLoaded
                ? "Informe os dados da nota, o peso recebido de cada matéria-prima e, se houver, os itens fora da OF."
                : "Selecione o cliente e a OF para registrar o recebimento."}
            </p>
            {hasOrderLoaded ? (
              <p className="flex flex-wrap items-center gap-2">
                {selectedOf ? (
                  <>
                    <Badge variant="outline" className="px-1 py-0">
                      {selectedOf.type}
                    </Badge>
                    <span className="font-medium text-foreground tabular-nums">
                      {selectedOf.code}
                    </span>
                    <OrderStatusBadge status={selectedOf.status} />
                    <span className="tabular-nums">
                      {selectedOf.pendingMaterials}{" "}
                      {selectedOf.pendingMaterials === 1 ? "matéria-prima" : "matérias-primas"} com
                      pendência
                    </span>
                    {selectedOf.pendingKg !== null ? (
                      <span className="tabular-nums">
                        {formatWeight(selectedOf.pendingKg)} pendentes
                      </span>
                    ) : null}
                  </>
                ) : (
                  <span className="font-medium text-foreground tabular-nums">
                    {selectedOrderCode}
                  </span>
                )}
              </p>
            ) : null}
          </div>

          <Button
            type="button"
            id="mp-recebimento-confirmar"
            disabled={
              !canEdit ||
              saving ||
              !materials ||
              (!initialEntry && !selectedOf) ||
              !canSaveMpReceipt(materials, quantities, freeItems, lineValues)
            }
            onClick={() => void handleSave()}
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <PackageCheck className="h-4 w-4" aria-hidden />
            )}
            {initialEntry ? "Salvar alterações" : "Registrar nota de entrada"}
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 rounded border bg-card p-4 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Carregando matérias-primas da OF…
        </div>
      ) : null}

      {materials ? (
        <div className="space-y-2">
          {/* NOTA DE ENTRADA: nº + data (cabeçalho da nota). */}
          <div className="grid gap-3 rounded border bg-card p-3 md:grid-cols-2 xl:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="mp-nota-numero" className="text-xs text-muted-foreground">
                Nº da nota de entrada
              </Label>
              <Input
                id="mp-nota-numero"
                value={entryNumber}
                onChange={(event) => setEntryNumber(event.target.value)}
                disabled={!canEdit}
                placeholder="Ex.: 12345"
                maxLength={100}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="mp-nota-data" className="text-xs text-muted-foreground">
                Data da nota de entrada
              </Label>
              <Input
                id="mp-nota-data"
                type="date"
                value={entryDate}
                onChange={(event) => setEntryDate(event.target.value)}
                disabled={!canEdit}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="mp-nota-serie" className="text-xs text-muted-foreground">
                Série da NF
              </Label>
              <Input
                id="mp-nota-serie"
                value={series}
                onChange={(event) => setSeries(event.target.value)}
                disabled={!canEdit}
                maxLength={20}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="mp-natureza-operacao" className="text-xs text-muted-foreground">
                Natureza da Operação
              </Label>
              <Input
                id="mp-natureza-operacao"
                value={operationNature}
                onChange={(event) => setOperationNature(event.target.value)}
                disabled={!canEdit}
                maxLength={100}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="mp-cfop" className="text-xs text-muted-foreground">
                CFOP
              </Label>
              <Input id="mp-cfop" value={cfop} onChange={(event) => setCfop(event.target.value)} disabled={!canEdit} maxLength={4} />
            </div>

            <div className="space-y-1">
              <Label htmlFor="mp-ncm" className="text-xs text-muted-foreground">NCM</Label>
              <Input id="mp-ncm" value={ncm} onChange={(event) => setNcm(event.target.value)} disabled={!canEdit} maxLength={8} />
            </div>

            <div className="space-y-1">
              <Label htmlFor="mp-cst" className="text-xs text-muted-foreground">CST</Label>
              <Input id="mp-cst" value={cst} onChange={(event) => setCst(event.target.value)} disabled={!canEdit} maxLength={3} />
            </div>

            <div className="space-y-1">
              <Label htmlFor="mp-cfop-retorno" className="text-xs text-muted-foreground">
                CFOP Retorno
              </Label>
              <Input id="mp-cfop-retorno" value={cfopReturn} onChange={(event) => setCfopReturn(event.target.value)} disabled={!canEdit} maxLength={4} />
            </div>

            <div className="space-y-1">
              <Label htmlFor="mp-cfop-cobranca" className="text-xs text-muted-foreground">
                CFOP de Cobrança
              </Label>
              <Input id="mp-cfop-cobranca" value={cfopBilling} onChange={(event) => setCfopBilling(event.target.value)} disabled={!canEdit} maxLength={4} />
            </div>

            <div className="space-y-1 md:col-span-2 xl:col-span-4">
              <Label htmlFor="mp-chave-acesso" className="text-xs text-muted-foreground">
                Chave de acesso da NFe
              </Label>
              <Input
                id="mp-chave-acesso"
                value={accessKey}
                onChange={(event) => setAccessKey(event.target.value.replace(/\D/g, "").slice(0, 44))}
                disabled={!canEdit}
                inputMode="numeric"
                maxLength={44}
                placeholder="44 dígitos"
              />
            </div>

            <div className="space-y-1 md:col-span-2 xl:col-span-4">
              <Label htmlFor="mp-recebimento-notas" className="text-xs text-muted-foreground">
                Observação
              </Label>
              <Input
                id="mp-recebimento-notas"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                disabled={!canEdit}
                placeholder="Ex.: transportadora, conferência…"
                maxLength={1000}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Matérias-primas da OF</h2>
            <p className="text-xs text-muted-foreground">
              Uma linha por matéria-prima — o peso total soma os itens que a consomem. Preencha
              só os materiais que vieram <strong>nesta nota</strong>: os campos começam zerados e
              material sem valor não entra no registro.
            </p>
          </div>

          <div className="overflow-x-auto rounded border bg-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th scope="col" className="px-3 py-2 font-medium">
                    Matéria-prima
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    UM
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Peso total
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Saldo
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Recebido nesta nota
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Valor total (R$)
                  </th>
                </tr>
              </thead>
              <tbody>
                {materials.map((material) => (
                  <tr key={material.materialKey} className="border-b last:border-b-0">
                    <td className="px-3 py-2">
                      <span className="block font-medium text-foreground">{material.description}</span>
                      {material.receivedKg > 0 ? (
                        <span className="block text-xs text-muted-foreground tabular-nums">
                          {formatWeight(material.receivedKg)} já recebidos
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">{material.unit}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatWeight(material.totalKg)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatWeight(material.balanceKg)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Input
                          id={`mp-kg-${material.materialKey}`}
                          type="number"
                          min={0}
                          step="0.01"
                          inputMode="decimal"
                          value={mpQuantityValue(quantities, material.materialKey)}
                          onChange={(event) =>
                            setQuantities((previous) => ({
                              ...previous,
                              [material.materialKey]: event.target.value,
                            }))
                          }
                          onFocus={(event) => {
                            // Campo ainda no 0 (intocado): seleciona o
                            // texto para o clerk DIGITAR por cima. Com
                            // valor já lançado, o cursor fica normal —
                            // dá para acrescentar dígitos (25 → 250).
                            if (event.target.value === "0") event.target.select();
                          }}
                          disabled={!canEdit}
                          className="w-32 text-right tabular-nums"
                          aria-label={`Peso recebido de ${material.description} nesta nota`}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-9 shrink-0 px-2 text-xs"
                          disabled={!canEdit}
                          title={`Preencher com o saldo de ${material.description}`}
                          aria-label={`Preencher saldo de ${material.description}`}
                          onClick={() => {
                            const currentEntryQuantity =
                              initialEntry?.materials.find(
                                (entryMaterial) => entryMaterial.materialKey === material.materialKey,
                              )?.quantityKg ?? 0;
                            const balance = mpReceiptBalanceToFill(
                              material,
                              currentEntryQuantity,
                            );
                            setQuantities((previous) => ({
                              ...previous,
                              [material.materialKey]: String(balance),
                            }));
                          }}
                        >
                          = saldo
                        </Button>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Input
                        id={`mp-valor-${material.materialKey}`}
                        inputMode="decimal"
                        value={lineValues[material.materialKey] ?? ""}
                        onChange={(event) =>
                          setLineValues((previous) => ({
                            ...previous,
                            [material.materialKey]: event.target.value,
                          }))
                        }
                        placeholder="0,00"
                        disabled={!canEdit}
                        className="ml-auto w-32 text-right tabular-nums"
                        aria-label={`Valor total de ${material.description} nesta nota`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-2 rounded border bg-card p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Material fora da OF (opcional)</h2>
              <p className="text-xs text-muted-foreground">
                Matéria-prima que chegou nesta nota mas não pertence a esta OF. É só registro — não
                afeta o saldo nem a liberação da produção.
              </p>
            </div>
            <MpFreeItemsEditor
              value={freeItems}
              onChange={setFreeItems}
              disabled={!canEdit}
            />
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3 rounded border bg-card p-3">
            <p className="text-sm text-muted-foreground">
              Nesta nota:{" "}
              {marked.length === 0 && markedFree.length === 0 ? (
                "nada informado"
              ) : (
                <>
                  {marked.length > 0 ? (
                    <>
                      {marked.length}{" "}
                      {marked.length === 1 ? "matéria-prima" : "matérias-primas"} da OF ·{" "}
                      <span className="tabular-nums">{formatWeight(markedKg)}</span>
                    </>
                  ) : null}
                  {marked.length > 0 && markedFree.length > 0 ? " · " : null}
                  {markedFree.length > 0 ? (
                    <>
                      {markedFree.length}{" "}
                      {markedFree.length === 1 ? "item fora da OF" : "itens fora da OF"}
                    </>
                  ) : null}
                </>
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              O material recebido cobre os itens na ordem de produção — um item só fecha quando o
              material dele chega.
            </p>
          </div>
        </div>
      ) : null}

    </section>
  );
}
