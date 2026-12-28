-- ==========================================
-- NIPPON TOYOTA FILE MOVEMENT - DELTA UPGRADE STEP 1 (ENUM VALUES)
-- Run THIS file first in Supabase SQL Editor and wait for Success.
-- Safe / idempotent: uses ADD VALUE IF NOT EXISTS on file_mov.staff_role.
-- ==========================================

-- ===== Migration: supabase/migrations/20261216000100_add_finance_role.sql =====
-- Migration: 20261216000100_add_finance_role.sql
-- Adds the Finance role enum value in its own committed transaction prior to role-dependent DDL/DML.

alter type file_mov.staff_role add value if not exists 'Finance';


-- ===== Migration: supabase/migrations/20261222001700_add_pdi_role.sql =====
-- Migration: 20261222001700_add_pdi_role.sql
-- Adds the PDI role enum value in its own committed transaction prior to role-dependent DDL/DML.

alter type file_mov.staff_role add value if not exists 'PDI';

