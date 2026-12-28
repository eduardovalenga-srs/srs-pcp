import { describe, expect, it, vi } from "vitest";

import { saveWorkforceAllocationCostItem } from "@/lib/repositories/workforce-cost.repository";
import type { SupabaseServer } from "@/lib/supabase/types";
import { saveCostItemSchema } from "@/lib/validators/workforce-cost.schema";

describe("workforce cost item repository", () => {
  it("gera um código a partir do nome ao cadastrar uma despesa sem código", async () => {
    let insertedValues: Record<string, unknown> | null = null;

    const subworkBuilder = {
      select: vi.fn(() => subworkBuilder),
      eq: vi.fn(() => subworkBuilder),
      maybeSingle: vi.fn(async () => ({
        data: { id: "subwork-id", work_id: "work-id", active: true },
        error: null,
      })),
    };
    const costBuilder = {
      insert: vi.fn((values: Record<string, unknown>) => {
        insertedValues = values;
        return costBuilder;
      }),
      select: vi.fn(() => costBuilder),
      single: vi.fn(async () => ({ data: { id: "cost-id" }, error: null })),
    };
    const client = {
      from: vi.fn((table: string) => {
        if (table === "workforce_allocation_subworks") return subworkBuilder;
        if (table === "workforce_allocation_cost_items") return costBuilder;
        throw new Error(`Unexpected table: ${table}`);
      }),
    } as unknown as SupabaseServer;

    const input = saveCostItemSchema.parse({
      subworkId: "00000000-0000-4000-8000-000000000001",
      category: "OUTRA_DESPESA",
      name: "Vale alimentação",
      valueType: "FIXO",
      value: 250,
      validFrom: "2026-01-01",
    });

    await saveWorkforceAllocationCostItem(client, input, "user-id");

    expect(insertedValues).toMatchObject({
      code: "VALE_ALIMENTACAO",
      name: "Vale alimentação",
      category: "OUTRA_DESPESA",
    });
  });
});
