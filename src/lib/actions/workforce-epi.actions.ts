"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/auth/guards";
import {
  deleteWorkforceEpi,
  saveWorkforceEpi,
  saveWorkforceGlobalRoleEpis,
  setWorkforceEpiActive,
} from "@/lib/repositories/workforce-epi.repository";
import { createClient } from "@/lib/supabase/server";
import { errorMessage } from "@/lib/utils/supabase-result";
import { firstZodMessage } from "@/lib/validators/common";
import {
  deleteWorkforceEpiSchema,
  saveWorkforceEpiSchema,
  saveWorkforceGlobalRoleEpisSchema,
  setWorkforceEpiActiveSchema,
} from "@/lib/validators/workforce-epi.schema";

export type WorkforceEpiActionResult = { success: boolean; message: string };

function revalidateEpiViews() {
  revalidatePath("/rh/epis");
  revalidatePath("/rh/cargos");
  revalidatePath("/gerencial/dre-custos");
  revalidatePath("/gerencial/custo-fun-sal-base");
  revalidatePath("/gerencial/dre-projecao-custo-func-cargo");
}

export async function saveWorkforceEpiAction(input: unknown): Promise<WorkforceEpiActionResult> {
  try {
    const user = await requirePermission("rh.epis.manage");
    const parsed = saveWorkforceEpiSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await saveWorkforceEpi(client, parsed.data, user.id);
    revalidateEpiViews();
    return { success: true, message: "EPI salvo." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkforceEpiActiveAction(
  input: unknown,
): Promise<WorkforceEpiActionResult> {
  try {
    const user = await requirePermission("rh.epis.manage");
    const parsed = setWorkforceEpiActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await setWorkforceEpiActive(client, parsed.data, user.id);
    revalidateEpiViews();
    return {
      success: true,
      message: parsed.data.active ? "EPI reativado." : "EPI inativado.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function deleteWorkforceEpiAction(
  input: unknown,
): Promise<WorkforceEpiActionResult> {
  try {
    await requirePermission("rh.epis.manage");
    const parsed = deleteWorkforceEpiSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await deleteWorkforceEpi(client, parsed.data);
    revalidateEpiViews();
    return { success: true, message: "EPI excluído." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveWorkforceGlobalRoleEpisAction(
  input: unknown,
): Promise<WorkforceEpiActionResult> {
  try {
    await requirePermission("rh.epis.manage");
    const parsed = saveWorkforceGlobalRoleEpisSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await saveWorkforceGlobalRoleEpis(client, parsed.data);
    revalidateEpiViews();
    return { success: true, message: "EPIs atualizados para todas as obras e sub-obras." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}
