"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/auth/guards";
import {
  deleteWorkforceAllocationExpense,
  saveWorkforceAllocationExpense,
  setWorkforceAllocationExpenseActive,
} from "@/lib/repositories/workforce-allocation-expense.repository";
import { createClient } from "@/lib/supabase/server";
import { errorMessage } from "@/lib/utils/supabase-result";
import { firstZodMessage } from "@/lib/validators/common";
import {
  deleteWorkforceAllocationExpenseSchema,
  saveWorkforceAllocationExpenseSchema,
  setWorkforceAllocationExpenseActiveSchema,
  type DeleteWorkforceAllocationExpenseInput,
  type SaveWorkforceAllocationExpenseInput,
  type SetWorkforceAllocationExpenseActiveInput,
} from "@/lib/validators/workforce-allocation-expense.schema";

export type WorkforceAllocationExpenseActionResult = {
  success: boolean;
  message: string;
  id?: string;
};

function revalidateExpenseViews() {
  for (const path of [
    "/rh/outras-despesas",
    "/gerencial/dre",
    "/gerencial/dre-custos",
    "/gerencial/dre-projecao-custo-func-cargo",
  ]) {
    revalidatePath(path);
  }
}

export async function saveWorkforceAllocationExpenseAction(
  input: SaveWorkforceAllocationExpenseInput,
): Promise<WorkforceAllocationExpenseActionResult> {
  const parsed = saveWorkforceAllocationExpenseSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    await requirePermission("rh.despesas.manage");
    const client = await createClient();
    const id = await saveWorkforceAllocationExpense(client, {
      id: parsed.data.id ?? null,
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      valueType: parsed.data.valueType,
      value: parsed.data.value,
      allRoles: parsed.data.allRoles,
      subworkIds: parsed.data.subworkIds,
      roleIds: parsed.data.roleIds,
      validFrom: parsed.data.validFrom,
      validTo: parsed.data.validTo ?? null,
      active: parsed.data.active,
    });
    revalidateExpenseViews();
    return { success: true, message: "Despesa de rateio salva.", id };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkforceAllocationExpenseActiveAction(
  input: SetWorkforceAllocationExpenseActiveInput,
): Promise<WorkforceAllocationExpenseActionResult> {
  const parsed = setWorkforceAllocationExpenseActiveSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    await requirePermission("rh.despesas.manage");
    const client = await createClient();
    await setWorkforceAllocationExpenseActive(client, parsed.data.id, parsed.data.active);
    revalidateExpenseViews();
    return {
      success: true,
      message: parsed.data.active ? "Despesa reativada." : "Despesa inativada.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function deleteWorkforceAllocationExpenseAction(
  input: DeleteWorkforceAllocationExpenseInput,
): Promise<WorkforceAllocationExpenseActionResult> {
  const parsed = deleteWorkforceAllocationExpenseSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    await requirePermission("rh.despesas.manage");
    const client = await createClient();
    await deleteWorkforceAllocationExpense(client, parsed.data.id);
    revalidateExpenseViews();
    return { success: true, message: "Despesa de rateio excluída." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}
