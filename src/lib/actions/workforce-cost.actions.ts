"use server";

import { revalidatePath } from "next/cache";

import { hasPermission, permissionPrerequisites } from "@/lib/auth/access";
import { requirePermission } from "@/lib/auth/guards";
import { requireSessionUser } from "@/lib/auth/session";
import {
  createRecruitmentApprovedRole,
  setRecruitmentApprovedRoleActive,
  updateRecruitmentApprovedRole,
} from "@/lib/repositories/recruitment.repository";
import {
  createCostClient,
  deleteWorkforceAllocationCostItem,
  deleteWorkforceTaxTable,
  deleteWorkforceTaxTableItem,
  saveWorkforceBenefitTable,
  saveWorkforceBenefitTableLocations,
  createWorkforceFunction,
  createWorkforceFunctionWithLevels,
  createWorkforceFunctionLevel,
  createWorkLocation,
  deleteCostItem,
  saveCostItem,
  saveWorkforceAllocationCostItem,
  saveWorkforceLocationCostTables,
  saveWorkforceTaxTable,
  saveWorkforceTaxTableLocations,
  saveWorkforceTaxTableItem,
  saveWorkforceCostSettings,
  setWorkforceFunctionLevelActive,
  setWorkforceTaxTableActive,
  setWorkforceTaxTableItemActive,
  setWorkforceBenefitTableActive,
  seedReferenceCostItems,
  setCostClientActive,
  setCostItemActive,
  setWorkforceAllocationCostItemActive,
  setWorkLocationActive,
  updateCostClient,
  updateWorkforceFunction,
  updateWorkforceFunctionLevel,
  updateWorkLocation,
} from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import { errorMessage } from "@/lib/utils/supabase-result";
import { firstZodMessage } from "@/lib/validators/common";
import {
  createRecruitmentApprovedRoleSchema,
  setRecruitmentApprovedRoleActiveSchema,
  updateRecruitmentApprovedRoleSchema,
  type CreateRecruitmentApprovedRoleInput,
  type UpdateRecruitmentApprovedRoleInput,
} from "@/lib/validators/recruitment.schema";
import {
  createCostClientSchema,
  createWorkLocationSchema,
  deleteCostItemSchema,
  saveCostItemSchema,
  saveWorkforceCostSettingsSchema,
  seedReferenceCostItemsSchema,
  setCostClientActiveSchema,
  setCostItemActiveSchema,
  setWorkLocationActiveSchema,
  saveBenefitTableLocationsSchema,
  saveBenefitTableSchema,
  saveLocationCostTablesSchema,
  createWorkforceFunctionWithLevelsSchema,
  setBenefitTableActiveSchema,
  deleteTaxTableSchema,
  deleteTaxTableItemSchema,
  saveTaxTableLocationsSchema,
  saveTaxTableItemSchema,
  saveTaxTableSchema,
  setTaxTableActiveSchema,
  setTaxTableItemActiveSchema,
  updateCostClientSchema,
  updateWorkLocationSchema,
  type CreateCostClientInput,
  type CreateWorkLocationInput,
  type DeleteCostItemInput,
  type SaveCostItemInput,
  type SaveWorkforceCostSettingsInput,
  type SeedReferenceCostItemsInput,
  type SetCostClientActiveInput,
  type SetCostItemActiveInput,
  type SetWorkLocationActiveInput,
  type UpdateCostClientInput,
  type UpdateWorkLocationInput,
  type DeleteTaxTableItemInput,
  type DeleteTaxTableInput,
  type SaveTaxTableLocationsInput,
  type SaveTaxTableItemInput,
  type SaveTaxTableInput,
  type SetTaxTableActiveInput,
  type SetTaxTableItemActiveInput,
  type SaveBenefitTableLocationsInput,
  type SaveBenefitTableInput,
  type SaveLocationCostTablesInput,
  type CreateWorkforceFunctionWithLevelsInput,
  type SetBenefitTableActiveInput,
} from "@/lib/validators/workforce-cost.schema";
import {
  createRecruitmentFunctionLevelSchema,
  createRecruitmentFunctionSchema,
  updateRecruitmentFunctionLevelSchema,
  updateRecruitmentFunctionSchema,
  type CreateRecruitmentFunctionInput,
  type CreateRecruitmentFunctionLevelInput,
  type UpdateRecruitmentFunctionInput,
  type UpdateRecruitmentFunctionLevelInput,
} from "@/lib/validators/recruitment.schema";

export type WorkforceCostActionResult = { success: boolean; message: string; id?: string };

const COST_ITEM_MANAGE_PERMISSION = {
  TRIBUTO: "rh.tributos.manage",
  BENEFICIO: "rh.beneficios.manage",
  OUTRA_DESPESA: "rh.despesas.manage",
} as const;

function canManageTaxTableKind(
  user: Awaited<ReturnType<typeof requireSessionUser>>,
  tableKind: "ENCARGOS" | "PROVISOES",
) {
  const permissions = tableKind === "ENCARGOS"
    ? ["rh.encargos.manage", "rh.tributos.manage"] as const
    : ["rh.provisoes.manage", "rh.tributos.manage"] as const;
  return permissions.some(
    (permission) =>
      hasPermission(user.access, permission) &&
      permissionPrerequisites(permission).every((key) => hasPermission(user.access, key)),
  );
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
  if (!canManageTaxTableKind(user, data.table_kind)) {
    throw new Error("Você não tem permissão para executar esta ação.");
  }
  return { user, client, tableKind: data.table_kind };
}

async function requireTaxTableItemManagePermission(itemId: string) {
  const user = await requireSessionUser();
  const client = await createClient();
  const { data, error } = await client
    .from("workforce_tax_table_items")
    .select("tax_table_id, workforce_tax_tables!inner(table_kind)")
    .eq("id", itemId)
    .maybeSingle();
  if (error || !data) throw new Error("Componente não encontrado ou sem acesso.");
  const tableKind = data.workforce_tax_tables.table_kind;
  if (!canManageTaxTableKind(user, tableKind)) {
    throw new Error("Você não tem permissão para executar esta ação.");
  }
  return { user, client };
}

async function requireCostItemManagePermission(id: string) {
  const user = await requireSessionUser();
  const client = await createClient();
  const { data, error } = await client
    .from("cost_items")
    .select("category")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) {
    throw new Error("Componente não encontrado ou sem acesso.");
  }

  const permission =
    COST_ITEM_MANAGE_PERMISSION[data.category as keyof typeof COST_ITEM_MANAGE_PERMISSION];
  if (
    !permission ||
    !hasPermission(user.access, permission) ||
    permissionPrerequisites(permission).some((key) => !hasPermission(user.access, key))
  ) {
    throw new Error("Você não tem permissão para executar esta ação.");
  }

  return { user, client };
}

export async function createWorkforceRoleAction(
  input: CreateRecruitmentApprovedRoleInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.cargos.manage");
    const parsed = createRecruitmentApprovedRoleSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    const role = await createRecruitmentApprovedRole(client, parsed.data, user.id);
    revalidateCostViews();
    revalidatePath("/rh/vagas/novo");
    return { success: true, message: "Cargo cadastrado.", id: role.id };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function updateWorkforceRoleAction(
  input: UpdateRecruitmentApprovedRoleInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.cargos.manage");
    const parsed = updateRecruitmentApprovedRoleSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await updateRecruitmentApprovedRole(client, parsed.data, user.id);
    revalidateCostViews();
    revalidatePath("/rh/cargos-aprovados");
    revalidatePath("/rh/vagas");
    revalidatePath("/rh/vagas/novo");
    return { success: true, message: "Cargo atualizado." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkforceRoleActiveAction(input: {
  id: string;
  active: boolean;
}): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.cargos.manage");
    const parsed = setRecruitmentApprovedRoleActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await setRecruitmentApprovedRoleActive(client, parsed.data.id, parsed.data.active, user.id);
    revalidateCostViews();
    revalidatePath("/rh/cargos-aprovados");
    revalidatePath("/rh/vagas/novo");
    return {
      success: true,
      message: parsed.data.active ? "Cargo reativado." : "Cargo inativado.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

function revalidateCostViews() {
  revalidatePath("/rh/cargos");
  revalidatePath("/rh/tributos");
  revalidatePath("/rh/encargos");
  revalidatePath("/rh/provisoes");
  revalidatePath("/rh/beneficios");
  revalidatePath("/rh/outras-despesas");
  revalidatePath("/rh/clientes");
  revalidatePath("/rh/obras");
  revalidatePath("/rh/alocacoes");
  revalidatePath("/gerencial/dre");
  revalidatePath("/rh/vagas");
  revalidatePath("/rh/vagas/novo");
}

export async function createWorkforceFunctionAction(
  input: CreateRecruitmentFunctionInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.cargos.manage");
    const parsed = createRecruitmentFunctionSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    const id = await createWorkforceFunction(client, parsed.data, user.id);
    revalidateCostViews();
    return { success: true, message: "Função cadastrada.", id };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function createWorkforceFunctionWithLevelsAction(
  input: CreateWorkforceFunctionWithLevelsInput,
): Promise<WorkforceCostActionResult> {
  try {
    await requirePermission("rh.cargos.manage");
    const parsed = createWorkforceFunctionWithLevelsSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    const id = await createWorkforceFunctionWithLevels(client, parsed.data);
    revalidateCostViews();
    return { success: true, message: "Função e níveis cadastrados.", id };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function updateWorkforceFunctionAction(
  input: UpdateRecruitmentFunctionInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.cargos.manage");
    const parsed = updateRecruitmentFunctionSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await updateWorkforceFunction(client, parsed.data, user.id);
    revalidateCostViews();
    return { success: true, message: "Função atualizada." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function createWorkforceFunctionLevelAction(
  input: CreateRecruitmentFunctionLevelInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.cargos.manage");
    const parsed = createRecruitmentFunctionLevelSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    const id = await createWorkforceFunctionLevel(client, parsed.data, user.id);
    revalidateCostViews();
    return { success: true, message: "Nível cadastrado.", id };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function updateWorkforceFunctionLevelAction(
  input: UpdateRecruitmentFunctionLevelInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.cargos.manage");
    const parsed = updateRecruitmentFunctionLevelSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await updateWorkforceFunctionLevel(client, parsed.data, user.id);
    revalidateCostViews();
    return { success: true, message: "Nível atualizado." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkforceFunctionLevelActiveAction(input: {
  id: string;
  active: boolean;
}): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.cargos.manage");
    const parsed = setRecruitmentApprovedRoleActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await setWorkforceFunctionLevelActive(client, parsed.data.id, parsed.data.active, user.id);
    revalidateCostViews();
    return {
      success: true,
      message: parsed.data.active ? "Nível reativado." : "Nível inativado.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveCostItemAction(
  input: SaveCostItemInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.despesas.manage");
    const parsed = saveCostItemSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    if (parsed.data.category === "TRIBUTO") {
      return {
        success: false,
        message: "Cadastre tributos dentro de uma tabela tributária.",
      };
    }
    if (parsed.data.category === "BENEFICIO" && !parsed.data.roleId) {
      return {
        success: false,
        message: "Cadastre benefícios dentro de uma tabela de benefícios.",
      };
    }
    const client = await createClient();
    const id = await saveCostItem(client, parsed.data, user.id);
    revalidateCostViews();
    return { success: true, message: "Componente de custo salvo.", id };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveWorkforceAllocationCostItemAction(
  input: SaveCostItemInput,
): Promise<WorkforceCostActionResult> {
  try {
    const parsed = saveCostItemSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    if (parsed.data.category !== "OUTRA_DESPESA") {
      return { success: false, message: "Encargos e benefícios devem ser vinculados por suas tabelas próprias." };
    }
    const user = await requirePermission("rh.despesas.manage");
    const client = await createClient();
    const id = await saveWorkforceAllocationCostItem(client, parsed.data, user.id);
    revalidateCostViews();
    revalidatePath("/rh/alocacoes");
    return { success: true, message: "Despesa salva na nova estrutura.", id };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkforceAllocationCostItemActiveAction(input: {
  id: string;
  active: boolean;
}): Promise<WorkforceCostActionResult> {
  try {
    const parsed = setCostItemActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const user = await requirePermission("rh.despesas.manage");
    const client = await createClient();
    await setWorkforceAllocationCostItemActive(client, parsed.data.id, parsed.data.active, user.id);
    revalidateCostViews();
    revalidatePath("/rh/alocacoes");
    return {
      success: true,
      message: parsed.data.active ? "Despesa reativada na nova estrutura." : "Despesa inativada na nova estrutura.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function deleteWorkforceAllocationCostItemAction(input: {
  id: string;
}): Promise<WorkforceCostActionResult> {
  try {
    const parsed = deleteCostItemSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    await requirePermission("rh.despesas.manage");
    const client = await createClient();
    await deleteWorkforceAllocationCostItem(client, parsed.data.id);
    revalidateCostViews();
    revalidatePath("/rh/alocacoes");
    return { success: true, message: "Despesa removida da nova estrutura." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveWorkforceTaxTableAction(
  input: SaveTaxTableInput,
): Promise<WorkforceCostActionResult> {
  try {
    const parsed = saveTaxTableSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const user = await requireSessionUser();
    if (!canManageTaxTableKind(user, parsed.data.tableKind)) {
      throw new Error("Você não tem permissão para gerenciar esta tabela.");
    }
    const client = await createClient();
    const id = await saveWorkforceTaxTable(client, parsed.data);
    revalidateCostViews();
    return { success: true, message: "Tabela tributária salva.", id };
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
      message: parsed.data.active ? "Tabela tributária ativada." : "Tabela tributária inativada.",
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
    const user = await requireSessionUser();
    if (!canManageTaxTableKind(user, parsed.data.tableKind)) {
      throw new Error("Você não tem permissão para excluir esta tabela.");
    }
    const client = await createClient();
    await deleteWorkforceTaxTable(client, parsed.data);
    revalidateCostViews();
    return { success: true, message: "Tabela tributária excluída." };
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
    return { success: true, message: "Encargo tributário salvo.", id };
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
    return {
      success: true,
      message: parsed.data.active ? "Encargo reativado." : "Encargo inativado.",
    };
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

export async function saveWorkforceTaxTableLocationsAction(
  input: SaveTaxTableLocationsInput,
): Promise<WorkforceCostActionResult> {
  try {
    const parsed = saveTaxTableLocationsSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const { client } = await requireTaxTableManagePermission(parsed.data.taxTableId);
    await saveWorkforceTaxTableLocations(client, parsed.data);
    revalidateCostViews();
    return { success: true, message: "Sub-obras vinculadas à tabela atualizadas." };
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

export async function saveWorkforceBenefitTableLocationsAction(
  input: SaveBenefitTableLocationsInput,
): Promise<WorkforceCostActionResult> {
  try {
    await requirePermission("rh.beneficios.manage");
    const parsed = saveBenefitTableLocationsSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await saveWorkforceBenefitTableLocations(client, parsed.data);
    revalidateCostViews();
    return { success: true, message: "Sub-obras vinculadas à tabela de benefícios atualizadas." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setCostItemActiveAction(
  input: SetCostItemActiveInput,
): Promise<WorkforceCostActionResult> {
  try {
    const parsed = setCostItemActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const { user, client } = await requireCostItemManagePermission(parsed.data.id);
    await setCostItemActive(client, parsed.data.id, parsed.data.active, user.id);
    revalidateCostViews();
    return {
      success: true,
      message: parsed.data.active ? "Componente reativado." : "Componente inativado.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function deleteCostItemAction(
  input: DeleteCostItemInput,
): Promise<WorkforceCostActionResult> {
  try {
    const parsed = deleteCostItemSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const { client } = await requireCostItemManagePermission(parsed.data.id);
    await deleteCostItem(client, parsed.data.id);
    revalidateCostViews();
    return { success: true, message: "Componente excluído." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveWorkforceCostSettingsAction(
  input: SaveWorkforceCostSettingsInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.cargos.manage");
    const parsed = saveWorkforceCostSettingsSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await saveWorkforceCostSettings(client, parsed.data, user.id);
    revalidateCostViews();
    return { success: true, message: "Horas mensais atualizadas." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function seedReferenceCostItemsAction(
  input: SeedReferenceCostItemsInput,
): Promise<WorkforceCostActionResult> {
  try {
    await requirePermission("rh.encargos.manage");
    await requirePermission("rh.provisoes.manage");
    await requirePermission("rh.beneficios.manage");
    const parsed = seedReferenceCostItemsSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    const created = await seedReferenceCostItems(client, parsed.data.clientId);
    revalidateCostViews();
    return {
      success: true,
      message:
        created > 0
          ? `${created} componente(s) de referência aplicados.`
          : "Os componentes de referência já estão cadastrados para as sub-obras desta obra.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function createCostClientAction(
  input: CreateCostClientInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.obras.manage");
    await requirePermission("rh.encargos.manage");
    await requirePermission("rh.provisoes.manage");
    await requirePermission("rh.beneficios.manage");
    const parsed = createCostClientSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    const id = await createCostClient(client, parsed.data, user.id);
    revalidateCostViews();
    return { success: true, message: "Obra cadastrada.", id };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveWorkforceLocationCostTablesAction(
  input: SaveLocationCostTablesInput,
): Promise<WorkforceCostActionResult> {
  try {
    await requirePermission("rh.subobras.manage");
    await requirePermission("rh.encargos.manage");
    await requirePermission("rh.provisoes.manage");
    await requirePermission("rh.beneficios.manage");
    const parsed = saveLocationCostTablesSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await saveWorkforceLocationCostTables(client, parsed.data);
    revalidateCostViews();
    return { success: true, message: "Tabelas de encargos, provisões e benefícios atualizadas para a sub-obra." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function updateCostClientAction(
  input: UpdateCostClientInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.obras.manage");
    const parsed = updateCostClientSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await updateCostClient(client, parsed.data.id, parsed.data.name, user.id);
    revalidateCostViews();
    return { success: true, message: "Cliente atualizado." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setCostClientActiveAction(
  input: SetCostClientActiveInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.obras.manage");
    const parsed = setCostClientActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await setCostClientActive(client, parsed.data.id, parsed.data.active, user.id);
    revalidateCostViews();
    return { success: true, message: parsed.data.active ? "Cliente reativado." : "Cliente inativado." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function createWorkLocationAction(
  input: CreateWorkLocationInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.subobras.manage");
    const parsed = createWorkLocationSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    const id = await createWorkLocation(client, parsed.data, user.id);
    revalidateCostViews();
    return { success: true, message: "Obra/local cadastrado.", id };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function updateWorkLocationAction(
  input: UpdateWorkLocationInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.subobras.manage");
    const parsed = updateWorkLocationSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await updateWorkLocation(client, parsed.data, user.id);
    revalidateCostViews();
    return { success: true, message: "Obra/local atualizado." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkLocationActiveAction(
  input: SetWorkLocationActiveInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.subobras.manage");
    const parsed = setWorkLocationActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await setWorkLocationActive(client, parsed.data.id, parsed.data.active, user.id);
    revalidateCostViews();
    return {
      success: true,
      message: parsed.data.active ? "Obra/local reativado." : "Obra/local inativado.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}
