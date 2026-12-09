begin;

-- Permite que cada tabela gerencie seus próprios vínculos na nova estrutura,
-- sem exigir ou sobrescrever encargos/provisões/benefícios configurados à parte.
create or replace function public.save_workforce_allocation_table_assignments(
  p_table_kind text,
  p_table_id uuid,
  p_subwork_ids uuid[],
  p_valid_from date,
  p_valid_to date default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_subwork_id uuid;
  v_work_id uuid;
  v_tax_assignment public.workforce_allocation_tax_assignments%rowtype;
  v_benefit_assignment public.workforce_allocation_benefit_assignments%rowtype;
  v_covered boolean;
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.allocations.view') then
    raise exception 'Sem permissão para vincular tabelas à nova estrutura.';
  end if;
  if p_table_kind not in ('ENCARGOS', 'PROVISOES', 'BENEFICIOS') then
    raise exception 'Tipo de tabela inválido.';
  end if;
  if p_valid_from is null or (p_valid_to is not null and p_valid_to < p_valid_from) then
    raise exception 'Informe um período de vigência válido.';
  end if;

  if p_table_kind = 'BENEFICIOS' then
    if not exists (
      select 1 from public.workforce_benefit_tables
       where id = p_table_id and active
    ) then
      raise exception 'Selecione uma tabela de benefícios ativa.';
    end if;
    if not (
      (
        public.current_profile_has_permission('rh.beneficios.manage')
        and public.current_profile_has_permission('rh.beneficios.view')
      )
      or public.current_profile_has_permission('rh.costs.manage')
    ) then
      raise exception 'Sem permissão para vincular tabelas de benefícios.';
    end if;
  else
    if not exists (
      select 1 from public.workforce_tax_tables
       where id = p_table_id and table_kind = p_table_kind and active
    ) then
      raise exception 'Selecione uma tabela tributária ativa do tipo informado.';
    end if;
    if not (
      (
        public.current_profile_has_permission(
          case p_table_kind when 'ENCARGOS' then 'rh.encargos.manage' else 'rh.provisoes.manage' end
        )
        and public.current_profile_has_permission(
          case p_table_kind when 'ENCARGOS' then 'rh.encargos.view' else 'rh.provisoes.view' end
        )
      )
      or (
        public.current_profile_has_permission('rh.tributos.manage')
        and public.current_profile_has_permission('rh.tributos.view')
      )
      or public.current_profile_has_permission('rh.costs.manage')
    ) then
      raise exception 'Sem permissão para vincular tabelas tributárias.';
    end if;
  end if;

  -- Para cada sub-obra marcada, encerra ou divide apenas vínculos do mesmo
  -- tipo no intervalo solicitado. Os outros tipos permanecem intactos.
  for v_subwork_id in
    select distinct selected.subwork_id
      from unnest(coalesce(p_subwork_ids, '{}'::uuid[])) as selected(subwork_id)
  loop
    select subwork.work_id into v_work_id
      from public.workforce_allocation_subworks subwork
      join public.workforce_allocation_works work on work.id = subwork.work_id
     where subwork.id = v_subwork_id
       and subwork.active
       and work.active
     for update of subwork;
    if v_work_id is null then
      raise exception 'Uma ou mais sub-obras selecionadas não estão ativas.';
    end if;

    if p_table_kind = 'BENEFICIOS' then
      v_covered := false;
      for v_benefit_assignment in
        select assignment.*
          from public.workforce_allocation_benefit_assignments assignment
         where assignment.subwork_id = v_subwork_id
           and assignment.valid_from <= coalesce(p_valid_to, 'infinity'::date)
           and coalesce(assignment.valid_to, 'infinity'::date) >= p_valid_from
         for update
      loop
        if v_benefit_assignment.benefit_table_id = p_table_id
           and v_benefit_assignment.valid_from <= p_valid_from
           and coalesce(v_benefit_assignment.valid_to, 'infinity'::date)
             >= coalesce(p_valid_to, 'infinity'::date) then
          v_covered := true;
          exit;
        end if;
      end loop;

      if not v_covered then
        for v_benefit_assignment in
          select assignment.*
            from public.workforce_allocation_benefit_assignments assignment
           where assignment.subwork_id = v_subwork_id
             and assignment.valid_from <= coalesce(p_valid_to, 'infinity'::date)
             and coalesce(assignment.valid_to, 'infinity'::date) >= p_valid_from
           for update
        loop
          if v_benefit_assignment.valid_from < p_valid_from then
            update public.workforce_allocation_benefit_assignments
               set valid_to = p_valid_from - 1,
                   updated_by = auth.uid()
             where id = v_benefit_assignment.id;
            if p_valid_to is not null
               and coalesce(v_benefit_assignment.valid_to, 'infinity'::date) > p_valid_to then
              insert into public.workforce_allocation_benefit_assignments
                (work_id, subwork_id, benefit_table_id, valid_from, valid_to, updated_by)
              values
                (v_benefit_assignment.work_id, v_subwork_id,
                 v_benefit_assignment.benefit_table_id, p_valid_to + 1,
                 v_benefit_assignment.valid_to, auth.uid());
            end if;
          elsif p_valid_to is not null
                and coalesce(v_benefit_assignment.valid_to, 'infinity'::date) > p_valid_to then
            update public.workforce_allocation_benefit_assignments
               set valid_from = p_valid_to + 1,
                   updated_by = auth.uid()
             where id = v_benefit_assignment.id;
          else
            delete from public.workforce_allocation_benefit_assignments
             where id = v_benefit_assignment.id;
          end if;
        end loop;

        insert into public.workforce_allocation_benefit_assignments
          (work_id, subwork_id, benefit_table_id, valid_from, valid_to, updated_by)
        values
          (v_work_id, v_subwork_id, p_table_id, p_valid_from, p_valid_to, auth.uid());
      end if;
    else
      v_covered := false;
      for v_tax_assignment in
        select assignment.*
          from public.workforce_allocation_tax_assignments assignment
          join public.workforce_tax_tables table_row on table_row.id = assignment.tax_table_id
         where assignment.subwork_id = v_subwork_id
           and table_row.table_kind = p_table_kind
           and assignment.valid_from <= coalesce(p_valid_to, 'infinity'::date)
           and coalesce(assignment.valid_to, 'infinity'::date) >= p_valid_from
         for update of assignment
      loop
        if v_tax_assignment.tax_table_id = p_table_id
           and v_tax_assignment.valid_from <= p_valid_from
           and coalesce(v_tax_assignment.valid_to, 'infinity'::date)
             >= coalesce(p_valid_to, 'infinity'::date) then
          v_covered := true;
          exit;
        end if;
      end loop;

      if not v_covered then
        for v_tax_assignment in
          select assignment.*
            from public.workforce_allocation_tax_assignments assignment
            join public.workforce_tax_tables table_row on table_row.id = assignment.tax_table_id
           where assignment.subwork_id = v_subwork_id
             and table_row.table_kind = p_table_kind
             and assignment.valid_from <= coalesce(p_valid_to, 'infinity'::date)
             and coalesce(assignment.valid_to, 'infinity'::date) >= p_valid_from
           for update of assignment
        loop
          if v_tax_assignment.valid_from < p_valid_from then
            update public.workforce_allocation_tax_assignments
               set valid_to = p_valid_from - 1,
                   updated_by = auth.uid()
             where id = v_tax_assignment.id;
            if p_valid_to is not null
               and coalesce(v_tax_assignment.valid_to, 'infinity'::date) > p_valid_to then
              insert into public.workforce_allocation_tax_assignments
                (work_id, subwork_id, tax_table_id, valid_from, valid_to, updated_by)
              values
                (v_tax_assignment.work_id, v_subwork_id, v_tax_assignment.tax_table_id,
                 p_valid_to + 1, v_tax_assignment.valid_to, auth.uid());
            end if;
          elsif p_valid_to is not null
                and coalesce(v_tax_assignment.valid_to, 'infinity'::date) > p_valid_to then
            update public.workforce_allocation_tax_assignments
               set valid_from = p_valid_to + 1,
                   updated_by = auth.uid()
             where id = v_tax_assignment.id;
          else
            delete from public.workforce_allocation_tax_assignments
             where id = v_tax_assignment.id;
          end if;
        end loop;

        insert into public.workforce_allocation_tax_assignments
          (work_id, subwork_id, tax_table_id, valid_from, valid_to, updated_by)
        values
          (v_work_id, v_subwork_id, p_table_id, p_valid_from, p_valid_to, auth.uid());
      end if;
    end if;
  end loop;

  -- Desmarcar uma sub-obra remove apenas esta tabela a partir da vigência,
  -- sem afetar uma tabela diferente que passe a valer depois.
  if p_table_kind = 'BENEFICIOS' then
    for v_benefit_assignment in
      select assignment.*
        from public.workforce_allocation_benefit_assignments assignment
       where assignment.benefit_table_id = p_table_id
         and assignment.valid_from <= p_valid_from
         and coalesce(assignment.valid_to, 'infinity'::date) >= p_valid_from
         and not (assignment.subwork_id = any(coalesce(p_subwork_ids, '{}'::uuid[])))
       for update
    loop
      if v_benefit_assignment.valid_from = p_valid_from then
        delete from public.workforce_allocation_benefit_assignments
         where id = v_benefit_assignment.id;
      else
        update public.workforce_allocation_benefit_assignments
           set valid_to = p_valid_from - 1,
               updated_by = auth.uid()
         where id = v_benefit_assignment.id;
      end if;
    end loop;
  else
    for v_tax_assignment in
      select assignment.*
        from public.workforce_allocation_tax_assignments assignment
       where assignment.tax_table_id = p_table_id
         and assignment.valid_from <= p_valid_from
         and coalesce(assignment.valid_to, 'infinity'::date) >= p_valid_from
         and not (assignment.subwork_id = any(coalesce(p_subwork_ids, '{}'::uuid[])))
       for update
    loop
      if v_tax_assignment.valid_from = p_valid_from then
        delete from public.workforce_allocation_tax_assignments
         where id = v_tax_assignment.id;
      else
        update public.workforce_allocation_tax_assignments
           set valid_to = p_valid_from - 1,
               updated_by = auth.uid()
         where id = v_tax_assignment.id;
      end if;
    end loop;
  end if;
end;
$$;

revoke all on function public.save_workforce_allocation_table_assignments(text, uuid, uuid[], date, date)
  from public, anon;
grant execute on function public.save_workforce_allocation_table_assignments(text, uuid, uuid[], date, date)
  to authenticated;

commit;
