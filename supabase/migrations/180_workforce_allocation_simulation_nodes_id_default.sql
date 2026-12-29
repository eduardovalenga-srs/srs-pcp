-- Novos nós criados na simulação precisam de IDs próprios. Nós copiados da
-- estrutura oficial continuam preservando os IDs de origem explicitamente.
begin;

alter table public.workforce_allocation_simulation_nodes
  alter column id set default gen_random_uuid();

commit;
