-- Uma permissão de escrita não deve permitir invocar a RPC sem acesso
-- à tela correspondente, mesmo que a chamada ignore a interface.
begin;

do $migration$
declare
  definition text;
begin
  definition := pg_get_functiondef(
    'public.delete_workforce_tax_table(uuid)'::regprocedure
  );
  definition := replace(
    definition,
    'public.current_profile_has_permission(''rh.tributos.manage'')',
    '(public.current_profile_has_permission(''rh.tributos.manage'') and public.current_profile_has_permission(''rh.tributos.view''))'
  );
  execute definition;
end
$migration$;

commit;
