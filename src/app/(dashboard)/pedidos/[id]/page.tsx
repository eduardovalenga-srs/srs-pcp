import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Pencil } from "lucide-react";


import { getSessionUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getOrder } from "@/lib/services/orders.service";
import { getActiveProcesses } from "@/lib/repositories/production.repository";
import { getScheduleIndex } from "@/lib/services/scheduling.service";
import { listProductGroupOptions } from "@/lib/repositories/product-groups.repository";
import type { OrderItemDetails } from "@/lib/types/order";
import type { ProcessDefinition } from "@/lib/types/production";
import type { ProductGroupOption } from "@/lib/types/product-group";
import { formatDate } from "@/lib/utils/dates";
import { calculateTotalWeight, formatQuantity, formatWeight } from "@/lib/utils/formatting";
import { Header } from "@/components/layout/Header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/EmptyState";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { OrderStatusBadge } from "@/components/shared/StatusBadges";
import { DeleteOrderButton } from "@/components/pedidos/DeleteOrderButton";
import { ItemProcesses } from "@/components/pedidos/ItemProcesses";
import { OrderDetailMaterials } from "@/components/pedidos/OrderDetailMaterials";
import { hasPermission } from "@/lib/auth/access";

export const metadata = { title: "Pedido" };

function itemCountsLabel(parentCount: number, childCount: number): string {
  const parents = parentCount === 1 ? "1 item pai" : `${parentCount} itens pais`;
  if (childCount === 0) return parents;
  return `${parents} · ${childCount === 1 ? "1 filho" : `${childCount} filhos`}`;
}

function byCode(left: OrderItemDetails, right: OrderItemDetails): number {
  return (left.parentItem ?? "").localeCompare(right.parentItem ?? "");
}

/**
 * 054 — Saldo de QUANTIDADE exibido no lugar do planejado, com tooltip
 * nativo (`title`, padrão do projeto) mostrando o já expedido quando
 * existe baixa parcial.
 */
function displayPendingQuantity(item: OrderItemDetails): { value: number; title?: string } {
  return {
    value: item.pendingQuantity,
    title:
      item.shippedQuantity > 0
        ? `${formatQuantity(item.shippedQuantity)} já expedido de ${formatQuantity(item.quantity)}`
        : undefined,
  };
}

/**
 * 054 — Saldo de PESO total exibido (baixa derivada da expedição): usa o
 * saldo gravado/derivado com fallback de cálculo sobre o pendente (mesma
 * intenção do antigo `displayTotalWeight`, 023: qtd × peso unit.) — o
 * card nunca aparece vazio ("—") quando os dois números existem.
 */
function displayPendingWeight(item: OrderItemDetails): { value: number | null; title?: string } {
  const value = item.pendingWeightKg ?? calculateTotalWeight(item.pendingQuantity, item.unitWeightKg);
  return {
    value,
    title:
      item.shippedQuantity > 0
        ? `${formatQuantity(item.shippedQuantity)} já expedido de ${formatQuantity(item.quantity)}`
        : undefined,
  };
}

/**
 * Detalhes da OF: dados do pedido (com a edição cadastral da própria
 * seção), itens pai com seus itens filhos (processos com previsão e
 * necessidade + matéria-prima, ambos editados inline) e a exclusão —
 * ponto de entrada a partir da gestão de entregas.
 *
 * A gestão de entregas lista só os itens pai; os filhos aparecem apenas
 * aqui (e podem ser ajustados por reimportação ou pela grade de materiais).
 */
export default async function PedidoDetalhePage({ params }: PageProps<"/pedidos/[id]">) {
  const { id } = await params;

  const sessionUser = await getSessionUser();
  if (!sessionUser) redirect("/login");

  if (
    !hasPermission(sessionUser.access, "orders.view") &&
    !hasPermission(sessionUser.access, "production.view")
  ) {
    return (
      <>
        <Header title="Detalhes do pedido" description="Dados da OF e de seus itens." />
        <AccessDenied />
      </>
    );
  }

  const canEdit = hasPermission(sessionUser.access, "orders.edit");
  const canDelete = hasPermission(sessionUser.access, "orders.delete");
  const productionCapabilities = {
    canUpdateStatus: hasPermission(sessionUser.access, "production.update_status"),
    canEditQuantities: hasPermission(sessionUser.access, "production.edit"),
    canViewHistory: hasPermission(sessionUser.access, "production.view_history"),
    canEditDelivery: canEdit,
  };

  let order: Awaited<ReturnType<typeof getOrder>>;
  let processCatalog: ProcessDefinition[] = [];
  let schedule: Awaited<ReturnType<typeof getScheduleIndex>> = { windowsByOrder: {}, expeditionByOrder: {} };
  let productGroups: ProductGroupOption[] = [];
  try {
    const client = await createClient();
    // 024: pedido, catálogo e famílias em paralelo (os dois últimos só são
    // usados se o pedido existir, mas o custo é menor que o sequencial).
    const [loadedOrder, loadedCatalog, loadedGroups, loadedSchedule] = await Promise.all([
      getOrder(client, id),
      getActiveProcesses(client),
      listProductGroupOptions(client),
      getScheduleIndex(client),
    ]);
    order = loadedOrder;
    schedule = loadedSchedule;
    processCatalog = loadedOrder ? loadedCatalog : [];
    productGroups = loadedOrder ? loadedGroups : [];
  } catch (error) {
    return (
      <>
        <Header title="Detalhes do pedido" description="Dados da OF e de seus itens." />
        <ErrorState
          title="Não foi possível carregar o pedido"
          message={error instanceof Error ? error.message : "Erro desconhecido."}
        />
      </>
    );
  }

  if (!order) {
    return (
      <>
        <Header title="Detalhes do pedido" description="Dados da OF e de seus itens." />
        <EmptyState
          title="Pedido não encontrado"
          description="Ele pode ter sido excluído. Volte para a gestão de OF para continuar."
          action={
            <Button type="button" size="sm" asChild>
              <Link href="/gestao-entregas">
                <ArrowLeft className="h-4 w-4" aria-hidden />
                Gestão de OF
              </Link>
            </Button>
          }
        />
      </>
    );
  }

  // Hierarquia: itens raiz (pais) e filhos agrupados pelo vínculo (016).
  const parents = order.items.filter((item) => item.parentItemId === null).sort(byCode);
  const childrenByParent = new Map<string, OrderItemDetails[]>();
  for (const item of order.items) {
    if (!item.parentItemId) continue;
    const list = childrenByParent.get(item.parentItemId) ?? [];
    list.push(item);
    childrenByParent.set(item.parentItemId, list);
  }
  for (const list of childrenByParent.values()) list.sort(byCode);
  const childCount = order.items.length - parents.length;

  // Família definida na OF (não confundir com o Tipo de cada item).
  const productGroup =
    order.productGroupId === null
      ? null
      : (productGroups.find((group) => group.id === order.productGroupId) ?? null);

  const headerDescription = [
    order.customerName,
    order.deliveryDate ? `entrega ${formatDate(order.deliveryDate)}` : "sem data de entrega",
    itemCountsLabel(parents.length, childCount),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <Header
        title={`Pedido ${order.code}`}
        description={headerDescription}
        actions={
          <>
            {canDelete ? (
              <DeleteOrderButton
                orderId={order.id}
                orderCode={order.code}
                redirectHref="/gestao-entregas"
              />
            ) : null}
            <Button type="button" variant="outline" size="sm" asChild>
              <Link href="/gestao-entregas">
                <ArrowLeft className="h-4 w-4" aria-hidden />
                Voltar
              </Link>
            </Button>
          </>
        }
      />

      <section aria-label="Dados do pedido" className="rounded border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Dados do pedido</h2>
            <p className="text-xs text-muted-foreground">
              Edição cadastral (cliente, entrega, quantidades, itens) — processos e
              matérias-primas são ajustados direto nos cards abaixo.
            </p>
          </div>
          {canEdit ? (
            <Button type="button" variant="outline" size="sm" asChild>
              <Link href={`/pedidos/${order.id}/editar`}>
                <Pencil className="h-4 w-4" aria-hidden />
                Editar dados do pedido
              </Link>
            </Button>
          ) : null}
        </div>
        <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="text-xs text-muted-foreground">Situação</dt>
            <dd>
              <OrderStatusBadge status={order.status} />
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Tipo</dt>
            <dd className="font-medium">{order.type}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Família do produto</dt>
            <dd className="font-medium">
              {productGroup ? (
                <>
                  {productGroup.groupType} — {productGroup.familyDescription}
                </>
              ) : (
                <>
                  <span className="text-muted-foreground">Não definida</span>
                  {canEdit ? (
                    <Link
                      href={`/pedidos/${order.id}/editar`}
                      className="ml-2 text-xs font-normal underline decoration-dotted underline-offset-2 hover:text-primary"
                    >
                      Definir
                    </Link>
                  ) : null}
                </>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Cliente</dt>
            <dd className="font-medium">{order.customerName || "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Data do pedido</dt>
            <dd className="tabular-nums">{formatDate(order.orderDate)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Entrega</dt>
            <dd className="tabular-nums">{formatDate(order.deliveryDate)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Itens</dt>
            <dd className="font-medium">{itemCountsLabel(parents.length, childCount)}</dd>
          </div>
          {order.description ? (
            <div className="sm:col-span-2 lg:col-span-3">
              <dt className="text-xs text-muted-foreground">Descrição</dt>
              <dd>{order.description}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      <section aria-label="Itens da OF" className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold">Itens da OF</h2>
          <p className="text-xs text-muted-foreground">
            Cada item pai mostra seus processos (previsão e necessidade) e, abaixo, seus itens
            filhos com os mesmos controles.
          </p>
        </div>

        {parents.length === 0 ? (
          <EmptyState
            title="Nenhum item"
            description="Este pedido ainda não tem itens cadastrados."
            action={
              canEdit ? (
                <Button type="button" size="sm" asChild>
                  <Link href={`/pedidos/${order.id}/editar`}>
                    <Pencil className="h-4 w-4" aria-hidden />
                    Adicionar itens
                  </Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          parents.map((item) => {
            const children = childrenByParent.get(item.id) ?? [];
            // 054: saldo derivado da expedição (substitui o planejado).
            const pendingQty = displayPendingQuantity(item);
            const pendingWt = displayPendingWeight(item);

            return (
              <Card key={item.id}>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                  <div className="flex min-w-0 items-center gap-2">
                    {item.parentItem ? (
                      <Badge variant="outline" className="tabular-nums">
                        {item.parentItem}
                      </Badge>
                    ) : null}
                    <CardTitle className="truncate text-sm">{item.description}</CardTitle>
                    {item.family ? (
                      <span className="text-xs text-muted-foreground">TP {item.family}</span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    {item.op ? (
                      <span className="text-xs font-medium tabular-nums text-muted-foreground">
                        OP {item.op}
                      </span>
                    ) : null}
                    <OrderStatusBadge status={item.status} />
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <dt className="text-xs text-muted-foreground">Tipo</dt>
                      <dd>{item.family || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Quantidade</dt>
                      <dd className="tabular-nums" title={pendingQty.title}>
                        {formatQuantity(pendingQty.value)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Peso un.</dt>
                      <dd className="tabular-nums">{formatWeight(item.unitWeightKg)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Peso total</dt>
                      <dd className="tabular-nums" title={pendingWt.title}>
                        {formatWeight(pendingWt.value)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Entrega</dt>
                      <dd className="tabular-nums">{formatDate(item.deliveryDate)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Ordem de Produção (OP)</dt>
                      <dd className="font-medium tabular-nums">{item.op || "—"}</dd>
                    </div>
                  </dl>

                  <div className="space-y-1.5">
                    <h4 className="text-xs font-semibold uppercase text-muted-foreground">
                      Processos
                    </h4>
                    <ItemProcesses
                      orderCode={order.code}
                      orderId={order.id}
                      orderItemId={item.id}
                      itemDescription={item.description}
                      deliveryDate={item.deliveryDate ?? order.deliveryDate}
                      processes={item.processes}
                      catalog={processCatalog}
                      schedule={schedule}
                      capabilities={productionCapabilities}
                    />
                  </div>

                  <OrderDetailMaterials
                    orderItemId={item.id}
                    materials={item.materials}
                    canEdit={canEdit}
                  />

                  {children.length > 0 ? (
                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold uppercase text-muted-foreground">
                        Itens filhos ({children.length})
                      </h4>

                      {children.map((child) => (
                        <div
                          key={child.id}
                          className="space-y-3 rounded border bg-muted/10 p-3"
                          aria-label={`Filho ${child.parentItem ?? child.description}`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              {child.parentItem ? (
                                <Badge variant="outline" className="tabular-nums">
                                  {child.parentItem}
                                </Badge>
                              ) : null}
                              <span className="truncate text-sm font-medium">
                                {child.description}
                              </span>
                              {child.family ? (
                                <span className="text-xs text-muted-foreground">
                                  TP {child.family}
                                </span>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-2">
                              {child.op ? (
                                <span className="text-xs font-medium tabular-nums text-muted-foreground">
                                  OP {child.op}
                                </span>
                              ) : null}
                              <OrderStatusBadge status={child.status} />
                            </div>
                          </div>

                          <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2 lg:grid-cols-4">
                            <div>
                              <dt className="text-muted-foreground">Quantidade</dt>
                              <dd
                                className="tabular-nums"
                                title={displayPendingQuantity(child).title}
                              >
                                {formatQuantity(displayPendingQuantity(child).value)}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">Peso un.</dt>
                              <dd className="tabular-nums">{formatWeight(child.unitWeightKg)}</dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">Peso total</dt>
                              <dd
                                className="tabular-nums"
                                title={displayPendingWeight(child).title}
                              >
                                {formatWeight(displayPendingWeight(child).value)}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">Ordem de Produção (OP)</dt>
                              <dd className="font-medium tabular-nums">{child.op || "—"}</dd>
                            </div>
                          </dl>

                          <div className="space-y-1.5">
                            <h5 className="text-xs font-semibold uppercase text-muted-foreground">
                              Processos
                            </h5>
                            <ItemProcesses
                              orderCode={order.code}
                              orderId={order.id}
                              orderItemId={child.id}
                              itemDescription={child.description}
                              deliveryDate={child.deliveryDate ?? order.deliveryDate}
                              processes={child.processes}
                              catalog={processCatalog}
                              schedule={schedule}
                              capabilities={productionCapabilities}
                            />
                          </div>

                          <OrderDetailMaterials
                            orderItemId={child.id}
                            materials={child.materials}
                            canEdit={canEdit}
                          />
                        </div>
                      ))}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            );
          })
        )}
      </section>
    </>
  );
}
