"use server";

import { revalidatePath } from "next/cache";

import {
  hasPermission,
  isExternalAccess,
  type AccessContext,
  type PermissionKey,
} from "@/lib/auth/access";
import { requirePermission } from "@/lib/auth/guards";
import {
  createWorkforceAllocationSubwork,
  createWorkforceAllocationRoles,
  createWorkforceAllocationWork,
  createWorkforceAllocationNode,
  deleteWorkforceAllocationRoleBillingPrice,
  deleteWorkforceAllocationRoleGroup,
  deleteWorkforceAllocationSubwork,
  deleteWorkforceAllocationSubtree,
  deleteWorkforceAllocationWork,
  endEmployeeWorkforceAllocation,
  getWorkforceAllocationNodeById,
  setWorkforceAllocationNodeActive,
  setWorkforceAllocationRoleActive,
  setWorkforceAllocationRoleBillingPriceActive,
  saveWorkforceAllocationRoleBillingPrice,
  saveWorkforceRoleSubworkSalary,
  saveWorkforceAllocationSubworkCostTables,
  saveWorkforceAllocationTableAssignments,
  saveWorkforceAllocationCostSettings,
  updateWorkforceAllocationRoleGroup,
  updateWorkforceAllocationSubwork,
  updateWorkforceAllocationWork,
  transferEmployeeWorkforceAllocation,
  updateWorkforceAllocationNode,
} from "@/lib/repositories/workforce-allocation.repository";
import { createClient } from "@/lib/supabase/server";
import type { SupabaseServer } from "@/lib/supabase/types";
import {
  WORKFORCE_ROLE_LEVELS,
  type WorkforceAllocationNode,
  type WorkforceAllocationNodeType,
} from "@/lib/types/workforce-allocation";
import { calculateWorkforceRoleSalaries } from "@/lib/workforce-role-salaries";
import { errorMessage } from "@/lib/utils/supabase-result";
import { firstZodMessage } from "@/lib/validators/common";
import {
  createWorkforceAreaSchema,
  createWorkforceWorkSchema,
  updateWorkforceWorkSchema,
  setWorkforceWorkActiveSchema,
  deleteWorkforceWorkSchema,
  createWorkforceSubworkSchema,
  createWorkforceRoleSchema,
  updateWorkforceRoleGroupSchema,
  deleteWorkforceRoleGroupSchema,
  setWorkforceRoleActiveSchema,
  saveWorkforceRoleBillingPriceSchema,
  saveWorkforceRoleSubworkSalarySchema,
  setWorkforceRoleBillingPriceActiveSchema,
  deleteWorkforceRoleBillingPriceSchema,
  saveWorkforceSubworkCostTablesSchema,
  saveWorkforceAllocationTableAssignmentsSchema,
  saveWorkforceAllocationCostSettingsSchema,
  updateWorkforceSubworkSchema,
  setWorkforceSubworkActiveSchema,
  deleteWorkforceSubworkSchema,
  createWorkforcePositionSchema,
  createWorkforceShiftSchema,
  createWorkforceWorkCenterSchema,
  deleteWorkforceNodeSchema,
  endWorkforceAllocationSchema,
  setWorkforceNodeActiveSchema,
  transferWorkforceEmployeeSchema,
  updateWorkforceNodeSchema,
  type CreateWorkforceAreaInput,
  type CreateWorkforceWorkInput,
  type UpdateWorkforceWorkInput,
  type SetWorkforceWorkActiveInput,
  type DeleteWorkforceWorkInput,
  type CreateWorkforceSubworkInput,
  type CreateWorkforceRoleInput,
  type UpdateWorkforceRoleGroupInput,
  type DeleteWorkforceRoleGroupInput,
  type SetWorkforceRoleActiveInput,
  type SaveWorkforceRoleBillingPriceInput,
  type SaveWorkforceRoleSubworkSalaryInput,
  type SetWorkforceRoleBillingPriceActiveInput,
  type DeleteWorkforceRoleBillingPriceInput,
  type SaveWorkforceSubworkCostTablesInput,
  type SaveWorkforceAllocationTableAssignmentsInput,
  type SaveWorkforceAllocationCostSettingsInput,
  type UpdateWorkforceSubworkInput,
  type SetWorkforceSubworkActiveInput,
  type DeleteWorkforceSubworkInput,
  type CreateWorkforcePositionInput,
  type CreateWorkforceShiftInput,
  type CreateWorkforceWorkCenterInput,
  type DeleteWorkforceNodeInput,
  type EndWorkforceAllocationInput,
  type SetWorkforceNodeActiveInput,
  type TransferWorkforceEmployeeInput,
  type UpdateWorkforceNodeInput,
} from "@/lib/validators/workforce-allocation.schema";

export type WorkforceAllocationActionResult = { success: boolean; message: string };

const CREATE_PERMISSION: Record<WorkforceAllocationNodeType, PermissionKey> = {
  AREA: "rh.allocations.create_area",
  SHIFT: "rh.allocations.create_shift",
  WORK_CENTER: "rh.allocations.create_work_center",
  POSITION: "rh.allocations.create_position",
};

const CREATE_LABEL: Record<WorkforceAllocationNodeType, string> = {
  AREA: "Área",
  SHIFT: "Turno",
  WORK_CENTER: "Centro de trabalho",
  POSITION: "Posição",
};

function revalidateAllocationViews() {
  revalidatePath("/rh/alocacoes");
  revalidatePath("/rh/funcionarios");
  revalidatePath("/gerencial/dre");
  revalidatePath("/gerencial/dre-custos");
}

async function isWorkInScope(
  client: SupabaseServer,
  access: AccessContext,
  nodeId: string,
): Promise<boolean> {
  if (!isExternalAccess(access)) return true;
  const { data, error } = await client.rpc("current_profile_can_access_workforce_work", {
    p_work_id: nodeId,
  });
  if (error) throw new Error(error.message);
  return data === true;
}

async function getRoleGroupWorkId(
  client: SupabaseServer,
  roleIds: string[],
): Promise<string> {
  const { data, error } = await client
    .from("workforce_allocation_roles")
    .select("id, work_id")
    .in("id", roleIds);
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  const workIds = new Set(rows.map((row) => row.work_id));
  if (rows.length !== roleIds.length || workIds.size !== 1) {
    throw new Error("Os níveis informados não pertencem ao mesmo cargo.");
  }
  return [...workIds][0] as string;
}

function requireCreatePermission(access: AccessContext, nodeType: WorkforceAllocationNodeType) {
  return hasPermission(access, "rh.allocations.view")
    && hasPermission(access, CREATE_PERMISSION[nodeType]);
}

async function loadNodeOrThrow(
  client: SupabaseServer,
  id: string,
): Promise<WorkforceAllocationNode> {
  const node = await getWorkforceAllocationNodeById(client, id);
  if (!node) throw new Error("Item da Estrutura Atual não encontrado.");
  return node;
}

async function loadActiveParent(
  client: SupabaseServer,
  id: string,
  expectedType: WorkforceAllocationNodeType,
): Promise<WorkforceAllocationNode> {
  const parent = await loadNodeOrThrow(client, id);
  if (parent.node_type !== expectedType) {
    throw new Error(`${CREATE_LABEL[expectedType]} selecionado não é válido para este nível.`);
  }
  if (!parent.active) {
    throw new Error("Não é possível adicionar itens sob uma estrutura inativa.");
  }
  return parent;
}

export async function createWorkforceWorkAction(
  input: CreateWorkforceWorkInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = createWorkforceWorkSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.obras.manage");
    if (isExternalAccess(user.access)) {
      return { success: false, message: "Usuários externos não podem cadastrar obras." };
    }
    const client = await createClient();
    await createWorkforceAllocationWork(client, { name: parsed.data.name, userId: user.id });
    revalidateAllocationViews();
    return { success: true, message: "Obra criada na Estrutura Atual." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function updateWorkforceWorkAction(
  input: UpdateWorkforceWorkInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = updateWorkforceWorkSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.obras.manage");
    const client = await createClient();
    await updateWorkforceAllocationWork(client, {
      id: parsed.data.id,
      name: parsed.data.name,
      userId: user.id,
    });
    revalidateAllocationViews();
    return { success: true, message: "Obra atualizada." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkforceWorkActiveAction(
  input: SetWorkforceWorkActiveInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = setWorkforceWorkActiveSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.obras.manage");
    const client = await createClient();
    const { data: work, error } = await client
      .from("workforce_allocation_works")
      .select("id, name")
      .eq("id", parsed.data.id)
      .maybeSingle();
    if (error || !work) return { success: false, message: "Obra não encontrada." };
    await updateWorkforceAllocationWork(client, {
      id: work.id,
      name: work.name,
      active: parsed.data.active,
      userId: user.id,
    });
    revalidateAllocationViews();
    return { success: true, message: parsed.data.active ? "Obra reativada." : "Obra inativada." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function deleteWorkforceWorkAction(
  input: DeleteWorkforceWorkInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = deleteWorkforceWorkSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.obras.manage");
    if (isExternalAccess(user.access)) {
      return { success: false, message: "Usuários externos não podem excluir obras." };
    }
    const client = await createClient();
    const { data: work, error } = await client
      .from("workforce_allocation_works")
      .select("id")
      .eq("id", parsed.data.id)
      .maybeSingle();
    if (error || !work) return { success: false, message: "Obra não encontrada." };
    await deleteWorkforceAllocationWork(client, work.id);
    revalidateAllocationViews();
    return { success: true, message: "Obra excluída da Estrutura Atual." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function createWorkforceSubworkAction(
  input: CreateWorkforceSubworkInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = createWorkforceSubworkSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.allocations.view");
    if (
      !hasPermission(user.access, "rh.subobras.manage") &&
      !hasPermission(user.access, "rh.allocations.create_location")
    ) {
      return { success: false, message: "Você não tem permissão para criar sub-obras." };
    }
    const client = await createClient();
    const { data: work, error } = await client
      .from("workforce_allocation_works")
      .select("id, active")
      .eq("id", parsed.data.workId)
      .maybeSingle();
    if (error || !work || !work.active) {
      return { success: false, message: "Selecione uma obra ativa da Estrutura Atual." };
    }
    if (!(await isWorkInScope(client, user.access, work.id))) {
      return { success: false, message: "A obra está fora do seu escopo de acesso." };
    }
    await createWorkforceAllocationSubwork(client, {
      workId: work.id,
      name: parsed.data.name,
      userId: user.id,
    });
    revalidateAllocationViews();
    return { success: true, message: "Sub-obra criada na Estrutura Atual." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function updateWorkforceSubworkAction(
  input: UpdateWorkforceSubworkInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = updateWorkforceSubworkSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.subobras.manage");
    const client = await createClient();
    await updateWorkforceAllocationSubwork(client, {
      id: parsed.data.id,
      name: parsed.data.name,
      userId: user.id,
    });
    revalidateAllocationViews();
    return { success: true, message: "Sub-obra atualizada." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkforceSubworkActiveAction(
  input: SetWorkforceSubworkActiveInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = setWorkforceSubworkActiveSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.subobras.manage");
    const client = await createClient();
    const { data: subwork, error } = await client
      .from("workforce_allocation_subworks")
      .select("id, work_id, name")
      .eq("id", parsed.data.id)
      .maybeSingle();
    if (error || !subwork) return { success: false, message: "Sub-obra não encontrada." };
    await updateWorkforceAllocationSubwork(client, {
      id: subwork.id,
      name: subwork.name,
      active: parsed.data.active,
      userId: user.id,
    });
    revalidateAllocationViews();
    return { success: true, message: parsed.data.active ? "Sub-obra reativada." : "Sub-obra inativada." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function deleteWorkforceSubworkAction(
  input: DeleteWorkforceSubworkInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = deleteWorkforceSubworkSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.subobras.manage");
    if (isExternalAccess(user.access)) {
      return { success: false, message: "Usuários externos não podem excluir sub-obras." };
    }
    const client = await createClient();
    const { data: subwork, error } = await client
      .from("workforce_allocation_subworks")
      .select("id, work_id")
      .eq("id", parsed.data.id)
      .maybeSingle();
    if (error || !subwork) return { success: false, message: "Sub-obra não encontrada." };
    if (!(await isWorkInScope(client, user.access, subwork.work_id))) {
      return { success: false, message: "A sub-obra está fora do seu escopo de acesso." };
    }
    await deleteWorkforceAllocationSubwork(client, subwork.id);
    revalidateAllocationViews();
    return { success: true, message: "Sub-obra excluída da Estrutura Atual." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function createWorkforceRoleAction(
  input: CreateWorkforceRoleInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = createWorkforceRoleSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.cargos.manage");
    const client = await createClient();
    const { data: work, error: workError } = await client
      .from("workforce_allocation_works")
      .select("id, active")
      .eq("id", parsed.data.workId)
      .maybeSingle();
    if (workError || !work || !work.active) {
      return { success: false, message: "Selecione uma obra ativa da Estrutura Atual." };
    }
    if (!(await isWorkInScope(client, user.access, work.id))) {
      return { success: false, message: "A obra está fora do seu escopo de acesso." };
    }
    const salaries = calculateWorkforceRoleSalaries(parsed.data.baseSalary);
    const levels = WORKFORCE_ROLE_LEVELS.map((level) => ({
      level,
      base_salary: salaries[level],
    }));
    await createWorkforceAllocationRoles(client, {
      work_id: work.id,
      subwork_id: parsed.data.subworkId ?? null,
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      levels,
      userId: user.id,
    });
    revalidateAllocationViews();
    revalidatePath("/rh/cargos");
    return {
      success: true,
      message: `Cargo cadastrado na Estrutura Atual com ${levels.length} nível(is).`,
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function updateWorkforceRoleGroupAction(
  input: UpdateWorkforceRoleGroupInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = updateWorkforceRoleGroupSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.cargos.manage");
    const client = await createClient();
    const workId = await getRoleGroupWorkId(client, parsed.data.roleIds);
    if (!(await isWorkInScope(client, user.access, workId))) {
      return { success: false, message: "A obra está fora do seu escopo de acesso." };
    }
    await updateWorkforceAllocationRoleGroup(client, {
      roleIds: parsed.data.roleIds,
      subworkId: parsed.data.subworkId ?? null,
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      baseSalary: parsed.data.baseSalary ?? null,
    });
    revalidateAllocationViews();
    revalidatePath("/rh/cargos");
    revalidatePath("/rh/epis");
    return {
      success: true,
      message: "Cargo atualizado; os subníveis foram recalculados a partir de I-A.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function deleteWorkforceRoleGroupAction(
  input: DeleteWorkforceRoleGroupInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = deleteWorkforceRoleGroupSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.cargos.manage");
    const client = await createClient();
    const workId = await getRoleGroupWorkId(client, parsed.data.roleIds);
    if (!(await isWorkInScope(client, user.access, workId))) {
      return { success: false, message: "A obra está fora do seu escopo de acesso." };
    }
    await deleteWorkforceAllocationRoleGroup(client, parsed.data.roleIds);
    revalidateAllocationViews();
    revalidatePath("/rh/cargos");
    revalidatePath("/rh/epis");
    return { success: true, message: "Cargo excluído da Estrutura Atual." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkforceRoleActiveAction(
  input: SetWorkforceRoleActiveInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = setWorkforceRoleActiveSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.cargos.manage");
    const client = await createClient();
    await setWorkforceAllocationRoleActive(client, parsed.data.id, parsed.data.active, user.id);
    revalidateAllocationViews();
    revalidatePath("/rh/cargos");
    return { success: true, message: parsed.data.active ? "Cargo reativado." : "Cargo inativado." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveWorkforceRoleBillingPriceAction(
  input: SaveWorkforceRoleBillingPriceInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = saveWorkforceRoleBillingPriceSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.cargos.manage");
    const client = await createClient();
    const workId = await getRoleGroupWorkId(client, [parsed.data.roleId]);
    if (!(await isWorkInScope(client, user.access, workId))) {
      return { success: false, message: "A obra está fora do seu escopo de acesso." };
    }
    await saveWorkforceAllocationRoleBillingPrice(client, {
      id: parsed.data.id ?? null,
      roleId: parsed.data.roleId,
      subworkId: parsed.data.subworkId,
      hourlyRate: parsed.data.hourlyRate,
      validFrom: parsed.data.validFrom,
      validTo: parsed.data.validTo ?? null,
      active: parsed.data.active ?? true,
    });
    revalidatePath("/rh/cargos");
    revalidatePath("/gerencial/dre-projecao-custo-func-cargo");
    return {
      success: true,
      message: parsed.data.id
        ? "Preço de faturamento atualizado."
        : "Preço de faturamento cadastrado.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveWorkforceRoleSubworkSalaryAction(
  input: SaveWorkforceRoleSubworkSalaryInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = saveWorkforceRoleSubworkSalarySchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.cargos.manage");
    const client = await createClient();
    const workId = await getRoleGroupWorkId(client, [parsed.data.roleId]);
    if (!(await isWorkInScope(client, user.access, workId))) {
      return { success: false, message: "A obra está fora do seu escopo de acesso." };
    }
    await saveWorkforceRoleSubworkSalary(client, {
      roleId: parsed.data.roleId,
      subworkId: parsed.data.subworkId,
      baseSalary: parsed.data.baseSalary,
    });
    revalidatePath("/rh/cargos");
    revalidatePath("/gerencial/dre-projecao-custo-func-cargo");
    return {
      success: true,
      message: parsed.data.baseSalary === null
        ? "Salário local removido; será usado o salário-base do cargo."
        : "Salário por sub-obra atualizado.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkforceRoleBillingPriceActiveAction(
  input: SetWorkforceRoleBillingPriceActiveInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = setWorkforceRoleBillingPriceActiveSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    await requirePermission("rh.cargos.manage");
    const client = await createClient();
    await setWorkforceAllocationRoleBillingPriceActive(client, parsed.data.id, parsed.data.active);
    revalidatePath("/rh/cargos");
    revalidatePath("/gerencial/dre-projecao-custo-func-cargo");
    return {
      success: true,
      message: parsed.data.active
        ? "Preço de faturamento reativado."
        : "Preço de faturamento inativado.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function deleteWorkforceRoleBillingPriceAction(
  input: DeleteWorkforceRoleBillingPriceInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = deleteWorkforceRoleBillingPriceSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    await requirePermission("rh.cargos.manage");
    const client = await createClient();
    await deleteWorkforceAllocationRoleBillingPrice(client, parsed.data.id);
    revalidatePath("/rh/cargos");
    revalidatePath("/gerencial/dre-projecao-custo-func-cargo");
    return { success: true, message: "Preço de faturamento excluído." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveWorkforceSubworkCostTablesAction(
  input: SaveWorkforceSubworkCostTablesInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = saveWorkforceSubworkCostTablesSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.allocations.view");
    const taxPermission =
      (
        hasPermission(user.access, "rh.encargos.manage") &&
        hasPermission(user.access, "rh.encargos.view") &&
        hasPermission(user.access, "rh.provisoes.manage") &&
        hasPermission(user.access, "rh.provisoes.view")
      ) ||
      (
        hasPermission(user.access, "rh.tributos.manage") &&
        hasPermission(user.access, "rh.tributos.view")
      ) ||
      hasPermission(user.access, "rh.costs.manage");
    if (
      isExternalAccess(user.access) ||
      !hasPermission(user.access, "rh.beneficios.manage") ||
      !hasPermission(user.access, "rh.beneficios.view") ||
      !taxPermission
    ) {
      return { success: false, message: "Você não tem permissão para vincular custos à sub-obra." };
    }
    const client = await createClient();
    await saveWorkforceAllocationSubworkCostTables(client, parsed.data);
    revalidateAllocationViews();
    revalidatePath("/rh/clientes");
    revalidatePath("/rh/encargos");
    revalidatePath("/rh/provisoes");
    revalidatePath("/rh/beneficios");
    return { success: true, message: "Tabelas de custos vinculadas à sub-obra." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveWorkforceAllocationTableAssignmentsAction(
  input: SaveWorkforceAllocationTableAssignmentsInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = saveWorkforceAllocationTableAssignmentsSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.allocations.view");
    const canManageTable = parsed.data.tableKind === "BENEFICIOS"
      ? hasPermission(user.access, "rh.beneficios.manage") &&
        hasPermission(user.access, "rh.beneficios.view")
      : (
          hasPermission(
            user.access,
            parsed.data.tableKind === "ENCARGOS" ? "rh.encargos.manage" : "rh.provisoes.manage",
          ) &&
          hasPermission(
            user.access,
            parsed.data.tableKind === "ENCARGOS" ? "rh.encargos.view" : "rh.provisoes.view",
          )
        ) ||
        (
          hasPermission(user.access, "rh.tributos.manage") &&
          hasPermission(user.access, "rh.tributos.view")
        ) ||
        hasPermission(user.access, "rh.costs.manage");
    if (isExternalAccess(user.access) || !canManageTable) {
      return { success: false, message: "Você não tem permissão para vincular esta tabela." };
    }

    const client = await createClient();
    await saveWorkforceAllocationTableAssignments(client, parsed.data);
    revalidateAllocationViews();
    revalidatePath("/rh/clientes");
    revalidatePath("/rh/encargos");
    revalidatePath("/rh/provisoes");
    revalidatePath("/rh/beneficios");
    revalidatePath("/rh/alocacoes");
    revalidatePath("/gerencial/dre");
    revalidatePath("/gerencial/dre-custos");
    return {
      success: true,
      message: `Vínculos de ${parsed.data.tableKind.toLocaleLowerCase("pt-BR")} atualizados na Estrutura Atual.`,
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function saveWorkforceAllocationCostSettingsAction(
  input: SaveWorkforceAllocationCostSettingsInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = saveWorkforceAllocationCostSettingsSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  try {
    const user = await requirePermission("rh.costs.manage");
    if (isExternalAccess(user.access)) {
      return { success: false, message: "Usuários externos não podem alterar parâmetros de custo." };
    }
    const client = await createClient();
    await saveWorkforceAllocationCostSettings(client, {
      workId: parsed.data.workId,
      hoursPerMonth: parsed.data.hoursPerMonth,
      userId: user.id,
    });
    revalidateAllocationViews();
    revalidatePath("/rh/cargos");
    return { success: true, message: "Horas mensais salvas para a obra." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

async function createNode(
  input: {
    nodeType: WorkforceAllocationNodeType;
    parentId: string | null;
    workId?: string;
    subworkId?: string;
    name: string;
    leader?: string;
    supervisor?: string;
    roleId?: string;
  },
): Promise<WorkforceAllocationActionResult> {
  try {
    const user = await requirePermission("rh.allocations.view");
    if (!requireCreatePermission(user.access, input.nodeType)) {
      return { success: false, message: "Você não tem permissão para criar este nível da estrutura." };
    }

    const client = await createClient();
    let workId = input.workId ?? "";
    let subworkId = input.subworkId ?? "";
    if (input.nodeType === "AREA") {
      const { data: subwork, error } = await client
        .from("workforce_allocation_subworks")
        .select("id, work_id, active")
        .eq("id", input.subworkId ?? "")
        .maybeSingle();
      if (error || !subwork || !subwork.active || subwork.work_id !== (input.workId ?? "")) {
        return { success: false, message: "Selecione uma sub-obra ativa da obra escolhida." };
      }
      if (!(await isWorkInScope(client, user.access, input.workId ?? ""))) {
        return { success: false, message: "A sub-obra pertence a outra operação." };
      }
    } else {
      const parent = await loadActiveParent(
        client,
        input.parentId as string,
        input.nodeType === "SHIFT" ? "AREA" : input.nodeType === "WORK_CENTER" ? "SHIFT" : "WORK_CENTER",
      );
      workId = parent.work_id ?? "";
      subworkId = parent.subwork_id ?? "";
      if (!workId || !subworkId) {
        return { success: false, message: "O item superior não pertence à Estrutura Atual." };
      }
      if (!(await isWorkInScope(client, user.access, workId))) {
        return { success: false, message: "O item pertence a outra operação." };
      }
    }

    let nodeName = input.name;
    if (input.nodeType === "POSITION") {
      const { data: role, error } = await client
        .from("workforce_allocation_roles")
        .select("id, work_id, subwork_id, name, active")
        .eq("id", input.roleId ?? "")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!role || role.work_id !== workId) {
        return { success: false, message: "Selecione um cargo cadastrado para esta obra." };
      }
      if (role.subwork_id && role.subwork_id !== subworkId) {
        return { success: false, message: "O cargo está vinculado a outra sub-obra." };
      }
      if (!role.active) {
        return { success: false, message: "O cargo selecionado está inativo." };
      }
      nodeName = role.name;
    }

    await createWorkforceAllocationNode(client, {
      nodeType: input.nodeType,
      parentId: input.parentId,
      workId,
      subworkId,
      name: nodeName,
      leader: input.leader,
      supervisor: input.supervisor,
      roleId: input.roleId,
      userId: user.id,
    });
    revalidateAllocationViews();
    return {
      success: true,
      message: `${input.nodeType === "AREA" ? "Área" : input.nodeType === "SHIFT" ? "Turno" : input.nodeType === "WORK_CENTER" ? "Centro de trabalho" : "Posição"} criado com sucesso.`,
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function createWorkforceAreaAction(
  input: CreateWorkforceAreaInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = createWorkforceAreaSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  return createNode({
    nodeType: "AREA",
    parentId: null,
    workId: parsed.data.workId,
    subworkId: parsed.data.subworkId,
    name: parsed.data.name,
    leader: parsed.data.leader,
    supervisor: parsed.data.supervisor,
  });
}

export async function createWorkforceShiftAction(
  input: CreateWorkforceShiftInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = createWorkforceShiftSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  return createNode({
    nodeType: "SHIFT",
    parentId: parsed.data.areaId,
    name: parsed.data.name,
  });
}

export async function createWorkforceWorkCenterAction(
  input: CreateWorkforceWorkCenterInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = createWorkforceWorkCenterSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  return createNode({
    nodeType: "WORK_CENTER",
    parentId: parsed.data.shiftId,
    name: parsed.data.name,
  });
}

export async function createWorkforcePositionAction(
  input: CreateWorkforcePositionInput,
): Promise<WorkforceAllocationActionResult> {
  const parsed = createWorkforcePositionSchema.safeParse(input);
  if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };
  return createNode({
    nodeType: "POSITION",
    parentId: parsed.data.workCenterId,
    name: "",
    roleId: parsed.data.roleId,
  });
}

export async function updateWorkforceNodeAction(
  input: UpdateWorkforceNodeInput,
): Promise<WorkforceAllocationActionResult> {
  try {
    const user = await requirePermission("rh.allocations.edit");
    const parsed = updateWorkforceNodeSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };

    const client = await createClient();
    const node = await loadNodeOrThrow(client, parsed.data.id);
    if (!(await isWorkInScope(client, user.access, node.work_id ?? ""))) {
      return { success: false, message: "O item pertence a outra operação." };
    }

    let name = parsed.data.name;
    if (node.node_type === "POSITION") {
      if (!parsed.data.roleId) {
        return { success: false, message: "Selecione o cargo da posição." };
      }
      const { data: role, error } = await client
        .from("workforce_allocation_roles")
        .select("id, work_id, subwork_id, name, active")
        .eq("id", parsed.data.roleId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!role || role.work_id !== node.work_id) {
        return { success: false, message: "Selecione um cargo cadastrado para esta obra." };
      }
      if (role.subwork_id && role.subwork_id !== node.subwork_id) {
        return { success: false, message: "O cargo está vinculado a outra sub-obra." };
      }
      if (!role.active && role.id !== node.workforce_role_id) {
        return { success: false, message: "O cargo selecionado está inativo." };
      }
      name = role.name;
    } else if (!name) {
      return { success: false, message: "Informe o nome do item." };
    }

    await updateWorkforceAllocationNode(client, node.id, {
      name,
      userId: user.id,
      leader: node.node_type === "AREA" ? parsed.data.leader : undefined,
      supervisor: node.node_type === "AREA" ? parsed.data.supervisor : undefined,
      roleId: node.node_type === "POSITION" ? parsed.data.roleId : undefined,
    });
    revalidateAllocationViews();
    return { success: true, message: "Item atualizado com sucesso." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function setWorkforceNodeActiveAction(
  input: SetWorkforceNodeActiveInput,
): Promise<WorkforceAllocationActionResult> {
  try {
    const user = await requirePermission("rh.allocations.deactivate");
    const parsed = setWorkforceNodeActiveSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };

    const client = await createClient();
    const node = await loadNodeOrThrow(client, parsed.data.id);
    if (!(await isWorkInScope(client, user.access, node.work_id ?? ""))) {
      return { success: false, message: "O item pertence a outra operação." };
    }

    await setWorkforceAllocationNodeActive(client, node.id, parsed.data.active, user.id);
    revalidateAllocationViews();
    return {
      success: true,
      message: parsed.data.active ? "Item reativado com sucesso." : "Item inativado com sucesso.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function deleteWorkforceNodeAction(
  input: DeleteWorkforceNodeInput,
): Promise<WorkforceAllocationActionResult> {
  try {
    const user = await requirePermission("rh.allocations.delete");
    const parsed = deleteWorkforceNodeSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };

    const client = await createClient();
    const node = await loadNodeOrThrow(client, parsed.data.id);
    if (!(await isWorkInScope(client, user.access, node.work_id ?? ""))) {
      return { success: false, message: "O item pertence a outra operação." };
    }

    await deleteWorkforceAllocationSubtree(client, node.id);
    revalidateAllocationViews();
    return { success: true, message: "Item e estrutura abaixo excluídos com sucesso." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function transferEmployeeWorkforceAllocationAction(
  input: TransferWorkforceEmployeeInput,
): Promise<WorkforceAllocationActionResult> {
  try {
    const user = await requirePermission("rh.allocations.assign");
    const parsed = transferWorkforceEmployeeSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };

    if (isExternalAccess(user.access)) {
      return { success: false, message: "Usuários externos não podem alterar a alocação de funcionários." };
    }

    const client = await createClient();
    const position = await loadNodeOrThrow(client, parsed.data.positionId);
    if (position.node_type !== "POSITION") {
      return { success: false, message: "Selecione uma posição válida." };
    }
    if (!(await isWorkInScope(client, user.access, position.work_id ?? ""))) {
      return { success: false, message: "A posição pertence a outra operação." };
    }

    await transferEmployeeWorkforceAllocation(
      client,
      parsed.data.employeeId,
      position.id,
      parsed.data.reason,
    );
    revalidateAllocationViews();
    return {
      success: true,
      message: "Funcionário alocado na Estrutura Atual.",
    };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}

export async function endWorkforceAllocationAction(
  input: EndWorkforceAllocationInput,
): Promise<WorkforceAllocationActionResult> {
  try {
    await requirePermission("rh.allocations.assign");
    const parsed = endWorkforceAllocationSchema.safeParse(input);
    if (!parsed.success) return { success: false, message: firstZodMessage(parsed.error) };

    const client = await createClient();
    await endEmployeeWorkforceAllocation(client, parsed.data.employeeId, parsed.data.reason);
    revalidateAllocationViews();
    return { success: true, message: "Alocação encerrada; a posição ficou vaga." };
  } catch (error) {
    return { success: false, message: errorMessage(error) };
  }
}
