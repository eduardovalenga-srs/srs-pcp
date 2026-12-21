"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/auth/guards";
import {
  clearWorkforceRoleGroupEpiOverride,
  deleteWorkforceEpi,
  saveWorkforceEpi,
  saveWorkforceRoleEpis,
  saveWorkforceRoleGroupEpis,
  setWorkforceEpiActive,
} from "@/lib/repositories/workforce-epi.repository";
import { createClient } from "@/lib/supabase/server";
import { errorMessage } from "@/lib/utils/supabase-result";
import { firstZodMessage } from "@/lib/validators/common";
import {
  clearWorkforceRoleGroupEpiOverrideSchema,
  deleteWorkforceEpiSchema,
  saveWorkforceEpiSchema,
  saveWorkforceRoleEpisSchema,
  saveWorkforceRoleGroupEpisSchema,
  setWorkforceEpiActiveSchema,
} from "@/lib/validators/workforce-epi.schema";

export type WorkforceEpiActionResult = { success: boolean; message: string };

function revalidateEpiViews() {
  revalidatePath("/rh/epis");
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

export async function saveWorkforceRoleEpisAction(
  input: unknown,
): Promise<WorkforceEpiActionResult> {
  try {
    await requirePermission("rh.epis.manage");
    const parsed = saveWorkforceRoleEpisSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await saveWorkforceRoleEpis(client, parsed.data);
    revalidateEpiViews();
    return {
      success: true,
      message: parsed.data.subworkId
        ? "EPIs específicos da sub-obra atualizados."
        : "EPIs necessários para o cargo atualizados.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveWorkforceRoleGroupEpisAction(
  input: unknown,
): Promise<WorkforceEpiActionResult> {
  try {
    await requirePermission("rh.epis.manage");
    const parsed = saveWorkforceRoleGroupEpisSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await saveWorkforceRoleGroupEpis(client, parsed.data);
    revalidateEpiViews();
    return {
      success: true,
      message: parsed.data.subworkId
        ? "EPIs específicos da sub-obra replicados para todos os níveis do cargo."
        : "EPIs replicados para todos os níveis do cargo.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function clearWorkforceRoleGroupEpiOverrideAction(
  input: unknown,
): Promise<WorkforceEpiActionResult> {
  try {
    await requirePermission("rh.epis.manage");
    const parsed = clearWorkforceRoleGroupEpiOverrideSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await clearWorkforceRoleGroupEpiOverride(client, parsed.data);
    revalidateEpiViews();
    return {
      success: true,
      message: "Lista específica removida. A sub-obra voltou a usar a lista padrão do cargo.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}
