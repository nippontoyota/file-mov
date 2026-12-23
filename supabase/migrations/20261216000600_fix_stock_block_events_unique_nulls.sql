-- Replace NULLS NOT DISTINCT constraint with partial unique index so multiple
-- manual / webhook events without external_event_id can coexist in the same branch.

alter table public.stock_block_events
  drop constraint if exists stock_block_events_branch_id_external_event_id_key;

create unique index if not exists stock_block_events_branch_ext_idx
  on public.stock_block_events(branch_id, external_event_id)
  where external_event_id is not null;

notify pgrst, 'reload schema';
