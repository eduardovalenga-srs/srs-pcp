import type { SupabaseServer } from "@/lib/supabase/types";
import type {
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
  WorkforceRoleSubworkEpiOverrideRow,
  WorkforceRoleSubworkEpiRow,
} from "@/lib/types/database";
import type {
  ClearWorkforceRoleGroupEpiOverrideInput,
  DeleteWorkforceEpiInput,
  SaveWorkforceEpiInput,
  SaveWorkforceRoleEpisInput,
  SaveWorkforceRoleGroupEpisInput,
  SetWorkforceEpiActiveInput,
} from "@/lib/validators/workforce-epi.schema";
import { assertOk } from "@/lib/utils/supabase-result";

const EPI_COLUMNS =
  "id, name, ca, estimated_value, active, created_at, updated_at, created_by, updated_by";
const ROLE_EPI_COLUMNS =
  "id, role_id, epi_id, replacement_frequency, created_at, updated_at, created_by, updated_by";
const ROLE_SUBWORK_EPI_COLUMNS =
  "id, role_id, subwork_id, epi_id, replacement_frequency, created_at, updated_at, created_by, updated_by";
const ROLE_SUBWORK_EPI_OVERRIDE_COLUMNS =
  "id, role_id, subwork_id, created_at, updated_at, created_by, updated_by";

export async function getWorkforceEpis(client: SupabaseServer): Promise<WorkforceEpiRow[]> {
  const { data, error } = await client
    .from("workforce_epis")
    .select(EPI_COLUMNS)
    .order("name", { ascending: true })
    .order("ca", { ascending: true });
  assertOk(error, "Não foi possível carregar o catálogo de EPIs");
  return (data ?? []) as unknown as WorkforceEpiRow[];
}

export async function getWorkforceRoleEpis(
  client: SupabaseServer,
): Promise<WorkforceRoleEpiRow[]> {
  const { data, error } = await client
    .from("workforce_role_epis")
    .select(ROLE_EPI_COLUMNS)
    .order("created_at", { ascending: true });
  assertOk(error, "Não foi possível carregar os vínculos de EPIs dos cargos");
  return (data ?? []) as unknown as WorkforceRoleEpiRow[];
}

export async function getWorkforceRoleSubworkEpis(
  client: SupabaseServer,
): Promise<WorkforceRoleSubworkEpiRow[]> {
  const { data, error } = await client
    .from("workforce_role_subwork_epis")
    .select(ROLE_SUBWORK_EPI_COLUMNS)
    .order("created_at", { ascending: true });
  assertOk(error, "Não foi possível carregar os EPIs específicos das sub-obras");
  return (data ?? []) as unknown as WorkforceRoleSubworkEpiRow[];
}

export async function getWorkforceRoleSubworkEpiOverrides(
  client: SupabaseServer,
): Promise<WorkforceRoleSubworkEpiOverrideRow[]> {
  const { data, error } = await client
    .from("workforce_role_subwork_epi_overrides")
    .select(ROLE_SUBWORK_EPI_OVERRIDE_COLUMNS)
    .order("created_at", { ascending: true });
  assertOk(error, "Não foi possível carregar as listas específicas de EPIs");
  return (data ?? []) as unknown as WorkforceRoleSubworkEpiOverrideRow[];
}

export async function saveWorkforceEpi(
  client: SupabaseServer,
  input: SaveWorkforceEpiInput,
  userId: string,
): Promise<void> {
  const values = {
    name: input.name,
    ca: input.ca,
    estimated_value: input.estimatedValue,
    updated_by: userId,
  };
  const query = input.id
    ? client.from("workforce_epis").update(values).eq("id", input.id)
    : client.from("workforce_epis").insert({ ...values, created_by: userId });
  const { error } = await query.select("id").single();
  if (error?.code === "23505") {
    throw new Error("Já existe um EPI com o mesmo nome e CA.");
  }
  assertOk(error, input.id ? "Não foi possível atualizar o EPI" : "Não foi possível cadastrar o EPI");
}

export async function setWorkforceEpiActive(
  client: SupabaseServer,
  input: SetWorkforceEpiActiveInput,
  userId: string,
): Promise<void> {
  const { error } = await client
    .from("workforce_epis")
    .update({ active: input.active, updated_by: userId })
    .eq("id", input.id)
    .select("id")
    .single();
  assertOk(error, "Não foi possível atualizar a situação do EPI");
}

export async function deleteWorkforceEpi(
  client: SupabaseServer,
  input: DeleteWorkforceEpiInput,
): Promise<void> {
  const { error } = await client
    .from("workforce_epis")
    .delete()
    .eq("id", input.id)
    .select("id")
    .single();
  if (error?.code === "23503") {
    throw new Error("Este EPI está vinculado a cargos. Inative-o para preservar o histórico.");
  }
  assertOk(error, "Não foi possível excluir o EPI");
}

async function assertEpisAssignable(
  client: SupabaseServer,
  roleIds: readonly string[],
  items: readonly { epiId: string }[],
  subworkId: string | null = null,
): Promise<void> {
  if (items.length === 0) return;
  const [activeResult, assignedResult, subworkAssignedResult] = await Promise.all([
    client
      .from("workforce_epis")
      .select("id")
      .eq("active", true)
      .in("id", items.map((item) => item.epiId)),
    client
      .from("workforce_role_epis")
      .select("epi_id")
      .in("role_id", [...roleIds]),
    subworkId
      ? client
          .from("workforce_role_subwork_epis")
          .select("epi_id")
          .in("role_id", [...roleIds])
          .eq("subwork_id", subworkId)
      : Promise.resolve({ data: [] as { epi_id: string }[], error: null }),
  ]);
  assertOk(activeResult.error, "Não foi possível validar os EPIs selecionados");
  assertOk(assignedResult.error, "Não foi possível validar os EPIs já vinculados ao cargo");
  assertOk(subworkAssignedResult.error, "Não foi possível validar os EPIs já vinculados à sub-obra");
  const selectableIds = new Set([
    ...(activeResult.data ?? []).map((epi) => epi.id),
    ...(assignedResult.data ?? []).map((assignment) => assignment.epi_id),
    ...(subworkAssignedResult.data ?? []).map((assignment) => assignment.epi_id),
  ]);
  if (items.some((item) => !selectableIds.has(item.epiId))) {
    throw new Error("Selecione somente EPIs ativos ou já vinculados a este cargo.");
  }
}

export async function saveWorkforceRoleEpis(
  client: SupabaseServer,
  input: SaveWorkforceRoleEpisInput,
): Promise<void> {
  await assertEpisAssignable(client, [input.roleId], input.items, input.subworkId ?? null);
  const { error } = await client.rpc("save_workforce_role_epis", {
    p_role_id: input.roleId,
    p_subwork_id: input.subworkId ?? null,
    p_items: input.items.map((item) => ({
      epi_id: item.epiId,
      replacement_frequency: item.replacementFrequency,
    })),
  });
  assertOk(error, "Não foi possível salvar os EPIs necessários para o cargo");
}

/**
 * Substitui, em uma única transação, os EPIs de todos os níveis do cargo.
 * Sem sub-obra, grava a lista padrão; com sub-obra, grava a lista específica
 * que substitui a padrão apenas naquela sub-obra.
 */
export async function saveWorkforceRoleGroupEpis(
  client: SupabaseServer,
  input: SaveWorkforceRoleGroupEpisInput,
): Promise<void> {
  await assertEpisAssignable(client, input.roleIds, input.items, input.subworkId ?? null);
  const { error } = await client.rpc("save_workforce_allocation_role_group_epis", {
    p_role_ids: input.roleIds,
    p_subwork_id: input.subworkId ?? null,
    p_items: input.items.map((item) => ({
      epi_id: item.epiId,
      replacement_frequency: item.replacementFrequency,
    })),
  });
  assertOk(error, "Não foi possível salvar os EPIs dos níveis do cargo");
}

export async function clearWorkforceRoleGroupEpiOverride(
  client: SupabaseServer,
  input: ClearWorkforceRoleGroupEpiOverrideInput,
): Promise<void> {
  const { error } = await client.rpc("clear_workforce_allocation_role_group_epi_override", {
    p_role_ids: input.roleIds,
    p_subwork_id: input.subworkId,
  });
  assertOk(error, "Não foi possível restaurar a lista padrão de EPIs do cargo");
}
