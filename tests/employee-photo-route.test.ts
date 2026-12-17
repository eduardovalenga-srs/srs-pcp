import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  getSessionUserMock,
  hasPermissionMock,
  isExternalAccessMock,
  getEmployeeByIdMock,
  createClientMock,
  uploadEmployeePhotoMock,
  removeEmployeePhotoMock,
  revalidatePathMock,
  createSignedUrlMock,
} = vi.hoisted(() => ({
  getSessionUserMock: vi.fn(),
  hasPermissionMock: vi.fn(),
  isExternalAccessMock: vi.fn(),
  getEmployeeByIdMock: vi.fn(),
  createClientMock: vi.fn(),
  uploadEmployeePhotoMock: vi.fn(),
  removeEmployeePhotoMock: vi.fn(),
  revalidatePathMock: vi.fn(),
  createSignedUrlMock: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: getSessionUserMock }));
vi.mock("@/lib/auth/access", () => ({
  hasPermission: hasPermissionMock,
  isExternalAccess: isExternalAccessMock,
}));
vi.mock("@/lib/repositories/employees.repository", () => ({
  getEmployeeById: getEmployeeByIdMock,
}));
vi.mock("@/lib/repositories/employee-photos.repository", () => ({
  EMPLOYEE_PHOTO_BUCKET: "employee-photos",
  EMPLOYEE_PHOTO_MAX_BYTES: 5 * 1024 * 1024,
  uploadEmployeePhoto: uploadEmployeePhotoMock,
  removeEmployeePhoto: removeEmployeePhotoMock,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));

const { DELETE, GET, POST } = await import("@/app/api/rh/funcionarios/[id]/foto/route");

const employeeId = "8d1dce74-9b67-4c79-8fb2-948d943f47a1";
const employee = {
  id: employeeId,
  created_by: "employee-creator",
  photo_path: `${employeeId}/photo.jpg`,
};

function request(
  method: string,
  body?: BodyInit,
  options: { origin?: string } = {},
): Request {
  return new Request(`https://app.example.test/api/rh/funcionarios/${employeeId}/foto`, {
    method,
    body,
    headers: {
      ...(options.origin === undefined ? { origin: "https://app.example.test" } : { origin: options.origin }),
    },
  });
}

const context = { params: Promise.resolve({ id: employeeId }) };

beforeEach(() => {
  getSessionUserMock.mockReset().mockResolvedValue({
    id: "editor-1",
    access: { permissions: ["rh.employees.view", "rh.employees.edit"] },
  });
  hasPermissionMock.mockReset().mockImplementation(
    (access: { permissions: string[] }, permission: string) =>
      access.permissions.includes(permission),
  );
  isExternalAccessMock.mockReset().mockReturnValue(false);
  getEmployeeByIdMock.mockReset().mockResolvedValue(employee);
  createClientMock.mockReset().mockResolvedValue({
    storage: {
      from: vi.fn(() => ({
        createSignedUrl: createSignedUrlMock,
      })),
    },
  });
  createSignedUrlMock.mockReset().mockResolvedValue({
    data: { signedUrl: "https://storage.example.test/signed-photo" },
    error: null,
  });
  uploadEmployeePhotoMock.mockReset().mockResolvedValue(`${employeeId}/photo.jpg`);
  removeEmployeePhotoMock.mockReset().mockResolvedValue(true);
  revalidatePathMock.mockReset();
});

describe("API de foto de funcionário", () => {
  it("rejeita origem não correspondente", async () => {
    const formData = new FormData();
    formData.set("photo", new File(["photo"], "photo.jpg", { type: "image/jpeg" }));

    const response = await POST(request("POST", formData, { origin: "https://attacker.test" }), context);

    expect(response.status).toBe(403);
    expect(uploadEmployeePhotoMock).not.toHaveBeenCalled();
  });

  it("exige login e permissão de visualização", async () => {
    getSessionUserMock.mockResolvedValueOnce(null);
    const missingSession = await POST(request("POST", new FormData()), context);
    expect(missingSession.status).toBe(401);

    getSessionUserMock.mockResolvedValueOnce({
      id: "viewer",
      access: { permissions: [] },
    });
    const noPermission = await POST(request("POST", new FormData()), context);
    expect(noPermission.status).toBe(403);
    expect(uploadEmployeePhotoMock).not.toHaveBeenCalled();
  });

  it("permite ao funcionário criador anexar foto com permissão de cadastro", async () => {
    getSessionUserMock.mockResolvedValueOnce({
      id: "employee-creator",
      access: { permissions: ["rh.employees.view", "rh.employees.create"] },
    });

    const formData = new FormData();
    formData.set("photo", new File(["photo"], "photo.jpg", { type: "image/jpeg" }));
    const response = await POST(request("POST", formData), context);

    expect(response.status).toBe(200);
    expect(uploadEmployeePhotoMock).toHaveBeenCalledWith(
      expect.objectContaining({ storage: expect.any(Object) }),
      expect.objectContaining({ employeeId, file: expect.any(File) }),
    );
    expect(revalidatePathMock).toHaveBeenCalledWith("/rh/funcionarios");
  });

  it("não permite usar somente a permissão de cadastro para alterar foto alheia", async () => {
    getSessionUserMock.mockResolvedValueOnce({
      id: "different-creator",
      access: { permissions: ["rh.employees.view", "rh.employees.create"] },
    });

    const formData = new FormData();
    formData.set("photo", new File(["photo"], "photo.jpg", { type: "image/jpeg" }));
    const response = await POST(request("POST", formData), context);

    expect(response.status).toBe(403);
    expect(uploadEmployeePhotoMock).not.toHaveBeenCalled();
  });

  it("exige um arquivo para upload e suporta remoção autenticada", async () => {
    const missingFile = await POST(request("POST", new FormData()), context);
    expect(missingFile.status).toBe(400);

    const deleteResponse = await DELETE(request("DELETE"), context);
    expect(deleteResponse.status).toBe(200);
    expect(removeEmployeePhotoMock).toHaveBeenCalledWith(
      expect.objectContaining({ storage: expect.any(Object) }),
      employeeId,
    );
  });

  it("assina a foto somente quando a miniatura visível solicita a rota", async () => {
    const response = await GET(request("GET"), context);

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://storage.example.test/signed-photo");
    expect(createSignedUrlMock).toHaveBeenCalledWith(`${employeeId}/photo.jpg`, 15 * 60);
  });

  it("não assina caminhos de foto que não pertencem ao funcionário", async () => {
    getEmployeeByIdMock.mockResolvedValueOnce({
      ...employee,
      photo_path: "outro-funcionario/photo.jpg",
    });

    const response = await GET(request("GET"), context);

    expect(response.status).toBe(404);
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });
});
