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
  const bo = await login('bo5@example.test');
  const ins = await login('insurance6@example.test');
  const otherBranch = await login('so13@example.test');

  // 1. Create a booking through SO -> TL -> SM -> bo_review
  const data = {
    customer_code: `INS-TEST-${randomUUID()}`,
    customer_name: 'Insurance Test Customer',
    booking_number: 'INS-FLOW-01',
    booking_date: '2026-11-24',
    enquiry_number: 'ENQ-INS-01',
    communication_address: 'Kalamassery Showroom Test Address',
    contact_person: 'Insurance Test Customer',
    pin: '682024',
    model: 'Innova HyCross',
    suffix_1: 'ZX (O)',
    colour_1: 'Pearl White',
    registration_same: 'yes',
    registration_name: 'Insurance Test Customer',
    registration_address: 'Kalamassery Showroom Test Address',
    registration_pin: '682024',
    registration_model: 'Innova HyCross',
    registration_suffix: 'ZX (O)',
    registration_colour: 'Pearl White',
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
    await so.storage.from('booking-documents').upload(docId, pdf, { contentType: 'application/pdf' });
    ok(await so.rpc('finalize_booking_document', {
      p_document: docId, p_revision: revision, p_attestation: proof(docId),
    }));
    revision++;
  }

  // Record advance payment & Cashier verify
  const advPayDocId = ok(await so.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'payment_receipt', p_filename: 'adv_receipt.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await so.storage.from('booking-documents').upload(advPayDocId, pdf, { contentType: 'application/pdf' });
  ok(await so.rpc('finalize_booking_document', { p_document: advPayDocId, p_revision: revision, p_attestation: proof(advPayDocId) }));
  revision++;

  const advPayId = ok(await so.rpc('record_booking_payment', {
    p_operation: randomUUID(), p_booking: id, p_amount: 25000, p_method: 'upi', p_reference: 'ADV-001', p_payment_type: 'booking_advance', p_proof_document: advPayDocId,
  }));
  const cashier = await login('cashier8@example.test');
  const advRcptDocId = ok(await cashier.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'cashier_receipt', p_filename: 'adv_cashier_receipt.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await cashier.storage.from('booking-documents').upload(advRcptDocId, pdf, { contentType: 'application/pdf' });
  ok(await cashier.rpc('finalize_booking_document', { p_document: advRcptDocId, p_revision: revision, p_attestation: proof(advRcptDocId) }));
  revision++;
  ok(await cashier.rpc('verify_booking_payment', {
    p_operation: randomUUID(), p_payment_id: advPayId, p_receipt_no: 'RCP-ADV-001', p_proof_document: advRcptDocId,
  }));

  // SO sends to TL
  ok(await so.rpc('send_booking_to_tl', { p_operation: randomUUID(), p_booking: id, p_revision: revision }));
  revision++;

  // TL receives, verifies basic checks, and approves
  ok(await tl.rpc('receive_sales_file', { p_booking: id, p_revision: revision }));
  ok(await tl.rpc('save_tl_counter_check', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision, p_data: {},
    p_address_status: 'right', p_aadhaar_status: 'right', p_pan_status: 'right',
  }));
  revision++;
  ok(await tl.rpc('approve_booking_tl', { p_operation: randomUUID(), p_booking: id, p_revision: revision }));
  revision++;

  // SM verifies discount and allocates vehicle
  ok(await sm.rpc('verify_discount_sm', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_approved_discount: 0, p_existing_customer: false,
  }));
  revision++;
  ok(await sm.rpc('allocate_vehicle_sm', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision, p_allocation_ref: 'MBJ11ZX202699889',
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
  ok(await so.rpc('finalize_booking_document', { p_document: balPayDocId, p_revision: revision, p_attestation: proof(balPayDocId) }));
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
  ok(await cashier.rpc('finalize_booking_document', { p_document: balRcptDocId, p_revision: revision, p_attestation: proof(balRcptDocId) }));
  revision++;
  ok(await cashier.rpc('verify_booking_payment', {
    p_operation: randomUUID(), p_payment_id: balPayId, p_receipt_no: 'RCP-BAL-002', p_proof_document: balRcptDocId,
  }));

  // SM hands over to Back Office
  ok(await sm.rpc('handover_to_bo_sm', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
  }));
  revision++;

  // 2. Back Office PDI & VAHAN Staging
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

  // 3. Before dispatch: Insurance cannot see the file
  const preDispatch = ok(await ins.from('bookings').select('id').eq('id', id));
  check(preDispatch.length === 0, 'Insurance cannot view booking before insurance dispatch');

  // Non-insurance role cannot record insurance
  const nonInsRecord = await so.rpc('record_insurance_policy', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_company_name: 'ICICI Lombard', p_policy_number: 'POL-001', p_policy_type: 'comprehensive_1_3',
    p_idv: 1850000, p_premium: 46000,
  });
  check(nonInsRecord.error?.code === '42501', 'SO cannot record insurance policy');

  // 4. BO cannot dispatch to Insurance without all 4 KYC docs (Photo, Aadhaar, PAN, Driving Licence)
  const missingBothIns = await bo.rpc('dispatch_bo_department', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision, p_target_dept: 'insurance',
  });
  check(
    Boolean(missingBothIns.error?.message?.includes('insurance_4_kyc_docs_required')),
    'BO Insurance dispatch blocked when Customer Photo & Driving Licence are missing',
  );

  // Attach Customer Photo (still missing Driving Licence -> blocked)
  const custPhotoDocId = ok(await bo.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'customer_photo', p_filename: 'customer_photo.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await bo.storage.from('booking-documents').upload(custPhotoDocId, pdf, { contentType: 'application/pdf' });
  ok(await bo.rpc('finalize_booking_document', { p_document: custPhotoDocId, p_revision: revision, p_attestation: proof(custPhotoDocId) }));
  revision++;

  const missingDlIns = await bo.rpc('dispatch_bo_department', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision, p_target_dept: 'insurance',
  });
  check(
    Boolean(missingDlIns.error?.message?.includes('insurance_4_kyc_docs_required') && missingDlIns.error?.message?.includes('Driving Licence')),
    'BO Insurance dispatch blocked when Driving Licence is missing',
  );

  // Attach Driving Licence -> now all 4 KYC docs are ready
  const dlDocId = ok(await bo.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'driving_licence', p_filename: 'driving_licence.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await bo.storage.from('booking-documents').upload(dlDocId, pdf, { contentType: 'application/pdf' });
  ok(await bo.rpc('finalize_booking_document', { p_document: dlDocId, p_revision: revision, p_attestation: proof(dlDocId) }));
  revision++;

  // BO dispatches to Insurance
  ok(await bo.rpc('dispatch_bo_department', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision, p_target_dept: 'insurance',
  }));
  revision++;

  // Now Insurance can see the file!
  const postDispatch = ok(await ins.from('bookings').select('id').eq('id', id));
  check(postDispatch.length === 1 && postDispatch[0].id === id, 'Insurance can view booking after dispatch');

  // Cross-branch isolation: other branch staff cannot view booking
  const crossBranch = ok(await otherBranch.from('bookings').select('id').eq('id', id));
  check(crossBranch.length === 0, 'Cross-branch staff cannot view booking');

  // 5. Insurance Policy Validation Checks
  // Missing policy number fails
  const noPolicyNo = await ins.rpc('record_insurance_policy', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_policy_number: '',
  });
  check(noPolicyNo.error?.code === '22023', 'Missing policy number rejected');

  // Non-positive IDV fails when explicitly supplied
  const badIdv = await ins.rpc('record_insurance_policy', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_policy_number: 'POL-001', p_idv: 0, p_premium: 46000,
  });
  check(badIdv.error?.code === '22023', 'Zero IDV rejected when supplied');

  // 6. Insurance uploads policy document
  const polDocId = ok(await ins.rpc('reserve_booking_document', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
    p_kind: 'insurance_policy', p_filename: 'tib_motor_policy.pdf', p_mime: 'application/pdf',
    p_size: pdf.length, p_sha256: hash,
  }));
  await ins.storage.from('booking-documents').upload(polDocId, pdf, { contentType: 'application/pdf' });
  ok(await ins.rpc('finalize_booking_document', { p_document: polDocId, p_revision: revision, p_attestation: proof(polDocId) }));
  revision++;

  // 7. Split Flow: Save Policy without completing (p_complete = false)
  const saveOp = randomUUID();
  const savedId = ok(await ins.rpc('record_insurance_policy', {
    p_operation: saveOp, p_booking: id, p_revision: revision,
    p_policy_number: 'TIB-2026-99881',
    p_document_id: polDocId,
    p_complete: false,
  }));
  check(savedId === id, 'Add Policy (save only) returned booking ID');
  revision++;

  const pendingRow = ok(await ins.from('insurance_policies').select('*').eq('booking_id', id).single());
  check(pendingRow.status === 'pending', 'Saved policy stays pending until explicitly sent to BO');
  check(pendingRow.policy_number === 'TIB-2026-99881', 'Policy number recorded');
  check(pendingRow.company_name === 'Toyota Insurance Broker', 'Default fixed tie-up partner recorded');
  check(pendingRow.idv_amount === null, 'IDV omitted cleanly for minimal tie-up handoff');
  check(pendingRow.premium_amount === null, 'Premium omitted cleanly for minimal tie-up handoff');
  check(pendingRow.document_id === polDocId, 'Policy document linked');

  const preReturnPrep = ok(await ins.from('bo_preparations').select('*').eq('booking_id', id).single());
  check(preReturnPrep.insurance_completed_at === null, 'BO return timestamp stays null until Send to Back Office');

  // BO cannot dispatch Accounts while Insurance only saved draft (not yet returned to BO)
  const blockedAccPreReturn = await bo.rpc('dispatch_bo_department', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision, p_target_dept: 'accounts',
  });
  check(
    blockedAccPreReturn.error?.code === '22023' &&
      blockedAccPreReturn.error?.message?.includes('insurance_must_precede_invoicing'),
    'BO cannot proceed to Accounts while Insurance draft is not returned to BO'
  );

  // BO cannot save VAHAN Application No. before Insurance returns file to BO
  const blockedVahanPreReturn = await bo.rpc('save_bo_vahan_application', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision, p_vahan_app_no: 'KL26092914138925',
  });
  check(
    blockedVahanPreReturn.error?.code === '22023' &&
      blockedVahanPreReturn.error?.message?.includes('insurance_completion_required'),
    'BO cannot save VAHAN Application No. while Insurance has not returned to BO'
  );

  // Non-Insurance role cannot return insurance file to BO
  const nonInsReturn = await so.rpc('return_insurance_to_bo', {
    p_operation: randomUUID(), p_booking: id, p_revision: revision,
  });
  check(nonInsReturn.error?.code === '42501', 'SO cannot send insurance file to BO');

  // 8. Explicit Send to Back Office via return_insurance_to_bo
  const returnOp = randomUUID();
  const returnedId = ok(await ins.rpc('return_insurance_to_bo', {
    p_operation: returnOp, p_booking: id, p_revision: revision,
  }));
  check(returnedId === id, 'return_insurance_to_bo returned booking ID');
  revision++;

  const policyRow = ok(await ins.from('insurance_policies').select('*').eq('booking_id', id).single());
  check(policyRow.status === 'issued', 'Policy status becomes issued after Send to BO');
  check(policyRow.issued_by !== null, 'Issuing staff recorded');

  const prepRow = ok(await ins.from('bo_preparations').select('*').eq('booking_id', id).single());
  check(prepRow.insurance_completed_at !== null, 'insurance_completed_at timestamp recorded in bo_preparations');
  check(prepRow.insurance_completed_by !== null, 'insurance_completed_by recorded');

  // Idempotency: replay save & return operations return same ID without error
  const saveReplay = ok(await ins.rpc('record_insurance_policy', {
    p_operation: saveOp, p_booking: id, p_revision: revision - 2,
    p_policy_number: 'TIB-2026-99881', p_document_id: polDocId, p_complete: false,
  }));
  check(saveReplay === id, 'Replay with same save operation ID is idempotent');

  const returnReplay = ok(await ins.rpc('return_insurance_to_bo', {
    p_operation: returnOp, p_booking: id, p_revision: revision - 1,
  }));
  check(returnReplay === id, 'Replay with same return_insurance_to_bo operation ID is idempotent');

  // Verify Audit Trail
  const audit = (await pool.query(
    "select action, reason from public.audit_events where target_id=$1 and action in ('insurance.policy_saved','insurance.policy_issued')",
    [id]
  )).rows;
  check(audit.some(a => a.action === 'insurance.policy_saved'), 'Audit event insurance.policy_saved logged');
  const issuedAudit = audit.find(a => a.action === 'insurance.policy_issued');
  check(Boolean(issuedAudit) && issuedAudit.reason.includes('TIB-2026-99881'), 'Audit event insurance.policy_issued logged with policy number');

  // 9. Extended fields: company, policy tenure, coverage type, margin -> finance_ledger_entries sync, PA cover
  const extSaveId = ok(await ins.rpc('record_insurance_policy', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
    p_policy_number: 'TIB-2026-99881-REV',
    p_company_name: 'Toyota Insurance (TATA AIG)',
    p_premium: 64200,
    p_document_id: polDocId,
    p_complete: true,
    p_policy_tenure_type: '3_3',
    p_coverage_type: 'bumper_to_bumper_rti',
    p_margin: 9500,
    p_pa_cover: '15L CPA Owner-Driver',
  }));
  check(extSaveId === id, 'Extended policy fields recorded');
  revision++;

  const extPolicy = ok(await ins.from('insurance_policies').select('*').eq('booking_id', id).single());
  check(extPolicy.insurance_channel === 'in_house', 'Default insurance channel is in_house');
  check(extPolicy.policy_tenure_type === '3_3', 'Policy tenure 3_3 saved');
  check(extPolicy.coverage_type === 'bumper_to_bumper_rti', 'Coverage type bumper_to_bumper_rti saved');
  check(Number(extPolicy.margin_amount) === 9500, 'Margin amount 9500 saved');
  check(extPolicy.pa_cover === '15L CPA Owner-Driver', 'PA cover text saved');

  const ledgerRows = (await pool.query(
    'select insurance_commission from public.finance_ledger_entries where booking_id=$1',
    [id]
  )).rows;
  check(ledgerRows.length === 1 && Number(ledgerRows[0].insurance_commission) === 9500, 'Margin synced to finance_ledger_entries.insurance_commission');

  // 10. External insurance channel validation & persistence
  const emptyReason = await ins.rpc('record_external_insurance', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
    p_reason: '',
  });
  check(emptyReason.error?.code === '22023', 'External insurance rejects empty reason');

  const nonInsExternal = await so.rpc('record_external_insurance', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
    p_reason: 'lower_external_quote',
  });
  check(nonInsExternal.error?.code === '42501', 'SO cannot record external insurance');

  const externalId = ok(await ins.rpc('record_external_insurance', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
    p_reason: 'lower_external_quote',
    p_notes: 'Matched 50% NCB outside quote',
    p_company_name: 'ICICI Lombard Direct',
    p_policy_number: 'EXT-9912',
    p_complete: true,
  }));
  check(externalId === id, 'record_external_insurance recorded booking ID');
  revision++;

  const externalRow = ok(await ins.from('insurance_policies').select('*').eq('booking_id', id).single());
  check(externalRow.insurance_channel === 'external', 'Insurance channel updated to external');
  check(externalRow.external_reason === 'lower_external_quote', 'External reason stored for reporting');
  check(Number(externalRow.margin_amount) === 0, 'External insurance resets margin to 0');

  const ledgerAfterExt = (await pool.query(
    'select insurance_commission from public.finance_ledger_entries where booking_id=$1',
    [id]
  )).rows;
  check(Number(ledgerAfterExt[0].insurance_commission) === 0, 'External insurance zeroes finance_ledger_entries.insurance_commission');

  // 11. BO VAHAN Application No. save after Insurance returns to BO
  const soVahanAttempt = await so.rpc('save_bo_vahan_application', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
    p_vahan_app_no: 'KL26092914138925',
  });
  check(soVahanAttempt.error?.code === '42501', 'SO blocked from save_bo_vahan_application');

  const vahanSaveId = ok(await bo.rpc('save_bo_vahan_application', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
    p_vahan_app_no: 'kl26092914138925',
  }));
  check(vahanSaveId === id, 'BO saved VAHAN Application No. after Insurance returned to BO');
  revision++;

  const vahanPrepCheck = ok(await bo.from('bo_preparations').select('*').eq('booking_id', id).single());
  check(
    vahanPrepCheck.vahan_app_no === 'KL26092914138925' &&
      vahanPrepCheck.vahan_entered_at !== null &&
      vahanPrepCheck.form20_signed === true &&
      vahanPrepCheck.disclaimer_signed === true,
    'save_bo_vahan_application uppercased app no and preserved Form 20 & Disclaimer status'
  );

  console.log(`Passed ${checks} Insurance underwriting, document binding, and policy issuance checks.`);
} finally {
  await pool.end();
}
