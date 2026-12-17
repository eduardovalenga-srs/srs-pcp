import "server-only";

import {
  ALL_PERMISSION_KEYS,
  EXTERNAL_PERMISSION_KEYS,
  expandLegacyAccessPermissions,
  isPermissionKey,
  permissionAllowedForAccountType,
  roleDefaultPermissions,
  type AccessContext,
  type AccountType,
  type PermissionKey,
} from "@/lib/auth/access";
import type { SupabaseServer } from "@/lib/supabase/types";
import type { ProfileRow } from "@/lib/types/database";

interface AccessContextPayload {
  accountType?: string;
  permissions?: string[];
  companyCodes?: string[];
  workforceWorkIds?: string[];
}

function fallbackAccessContext(
  profile: Pick<ProfileRow, "id" | "role"> & { account_type?: AccountType | null },
): AccessContext {
  const accountType: AccountType = profile.account_type ?? "INTERNAL";
  return {
    accountType,
    permissions: roleDefaultPermissions(profile.role).filter((key) =>
      permissionAllowedForAccountType(key, accountType),
    ),
    companyCodes: [],
    workforceWorkIds: [],
  };
}

/**
 * Carrega o contexto de acesso efetivo do usuário (perfil-modelo,
 * overrides e escopos) via RPC `security definer` da migration 101.
 *
 * Em caso de falha, aplica o fallback legado por papel — nunca concede
 * mais do que o papel já concedia e nunca assume escopo global externo.
 */
export async function loadAccessContext(
  client: SupabaseServer,
  profile: Pick<ProfileRow, "id" | "role"> & { account_type?: AccountType | null },
): Promise<AccessContext> {
  let data: unknown;
  try {
    const result = await client.rpc("current_profile_access_context");
    if (result.error) {
      console.error("[loadAccessContext]", result.error.message);
      return fallbackAccessContext(profile);
    }
    data = result.data;
  } catch (error) {
    // RPC ausente (migration 101 ainda não aplicada) ou client de teste.
    console.error("[loadAccessContext]", error);
    return fallbackAccessContext(profile);
  }

  return normalizeAccessContext(profile, data);
}

/** Normaliza o contexto efetivo vindo de uma RPC, sem outra ida ao banco. */
export function normalizeAccessContext(
  profile: Pick<ProfileRow, "id" | "role"> & { account_type?: AccountType | null },
  data: unknown,
): AccessContext {
  const fallbackAccountType: AccountType = profile.account_type ?? "INTERNAL";

  const payload = (data ?? {}) as AccessContextPayload;
  const accountType: AccountType =
    payload.accountType === "EXTERNAL" ? "EXTERNAL" : fallbackAccountType;

  const permissions = new Set<PermissionKey>();
  for (const raw of payload.permissions ?? []) {
    if (!isPermissionKey(raw)) continue;
    if (!permissionAllowedForAccountType(raw, accountType)) continue;
    if (accountType === "EXTERNAL" && !EXTERNAL_PERMISSION_KEYS.includes(raw)) continue;
    permissions.add(raw);
  }

  // Expande as permissões amplas já efetivas para o novo catálogo por tela.
  // `menu.rh` não é expandido para Funcionários: a tela exige sua própria
  // permissão `rh.employees.view`.
  for (const key of expandLegacyAccessPermissions([...permissions])) {
    if (permissionAllowedForAccountType(key, accountType)) permissions.add(key);
  }
  if (accountType === "EXTERNAL") {
    for (const key of permissions) {
      if (!EXTERNAL_PERMISSION_KEYS.includes(key)) permissions.delete(key);
    }
  }

  // ADMIN continua com acesso total, independentemente de overrides.
  if (profile.role === "ADMIN") {
    for (const key of ALL_PERMISSION_KEYS) {
      if (permissionAllowedForAccountType(key, accountType)) permissions.add(key);
    }
  }

  return {
    accountType,
    permissions: [...permissions],
    companyCodes: Array.isArray(payload.companyCodes) ? payload.companyCodes : [],
    workforceWorkIds: Array.isArray(payload.workforceWorkIds) ? payload.workforceWorkIds : [],
  };
}
