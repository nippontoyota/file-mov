import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { Pool } from 'pg';

const client = () =>
  createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

const serviceClient = () =>
  createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let checks = 0;
const check = (cond, label) => {
  assert.ok(cond, label);
  checks++;
};
const ok = r => {
  assert.ifError(r.error);
  return r.data;
};

async function loginDemo(email) {
  const c = client();
  ok(await c.auth.signInWithPassword({ email, password: 'test' }));
  return c;
}

const BRANCH_KALAMASSERY = 'b1000000-0000-0000-0000-000000000001';
const createdBookingIds = [];
const createdEventIds = [];
const createdMatrixIds = [];
const createdPoolKeys = [];

try {
  const sm = await loginDemo('sm@test.com');
  const so = await loginDemo('so@test.com');
  const bo = await loginDemo('bo@test.com');
  const svc = serviceClient();

  const soUser = await so.auth.getUser();
  const { rows: teamRows } = await pool.query(
    'select id from public.teams where branch_id = $1 limit 1',
    [BRANCH_KALAMASSERY],
  );
  const teamId = teamRows[0]?.id;
  check(Boolean(teamId), 'Active Kalamassery team resolved');

  const tag = randomUUID().slice(0, 6).toUpperCase();
  const orderA = `ORD-SB-A-${tag}`;
  const orderB = `ORD-SB-B-${tag}`;
  const orderC = `ORD-SB-C-${tag}`;
  const unmatchedOrder = `ORD-NO-MATCH-${tag}`;

  async function seedSmReviewBooking(orderId, requestedDiscount, withVerifiedBalance = false) {
    const bookingPayload = {
      customer_name: `SM Test ${orderId}`,
      booking_number: orderId,
      model: 'HyCross',
      suffix_1: 'ZX(7S)',
      colour_1: 'Attitude Black',
      requested_discount: String(requestedDiscount),
    };
    const { rows } = await pool.query(
      `insert into public.bookings(branch_id, team_id, so_id, so_name, state, revision, data)
       values($1, $2, $3, 'Demo Sales Officer', 'sm_review', 1, $4::jsonb)
       returning id`,
      [BRANCH_KALAMASSERY, teamId, soUser.data.user.id, JSON.stringify(bookingPayload)],
    );
    const id = rows[0].id;
    createdBookingIds.push(id);

    await pool.query(
      `insert into public.booking_versions(booking_id, revision, form_version, data, actor_id, actor_name)
       values($1, 1, 1, $2::jsonb, $3, 'Demo Sales Officer')`,
      [id, JSON.stringify(bookingPayload), soUser.data.user.id],
    );

    await pool.query(
      `insert into public.sales_submissions(
         booking_id, file_revision, sent_by, tl_approved_at, tl_approver_name,
         tl_address_status, tl_aadhaar_status, tl_pan_status, tl_checked_at, proposed_discount
       )
       values($1, 1, $2, now(), 'Demo Team Leader', 'right', 'right', 'right', now(), $3)`,
      [id, soUser.data.user.id, requestedDiscount],
    );

    if (withVerifiedBalance) {
      await pool.query(
        `insert into public.booking_payments(booking_id, branch_id, payment_type, amount, payment_method, reference_no, status, receipt_no, verified_by, verified_at, created_by)
         values($1, $2, 'balance_payment', 1200000, 'neft_rtgs', $3, 'verified', $4, $5, now(), $5)`,
        [id, BRANCH_KALAMASSERY, `NEFT-${tag}`, `RCP-${tag}`, soUser.data.user.id],
      );
    }

    return id;
  }

  const bookingA = await seedSmReviewBooking(orderA, 25000, false);
  const bookingB = await seedSmReviewBooking(orderB, 15000, true);
  const bookingC = await seedSmReviewBooking(orderC, 30000, false);

  // 1. Unauthorized role checks
  const soVerify = await so.rpc('verify_discount_sm', {
    p_operation: randomUUID(),
    p_booking: bookingA,
    p_revision: 1,
    p_approved_discount: 25000,
    p_existing_customer: false,
    p_remarks: 'Unauthorized test',
  });
  check(Boolean(soVerify.error && soVerify.error.message.includes('forbidden')), 'SO rejected from verify_discount_sm');

  const boVerify = await bo.rpc('verify_discount_sm', {
    p_operation: randomUUID(),
    p_booking: bookingA,
    p_revision: 1,
    p_approved_discount: 25000,
    p_existing_customer: false,
    p_remarks: 'Unauthorized test',
  });
  check(Boolean(boVerify.error && boVerify.error.message.includes('forbidden')), 'BO rejected from verify_discount_sm');

  const soSync = await so.rpc('sync_stock_block_by_order', {
    p_operation: randomUUID(),
    p_branch: BRANCH_KALAMASSERY,
    p_order_id: orderA,
    p_vin: `MBJTESTA${tag}0001`,
  });
  check(Boolean(soSync.error && soSync.error.message.includes('forbidden')), 'SO rejected from sync_stock_block_by_order');

  const smWebhookAttempt = await sm.rpc('ingest_stock_block_webhook', {
    p_branch: BRANCH_KALAMASSERY,
    p_order_id: orderA,
    p_vin: `MBJTESTA${tag}0001`,
  });
  check(Boolean(smWebhookAttempt.error), 'Authenticated SM user blocked from service-only ingest_stock_block_webhook');

  // 1B. Manual VIN fallback (allocate_vehicle_sm) rigidly blocked before SM verifies & signs discount
  const prematureAllocateAttempt = await sm.rpc('allocate_vehicle_sm', {
    p_operation: randomUUID(),
    p_booking: bookingA,
    p_revision: 1,
    p_allocation_ref: `MBJTESTA${tag}0001`,
  });
  check(
    Boolean(prematureAllocateAttempt.error && prematureAllocateAttempt.error.message.includes('discount_verification_required')),
    'allocate_vehicle_sm blocked before SM verifies and signs off discount',
  );

  // 2. Booking A: Stock Block FIRST via webhook (with messy case/spacing), Discount Verification SECOND
  const vinA = `MBJTESTA${tag}0001`;
  const webhookMatchA = ok(
    await svc.rpc('ingest_stock_block_webhook', {
      p_branch: BRANCH_KALAMASSERY,
      p_order_id: `  ${orderA.toLowerCase()} `,
      p_vin: vinA,
      p_engine_no: `M20A-${tag}1`,
      p_block_ref: `SB-${tag}-A`,
      p_event_type: 'blocked',
    }),
  );
  if (webhookMatchA?.event_id) createdEventIds.push(webhookMatchA.event_id);
  check(webhookMatchA.match_status === 'matched' && webhookMatchA.booking_id === bookingA, 'Webhook matched Booking A case-insensitively by Order ID');

  const { rows: afterStockA } = await pool.query(
    `select b.state, b.revision, s.allocation_ref, s.engine_no, s.stock_block_ref, s.stock_block_source
     from public.bookings b join public.sales_submissions s on s.booking_id = b.id where b.id = $1`,
    [bookingA],
  );
  check(afterStockA[0].allocation_ref === vinA, 'Booking A received matched VIN/Chassis');
  check(afterStockA[0].engine_no === `M20A-${tag}1`, 'Booking A received matched Engine No.');
  check(afterStockA[0].stock_block_source === 'stock_blocking_app', 'Booking A recorded stock_blocking_app source');
  check(afterStockA[0].state === 'sm_review', 'Booking A stays in sm_review until SM discount is verified');

  // SM verifies discount on Booking A -> should now advance to allocated
  ok(
    await sm.rpc('verify_discount_sm', {
      p_operation: randomUUID(),
      p_booking: bookingA,
      p_revision: Number(afterStockA[0].revision),
      p_approved_discount: 20000,
      p_existing_customer: true,
      p_remarks: 'Approved Rs 20,000 loyalty + cash discount',
    }),
  );

  const { rows: afterDiscountA } = await pool.query(
    `select b.state, b.data, s.approved_discount, s.discount_verified_at, f.dealer_discount
     from public.bookings b
     join public.sales_submissions s on s.booking_id = b.id
     left join public.finance_ledger_entries f on f.booking_id = b.id
     where b.id = $1`,
    [bookingA],
  );
  check(afterDiscountA[0].state === 'allocated', 'Booking A auto-advanced to allocated once discount verified');
  check(Number(afterDiscountA[0].approved_discount) === 20000, 'Booking A approved_discount persisted as 20000');
  check(Boolean(afterDiscountA[0].discount_verified_at), 'Booking A discount_verified_at timestamp recorded');
  check(afterDiscountA[0].data.existing_customer === 'yes', 'Booking A existing_customer updated on booking JSON');
  check(Number(afterDiscountA[0].dealer_discount) === 20000, 'Booking A Side 3 dealer_discount synced to 20000');

  // 3. Booking B: Negative split & partial validations, then Split (TKM/Nippon) + Partial Invoice -> Unmatched Order ID -> Re-link -> advances straight to bo_review
  const badSplitAttempt = await sm.rpc('verify_discount_sm', {
    p_operation: randomUUID(),
    p_booking: bookingB,
    p_revision: 1,
    p_approved_discount: 15000,
    p_existing_customer: false,
    p_tkm_share: 8000,
    p_nippon_share: 5000,
    p_invoice_treatment: 'full',
  });
  check(
    Boolean(badSplitAttempt.error && badSplitAttempt.error.message.includes('discount_split_mismatch')),
    'SM rejected when TKM Share + Nippon Share does not equal Total Approved Discount',
  );

  const badPartialAttempt = await sm.rpc('verify_discount_sm', {
    p_operation: randomUUID(),
    p_booking: bookingB,
    p_revision: 1,
    p_approved_discount: 15000,
    p_existing_customer: false,
    p_tkm_share: 10000,
    p_nippon_share: 5000,
    p_invoice_treatment: 'partial',
    p_invoice_deduction: 15000,
  });
  check(
    Boolean(badPartialAttempt.error && badPartialAttempt.error.message.includes('invalid_partial_deduction')),
    'SM rejected when partial invoice deduction equals or exceeds total discount',
  );

  // 1b. SM-only Monthly Scheme Matrix & KITTY Pool RPCs
  const testMonthYm = '2099-12';
  const soMatrixAttempt = await so.rpc('upsert_sm_scheme_matrix', {
    p_branch: BRANCH_KALAMASSERY,
    p_month_ym: testMonthYm,
    p_model: 'HyCross',
    p_suffix: 'ZX(7S)',
  });
  check(Boolean(soMatrixAttempt.error && soMatrixAttempt.error.message.includes('forbidden')), 'SO rejected from upsert_sm_scheme_matrix');

  const boPoolAttempt = await bo.rpc('upsert_sm_kitty_pool', {
    p_branch: BRANCH_KALAMASSERY,
    p_month_ym: testMonthYm,
    p_opening_balance: 50000,
  });
  check(Boolean(boPoolAttempt.error && boPoolAttempt.error.message.includes('forbidden')), 'BO rejected from upsert_sm_kitty_pool');

  const testMatrixId = ok(
    await sm.rpc('upsert_sm_scheme_matrix', {
      p_branch: BRANCH_KALAMASSERY,
      p_month_ym: testMonthYm,
      p_model: 'HyCross',
      p_suffix: 'ZX(7S)',
      p_so_limit: 10000,
      p_tl_limit: 20000,
      p_sm_limit: 30000,
      p_management_budget: 35000,
      p_kitty_allowance: 30000,
      p_scheme_rules: [
        { key: 'ntl', label: 'NTL', max_amount: 10000, tkm_pct: 50, requires_proof: false, auto_apply_all_units: true },
        { key: 'loyalty_bonus', label: 'Loyalty Bonus', max_amount: 10000, tkm_pct: 50, requires_proof: true, proof_label: 'Old RC Book' },
      ],
    }),
  );
  if (testMatrixId) createdMatrixIds.push(testMatrixId);

  const soBulkAttempt = await so.rpc('bulk_upsert_sm_scheme_matrices', {
    p_branch: BRANCH_KALAMASSERY,
    p_month_ym: testMonthYm,
    p_rows: [
      { model: 'Glanza', suffix: 'V AMT', so_limit: 5000, tl_limit: 10000, sm_limit: 15000, management_budget: 20000, kitty_allowance: 15000 },
    ],
    p_overwrite: true,
  });
  check(Boolean(soBulkAttempt.error && soBulkAttempt.error.message.includes('forbidden')), 'SO rejected from bulk_upsert_sm_scheme_matrices');

  const bulkRows = [
    {
      model: 'Glanza',
      suffix: 'V AMT',
      so_limit: 5000,
      tl_limit: 10000,
      sm_limit: 15000,
      management_budget: 20000,
      kitty_allowance: 15000,
      scheme_rules: [{ key: 'ntl', label: 'NTL', max_amount: 5000, tkm_pct: 50, requires_proof: false, auto_apply_all_units: true }],
    },
    {
      model: 'Fortuner',
      suffix: '4x2 AT',
      so_limit: 12000,
      tl_limit: 25000,
      sm_limit: 35000,
      management_budget: 45000,
      kitty_allowance: 35000,
      scheme_rules: [{ key: 'loyalty_bonus', label: 'Loyalty Bonus', max_amount: 15000, tkm_pct: 50, requires_proof: true, proof_label: 'Old RC Book' }],
    },
  ];
  const bulkFirst = ok(
    await sm.rpc('bulk_upsert_sm_scheme_matrices', {
      p_branch: BRANCH_KALAMASSERY,
      p_month_ym: testMonthYm,
      p_rows: bulkRows,
      p_overwrite: true,
    }),
  );
  check(bulkFirst.inserted === 2 && bulkFirst.updated === 0 && bulkFirst.skipped === 0, 'bulk_upsert_sm_scheme_matrices inserted 2 new rows');

  const bulkSkip = ok(
    await sm.rpc('bulk_upsert_sm_scheme_matrices', {
      p_branch: BRANCH_KALAMASSERY,
      p_month_ym: testMonthYm,
      p_rows: bulkRows,
      p_overwrite: false,
    }),
  );
  check(bulkSkip.inserted === 0 && bulkSkip.updated === 0 && bulkSkip.skipped === 2, 'bulk_upsert_sm_scheme_matrices skipped 2 existing rows when p_overwrite=false');

  const bulkUpdate = ok(
    await sm.rpc('bulk_upsert_sm_scheme_matrices', {
      p_branch: BRANCH_KALAMASSERY,
      p_month_ym: testMonthYm,
      p_rows: bulkRows,
      p_overwrite: true,
    }),
  );
  check(bulkUpdate.inserted === 0 && bulkUpdate.updated === 2 && bulkUpdate.skipped === 0, 'bulk_upsert_sm_scheme_matrices updated 2 existing rows when p_overwrite=true');

  // Verify SO can read non-sensitive catalog via get_branch_discount_catalog without exposing SM/Management budgets
  const soCatalog = ok(
    await so.rpc('get_branch_discount_catalog', {
      p_branch: BRANCH_KALAMASSERY,
      p_month_ym: testMonthYm,
    }),
  );
  check(Array.isArray(soCatalog) && soCatalog.length === 3, 'SO read 3 active rules via safe get_branch_discount_catalog');
  check(
    soCatalog[0].management_budget === undefined && soCatalog[0].kitty_allowance === undefined && soCatalog[0].so_limit !== undefined,
    'get_branch_discount_catalog omits confidential SM/Management/KITTY budgets from SO projection',
  );

  // Verify SO is blocked from apply_sm_schemes_everywhere_month while SM propagates custom scheme cleanly
  const soPropAttempt = await so.rpc('apply_sm_schemes_everywhere_month', {
    p_branch: BRANCH_KALAMASSERY,
    p_month_ym: testMonthYm,
    p_scheme_rules: [{ key: 'doctor_bonus', label: 'Doctor Bonus', max_amount: 8000, tkm_pct: 50, pinned_to_so: true, enabled: true }],
  });
  check(Boolean(soPropAttempt.error && soPropAttempt.error.message.includes('forbidden')), 'SO rejected from apply_sm_schemes_everywhere_month');

  const smPropRes = ok(
    await sm.rpc('apply_sm_schemes_everywhere_month', {
      p_branch: BRANCH_KALAMASSERY,
      p_month_ym: testMonthYm,
      p_scheme_rules: [
        { key: 'ntl', label: 'NTL', max_amount: 99999, tkm_pct: 50, requires_proof: false, auto_apply_all_units: true, pinned_to_so: true, enabled: true },
        { key: 'doctor_bonus', label: 'Doctor Bonus', description: 'Medical ID', max_amount: 8000, tkm_pct: 50, requires_proof: true, proof_label: 'Medical ID', pinned_to_so: true, enabled: true },
      ],
      p_source_model: 'HyCross',
      p_source_suffix: 'ZX(7S)',
      p_overwrite_caps: false,
    }),
  );
  check(smPropRes.updated_rules === 2, 'SM apply_sm_schemes_everywhere_month updated the other 2 rules in month');

  const glanzaAfterProp = await pool.query(
    `select scheme_rules from public.sm_monthly_scheme_matrices where branch_id = $1 and month_ym = $2 and lower(model) = 'glanza'`,
    [BRANCH_KALAMASSERY, testMonthYm],
  );
  const glanzaRules = glanzaAfterProp.rows[0]?.scheme_rules || [];
  const glanzaNtl = glanzaRules.find((r) => r.key === 'ntl');
  const glanzaDoc = glanzaRules.find((r) => r.key === 'doctor_bonus');
  check(
    Number(glanzaNtl?.max_amount) === 5000 && glanzaDoc?.label === 'Doctor Bonus' && Number(glanzaDoc?.max_amount) === 8000 && glanzaDoc?.pinned_to_so === true,
    'apply_sm_schemes_everywhere_month added Doctor Bonus to Glanza while preserving Glanza existing NTL cap (5000)',
  );

  ok(
    await sm.rpc('upsert_sm_kitty_pool', {
      p_branch: BRANCH_KALAMASSERY,
      p_month_ym: testMonthYm,
      p_opening_balance: 25000,
      p_carry_forward: false,
      p_notes: 'Automated test pool',
    }),
  );
  createdPoolKeys.push({ branchId: BRANCH_KALAMASSERY, monthYm: testMonthYm });

  ok(
    await sm.rpc('verify_discount_sm', {
      p_operation: randomUUID(),
      p_booking: bookingB,
      p_revision: 1,
      p_approved_discount: 15000,
      p_existing_customer: false,
      p_remarks: 'Standard scheme + Loyalty split',
      p_tkm_share: 10000,
      p_nippon_share: 5000,
      p_invoice_treatment: 'partial',
      p_invoice_deduction: 9000,
      p_discount_items: [
        { key: 'ntl', label: 'NTL', amount: 8000 },
        { key: 'loyalty_bonus', label: 'Loyalty Bonus', amount: 7000 },
      ],
      p_matrix_id: testMatrixId,
      p_authority_tier: 'within_tl',
      p_threshold_limit: 30000,
      p_dealer_scheme_share: 5000,
      p_kitty_delta: 15000,
      p_subvention_share: 0,
      p_claim_proof_status: 'pending_proof',
    }),
  );

  const { rows: splitRowsB } = await pool.query(
    `select s.approved_discount, s.sm_tkm_share, s.sm_nippon_share,
            s.sm_authority_tier, s.sm_kitty_delta, s.sm_claim_proof_status, s.sm_matrix_id,
            s.discount_invoice_treatment, s.discount_invoice_deduction, s.discount_off_invoice, s.discount_items,
            f.tkm_target, f.dealer_discount,
            k.amount as kitty_ledger_amount, k.entry_type as kitty_entry_type
     from public.sales_submissions s
     left join public.finance_ledger_entries f on f.booking_id = s.booking_id
     left join public.sm_kitty_ledger_entries k on k.booking_id = s.booking_id
     where s.booking_id = $1`,
    [bookingB],
  );
  check(Number(splitRowsB[0].sm_tkm_share) === 10000, 'Booking B persisted SM TKM Share = 10000');
  check(Number(splitRowsB[0].sm_nippon_share) === 5000, 'Booking B persisted SM Nippon Share = 5000');
  check(splitRowsB[0].sm_matrix_id === testMatrixId, 'Booking B linked to monthly scheme matrix snapshot');
  check(splitRowsB[0].sm_authority_tier === 'within_tl', 'Booking B recorded authority tier');
  check(Number(splitRowsB[0].sm_kitty_delta) === 15000, 'Booking B recorded +15000 saved to KITTY');
  check(splitRowsB[0].sm_claim_proof_status === 'pending_proof', 'Booking B flagged Old RC Book proof pending');
  check(Number(splitRowsB[0].kitty_ledger_amount) === 15000 && splitRowsB[0].kitty_entry_type === 'deal_surplus', 'KITTY ledger atomically recorded +15000 deal_surplus');
  check(splitRowsB[0].discount_invoice_treatment === 'partial', 'Booking B recorded partial invoice treatment');
  check(Number(splitRowsB[0].discount_invoice_deduction) === 9000, 'Booking B recorded Rs. 9,000 invoice deduction');
  check(Number(splitRowsB[0].discount_off_invoice) === 6000, 'Booking B recorded Rs. 6,000 off-invoice balance');
  check(Array.isArray(splitRowsB[0].discount_items) && splitRowsB[0].discount_items.length === 2, 'Booking B persisted structured discount_items');
  check(Number(splitRowsB[0].tkm_target) === 10000 && Number(splitRowsB[0].dealer_discount) === 5000, 'Side 3 finance_ledger_entries synced tkm_target = 10000 & dealer_discount = 5000');

  ok(await sm.rpc('update_sm_claim_proof_status', { p_booking: bookingB, p_status: 'proof_ready', p_notes: 'Old RC Book verified' }));
  const { rows: claimUpdated } = await pool.query('select sm_claim_proof_status from public.sales_submissions where booking_id = $1', [bookingB]);
  check(claimUpdated[0].sm_claim_proof_status === 'proof_ready', 'SM updated Old RC Book proof status to proof_ready');

  const { rows: afterDiscountB } = await pool.query('select state from public.bookings where id = $1', [bookingB]);
  check(afterDiscountB[0].state === 'sm_review', 'Booking B stays in sm_review while awaiting stock block match');

  const unmatchedRes = ok(
    await sm.rpc('sync_stock_block_by_order', {
      p_operation: randomUUID(),
      p_branch: BRANCH_KALAMASSERY,
      p_order_id: unmatchedOrder,
      p_vin: `MBJTESTB${tag}0002`,
      p_engine_no: `M20A-${tag}2`,
      p_block_ref: `SB-${tag}-B`,
    }),
  );
  if (unmatchedRes?.event_id) createdEventIds.push(unmatchedRes.event_id);
  check(unmatchedRes.match_status === 'unmatched_order_id', 'Unknown Order ID logged as unmatched_order_id');

  const rematchRes = ok(
    await sm.rpc('rematch_stock_block_event', {
      p_operation: randomUUID(),
      p_event_id: unmatchedRes.event_id,
      p_booking: bookingB,
    }),
  );
  check(rematchRes.state === 'bo_review', 'Re-linked Booking B with verified balance jumps directly to bo_review');

  const { rows: evAfterRematch } = await pool.query(
    'select match_status, booking_id from public.stock_block_events where id = $1',
    [unmatchedRes.event_id],
  );
  check(
    evAfterRematch[0].match_status === 'matched' && evAfterRematch[0].booking_id === bookingB,
    'Unmatched stock block event marked matched after manual re-link',
  );

  // 4. Booking C: Return by SM reverts state to draft
  ok(
    await sm.rpc('return_booking_sm', {
      p_operation: randomUUID(),
      p_booking: bookingC,
      p_revision: 1,
      p_reason: 'Discount exceeds branch slab without loyalty docs',
    }),
  );
  const { rows: afterReturnC } = await pool.query('select state from public.bookings where id = $1', [bookingC]);
  check(afterReturnC[0].state === 'draft', 'SM return reverts booking from sm_review back to draft');

  console.log(`PASSED: ${checks} SM discount verification & Stock Blocking checks passed.`);
} finally {
  if (createdEventIds.length > 0) {
    await pool.query('delete from public.stock_block_events where id = any($1::uuid[])', [createdEventIds]);
  }
  if (createdBookingIds.length > 0) {
    await pool.query('delete from public.sm_kitty_ledger_entries where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.finance_ledger_entries where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.bo_preparations where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.booking_payments where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.sales_submissions where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.booking_versions where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.bookings where id = any($1::uuid[])', [createdBookingIds]);
  }
  if (createdMatrixIds.length > 0) {
    await pool.query('delete from public.sm_monthly_scheme_matrices where id = any($1::uuid[])', [createdMatrixIds]);
  }
  await pool.query('delete from public.sm_monthly_scheme_matrices where branch_id = $1 and month_ym = $2', [BRANCH_KALAMASSERY, '2099-12']);
  for (const pk of createdPoolKeys) {
    await pool.query('delete from public.sm_kitty_monthly_pools where branch_id = $1 and month_ym = $2', [pk.branchId, pk.monthYm]);
  }
  await pool.end();
}
