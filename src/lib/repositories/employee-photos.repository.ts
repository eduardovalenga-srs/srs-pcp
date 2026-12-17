import "server-only";

import { randomUUID } from "node:crypto";

import type { SupabaseServer } from "@/lib/supabase/types";
import { assertOk } from "@/lib/utils/supabase-result";

/** Bucket privado das fotos de funcionários (criado na migration 150). */
export const EMPLOYEE_PHOTO_BUCKET = "employee-photos";
/** Limite de tamanho do arquivo aceito no upload. */
export const EMPLOYEE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
/** Formatos aceitos — validados pelo conteúdo real, não pelo MIME do browser. */
export const EMPLOYEE_PHOTO_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export type EmployeePhotoMime = (typeof EMPLOYEE_PHOTO_MIME_TYPES)[number];

/** Tempo de validade das URLs assinadas usadas na tela. */
const SIGNED_URL_TTL_SECONDS = 60 * 60;
const SIGNED_URL_BATCH_SIZE = 100;
const SIGNED_URL_BATCH_CONCURRENCY = 4;

const EMPLOYEE_PHOTO_EXTENSIONS: Record<EmployeePhotoMime, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

/**
 * Identifica o formato pela assinatura binária do arquivo.
 * O MIME declarado pelo navegador não é confiável (pode ser falsificado).
 */
export function detectEmployeePhotoMime(bytes: Uint8Array): EmployeePhotoMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    ascii(bytes, 0, 4) === "RIFF" &&
    ascii(bytes, 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export async function validateEmployeePhotoFile(
  file: File,
): Promise<{ mime: EmployeePhotoMime; extension: string }> {
  if (file.size === 0) throw new Error("Selecione uma foto para enviar.");
  if (file.size > EMPLOYEE_PHOTO_MAX_BYTES) {
    throw new Error("A foto deve ter no máximo 5 MB.");
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = detectEmployeePhotoMime(bytes);
  if (!mime) {
    throw new Error("Envie uma imagem JPEG, PNG ou WebP válida.");
  }
  return { mime, extension: EMPLOYEE_PHOTO_EXTENSIONS[mime] };
}

async function currentPhotoPath(
  client: SupabaseServer,
  employeeId: string,
): Promise<string | null> {
  const { data, error } = await client
    .from("employees")
    .select("photo_path")
    .eq("id", employeeId)
    .maybeSingle();

  assertOk(error, "Não foi possível carregar a foto atual do funcionário");
  return (data as { photo_path?: string | null } | null)?.photo_path ?? null;
}

/**
 * Envia a foto, grava o novo caminho e só então remove o arquivo anterior.
 * Se a gravação do caminho falhar, o objeto recém-enviado é descartado.
 */
export async function uploadEmployeePhoto(
  client: SupabaseServer,
  input: { employeeId: string; file: File },
): Promise<string> {
  const { mime, extension } = await validateEmployeePhotoFile(input.file);
  const previousPath = await currentPhotoPath(client, input.employeeId);
  const path = `${input.employeeId}/${randomUUID()}.${extension}`;

  const { error: uploadError } = await client.storage
    .from(EMPLOYEE_PHOTO_BUCKET)
    .upload(path, input.file, {
      contentType: mime,
      cacheControl: "3600",
      upsert: false,
    });

  if (uploadError) {
    throw new Error(`Não foi possível enviar a foto: ${uploadError.message}`);
  }

  const { error: updateError } = await client.rpc("set_employee_photo_path", {
    p_employee_id: input.employeeId,
    p_photo_path: path,
  });

  if (updateError) {
    // A foto nova não deve ficar órfã no bucket quando o vínculo falha.
    await client.storage.from(EMPLOYEE_PHOTO_BUCKET).remove([path]);
    throw new Error(`Não foi possível salvar a foto do funcionário: ${updateError.message}`);
  }

  if (previousPath && previousPath !== path) {
    const { error: removeError } = await client.storage
      .from(EMPLOYEE_PHOTO_BUCKET)
      .remove([previousPath]);
    if (removeError) {
      console.error(
        "[funcionarios] Não foi possível remover a foto anterior.",
        removeError.message,
      );
    }
  }

  return path;
}

/**
 * Limpa o caminho no banco e remove o objeto. A falha ao apagar o arquivo é
 * registrada, mas não desfaz a remoção lógica (a foto já não é exibida).
 */
export async function removeEmployeePhoto(
  client: SupabaseServer,
  employeeId: string,
): Promise<boolean> {
  const path = await currentPhotoPath(client, employeeId);
  if (!path) return false;

  const { error: updateError } = await client.rpc("set_employee_photo_path", {
    p_employee_id: employeeId,
    p_photo_path: null,
  });
  assertOk(updateError, "Não foi possível remover a foto do funcionário");

  const { error: removeError } = await client.storage
    .from(EMPLOYEE_PHOTO_BUCKET)
    .remove([path]);
  if (removeError) {
    console.error(
      "[funcionarios] Não foi possível remover o arquivo da foto.",
      removeError.message,
    );
  }

  return true;
}

/** Gera URLs assinadas em lote, evitando uma chamada ao Storage por linha. */
export async function getEmployeePhotoUrls(
  client: SupabaseServer,
  paths: readonly string[],
): Promise<Record<string, string>> {
  const uniquePaths = [...new Set(paths.filter((path) => path.length > 0))];
  if (uniquePaths.length === 0) return {};

  const urls: Record<string, string> = {};
  const batchesPerGroup = SIGNED_URL_BATCH_SIZE * SIGNED_URL_BATCH_CONCURRENCY;
  for (let offset = 0; offset < uniquePaths.length; offset += batchesPerGroup) {
    const group = uniquePaths.slice(offset, offset + batchesPerGroup);
    const results = await Promise.all(
      Array.from(
        { length: Math.ceil(group.length / SIGNED_URL_BATCH_SIZE) },
        (_, index) => {
          const batch = group.slice(
            index * SIGNED_URL_BATCH_SIZE,
            (index + 1) * SIGNED_URL_BATCH_SIZE,
          );
          return client.storage
            .from(EMPLOYEE_PHOTO_BUCKET)
            .createSignedUrls(batch, SIGNED_URL_TTL_SECONDS);
        },
      ),
    );

    for (const { data, error } of results) {
      if (error) throw new Error(`Não foi possível carregar as fotos: ${error.message}`);

      for (const item of data ?? []) {
        if (item.path && item.signedUrl) urls[item.path] = item.signedUrl;
      }
    }
  }
  return urls;
}

/** URL assinada de uma foto específica (tela de edição). */
export async function getEmployeePhotoUrl(
  client: SupabaseServer,
  path: string | null,
): Promise<string | null> {
  if (!path) return null;
  const urls = await getEmployeePhotoUrls(client, [path]);
  return urls[path] ?? null;
}
