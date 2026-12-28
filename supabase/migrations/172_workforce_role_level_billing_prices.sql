begin;

-- A aplicação passa a oferecer as duas jornadas contratuais usadas no custo.
-- Valores legados intermediários são normalizados para a opção mais próxima.
update public.workforce_allocation_cost_settings
   set hours_per_month = case
     when hours_per_month >= 170 then 180
     else 160
   end
 where hours_per_month not in (160, 180);

alter table public.workforce_allocation_cost_settings
  drop constraint if exists workforce_allocation_cost_settings_hours_positive;
alter table public.workforce_allocation_cost_settings
  add constraint workforce_allocation_cost_settings_hours_contract
  check (hours_per_month in (160, 180));

-- Preços de venda passam a pertencer a um nível específico. Os preços
-- anteriores eram gravados no nível I-A e compartilhados por todo o cargo;
-- replica-se o histórico para cada nível, sem alterar os valores vigentes.
insert into public.workforce_allocation_role_billing_prices (
  work_id,
  role_id,
  subwork_id,
  hourly_rate,
  valid_from,
  valid_to,
  active,
  created_at,
  updated_at,
  created_by,
  updated_by
)
select
  source_price.work_id,
  level_role.id,
  source_price.subwork_id,
  source_price.hourly_rate,
  source_price.valid_from,
  source_price.valid_to,
  source_price.active,
  source_price.created_at,
  source_price.updated_at,
  source_price.created_by,
  source_price.updated_by
from public.workforce_allocation_role_billing_prices source_price
join public.workforce_allocation_roles source_role
  on source_role.id = source_price.role_id
join public.workforce_allocation_roles level_role
  on level_role.work_id = source_role.work_id
 and public.normalize_workforce_salary_role_name(level_role.name) =
     public.normalize_workforce_salary_role_name(source_role.name)
 and (
   level_role.subwork_id is null
   or level_role.subwork_id = source_price.subwork_id
 )
where level_role.id <> source_role.id
on conflict (role_id, subwork_id, valid_from) do nothing;

-- O preço antigo era um valor do cargo lógico. Novos preços são gravados para
-- um único role_id, que representa exatamente um nível salarial.
create or replace function public.save_workforce_allocation_role_level_billing_price(
  p_id uuid,
  p_role_id uuid,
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
  v_role public.workforce_allocation_roles%rowtype;
  v_existing public.workforce_allocation_role_billing_prices%rowtype;
  v_id uuid;
begin
  if auth.uid() is null
     or public.current_profile_is_external()
     or not public.current_profile_has_permission('rh.cargos.manage') then
    raise exception 'Sem permissão para cadastrar preços de faturamento.';
  end if;
  if p_role_id is null then
    raise exception 'Selecione um nível salarial.';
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

  select * into v_role
    from public.workforce_allocation_roles
   where id = p_role_id;
  if not found then
    raise exception 'Nível salarial não encontrado.';
  end if;
  if not public.current_profile_can_access_workforce_work(v_role.work_id) then
    raise exception 'A obra está fora do seu escopo de acesso.';
  end if;
  if not exists (
    select 1
      from public.workforce_allocation_subworks subwork
     where subwork.id = p_subwork_id
       and subwork.work_id = v_role.work_id
  ) then
    raise exception 'Selecione uma sub-obra da mesma obra do cargo.';
  end if;
  if v_role.subwork_id is not null and v_role.subwork_id <> p_subwork_id then
    raise exception 'O cargo está vinculado a outra sub-obra.';
  end if;

  if p_id is not null then
    select * into v_existing
      from public.workforce_allocation_role_billing_prices
     where id = p_id
     for update;
    if not found then
      raise exception 'Preço de faturamento não encontrado.';
    end if;
    if v_existing.work_id <> v_role.work_id
       or v_existing.role_id <> p_role_id then
      raise exception 'O preço informado não pertence ao nível selecionado.';
    end if;
  end if;

  if coalesce(p_active, true) and exists (
    select 1
      from public.workforce_allocation_role_billing_prices price
     where price.id is distinct from p_id
       and price.active
       and price.role_id = p_role_id
       and price.subwork_id = p_subwork_id
       and price.valid_from <= coalesce(p_valid_to, 'infinity'::date)
       and coalesce(price.valid_to, 'infinity'::date) >= p_valid_from
  ) then
    raise exception 'Já existe um preço ativo para este nível e sub-obra nesse período.';
  end if;

  if p_id is null then
    insert into public.workforce_allocation_role_billing_prices (
      work_id, role_id, subwork_id, hourly_rate, valid_from, valid_to,
      active, created_by, updated_by
    ) values (
      v_role.work_id, p_role_id, p_subwork_id, p_hourly_rate,
      p_valid_from, p_valid_to, coalesce(p_active, true), auth.uid(), auth.uid()
    )
    returning id into v_id;
  else
    update public.workforce_allocation_role_billing_prices
       set subwork_id = p_subwork_id,
           hourly_rate = p_hourly_rate,
           valid_from = p_valid_from,
           valid_to = p_valid_to,
           active = coalesce(p_active, true),
           updated_by = auth.uid()
     where id = p_id
     returning id into v_id;
  end if;
  return v_id;
end;
$$;

revoke all on function public.save_workforce_allocation_role_level_billing_price(
  uuid, uuid, uuid, numeric, date, date, boolean
) from public, anon;
grant execute on function public.save_workforce_allocation_role_level_billing_price(
  uuid, uuid, uuid, numeric, date, date, boolean
) to authenticated;

-- O preço pertence ao nível excluído e não deve ser deslocado para outro nível.
drop trigger if exists workforce_allocation_roles_billing_prices_cleanup
  on public.workforce_allocation_roles;
drop function if exists public.reassign_workforce_role_billing_prices_on_delete();

-- Desabilita a gravação antiga em grupo, que voltaria a salvar apenas um preço
-- compartilhado no nível I-A.
revoke all on function public.save_workforce_allocation_role_billing_price(
  uuid, uuid[], uuid, numeric, date, date, boolean
) from public, anon, authenticated;

commit;
