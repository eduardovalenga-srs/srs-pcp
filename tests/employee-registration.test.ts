import { describe, expect, it, vi } from "vitest";

import { saveEmployee } from "@/lib/repositories/employees.repository";
import type { SupabaseServer } from "@/lib/supabase/types";
import { saveEmployeeSchema } from "@/lib/validators/employee.schema";

function fakeInsertClient(
  results: { data: unknown; error: { code?: string; message: string } | null }[],
) {
  const payloads: Record<string, unknown>[] = [];
  let resultIndex = 0;
  const insert = vi.fn(async (payload: Record<string, unknown>) => {
    payloads.push(payload);
    return results[resultIndex++] ?? { data: null, error: null };
  });
  const client = {
    from: vi.fn(() => ({ insert })),
  } as unknown as SupabaseServer;

  return { client, payloads, insert };
}

const employeeInput = saveEmployeeSchema.parse({
  companyCode: "752",
  companyName: "SRS DESENVOLVIMENTO LTDA",
  name: "Funcionário de teste",
});

describe("matrícula automática de funcionários", () => {
  it("gera outra matrícula e tenta novamente somente em colisão de matrícula", async () => {
    const { client, payloads } = fakeInsertClient([
      {
        data: null,
        error: {
          code: "23505",
          message: "duplicate key violates employees_company_registration_unique",
        },
      },
      {
        data: null,
        error: null,
      },
    ]);

    await saveEmployee(client, employeeInput, "user-id");

    expect(payloads).toHaveLength(2);
    expect(payloads[0]?.registration).toMatch(/^SIS-[A-F0-9]{32}$/);
    expect(payloads[1]?.registration).toMatch(/^SIS-[A-F0-9]{32}$/);
    expect(payloads[0]?.registration).not.toBe(payloads[1]?.registration);
    expect(payloads[0]?.id).toBeTruthy();
    expect(payloads[1]?.id).toBeTruthy();
  });

  it("não repete a inserção quando o banco recusa por RLS", async () => {
    const { client, payloads } = fakeInsertClient([
      {
        data: null,
        error: {
          code: "42501",
          message: 'new row violates row-level security policy for table "employees"',
        },
      },
    ]);

    await expect(saveEmployee(client, employeeInput, "user-id")).rejects.toThrow(
      /row-level security policy/i,
    );
    expect(payloads).toHaveLength(1);
  });
});
