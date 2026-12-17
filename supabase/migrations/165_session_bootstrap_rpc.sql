-- 165) Load the caller's own profile, effective access, and bootstrap flag in
-- one authenticated roundtrip. The only profile row returned is auth.uid().
begin;

create or replace function public.current_profile_session_bootstrap()
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'profile', to_jsonb(profile),
    'access', public.current_profile_access_context(),
    'systemHasAdmin',
      case
        when profile.account_type = 'INTERNAL'
          then public.current_system_has_admin()
        else true
      end
  )
    from public.profiles profile
   where profile.id = auth.uid();
$$;

revoke all on function public.current_profile_session_bootstrap() from public, anon;
grant execute on function public.current_profile_session_bootstrap() to authenticated;

commit;
