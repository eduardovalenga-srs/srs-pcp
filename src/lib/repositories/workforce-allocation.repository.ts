import type { SupabaseServer } from "@/lib/supabase/types";
import type {
  WorkforceAllocationExceptionReason,
  WorkforceAllocationExceptionRow,
  WorkforceAllocationRoleRow,
  WorkforceAllocationSubworkRow,
  WorkforceAllocationWorkRow,
  WorkforceAllocationTaxAssignmentRow,
  WorkforceAllocationBenefitAssignmentRow,
  WorkforceAllocationCostItemRow,
  WorkforceAllocationCostSettingsRow,
  WorkforceAllocationLinkRow,
  WorkforceAllocationNodeRow,
  WorkforceAllocationNodeType,
  WorkforceAllocationRoleOptionRow,
} from "@/lib/types/database";
import {
  normalizeWorkforceRoleName,
  type WorkforceAllocationAssignment,
} from "@/lib/types/workforce-allocation";
import { assertOk } from "@/lib/utils/supabase-result";

const NODE_COLUMNS =
  "id, node_type, parent_id, work_id, subwork_id, workforce_role_id, client_id, location_id, name, leader, supervisor, role_id, active, sort_order, created_at, updated_at, created_by, updated_by";
const LINK_COLUMNS =
  "id, employee_id, position_id, legacy_position_id, started_at, ended_at, end_reason, created_at, updated_at, created_by, updated_by";
const EXCEPTION_COLUMNS =
  "id, employee_id, status, reason, notes, resolved_position_id, resolved_at, resolved_by, created_at, updated_at, created_by, updated_by";

export async function getWorkforceAllocationNodes(
  client: SupabaseServer,
): Promise<WorkforceAllocationNodeRow[]> {
  const { data, error } = await client
    .from("workforce_allocation_nodes")
    .select(NODE_COLUMNS)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true })
    .order("created_at", { ascending: true })
    .not("work_id", "is", null)
    .order("id", { ascending: true });

  assertOk(error, "Não foi possível carregar a nova estrutura de alocação");
  return (data ?? []) as unknown as WorkforceAllocationNodeRow[];
}

export async function getWorkforceAllocationWorks(
  client: SupabaseServer,
): Promise<WorkforceAllocationWorkRow[]> {
  const { data, error } = await client
    .from("workforce_allocation_works")
    .select("id, name, active, sort_order, created_at, updated_at, created_by, updated_by")
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  assertOk(error, "Não foi possível carregar as obras da nova estrutura");
  return (data ?? []) as WorkforceAllocationWorkRow[];
}

export async function getWorkforceAllocationSubworks(
  client: SupabaseServer,
): Promise<WorkforceAllocationSubworkRow[]> {
  const { data, error } = await client
    .from("workforce_allocation_subworks")
    .select("id, work_id, name, active, sort_order, created_at, updated_at, created_by, updated_by")
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  assertOk(error, "Não foi possível carregar as sub-obras da nova estrutura");
  return (data ?? []) as WorkforceAllocationSubworkRow[];
}

export async function createWorkforceAllocationWork(
  client: SupabaseServer,
  input: { name: string; userId: string },
): Promise<string> {
  const { data, error } = await client
    .from("workforce_allocation_works")
    .insert({ name: input.name, created_by: input.userId, updated_by: input.userId })
    .select("id")
    .single();
  if (error?.code === "23505") throw new Error("Já existe uma obra com esse nome na nova estrutura.");
  assertOk(error, "Não foi possível cadastrar a obra na nova estrutura");
  if (!data) throw new Error("A obra não foi retornada após o cadastro.");
  return data.id;
}

export async function updateWorkforceAllocationWork(
  client: SupabaseServer,
  input: { id: string; name: string; active?: boolean; userId: string },
): Promise<void> {
  const { error } = await client
    .from("workforce_allocation_works")
    .update({ name: input.name, ...(input.active === undefined ? {} : { active: input.active }), updated_by: input.userId })
    .eq("id", input.id)
    .select("id")
    .single();
  if (error?.code === "23505") throw new Error("Já existe uma obra com esse nome na nova estrutura.");
  assertOk(error, "Não foi possível atualizar a obra da nova estrutura");
}

export async function deleteWorkforceAllocationWork(
  client: SupabaseServer,
  id: string,
): Promise<void> {
  const { error } = await client
    .from("workforce_allocation_works")
    .delete()
    .eq("id", id);
  if (error?.code === "23503") {
    throw new Error(
      "A obra possui sub-obras, cargos ou histórico; inative-a para preservar os dados.",
    );
  }
  if (error?.code === "P0001") throw new Error(error.message);
  assertOk(error, "Não foi possível excluir a obra da nova estrutura");
}

export async function createWorkforceAllocationSubwork(
  client: SupabaseServer,
  input: { workId: string; name: string; userId: string },
): Promise<string> {
  const { data, error } = await client
    .from("workforce_allocation_subworks")
    .insert({ work_id: input.workId, name: input.name, created_by: input.userId, updated_by: input.userId })
    .select("id")
    .single();
  if (error?.code === "23505") throw new Error("Já existe uma sub-obra com esse nome nesta obra.");
  assertOk(error, "Não foi possível cadastrar a sub-obra na nova estrutura");
  if (!data) throw new Error("A sub-obra não foi retornada após o cadastro.");
  return data.id;
}

export async function updateWorkforceAllocationSubwork(
  client: SupabaseServer,
  input: { id: string; name: string; active?: boolean; userId: string },
): Promise<void> {
  const { error } = await client
    .from("workforce_allocation_subworks")
    .update({ name: input.name, ...(input.active === undefined ? {} : { active: input.active }), updated_by: input.userId })
    .eq("id", input.id)
    .select("id")
    .single();
  if (error?.code === "23505") throw new Error("Já existe uma sub-obra com esse nome nesta obra.");
  assertOk(error, "Não foi possível atualizar a sub-obra da nova estrutura");
}

export async function deleteWorkforceAllocationSubwork(
  client: SupabaseServer,
  id: string,
): Promise<void> {
  const { error } = await client
    .from("workforce_allocation_subworks")
    .delete()
    .eq("id", id);
  if (error?.code === "23503") {
    throw new Error(
      "A sub-obra possui estrutura ou custos; inative-a para preservar os dados.",
    );
  }
  if (error?.code === "P0001") throw new Error(error.message);
  assertOk(error, "Não foi possível excluir a sub-obra da nova estrutura");
}

export async function getWorkforceAllocationRoles(
  client: SupabaseServer,
): Promise<WorkforceAllocationRoleRow[]> {
  const { data, error } = await client
    .from("workforce_allocation_roles")
    .select("id, work_id, subwork_id, name, level, description, base_salary, active, created_at, updated_at, created_by, updated_by")
    .order("name", { ascending: true })
    .order("level", { ascending: true });
  assertOk(error, "Não foi possível carregar os cargos da nova estrutura");
  return (data ?? []) as WorkforceAllocationRoleRow[];
}

export async function createWorkforceAllocationRoles(
  client: SupabaseServer,
  input: {
    work_id: string;
    subwork_id: string | null;
    name: string;
    description: string | null;
    levels: { level: string; base_salary: number }[];
    userId: string;
  },
): Promise<string[]> {
  if (input.levels.length === 0) {
    throw new Error("Informe o salário-base de pelo menos um nível.");
  }
  const { data: existingRoles, error: existingError } = await client
    .from("workforce_allocation_roles")
    .select("id, name")
    .eq("work_id", input.work_id);
  assertOk(existingError, "Não foi possível validar os cargos da obra");
  const normalizedName = normalizeWorkforceRoleName(input.name);
  if (
    (existingRoles ?? []).some(
      (role) => normalizeWorkforceRoleName(role.name) === normalizedName,
    )
  ) {
    throw new Error(
      "Já existe um cargo com esse nome nesta obra. Para preservar os níveis existentes, cadastre-o com outro nome.",
    );
  }
  const { data, error } = await client
    .from("workforce_allocation_roles")
    .insert(
      input.levels.map((entry) => ({
        work_id: input.work_id,
        subwork_id: input.subwork_id,
        name: input.name,
        level: entry.level,
        description: input.description,
        base_salary: entry.base_salary,
        created_by: input.userId,
        updated_by: input.userId,
      })),
    )
    .select("id");
  if (error?.code === "23505") {
    throw new Error("Esse cargo já possui um ou mais níveis cadastrados nesta obra.");
  }
  assertOk(error, "Não foi possível cadastrar o cargo da nova estrutura");
  const ids = (data ?? []).map((row) => row.id);
  if (ids.length !== input.levels.length) {
    throw new Error("O cargo não foi retornado completo após o cadastro.");
  }
  return ids;
}

export async function updateWorkforceAllocationRole(
  client: SupabaseServer,
  input: { id: string; name: string; level: string; description: string | null; base_salary: number | null; subwork_id: string | null; userId: string },
): Promise<void> {
  const { error } = await client
    .from("workforce_allocation_roles")
    .update({
      name: input.name,
      level: input.level,
      description: input.description,
      base_salary: input.base_salary,
      subwork_id: input.subwork_id,
      updated_by: input.userId,
    })
    .eq("id", input.id)
    .select("id")
    .single();
  if (error?.code === "23505") throw new Error("Esse cargo e nível já existem para a obra.");
  assertOk(error, "Não foi possível atualizar o cargo da nova estrutura");
}

export async function setWorkforceAllocationRoleActive(
  client: SupabaseServer,
  id: string,
  active: boolean,
  userId: string,
): Promise<void> {
  const { error } = await client
    .from("workforce_allocation_roles")
    .update({ active, updated_by: userId })
    .eq("id", id)
    .select("id")
    .single();
  assertOk(error, "Não foi possível atualizar o status do cargo");
}

export async function updateWorkforceAllocationRoleGroup(
  client: SupabaseServer,
  input: {
    roleIds: string[];
    subworkId: string | null;
    name: string;
    description: string | null;
    levels: { level: string; base_salary: number }[];
  },
): Promise<void> {
  const { error } = await client.rpc("update_workforce_allocation_role_group", {
    p_role_ids: input.roleIds,
    p_subwork_id: input.subworkId,
    p_name: input.name,
    p_description: input.description,
    p_levels: input.levels.map((entry) => ({
      level: entry.level,
      base_salary: entry.base_salary,
    })),
  });
  if (error?.code === "23505") {
    throw new Error("Esse cargo já possui um ou mais níveis cadastrados nesta obra.");
  }
  if (error?.code === "23503") {
    throw new Error(
      "Não é possível remover níveis do cargo: há posições da nova estrutura vinculadas a eles.",
    );
  }
  assertOk(error, "Não foi possível atualizar o cargo da nova estrutura");
}

export async function deleteWorkforceAllocationRoleGroup(
  client: SupabaseServer,
  roleIds: string[],
): Promise<void> {
  const { error } = await client.rpc("delete_workforce_allocation_role_group", {
    p_role_ids: roleIds,
  });
  if (error?.code === "23503") {
    throw new Error(
      "Não é possível excluir o cargo: há posições da nova estrutura vinculadas aos níveis.",
    );
  }
  assertOk(error, "Não foi possível excluir o cargo da nova estrutura");
}

export async function getWorkforceAllocationCostAssignments(
  client: SupabaseServer,
): Promise<{
  taxAssignments: WorkforceAllocationTaxAssignmentRow[];
  benefitAssignments: WorkforceAllocationBenefitAssignmentRow[];
}> {
  const [taxResult, benefitResult] = await Promise.all([
    client
      .from("workforce_allocation_tax_assignments")
      .select("id, work_id, subwork_id, tax_table_id, valid_from, valid_to, updated_at, updated_by")
      .order("valid_from", { ascending: false }),
    client
      .from("workforce_allocation_benefit_assignments")
      .select("id, work_id, subwork_id, benefit_table_id, valid_from, valid_to, updated_at, updated_by")
      .order("valid_from", { ascending: false }),
  ]);
  assertOk(taxResult.error, "Não foi possível carregar os vínculos de encargos e provisões");
  assertOk(benefitResult.error, "Não foi possível carregar os vínculos de benefícios");
  return {
    taxAssignments: (taxResult.data ?? []) as WorkforceAllocationTaxAssignmentRow[],
    benefitAssignments: (benefitResult.data ?? []) as WorkforceAllocationBenefitAssignmentRow[],
  };
}

export async function saveWorkforceAllocationTableAssignments(
  client: SupabaseServer,
  input: {
    tableKind: "ENCARGOS" | "PROVISOES" | "BENEFICIOS";
    tableId: string;
    subworkIds: string[];
    validFrom: string;
    validTo: string | null;
  },
): Promise<void> {
  const { error } = await client.rpc("save_workforce_allocation_table_assignments", {
    p_table_kind: input.tableKind,
    p_table_id: input.tableId,
    p_subwork_ids: input.subworkIds,
    p_valid_from: input.validFrom,
    p_valid_to: input.validTo,
  });
  assertOk(error, "Não foi possível vincular a tabela às sub-obras da nova estrutura");
}

export async function saveWorkforceAllocationSubworkCostTables(
  client: SupabaseServer,
  input: {
    subworkId: string;
    chargeTableId: string;
    provisionTableId: string;
    benefitTableId: string;
    validFrom: string;
  },
): Promise<void> {
  const { error } = await client.rpc("save_workforce_allocation_subwork_cost_tables", {
    p_subwork_id: input.subworkId,
    p_charge_table_id: input.chargeTableId,
    p_provision_table_id: input.provisionTableId,
    p_benefit_table_id: input.benefitTableId,
    p_valid_from: input.validFrom,
  });
  assertOk(error, "Não foi possível vincular os custos à sub-obra da nova estrutura");
}

export async function getWorkforceAllocationCostItems(
  client: SupabaseServer,
): Promise<WorkforceAllocationCostItemRow[]> {
  const { data, error } = await client
    .from("workforce_allocation_cost_items")
    .select("id, work_id, subwork_id, role_id, category, code, name, description, value_type, value, base_groups, calc_group, valid_from, valid_to, active, created_at, updated_at, created_by, updated_by")
    .order("category", { ascending: true })
    .order("name", { ascending: true });
  assertOk(error, "Não foi possível carregar os custos da nova estrutura");
  return (data ?? []) as WorkforceAllocationCostItemRow[];
}

export async function getWorkforceAllocationCostSettings(
  client: SupabaseServer,
): Promise<WorkforceAllocationCostSettingsRow[]> {
  const { data, error } = await client
    .from("workforce_allocation_cost_settings")
    .select("work_id, hours_per_month, created_at, updated_at, updated_by");
  assertOk(error, "Não foi possível carregar as horas de custo das novas obras");
  return (data ?? []) as WorkforceAllocationCostSettingsRow[];
}

export async function saveWorkforceAllocationCostSettings(
  client: SupabaseServer,
  input: { workId: string; hoursPerMonth: number; userId: string },
): Promise<void> {
  const { error } = await client.from("workforce_allocation_cost_settings").upsert(
    {
      work_id: input.workId,
      hours_per_month: input.hoursPerMonth,
      updated_by: input.userId,
    },
    { onConflict: "work_id" },
  );
  assertOk(error, "Não foi possível salvar as horas mensais da nova estrutura");
}

export async function getWorkforceAllocationNodeById(
  client: SupabaseServer,
  id: string,
): Promise<WorkforceAllocationNodeRow | null> {
  const { data, error } = await client
    .from("workforce_allocation_nodes")
    .select(NODE_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  assertOk(error, "Não foi possível carregar o item da nova estrutura");
  return data as unknown as WorkforceAllocationNodeRow | null;
}

export async function getActiveWorkforceAllocationLinks(
  client: SupabaseServer,
): Promise<WorkforceAllocationLinkRow[]> {
  const { data, error } = await client
    .from("workforce_allocation_links")
    .select(LINK_COLUMNS)
    .is("ended_at", null)
    .order("started_at", { ascending: true });

  assertOk(error, "Não foi possível carregar os vínculos de alocação");
  return (data ?? []) as unknown as WorkforceAllocationLinkRow[];
}

export async function getWorkforceAllocationExceptions(
  client: SupabaseServer,
): Promise<WorkforceAllocationExceptionRow[]> {
  const { data, error } = await client
    .from("workforce_allocation_exceptions")
    .select(EXCEPTION_COLUMNS)
    .order("status", { ascending: true })
    .order("created_at", { ascending: false });

  assertOk(error, "Não foi possível carregar as exceções de migração");
  return (data ?? []) as unknown as WorkforceAllocationExceptionRow[];
}

export async function getWorkforceAllocationRoleOptions(
  client: SupabaseServer,
): Promise<WorkforceAllocationRoleOptionRow[]> {
  const { data, error } = await client
    .from("workforce_allocation_role_options")
    .select("id, work_id, subwork_id, name, level, active")
    .order("name", { ascending: true })
    .order("level", { ascending: true });

  assertOk(error, "Não foi possível carregar os cargos das obras");
  return (data ?? []) as unknown as WorkforceAllocationRoleOptionRow[];
}

type CreateWorkforceAllocationNodeInput = {
  nodeType: WorkforceAllocationNodeType;
  parentId: string | null;
  workId: string;
  subworkId: string;
  name: string;
  leader?: string | null;
  supervisor?: string | null;
  roleId?: string | null;
  userId: string;
};

export async function createWorkforceAllocationNode(
  client: SupabaseServer,
  input: CreateWorkforceAllocationNodeInput,
): Promise<string> {
  const values = {
    node_type: input.nodeType,
    parent_id: input.parentId,
    work_id: input.workId,
    subwork_id: input.subworkId,
    name: input.name,
    leader: input.nodeType === "AREA" ? input.leader || null : null,
    supervisor: input.nodeType === "AREA" ? input.supervisor || null : null,
    workforce_role_id: input.nodeType === "POSITION" ? input.roleId || null : null,
    created_by: input.userId,
    updated_by: input.userId,
  };

  const { data, error } = await client
    .from("workforce_allocation_nodes")
    .insert(values)
    .select("id")
    .single();

  if (error?.code === "23505") {
    throw new Error("Já existe um item com esse nome neste nível da estrutura.");
  }
  assertOk(error, "Não foi possível criar o item da nova estrutura");
  if (!data) throw new Error("O item da nova estrutura não foi retornado após o cadastro.");
  return data.id;
}

export async function updateWorkforceAllocationNode(
  client: SupabaseServer,
  id: string,
  input: {
    name: string;
    userId: string;
    leader?: string | null;
    supervisor?: string | null;
    roleId?: string | null;
  },
): Promise<void> {
  const { error } = await client
    .from("workforce_allocation_nodes")
    .update({
      name: input.name,
      updated_by: input.userId,
      ...(input.leader !== undefined ? { leader: input.leader || null } : {}),
      ...(input.supervisor !== undefined ? { supervisor: input.supervisor || null } : {}),
      ...(input.roleId !== undefined ? { workforce_role_id: input.roleId || null } : {}),
    })
    .eq("id", id);

  assertOk(error, "Não foi possível atualizar o item da nova estrutura");
}

export async function setWorkforceAllocationNodeActive(
  client: SupabaseServer,
  id: string,
  active: boolean,
  userId: string,
): Promise<void> {
  const { error } = await client
    .from("workforce_allocation_nodes")
    .update({ active, updated_by: userId })
    .eq("id", id);

  assertOk(error, "Não foi possível atualizar o status do item");
}

export async function deleteWorkforceAllocationSubtree(
  client: SupabaseServer,
  id: string,
): Promise<void> {
  const { error } = await client.rpc("delete_workforce_allocation_subtree", {
    p_node_id: id,
  });

  assertOk(error, "Não foi possível excluir a estrutura de alocação");
}

export async function transferEmployeeWorkforceAllocation(
  client: SupabaseServer,
  employeeId: string,
  positionId: string,
  reason?: string | null,
): Promise<string> {
  const { data, error } = await client.rpc("transfer_employee_workforce_allocation", {
    p_employee_id: employeeId,
    p_position_id: positionId,
    p_reason: reason ?? null,
  });

  assertOk(error, "Não foi possível alocar o funcionário na nova estrutura");
  if (!data) throw new Error("O vínculo de alocação não foi retornado.");
  return data;
}

export async function endEmployeeWorkforceAllocation(
  client: SupabaseServer,
  employeeId: string,
  reason?: string | null,
): Promise<void> {
  const { error } = await client.rpc("end_employee_workforce_allocation", {
    p_employee_id: employeeId,
    p_reason: reason ?? null,
  });

  assertOk(error, "Não foi possível encerrar a alocação do funcionário");
}

export async function registerWorkforceAllocationException(
  client: SupabaseServer,
  input: {
    employeeId: string;
    reason?: WorkforceAllocationExceptionReason;
    notes?: string | null;
    userId: string;
  },
): Promise<void> {
  const { error } = await client.from("workforce_allocation_exceptions").insert({
    employee_id: input.employeeId,
    reason: input.reason ?? "SEM_POSICAO_ANTERIOR",
    notes: input.notes || null,
    created_by: input.userId,
    updated_by: input.userId,
  });

  assertOk(error, "Não foi possível registrar a exceção de migração");
}

/**
 * Vínculos ativos enriquecidos com o caminho completo da nova estrutura.
 * Usado pelo quadro de alocação e pela DRE.
 */
export async function getActiveWorkforceAllocationAssignments(
  client: SupabaseServer,
): Promise<WorkforceAllocationAssignment[]> {
  const [links, nodes, works, subworks] = await Promise.all([
    getActiveWorkforceAllocationLinks(client),
    getWorkforceAllocationNodes(client),
    getWorkforceAllocationWorks(client),
    getWorkforceAllocationSubworks(client),
  ]);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const workById = new Map(works.map((work) => [work.id, work]));
  const subworkById = new Map(subworks.map((subwork) => [subwork.id, subwork]));

  const result: WorkforceAllocationAssignment[] = [];
  for (const link of links) {
    const position = byId.get(link.position_id);
    if (!position || position.node_type !== "POSITION") continue;

    const workCenter =
      position.parent_id ? byId.get(position.parent_id) : undefined;
    const shift = workCenter?.parent_id ? byId.get(workCenter.parent_id) : undefined;
    const area = shift?.parent_id ? byId.get(shift.parent_id) : undefined;

    result.push({
      employeeId: link.employee_id,
      positionId: position.id,
      clientId: position.work_id ?? "",
      locationId: position.subwork_id ?? "",
      clientName: workById.get(position.work_id ?? "")?.name ?? "Obra não encontrada",
      locationName: subworkById.get(position.subwork_id ?? "")?.name ?? "Sub-obra não encontrada",
      areaId: area?.id ?? null,
      areaName: area?.name ?? "Sem área",
      shiftName: shift?.name ?? null,
      workCenterName:
        workCenter && workCenter.node_type === "WORK_CENTER" ? workCenter.name : null,
      positionName: position.name,
      leaderName: area?.leader ?? null,
      supervisorName: area?.supervisor ?? null,
      roleId: position.workforce_role_id,
    });
  }
  return result;
}
