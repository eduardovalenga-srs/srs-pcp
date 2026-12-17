-- Keep the role-options view in the caller's security context. The narrowly
-- scoped function below preserves allocation-only access without exposing
-- salary or other role columns through the view.
create or replace function public.workforce_allocation_role_options_for_current_profile()
returns table (
  id uuid,
  work_id uuid,
  subwork_id uuid,
  name text,
  level text,
  active boolean
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select role.id, role.work_id, role.subwork_id, role.name, role.level, role.active
    from public.workforce_allocation_roles role
   where public.current_profile_has_permission('rh.allocations.view')
     and public.current_profile_can_access_workforce_work(role.work_id);
$$;

revoke all on function public.workforce_allocation_role_options_for_current_profile()
  from public, anon, authenticated;
grant execute on function public.workforce_allocation_role_options_for_current_profile()
  to authenticated;

create or replace view public.workforce_allocation_role_options
  with (security_invoker = true)
as
  select options.id, options.work_id, options.subwork_id,
         options.name, options.level, options.active
    from public.workforce_allocation_role_options_for_current_profile() options;

revoke all on public.workforce_allocation_role_options from public, anon;
grant select on public.workforce_allocation_role_options to authenticated;
