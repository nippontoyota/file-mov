-- Migration: 20261216000100_add_finance_role.sql
-- Adds the Finance role enum value in its own committed transaction prior to role-dependent DDL/DML.

alter type public.staff_role add value if not exists 'Finance';
