import type { SupabaseServer } from "@/lib/supabase/types";
import type {
  WorkforceEpiRow,
  WorkforceRoleEpiRow,
} from "@/lib/types/database";
import type {
  DeleteWorkforceEpiInput,
  SaveWorkforceEpiInput,
  SaveWorkforceGlobalRoleEpisInput,
  SetWorkforceEpiActiveInput,
} from "@/lib/validators/workforce-epi.schema";
import { assertOk } from "@/lib/utils/supabase-result";

const EPI_COLUMNS =
  "id, name, ca, estimated_value, active, created_at, updated_at, created_by, updated_by";
const ROLE_EPI_COLUMNS =
  "id, role_id, epi_id, replacement_frequency, created_at, updated_at, created_by, updated_by";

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

/** Sincroniza a lista em todos os níveis e obras que usam o mesmo cargo. */
export async function saveWorkforceGlobalRoleEpis(
  client: SupabaseServer,
  input: SaveWorkforceGlobalRoleEpisInput,
): Promise<void> {
  const { error } = await client.rpc("save_workforce_global_role_epis", {
    p_role_name: input.roleName,
    p_items: input.items.map((item) => ({
      epi_id: item.epiId,
      replacement_frequency: item.replacementFrequency,
    })),
  });
  assertOk(error, "Não foi possível salvar os EPIs globais do cargo");
}
