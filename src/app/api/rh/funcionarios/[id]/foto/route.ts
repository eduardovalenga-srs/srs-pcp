import { revalidatePath } from "next/cache";

import { hasPermission, isExternalAccess } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getEmployeeById } from "@/lib/repositories/employees.repository";
import {
  EMPLOYEE_PHOTO_BUCKET,
  EMPLOYEE_PHOTO_MAX_BYTES,
  removeEmployeePhoto,
  uploadEmployeePhoto,
} from "@/lib/repositories/employee-photos.repository";
import { createClient } from "@/lib/supabase/server";
import { errorMessage } from "@/lib/utils/supabase-result";

export const runtime = "nodejs";

const EMPLOYEE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_MULTIPART_REQUEST_BYTES = EMPLOYEE_PHOTO_MAX_BYTES + 1024 * 1024;
const READ_SIGNED_URL_TTL_SECONDS = 15 * 60;

type RouteContext = { params: Promise<{ id: string }> };
type AuthorizedRequest = {
  client: Awaited<ReturnType<typeof createClient>>;
};
type AuthorizationResult = AuthorizedRequest | { response: Response };

async function authorizeEmployeePhotoRead(id: string): Promise<AuthorizationResult> {
  if (!EMPLOYEE_ID_PATTERN.test(id)) {
    return { response: Response.json({ error: "Funcionário inválido." }, { status: 400 }) };
  }

  const user = await getSessionUser();
  if (!user) {
    return { response: Response.json({ error: "Sessão expirada. Entre novamente." }, { status: 401 }) };
  }
  if (isExternalAccess(user.access) || !hasPermission(user.access, "rh.employees.view")) {
    return { response: Response.json({ error: "Você não tem permissão para acessar esta foto." }, { status: 403 }) };
  }

  return { client: await createClient() };
}

function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  try {
    const originUrl = new URL(origin);
    const host =
      request.headers.get("x-forwarded-host") ??
      request.headers.get("host") ??
      new URL(request.url).host;
    const protocol =
      request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ??
      new URL(request.url).protocol.replace(/:$/, "");
    return Boolean(host) && originUrl.host === host && originUrl.protocol === `${protocol}:`;
  } catch {
    return false;
  }
}

function statusForPhotoError(message: string): number {
  if (/permissão|autorizado/i.test(message)) return 403;
  if (/não encontrado|fora do escopo/i.test(message)) return 404;
  if (/selecione uma foto|jpeg|png|webp|no máximo 5 mb|caminho de foto inválido/i.test(message)) {
    return 400;
  }
  return 500;
}

async function authorizeEmployeePhotoRequest(id: string): Promise<AuthorizationResult> {
  if (!EMPLOYEE_ID_PATTERN.test(id)) {
    return { response: Response.json({ error: "Funcionário inválido." }, { status: 400 }) };
  }

  const user = await getSessionUser();
  if (!user) {
    return { response: Response.json({ error: "Sessão expirada. Entre novamente." }, { status: 401 }) };
  }
  if (
    isExternalAccess(user.access) ||
    !hasPermission(user.access, "rh.employees.view")
  ) {
    return { response: Response.json({ error: "Você não tem permissão para acessar esta foto." }, { status: 403 }) };
  }

  const client = await createClient();
  const employee = await getEmployeeById(client, id);
  if (!employee) {
    return { response: Response.json({ error: "Funcionário não encontrado." }, { status: 404 }) };
  }

  // Quem tem somente permissão de cadastro pode anexar foto apenas ao
  // funcionário que acabou de criar; edição exige a permissão específica.
  const canEdit = hasPermission(user.access, "rh.employees.edit");
  const canUploadOwnCreatedEmployee =
    hasPermission(user.access, "rh.employees.create") && employee.created_by === user.id;
  if (!canEdit && !canUploadOwnCreatedEmployee) {
    return { response: Response.json({ error: "Você não tem permissão para alterar esta foto." }, { status: 403 }) };
  }

  return { client };
}

export async function POST(request: Request, context: RouteContext) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Origem da solicitação inválida." }, { status: 403 });
  }

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_MULTIPART_REQUEST_BYTES) {
    return Response.json({ error: "A foto deve ter no máximo 5 MB." }, { status: 413 });
  }

  try {
    const { id } = await context.params;
    const authorized = await authorizeEmployeePhotoRequest(id);
    if ("response" in authorized) return authorized.response;

    const formData = await request.formData();
    const file = formData.get("photo");
    if (!(file instanceof File)) {
      return Response.json({ error: "Selecione uma foto para enviar." }, { status: 400 });
    }

    await uploadEmployeePhoto(authorized.client, {
      employeeId: id,
      file,
    });

    revalidatePath("/rh/funcionarios");
    revalidatePath(`/rh/funcionarios/${id}/editar`);
    return Response.json({ success: true });
  } catch (error) {
    const message = errorMessage(error, "Não foi possível enviar a foto.");
    return Response.json({ error: message }, { status: statusForPhotoError(message) });
  }
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const authorized = await authorizeEmployeePhotoRead(id);
    if ("response" in authorized) return authorized.response;

    const employee = await getEmployeeById(authorized.client, id);
    const photoPath = employee?.photo_path;
    if (!employee || !photoPath || !photoPath.startsWith(`${id}/`)) {
      return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
    }

    const { data, error } = await authorized.client.storage
      .from(EMPLOYEE_PHOTO_BUCKET)
      .createSignedUrl(photoPath, READ_SIGNED_URL_TTL_SECONDS);
    if (error || !data?.signedUrl) {
      throw new Error(`Não foi possível carregar a foto: ${error?.message ?? "URL indisponível."}`);
    }

    return Response.redirect(data.signedUrl, 302);
  } catch (error) {
    const message = errorMessage(error, "Não foi possível carregar a foto.");
    return Response.json({ error: message }, { status: statusForPhotoError(message) });
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Origem da solicitação inválida." }, { status: 403 });
  }

  try {
    const { id } = await context.params;
    const authorized = await authorizeEmployeePhotoRequest(id);
    if ("response" in authorized) return authorized.response;

    await removeEmployeePhoto(authorized.client, id);
    revalidatePath("/rh/funcionarios");
    revalidatePath(`/rh/funcionarios/${id}/editar`);
    return Response.json({ success: true });
  } catch (error) {
    const message = errorMessage(error, "Não foi possível remover a foto.");
    return Response.json({ error: message }, { status: statusForPhotoError(message) });
  }
}
