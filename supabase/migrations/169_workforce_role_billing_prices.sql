begin;

-- =============================================================
-- 169_workforce_role_billing_prices.sql
-- Preço de faturamento por hora da Estrutura Atual.
--
-- O preço pertence ao cargo lógico (todos os níveis compartilham o mesmo
-- valor) e a uma sub-obra da mesma obra, com vigência própria. Ele é
-- independente do salário-base e dos custos internos usados na DRE.
-- =============================================================

create table if not exists public.workforce_allocation_role_billing_prices (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references public.workforce_allocation_works(id) on delete restrict,
  role_id uuid not null references public.workforce_allocation_roles(id) on delete cascade,
  subwork_id uuid not null references public.workforce_allocation_subworks(id) on delete restrict,
  hourly_rate numeric(14, 2) not null,
  valid_from date not null default current_date,
  valid_to date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_allocation_role_billing_prices_rate_non_negative
    check (hourly_rate >= 0),
  constraint workforce_allocation_role_billing_prices_validity
    check (valid_to is null or valid_to >= valid_from)
);

create unique index if not exists workforce_allocation_role_billing_prices_period_key
  on public.workforce_allocation_role_billing_prices (role_id, subwork_id, valid_from);
create index if not exists idx_workforce_allocation_role_billing_prices_scope
  on public.workforce_allocation_role_billing_prices (work_id, subwork_id, valid_from desc);
create index if not exists idx_workforce_allocation_role_billing_prices_role
  on public.workforce_allocation_role_billing_prices (role_id, active);

drop trigger if exists workforce_allocation_role_billing_prices_set_updated_at
  on public.workforce_allocation_role_billing_prices;
create trigger workforce_allocation_role_billing_prices_set_updated_at
  before update on public.workforce_allocation_role_billing_prices
  for each row execute function public.set_updated_at();

create or replace function public.validate_workforce_allocation_role_billing_price()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.workforce_allocation_roles%rowtype;
begin
  if new.hourly_rate is null or new.hourly_rate < 0 then
    raise exception 'O valor por hora deve ser maior ou igual a zero.';
  end if;
  if new.valid_to is not null and new.valid_to < new.valid_from then
    raise exception 'A data final não pode ser anterior à inicial.';
  end if;

  select * into v_role
    from public.workforce_allocation_roles
   where id = new.role_id;
  if not found then
    raise exception 'Cargo não encontrado.';
  end if;
  new.work_id := v_role.work_id;

  if not exists (
    select 1
      from public.workforce_allocation_subworks
     where id = new.subwork_id
       and work_id = v_role.work_id
  ) then
    raise exception 'A sub-obra deve pertencer à mesma obra do cargo.';
  end if;

  if v_role.subwork_id is not null and v_role.subwork_id <> new.subwork_id then
    raise exception 'O cargo está vinculado a outra sub-obra.';
  end if;

  return new;
end;
$$;

drop trigger if exists workforce_allocation_role_billing_prices_validate
  on public.workforce_allocation_role_billing_prices;
create trigger workforce_allocation_role_billing_prices_validate
  before insert or update on public.workforce_allocation_role_billing_prices
  for each row execute function public.validate_workforce_allocation_role_billing_price();

-- Mantém o preço no cargo lógico quando um nível deixa de existir. Se o
-- cargo inteiro for excluído, a última linha restante apaga o preço.
create or replace function public.reassign_workforce_role_billing_prices_on_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_replacement uuid;
begin
  select role.id
    into v_replacement
    from public.workforce_allocation_roles role
   where role.work_id = old.work_id
     and role.id <> old.id
     and public.normalize_workforce_salary_role_name(role.name) =
         public.normalize_workforce_salary_role_name(old.name)
   order by
     case upper(btrim(role.level))
       when 'I-A' then 0
       when 'I' then 1
       else 2
     end,
     role.level,
     role.id
   limit 1;

  if v_replacement is not null then
    -- Evita conflito caso exista mais de uma linha no mesmo período.
    delete from public.workforce_allocation_role_billing_prices current_price
     where current_price.role_id = old.id
       and exists (
         select 1
           from public.workforce_allocation_role_billing_prices replacement_price
          where replacement_price.role_id = v_replacement
            and replacement_price.subwork_id = current_price.subwork_id
            and replacement_price.valid_from = current_price.valid_from
       );
    update public.workforce_allocation_role_billing_prices
       set role_id = v_replacement
     where role_id = old.id;
  else
    delete from public.workforce_allocation_role_billing_prices
     where role_id = old.id;
  end if;

  return old;
end;
$$;

drop trigger if exists workforce_allocation_roles_billing_prices_cleanup
  on public.workforce_allocation_roles;
create trigger workforce_allocation_roles_billing_prices_cleanup
  before delete on public.workforce_allocation_roles
  for each row execute function public.reassign_workforce_role_billing_prices_on_delete();

alter table public.workforce_allocation_role_billing_prices enable row level security;

revoke all on public.workforce_allocation_role_billing_prices
  from public, anon, authenticated;
grant select on public.workforce_allocation_role_billing_prices to authenticated;

drop policy if exists workforce_allocation_role_billing_prices_select
  on public.workforce_allocation_role_billing_prices;
create policy workforce_allocation_role_billing_prices_select
  on public.workforce_allocation_role_billing_prices
  for select to authenticated using (
    (
      (select public.current_profile_has_permission('rh.cargos.view'))
      or (
        not (select public.current_profile_is_external())
        and (
          (select public.current_profile_has_permission('gerencial.dre.view'))
          or (select public.current_profile_has_permission('gerencial.dre_costs.view'))
        )
      )
    )
    and (
      (select public.current_profile_workforce_scope_all())
      or work_id in (select unnest((select public.current_profile_workforce_work_ids())))
    )
  );

-- A gravação ocorre somente por estas funções, que resolvem o cargo lógico
-- e impedem períodos ativos sobrepostos para o mesmo cargo e sub-obra.
create or replace function public.save_workforce_allocation_role_billing_price(
  p_id uuid,
  p_role_ids uuid[],
  p_subwork_id uuid,
  p_hourly_rate numeric,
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
  v_requested integer;
  v_found integer;
  v_works integer;
  v_names integer;
  v_work_id uuid;
  v_canonical_role_id uuid;
  v_existing public.workforce_allocation_role_billing_prices%rowtype;
  v_active boolean;
  v_id uuid;
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.cargos.manage') then
    raise exception 'Sem permissão para cadastrar preços de faturamento.';
  end if;

  if p_hourly_rate is null or p_hourly_rate < 0 then
    raise exception 'Informe um valor por hora maior ou igual a zero.';
  end if;
  if p_valid_from is null then
    raise exception 'Informe a data inicial da vigência.';
  end if;
  if p_valid_to is not null and p_valid_to < p_valid_from then
    raise exception 'A data final não pode ser anterior à inicial.';
  end if;
  if p_subwork_id is null then
    raise exception 'Selecione uma sub-obra.';
  end if;

  select count(distinct id)
    into v_requested
    from unnest(coalesce(p_role_ids, '{}'::uuid[])) as id;

  select count(distinct role.id),
         count(distinct role.work_id),
         count(distinct public.normalize_workforce_salary_role_name(role.name))
    into v_found, v_works, v_names
    from public.workforce_allocation_roles role
   where role.id = any(coalesce(p_role_ids, '{}'::uuid[]));

  if v_requested = 0 or v_found <> v_requested then
    raise exception 'Um ou mais níveis do cargo não foram encontrados.';
  end if;
  if v_works <> 1 or v_names <> 1 then
    raise exception 'Os níveis informados não pertencem ao mesmo cargo.';
  end if;

  select role.work_id
    into v_work_id
    from public.workforce_allocation_roles role
   where role.id = any(p_role_ids)
   limit 1;

  if not public.current_profile_can_access_workforce_work(v_work_id) then
    raise exception 'A obra está fora do seu escopo de acesso.';
  end if;

  if not exists (
    select 1
      from public.workforce_allocation_subworks subwork
     where subwork.id = p_subwork_id
       and subwork.work_id = v_work_id
  ) then
    raise exception 'Selecione uma sub-obra da mesma obra do cargo.';
  end if;

  if exists (
    select 1
      from public.workforce_allocation_roles role
     where role.id = any(p_role_ids)
       and role.subwork_id is not null
       and role.subwork_id <> p_subwork_id
  ) then
    raise exception 'O cargo está vinculado a outra sub-obra.';
  end if;

  select role.id
    into v_canonical_role_id
    from public.workforce_allocation_roles role
   where role.id = any(p_role_ids)
   order by
     case upper(btrim(role.level))
       when 'I-A' then 0
       when 'I' then 1
       else 2
     end,
     role.level,
     role.id
   limit 1;

  v_active := coalesce(p_active, true);

  if p_id is not null then
    select * into v_existing
      from public.workforce_allocation_role_billing_prices
     where id = p_id
     for update;
    if not found then
      raise exception 'Preço de faturamento não encontrado.';
    end if;
    if v_existing.work_id <> v_work_id
       or not (v_existing.role_id = any(p_role_ids)) then
      raise exception 'O preço informado não pertence ao cargo selecionado.';
    end if;
  end if;

  if v_active and exists (
    select 1
      from public.workforce_allocation_role_billing_prices price
     where price.id is distinct from p_id
       and price.active
       and price.role_id = v_canonical_role_id
       and price.subwork_id = p_subwork_id
       and price.valid_from <= coalesce(p_valid_to, 'infinity'::date)
       and coalesce(price.valid_to, 'infinity'::date) >= p_valid_from
  ) then
    raise exception 'Já existe um preço ativo para este cargo e sub-obra nesse período.';
  end if;

  if p_id is null then
    insert into public.workforce_allocation_role_billing_prices (
      work_id, role_id, subwork_id, hourly_rate, valid_from, valid_to,
      active, created_by, updated_by
    ) values (
      v_work_id, v_canonical_role_id, p_subwork_id, p_hourly_rate,
      p_valid_from, p_valid_to, v_active, auth.uid(), auth.uid()
    )
    returning id into v_id;
  else
    update public.workforce_allocation_role_billing_prices
       set role_id = v_canonical_role_id,
           subwork_id = p_subwork_id,
           hourly_rate = p_hourly_rate,
           valid_from = p_valid_from,
           valid_to = p_valid_to,
           active = v_active,
           updated_by = auth.uid()
     where id = p_id
     returning id into v_id;
  end if;

  return v_id;
end;
$$;

create or replace function public.set_workforce_allocation_role_billing_price_active(
  p_id uuid,
  p_active boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_price public.workforce_allocation_role_billing_prices%rowtype;
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.cargos.manage') then
    raise exception 'Sem permissão para alterar preços de faturamento.';
  end if;

  select * into v_price
    from public.workforce_allocation_role_billing_prices
   where id = p_id
   for update;
  if not found then
    raise exception 'Preço de faturamento não encontrado.';
  end if;
  if not public.current_profile_can_access_workforce_work(v_price.work_id) then
    raise exception 'A obra está fora do seu escopo de acesso.';
  end if;

  if p_active and exists (
    select 1
      from public.workforce_allocation_role_billing_prices price
     where price.id <> p_id
       and price.active
       and price.role_id = v_price.role_id
       and price.subwork_id = v_price.subwork_id
       and price.valid_from <= coalesce(v_price.valid_to, 'infinity'::date)
       and coalesce(price.valid_to, 'infinity'::date) >= v_price.valid_from
  ) then
    raise exception 'Já existe um preço ativo para este cargo e sub-obra nesse período.';
  end if;

  update public.workforce_allocation_role_billing_prices
     set active = coalesce(p_active, true),
         updated_by = auth.uid()
   where id = p_id;
end;
$$;

create or replace function public.delete_workforce_allocation_role_billing_price(
  p_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_price public.workforce_allocation_role_billing_prices%rowtype;
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.cargos.manage') then
    raise exception 'Sem permissão para excluir preços de faturamento.';
  end if;

  select * into v_price
    from public.workforce_allocation_role_billing_prices
   where id = p_id
   for update;
  if not found then
    raise exception 'Preço de faturamento não encontrado.';
  end if;
  if not public.current_profile_can_access_workforce_work(v_price.work_id) then
    raise exception 'A obra está fora do seu escopo de acesso.';
  end if;

  delete from public.workforce_allocation_role_billing_prices
   where id = p_id;
end;
$$;

revoke all on function public.save_workforce_allocation_role_billing_price(
  uuid, uuid[], uuid, numeric, date, date, boolean
) from public, anon;
grant execute on function public.save_workforce_allocation_role_billing_price(
  uuid, uuid[], uuid, numeric, date, date, boolean
) to authenticated;

revoke all on function public.set_workforce_allocation_role_billing_price_active(
  uuid, boolean
) from public, anon;
grant execute on function public.set_workforce_allocation_role_billing_price_active(
  uuid, boolean
) to authenticated;

revoke all on function public.delete_workforce_allocation_role_billing_price(
  uuid
) from public, anon;
grant execute on function public.delete_workforce_allocation_role_billing_price(
  uuid
) to authenticated;

commit;
