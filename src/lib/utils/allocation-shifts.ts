/** Nó mínimo necessário para listar os turnos já cadastrados. */
export type AllocationShiftNode = {
  node_type: string;
  parent_id: string | null;
  name: string;
  active: boolean;
};

/**
 * Nomes de turnos já cadastrados, únicos e ordenados, para reaproveitamento
 * no cadastro de um novo turno (evita a digitação livre e as sugestões do
 * navegador).
 *
 * Turnos do próprio destino (`parentId`) ficam de fora: o índice único do
 * banco impede repetir o mesmo nome dentro do mesmo nível.
 */
export function listAllocationShiftNames(
  nodes: readonly AllocationShiftNode[],
  parentId: string | null = null,
): string[] {
  const names = new Map<string, string>();
  for (const node of nodes) {
    if (node.node_type !== "SHIFT" || !node.active) continue;
    if (parentId && node.parent_id === parentId) continue;
    const name = node.name.trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase("pt-BR");
    if (!names.has(key)) names.set(key, name);
  }
  return [...names.values()].sort((left, right) => left.localeCompare(right, "pt-BR"));
}
