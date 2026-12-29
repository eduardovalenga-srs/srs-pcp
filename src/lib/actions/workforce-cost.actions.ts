"use server";

import { revalidatePath } from "next/cache";

import { hasPermission, permissionPrerequisites } from "@/lib/auth/access";
import { requirePermission } from "@/lib/auth/guards";
import { requireSessionUser } from "@/lib/auth/session";
import {
  deleteWorkforceTaxTable,
  deleteWorkforceTaxTableItem,
  saveWorkforceBenefitTable,
  saveWorkforceTaxTable,
  saveWorkforceTaxTableItem,
  setWorkforceBenefitTableActive,
  setWorkforceTaxTableActive,
  setWorkforceTaxTableItemActive,
} from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import { errorMessage } from "@/lib/utils/supabase-result";
import { firstZodMessage } from "@/lib/validators/common";
import {
  deleteTaxTableItemSchema,
  deleteTaxTableSchema,
  saveTaxTableItemSchema,
  saveTaxTableSchema,
  saveBenefitTableSchema,
  setBenefitTableActiveSchema,
  setTaxTableActiveSchema,
  setTaxTableItemActiveSchema,
  type DeleteTaxTableInput,
  type DeleteTaxTableItemInput,
  type SaveTaxTableInput,
  type SaveTaxTableItemInput,
  type SetBenefitTableActiveInput,
  type SetTaxTableActiveInput,
  type SetTaxTableItemActiveInput,
  type SaveBenefitTableInput,
} from "@/lib/validators/workforce-cost.schema";

export type WorkforceCostActionResult = { success: boolean; message: string; id?: string };

function revalidateCostViews() {
  for (const path of [
    "/rh/cargos",
    "/rh/tributos",
    "/rh/encargos",
    "/rh/provisoes",
    "/rh/beneficios",
    "/rh/outras-despesas",
    "/rh/clientes",
    "/rh/alocacoes",
    "/gerencial/dre",
    "/rh/vagas",
    "/rh/vagas/novo",
  ]) {
    revalidatePath(path);
  }
}

async function requireTaxTableManagePermission(tableId: string) {
  const user = await requireSessionUser();
  const client = await createClient();
  const { data, error } = await client
    .from("workforce_tax_tables")
    .select("table_kind")
    .eq("id", tableId)
    .maybeSingle();
  if (error || !data) throw new Error("Tabela não encontrada ou sem acesso.");
  const permission =
    data.table_kind === "ENCARGOS" ? "rh.encargos.manage" : "rh.provisoes.manage";
  if (
    !(hasPermission(user.access, permission) || hasPermission(user.access, "rh.tributos.manage")) ||
    permissionPrerequisites(permission).some((key) => !hasPermission(user.access, key))
  ) {
    throw new Error("Você não tem permissão para alterar esta tabela.");
  }
  return { user, client };
}

async function requireTaxTableItemManagePermission(itemId: string) {
  const client = await createClient();
  const { data, error } = await client
    .from("workforce_tax_table_items")
    .select("tax_table_id")
    .eq("id", itemId)
    .maybeSingle();
  if (error || !data) throw new Error("Encargo não encontrado ou sem acesso.");
  return requireTaxTableManagePermission(data.tax_table_id);
}

export async function saveWorkforceTaxTableAction(
  input: SaveTaxTableInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requireSessionUser();
    const parsed = saveTaxTableSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const permission =
      parsed.data.tableKind === "ENCARGOS" ? "rh.encargos.manage" : "rh.provisoes.manage";
    if (
      !(hasPermission(user.access, permission) || hasPermission(user.access, "rh.tributos.manage")) ||
      permissionPrerequisites(permission).some((key) => !hasPermission(user.access, key))
    ) {
      return { success: false, message: "Você não tem permissão para alterar esta tabela." };
    }
    const client = await createClient();
    const id = await saveWorkforceTaxTable(client, parsed.data);
    revalidateCostViews();
    return { success: true, message: "Tabela salva.", id };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkforceTaxTableActiveAction(
  input: SetTaxTableActiveInput,
): Promise<WorkforceCostActionResult> {
  try {
    const parsed = setTaxTableActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const { user, client } = await requireTaxTableManagePermission(parsed.data.id);
    await setWorkforceTaxTableActive(client, parsed.data, user.id);
    revalidateCostViews();
    return {
      success: true,
      message: parsed.data.active ? "Tabela ativada." : "Tabela inativada.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function deleteWorkforceTaxTableAction(
  input: DeleteTaxTableInput,
): Promise<WorkforceCostActionResult> {
  try {
    const parsed = deleteTaxTableSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const { client } = await requireTaxTableManagePermission(parsed.data.id);
    await deleteWorkforceTaxTable(client, parsed.data);
    revalidateCostViews();
    return { success: true, message: "Tabela excluída." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveWorkforceTaxTableItemAction(
  input: SaveTaxTableItemInput,
): Promise<WorkforceCostActionResult> {
  try {
    const parsed = saveTaxTableItemSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const { user, client } = await requireTaxTableManagePermission(parsed.data.taxTableId);
    const id = await saveWorkforceTaxTableItem(client, parsed.data, user.id);
    revalidateCostViews();
    return { success: true, message: "Encargo salvo.", id };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkforceTaxTableItemActiveAction(
  input: SetTaxTableItemActiveInput,
): Promise<WorkforceCostActionResult> {
  try {
    const parsed = setTaxTableItemActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const { user, client } = await requireTaxTableItemManagePermission(parsed.data.id);
    await setWorkforceTaxTableItemActive(client, parsed.data, user.id);
    revalidateCostViews();
    return { success: true, message: parsed.data.active ? "Encargo reativado." : "Encargo inativado." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function deleteWorkforceTaxTableItemAction(
  input: DeleteTaxTableItemInput,
): Promise<WorkforceCostActionResult> {
  try {
    const parsed = deleteTaxTableItemSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const { client } = await requireTaxTableItemManagePermission(parsed.data.id);
    await deleteWorkforceTaxTableItem(client, parsed.data);
    revalidateCostViews();
    return { success: true, message: "Encargo excluído da tabela." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveWorkforceBenefitTableAction(
  input: SaveBenefitTableInput,
): Promise<WorkforceCostActionResult> {
  try {
    await requirePermission("rh.beneficios.manage");
    const parsed = saveBenefitTableSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    const id = await saveWorkforceBenefitTable(client, parsed.data);
    revalidateCostViews();
    return { success: true, message: "Tabela de benefícios salva.", id };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkforceBenefitTableActiveAction(
  input: SetBenefitTableActiveInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.beneficios.manage");
    const parsed = setBenefitTableActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await setWorkforceBenefitTableActive(client, parsed.data, user.id);
    revalidateCostViews();
    return {
      success: true,
      message: parsed.data.active ? "Tabela de benefícios ativada." : "Tabela de benefícios inativada.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}
