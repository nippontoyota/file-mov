-- Migration: 20261227000300_set_sm_tables_owner_to_commands.sql
-- Set filesdigi_commands as owner of the SM scheme matrix and KITTY tables
-- matching the project's command-role ownership pattern for RLS-enabled tables.

grant create on schema public, private to filesdigi_commands;

alter table public.sm_monthly_scheme_matrices owner to filesdigi_commands;
alter table public.sm_kitty_monthly_pools owner to filesdigi_commands;
alter table public.sm_kitty_ledger_entries owner to filesdigi_commands;

revoke create on schema public, private from filesdigi_commands;
