begin;

create or replace function public.delete_workforce_tax_table(p_table_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.current_profile_is_internal()
     or not public.current_profile_has_permission('rh.tributos.manage') then
    raise exception 'Sem permissão para excluir tabelas tributárias.';
  end if;

  perform 1
    from public.workforce_tax_tables
   where id = p_table_id
   for update;
  if not found then
    raise exception 'A tabela tributária não foi encontrada.';
  end if;

  if exists (
    select 1
      from public.workforce_tax_table_assignments
     where tax_table_id = p_table_id
  ) then
    raise exception
      'Não é possível excluir esta tabela porque ela possui vínculos. Inative a tabela para preservar o histórico.';
  end if;

  delete from public.workforce_tax_table_items
   where tax_table_id = p_table_id;

  delete from public.workforce_tax_tables
   where id = p_table_id;
end;
$$;

revoke all on function public.delete_workforce_tax_table(uuid) from public, anon;
grant execute on function public.delete_workforce_tax_table(uuid) to authenticated;

commit;
