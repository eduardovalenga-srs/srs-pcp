create or replace function public.set_workforce_allocation_position_name()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.node_type = 'POSITION' and new.workforce_role_id is not null then
    select role.name
      into new.name
      from public.workforce_allocation_roles role
     where role.id = new.workforce_role_id;
  end if;

  return new;
end;
$$;

drop trigger if exists workforce_allocation_nodes_position_name
  on public.workforce_allocation_nodes;
create trigger workforce_allocation_nodes_position_name
  before insert or update on public.workforce_allocation_nodes
  for each row execute function public.set_workforce_allocation_position_name();
