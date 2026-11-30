-- =============================================================
-- 114_external_payroll_client_partial_match.sql
-- Amplia o escopo de leitura de funcionários por cliente cadastrado
-- (`registered_client`) para aceitar o nome do cliente em QUALQUER
-- parte do texto, sem diferenciar caixa, acentos ou espaços.
--
-- Exemplo: um usuário externo vinculado ao cliente "Brafer" passa a
-- enxergar funcionários com registered_client:
--   * "GERAL/BRAFER"       (já visível pela igualdade exata da 106)
--   * "BRAFER EXPEDIÇÃO"
--   * "Brafer Fábrica"
--   * "OUTRO BRAFER"       (o nome aparece no meio do texto)
--
-- A alocação na árvore continua valendo de forma independente, e
-- funcionários de outros clientes seguem ocultos.
-- =============================================================
begin;

create or replace function public.current_profile_can_view_employee(p_employee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.employees employee
     where employee.id = p_employee_id
       and (
         (
           not public.current_profile_is_external()
           and (
             public.is_admin()
             or public.current_profile_company_allowed(employee.company_code)
           )
         )
         or (
           public.current_profile_is_external()
           and (
             (
               employee.allocation_position_id is not null
               and public.current_profile_can_access_node(employee.allocation_position_id)
             )
             or exists (
               select 1
                 from public.profile_client_access access
                 join public.employee_allocation_nodes client
                   on client.id = access.client_node_id
                  and client.node_type = 'CLIENT'
                  and client.parent_id is null
                where access.profile_id = auth.uid()
                  and employee.registered_client is not null
                  and public.normalize_client_reference(client.name) <> ''
                  and position(
                    public.normalize_client_reference(client.name)
                    in public.normalize_client_reference(employee.registered_client)
                  ) > 0
             )
           )
         )
       )
  );
$$;

revoke all on function public.current_profile_can_view_employee(uuid) from public, anon;
grant execute on function public.current_profile_can_view_employee(uuid) to authenticated;

commit;
