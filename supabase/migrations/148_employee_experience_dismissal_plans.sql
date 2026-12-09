-- =============================================================
-- 148_employee_experience_dismissal_plans.sql
-- Marcação de intenção de desligamento (independente da demissão efetiva).
--
-- Regras:
--   * marcar NÃO altera dismissal_date, status ou alocação do funcionário;
--   * a intenção é única por funcionário e mantém histórico de eventos;
--   * ao preencher dismissal_date, a intenção aberta é concluída;
--   * leitura/escrita exige permissão interna e respeita o escopo de empresa.
-- =============================================================
begin;

create table if not exists public.employee_dismissal_plans (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  status      text not null default 'OPEN'
    check (status in ('OPEN', 'CANCELED', 'COMPLETED')),
  note        text check (note is null or char_length(note) <= 500),
  closed_at   timestamptz,
  closed_by   uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  uuid references public.profiles (id) on delete set null,
  updated_by  uuid references public.profiles (id) on delete set null,
  constraint employee_dismissal_plans_employee_key unique (employee_id)
);

create index if not exists idx_employee_dismissal_plans_status
  on public.employee_dismissal_plans (status);

drop trigger if exists employee_dismissal_plans_set_updated_at
  on public.employee_dismissal_plans;
create trigger employee_dismissal_plans_set_updated_at
  before update on public.employee_dismissal_plans
  for each row execute function public.set_updated_at();

create table if not exists public.employee_dismissal_plan_events (
  id          uuid primary key default gen_random_uuid(),
  plan_id     uuid not null references public.employee_dismissal_plans (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  event_type  text not null
    check (event_type in ('CREATED', 'REOPENED', 'UPDATED', 'CANCELED', 'COMPLETED')),
  note        text check (note is null or char_length(note) <= 500),
  created_at  timestamptz not null default now(),
  created_by  uuid references public.profiles (id) on delete set null
);

create index if not exists idx_employee_dismissal_plan_events_employee
  on public.employee_dismissal_plan_events (employee_id, created_at desc);

-- -------------------------------------------------------------
-- RLS: leitura interna no escopo de empresa; escrita somente via RPC.
-- -------------------------------------------------------------
alter table public.employee_dismissal_plans enable row level security;
alter table public.employee_dismissal_plan_events enable row level security;

revoke all on public.employee_dismissal_plans,
  public.employee_dismissal_plan_events
  from public, anon, authenticated;
grant select on public.employee_dismissal_plans,
  public.employee_dismissal_plan_events to authenticated;

drop policy if exists employee_dismissal_plans_select
  on public.employee_dismissal_plans;
create policy employee_dismissal_plans_select
  on public.employee_dismissal_plans
  for select to authenticated
  using (
    public.current_profile_has_permission('rh.employees.view')
    and not public.current_profile_is_external()
    and public.current_profile_can_view_employee(employee_id)
  );

drop policy if exists employee_dismissal_plan_events_select
  on public.employee_dismissal_plan_events;
create policy employee_dismissal_plan_events_select
  on public.employee_dismissal_plan_events
  for select to authenticated
  using (
    public.current_profile_has_permission('rh.employees.view')
    and not public.current_profile_is_external()
    and public.current_profile_can_view_employee(employee_id)
  );

-- -------------------------------------------------------------
-- Marcar / cancelar a intenção de desligamento.
-- Sempre grava o evento correspondente no histórico.
-- -------------------------------------------------------------
create or replace function public.save_employee_dismissal_plan(
  p_employee_id uuid,
  p_marked boolean,
  p_note text default null
)
returns public.employee_dismissal_plans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee public.employees%rowtype;
  v_plan public.employee_dismissal_plans%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_event text;
begin
  if not public.current_profile_has_permission('rh.employees.view')
     or not public.current_profile_has_permission('rh.employees.dismissal.manage') then
    raise exception 'Você não tem permissão para gerenciar desligamentos.';
  end if;
  if public.current_profile_is_external() then
    raise exception 'Usuários externos não podem gerenciar desligamentos.';
  end if;

  select * into v_employee
    from public.employees
   where id = p_employee_id;
  if not found then
    raise exception 'Funcionário não encontrado.';
  end if;
  if not public.current_profile_company_allowed(v_employee.company_code) then
    raise exception 'Você não tem acesso à empresa deste funcionário.';
  end if;

  select * into v_plan
    from public.employee_dismissal_plans
   where employee_id = p_employee_id;

  if coalesce(p_marked, false) then
    if v_employee.dismissal_date is not null then
      raise exception 'Este funcionário já está desligado.';
    end if;
    if v_employee.admission_date is null then
      raise exception 'Cadastre a data de admissão antes de marcar o desligamento.';
    end if;

    if v_plan.id is null then
      insert into public.employee_dismissal_plans (
        employee_id, status, note, created_by, updated_by
      ) values (
        p_employee_id, 'OPEN', v_note, auth.uid(), auth.uid()
      )
      returning * into v_plan;
      v_event := 'CREATED';
    else
      v_event := case when v_plan.status = 'OPEN' then 'UPDATED' else 'REOPENED' end;
      update public.employee_dismissal_plans
         set status = 'OPEN',
             note = v_note,
             closed_at = null,
             closed_by = null,
             updated_by = auth.uid()
       where id = v_plan.id
       returning * into v_plan;
    end if;
  else
    -- Cancelamento idempotente: sem intenção aberta, nada a fazer.
    if v_plan.id is null or v_plan.status <> 'OPEN' then
      return v_plan;
    end if;

    update public.employee_dismissal_plans
       set status = 'CANCELED',
           closed_at = now(),
           closed_by = auth.uid(),
           updated_by = auth.uid()
     where id = v_plan.id
     returning * into v_plan;
    v_event := 'CANCELED';
  end if;

  insert into public.employee_dismissal_plan_events (
    plan_id, employee_id, event_type, note, created_by
  ) values (
    v_plan.id, p_employee_id, v_event, v_note, auth.uid()
  );

  return v_plan;
end;
$$;
revoke all on function public.save_employee_dismissal_plan(uuid, boolean, text)
  from public, anon;
grant execute on function public.save_employee_dismissal_plan(uuid, boolean, text)
  to authenticated;

-- -------------------------------------------------------------
-- Desligamento efetivo conclui automaticamente uma intenção aberta.
-- security definer: quem edita o funcionário pode não ter a permissão
-- dedicada de desligamento, mas o histórico deve continuar consistente.
-- -------------------------------------------------------------
create or replace function public.complete_employee_dismissal_plan_on_dismissal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan_id uuid;
begin
  if new.dismissal_date is not null
     and old.dismissal_date is distinct from new.dismissal_date then
    update public.employee_dismissal_plans
       set status = 'COMPLETED',
           closed_at = now(),
           closed_by = auth.uid(),
           updated_by = auth.uid()
     where employee_id = new.id
       and status = 'OPEN'
     returning id into v_plan_id;

    if v_plan_id is not null then
      insert into public.employee_dismissal_plan_events (
        plan_id, employee_id, event_type, created_by
      ) values (
        v_plan_id, new.id, 'COMPLETED', auth.uid()
      );
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists employees_complete_dismissal_plan_on_dismissal
  on public.employees;
create trigger employees_complete_dismissal_plan_on_dismissal
  after update of dismissal_date on public.employees
  for each row execute function public.complete_employee_dismissal_plan_on_dismissal();

-- -------------------------------------------------------------
-- Permissão dedicada: ADMIN recebe por padrão; os demais perfis podem
-- receber pela tela de configuração de acesso.
-- -------------------------------------------------------------
insert into public.access_profile_permissions (access_profile_id, permission_key)
select access.id, 'rh.employees.dismissal.manage'
  from public.access_profiles access
 where access.role_key = 'ADMIN'
on conflict (access_profile_id, permission_key) do nothing;

commit;
