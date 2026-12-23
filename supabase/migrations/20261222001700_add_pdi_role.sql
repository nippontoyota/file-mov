-- Migration: 20261222001700_add_pdi_role.sql
-- Adds the PDI role enum value in its own committed transaction prior to role-dependent DDL/DML.

alter type public.staff_role add value if not exists 'PDI';
