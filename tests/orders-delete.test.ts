import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { deleteOrder } from "@/lib/repositories/orders.repository";
import type { SupabaseServer } from "@/lib/supabase/types";

function createClient(result: { data: { id: string }[] | null; error: { message: string } | null }) {
  const select = vi.fn(async () => result);
  const eq = vi.fn(() => ({ select }));
  const remove = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ delete: remove }));

  return {
    client: { from } as unknown as SupabaseServer,
    from,
    remove,
    eq,
    select,
  };
}

describe("deleteOrder", () => {
  it("confirma sucesso somente quando o banco retorna a linha excluída", async () => {
    const query = createClient({ data: [{ id: "order-1" }], error: null });

    await expect(deleteOrder(query.client, "order-1")).resolves.toBeUndefined();
    expect(query.from).toHaveBeenCalledWith("orders");
    expect(query.eq).toHaveBeenCalledWith("id", "order-1");
    expect(query.select).toHaveBeenCalledWith("id");
  });

  it("falha quando o RLS bloqueia a exclusão ou o pedido não existe", async () => {
    const query = createClient({ data: [], error: null });

    await expect(deleteOrder(query.client, "order-1")).rejects.toThrow(
      "Pedido não encontrado ou sem permissão para excluir.",
    );
  });

  it("propaga erros retornados pelo Supabase", async () => {
    const query = createClient({
      data: null,
      error: { message: "erro de banco" },
    });

    await expect(deleteOrder(query.client, "order-1")).rejects.toThrow(
      "Não foi possível excluir o pedido: erro de banco",
    );
  });
});
