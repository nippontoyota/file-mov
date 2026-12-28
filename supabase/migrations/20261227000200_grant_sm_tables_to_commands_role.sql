-- Migration: 20261227000200_grant_sm_tables_to_commands_role.sql
-- Grant filesdigi_commands full access to the SM scheme matrix and KITTY tables
-- so security definer RPCs owned by filesdigi_commands can read and write them cleanly.

grant select, insert, update, delete on
  public.sm_monthly_scheme_matrices,
  public.sm_kitty_monthly_pools,
  public.sm_kitty_ledger_entries
to filesdigi_commands;
