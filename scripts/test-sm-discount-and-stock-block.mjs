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
    }),
  );

  const { rows: splitRowsB } = await pool.query(
    `select s.approved_discount, s.sm_tkm_share, s.sm_nippon_share,
            s.discount_invoice_treatment, s.discount_invoice_deduction, s.discount_off_invoice, s.discount_items,
            f.tkm_target, f.dealer_discount
     from public.sales_submissions s
     left join public.finance_ledger_entries f on f.booking_id = s.booking_id
     where s.booking_id = $1`,
    [bookingB],
  );
  check(Number(splitRowsB[0].sm_tkm_share) === 10000, 'Booking B persisted SM TKM Share = 10000');
  check(Number(splitRowsB[0].sm_nippon_share) === 5000, 'Booking B persisted SM Nippon Share = 5000');
  check(splitRowsB[0].discount_invoice_treatment === 'partial', 'Booking B recorded partial invoice treatment');
  check(Number(splitRowsB[0].discount_invoice_deduction) === 9000, 'Booking B recorded Rs. 9,000 invoice deduction');
  check(Number(splitRowsB[0].discount_off_invoice) === 6000, 'Booking B recorded Rs. 6,000 off-invoice balance');
  check(Array.isArray(splitRowsB[0].discount_items) && splitRowsB[0].discount_items.length === 2, 'Booking B persisted structured discount_items');
  check(Number(splitRowsB[0].tkm_target) === 10000 && Number(splitRowsB[0].dealer_discount) === 5000, 'Side 3 finance_ledger_entries synced tkm_target = 10000 & dealer_discount = 5000');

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
    await pool.query('delete from public.finance_ledger_entries where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.bo_preparations where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.booking_payments where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.sales_submissions where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.booking_versions where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.bookings where id = any($1::uuid[])', [createdBookingIds]);
  }
  await pool.end();
}
