-- =============================================================
-- 115_external_payroll_client_brand_match.sql
-- Corrige o escopo externo quando o nó de cliente na árvore tem um
-- sufixo de local, por exemplo "Brafer - Araucária".
--
-- A 114 comparava o nome COMPLETO do cliente com o campo
-- `registered_client`. Assim, "Brafer - Araucária" não casava com
-- "BRAFER EXPEDIÇÃO" nem com "GERAL/BRAFER".
--
-- Regra nova: além do nome completo, compara também a marca do
-- cliente, isto é, o trecho antes do primeiro separador
-- (-, –, —, /, |, , ou ;). Para "Brafer - Araucária" a marca é
-- "Brafer", que passa a casar com qualquer texto que a contenha.
-- Nomes sem separador (ex.: "Cliente B") continuam exigindo a
-- correspondência pelo nome completo.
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
                 cross join lateral (
                   select
                     public.normalize_client_reference(client.name) as full_name,
                     public.normalize_client_reference(
                       regexp_replace(
                         client.name,
                         '[[:space:]]*[-–—/|,;][[:space:]]*.*$',
                         ''
                       )
                     ) as brand_name
                 ) client_ref
                where access.profile_id = auth.uid()
                  and employee.registered_client is not null
                  and (
                    (
                      client_ref.full_name <> ''
                      and position(
                        client_ref.full_name
                        in public.normalize_client_reference(employee.registered_client)
                      ) > 0
                    )
                    or (
                      length(client_ref.brand_name) >= 3
                      and position(
                        client_ref.brand_name
                        in public.normalize_client_reference(employee.registered_client)
                      ) > 0
                    )
                  )
             )
           )
         )
       )
  );
$$;

revoke all on function public.current_profile_can_view_employee(uuid) from public, anon;
grant execute on function public.current_profile_can_view_employee(uuid) to authenticated;

commit;
