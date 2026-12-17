import { describe, expect, it } from "vitest";

import type { WorkforceAllocationNodeRow } from "@/lib/types/database";
import { isWorkforceNodePathActive } from "@/lib/types/recruitment";

function node(
  id: string,
  nodeType: WorkforceAllocationNodeRow["node_type"],
  parentId: string | null,
  active = true,
): WorkforceAllocationNodeRow {
  return {
    id,
    node_type: nodeType,
    parent_id: parentId,
    work_id: "work",
    subwork_id: "subwork",
    name: id,
    leader: null,
    supervisor: null,
    workforce_role_id: null,
    active,
    sort_order: 0,
    created_at: "",
    updated_at: "",
    created_by: null,
    updated_by: null,
  };
}

describe("caminho de posição da Estrutura Atual para recrutamento", () => {
  it("aceita uma posição quando todos os níveis atuais estão ativos", () => {
    const nodes = [
      node("area", "AREA", null),
      node("shift", "SHIFT", "area"),
      node("center", "WORK_CENTER", "shift"),
      node("position", "POSITION", "center"),
    ];
    const byId = new Map(nodes.map((row) => [row.id, row]));

    expect(isWorkforceNodePathActive(nodes[3]!, byId)).toBe(true);
  });

  it("rejeita posições sob qualquer nível inativo ou ausente", () => {
    const inactivePath = [
      node("area", "AREA", null, false),
      node("shift", "SHIFT", "area"),
      node("center", "WORK_CENTER", "shift"),
      node("position", "POSITION", "center"),
    ];
    const inactiveById = new Map(inactivePath.map((row) => [row.id, row]));
    expect(isWorkforceNodePathActive(inactivePath[3]!, inactiveById)).toBe(false);

    const missingParent = node("position", "POSITION", "missing");
    expect(isWorkforceNodePathActive(missingParent, new Map([[missingParent.id, missingParent]]))).toBe(false);
  });
});
