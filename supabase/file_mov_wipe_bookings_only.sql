-- ==========================================
-- NIPPON TOYOTA FILE MOVEMENT - WIPE BOOKING FILES & LINKED DATA ONLY
-- Target schemas ONLY: file_mov, file_mov_private
--
-- PRESERVES COMPLETELY (NOT TOUCHED):
--   - auth.users (login credentials & emails)
--   - file_mov.branches
--   - file_mov.teams
--   - file_mov.staff
--   - file_mov.memberships
--   - file_mov.staff_invitations
--   - file_mov.sm_monthly_scheme_matrices / sm_kitty_monthly_pools / month_end_closings
--   - file_mov_private.document_verifier
--
-- NOTE ON UPLOADED PDF/JPEG FILES IN SUPABASE STORAGE:
--   Supabase blocks direct SQL `DELETE FROM storage.objects` via its protect_delete trigger.
--   After running this SQL, empty the bucket in Supabase Dashboard:
--   Storage -> booking-documents -> Empty bucket.
-- ==========================================

begin;

-- 1. Delete booking-linked audit logs & idempotency keys FIRST (strictly by matching IDs, never touching staff/team/branch/scheme audits)
delete from file_mov.audit_events
where target_id in (select id from file_mov.bookings)
   or target_id in (select id from file_mov.booking_payments)
   or target_id in (select id from file_mov.booking_documents)
   or target_id in (select id from file_mov.vehicle_change_requests)
   or target_id in (select id from file_mov.stock_block_events);

delete from file_mov_private.command_results
where result in (select id from file_mov.bookings)
   or result in (select id from file_mov.booking_payments)
   or result in (select id from file_mov.booking_documents)
   or result in (select id from file_mov.vehicle_change_requests)
   or result in (select id from file_mov.stock_block_events);

-- 2. Notifications & KITTY entries tied to bookings
delete from file_mov.so_whatsapp_notifications;
delete from file_mov.sm_kitty_ledger_entries where booking_id is not null;

-- 3. Vehicle change requests & post-handover department records (cascade & document refs)
delete from file_mov.vehicle_change_requests;
delete from file_mov.delivery_records;
delete from file_mov.accessories_records;
delete from file_mov.accounts_records;
delete from file_mov.insurance_policies;
delete from file_mov.finance_ledger_entries;
delete from file_mov.bo_preparations;

-- 4. Cashier payments (references booking_documents without ON DELETE CASCADE)
delete from file_mov.booking_payments;

-- 5. Submissions (references booking_versions) & append-only version history
delete from file_mov.sales_submissions;
delete from file_mov.booking_versions;

-- 6. Uploaded document metadata (references bookings without ON DELETE CASCADE)
delete from file_mov.booking_documents;

-- 7. Order intake & VIN stock blocking links
delete from file_mov.stock_block_events;
delete from file_mov.ctdms_orders;

-- 8. Core booking files & customer directory entries
delete from file_mov.bookings;
delete from file_mov.customers;

commit;

-- Quick verification (should show 0 bookings and intact staff/memberships):
select
  (select count(*) from file_mov.bookings) as remaining_bookings,
  (select count(*) from file_mov.booking_documents) as remaining_documents,
  (select count(*) from file_mov.staff) as preserved_staff,
  (select count(*) from file_mov.memberships where active) as preserved_active_memberships;
