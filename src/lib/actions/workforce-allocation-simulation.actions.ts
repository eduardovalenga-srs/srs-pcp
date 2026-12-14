"use server";

import { revalidatePath } from "next/cache";

import { hasPermission } from "@/lib/auth/access";
import { requirePermission } from "@/lib/auth/guards";
import {
  assignEmployeeToWorkforceAllocationSimulation,
  copyWorkforceAllocationSimulationScope,
  createWorkforceAllocationSimulation,
  createWorkforceAllocationSimulationNode,
  createWorkforceAllocationSimulationSubwork,
  deleteWorkforceAllocationSimulationSubtree,
  deleteWorkforceAllocationSimulationSubwork,
  endEmployeeWorkforceAllocationSimulation,
  updateWorkforceAllocationSimulationNode,
  updateWorkforceAllocationSimulationSubwork,
} from "@/lib/repositories/workforce-allocation-simulation.repository";
import { createClient } from "@/lib/supabase/server";
import type { WorkforceAllocationNodeType } from "@/lib/types/database";
import { errorMessage } from "@/lib/utils/supabase-result";

export type WorkforceAllocationSimulationActionResult = {
  success: boolean;
  message: string;
};

function failed(error: unknown): WorkforceAllocationSimulationActionResult {
  return { success: false, message: errorMessage(error) };
}

function revalidateSimulationViews() {
  revalidatePath("/rh/alocacoes");
}

function requiredText(value: unknown, label: string, maxLength = 120): string {
  if (typeof value !== "string" || value.trim() === "" || value.trim().length > maxLength) {
    throw new Error(`Informe ${label} com até ${maxLength} caracteres.`);
  }
  return value.trim();
}

export async function createWorkforceAllocationSimulationAction(input: {
  workId: string;
}): Promise<WorkforceAllocationSimulationActionResult> {
  try {
    await requirePermission("rh.allocations.assign");
    if (!input?.workId) throw new Error("Selecione uma obra.");
    const client = await createClient();
    await createWorkforceAllocationSimulation(client, input.workId);
    revalidateSimulationViews();
    return { success: true, message: "Cópia da obra gerada. A simulação está isolada da estrutura oficial." };
  } catch (error) {
    return failed(error);
  }
}

export async function copyWorkforceAllocationSimulationScopeAction(input: {
  workId: string;
  scopeType: "SUBWORK" | "NODE";
  sourceId: string;
}): Promise<WorkforceAllocationSimulationActionResult> {
  try {
    await requirePermission("rh.allocations.assign");
    if (!input?.workId || !input?.sourceId) {
      throw new Error("Selecione o item que será copiado.");
    }
    if (input.scopeType !== "SUBWORK" && input.scopeType !== "NODE") {
      throw new Error("Nível de cópia inválido.");
    }
    const client = await createClient();
    await copyWorkforceAllocationSimulationScope(client, input);
    revalidateSimulationViews();
    return {
      success: true,
      message: "Item copiado para a simulação. O restante do cenário foi preservado.",
    };
  } catch (error) {
    return failed(error);
  }
}

export async function createWorkforceAllocationSimulationSubworkAction(input: {
  simulationId: string;
  name: string;
}): Promise<WorkforceAllocationSimulationActionResult> {
  try {
    const user = await requirePermission("rh.allocations.view");
    if (
      !hasPermission(user.access, "rh.allocations.create_location") &&
      !hasPermission(user.access, "rh.subobras.manage")
    ) {
      throw new Error("Você não tem permissão para criar sub-obras.");
    }
    const client = await createClient();
    await createWorkforceAllocationSimulationSubwork(client, {
      simulationId: input.simulationId,
      name: requiredText(input.name, "o nome da sub-obra"),
    });
    revalidateSimulationViews();
    return { success: true, message: "Sub-obra criada na simulação." };
  } catch (error) {
    return failed(error);
  }
}

export async function updateWorkforceAllocationSimulationSubworkAction(input: {
  subworkId: string;
  name: string;
  active: boolean;
}): Promise<WorkforceAllocationSimulationActionResult> {
  try {
    await requirePermission("rh.allocations.view");
    const client = await createClient();
    await updateWorkforceAllocationSimulationSubwork(client, {
      subworkId: input.subworkId,
      name: requiredText(input.name, "o nome da sub-obra"),
      active: input.active,
    });
    revalidateSimulationViews();
    return { success: true, message: "Sub-obra atualizada na simulação." };
  } catch (error) {
    return failed(error);
  }
}

export async function deleteWorkforceAllocationSimulationSubworkAction(input: {
  subworkId: string;
}): Promise<WorkforceAllocationSimulationActionResult> {
  try {
    const user = await requirePermission("rh.allocations.view");
    if (
      !hasPermission(user.access, "rh.allocations.delete") &&
      !hasPermission(user.access, "rh.subobras.manage")
    ) {
      throw new Error("Você não tem permissão para excluir sub-obras.");
    }
    const client = await createClient();
    await deleteWorkforceAllocationSimulationSubwork(client, input.subworkId);
    revalidateSimulationViews();
    return { success: true, message: "Sub-obra excluída da simulação." };
  } catch (error) {
    return failed(error);
  }
}

export async function createWorkforceAllocationSimulationNodeAction(input: {
  simulationId: string;
  subworkId: string;
  parentId: string | null;
  nodeType: WorkforceAllocationNodeType;
  name: string;
  leader?: string;
  supervisor?: string;
  roleName?: string;
  roleLevel?: string;
}): Promise<WorkforceAllocationSimulationActionResult> {
  try {
    const permission = {
      AREA: "rh.allocations.create_area",
      SHIFT: "rh.allocations.create_shift",
      WORK_CENTER: "rh.allocations.create_work_center",
      POSITION: "rh.allocations.create_position",
    } as const;
    const requiredPermission = permission[input.nodeType];
    if (!requiredPermission) throw new Error("Nível de estrutura inválido.");
    await requirePermission(requiredPermission);
    const client = await createClient();
    await createWorkforceAllocationSimulationNode(client, {
      simulationId: input.simulationId,
      subworkId: input.subworkId,
      parentId: input.parentId,
      nodeType: input.nodeType,
      name: requiredText(input.name, "um nome"),
      leader: input.leader,
      supervisor: input.supervisor,
      roleName: input.roleName,
      roleLevel: input.roleLevel,
    });
    revalidateSimulationViews();
    return { success: true, message: "Item criado na simulação." };
  } catch (error) {
    return failed(error);
  }
}

export async function updateWorkforceAllocationSimulationNodeAction(input: {
  nodeId: string;
  name: string;
  active: boolean;
  leader?: string;
  supervisor?: string;
  roleName?: string;
  roleLevel?: string;
}): Promise<WorkforceAllocationSimulationActionResult> {
  try {
    await requirePermission("rh.allocations.view");
    const client = await createClient();
    await updateWorkforceAllocationSimulationNode(client, {
      nodeId: input.nodeId,
      name: requiredText(input.name, "um nome"),
      active: input.active,
      leader: input.leader,
      supervisor: input.supervisor,
      roleName: input.roleName,
      roleLevel: input.roleLevel,
    });
    revalidateSimulationViews();
    return { success: true, message: "Item atualizado na simulação." };
  } catch (error) {
    return failed(error);
  }
}

export async function deleteWorkforceAllocationSimulationSubtreeAction(input: {
  nodeId: string;
}): Promise<WorkforceAllocationSimulationActionResult> {
  try {
    await requirePermission("rh.allocations.delete");
    const client = await createClient();
    await deleteWorkforceAllocationSimulationSubtree(client, input.nodeId);
    revalidateSimulationViews();
    return { success: true, message: "Item e níveis abaixo excluídos da simulação." };
  } catch (error) {
    return failed(error);
  }
}

export async function assignEmployeeToWorkforceAllocationSimulationAction(input: {
  simulationId: string;
  employeeId: string;
  positionId: string;
}): Promise<WorkforceAllocationSimulationActionResult> {
  try {
    await requirePermission("rh.allocations.assign");
    const client = await createClient();
    await assignEmployeeToWorkforceAllocationSimulation(client, input);
    revalidateSimulationViews();
    return { success: true, message: "Funcionário alocado no cenário de simulação." };
  } catch (error) {
    return failed(error);
  }
}

export async function endEmployeeWorkforceAllocationSimulationAction(input: {
  simulationId: string;
  employeeId: string;
}): Promise<WorkforceAllocationSimulationActionResult> {
  try {
    await requirePermission("rh.allocations.assign");
    const client = await createClient();
    await endEmployeeWorkforceAllocationSimulation(client, input);
    revalidateSimulationViews();
    return { success: true, message: "Funcionário desalocado apenas na simulação." };
  } catch (error) {
    return failed(error);
  }
}
