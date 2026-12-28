begin;

create table if not exists public.workforce_allocation_role_subwork_salaries (
  role_id uuid not null references public.workforce_allocation_roles(id) on delete cascade,
  work_id uuid not null references public.workforce_allocation_works(id) on delete restrict,
  subwork_id uuid not null references public.workforce_allocation_subworks(id) on delete cascade,
  base_salary numeric(17, 5) not null check (base_salary >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  primary key (role_id, subwork_id)
);

create index if not exists idx_workforce_role_subwork_salaries_scope
  on public.workforce_allocation_role_subwork_salaries (work_id, subwork_id);

drop trigger if exists workforce_role_subwork_salaries_set_updated_at
  on public.workforce_allocation_role_subwork_salaries;
create trigger workforce_role_subwork_salaries_set_updated_at
  before update on public.workforce_allocation_role_subwork_salaries
  for each row execute function public.set_updated_at();

alter table public.workforce_allocation_role_subwork_salaries enable row level security;
revoke all on public.workforce_allocation_role_subwork_salaries
  from public, anon, authenticated;
grant select on public.workforce_allocation_role_subwork_salaries to authenticated;

create policy workforce_role_subwork_salaries_select
  on public.workforce_allocation_role_subwork_salaries
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.cargos.view')
      or public.current_profile_has_permission('gerencial.dre_costs.view')
    )
    and public.current_profile_can_access_workforce_work(work_id)
  );

create or replace function public.save_workforce_role_subwork_salary(
  p_role_id uuid,
  p_subwork_id uuid,
  p_base_salary numeric
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.workforce_allocation_roles%rowtype;
  v_work_id uuid;
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.cargos.manage') then
    raise exception 'Sem permissão para alterar salários por sub-obra.';
  end if;
  if p_role_id is null or p_subwork_id is null then
    raise exception 'Selecione um nível e uma sub-obra.';
  end if;
  if p_base_salary is not null and p_base_salary < 0 then
    raise exception 'O salário da sub-obra não pode ser negativo.';
  end if;

  select * into v_role
    from public.workforce_allocation_roles
   where id = p_role_id;
  if not found then
    raise exception 'Nível salarial não encontrado.';
  end if;
  if not public.current_profile_can_access_workforce_work(v_role.work_id) then
    raise exception 'A obra está fora do seu escopo de acesso.';
  end if;

  select subwork.work_id
    into v_work_id
    from public.workforce_allocation_subworks subwork
   where subwork.id = p_subwork_id
     and subwork.work_id = v_role.work_id
     and subwork.active;
  if v_work_id is null then
    raise exception 'Selecione uma sub-obra ativa da mesma obra do cargo.';
  end if;
  if v_role.subwork_id is not null and v_role.subwork_id <> p_subwork_id then
    raise exception 'O cargo está vinculado a outra sub-obra.';
  end if;

  if p_base_salary is null then
    delete from public.workforce_allocation_role_subwork_salaries
     where role_id = p_role_id and subwork_id = p_subwork_id;
  else
    insert into public.workforce_allocation_role_subwork_salaries (
      role_id, work_id, subwork_id, base_salary, created_by, updated_by
    ) values (
      p_role_id, v_role.work_id, p_subwork_id, p_base_salary, auth.uid(), auth.uid()
    )
    on conflict (role_id, subwork_id) do update
      set base_salary = excluded.base_salary,
          updated_by = excluded.updated_by;
  end if;
end;
$$;

revoke all on function public.save_workforce_role_subwork_salary(uuid, uuid, numeric)
  from public, anon;
grant execute on function public.save_workforce_role_subwork_salary(uuid, uuid, numeric)
  to authenticated;

commit;
