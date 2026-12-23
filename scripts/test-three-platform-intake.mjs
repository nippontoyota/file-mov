import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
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
const ok = (r) => {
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
const createdCtdmsIds = [];

try {
  const so = await loginDemo('so@test.com');
  const tl = await loginDemo('tl@test.com');
  const sm = await loginDemo('sm@test.com');
  const cashier = await loginDemo('cashier@test.com');
  const svc = serviceClient();

  const soUser = await so.auth.getUser();
  const { rows: memRows } = await pool.query(
    `select id, team_id from public.memberships where branch_id = $1 and staff_id = $2 and role = 'SO' and active limit 1`,
    [BRANCH_KALAMASSERY, soUser.data.user.id],
  );
  const soMembershipId = memRows[0]?.id;
  check(Boolean(soMembershipId), 'SO membership resolved');

  const tag = randomUUID().slice(0, 6).toUpperCase();
  const orderId = `ORD-3P-${tag}`;
  const vin = `MBJ3PVIN${tag}001`;
  const engineNo = `M20A-3P-${tag}`;
  const blockRef = `SB-3P-${tag}`;

  // 1. Unauthorized role blocked from CTDMS upsert
  const cashierAttempt = await cashier.rpc('upsert_ctdms_order', {
    p_branch: BRANCH_KALAMASSERY,
    p_order_id: orderId,
    p_customer_name: 'Unauthorized',
  });
  check(Boolean(cashierAttempt.error && cashierAttempt.error.message.includes('forbidden')), 'Cashier blocked from upserting CTDMS order');

  // 2. Service role ingests CTDMS order BEFORE booking file exists in portal
  const ctdmsId = ok(
    await svc.rpc('ingest_ctdms_order_webhook', {
      p_branch: BRANCH_KALAMASSERY,
      p_order_id: orderId,
      p_customer_name: 'Kummenchery Motors Test',
      p_communication_address: 'Pathadipalam, Kalamassery',
      p_contact_person: 'KK Ali',
      p_pin: '682033',
      p_booking_date: '2026-12-16',
      p_model: 'Innova HyCross',
      p_suffix: 'ZX(7S)',
      p_colour: 'Attitude Black',
      p_gst_billing: 'yes',
      p_registration_type: 'permanent',
    }),
  );
  createdCtdmsIds.push(ctdmsId);
  check(Boolean(ctdmsId), 'CTDMS order staged via webhook before SO opens portal file');

  // 3. Stock Blocking allots VIN for same Order ID BEFORE SO opens portal file -> logged as unmatched initially
  const preBlock = ok(
    await svc.rpc('ingest_stock_block_webhook', {
      p_branch: BRANCH_KALAMASSERY,
      p_order_id: orderId,
      p_vin: vin,
      p_engine_no: engineNo,
      p_block_ref: blockRef,
      p_event_type: 'blocked',
    }),
  );
  if (preBlock?.event_id) createdEventIds.push(preBlock.event_id);
  check(preBlock.match_status === 'unmatched_order_id', 'Pre-booking Stock Block cached as unmatched_order_id until SO opens file');

  // 4. SO creates booking draft WITHOUT customer_code or enquiry_number (only Order ID)
  const draftData = {
    booking_number: orderId,
    booking_date: '2026-12-16',
    customer_name: 'Kummenchery Motors Test',
    communication_address: 'Pathadipalam, Kalamassery',
    contact_person: 'KK Ali',
    pin: '682033',
    model: 'Innova HyCross',
    suffix_1: 'ZX(7S)',
    colour_1: 'Attitude Black',
    gst_billing: 'yes',
    registration_type: 'permanent',
    registration_same: 'no',
    requested_discount: '12000',
    existing_customer: 'no',
  };

  const bookingId = ok(
    await so.rpc('save_booking_draft', {
      p_operation: randomUUID(),
      p_membership: soMembershipId,
      p_data: draftData,
      p_confirmed: true,
    }),
  );
  createdBookingIds.push(bookingId);

  // Verify duplicate Order ID in same branch is rejected
  const dupAttempt = await so.rpc('save_booking_draft', {
    p_operation: randomUUID(),
    p_membership: soMembershipId,
    p_data: { ...draftData, booking_number: `  ${orderId.toLowerCase()} ` },
    p_confirmed: true,
  });
  check(Boolean(dupAttempt.error && dupAttempt.error.message.includes('duplicate_order_id')), 'Duplicate Order ID in same branch rejected');

  // Verify waiting Stock Block VIN was auto-claimed at draft creation
  const { rows: claimedSub } = await pool.query(
    `select allocation_ref, engine_no, stock_block_ref, stock_block_source from public.sales_submissions where booking_id = $1`,
    [bookingId],
  );
  check(claimedSub.length === 1 && claimedSub[0].allocation_ref === vin && claimedSub[0].engine_no === engineNo, 'Pre-existing Stock Block VIN & Engine auto-claimed at SO draft creation');

  const { rows: claimedEv } = await pool.query(
    `select match_status, booking_id from public.stock_block_events where id = $1`,
    [preBlock.event_id],
  );
  check(claimedEv[0].match_status === 'matched' && claimedEv[0].booking_id === bookingId, 'Pre-existing stock_block_events row transitioned to matched automatically');

  // 5. SO uploads Aadhaar & PAN, pays advance -> send_booking_to_tl works WITHOUT customer_code or enquiry_number and preserves Stock Block VIN!
  let rev = 1;
  const pdf = Buffer.from('%PDF-1.4\n% 3-Platform test\n%%EOF\n');
  const hash = createHash('sha256').update(pdf).digest('hex');
  const secret = (await pool.query('select secret from private.document_verifier')).rows[0].secret;
  const proof = (docId) => createHmac('sha256', secret).update(`${docId}:${hash}`).digest('hex');

  for (const kind of ['aadhaar', 'pan']) {
    const docId = ok(
      await so.rpc('reserve_booking_document', {
        p_operation: randomUUID(),
        p_booking: bookingId,
        p_revision: rev,
        p_kind: kind,
        p_filename: `${kind}.pdf`,
        p_mime: 'application/pdf',
        p_size: pdf.length,
        p_sha256: hash,
      }),
    );
    ok(await so.storage.from('booking-documents').upload(docId, pdf, { contentType: 'application/pdf' }));
    ok(await so.rpc('finalize_booking_document', { p_document: docId, p_revision: rev, p_attestation: proof(docId) }));
    rev++;
  }

  const advRcptDocId = ok(
    await cashier.rpc('reserve_booking_document', {
      p_operation: randomUUID(),
      p_booking: bookingId,
      p_revision: rev,
      p_kind: 'cashier_receipt',
      p_filename: 'adv_receipt.pdf',
      p_mime: 'application/pdf',
      p_size: pdf.length,
      p_sha256: hash,
    }),
  );
  ok(await cashier.storage.from('booking-documents').upload(advRcptDocId, pdf, { contentType: 'application/pdf' }));
  ok(await cashier.rpc('finalize_booking_document', { p_document: advRcptDocId, p_revision: rev, p_attestation: proof(advRcptDocId) }));
  rev++;
  ok(
    await cashier.rpc('issue_cashier_receipt', {
      p_operation: randomUUID(),
      p_booking: bookingId,
      p_payment_type: 'booking_advance',
      p_amount: 50000,
      p_method: 'upi',
      p_reference: 'UTR-3P-001',
      p_receipt_no: 'VRA-3P-001',
      p_receipt_document: advRcptDocId,
    }),
  );

  ok(await so.rpc('send_booking_to_tl', { p_operation: randomUUID(), p_booking: bookingId, p_revision: rev }));
  rev++;

  // Verify pre-claimed Stock Block VIN survived send_booking_to_tl
  const { rows: afterSendSub } = await pool.query(
    `select allocation_ref, stock_block_ref from public.sales_submissions where booking_id = $1`,
    [bookingId],
  );
  check(afterSendSub[0].allocation_ref === vin && afterSendSub[0].stock_block_ref === blockRef, 'Pre-claimed Stock Block VIN preserved across send_booking_to_tl');

  // 6. TL returns to SO -> verify Stock Block VIN ALSO survives TL return!
  ok(
    await tl.rpc('return_booking_tl', {
      p_operation: randomUUID(),
      p_booking: bookingId,
      p_revision: rev,
      p_reason: 'Check address PIN typo',
    }),
  );
  rev++;
  const { rows: afterReturnSub } = await pool.query(
    `select allocation_ref, tl_approved_at from public.sales_submissions where booking_id = $1`,
    [bookingId],
  );
  check(afterReturnSub[0].allocation_ref === vin && afterReturnSub[0].tl_approved_at === null, 'TL return preserves Stock Block VIN while clearing TL approval');

  // 7. Re-submit -> TL counter-checks Right -> SM verifies Discount -> auto-advances straight to allocated because VIN already matched!
  ok(await so.rpc('send_booking_to_tl', { p_operation: randomUUID(), p_booking: bookingId, p_revision: rev }));
  rev++;
  ok(await tl.rpc('receive_sales_file', { p_booking: bookingId, p_revision: rev }));
  ok(
    await tl.rpc('save_tl_counter_check', {
      p_operation: randomUUID(),
      p_booking: bookingId,
      p_revision: rev,
      p_data: draftData,
      p_address_status: 'right',
      p_aadhaar_status: 'right',
      p_pan_status: 'right',
    }),
  );
  rev++;
  ok(await tl.rpc('approve_booking_tl', { p_operation: randomUUID(), p_booking: bookingId, p_revision: rev }));
  rev++;

  ok(
    await sm.rpc('verify_discount_sm', {
      p_operation: randomUUID(),
      p_booking: bookingId,
      p_revision: rev,
      p_approved_discount: 10000,
      p_existing_customer: false,
      p_remarks: 'Verified discount; Stock Block VIN already attached',
    }),
  );

  const { rows: finalBk } = await pool.query('select state from public.bookings where id = $1', [bookingId]);
  check(finalBk[0].state === 'allocated', 'SM discount verification auto-advanced to allocated using pre-claimed Stock Block VIN');

  console.log(`PASSED: ${checks} Three-Platform (CTDMS + Stock Blocking + Portal) Order ID integration tests passed.`);
} finally {
  if (createdEventIds.length > 0) {
    await pool.query('delete from public.stock_block_events where id = any($1::uuid[])', [createdEventIds]);
  }
  if (createdCtdmsIds.length > 0) {
    await pool.query('delete from public.ctdms_orders where id = any($1::uuid[])', [createdCtdmsIds]);
  }
  if (createdBookingIds.length > 0) {
    await pool.query('delete from public.booking_payments where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.finance_ledger_entries where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.booking_documents where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.sales_submissions where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.booking_versions where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.bookings where id = any($1::uuid[])', [createdBookingIds]);
  }
  await pool.end();
}
