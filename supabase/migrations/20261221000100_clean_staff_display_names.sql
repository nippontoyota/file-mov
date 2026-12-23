-- Remove the "Demo " prefix from seeded role staff display names and recorded workflow actor labels.

update public.staff
set display_name = regexp_replace(display_name, '^Demo\s+', '')
where display_name ~ '^Demo\s+(Sales Officer|Team Leader|Sales Manager|Back Office|Insurance|Accounts|Finance Officer|Cashier|Accessories|Security|Administrator)$';

update public.bookings
set so_name = regexp_replace(so_name, '^Demo\s+', '')
where so_name ~ '^Demo\s+(Sales Officer|Team Leader|Sales Manager|Back Office|Insurance|Accounts|Finance Officer|Cashier|Accessories|Security|Administrator)$';

update public.sales_submissions
set
  sender_name = case when sender_name like 'Demo %' then regexp_replace(sender_name, '^Demo\s+', '') else sender_name end,
  receiver_name = case when receiver_name like 'Demo %' then regexp_replace(receiver_name, '^Demo\s+', '') else receiver_name end,
  tl_approver_name = case when tl_approver_name like 'Demo %' then regexp_replace(tl_approver_name, '^Demo\s+', '') else tl_approver_name end,
  sm_approver_name = case when sm_approver_name like 'Demo %' then regexp_replace(sm_approver_name, '^Demo\s+', '') else sm_approver_name end,
  allocator_name = case when allocator_name like 'Demo %' then regexp_replace(allocator_name, '^Demo\s+', '') else allocator_name end,
  discount_verifier_name = case when discount_verifier_name like 'Demo %' then regexp_replace(discount_verifier_name, '^Demo\s+', '') else discount_verifier_name end
where sender_name like 'Demo %'
   or receiver_name like 'Demo %'
   or tl_approver_name like 'Demo %'
   or sm_approver_name like 'Demo %'
   or allocator_name like 'Demo %'
   or discount_verifier_name like 'Demo %';

update public.booking_versions
set actor_name = regexp_replace(actor_name, '^Demo\s+', '')
where actor_name ~ '^Demo\s+(Sales Officer|Team Leader|Sales Manager|Back Office|Insurance|Accounts|Finance Officer|Cashier|Accessories|Security|Administrator)$';

update public.booking_payments
set forwarded_by_name = regexp_replace(forwarded_by_name, '^Demo\s+', '')
where forwarded_by_name like 'Demo %';

update public.finance_ledger_entries
set
  updated_by_name = case when updated_by_name like 'Demo %' then regexp_replace(updated_by_name, '^Demo\s+', '') else updated_by_name end,
  month_closed_by_name = case when month_closed_by_name like 'Demo %' then regexp_replace(month_closed_by_name, '^Demo\s+', '') else month_closed_by_name end
where updated_by_name like 'Demo %'
   or month_closed_by_name like 'Demo %';

update public.month_end_closings
set
  closed_by_name = case when closed_by_name like 'Demo %' then regexp_replace(closed_by_name, '^Demo\s+', '') else closed_by_name end,
  reopened_by_name = case when reopened_by_name like 'Demo %' then regexp_replace(reopened_by_name, '^Demo\s+', '') else reopened_by_name end
where closed_by_name like 'Demo %'
   or reopened_by_name like 'Demo %';

update public.delivery_records
set security_officer_name = regexp_replace(security_officer_name, '^Demo\s+', '')
where security_officer_name like 'Demo %';
