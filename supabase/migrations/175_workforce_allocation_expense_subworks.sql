begin;

-- =============================================================
-- 175_workforce_allocation_expense_subworks.sql
-- A aplicação das despesas de rateio passa a ser vinculada a
-- sub-obras da Estrutura Atual. A tabela legada por obra é
-- mantida temporariamente em espelho para rollback e para
-- despesas antigas de obras que ainda não possuem sub-obras.
-- =============================================================

create table if not exists public.workforce_allocation_expense_subworks (
  expense_id uuid not null
    references public.workforce_allocation_expenses(id) on delete cascade,
  subwork_id uuid not null
    references public.workforce_allocation_subworks(id) on delete restrict,
  primary key (expense_id, subwork_id)
);

create index if not exists idx_workforce_allocation_expense_subworks_subwork
  on public.workforce_allocation_expense_subworks (subwork_id);

-- Migra cada vínculo por obra para todas as sub-obras atuais daquela obra,
-- inclusive inativas, para preservar o histórico. A situação ativa continua
-- sendo considerada pelo cálculo da DRE.
insert into public.workforce_allocation_expense_subworks (expense_id, subwork_id)
select link.expense_id, subwork.id
  from public.workforce_allocation_expense_works link
  join public.workforce_allocation_subworks subwork
    on subwork.work_id = link.work_id
on conflict (expense_id, subwork_id) do nothing;

-- Consulta de acompanhamento da migração: vínculos antigos de obras que não
-- possuem nenhuma sub-obra e, por isso, ficaram sem correspondência nova.
create or replace view public.workforce_allocation_expense_unmapped_work_links
with (security_invoker = true) as
select link.expense_id, link.work_id, work.name as work_name
  from public.workforce_allocation_expense_works link
  join public.workforce_allocation_works work on work.id = link.work_id
 where not exists (
   select 1
     from public.workforce_allocation_subworks subwork
    where subwork.work_id = link.work_id
 );

revoke all on public.workforce_allocation_expense_unmapped_work_links
  from public, anon, authenticated;
grant select on public.workforce_allocation_expense_unmapped_work_links
  to service_role;

comment on table public.workforce_allocation_expense_works is
  'Legado da migration 174. Mantido em espelho pelas funções de gravação para rollback; usar workforce_allocation_expense_subworks.';
comment on table public.workforce_allocation_expense_subworks is
  'Sub-obras às quais uma despesa de rateio é aplicada.';
comment on view public.workforce_allocation_expense_unmapped_work_links is
  'Vínculos legados por obra sem sub-obra correspondente após a migration 175.';

create or replace function public.current_profile_can_access_workforce_subwork(
  p_subwork_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.workforce_allocation_subworks subwork
     where subwork.id = p_subwork_id
       and public.current_profile_can_access_workforce_work(subwork.work_id)
  );
$$;

revoke all on function public.current_profile_can_access_workforce_subwork(uuid)
  from public, anon;
grant execute on function public.current_profile_can_access_workforce_subwork(uuid)
  to authenticated;

create or replace function public.current_profile_can_access_workforce_expense(
  p_expense_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.workforce_allocation_expense_subworks link
      join public.workforce_allocation_subworks subwork
        on subwork.id = link.subwork_id
     where link.expense_id = p_expense_id
       and public.current_profile_can_access_workforce_work(subwork.work_id)
  )
  or exists (
    -- Compatibilidade com despesas legadas cuja obra ainda não possui sub-obra.
    select 1
      from public.workforce_allocation_expense_works legacy
     where legacy.expense_id = p_expense_id
       and public.current_profile_can_access_workforce_work(legacy.work_id)
  );
$$;

revoke all on function public.current_profile_can_access_workforce_expense(uuid)
  from public, anon;
grant execute on function public.current_profile_can_access_workforce_expense(uuid)
  to authenticated;

alter table public.workforce_allocation_expense_subworks enable row level security;

revoke all on public.workforce_allocation_expense_subworks
  from public, anon, authenticated;
grant select on public.workforce_allocation_expense_subworks
  to authenticated;

drop policy if exists workforce_allocation_expense_subworks_select
  on public.workforce_allocation_expense_subworks;
create policy workforce_allocation_expense_subworks_select
  on public.workforce_allocation_expense_subworks
  for select to authenticated using (
    public.current_profile_can_view_workforce_expenses()
    and public.current_profile_can_access_workforce_subwork(subwork_id)
  );

-- A função antiga recebia p_work_ids. Como o nome do parâmetro de entrada faz
-- parte da definição, é removida e recriada com p_subwork_ids; os grants são
-- reaplicados logo abaixo.
drop function if exists public.save_workforce_allocation_expense(
  uuid, text, text, text, numeric, boolean, uuid[], uuid[], date, date, boolean
);

create or replace function public.save_workforce_allocation_expense(
  p_id uuid,
  p_name text,
  p_description text,
  p_value_type text,
  p_value numeric,
  p_all_roles boolean,
  p_subwork_ids uuid[],
  p_role_ids uuid[],
  p_valid_from date,
  p_valid_to date,
  p_active boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_requested_subworks uuid[];
  v_requested_roles uuid[];
  v_requested_count integer;
  v_found_count integer;
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.despesas.manage')
     or not public.current_profile_has_permission('rh.despesas.view') then
    raise exception 'Sem permissão para gerenciar despesas de rateio.';
  end if;
  if p_name is null or btrim(p_name) = '' then
    raise exception 'Informe a conta contábil.';
  end if;
  if char_length(btrim(p_name)) > 120 then
    raise exception 'A conta contábil deve ter no máximo 120 caracteres.';
  end if;
  if p_description is not null and char_length(p_description) > 2000 then
    raise exception 'A despesa deve ter no máximo 2000 caracteres.';
  end if;
  if p_value_type not in ('FIXO', 'PERCENTUAL') then
    raise exception 'Tipo de rateio inválido.';
  end if;
  if p_value is null or p_value < 0 then
    raise exception 'Informe um valor maior ou igual a zero.';
  end if;
  if p_value_type = 'PERCENTUAL' and p_value > 100 then
    raise exception 'O percentual deve ser no máximo 100.';
  end if;
  if p_valid_from is null then
    raise exception 'Informe a data inicial de vigência.';
  end if;
  if p_valid_to is not null and p_valid_to < p_valid_from then
    raise exception 'A data final não pode ser anterior à inicial.';
  end if;

  select coalesce(array_agg(distinct requested_id), '{}'::uuid[])
    into v_requested_subworks
    from unnest(coalesce(p_subwork_ids, '{}'::uuid[])) as requested_id;
  if cardinality(v_requested_subworks) = 0 then
    raise exception 'Selecione pelo menos uma sub-obra.';
  end if;
  if exists (
    select 1
      from unnest(v_requested_subworks) as requested_id
     where not exists (
       select 1
         from public.workforce_allocation_subworks subwork
         join public.workforce_allocation_works work on work.id = subwork.work_id
        where subwork.id = requested_id
          and public.current_profile_can_access_workforce_work(subwork.work_id)
          and (
            (subwork.active and work.active)
            or (
              p_id is not null
              and exists (
                select 1
                  from public.workforce_allocation_expense_subworks current_link
                 where current_link.expense_id = p_id
                   and current_link.subwork_id = subwork.id
              )
            )
          )
     )
  ) then
    raise exception 'Uma ou mais sub-obras não foram encontradas ou estão fora do seu escopo.';
  end if;

  select coalesce(array_agg(distinct requested_id), '{}'::uuid[])
    into v_requested_roles
    from unnest(coalesce(p_role_ids, '{}'::uuid[])) as requested_id;

  if coalesce(p_all_roles, false) then
    if cardinality(v_requested_roles) > 0 then
      raise exception 'Todos os cargos não deve receber cargos específicos.';
    end if;
  else
    if cardinality(v_requested_roles) = 0 then
      raise exception 'Selecione pelo menos um cargo ou marque todos os cargos.';
    end if;
    select count(*)
      into v_requested_count
      from unnest(v_requested_roles) as requested_id;
    select count(*)
      into v_found_count
      from public.workforce_allocation_roles role
     where role.id = any(v_requested_roles)
       and public.current_profile_can_access_workforce_work(role.work_id)
       and exists (
         select 1
           from public.workforce_allocation_subworks subwork
          where subwork.id = any(v_requested_subworks)
            and subwork.work_id = role.work_id
            and (role.subwork_id is null or role.subwork_id = subwork.id)
       );
    if v_found_count <> v_requested_count then
      raise exception 'Um ou mais cargos não pertencem às sub-obras selecionadas.';
    end if;
  end if;

  if p_id is not null then
    select expense.id
      into v_id
      from public.workforce_allocation_expenses expense
     where expense.id = p_id
     for update;
    if v_id is null then
      raise exception 'Despesa não encontrada.';
    end if;
    if not public.current_profile_can_access_workforce_expense(v_id) then
      raise exception 'A despesa está fora do seu escopo de acesso.';
    end if;
    update public.workforce_allocation_expenses
       set name = btrim(p_name),
           description = nullif(btrim(coalesce(p_description, '')), ''),
           value_type = p_value_type,
           value = p_value,
           all_roles = coalesce(p_all_roles, false),
           valid_from = p_valid_from,
           valid_to = p_valid_to,
           active = coalesce(p_active, true),
           updated_by = auth.uid()
     where id = v_id;
  else
    insert into public.workforce_allocation_expenses (
      name, description, value_type, value, all_roles,
      valid_from, valid_to, active, created_by, updated_by
    ) values (
      btrim(p_name),
      nullif(btrim(coalesce(p_description, '')), ''),
      p_value_type,
      p_value,
      coalesce(p_all_roles, false),
      p_valid_from,
      p_valid_to,
      coalesce(p_active, true),
      auth.uid(),
      auth.uid()
    )
    returning id into v_id;
  end if;

  delete from public.workforce_allocation_expense_subworks where expense_id = v_id;
  insert into public.workforce_allocation_expense_subworks (expense_id, subwork_id)
  select v_id, requested_id from unnest(v_requested_subworks) as requested_id;

  -- Espelho legado: obras derivadas das sub-obras selecionadas.
  delete from public.workforce_allocation_expense_works where expense_id = v_id;
  insert into public.workforce_allocation_expense_works (expense_id, work_id)
  select distinct v_id, subwork.work_id
    from public.workforce_allocation_subworks subwork
   where subwork.id = any(v_requested_subworks);

  delete from public.workforce_allocation_expense_roles where expense_id = v_id;
  if not coalesce(p_all_roles, false) then
    insert into public.workforce_allocation_expense_roles (expense_id, role_id)
    select v_id, requested_id from unnest(v_requested_roles) as requested_id;
  end if;

  return v_id;
end;
$$;

revoke all on function public.save_workforce_allocation_expense(
  uuid, text, text, text, numeric, boolean, uuid[], uuid[], date, date, boolean
) from public, anon;
grant execute on function public.save_workforce_allocation_expense(
  uuid, text, text, text, numeric, boolean, uuid[], uuid[], date, date, boolean
) to authenticated;

commit;
