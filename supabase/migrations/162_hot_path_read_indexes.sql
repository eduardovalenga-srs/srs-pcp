-- Cover the confirmed-shipment aggregation used by get_production_rows and
-- the production summaries. The existing single-column indexes support
-- lookups, but still fetch every matching shipment row to read its quantity.
-- The process index supports process-first lookups when the scheduling RPC
-- expands queues for active processes and derives EXP completion dates.
begin;

create index if not exists idx_romaneios_confirmed_id
  on public.romaneios (id)
  where status = 'CONFIRMADO';

create index if not exists idx_romaneio_items_shipped_aggregate
  on public.romaneio_items (romaneio_id, order_item_id)
  include (quantity);

create index if not exists idx_production_processes_process_item_state
  on public.production_processes (process_id, order_item_id)
  include (status, completed_at);

commit;
