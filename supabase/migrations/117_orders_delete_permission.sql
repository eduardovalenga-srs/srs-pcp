-- A policy permissiva legada de orders_delete só aceitava ADMIN, o que
-- bloqueava GESTOR mesmo com orders.delete concedida. A policy restritiva
-- permission_gate_delete (101) continua aplicando as permissões efetivas.
begin;

drop policy if exists "orders_delete" on public.orders;
create policy "orders_delete" on public.orders
  as permissive
  for delete to authenticated
  using ((select public.current_profile_has_permission('orders.delete')));

commit;
