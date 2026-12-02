"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/auth/guards";
import {
  createRecruitmentApprovedRole,
  setRecruitmentApprovedRoleActive,
  updateRecruitmentApprovedRole,
} from "@/lib/repositories/recruitment.repository";
import {
  createCostClient,
  deleteWorkforceTaxTableItem,
  saveWorkforceBenefitTable,
  saveWorkforceBenefitTableLocations,
  createWorkforceFunction,
  createWorkforceFunctionWithLevels,
  createWorkforceFunctionLevel,
  createWorkLocation,
  deleteCostItem,
  saveCostItem,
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

export async function createWorkforceRoleAction(
  input: CreateRecruitmentApprovedRoleInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.costs.manage");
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
    const user = await requirePermission("rh.costs.manage");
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
    const user = await requirePermission("rh.costs.manage");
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
    const user = await requirePermission("rh.costs.manage");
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
    await requirePermission("rh.costs.manage");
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
    const user = await requirePermission("rh.costs.manage");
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
    const user = await requirePermission("rh.costs.manage");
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
    const user = await requirePermission("rh.costs.manage");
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
    const user = await requirePermission("rh.costs.manage");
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
    const user = await requirePermission("rh.costs.manage");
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

export async function saveWorkforceTaxTableAction(
  input: SaveTaxTableInput,
): Promise<WorkforceCostActionResult> {
  try {
    await requirePermission("rh.costs.manage");
    const parsed = saveTaxTableSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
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
    const user = await requirePermission("rh.costs.manage");
    const parsed = setTaxTableActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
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

export async function saveWorkforceTaxTableItemAction(
  input: SaveTaxTableItemInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.costs.manage");
    const parsed = saveTaxTableItemSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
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
    const user = await requirePermission("rh.costs.manage");
    const parsed = setTaxTableItemActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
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
    await requirePermission("rh.costs.manage");
    const parsed = deleteTaxTableItemSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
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
    await requirePermission("rh.costs.manage");
    const parsed = saveTaxTableLocationsSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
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
    await requirePermission("rh.costs.manage");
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
    const user = await requirePermission("rh.costs.manage");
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
    await requirePermission("rh.costs.manage");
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
    const user = await requirePermission("rh.costs.manage");
    const parsed = setCostItemActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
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
    await requirePermission("rh.costs.manage");
    const parsed = deleteCostItemSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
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
    const user = await requirePermission("rh.costs.manage");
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
    await requirePermission("rh.costs.manage");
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
    const user = await requirePermission("rh.clients.manage");
    await requirePermission("rh.costs.manage");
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
    await requirePermission("rh.clients.manage");
    await requirePermission("rh.costs.manage");
    const parsed = saveLocationCostTablesSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
    const client = await createClient();
    await saveWorkforceLocationCostTables(client, parsed.data);
    revalidateCostViews();
    return { success: true, message: "Tabelas de tributos e benefícios atualizadas para a sub-obra." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function updateCostClientAction(
  input: UpdateCostClientInput,
): Promise<WorkforceCostActionResult> {
  try {
    const user = await requirePermission("rh.clients.manage");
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
    const user = await requirePermission("rh.clients.manage");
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
    const user = await requirePermission("rh.clients.manage");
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
    const user = await requirePermission("rh.clients.manage");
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
    const user = await requirePermission("rh.clients.manage");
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
