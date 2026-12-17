import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  detectEmployeePhotoMime,
  getEmployeePhotoUrls,
  validateEmployeePhotoFile,
} from "@/lib/repositories/employee-photos.repository";
import type { SupabaseServer } from "@/lib/supabase/types";
import { saveEmployeeSchema } from "@/lib/validators/employee.schema";

describe("foto de funcionário", () => {
  it("reconhece JPEG, PNG e WebP pelas assinaturas dos arquivos", () => {
    expect(detectEmployeePhotoMime(new Uint8Array([0xff, 0xd8, 0xff, 0x00]))).toBe("image/jpeg");
    expect(
      detectEmployeePhotoMime(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ),
    ).toBe("image/png");
    expect(
      detectEmployeePhotoMime(
        new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
        ]),
      ),
    ).toBe("image/webp");
  });

  it("rejeita formatos não permitidos e assinaturas incompletas", () => {
    expect(detectEmployeePhotoMime(new Uint8Array([0x3c, 0x73, 0x76, 0x67]))).toBeNull();
    expect(detectEmployeePhotoMime(new Uint8Array([0xff, 0xd8]))).toBeNull();
  });

  it("valida o conteúdo real e o tamanho, sem confiar no MIME do navegador", async () => {
    const validJpeg = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
      "employee.jpg",
      { type: "application/octet-stream" },
    );
    await expect(validateEmployeePhotoFile(validJpeg)).resolves.toEqual({
      mime: "image/jpeg",
      extension: "jpg",
    });

    const fakeJpeg = new File(["not an image"], "fake.jpg", { type: "image/jpeg" });
    await expect(validateEmployeePhotoFile(fakeJpeg)).rejects.toThrow(
      "Envie uma imagem JPEG, PNG ou WebP válida.",
    );

    const oversized = new File(
      [new Uint8Array(5 * 1024 * 1024 + 1)],
      "large.png",
      { type: "image/png" },
    );
    await expect(validateEmployeePhotoFile(oversized)).rejects.toThrow(
      "A foto deve ter no máximo 5 MB.",
    );
  });

  it("gera URLs em lotes, remove caminhos repetidos e mantém o mapa por caminho", async () => {
    const createSignedUrls = vi.fn(async (paths: string[]) => ({
      data: paths.map((path) => ({ path, signedUrl: `signed:${path}` })),
      error: null,
    }));
    const client = {
      storage: {
        from: vi.fn(() => ({ createSignedUrls })),
      },
    } as unknown as SupabaseServer;
    const paths = [
      ...Array.from({ length: 205 }, (_, index) => `employee-${index}/photo.webp`),
      "employee-0/photo.webp",
      "",
    ];

    const urls = await getEmployeePhotoUrls(client, paths);

    expect(createSignedUrls).toHaveBeenCalledTimes(3);
    expect(createSignedUrls.mock.calls.map(([batch]) => batch.length)).toEqual([100, 100, 5]);
    expect(urls["employee-0/photo.webp"]).toBe("signed:employee-0/photo.webp");
    expect(Object.keys(urls)).toHaveLength(205);
  });

  it("mantém os dados da foto fora do schema de cadastro do funcionário", () => {
    const parsed = saveEmployeeSchema.parse({
      companyCode: "752",
      companyName: "SRS DESENVOLVIMENTO LTDA",
      name: "Funcionário de teste",
      phone: "(11) 99999-1234",
    });

    expect(parsed.phone).toBe("(11) 99999-1234");
    expect(parsed).not.toHaveProperty("photo");
    expect(parsed).not.toHaveProperty("photo_path");
  });
});
