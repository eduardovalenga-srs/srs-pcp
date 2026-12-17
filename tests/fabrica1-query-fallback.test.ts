import { describe, expect, it, vi } from "vitest";

import {
  getChildItemsScheduleKitOverdueTotals,
  listChildItemGroups,
} from "@/lib/repositories/order-items.repository";
import { parseChildItemFilters } from "@/lib/utils/filters";

function clientWithRpc(rpc: ReturnType<typeof vi.fn>) {
  return { rpc, from: vi.fn() } as never;
}

describe("Fábrica 1 — caminho paginado e resumo de atraso", () => {
  it("a listagem inicial usa as RPCs paginadas e não chama a função lenta", async () => {
    const rpc = vi.fn(async (name: string) => {
      expect(name).toBe("get_child_item_groups_page");
      return {
        data: {
          total: 0,
          qtyTotal: 0,
          weightTotal: 0,
          kitOverdue: { records: 0, qty: 0, weight: 0 },
          groups: [],
        },
        error: null,
      };
    });

    const result = await listChildItemGroups(
      clientWithRpc(rpc),
      parseChildItemFilters({}),
      null,
      "2026-11-12",
    );

    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["get_child_item_groups_page"]);
    expect(result.kitOverdue).toBeNull();
    expect(result.items).toEqual([]);
  });

  it("calcula o resumo KIT numa única RPC compacta com as OFs vencidas", async () => {
    const rpc = vi.fn(async () => ({
      data: { records: 2, qty: 6, weight: 3.5 },
      error: null,
    }));

    const totals = await getChildItemsScheduleKitOverdueTotals(
      clientWithRpc(rpc),
      parseChildItemFilters({}),
      null,
      ["order-1", "order-2"],
    );

    expect(totals).toEqual({ records: 2, qty: 6, weight: 3.5 });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(
      "get_child_items_schedule_kit_overdue_totals",
      expect.objectContaining({ p_scheduled_order_ids: ["order-1", "order-2"] }),
    );
  });
});
