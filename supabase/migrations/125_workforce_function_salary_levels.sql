-- =============================================================
-- 125_workforce_function_salary_levels.sql
-- Atomic creation of a function and its I/II/III/IV salary levels.
-- =============================================================
begin;

create or replace function public.save_workforce_function_with_levels(
  p_client_id uuid,
  p_name text,
  p_levels jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client public.employee_allocation_nodes%rowtype;
  v_function_id uuid;
  v_level text;
  v_salary_text text;
  v_salary numeric;
  v_created_levels integer := 0;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.costs.manage') then
    raise exception 'Sem permissão para cadastrar funções e níveis.';
  end if;
  if btrim(coalesce(p_name, '')) = '' then
    raise exception 'Informe o nome da função.';
  end if;
  if jsonb_typeof(p_levels) <> 'object' then
    raise exception 'Informe os salários-base dos níveis.';
  end if;

  select * into v_client
    from public.employee_allocation_nodes
   where id = p_client_id
     and node_type = 'CLIENT'
     and active;
  if not found then
    raise exception 'Selecione um cliente ativo cadastrado na árvore de alocações.';
  end if;

  insert into public.recruitment_functions (
    client_id, name, description, created_by, updated_by
  ) values (
    p_client_id, btrim(p_name), null, auth.uid(), auth.uid()
  )
  returning id into v_function_id;

  for v_level, v_salary_text in
    select fields.level_code, p_levels ->> fields.level_code
      from (values ('I'), ('II'), ('III'), ('IV')) as fields(level_code)
  loop
    if v_salary_text is null or v_salary_text = '' then
      continue;
    end if;
    if jsonb_typeof(p_levels -> v_level) <> 'number' then
      raise exception 'Informe um salário numérico para o nível %.', v_level;
    end if;
    v_salary := v_salary_text::numeric;
    if v_salary < 0 or v_salary > 1000000 then
      raise exception 'O salário do nível % está fora do limite permitido.', v_level;
    end if;

    insert into public.recruitment_approved_roles (
      function_id, client_id, name, level, base_salary, description,
      allocation_location_id, created_by, updated_by
    ) values (
      v_function_id, p_client_id, btrim(p_name), v_level, v_salary, null,
      null, auth.uid(), auth.uid()
    );
    v_created_levels := v_created_levels + 1;
  end loop;

  if v_created_levels = 0 then
    raise exception 'Informe o salário-base de pelo menos um nível.';
  end if;
  return v_function_id;
end;
$$;

revoke all on function public.save_workforce_function_with_levels(uuid, text, jsonb)
  from public, anon;
grant execute on function public.save_workforce_function_with_levels(uuid, text, jsonb)
  to authenticated;

commit;
