import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { Pool } from 'pg';

const client = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let checks = 0;
const check = (ok, label) => { assert.ok(ok, label); checks++; };
const ok = r => { assert.ifError(r.error); return r.data; };

async function login(email) {
  const c = client();
  ok(await c.auth.signInWithPassword({ email, password: 'Local-demo-only-2026!' }));
  return c;
}

const scope = 'd4000000-0000-0000-0000-000000000002'; // so2 in team3/branch1

try {
  const so = await login('so2@example.test');
  const tl = await login('tl3@example.test');
  const sm = await login('sm4@example.test');
  const cashier = await login('cashier8@example.test');
  const other = await login('so13@example.test');
  const admin = await login('admin1@example.test');
  const bo = await login('bo5@example.test');

  // 1. Create a booking and advance it to TL review
  const data = {
    customer_code: `APP-${randomUUID()}`,
    customer_name: 'Approval Test Customer',
    booking_number: 'APP-TEST-01',
    booking_date: '2026-11-20',
    enquiry_number: 'ENQ-APP-01',
    communication_address: 'Kalamassery Showroom Test Address',
    contact_person: 'Approval Test Customer',
    pin: '682024',
    model: 'Innova HyCross',
    suffix_1: 'ZX',
    colour_1: 'Super White',
    registration_same: 'yes',
    registration_name: 'Approval Test Customer',
    registration_address: 'Kalamassery Showroom Test Address',
    registration_pin: '682024',
    registration_model: 'Innova HyCross',
    registration_suffix: 'ZX',
    registration_colour: 'Super White',
  };
  const save = { p_operation: randomUUID(), p_membership: scope, p_data: data, p_confirmed: true };
  const id = ok(await so.rpc('save_booking_draft', save));
  let revision = 1;

  // Add dummy KYC documents for send
  const pdf = Buffer.from('%PDF-1.4\n% Dummy\n%%EOF\n');
  const { createHash, createHmac } = await import('node:crypto');
  const hash = createHash('sha256').update(pdf).digest('hex');
  const secret = (await pool.query('select secret from private.document_verifier')).rows[0].secret;
  const proof = docId => createHmac('sha256', secret).update(`${docId}:${hash}`).digest('hex');

  for (const kind of ['aadhaar', 'pan']) {
    const docId = ok(await so.rpc('reserve_booking_document', {
      p_operation: randomUUID(), p_booking: id, p_revision: revision,
      p_kind: kind, p_filename: `${kind}.pdf`, p_mime: 'application/pdf',
      p_size: pdf.length, p_sha256: hash,
    }));
    ok(await so.storage.from('booking-documents').upload(docId, pdf, { contentType: 'application/pdf' }));
    ok(await so.rpc('finalize_booking_document', { p_document: docId, p_revision: revision, p_attestation: proof(docId) }));
    revision++;
  }

  // Cashier issues mandatory Advance Receipt before SO can send to TL
  const advRcptDocId = ok(await cashier.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'cashier_receipt', p_filename: 'adv_cashier_receipt.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  ok(await cashier.storage.from('booking-documents').upload(advRcptDocId, pdf, { contentType: 'application/pdf' }));
  ok(await cashier.rpc('finalize_booking_document', { p_document: advRcptDocId, p_revision: revision, p_attestation: proof(advRcptDocId) }));
  revision++;
  ok(await cashier.rpc('issue_cashier_receipt', {
    p_operation: randomUUID(), p_booking: id, p_payment_type: 'booking_advance',
    p_amount: 25000, p_method: 'upi', p_reference: 'ADV-APP-01',
    p_receipt_no: 'VRA-APP-01', p_receipt_document: advRcptDocId,
  }));

  // SO sends to TL
  ok(await so.rpc('send_booking_to_tl', { p_operation: randomUUID(), p_booking: id, p_revision: revision }));
  revision++;
  check(ok(await so.from('bookings').select('state').eq('id', id).single()).state === 'tl_review', 'File is in tl_review');

  // TL must receive before approving
  const tlOp = randomUUID();
  check((await tl.rpc('approve_booking_tl', { p_operation: tlOp, p_booking: id, p_revision: revision })).error?.code === '22023', 'Cannot approve before receipt');

  // TL receives
  ok(await tl.rpc('receive_sales_file', { p_booking: id, p_revision: revision }));

  // Non-TL cannot return file
  check((await so.rpc('return_booking_tl', { p_operation: randomUUID(), p_booking: id, p_revision: revision, p_reason: 'Return reason' })).error?.code === '42501', 'Non-TL cannot return file');

  // Return requires valid reason
  check((await tl.rpc('return_booking_tl', { p_operation: randomUUID(), p_booking: id, p_revision: revision, p_reason: '  ' })).error?.code === '22023', 'Blank return reason rejected');

  // Stale revision for return rejected
  check((await tl.rpc('return_booking_tl', { p_operation: randomUUID(), p_booking: id, p_revision: revision - 1, p_reason: 'Valid reason' })).error?.code === '40001', 'Stale revision for return rejected');

  // TL returns file to SO for correction
  const returnOp = randomUUID();
  const returnReason = 'Customer PAN card scan is blurry. Please re-upload a clear copy.';
  const returnedId = ok(await tl.rpc('return_booking_tl', { p_operation: returnOp, p_booking: id, p_revision: revision, p_reason: returnReason }));
  check(returnedId === id, 'TL successfully returned file to SO');
  revision++;

  // Verify booking reverted to draft
  const draftState = ok(await so.from('bookings').select('state, revision').eq('id', id).single());
  check(draftState.state === 'draft', 'File reverted to draft state');
  check(draftState.revision === revision, 'Revision incremented on return');

  // Verify return audit event
  const returnAudit = (await pool.query("select * from public.audit_events where target_id=$1 and action='booking.returned_by_tl'", [id])).rows;
  check(returnAudit.length === 1 && returnAudit[0].reason === returnReason, 'Return audit event logged with reason');

  // SO re-submits file to TL
  ok(await so.rpc('send_booking_to_tl', { p_operation: randomUUID(), p_booking: id, p_revision: revision }));
  revision++;
  check(ok(await so.from('bookings').select('state').eq('id', id).single()).state === 'tl_review', 'File re-submitted to tl_review');

  // TL receives again
  ok(await tl.rpc('receive_sales_file', { p_booking: id, p_revision: revision }));

  // Cannot approve TL before saving basic counter-checks
  check((await tl.rpc('approve_booking_tl', { p_operation: randomUUID(), p_booking: id, p_revision: revision })).error?.code === '22023', 'Cannot approve TL before basic checks saved');

  // TL saves verified counter-check
  ok(await tl.rpc('save_tl_counter_check', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
    p_data: {},
    p_address_status: 'right',
    p_aadhaar_status: 'right',
    p_pan_status: 'right',
  }));
  revision++;

  // Non-TL cannot approve
  for (const c of [so, sm, other, admin, bo, client()]) {
    check((await c.rpc('approve_booking_tl', { p_operation: randomUUID(), p_booking: id, p_revision: revision })).error?.code === '42501', 'Non-TL cannot approve TL step');
  }

  // Stale revision rejected
  check((await tl.rpc('approve_booking_tl', { p_operation: randomUUID(), p_booking: id, p_revision: revision - 1 })).error?.code === '40001', 'Stale TL approval rejected');

  // TL approves
  ok(await tl.rpc('approve_booking_tl', { p_operation: tlOp, p_booking: id, p_revision: revision }));
  revision++;

  // TL approval deduplication
  check(ok(await tl.rpc('approve_booking_tl', { p_operation: tlOp, p_booking: id, p_revision: revision - 1 })) === id, 'TL approval retry is idempotent');

  // Check state and submission evidence
  const smState = ok(await sm.from('bookings').select('state, revision').eq('id', id).single());
  check(smState.state === 'sm_review', 'File transitions to sm_review');
  check(smState.revision === revision, 'Revision incremented');

  const subEvidence = ok(await sm.from('sales_submissions').select('*').eq('booking_id', id).single());
  check(subEvidence.tl_approved_by !== null && subEvidence.tl_approved_at !== null && subEvidence.tl_approver_name === 'Demo TL 3', 'TL approval recorded in submission record');

  // SM step: Non-SM cannot allocate
  for (const c of [so, tl, other, admin, bo, client()]) {
    check((await c.rpc('allocate_vehicle_sm', { p_operation: randomUUID(), p_booking: id, p_revision: revision, p_allocation_ref: 'MBJ11ZX2026TEST' })).error?.code === '42501', 'Non-SM cannot allocate vehicle');
  }

  // Cannot allocate before SM verifies & signs off discount
  check((await sm.rpc('allocate_vehicle_sm', { p_operation: randomUUID(), p_booking: id, p_revision: revision, p_allocation_ref: 'MBJ11ZX2026TEST' })).error?.code === '22023', 'Cannot allocate before SM discount verification');

  // SM verifies & signs discount
  ok(await sm.rpc('verify_discount_sm', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
    p_approved_discount: 10000,
    p_existing_customer: false,
    p_remarks: 'Approved in SM review',
  }));
  revision++;

  // Empty allocation rejected
  check((await sm.rpc('allocate_vehicle_sm', { p_operation: randomUUID(), p_booking: id, p_revision: revision, p_allocation_ref: '   ' })).error?.code === '22023', 'Empty allocation rejected');

  // Stale revision rejected
  check((await sm.rpc('allocate_vehicle_sm', { p_operation: randomUUID(), p_booking: id, p_revision: revision - 1, p_allocation_ref: 'MBJ11ZX2026TEST' })).error?.code === '40001', 'Stale allocation rejected');

  // Valid SM allocation
  const smOp = randomUUID();
  ok(await sm.rpc('allocate_vehicle_sm', { p_operation: smOp, p_booking: id, p_revision: revision, p_allocation_ref: 'MBJ11ZX2026TEST' }));
  revision++;

  // SM retry deduplication
  check(ok(await sm.rpc('allocate_vehicle_sm', { p_operation: smOp, p_booking: id, p_revision: revision - 1, p_allocation_ref: 'MBJ11ZX2026TEST' })) === id, 'SM allocation retry is idempotent');

  // State is now 'allocated'
  const allocState = ok(await sm.from('bookings').select('state, revision').eq('id', id).single());
  check(allocState.state === 'allocated', 'File transitions to allocated state');

  // Step 2: SO Customer Intimation Call
  // Non-SO cannot record customer intimation
  check((await other.rpc('record_customer_intimation', { p_operation: randomUUID(), p_booking: id, p_revision: revision, p_notes: 'Customer contacted' })).error?.code === '42501', 'Unauthorized user cannot record intimation');

  // Blank notes rejected
  check((await so.rpc('record_customer_intimation', { p_operation: randomUUID(), p_booking: id, p_revision: revision, p_notes: '   ' })).error?.code === '22023', 'Blank intimation notes rejected');

  // SO records customer intimation
  const intimationNotes = 'Called customer. Informed of VIN allocation. Customer transferring full amount via RTGS.';
  ok(await so.rpc('record_customer_intimation', { p_operation: randomUUID(), p_booking: id, p_revision: revision, p_notes: intimationNotes }));
  revision++;

  // Step 3: Vehicle Balance Payment & Cashier Verification
  // Cannot hand over to BO before balance payment is verified
  check((await sm.rpc('handover_to_bo_sm', { p_operation: randomUUID(), p_booking: id, p_revision: revision })).error?.code === '22023', 'Cannot hand over to BO without balance payment');

  // SO records balance payment without proof
  const unverifiedPayId = ok(await so.rpc('record_booking_payment', {
    p_operation: randomUUID(),
    p_booking: id,
    p_amount: 1850000,
    p_method: 'upi',
    p_reference: 'RTGS-982189201',
    p_payment_type: 'balance_payment',
  }));

  // Cashier cannot verify without proof slip attached
  check((await cashier.rpc('verify_booking_payment', {
    p_operation: randomUUID(),
    p_payment_id: unverifiedPayId,
    p_receipt_no: 'RCP-BAL-00921',
  })).error?.code === '22023', 'Cashier verification rejected when proof is missing');

  // Upload Cashier official receipt document
  const payDocId = ok(await cashier.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'cashier_receipt', p_filename: 'balance_receipt.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  ok(await cashier.storage.from('booking-documents').upload(payDocId, pdf, { contentType: 'application/pdf' }));
  ok(await cashier.rpc('finalize_booking_document', { p_document: payDocId, p_revision: revision, p_attestation: proof(payDocId) }));
  revision++;

  // Cashier verifies with attached proof slip
  ok(await cashier.rpc('verify_booking_payment', {
    p_operation: randomUUID(),
    p_payment_id: unverifiedPayId,
    p_receipt_no: 'RCP-BAL-00921',
    p_proof_document: payDocId,
  }));

  // Step 4: SM Hands Over to Back Office
  const handoverOp = randomUUID();
  ok(await sm.rpc('handover_to_bo_sm', { p_operation: handoverOp, p_booking: id, p_revision: revision }));
  revision++;

  // SM handover retry deduplication
  check(ok(await sm.rpc('handover_to_bo_sm', { p_operation: handoverOp, p_booking: id, p_revision: revision - 1 })) === id, 'SM handover retry is idempotent');

  // State is now bo_review
  const boState = ok(await sm.from('bookings').select('state, revision').eq('id', id).single());
  check(boState.state === 'bo_review', 'File transitions to bo_review');

  const smSubEvidence = ok(await sm.from('sales_submissions').select('*').eq('booking_id', id).single());
  check(smSubEvidence.sm_approved_by !== null && smSubEvidence.sm_approved_at !== null && smSubEvidence.sm_approver_name === 'Demo SM 4' && smSubEvidence.allocation_ref === 'MBJ11ZX2026TEST', 'SM approval & allocation recorded');

  // Check audit events
  const tlAudit = (await pool.query("select * from public.audit_events where target_id=$1 and action='booking.approved_by_tl'", [id])).rows;
  check(tlAudit.length === 1, 'TL approval audit event recorded');

  const smAudit = (await pool.query("select * from public.audit_events where target_id=$1 and action='booking.approved_by_sm'", [id])).rows;
  check(smAudit.length === 1 && smAudit[0].reason === 'MBJ11ZX2026TEST', 'SM approval audit event recorded with allocation ref');

  // BO visibility check: BO in branch 1 can now read this booking!
  const boView = ok(await bo.from('bookings').select('id, state').eq('id', id));
  check(boView.length === 1 && boView[0].state === 'bo_review', 'BO can view booking in bo_review');

  // Staff from branch 2 (other) STILL cannot view!
  const otherView = ok(await other.from('bookings').select('id').eq('id', id));
  check(otherView.length === 0, 'Cross-branch staff cannot view booking');

  // Step 5: TL 4-Role Call Verification + Post-Call Options + Unlock Stock Block + Excel Bulk Import
  const data2 = {
    ...data,
    customer_code: `APP-TL4-${randomUUID().slice(0, 8)}`,
    booking_number: 'APP-TL4-02',
    likely_delivery_date: '2026-12-28',
  };
  const id2 = ok(await so.rpc('save_booking_draft', {
    p_operation: randomUUID(), p_membership: scope, p_data: data2, p_confirmed: true,
  }));
  let rev2 = 1;
  for (const kind of ['aadhaar', 'pan']) {
    const docId = ok(await so.rpc('reserve_booking_document', {
      p_operation: randomUUID(), p_booking: id2, p_revision: rev2,
      p_kind: kind, p_filename: `${kind}2.pdf`, p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash,
    }));
    ok(await so.storage.from('booking-documents').upload(docId, pdf, { contentType: 'application/pdf' }));
    ok(await so.rpc('finalize_booking_document', { p_document: docId, p_revision: rev2, p_attestation: proof(docId) }));
    rev2++;
  }
  const rcpt2 = ok(await cashier.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id2, p_revision: rev2,
    p_kind: 'cashier_receipt', p_filename: 'rcpt2.pdf', p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash,
  }));
  ok(await cashier.storage.from('booking-documents').upload(rcpt2, pdf, { contentType: 'application/pdf' }));
  ok(await cashier.rpc('finalize_booking_document', { p_document: rcpt2, p_revision: rev2, p_attestation: proof(rcpt2) }));
  rev2++;
  ok(await cashier.rpc('issue_cashier_receipt', {
    p_operation: randomUUID(), p_booking: id2, p_payment_type: 'booking_advance',
    p_amount: 50000, p_method: 'upi', p_reference: '', p_receipt_no: 'VRA-TL4-02', p_receipt_document: rcpt2,
  }));
  ok(await so.rpc('send_booking_to_tl', { p_operation: randomUUID(), p_booking: id2, p_revision: rev2 }));
  rev2++;
  ok(await tl.rpc('receive_sales_file', { p_booking: id2, p_revision: rev2 }));

  // Non-TL rejected from verify_tl_details & approve_tl_unlock_stock_block & bulk_update_tl_from_excel
  check((await so.rpc('verify_tl_details', { p_operation: randomUUID(), p_booking: id2, p_revision: rev2, p_data: {} })).error?.code === '42501', 'SO cannot call verify_tl_details');
  check((await so.rpc('bulk_update_tl_from_excel', { p_operation: randomUUID(), p_rows: [] })).error?.code === '42501', 'SO cannot call bulk_update_tl_from_excel');

  // Cannot unlock Stock Block before Role 1 (verify_tl_details)
  check((await tl.rpc('approve_tl_unlock_stock_block', {
    p_operation: randomUUID(), p_booking: id2, p_revision: rev2,
    p_delivery_date: '2027-01-06', p_special_request: true,
  })).error?.code === '22023', 'Cannot unlock Stock Block before TL details verification');

  // Role 1: TL verifies details & KYC with customer on call
  ok(await tl.rpc('verify_tl_details', {
    p_operation: randomUUID(), p_booking: id2, p_revision: rev2,
    p_data: { ...data2, mobile: '9847011223' },
    p_address_status: 'right', p_aadhaar_status: 'right', p_pan_status: 'right',
    p_correction_summary: 'Verified on customer call',
  }));
  rev2++;

  // Roles 2-4: Save Delivery Date, Special Request, 2nd Choice -> Approve TL & Unlock Stock Block
  ok(await tl.rpc('approve_tl_unlock_stock_block', {
    p_operation: randomUUID(), p_booking: id2, p_revision: rev2,
    p_delivery_date: '2027-01-06',
    p_special_request: true,
    p_special_request_notes: 'VIP 10 AM auspicious delivery',
    p_second_model: 'Innova Crysta',
    p_second_suffix: 'GX+ 7S MT',
    p_second_colour: 'Super White',
  }));
  rev2++;

  const bk2 = ok(await sm.from('bookings').select('branch_id, state, data').eq('id', id2).single());
  const sub2 = ok(await sm.from('sales_submissions').select('*').eq('booking_id', id2).single());
  check(bk2.state === 'sm_review', 'Booking transitions to sm_review upon Stock Block unlock');
  check(
    sub2.tl_details_verified_at !== null &&
    sub2.stock_block_unlocked_at !== null &&
    sub2.tl_confirmed_delivery_date === '2027-01-06' &&
    sub2.tl_special_request === true &&
    sub2.tl_special_request_notes === 'VIP 10 AM auspicious delivery' &&
    sub2.tl_second_choice_model === 'Innova Crysta' &&
    sub2.tl_second_choice_suffix === 'GX+ 7S MT' &&
    sub2.tl_second_choice_colour === 'Super White',
    'All TL call verification, delivery date, special request, 2nd choice, and stock_block_unlocked_at persisted',
  );

  // Excel Bulk Import RPC updates matched Order ID cleanly
  const excelRes = ok(await tl.rpc('bulk_update_tl_from_excel', {
    p_operation: randomUUID(),
    p_rows: [
      {
        order_id: 'APP-TL4-02',
        delivery_date: '2027-01-12',
        special_request: 'Yes',
        second_colour: 'Platinum White Pearl',
      },
      { order_id: 'NON-EXISTENT-999', delivery_date: '2027-01-15' },
    ],
  }));
  check(excelRes.updated === 1 && excelRes.skipped === 1, 'Excel bulk import updated 1 booking and skipped 1 unknown Order ID');
  const sub2After = ok(await sm.from('sales_submissions').select('tl_confirmed_delivery_date,tl_second_choice_colour').eq('booking_id', id2).single());
  check(sub2After.tl_confirmed_delivery_date === '2027-01-12' && sub2After.tl_second_choice_colour === 'Platinum White Pearl', 'Excel bulk import persisted delivery date and 2nd choice colour');

  // TL triggers Vehicle Blocking (outbound) & syncs VIN back (vice versa)
  check((await so.rpc('trigger_stock_block_tl', { p_operation: randomUUID(), p_booking: id2 })).error?.code === '42501', 'SO cannot trigger TL Stock Blocking');
  const trigRes = ok(await tl.rpc('trigger_stock_block_tl', { p_operation: randomUUID(), p_booking: id2 }));
  check(Boolean(trigRes.trigger_ref) && trigRes.booking_id === id2, 'TL triggered Stock Blocking cleanly');

  const tlSyncRes = ok(await tl.rpc('sync_stock_block_by_order', {
    p_operation: randomUUID(),
    p_branch: bk2.branch_id,
    p_order_id: 'APP-TL4-02',
    p_vin: 'MBJTLBLOCK0002',
    p_engine_no: 'M20A-TL002',
    p_block_ref: trigRes.trigger_ref,
    p_event_type: 'blocked',
  }));
  check(tlSyncRes.match_status === 'matched', 'TL bidirectional Stock Block VIN sync matched booking');
  const sub2Vin = ok(await sm.from('sales_submissions').select('allocation_ref,tl_block_triggered_at').eq('booking_id', id2).single());
  check(sub2Vin.allocation_ref === 'MBJTLBLOCK0002' && sub2Vin.tl_block_triggered_at !== null, 'VIN & trigger timestamp persisted on sales_submissions');

  // export_tl_pipeline_feed is locked to service_role only (denied to authenticated users)
  check((await tl.rpc('export_tl_pipeline_feed', { p_branch: bk2.branch_id })).error?.code === '42501', 'Authenticated users cannot execute service-only export_tl_pipeline_feed');

  // Step 6: SO-initiated Change Vehicle with mandatory Customer Proof Letter & TL Popup Decision
  const bkBeforeVc = ok(await so.from('bookings').select('revision,data').eq('id', id2).single());
  let vcRev = bkBeforeVc.revision;

  check((await so.rpc('request_vehicle_change', {
    p_operation: randomUUID(), p_booking: id2, p_new_model: 'Fortuner', p_new_suffix: '4x4 AT', p_new_colour: 'Attitude Black',
  })).error?.code === '22023', 'Vehicle change requires mandatory customer proof letter document');

  const vcDoc1 = ok(await so.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id2, p_revision: vcRev,
    p_kind: 'vehicle_change_letter', p_filename: 'customer-letter-1.pdf', p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash,
  }));
  ok(await so.storage.from('booking-documents').upload(vcDoc1, pdf, { contentType: 'application/pdf' }));
  ok(await so.rpc('finalize_booking_document', { p_document: vcDoc1, p_revision: vcRev, p_attestation: proof(vcDoc1) }));
  vcRev++;

  check((await tl.rpc('request_vehicle_change', {
    p_operation: randomUUID(), p_booking: id2, p_new_model: 'Fortuner', p_new_suffix: '4x4 AT', p_new_colour: 'Attitude Black', p_proof_document: vcDoc1,
  })).error?.code === '42501', 'TL cannot submit request_vehicle_change (SO only)');

  check((await so.rpc('request_vehicle_change', {
    p_operation: randomUUID(), p_booking: id2,
    p_new_model: bkBeforeVc.data.model, p_new_suffix: bkBeforeVc.data.suffix_1, p_new_colour: bkBeforeVc.data.colour_1,
    p_reason: 'Same vehicle check', p_proof_document: vcDoc1,
  })).error?.code === '22023', 'Vehicle change rejects identical vehicle specification');

  const vcReq1 = ok(await so.rpc('request_vehicle_change', {
    p_operation: randomUUID(), p_booking: id2,
    p_new_model: 'Fortuner', p_new_suffix: '4x4 AT', p_new_colour: 'Attitude Black', p_new_interior: 'Chamois',
    p_reason: 'Customer requested upgrade to Fortuner 4x4', p_proof_document: vcDoc1,
  }));
  check(Boolean(vcReq1), 'SO initiated vehicle change request with customer letter');

  // Pending request must NOT overwrite active booking vehicle until TL approves
  const bkWhilePending = ok(await tl.from('bookings').select('data').eq('id', id2).single());
  check(bkWhilePending.data.model === bkBeforeVc.data.model, 'Pending vehicle change does not overwrite active vehicle');
  check((await so.rpc('request_vehicle_change', {
    p_operation: randomUUID(), p_booking: id2,
    p_new_model: 'Camry', p_new_suffix: 'Hybrid Elegance', p_new_colour: 'Platinum White Pearl', p_proof_document: vcDoc1,
  })).error?.code === '22023', 'Duplicate pending vehicle change request rejected');

  // SO & SM cannot decide vehicle change
  check((await so.rpc('decide_vehicle_change', { p_operation: randomUUID(), p_request_id: vcReq1, p_decision: 'approved' })).error?.code === '42501', 'SO cannot approve own vehicle change');
  check((await sm.rpc('decide_vehicle_change', { p_operation: randomUUID(), p_request_id: vcReq1, p_decision: 'approved' })).error?.code === '42501', 'SM cannot decide TL-gated vehicle change');

  // TL approves -> updates booking vehicle and clears stale old-vehicle VIN
  ok(await tl.rpc('decide_vehicle_change', {
    p_operation: randomUUID(), p_request_id: vcReq1, p_decision: 'approved', p_notes: 'Verified signed letter with customer',
  }));
  const bkAfterApprove = ok(await so.from('bookings').select('revision,data').eq('id', id2).single());
  const subAfterVc = ok(
    await sm
      .from('sales_submissions')
      .select('allocation_ref,tl_block_triggered_at,tl_block_trigger_ref,tl_second_choice_model')
      .eq('booking_id', id2)
      .single(),
  );
  check(
    bkAfterApprove.data.model === 'Fortuner' &&
    bkAfterApprove.data.suffix_1 === '4x4 AT' &&
    bkAfterApprove.data.colour_1 === 'Attitude Black' &&
    bkAfterApprove.data.model_2 === undefined &&
    subAfterVc.allocation_ref === null &&
    subAfterVc.tl_block_triggered_at === null &&
    subAfterVc.tl_block_trigger_ref === null &&
    subAfterVc.tl_second_choice_model === null,
    'TL approval updates booking vehicle and clears stale allocation_ref, block trigger, and 2nd choice',
  );

  // Rejection preserves current approved vehicle
  const vcDoc2 = ok(await so.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id2, p_revision: bkAfterApprove.revision,
    p_kind: 'vehicle_change_letter', p_filename: 'customer-letter-2.pdf', p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash,
  }));
  ok(await so.storage.from('booking-documents').upload(vcDoc2, pdf, { contentType: 'application/pdf' }));
  ok(await so.rpc('finalize_booking_document', { p_document: vcDoc2, p_revision: bkAfterApprove.revision, p_attestation: proof(vcDoc2) }));
  const vcReq2 = ok(await so.rpc('request_vehicle_change', {
    p_operation: randomUUID(), p_booking: id2,
    p_new_model: 'Vellfire', p_new_suffix: 'VIP Lounge', p_new_colour: 'Black', p_reason: 'Test reject flow', p_proof_document: vcDoc2,
  }));
  ok(await tl.rpc('decide_vehicle_change', {
    p_operation: randomUUID(), p_request_id: vcReq2, p_decision: 'rejected', p_notes: 'Unsigned letter copy',
  }));
  const bkAfterReject = ok(await so.from('bookings').select('data').eq('id', id2).single());
  check(bkAfterReject.data.model === 'Fortuner', 'TL rejection preserves currently approved vehicle');

  // Two-stage Registration (Side 1 & Side 2): unlock check, mandatory Customer Photo, SO save, SM edit, unauthorized block
  check(
    (await cashier.rpc('save_registration_stage1', {
      p_operation: randomUUID(), p_booking: id2, p_payload: {},
    })).error?.code === '42501',
    'Cashier blocked from save_registration_stage1',
  );
  check(
    (await so.rpc('save_registration_stage1', {
      p_operation: randomUUID(), p_booking: id2, p_payload: {},
    })).error?.message?.includes('registration_payment_required'),
    'Registration Stage 1 locked until verified Bank DO or Part Payment exists',
  );

  const partPayId = ok(await so.rpc('record_booking_payment', {
    p_operation: randomUUID(), p_booking: id2, p_amount: 250000, p_method: 'neft_rtgs', p_reference: 'UTR-REG-1', p_payment_type: 'balance_payment',
  }));
  const revForReg = ok(await so.from('bookings').select('revision').eq('id', id2).single()).revision;
  const partRcptDoc = ok(await cashier.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id2, p_revision: revForReg,
    p_kind: 'cashier_receipt', p_filename: 'part-rcpt.pdf', p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash,
  }));
  ok(await cashier.storage.from('booking-documents').upload(partRcptDoc, pdf, { contentType: 'application/pdf' }));
  ok(await cashier.rpc('finalize_booking_document', { p_document: partRcptDoc, p_revision: revForReg, p_attestation: proof(partRcptDoc) }));
  ok(await cashier.rpc('verify_booking_payment', {
    p_operation: randomUUID(), p_payment_id: partPayId, p_receipt_no: 'VRA-REG-101', p_proof_document: partRcptDoc,
  }));

  check(
    (await so.rpc('save_registration_stage1', {
      p_operation: randomUUID(), p_booking: id2, p_payload: {},
    })).error?.message?.includes('mandatory_registration_docs_missing'),
    'Stage 1 requires mandatory Customer Photo upload alongside Aadhaar and PAN',
  );

  const revBeforePhoto = ok(await so.from('bookings').select('revision').eq('id', id2).single()).revision;
  const photoDoc = ok(await so.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id2, p_revision: revBeforePhoto,
    p_kind: 'customer_photo', p_filename: 'cust-photo.pdf', p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash,
  }));
  ok(await so.storage.from('booking-documents').upload(photoDoc, pdf, { contentType: 'application/pdf' }));
  ok(await so.rpc('finalize_booking_document', { p_document: photoDoc, p_revision: revBeforePhoto, p_attestation: proof(photoDoc) }));

  const revBeforeDl = ok(await so.from('bookings').select('revision').eq('id', id2).single()).revision;
  const dlDoc = ok(await so.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id2, p_revision: revBeforeDl,
    p_kind: 'driving_licence', p_filename: 'dl-copy.pdf', p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash,
  }));
  ok(await so.storage.from('booking-documents').upload(dlDoc, pdf, { contentType: 'application/pdf' }));
  ok(await so.rpc('finalize_booking_document', { p_document: dlDoc, p_revision: revBeforeDl, p_attestation: proof(dlDoc) }));

  check(
    (await so.rpc('save_registration_stage2', {
      p_operation: randomUUID(), p_booking: id2, p_payload: { ex_showroom: 3184000 },
    })).error?.message?.includes('stage1_required'),
    'Stage 2 blocked before Stage 1 is saved',
  );

  ok(await so.rpc('save_registration_stage1', {
    p_operation: randomUUID(),
    p_booking: id2,
    p_payload: {
      customer_name: 'Kummenchery Hardwares',
      relation_designation: 'Managing Partner',
      rto_name: 'KL-07 Ernakulam',
      permanent_address: 'Edappally, Kochi',
      permanent_pin: '682024',
      temporary_same_as_permanent: true,
      mobile_aadhaar: '9847013013',
      email: 'accounts@kummenchery.com',
      aadhaar_no: '123456789012',
      pan_no: 'AAGFK6328P',
      finance_source: 'customer',
      hypothecation: 'CASH PURCHASE',
      insurance_provider: 'nippon',
      insurance_usage: 'private',
      insurance_ncb: 'no',
      nominee_name: 'Meera Menon',
      nominee_relation: 'Spouse',
    },
  }));

  check(
    (await so.rpc('save_registration_stage2', {
      p_operation: randomUUID(),
      p_booking: id2,
      p_payload: {
        ex_showroom: 3184000,
        tcs: 31840,
        insurance: 146793,
        road_tax: 700580,
        rto_fees: 1160,
        fastag: 500,
        existing_customer: 'yes',
        taxi_pvt: 'Private',
      },
    })).error?.message?.includes('registration_incomplete_fields'),
    'Stage 2 rejects incomplete basic ledger fields (No. of Vehicle / Source of Enquiry)',
  );

  ok(await so.rpc('save_registration_stage2', {
    p_operation: randomUUID(),
    p_booking: id2,
    p_payload: {
      ex_showroom: 3184000,
      tcs: 31840,
      insurance: 146793,
      road_tax: 700580,
      rto_fees: 1160,
      fastag: 500,
      temp_fee: 2850,
      discounts_e: 15000,
      existing_customer: 'yes',
      no_of_vehicle: '1',
      taxi_pvt: 'Private',
      source_of_enquiry: 'Walk-in',
    },
  }));

  // Sales Manager (SM) is read-only on Stage 1 & Stage 2 Registration forms (verified by TL instead)
  check(
    (await sm.rpc('save_registration_stage1', {
      p_operation: randomUUID(), p_booking: id2, p_payload: {},
    })).error?.code === '42501',
    'SM blocked from editing Registration Stage 1 (42501)',
  );
  check(
    (await sm.rpc('save_registration_stage2', {
      p_operation: randomUUID(), p_booking: id2, p_payload: { ex_showroom: 3184000 },
    })).error?.code === '42501',
    'SM blocked from editing Registration Stage 2 (42501)',
  );

  const subAfterReg = ok(
    await sm
      .from('sales_submissions')
      .select('registration_stage1_saved_at,registration_stage2_saved_at,registration_stage2_data')
      .eq('booking_id', id2)
      .single(),
  );
  check(
    Boolean(subAfterReg.registration_stage1_saved_at) &&
      Boolean(subAfterReg.registration_stage2_saved_at) &&
      subAfterReg.registration_stage2_data?.tcs === 31840,
    'SO saves Stage 1 & 2 Registration while SM cannot overwrite SO/TL Registration forms',
  );

  // Registration Review Loop: strict SO completeness gate -> Send to TL -> TL Verify -> Send to SM
  check(
    (await tl.rpc('verify_registration_tl', {
      p_operation: randomUUID(), p_booking: id2, p_comments: 'Premature verify',
    })).error?.message?.includes('registration_not_sent_to_tl'),
    'TL cannot verify registration before SO sends it to TL',
  );

  check(
    (await tl.rpc('send_registration_to_tl', {
      p_operation: randomUUID(), p_booking: id2,
    })).error?.code === '42501',
    'Non-SO caller blocked from send_registration_to_tl',
  );

  check(
    (await so.rpc('send_registration_to_tl', {
      p_operation: randomUUID(), p_booking: id2,
    })).error?.message?.includes('registration_incomplete_fields'),
    'SO blocked from send_registration_to_tl when mandatory KYC, Cost, or Discount fields are missing',
  );

  // SO completes all mandatory Stage 1 fields (including Aadhaar No, DL No, Nominee Age, Discount Details; delivery optional), then sends to TL
  ok(await so.rpc('save_registration_stage1', {
    p_operation: randomUUID(),
    p_booking: id2,
    p_payload: {
      customer_name: 'Kummenchery Hardwares',
      relation_designation: 'Managing Partner',
      rto_name: 'KL-07 Ernakulam',
      permanent_address: 'Edappally, Kochi',
      permanent_pin: '682024',
      temporary_same_as_permanent: true,
      mobile_aadhaar: '9847013013',
      email: 'accounts@kummenchery.com',
      aadhaar_no: '123456789012',
      pan_no: 'AAGFK6328P',
      finance_source: 'customer',
      hypothecation: 'CASH PURCHASE',
      insurance_provider: 'nippon',
      insurance_usage: 'private',
      insurance_ncb: 'no',
      driving_licence_no: 'KL0720190012345',
      nominee_name: 'Meera Menon',
      nominee_age: '42',
      nominee_relation: 'Spouse',
      discount_details: 'Rs. 15,000 Showroom Scheme',
    },
  }));

  ok(await so.rpc('send_registration_to_tl', {
    p_operation: randomUUID(), p_booking: id2,
  }));

  check(
    (await tl.rpc('send_registration_to_sm', {
      p_operation: randomUUID(), p_booking: id2,
    })).error?.message?.includes('registration_tl_verification_required'),
    'TL cannot send registration to SM before verifying registration',
  );

  // TL completes missing Stage 1 & Stage 2 fields cleanly
  ok(await tl.rpc('save_registration_stage1', {
    p_operation: randomUUID(),
    p_booking: id2,
    p_payload: {
      customer_name: 'Kummenchery Hardwares',
      relation_designation: 'Managing Partner',
      rto_name: 'KL-41 Aluva',
      permanent_address: 'Edappally, Kochi',
      permanent_pin: '682024',
      temporary_same_as_permanent: true,
      mobile_aadhaar: '9847013013',
      mobile_fastag: '9847013013',
      email: 'accounts@kummenchery.com',
      aadhaar_no: '123456789012',
      pan_no: 'AAGFK6328P',
      finance_source: 'customer',
      hypothecation: 'CASH PURCHASE',
      insurance_provider: 'nippon',
      insurance_usage: 'private',
      insurance_ncb: 'no',
      driving_licence_no: 'KL0720190012345',
      nominee_name: 'Meera Menon',
      nominee_age: '42',
      nominee_relation: 'Spouse',
      delivery_date: '2027-01-18',
      delivery_time: '11:00 AM',
      discount_details: 'Rs. 18,500 Showroom Scheme',
    },
  }));

  ok(await tl.rpc('save_registration_stage2', {
    p_operation: randomUUID(),
    p_booking: id2,
    p_payload: {
      ex_showroom: 3184000,
      tcs: 31840,
      insurance: 146793,
      road_tax: 700580,
      rto_fees: 1160,
      fastag: 500,
      temp_fee: 2850,
      discounts_e: 18500,
      cash_vas_amount: 5000,
      additional_discount: 2500,
      existing_customer: 'yes',
      no_of_vehicle: '1',
      taxi_pvt: 'Private',
      source_of_enquiry: 'Walk-in',
    },
  }));

  check(
    (await so.rpc('verify_registration_tl', {
      p_operation: randomUUID(), p_booking: id2, p_comments: 'SO blocked',
    })).error?.code === '42501',
    'SO blocked from calling verify_registration_tl',
  );
  check(
    (await cashier.rpc('send_registration_to_sm', {
      p_operation: randomUUID(), p_booking: id2,
    })).error?.code === '42501',
    'Cashier blocked from calling send_registration_to_sm',
  );

  ok(await tl.rpc('verify_registration_tl', {
    p_operation: randomUUID(),
    p_booking: id2,
    p_comments: 'Verified address, PAN and TCS 1% calculation.',
  }));

  ok(await tl.rpc('send_registration_to_sm', {
    p_operation: randomUUID(),
    p_booking: id2,
  }));

  const subAfterTlSm = ok(
    await sm
      .from('sales_submissions')
      .select('registration_sent_to_tl_at,registration_tl_verified_at,registration_tl_comments,registration_sent_to_sm_at,registration_stage2_data')
      .eq('booking_id', id2)
      .single(),
  );
  check(
    Boolean(subAfterTlSm.registration_sent_to_tl_at) &&
      Boolean(subAfterTlSm.registration_tl_verified_at) &&
      subAfterTlSm.registration_tl_comments === 'Verified address, PAN and TCS 1% calculation.' &&
      Boolean(subAfterTlSm.registration_sent_to_sm_at) &&
      subAfterTlSm.registration_stage2_data?.discounts_e === 18500,
    'Registration SO -> TL edit & verify -> Send to SM handoff persisted cleanly',
  );

  // SM Approve Discount after TL-verified registration moves booking straight to bo_review
  const revForSmApprove = ok(await sm.from('bookings').select('revision').eq('id', id2).single()).revision;
  ok(
    await sm.rpc('verify_discount_sm', {
      p_operation: randomUUID(),
      p_booking: id2,
      p_revision: revForSmApprove,
      p_approved_discount: 18500,
      p_existing_customer: true,
      p_remarks: 'Approved after TL reg verify -> BO',
    }),
  );
  const bkAfterSmApprove = ok(await bo.from('bookings').select('state').eq('id', id2).single());
  const boPrepRow = ok(await bo.from('bo_preparations').select('booking_id').eq('booking_id', id2).single());
  check(
    bkAfterSmApprove.state === 'bo_review' && boPrepRow.booking_id === id2,
    'SM Approve Discount after TL-verified registration transitions booking straight to bo_review',
  );

  console.log(`Passed ${checks} sales approval, allocation, state transition and RLS checks.`);
} finally {
  await pool.end();
}
