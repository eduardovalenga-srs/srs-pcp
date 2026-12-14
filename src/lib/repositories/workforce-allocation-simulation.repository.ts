import type { SupabaseServer } from "@/lib/supabase/types";
import type {
  WorkforceAllocationSimulationAssignmentRow,
  WorkforceAllocationSimulationNodeRow,
  WorkforceAllocationSimulationRow,
  WorkforceAllocationSimulationSubworkRow,
  WorkforceAllocationNodeType,
} from "@/lib/types/database";
import { assertOk } from "@/lib/utils/supabase-result";

export async function getWorkforceAllocationSimulations(
  client: SupabaseServer,
): Promise<WorkforceAllocationSimulationRow[]> {
  const { data, error } = await client
    .from("workforce_allocation_simulations")
    .select("id, source_work_id, work_name, created_at, updated_at, created_by, updated_by")
    .order("work_name", { ascending: true });

  assertOk(error, "Não foi possível carregar as simulações de alocação");
  return (data ?? []) as WorkforceAllocationSimulationRow[];
}

export async function getWorkforceAllocationSimulationSubworks(
  client: SupabaseServer,
): Promise<WorkforceAllocationSimulationSubworkRow[]> {
  const { data, error } = await client
    .from("workforce_allocation_simulation_subworks")
    .select("id, simulation_id, source_subwork_id, name, active, sort_order, created_at, updated_at, created_by, updated_by")
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });

  assertOk(error, "Não foi possível carregar as sub-obras da simulação");
  return (data ?? []) as WorkforceAllocationSimulationSubworkRow[];
}

export async function getWorkforceAllocationSimulationNodes(
  client: SupabaseServer,
): Promise<WorkforceAllocationSimulationNodeRow[]> {
  const { data, error } = await client
    .from("workforce_allocation_simulation_nodes")
    .select("id, simulation_id, source_node_id, subwork_id, parent_id, node_type, name, leader, supervisor, role_name, role_level, active, sort_order, created_at, updated_at, created_by, updated_by")
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });

  assertOk(error, "Não foi possível carregar a estrutura da simulação");
  return (data ?? []) as WorkforceAllocationSimulationNodeRow[];
}

export async function getWorkforceAllocationSimulationAssignments(
  client: SupabaseServer,
): Promise<WorkforceAllocationSimulationAssignmentRow[]> {
  const { data, error } = await client
    .from("workforce_allocation_simulation_assignments")
    .select("id, simulation_id, employee_id, position_id, created_at, updated_at, created_by, updated_by");

  assertOk(error, "Não foi possível carregar as alocações simuladas");
  return (data ?? []) as WorkforceAllocationSimulationAssignmentRow[];
}

export async function createWorkforceAllocationSimulation(
  client: SupabaseServer,
  workId: string,
): Promise<string> {
  const { data, error } = await client.rpc("create_workforce_allocation_simulation", {
    p_work_id: workId,
  });
  assertOk(error, "Não foi possível gerar a cópia da obra para simulação");
  if (!data) throw new Error("A simulação não foi retornada após a cópia.");
  return data;
}

export async function copyWorkforceAllocationSimulationScope(
  client: SupabaseServer,
  input: { workId: string; scopeType: "SUBWORK" | "NODE"; sourceId: string },
): Promise<string> {
  const { data, error } = await client.rpc("copy_workforce_allocation_simulation_scope", {
    p_work_id: input.workId,
    p_scope_type: input.scopeType,
    p_source_id: input.sourceId,
  });
  assertOk(error, "Não foi possível copiar o item para a simulação");
  if (!data) throw new Error("A cópia não foi retornada após a operação.");
  return data;
}

export async function createWorkforceAllocationSimulationSubwork(
  client: SupabaseServer,
  input: { simulationId: string; name: string },
): Promise<string> {
  const { data, error } = await client.rpc("create_workforce_allocation_simulation_subwork", {
    p_simulation_id: input.simulationId,
    p_name: input.name,
  });
  assertOk(error, "Não foi possível criar a sub-obra na simulação");
  if (!data) throw new Error("A sub-obra não foi retornada após o cadastro.");
  return data;
}

export async function updateWorkforceAllocationSimulationSubwork(
  client: SupabaseServer,
  input: { subworkId: string; name: string; active: boolean },
): Promise<void> {
  const { error } = await client.rpc("update_workforce_allocation_simulation_subwork", {
    p_subwork_id: input.subworkId,
    p_name: input.name,
    p_active: input.active,
  });
  assertOk(error, "Não foi possível atualizar a sub-obra da simulação");
}

export async function deleteWorkforceAllocationSimulationSubwork(
  client: SupabaseServer,
  subworkId: string,
): Promise<void> {
  const { error } = await client.rpc("delete_workforce_allocation_simulation_subwork", {
    p_subwork_id: subworkId,
  });
  assertOk(error, "Não foi possível excluir a sub-obra da simulação");
}

export async function createWorkforceAllocationSimulationNode(
  client: SupabaseServer,
  input: {
    simulationId: string;
    subworkId: string;
    parentId: string | null;
    nodeType: WorkforceAllocationNodeType;
    name: string;
    leader?: string | null;
    supervisor?: string | null;
    roleName?: string | null;
    roleLevel?: string | null;
  },
): Promise<string> {
  const { data, error } = await client.rpc("create_workforce_allocation_simulation_node", {
    p_simulation_id: input.simulationId,
    p_subwork_id: input.subworkId,
    p_parent_id: input.parentId,
    p_node_type: input.nodeType,
    p_name: input.name,
    p_leader: input.leader ?? null,
    p_supervisor: input.supervisor ?? null,
    p_role_name: input.roleName ?? null,
    p_role_level: input.roleLevel ?? null,
  });
  assertOk(error, "Não foi possível criar o item na simulação");
  if (!data) throw new Error("O item não foi retornado após o cadastro.");
  return data;
}

export async function updateWorkforceAllocationSimulationNode(
  client: SupabaseServer,
  input: {
    nodeId: string;
    name: string;
    active: boolean;
    leader?: string | null;
    supervisor?: string | null;
    roleName?: string | null;
    roleLevel?: string | null;
  },
): Promise<void> {
  const { error } = await client.rpc("update_workforce_allocation_simulation_node", {
    p_node_id: input.nodeId,
    p_name: input.name,
    p_active: input.active,
    p_leader: input.leader ?? null,
    p_supervisor: input.supervisor ?? null,
    p_role_name: input.roleName ?? null,
    p_role_level: input.roleLevel ?? null,
  });
  assertOk(error, "Não foi possível atualizar o item da simulação");
}

export async function deleteWorkforceAllocationSimulationSubtree(
  client: SupabaseServer,
  nodeId: string,
): Promise<void> {
  const { error } = await client.rpc("delete_workforce_allocation_simulation_subtree", {
    p_node_id: nodeId,
  });
  assertOk(error, "Não foi possível excluir a estrutura da simulação");
}

export async function assignEmployeeToWorkforceAllocationSimulation(
  client: SupabaseServer,
  input: { simulationId: string; employeeId: string; positionId: string },
): Promise<void> {
  const { error } = await client.rpc("assign_employee_workforce_allocation_simulation", {
    p_simulation_id: input.simulationId,
    p_employee_id: input.employeeId,
    p_position_id: input.positionId,
  });
  assertOk(error, "Não foi possível alocar o funcionário na simulação");
}

export async function endEmployeeWorkforceAllocationSimulation(
  client: SupabaseServer,
  input: { simulationId: string; employeeId: string },
): Promise<void> {
  const { error } = await client.rpc("end_employee_workforce_allocation_simulation", {
    p_simulation_id: input.simulationId,
    p_employee_id: input.employeeId,
  });
  assertOk(error, "Não foi possível desalocar o funcionário da simulação");
}
