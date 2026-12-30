-- =============================================================
-- 182_employee_dismissal_plan_expected_date.sql
-- A data prevista de desligamento passa a ser informada manualmente
-- pelo usuário no momento da marcação, em vez de calculada pela
-- experiência (45/90 dias).
--
-- Regras:
--   * marcar exige a data prevista (não exige mais admissão);
--   * cancelar não exige a data prevista;
--   * as intenções abertas já existentes recebem, uma única vez, a
--     data que o sistema calculava antes desta migration;
--   * registros históricos sem data continuam permitidos; novas
--     intenções abertas são bloqueadas sem data pelo RPC e pela constraint.
-- =============================================================
begin;

alter table public.employee_dismissal_plans
  add column if not exists expected_dismissal_date date;

comment on column public.employee_dismissal_plans.expected_dismissal_date is
  'Data prevista de desligamento informada manualmente na marcação.';

-- Preserva a data exibida hoje para as marcações abertas existentes.
-- A regra replica o antigo dismissalRecommendationFor: marco de 45 dias
-- antes de completá-lo, marco de 90 a partir dele, e último dia útil
-- estritamente anterior ao marco.
with open_plans as (
  select
    plan.id,
    employee.admission_date,
    ((now() at time zone 'America/Sao_Paulo')::date - employee.admission_date)
      as days_since_admission
  from public.employee_dismissal_plans plan
  join public.employees employee on employee.id = plan.employee_id
  where plan.status = 'OPEN'
    and plan.expected_dismissal_date is null
    and employee.admission_date is not null
),
milestones as (
  select
    id,
    admission_date
      + case when days_since_admission < 45 then 45 else 90 end
      as milestone_date
  from open_plans
)
update public.employee_dismissal_plans plan
   set expected_dismissal_date = case extract(isodow from milestone.milestone_date)::int
     when 1 then milestone.milestone_date - 3 -- segunda → sexta anterior
     when 7 then milestone.milestone_date - 2 -- domingo → sexta anterior
     else milestone.milestone_date - 1         -- demais dias → dia útil anterior
   end
  from milestones milestone
 where plan.id = milestone.id;

-- NOT VALID: garante a obrigatoriedade nas próximas gravações sem impedir
-- intenções legadas abertas que nunca tiveram admissão para calcular a data.
alter table public.employee_dismissal_plans
  drop constraint if exists employee_dismissal_plans_expected_date_required;
alter table public.employee_dismissal_plans
  add constraint employee_dismissal_plans_expected_date_required
  check (status <> 'OPEN' or expected_dismissal_date is not null)
  not valid;

-- Remove a assinatura antiga para que não reste um caminho sem a data.
drop function if exists public.save_employee_dismissal_plan(uuid, boolean, text);

create or replace function public.save_employee_dismissal_plan(
  p_employee_id uuid,
  p_marked boolean,
  p_note text default null,
  p_expected_dismissal_date date default null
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
    if p_expected_dismissal_date is null then
      raise exception 'Informe a data prevista de desligamento.';
    end if;

    if v_plan.id is null then
      insert into public.employee_dismissal_plans (
        employee_id, status, note, expected_dismissal_date, created_by, updated_by
      ) values (
        p_employee_id, 'OPEN', v_note, p_expected_dismissal_date, auth.uid(), auth.uid()
      )
      returning * into v_plan;
      v_event := 'CREATED';
    else
      v_event := case when v_plan.status = 'OPEN' then 'UPDATED' else 'REOPENED' end;
      update public.employee_dismissal_plans
         set status = 'OPEN',
             note = v_note,
             expected_dismissal_date = p_expected_dismissal_date,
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

revoke all on function public.save_employee_dismissal_plan(uuid, boolean, text, date)
  from public, anon;
grant execute on function public.save_employee_dismissal_plan(uuid, boolean, text, date)
  to authenticated;

commit;
