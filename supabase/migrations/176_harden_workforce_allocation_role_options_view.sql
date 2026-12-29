begin;

-- Reafirma explicitamente que a view roda no contexto do usuário consultante
-- (security_invoker), sem herdar privilégios/RLS do criador, e reaplica os
-- grants de leitura. A função interna continua sendo o único ponto com
-- SECURITY DEFINER, restrita por permissão e escopo de obra.
create or replace view public.workforce_allocation_role_options
  with (security_invoker = true)
as
  select options.id, options.work_id, options.subwork_id,
         options.name, options.level, options.active
    from public.workforce_allocation_role_options_for_current_profile() options;

alter view public.workforce_allocation_role_options
  set (security_invoker = true);

revoke all on public.workforce_allocation_role_options from public, anon;
grant select on public.workforce_allocation_role_options to authenticated;

commit;
