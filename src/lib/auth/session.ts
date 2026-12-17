import "server-only";

import { cache } from "react";

import { createClient } from "@/lib/supabase/server";
import { loadAccessContext, normalizeAccessContext } from "@/lib/auth/access-loader";
import type { AccessContext } from "@/lib/auth/access";
import type { Role } from "@/lib/constants/orders";
import type { ProfileRow } from "@/lib/types/database";

export interface SessionUser {
  id: string;
  email: string;
  profile: ProfileRow;
  role: Role;
  /** 101: permissões efetivas + escopo de dados. */
  access: AccessContext;
  /** 165: valor incluído na carga única da sessão; ausente no fallback legado. */
  systemHasAdmin?: boolean;
}

/**
 * Estado da sessão, distinguindo os motivos de "não logado":
 *  - "anonimo"    não há JWT válido (ou a API do Auth falhou);
 *  - "sem-perfil" há JWT, mas nenhuma linha em `profiles` (usuário criado
 *                  sem o trigger handle_new_user / migração ausente);
 *  - "inativo"    há JWT e perfil, mas `active = false` (migração 012);
 *  - "ok"         sessão plenamente válida para a app.
 *
 * O guard do dashboard usa os estados para NÃO entrar em loop de redirect:
 * "anonimo" vai ao /login; "sem-perfil"/"inativo" caem numa rota terminal
 * (/acesso-negado) com saída, em vez de ping-pong /login ↔ painel.
 */
export type SessionState =
  | { status: "anonimo" }
  | { status: "sem-perfil" }
  | { status: "inativo" }
  | { status: "ok"; user: SessionUser };

/** Estado da sessão, memorizado por request. */
export const getSessionState = cache(async (): Promise<SessionState> => {
  const supabase = await createClient();

  // 024: getClaims valida o JWT localmente (sem round-trip ao servidor de
  // auth, como fazia auth.getUser) e devolve o mesmo sub/email do token.
  const {
    data,
    error: claimsError,
  } = await supabase.auth.getClaims();

  if (claimsError || !data?.claims.sub) return { status: "anonimo" };
  const claims = data.claims;

  // A RPC 165 combina o perfil próprio, o contexto de permissões e o estado
  // do bootstrap administrativo em uma ida. O fallback mantém compatibilidade
  // com ambientes em que a migration ainda não foi aplicada.
  let bootstrapData: unknown;
  try {
    const bootstrapResult = await supabase.rpc("current_profile_session_bootstrap");
    if (!bootstrapResult.error) bootstrapData = bootstrapResult.data;
  } catch {
    // O client mockado em testes antigos ou um deploy gradual pode não expor
    // a RPC nova; nesse caso segue o fluxo legado logo abaixo.
  }
  const bootstrap =
    bootstrapData && typeof bootstrapData === "object"
      ? (bootstrapData as {
          profile?: ProfileRow | null;
          access?: unknown;
          systemHasAdmin?: boolean;
        })
      : null;

  let profile = bootstrap?.profile ?? null;
  if (!bootstrap) {
    const { data: legacyProfile, error: profileError } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", claims.sub)
      .maybeSingle();

    if (profileError || !legacyProfile) {
      // Sem perfil (RLS/user recém-criado): sessão inválida para a app.
      return { status: "sem-perfil" };
    }
    profile = legacyProfile as ProfileRow;
  }

  if (!profile) {
    return { status: "sem-perfil" };
  }

  if (!profile.active) {
    // Conta desativada (migração 012): a sessão deixa de valer na hora.
    return { status: "inativo" };
  }

  const access = bootstrap
    ? normalizeAccessContext(profile, bootstrap.access)
    : await loadAccessContext(supabase, profile);

  return {
    status: "ok",
    user: {
      id: claims.sub,
      email: (typeof claims.email === "string" ? claims.email : null) ?? profile.email ?? "",
      profile,
      role: profile.role,
      access,
      ...(typeof bootstrap?.systemHasAdmin === "boolean"
        ? { systemHasAdmin: bootstrap.systemHasAdmin }
        : {}),
    },
  };
});

/**
 * Usuário autenticado + perfil (role), memorizado por request.
 * Retorna null quando não há sessão válida.
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const state = await getSessionState();
  return state.status === "ok" ? state.user : null;
});

/** Lança erro quando não há sessão — usado em Server Actions. */
export async function requireSessionUser(): Promise<SessionUser> {
  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    throw new Error("Sessão expirada. Entre novamente.");
  }
  return sessionUser;
}
