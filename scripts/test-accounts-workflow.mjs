import assert from 'node:assert/strict';
import { randomUUID, createHash, createHmac } from 'node:crypto';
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

const secret = (await pool.query('select secret from private.document_verifier')).rows[0].secret;
const proof = (docId, h) => createHmac('sha256', secret).update(`${docId}:${h}`).digest('hex');

const scope = 'd4000000-0000-0000-0000-000000000002'; // so2 in team3/branch1

try {
  const so = await login('so2@example.test');
  const tl = await login('tl3@example.test');
  const sm = await login('sm4@example.test');
  const bo = await login('bo5@example.test');
  const ins = await login('insurance6@example.test');
  const acc = await login('accounts7@example.test');
  const cashier = await login('cashier8@example.test');
  const otherBranch = await login('so13@example.test');

  // 1. Create a booking through SO -> TL -> SM -> bo_review
  const data = {
    customer_code: `ACC-TEST-${randomUUID()}`,
    customer_name: 'Accounts Test Customer',
    booking_number: 'ACC-FLOW-01',
    booking_date: '2026-11-24',
    enquiry_number: 'ENQ-ACC-01',
    communication_address: 'Kalamassery Showroom Test Address',
    contact_person: 'Accounts Test Customer',
    pin: '682024',
    model: 'Innova HyCross',
    suffix_1: 'ZX (O)',
    colour_1: 'Pearl White',
    registration_same: 'yes',
    registration_name: 'Accounts Test Customer',
    registration_address: 'Kalamassery Showroom Test Address',
    registration_pin: '682024',
    registration_model: 'Innova HyCross',
    registration_suffix: 'ZX (O)',
    registration_colour: 'Pearl White',
  };

  const save = { p_operation: randomUUID(), p_membership: scope, p_data: data, p_confirmed: true };
  const id = ok(await so.rpc('save_booking_draft', save));
  let revision = 1;

  // Add required Aadhaar & PAN
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Title (Test) >>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000010 00000 n \ntrailer\n<< /Root 1 0 R >>\nstartxref\n50\n%%EOF\n');
  const hash = createHash('sha256').update(pdf).digest('hex');

  for (const kind of ['aadhaar', 'pan']) {
    const docId = ok(await so.rpc('reserve_booking_document', {
      p_operation: randomUUID(), p_booking: id, p_revision: revision,
      p_kind: kind, p_filename: `${kind}.pdf`, p_mime: 'application/pdf',
      p_size: pdf.length, p_sha256: hash,
    }));
    await so.storage.from('booking-documents').upload(docId, pdf, { contentType: 'application/pdf' });
    ok(await so.rpc('finalize_booking_document', { p_document: docId, p_revision: revision, p_attestation: proof(docId, hash) }));
    revision++;
  }

  // Advance Payment
  const advPayDocId = ok(await so.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'payment_receipt', p_filename: 'adv_receipt.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await so.storage.from('booking-documents').upload(advPayDocId, pdf, { contentType: 'application/pdf' });
  ok(await so.rpc('finalize_booking_document', { p_document: advPayDocId, p_revision: revision, p_attestation: proof(advPayDocId, hash) }));
  revision++;

  const payId = ok(await so.rpc('record_booking_payment', {
    p_operation: randomUUID(), p_booking: id, p_amount: 50000, p_method: 'upi', p_reference: 'UPI-ACC-ADV-001', p_payment_type: 'booking_advance', p_proof_document: advPayDocId,
  }));
  const advRcptDocId = ok(await cashier.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'cashier_receipt', p_filename: 'adv_cashier_receipt.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await cashier.storage.from('booking-documents').upload(advRcptDocId, pdf, { contentType: 'application/pdf' });
  ok(await cashier.rpc('finalize_booking_document', { p_document: advRcptDocId, p_revision: revision, p_attestation: proof(advRcptDocId, hash) }));
  revision++;
  ok(await cashier.rpc('verify_booking_payment', {
    p_operation: randomUUID(), p_payment_id: payId, p_receipt_no: 'REC-ACC-ADV-01', p_proof_document: advRcptDocId,
  }));

  // Advance workflow to BO review
  ok(await so.rpc('send_booking_to_tl', { p_operation: randomUUID(), p_booking: id, p_revision: revision }));
  revision++;
  ok(await tl.rpc('receive_sales_file', { p_booking: id, p_revision: revision }));
  ok(await tl.rpc('save_tl_counter_check', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision, p_data: {},
    p_address_status: 'right', p_aadhaar_status: 'right', p_pan_status: 'right',
  }));
  revision++;
  ok(await tl.rpc('approve_booking_tl', { p_operation: randomUUID(), p_booking: id, p_revision: revision }));
  revision++;
  ok(await sm.rpc('verify_discount_sm', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_approved_discount: 0, p_existing_customer: false,
  }));
  revision++;
  ok(await sm.rpc('allocate_vehicle_sm', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_allocation_ref: 'MBJAA528409988221',
  }));
  revision++;

  // SO records customer intimation
  ok(await so.rpc('record_customer_intimation', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision, p_notes: 'Customer notified of VIN allocation',
  }));
  revision++;

  // Upload proof and record balance payment
  const balPayDocId = ok(await so.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'payment_receipt', p_filename: 'bal_receipt.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await so.storage.from('booking-documents').upload(balPayDocId, pdf, { contentType: 'application/pdf' });
  ok(await so.rpc('finalize_booking_document', { p_document: balPayDocId, p_revision: revision, p_attestation: proof(balPayDocId, hash) }));
  revision++;

  const balPayId = ok(await so.rpc('record_booking_payment', {
    p_operation: randomUUID(), p_booking: id, p_amount: 1850000, p_method: 'upi', p_reference: 'RTGS-002', p_payment_type: 'balance_payment', p_proof_document: balPayDocId,
  }));
  const balRcptDocId = ok(await cashier.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'cashier_receipt', p_filename: 'bal_cashier_receipt.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await cashier.storage.from('booking-documents').upload(balRcptDocId, pdf, { contentType: 'application/pdf' });
  ok(await cashier.rpc('finalize_booking_document', { p_document: balRcptDocId, p_revision: revision, p_attestation: proof(balRcptDocId, hash) }));
  revision++;
  ok(await cashier.rpc('verify_booking_payment', {
    p_operation: randomUUID(), p_payment_id: balPayId, p_receipt_no: 'RCP-BAL-002', p_proof_document: balRcptDocId,
  }));

  // SM hands over to Back Office
  ok(await sm.rpc('handover_to_bo_sm', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
  }));
  revision++;

  // Back Office PDI & VAHAN Staging
  ok(await bo.rpc('record_bo_pdi', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_status: 'passed', p_inspector: 'Saju K. (Kalamassery Yard)', p_notes: 'PDI Passed. All OK.',
  }));
  revision++;

  ok(await bo.rpc('record_bo_vahan_and_statutory', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_vahan_app_no: 'KL-07-2026-AP-99881', p_form20_signed: true, p_disclaimer_signed: true,
  }));
  revision++;

  // 2. Pre-dispatch access checks: Accounts cannot see booking before dispatch
  const preDispatch = ok(await acc.from('bookings').select('id').eq('id', id));
  check(preDispatch.length === 0, 'Accounts cannot view booking before BO accounts dispatch');

  // Non-accounts role cannot record vehicle invoice
  const nonAccRecord = await so.rpc('record_vehicle_invoice', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_invoice_number: 'INV-TEST-001', p_invoice_date: '2026-11-24',
    p_ex_showroom: 1850000, p_total_amount: 1868500,
  });
  check(nonAccRecord.error?.code === '42501', 'SO cannot record commercial vehicle invoice');

  // 3. BO attaches Customer Photo & Driving Licence (4 KYC docs total) and dispatches to Insurance
  for (const kind of ['customer_photo', 'driving_licence']) {
    const kDocId = ok(await bo.rpc('reserve_booking_document', {
      p_operation: randomUUID(), p_booking: id, p_revision: revision,
      p_kind: kind, p_filename: `${kind}.pdf`, p_mime: 'application/pdf',
      p_size: pdf.length, p_sha256: hash,
    }));
    await bo.storage.from('booking-documents').upload(kDocId, pdf, { contentType: 'application/pdf' });
    ok(await bo.rpc('finalize_booking_document', { p_document: kDocId, p_revision: revision, p_attestation: proof(kDocId, hash) }));
    revision++;
  }

  ok(await bo.rpc('dispatch_bo_department', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision, p_target_dept: 'insurance',
  }));
  revision++;

  // Cross-branch isolation: other branch staff cannot see booking
  const crossBranch = ok(await otherBranch.from('bookings').select('id').eq('id', id));
  check(crossBranch.length === 0, 'Cross-branch staff cannot view booking');

  // 4. RULE D-16 INVARIANT TEST:
  // Invoicing & Accounts dispatch are strictly gated on Motor Insurance issuance.
  // Attempting to dispatch to Accounts or record invoice before insurance must fail!
  const prematureAccDispatch = await bo.rpc('dispatch_bo_department', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision, p_target_dept: 'accounts',
  });
  check(prematureAccDispatch.error?.code === '22023', 'Rule D-16 enforced: Accounts dispatch rejected before insurance policy issued');

  const prematureInvoice = await acc.rpc('record_vehicle_invoice', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_invoice_number: 'INV-NT-2026-001', p_invoice_date: '2026-11-24',
    p_ex_showroom: 1850000, p_total_amount: 1868500,
  });
  check(prematureInvoice.error?.code === '22023' || prematureInvoice.error?.code === '42501', 'Rule D-16 enforced: Vehicle invoice rejected before insurance policy issued');

  // Attempting to reserve vehicle_invoice document before insurance policy issued also fails
  const prematureDoc = await acc.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'vehicle_invoice', p_filename: 'invoice.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  });
  check(prematureDoc.error?.code === '22023' || prematureDoc.error?.code === '42501', 'Rule D-16 enforced: Invoice document reservation rejected before insurance issued');

  // 5. Insurance desk issues policy
  const polDocId = ok(await ins.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'insurance_policy', p_filename: 'policy.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await ins.storage.from('booking-documents').upload(polDocId, pdf, { contentType: 'application/pdf' });
  ok(await ins.rpc('finalize_booking_document', { p_document: polDocId, p_revision: revision, p_attestation: proof(polDocId, hash) }));
  revision++;

  ok(await ins.rpc('record_insurance_policy', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_company_name: 'ICICI Lombard General Insurance',
    p_policy_number: 'POL-ICICI-ACC-99',
    p_policy_type: 'comprehensive_1_3',
    p_idv: 1850000,
    p_premium: 46250,
  }));
  revision++;

  // SO cannot upload BO's Sale Letter; BO uploads Sale Letter & Disclaimer before dispatching Accounts
  const soSaleLetterAttempt = await so.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'sale_letter', p_filename: 'sale_letter.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  });
  check(Boolean(soSaleLetterAttempt.error), 'SO rejected from uploading BO Sale Letter');

  const saleLetterDocId = ok(await bo.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'sale_letter', p_filename: 'sale_letter.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await bo.storage.from('booking-documents').upload(saleLetterDocId, pdf, { contentType: 'application/pdf' });
  ok(await bo.rpc('finalize_booking_document', { p_document: saleLetterDocId, p_revision: revision, p_attestation: proof(saleLetterDocId, hash) }));
  revision++;

  const disclaimerDocId = ok(await bo.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'disclaimer', p_filename: 'disclaimer.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await bo.storage.from('booking-documents').upload(disclaimerDocId, pdf, { contentType: 'application/pdf' });
  ok(await bo.rpc('finalize_booking_document', { p_document: disclaimerDocId, p_revision: revision, p_attestation: proof(disclaimerDocId, hash) }));
  revision++;

  // Now BO dispatches to Accounts, and Accounts can view booking + Sale Letter + Disclaimer and invoice!
  ok(await bo.rpc('dispatch_bo_department', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision, p_target_dept: 'accounts',
  }));
  revision++;

  const postDispatch = ok(await acc.from('bookings').select('id').eq('id', id));
  check(postDispatch.length === 1 && postDispatch[0].id === id, 'Accounts can view booking after dispatch');
  const accDocs = ok(await acc.from('booking_documents').select('kind,status').eq('booking_id', id).in('kind', ['sale_letter', 'disclaimer']));
  check(accDocs.some(d => d.kind === 'sale_letter' && d.status === 'ready') && accDocs.some(d => d.kind === 'disclaimer' && d.status === 'ready'), 'Accounts can read uploaded Sale Letter and Disclaimer');

  // 6. Now that insurance is issued, Accounts can record the Commercial Tax Invoice!
  // Missing invoice number fails
  const missingInvNo = await acc.rpc('record_vehicle_invoice', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_invoice_number: '', p_invoice_date: '2026-11-24',
    p_ex_showroom: 1850000, p_total_amount: 1868500,
  });
  check(missingInvNo.error?.code === '22023', 'Empty invoice number rejected');

  // Non-positive price fails
  const zeroPrice = await acc.rpc('record_vehicle_invoice', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_invoice_number: 'INV-NT-2026-08492', p_invoice_date: '2026-11-24',
    p_ex_showroom: 0, p_total_amount: 1868500,
  });
  check(zeroPrice.error?.code === '22023', 'Zero ex-showroom price rejected');

  // Upload vehicle invoice PDF
  const invDocId = ok(await acc.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'vehicle_invoice', p_filename: 'commercial_invoice.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await acc.storage.from('booking-documents').upload(invDocId, pdf, { contentType: 'application/pdf' });
  ok(await acc.rpc('finalize_booking_document', { p_document: invDocId, p_revision: revision, p_attestation: proof(invDocId, hash) }));
  revision++;

  // Record invoice + Tally Form initially WITHOUT Tally Number (p_tally_voucher_no)
  ok(await acc.rpc('record_vehicle_invoice', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_invoice_number: 'INV-NT-2026-08492',
    p_invoice_date: '2026-11-24',
    p_ex_showroom: 1850000,
    p_tcs: 18500,
    p_total_amount: 1868500,
    p_document_id: invDocId,
  }));
  revision++;

  // Return to BO rejected because Tally Number and FASTag are missing
  const missingTallyNoReturn = await acc.rpc('return_accounts_tally_fastag_to_bo', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
  });
  check(
    missingTallyNoReturn.error?.code === '22023' && missingTallyNoReturn.error?.message?.includes('tally_number_missing'),
    'Return to BO rejected when Tally Number is missing'
  );

  // Record valid Commercial Invoice + Tally Voucher Number
  const invoiceOp = randomUUID();
  const invRes = ok(await acc.rpc('record_vehicle_invoice', {
    p_operation: invoiceOp, p_booking: id, p_revision: revision,
    p_invoice_number: 'INV-NT-2026-08492',
    p_invoice_date: '2026-11-24',
    p_ex_showroom: 1850000,
    p_tcs: 18500,
    p_total_amount: 1868500,
    p_document_id: invDocId,
    p_tally_voucher_no: 'TLY-SALES-2026-08492',
    p_tally_entry_date: '2026-11-24',
    p_tally_narration: 'Vehicle tax invoice posted in Tally',
  }));
  check(invRes === id, 'record_vehicle_invoice returned booking ID');
  revision++;

  // Verify accounts_records has invoice & Tally details
  const recAfterInv = ok(await acc.from('accounts_records').select('*').eq('booking_id', id).single());
  check(recAfterInv.invoice_number === 'INV-NT-2026-08492', 'Invoice number recorded');
  check(recAfterInv.tally_voucher_no === 'TLY-SALES-2026-08492', 'Tally voucher number recorded');
  check(recAfterInv.tally_entry_date === '2026-11-24', 'Tally entry date recorded');
  check(Number(recAfterInv.ex_showroom_amount) === 1850000, 'Ex-showroom amount recorded');
  check(Number(recAfterInv.total_invoice_amount) === 1868500, 'Total invoice amount recorded');
  check(recAfterInv.invoice_document_id === invDocId, 'Invoice PDF document linked');
  check(recAfterInv.invoiced_by !== null, 'Invoiced by staff recorded');

  // Idempotency: replaying invoice with same operation ID returns same result
  const invReplay = ok(await acc.rpc('record_vehicle_invoice', {
    p_operation: invoiceOp, p_booking: id, p_revision: revision - 1,
    p_invoice_number: 'INV-NT-2026-08492',
    p_invoice_date: '2026-11-24',
    p_ex_showroom: 1850000,
    p_tcs: 18500,
    p_total_amount: 1868500,
    p_document_id: invDocId,
    p_tally_voucher_no: 'TLY-SALES-2026-08492',
    p_tally_entry_date: '2026-11-24',
    p_tally_narration: 'Vehicle tax invoice posted in Tally',
  }));
  check(invReplay === id, 'Invoice recording replay is idempotent');

  // Premature return before FASTag must fail
  const prematureReturn = await acc.rpc('return_accounts_tally_fastag_to_bo', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
  });
  check(prematureReturn.error?.code === '22023', 'Return to BO rejected before FASTag issuance & upload');

  // Record FASTag WITHOUT receipt document first, verify return_accounts_tally_fastag_to_bo rejects with fastag_document_missing
  ok(await acc.rpc('record_fastag_issuance', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_fastag_tag_id: '607417-TAG-882910',
    p_fastag_bank: 'ICICI Bank (NETC FASTag)',
  }));
  revision++;

  const missingFastagDocReturn = await acc.rpc('return_accounts_tally_fastag_to_bo', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
  });
  check(
    missingFastagDocReturn.error?.code === '22023' && missingFastagDocReturn.error?.message?.includes('fastag_document_missing'),
    'Return to BO rejected when FASTag receipt document is missing'
  );

  // 7. FASTag Issuance (with PDF/JPEG upload) & Cashier Handover (SRC-A04, SRC-C01, SRC-H09)
  const fastagDocId = ok(await acc.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'fastag_document', p_filename: 'fastag_slip.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await acc.storage.from('booking-documents').upload(fastagDocId, pdf, { contentType: 'application/pdf' });
  ok(await acc.rpc('finalize_booking_document', { p_document: fastagDocId, p_revision: revision, p_attestation: proof(fastagDocId, hash) }));
  revision++;

  const fastagRes = ok(await acc.rpc('record_fastag_issuance', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_fastag_tag_id: '607417-TAG-882910',
    p_fastag_bank: 'ICICI Bank (NETC FASTag)',
    p_security_deposit: 200,
    p_wallet_balance: 300,
    p_document_id: fastagDocId,
    p_fastag_mobile: '9847013013',
    p_portal_ref: 'ICICI-FT-882910',
    p_remarks: 'Activated and verified against KYC',
  }));
  check(fastagRes === id, 'FASTag issuance returned booking ID');
  revision++;

  // Also test without fastag receipt upload first -> already covered; check FASTag saved values
  const recAfterTag = ok(await acc.from('accounts_records').select('*').eq('booking_id', id).single());
  check(recAfterTag.fastag_tag_id === '607417-TAG-882910', 'FASTag tag ID recorded');
  check(recAfterTag.fastag_document_id === fastagDocId, 'FASTag slip document linked');
  check(recAfterTag.fastag_mobile === '9847013013', 'FASTag linked mobile recorded');
  check(recAfterTag.fastag_portal_ref === 'ICICI-FT-882910', 'FASTag portal reference recorded');
  check(recAfterTag.fastag_handover_status === 'pending_handover', 'Initial handover status is pending_handover');

  // Unauthorized role cannot return Tally & FASTag to BO
  const soReturnAttempt = await so.rpc('return_accounts_tally_fastag_to_bo', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
  });
  check(soReturnAttempt.error?.code === '42501', 'SO rejected from returning Accounts file to BO');

  // Accounts returns Tally & FASTag docs back to BO (SRC-H06)
  const returnToBoOp = randomUUID();
  const returnToBoRes = ok(await acc.rpc('return_accounts_tally_fastag_to_bo', {
    p_operation: returnToBoOp, p_booking: id, p_revision: revision,
  }));
  check(returnToBoRes === id, 'return_accounts_tally_fastag_to_bo returned booking ID');
  revision++;

  const prepAfterReturn = ok(await bo.from('bo_preparations').select('*').eq('booking_id', id).single());
  check(prepAfterReturn.accounts_returned_at !== null, 'bo_preparations.accounts_returned_at recorded');
  check(prepAfterReturn.accounts_returned_by !== null, 'bo_preparations.accounts_returned_by recorded');

  const boVisibleDocs = ok(await bo.from('booking_documents').select('kind,status').eq('booking_id', id).in('kind', ['vehicle_invoice', 'fastag_document']));
  check(
    boVisibleDocs.some(d => d.kind === 'vehicle_invoice' && d.status === 'ready') &&
    boVisibleDocs.some(d => d.kind === 'fastag_document' && d.status === 'ready'),
    'BO can read returned Tally/Invoice and FASTag receipt documents'
  );

  // Cashier acknowledges physical FASTag handover
  const handoverRes = ok(await cashier.rpc('acknowledge_fastag_handover', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_notes: 'Affixed to windshield and handed receipt to customer',
  }));
  check(handoverRes === id, 'Cashier acknowledged FASTag handover');
  revision++;

  const recAfterHandover = ok(await acc.from('accounts_records').select('*').eq('booking_id', id).single());
  check(recAfterHandover.fastag_handover_status === 'handed_over', 'Handover status updated to handed_over');
  check(recAfterHandover.fastag_handover_by !== null, 'Handover by staff recorded');

  // 8. BO VAHAN Verification Checkbox -> Auto-dispatch Road Tax (SRC-H07) -> Accounts Road Tax
  const taxDocId = ok(await acc.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'road_tax_receipt', p_filename: 'road_tax_challan.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await acc.storage.from('booking-documents').upload(taxDocId, pdf, { contentType: 'application/pdf' });
  ok(await acc.rpc('finalize_booking_document', { p_document: taxDocId, p_revision: revision, p_attestation: proof(taxDocId, hash) }));
  revision++;

  // Road tax blocked until BO checks VAHAN verification checkbox
  const prematureRoadTax = await acc.rpc('record_road_tax_payment', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_receipt_no: 'KL-ETR-2026-98124', p_amount: 277500, p_payment_mode: 'upi', p_paid_date: '2026-11-24', p_document_id: taxDocId,
  });
  check(prematureRoadTax.error?.code === '22023', 'Road tax blocked before BO VAHAN verification checkbox');

  // SO cannot verify BO VAHAN documents
  const soVahanVerify = await so.rpc('verify_bo_vahan_and_send_road_tax', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
  });
  check(soVahanVerify.error?.code === '42501', 'SO rejected from BO VAHAN verification');

  // BO checks VAHAN verification checkbox -> auto-dispatches Road Tax to Accounts
  const vahanVerifyRes = ok(await bo.rpc('verify_bo_vahan_and_send_road_tax', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
  }));
  check(vahanVerifyRes === id, 'verify_bo_vahan_and_send_road_tax returned booking ID');
  revision++;

  const prepAfterVahanVerify = ok(await bo.from('bo_preparations').select('*').eq('booking_id', id).single());
  check(prepAfterVahanVerify.vahan_docs_verified_at !== null, 'bo_preparations.vahan_docs_verified_at recorded');
  check(prepAfterVahanVerify.road_tax_dispatched_at !== null, 'bo_preparations.road_tax_dispatched_at recorded');

  const taxRes = ok(await acc.rpc('record_road_tax_payment', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_receipt_no: 'KL-ETR-2026-98124',
    p_amount: 277500,
    p_payment_mode: 'upi',
    p_paid_date: '2026-11-24',
    p_document_id: taxDocId,
  }));
  check(taxRes === id, 'Road tax payment returned booking ID');
  revision++;

  const recAfterTax = ok(await acc.from('accounts_records').select('*').eq('booking_id', id).single());
  check(recAfterTax.road_tax_receipt_no === 'KL-ETR-2026-98124', 'Road tax receipt number recorded');
  check(Number(recAfterTax.road_tax_amount) === 277500, 'Road tax amount recorded');
  check(recAfterTax.road_tax_document_id === taxDocId, 'Road tax challan document linked');

  // Permanent flow: reg_completed_at stays null until BO allocates number plate
  const prepAfterPermTax = ok(await bo.from('bo_preparations').select('*').eq('booking_id', id).single());
  check(prepAfterPermTax.reg_completed_at === null, 'Permanent registration remains waiting before plate allocation');

  // BO allocates permanent vehicle number plate -> reg_completion_mode = 'permanent'
  ok(await bo.rpc('record_rto_registration', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_registration_no: 'kl-07-cs-4491', p_registration_date: '2026-11-24',
    p_location: 'Ernakulam RTO (KL-07)', p_hsrp_status: 'fitted', p_rc_status: 'generated',
  }));
  revision++;
  const prepAfterPermPlate = ok(await bo.from('bo_preparations').select('*').eq('booking_id', id).single());
  check(prepAfterPermPlate.rto_registration_no === 'KL-07-CS-4491', 'Permanent plate stored uppercase');
  check(prepAfterPermPlate.reg_completion_mode === 'permanent' && prepAfterPermPlate.reg_completed_at !== null, 'Permanent registration completed after plate allocation');

  // Temporary registration flow: Road Tax leaves Temporary waiting until BO uploads Temporary Registration Certificate
  const tempData = { ...data, customer_code: `TEMP-TEST-${randomUUID()}`, booking_number: 'ACC-TEMP-01', registration_type: 'temporary' };
  const tempId = ok(await so.rpc('save_booking_draft', { p_operation: randomUUID(), p_membership: scope, p_data: tempData, p_confirmed: true }));
  let tempRev = 1;
  for (const kind of ['aadhaar', 'pan']) {
    const dId = ok(await so.rpc('reserve_booking_document', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_kind: kind, p_filename: `${kind}.pdf`, p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash }));
    await so.storage.from('booking-documents').upload(dId, pdf, { contentType: 'application/pdf' });
    ok(await so.rpc('finalize_booking_document', { p_document: dId, p_revision: tempRev, p_attestation: proof(dId, hash) }));
    tempRev++;
  }
  const tAdvDoc = ok(await so.rpc('reserve_booking_document', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_kind: 'payment_receipt', p_filename: 'adv.pdf', p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash }));
  await so.storage.from('booking-documents').upload(tAdvDoc, pdf, { contentType: 'application/pdf' });
  ok(await so.rpc('finalize_booking_document', { p_document: tAdvDoc, p_revision: tempRev, p_attestation: proof(tAdvDoc, hash) }));
  tempRev++;
  const tPayId = ok(await so.rpc('record_booking_payment', { p_operation: randomUUID(), p_booking: tempId, p_amount: 50000, p_method: 'upi', p_reference: 'UPI-TEMP-01', p_payment_type: 'booking_advance', p_proof_document: tAdvDoc }));
  const tRcpt = ok(await cashier.rpc('reserve_booking_document', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_kind: 'cashier_receipt', p_filename: 'rcpt.pdf', p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash }));
  await cashier.storage.from('booking-documents').upload(tRcpt, pdf, { contentType: 'application/pdf' });
  ok(await cashier.rpc('finalize_booking_document', { p_document: tRcpt, p_revision: tempRev, p_attestation: proof(tRcpt, hash) }));
  tempRev++;
  ok(await cashier.rpc('verify_booking_payment', { p_operation: randomUUID(), p_payment_id: tPayId, p_receipt_no: 'REC-TEMP-01', p_proof_document: tRcpt }));
  ok(await so.rpc('send_booking_to_tl', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev })); tempRev++;
  ok(await tl.rpc('receive_sales_file', { p_booking: tempId, p_revision: tempRev }));
  ok(await tl.rpc('save_tl_counter_check', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_data: {}, p_address_status: 'right', p_aadhaar_status: 'right', p_pan_status: 'right' })); tempRev++;
  ok(await tl.rpc('approve_booking_tl', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev })); tempRev++;
  ok(await sm.rpc('verify_discount_sm', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_approved_discount: 0, p_existing_customer: false })); tempRev++;
  ok(await sm.rpc('allocate_vehicle_sm', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_allocation_ref: 'MBJTEMP0001' })); tempRev++;
  ok(await so.rpc('record_customer_intimation', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_notes: 'Temp test' })); tempRev++;
  const tBalDoc = ok(await so.rpc('reserve_booking_document', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_kind: 'payment_receipt', p_filename: 'bal.pdf', p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash }));
  await so.storage.from('booking-documents').upload(tBalDoc, pdf, { contentType: 'application/pdf' });
  ok(await so.rpc('finalize_booking_document', { p_document: tBalDoc, p_revision: tempRev, p_attestation: proof(tBalDoc, hash) })); tempRev++;
  const tBalId = ok(await so.rpc('record_booking_payment', { p_operation: randomUUID(), p_booking: tempId, p_amount: 100000, p_method: 'upi', p_reference: 'BAL-TEMP-01', p_payment_type: 'balance_payment', p_proof_document: tBalDoc }));
  const tBalRcpt = ok(await cashier.rpc('reserve_booking_document', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_kind: 'cashier_receipt', p_filename: 'brcpt.pdf', p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash }));
  await cashier.storage.from('booking-documents').upload(tBalRcpt, pdf, { contentType: 'application/pdf' });
  ok(await cashier.rpc('finalize_booking_document', { p_document: tBalRcpt, p_revision: tempRev, p_attestation: proof(tBalRcpt, hash) })); tempRev++;
  ok(await cashier.rpc('verify_booking_payment', { p_operation: randomUUID(), p_payment_id: tBalId, p_receipt_no: 'REC-TBAL-01', p_proof_document: tBalRcpt }));
  ok(await sm.rpc('handover_to_bo_sm', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev })); tempRev++;
  ok(await bo.rpc('record_bo_pdi', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_status: 'passed', p_inspector: 'Saju K.', p_notes: 'Temp OK' })); tempRev++;
  for (const kind of ['customer_photo', 'driving_licence']) {
    const kDocId = ok(await bo.rpc('reserve_booking_document', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_kind: kind, p_filename: `${kind}.pdf`, p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash }));
    await bo.storage.from('booking-documents').upload(kDocId, pdf, { contentType: 'application/pdf' });
    ok(await bo.rpc('finalize_booking_document', { p_document: kDocId, p_revision: tempRev, p_attestation: proof(kDocId, hash) })); tempRev++;
  }
  ok(await bo.rpc('dispatch_bo_department', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_target_dept: 'insurance' })); tempRev++;
  const tPolDoc = ok(await ins.rpc('reserve_booking_document', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_kind: 'insurance_policy', p_filename: 'tpol.pdf', p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash }));
  await ins.storage.from('booking-documents').upload(tPolDoc, pdf, { contentType: 'application/pdf' });
  ok(await ins.rpc('finalize_booking_document', { p_document: tPolDoc, p_revision: tempRev, p_attestation: proof(tPolDoc, hash) })); tempRev++;
  ok(await ins.rpc('record_insurance_policy', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_company_name: 'ICICI Lombard', p_policy_number: 'POL-TEMP-01', p_policy_type: 'comprehensive_1_3', p_idv: 1850000, p_premium: 46250 })); tempRev++;
  ok(await bo.rpc('dispatch_bo_department', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_target_dept: 'accounts' })); tempRev++;
  ok(await acc.rpc('record_road_tax_payment', { p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_receipt_no: 'KL-TEMP-TAX-01', p_amount: 2950, p_payment_mode: 'upi', p_paid_date: '2026-11-24' })); tempRev++;

  const prepAfterTempTax = ok(await bo.from('bo_preparations').select('*').eq('booking_id', tempId).single());
  check(prepAfterTempTax.reg_completed_at === null && prepAfterTempTax.reg_completion_mode === null && prepAfterTempTax.rc_status === 'pending', 'Temporary registration stays waiting after Road Tax until BO uploads Temporary Registration Certificate');

  // Negative checks: non-BO caller & missing/wrong certificate document are blocked
  const unauthTempCert = await acc.rpc('complete_temp_registration', {
    p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_document_id: tAdvDoc,
  });
  check(unauthTempCert.error?.code === '42501', 'Accounts cannot complete Temporary Registration (BO required)');

  const wrongDocTempCert = await bo.rpc('complete_temp_registration', {
    p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev, p_document_id: tAdvDoc,
  });
  check(wrongDocTempCert.error?.message?.includes('temp_reg_certificate_required'), 'Temporary Registration blocked without valid temp_registration_certificate document');

  // BO uploads Temporary Registration Certificate & completes Temporary Registration
  const tempCertDocId = ok(await bo.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev,
    p_kind: 'temp_registration_certificate', p_filename: 'temp_cert.pdf',
    p_mime: 'application/pdf', p_size: pdf.length, p_sha256: hash,
  }));
  await bo.storage.from('booking-documents').upload(tempCertDocId, pdf, { contentType: 'application/pdf' });
  ok(await bo.rpc('finalize_booking_document', { p_document: tempCertDocId, p_revision: tempRev, p_attestation: proof(tempCertDocId, hash) }));
  tempRev++;

  ok(await bo.rpc('complete_temp_registration', {
    p_operation: randomUUID(), p_booking: tempId, p_revision: tempRev,
    p_document_id: tempCertDocId, p_temp_reg_no: 'kl-07-tmp-2026-01',
  }));
  tempRev++;

  const prepAfterTempCert = ok(await sm.from('bo_preparations').select('*').eq('booking_id', tempId).single());
  check(
    prepAfterTempCert.reg_completion_mode === 'temporary' &&
    prepAfterTempCert.reg_completed_at !== null &&
    prepAfterTempCert.rc_status === 'temporary_completed' &&
    prepAfterTempCert.temp_cert_document_id === tempCertDocId &&
    prepAfterTempCert.rto_registration_no === 'KL-07-TMP-2026-01',
    'Temporary registration completes only after BO uploads certificate and is visible to SM'
  );
  const smAccRead = ok(await sm.from('accounts_records').select('road_tax_receipt_no').eq('booking_id', tempId).single());
  check(smAccRead.road_tax_receipt_no === 'KL-TEMP-TAX-01', 'SM can read completed temporary registration Road Tax receipt');

  // 8b. SO DoubleTick WhatsApp Notifications & Assigned-SO Lookup Checks
  const soUserId = (await so.auth.getUser()).data.user.id;
  // Unauthorized staff (Accounts) cannot modify another staff's WhatsApp number
  const unauthWhatsapp = await acc.rpc('update_staff_whatsapp', {
    p_operation: randomUUID(), p_staff_id: soUserId, p_whatsapp_number: '9995228904',
  });
  check(unauthWhatsapp.error?.code === '42501', 'Non-admin cannot change another staff WhatsApp number');

  // Assigned SO (or Admin) sets WhatsApp number and normalizes 10-digit Indian mobile to +91
  ok(await so.rpc('update_staff_whatsapp', {
    p_operation: randomUUID(), p_staff_id: soUserId, p_whatsapp_number: '9995228904',
  }));
  const soStaffRow = ok(await so.from('staff').select('whatsapp_number').eq('id', soUserId).single());
  check(soStaffRow.whatsapp_number === '+919995228904', 'SO WhatsApp number normalized and saved');

  // Prepare & record Permanent Waiting message for permanent booking (id), verify recipient is ONLY assigned SO
  const permNotifPrep = ok(await acc.rpc('prepare_so_whatsapp_notification', {
    p_booking: id,
    p_stage: 'perm_waiting_plate',
    p_template_name: 'nt_so_perm_waiting_plate',
    p_placeholders: ['SO', 'Customer', 'ORD-PERM', 'HyCross', 'VAHAN-1', 'KL-ETR-2026-98124', 'Rs. 2,77,500'],
    p_message_preview: 'Road tax paid and waiting for permanent number plate allocation.',
    p_allow_retry: false,
  }));
  check(permNotifPrep.should_send === true && permNotifPrep.recipient_phone === '+919995228904', 'DoubleTick prepare resolves assigned SO WhatsApp phone');
  ok(await acc.rpc('record_so_whatsapp_result', {
    p_notification_id: permNotifPrep.notification_id,
    p_status: 'simulated',
    p_error_message: 'Test simulated mode',
  }));

  // Repeating same stage on same booking is strictly idempotent (should_send: false)
  const repeatPrep = ok(await acc.rpc('prepare_so_whatsapp_notification', {
    p_booking: id,
    p_stage: 'perm_waiting_plate',
    p_template_name: 'nt_so_perm_waiting_plate',
    p_placeholders: ['SO'],
    p_message_preview: 'Repeat test',
    p_allow_retry: false,
  }));
  check(repeatPrep.should_send === false && repeatPrep.status === 'simulated', 'Repeated stage WhatsApp notification is deduplicated');

  // Temporary booking notification read by SO via RLS
  const tempNotifPrep = ok(await acc.rpc('prepare_so_whatsapp_notification', {
    p_booking: tempId,
    p_stage: 'temp_reg_completed',
    p_template_name: 'nt_so_temp_reg_completed',
    p_placeholders: ['SO', 'Temp Reg Cust'],
    p_message_preview: 'Road tax paid and Temporary Registration completed.',
    p_allow_retry: false,
  }));
  ok(await acc.rpc('record_so_whatsapp_result', {
    p_notification_id: tempNotifPrep.notification_id,
    p_status: 'sent',
    p_provider_message_id: 'dt-msg-001',
  }));
  const soNotifRows = ok(await so.from('so_whatsapp_notifications').select('stage,status,recipient_phone').eq('booking_id', tempId));
  check(soNotifRows.some(r => r.stage === 'temp_reg_completed' && r.status === 'sent' && r.recipient_phone === '+919995228904'), 'SO can read DoubleTick WhatsApp log for their booking');

  // 9. Accounts Clearance Completion (SRC-A06, SRC-H06, SRC-T04)
  const clearRes = ok(await acc.rpc('complete_accounts_clearance', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
  }));
  check(clearRes === id, 'complete_accounts_clearance returned booking ID');
  revision++;

  const finalRec = ok(await acc.from('accounts_records').select('*').eq('booking_id', id).single());
  check(finalRec.status === 'cleared', 'Accounts record status is cleared');

  const finalPrep = ok(await bo.from('bo_preparations').select('*').eq('booking_id', id).single());
  check(finalPrep.accounts_completed_at !== null, 'bo_preparations.accounts_completed_at recorded');
  check(finalPrep.accounts_completed_by !== null, 'bo_preparations.accounts_completed_by recorded');

  // 10. Audit Trail Verification
  const auditRows = (await pool.query(
    "select action, reason from public.audit_events where target_id=$1 and action in ('accounts.invoice_recorded', 'accounts.fastag_issued', 'accounts.returned_to_bo', 'bo.vahan_verified_and_sent_road_tax', 'cashier.fastag_handed_over', 'accounts.road_tax_recorded', 'accounts.clearance_completed') order by occurred_at asc",
    [id]
  )).rows;
  check(new Set(auditRows.map(a => a.action)).size === 7, 'All 7 Accounts, BO VAHAN, and Cashier audit event types recorded');
  check(auditRows.some(a => a.action === 'bo.vahan_verified_and_sent_road_tax'), 'BO VAHAN verification & Road Tax dispatch audit logged');
  check(auditRows.some(a => a.action === 'accounts.returned_to_bo'), 'Accounts return to BO audit logged');
  check(auditRows.some(a => a.action === 'accounts.invoice_recorded' && a.reason.includes('INV-NT-2026-08492')), 'Invoice audit logged');
  check(auditRows.some(a => a.action === 'cashier.fastag_handed_over'), 'Cashier FASTag handover audit logged');
  check(auditRows.some(a => a.action === 'accounts.road_tax_recorded' && a.reason.includes('KL-ETR-2026-98124')), 'Road tax audit logged');
  check(auditRows.some(a => a.action === 'accounts.clearance_completed'), 'Accounts clearance audit logged');

  console.log(`Passed ${checks} Accounts commercial invoicing, FASTag, road tax, and clearance checks.`);
} finally {
  await pool.end();
}
