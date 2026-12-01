-- -------------------------------------------------------------
-- Diagnóstico da importação de OF grande (migração 118)
--
-- Cole este arquivo inteiro no SQL Editor do Supabase e envie o
-- resultado. Ele NÃO altera nada.
-- -------------------------------------------------------------

-- 1) Qual versão da apply_of_import está instalada?
--    - tem_lote_118 = true  -> a RPC já grava em lote (118)
--    - versao_final_118 = true -> tem o UPDATE só dos itens existentes
--    - proconfig deve conter 'statement_timeout=60s'
select p.proname,
       p.oid,
       position('hasTb' in p.prosrc) > 0            as tem_lote_118,
       position('v_parent_existing' in p.prosrc) > 0 as versao_final_118,
       p.proconfig
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname = 'apply_of_import';

-- 2) Limites de tempo por role (o padrão do Supabase é 8s em authenticated)
select rolname, rolconfig
  from pg_roles
 where rolname in ('anon', 'authenticated', 'authenticator', 'service_role');

-- 3) Sessões ativas e locks consultivos.
--    Rode logo depois da falha (ou durante a importação, em outra aba).
--    Se aparecer locktype = 'advisory' com granted = true numa sessão
--    'idle in transaction', o import seguinte fica esperando esse lock.
select a.pid,
       a.state,
       a.wait_event_type,
       a.wait_event,
       now() - a.xact_start   as idade_transacao,
       now() - a.state_change as parado_ha,
       l.locktype,
       l.mode,
       l.granted,
       left(a.query, 160) as query
  from pg_stat_activity a
  left join pg_locks l on l.pid = a.pid and l.locktype = 'advisory'
 where a.datname = current_database()
   and (l.pid is not null or a.state <> 'idle')
 order by a.xact_start;

-- 4) Se o item 3 mostrar uma sessão travada segurando o advisory lock,
--    encerre-a trocando <pid> pelo pid mostrado:
-- select pg_terminate_backend(<pid>);
