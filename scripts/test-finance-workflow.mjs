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
let testBookingId = null;
let testUnverifiedPayId = null;
let testVerifiedPayId = null;
let testDoPayId = null;
const testPeriodYm = '2099-12';

try {
  const fin = await loginDemo('fin@test.com');
  const so = await loginDemo('so@test.com');
  const cashier = await loginDemo('cashier@test.com');
  const acc = await loginDemo('acc@test.com');

  // 1. Verify Finance membership exists
  const finProfile = await fin.from('memberships').select('branch_id,role,active').eq('role', 'Finance').maybeSingle();
  check(finProfile.data?.branch_id === BRANCH_KALAMASSERY && finProfile.data?.active, 'Finance Officer membership active in Kalamassery');

  // 2. Seed synthetic booking + unverified/verified payments via privileged test setup
  const soUser = await so.auth.getUser();
  const { rows: teamRows } = await pool.query(
    "select id from public.teams where branch_id = $1 limit 1",
    [BRANCH_KALAMASSERY],
  );
  const teamId = teamRows[0]?.id;
  check(Boolean(teamId), 'Branch team available for synthetic fixture');

  const bkData = JSON.stringify({
    customer_name: 'Finance Test Customer',
    booking_number: `FIN-TST-${randomUUID().slice(0, 6)}`,
    model: 'Innova HyCross',
    suffix_1: 'ZX',
    colour_1: 'Attitude Black',
  });
  const { rows: bkRows } = await pool.query(
    `insert into public.bookings(branch_id, team_id, so_id, so_name, state, data)
     values($1, $2, $3, 'Demo Sales Officer', 'bo_review', $4::jsonb)
     returning id`,
    [BRANCH_KALAMASSERY, teamId, soUser.data.user.id, bkData],
  );
  testBookingId = bkRows[0].id;

  await pool.query(
    `insert into public.booking_versions(booking_id, revision, data, actor_id, actor_name)
     values($1, 1, $2::jsonb, $3, 'Demo Sales Officer')`,
    [testBookingId, bkData, soUser.data.user.id],
  );
  await pool.query(
    `insert into public.sales_submissions(booking_id, file_revision, sent_by)
     values($1, 1, $2)`,
    [testBookingId, soUser.data.user.id],
  );

  const { rows: payRows1 } = await pool.query(
    `insert into public.booking_payments(booking_id, branch_id, payment_type, amount, payment_method, reference_no, status, created_by)
     values($1, $2, 'booking_advance', 50000, 'upi', 'UPI-FIN-UNV', 'pending_verification', $3)
     returning id`,
    [testBookingId, BRANCH_KALAMASSERY, soUser.data.user.id],
  );
  testUnverifiedPayId = payRows1[0].id;

  const { rows: payRows2 } = await pool.query(
    `insert into public.booking_payments(booking_id, branch_id, payment_type, amount, payment_method, reference_no, status, receipt_no, verified_by, verified_at, created_by)
     values($1, $2, 'balance_payment', 1500000, 'card', 'CARD-FIN-VER', 'verified', 'RCP-FIN-TEST-1', $3, now(), $3)
     returning id`,
    [testBookingId, BRANCH_KALAMASSERY, soUser.data.user.id],
  );
  testVerifiedPayId = payRows2[0].id;

  // 3. Unauthorized callers blocked from Finance RPCs
  const unauthForward = await cashier.rpc('forward_receipts_to_accounts', {
    p_operation: randomUUID(),
    p_payment_ids: [testVerifiedPayId],
  });
  check(Boolean(unauthForward.error && unauthForward.error.message.includes('forbidden')), 'Cashier blocked from forwarding receipts to Accounts');

  const soSaveLedger = await so.rpc('save_finance_ledger_entry', {
    p_booking: testBookingId,
    p_payload: { finance_commission: 10000 },
  });
  check(Boolean(soSaveLedger.error && soSaveLedger.error.message.includes('forbidden')), 'SO blocked from saving Side 3 ledger entries');

  // 4. Unverified payment cannot be forwarded by Finance
  const unverifiedAttempt = await fin.rpc('forward_receipts_to_accounts', {
    p_operation: randomUUID(),
    p_payment_ids: [testUnverifiedPayId],
  });
  check(
    Boolean(unverifiedAttempt.error && unverifiedAttempt.error.message.includes('payment_not_verified')),
    'Finance blocked from forwarding unverified payment receipt',
  );

  // 5. Verified payment forwards atomically + Accounts sees forwarded timestamp
  const fwdOp = randomUUID();
  const fwdRes = ok(
    await fin.rpc('forward_receipts_to_accounts', {
      p_operation: fwdOp,
      p_payment_ids: [testVerifiedPayId],
      p_batch_ref: 'BATCH-TEST-01',
      p_notes: 'Cleared in bank',
    }),
  );
  check(fwdRes === 1, 'Verified payment forwarded to Accounts (count = 1)');

  const fwdRetry = ok(
    await fin.rpc('forward_receipts_to_accounts', {
      p_operation: fwdOp,
      p_payment_ids: [testVerifiedPayId],
      p_batch_ref: 'BATCH-TEST-01',
      p_notes: 'Cleared in bank',
    }),
  );
  check(fwdRetry === 0, 'Duplicate forward retry safely deduplicated');

  const accReadPay = ok(
    await acc.from('booking_payments').select('forwarded_to_accounts_at,finance_batch_ref').eq('id', testVerifiedPayId).single(),
  );
  check(Boolean(accReadPay.forwarded_to_accounts_at) && accReadPay.finance_batch_ref === 'BATCH-TEST-01', 'Accounts sees Finance-forwarded receipt metadata');

  // 6. Bank Loan DO starts pending Cashier receipt -> blocks Finance forward -> Cashier verifies DO with Official Receipt -> Finance forwards -> SO records customer chunk
  testDoPayId = ok(
    await fin.rpc('record_finance_disbursement_receipt', {
      p_operation: randomUUID(),
      p_booking: testBookingId,
      p_amount: 1200000,
      p_method: 'finance_do',
      p_reference: 'HDFC-DO-9991',
      p_notes: 'Disbursed DO awaiting Cashier Official Receipt',
    }),
  );
  check(Boolean(testDoPayId), 'Bank Loan DO triggered cleanly to Cashier queue');

  const doBeforeVerify = await pool.query(
    'select status, receipt_no, forwarded_to_accounts_at from public.booking_payments where id = $1',
    [testDoPayId],
  );
  check(
    doBeforeVerify.rows[0]?.status === 'pending_verification' &&
      doBeforeVerify.rows[0]?.receipt_no === null &&
      doBeforeVerify.rows[0]?.forwarded_to_accounts_at === null,
    'Triggered Bank DO starts pending_verification without Finance bypass receipt',
  );

  const unverifiedDoForward = await fin.rpc('forward_receipts_to_accounts', {
    p_operation: randomUUID(),
    p_payment_ids: [testDoPayId],
  });
  check(
    Boolean(unverifiedDoForward.error && unverifiedDoForward.error.message.includes('payment_not_verified')),
    'Finance blocked from forwarding Bank DO before Cashier Official Receipt',
  );

  const cashierUser = await cashier.auth.getUser();
  const { rows: doDocRows } = await pool.query(
    `insert into public.booking_documents(booking_id, kind, version, owner_snapshot, filename, mime_type, byte_size, sha256, status, uploaded_by, finalized_at)
     values($1, 'cashier_receipt', 1, '{}'::jsonb, 'do_receipt.pdf', 'application/pdf', 1024, repeat('a', 64), 'ready', $2, now())
     returning id`,
    [testBookingId, cashierUser.data.user.id],
  );
  const doReceiptDocId = doDocRows[0].id;

  const verifiedDoRes = ok(
    await cashier.rpc('verify_booking_payment', {
      p_operation: randomUUID(),
      p_payment_id: testDoPayId,
      p_receipt_no: 'VRA/CSH/DO-02',
      p_proof_document: doReceiptDocId,
    }),
  );
  check(Boolean(verifiedDoRes), 'Cashier verified Bank DO with mandatory Official Receipt scan');

  const fwdDoCount = ok(
    await fin.rpc('forward_receipts_to_accounts', {
      p_operation: randomUUID(),
      p_payment_ids: [testDoPayId],
      p_batch_ref: 'BATCH-DO-01',
      p_notes: 'DO Verified by Cashier and forwarded to Accounts',
    }),
  );
  check(fwdDoCount === 1, 'Finance forwarded Cashier-verified Bank DO to Accounts');

  // Also test SO recording a Customer Payment Chunk (balance_payment / neft_rtgs) in sm_review/allocated/bo_review -> Cashier verifies
  const soChunkId = ok(
    await so.rpc('record_booking_payment', {
      p_operation: randomUUID(),
      p_booking: testBookingId,
      p_amount: 300000,
      p_method: 'neft_rtgs',
      p_reference: 'UTR-CHUNK-001',
      p_payment_type: 'balance_payment',
    }),
  );
  check(Boolean(soChunkId), 'SO recorded Customer Payment Chunk (neft_rtgs) to Cashier queue');

  // 7. Save Side 3 Commercial Ledger & verify computed NETT + RLS protection
  ok(
    await fin.rpc('save_finance_ledger_entry', {
      p_booking: testBookingId,
      p_payload: {
        finance_company: 'HDFC Bank',
        finance_commission: 25000,
        finance_subvention: 5000,
        insurance_commission: 8000,
        tkm_target: 15000,
        incentive_so: 4000,
        dealer_discount: 3000,
      },
    }),
  );

  const ledgerCheck = ok(
    await fin.from('finance_ledger_entries').select('finance_balance,nett_profit').eq('booking_id', testBookingId).single(),
  );
  check(
    Number(ledgerCheck.finance_balance) === 20000 && Number(ledgerCheck.nett_profit) === 36000,
    'Side 3 ledger balance (20000) and NETT profit (36000) computed accurately',
  );

  const soLedgerRead = ok(
    await so.from('finance_ledger_entries').select('*').eq('booking_id', testBookingId),
  );
  check(Array.isArray(soLedgerRead) && soLedgerRead.length === 0, 'SO cannot read Side 3 commercial profit entries under RLS');

  // 8. Month-End Closing locks file; Reopening unlocks with reason
  const closingId = ok(
    await fin.rpc('close_finance_month', {
      p_operation: randomUUID(),
      p_branch: BRANCH_KALAMASSERY,
      p_period_ym: testPeriodYm,
      p_cohort_basis: 'invoice_date',
      p_booking_ids: [testBookingId],
      p_notes: 'Test month close',
      p_snapshot: { test: true },
    }),
  );
  check(Boolean(closingId), 'Month-end close recorded');

  const lockedEditAttempt = await fin.rpc('save_finance_ledger_entry', {
    p_booking: testBookingId,
    p_payload: { finance_commission: 99999 },
  });
  check(
    Boolean(lockedEditAttempt.error && lockedEditAttempt.error.message.includes('month_locked')),
    'Locked month prevents modifying Side 3 ledger entries',
  );

  const shortReasonAttempt = await fin.rpc('reopen_finance_month', {
    p_operation: randomUUID(),
    p_branch: BRANCH_KALAMASSERY,
    p_period_ym: testPeriodYm,
    p_reason: 'ok',
  });
  check(
    Boolean(shortReasonAttempt.error && shortReasonAttempt.error.message.includes('reason_required')),
    'Reopening month requires audit reason >= 3 chars',
  );

  ok(
    await fin.rpc('reopen_finance_month', {
      p_operation: randomUUID(),
      p_branch: BRANCH_KALAMASSERY,
      p_period_ym: testPeriodYm,
      p_reason: 'Synthetic test cleanup verification',
    }),
  );

  ok(
    await fin.rpc('save_finance_ledger_entry', {
      p_booking: testBookingId,
      p_payload: { finance_commission: 26000, finance_subvention: 5000 },
    }),
  );
  check(true, 'Reopened month allows editing Side 3 ledger entries again');

  // 9. Financing Type Conversion Tracking (In-House Ideal / Cash / Outer Finance)
  check(
    (await so.rpc('save_finance_deal_type', {
      p_operation: randomUUID(), p_booking: testBookingId, p_finance_type: 'in_house',
    })).error?.code === '42501',
    'SO cannot execute save_finance_deal_type (Finance Officer / Admin only)',
  );

  check(
    (await fin.rpc('save_finance_deal_type', {
      p_operation: randomUUID(), p_booking: testBookingId, p_finance_type: 'cash',
    })).error?.code === '22023',
    'Cash Purchase requires mandatory reason dropdown selection',
  );

  check(
    (await fin.rpc('save_finance_deal_type', {
      p_operation: randomUUID(), p_booking: testBookingId, p_finance_type: 'outer', p_reason: 'lower_roi',
    })).error?.code === '22023',
    'Outer Finance requires mandatory Bank selection',
  );

  check(
    (await fin.rpc('save_finance_deal_type', {
      p_operation: randomUUID(), p_booking: testBookingId, p_finance_type: 'outer', p_outer_bank: 'HDFC Bank',
    })).error?.code === '22023',
    'Outer Finance requires mandatory Reason selection',
  );

  check(
    (await fin.rpc('save_finance_deal_type', {
      p_operation: randomUUID(), p_booking: testBookingId, p_finance_type: 'outer',
      p_outer_bank: 'State Bank of India (SBI)', p_reason: 'lower_roi', p_outer_roi: 75,
    })).error?.code === '22023',
    'Outer Finance rejects unrealistic ROI >= 50%',
  );

  ok(
    await fin.rpc('save_finance_deal_type', {
      p_operation: randomUUID(), p_booking: testBookingId, p_finance_type: 'cash',
      p_reason: 'own_funds', p_comments: 'Customer transferring full RTGS directly',
    }),
  );
  const cashRow = ok(
    await fin.from('finance_ledger_entries').select('finance_type,finance_non_inhouse_reason,outer_finance_bank,finance_case_comments').eq('booking_id', testBookingId).single(),
  );
  check(
    cashRow.finance_type === 'cash' && cashRow.finance_non_inhouse_reason === 'own_funds' && cashRow.outer_finance_bank === null,
    'Cash Purchase saved reason & comments cleanly',
  );

  ok(
    await fin.rpc('save_finance_deal_type', {
      p_operation: randomUUID(), p_booking: testBookingId, p_finance_type: 'outer',
      p_outer_bank: 'State Bank of India (SBI)', p_reason: 'lower_roi', p_outer_roi: 8.45,
      p_comments: 'SBI offered 8.45% floating with zero processing fee',
    }),
  );
  const outerRow = ok(
    await fin.from('finance_ledger_entries').select('finance_type,finance_non_inhouse_reason,outer_finance_bank,outer_finance_roi').eq('booking_id', testBookingId).single(),
  );
  check(
    outerRow.finance_type === 'outer' &&
    outerRow.outer_finance_bank === 'State Bank of India (SBI)' &&
    outerRow.finance_non_inhouse_reason === 'lower_roi' &&
    Number(outerRow.outer_finance_roi) === 8.45,
    'Outer Finance persisted bank, reason, and optional ROI % accurately',
  );

  ok(
    await fin.rpc('save_finance_deal_type', {
      p_operation: randomUUID(), p_booking: testBookingId, p_finance_type: 'in_house',
      p_comments: 'Converted to Nippon Toyota In-House TFS scheme',
    }),
  );
  const inHouseRow = ok(
    await fin.from('finance_ledger_entries').select('finance_type,finance_non_inhouse_reason,outer_finance_bank,outer_finance_roi').eq('booking_id', testBookingId).single(),
  );
  check(
    inHouseRow.finance_type === 'in_house' && inHouseRow.finance_non_inhouse_reason === null && inHouseRow.outer_finance_bank === null && inHouseRow.outer_finance_roi === null,
    'Switching to In-House Finance cleared non-inhouse reason, outer bank, and ROI',
  );

  const soMirroredSub = ok(
    await so.from('sales_submissions').select('finance_type,outer_finance_bank').eq('booking_id', testBookingId).single(),
  );
  check(
    soMirroredSub.finance_type === 'in_house' && soMirroredSub.outer_finance_bank === null,
    'SO reads mirrored finance_type on sales_submissions without accessing Side 3 margins',
  );

  console.log(`PASSED: ${checks} Finance Officer database checks passed.`);
} finally {
  if (testBookingId) {
    await pool.query('delete from public.month_end_closings where branch_id = $1 and period_ym = $2', [BRANCH_KALAMASSERY, testPeriodYm]);
    await pool.query('delete from public.booking_payments where booking_id = $1', [testBookingId]);
    await pool.query('delete from public.booking_documents where booking_id = $1', [testBookingId]);
    await pool.query('delete from public.sales_submissions where booking_id = $1', [testBookingId]);
    await pool.query('delete from public.booking_versions where booking_id = $1', [testBookingId]);
    await pool.query('delete from public.bookings where id = $1', [testBookingId]);
  }
  await pool.end();
}
