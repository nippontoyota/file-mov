'use server';
import { randomUUID, createHmac } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/modules/identity/actions';
import { requireStaff } from '@/modules/identity/session';
import { safeError, uuid, textField } from '@/lib/errors';
import { inspectDocument } from '@/modules/bookings/documents';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';
import { notifyAssignedSoStage } from '@/modules/notifications/so-whatsapp';

function revalidateAccountsPaths(id: string, extraPaths: string[] = []) {
  revalidatePath('/bookings');
  revalidatePath(`/bookings/${id}`);
  revalidatePath('/accounts');
  revalidatePath(`/accounts/${id}`);
  revalidatePath('/back-office');
  revalidatePath(`/back-office/${id}`);
  for (const path of extraPaths) revalidatePath(path);
  invalidateTags(
    CACHE_TAGS.queues.accounts,
    CACHE_TAGS.queues.backOffice,
    CACHE_TAGS.queues.security,
    CACHE_TAGS.queues.cashier,
    CACHE_TAGS.queues.bookings,
  );
}

type AccountsUploadKind = 'vehicle_invoice' | 'fastag_document' | 'road_tax_receipt';

async function uploadAccountsDocument(params: {
  client: Awaited<ReturnType<typeof requireStaff>>['client'];
  bookingId: string;
  revision: number;
  kind: AccountsUploadKind;
  file: File;
  defaultFilename: string;
  typeErrorMessage: string;
}): Promise<{ documentId: string; nextRevision: number } | { error: string }> {
  const { client, bookingId, revision, kind, file, defaultFilename, typeErrorMessage } = params;
  if (!['application/pdf', 'image/jpeg'].includes(file.type)) {
    return { error: typeErrorMessage };
  }
  const secret = process.env.DOCUMENT_VERIFICATION_SECRET;
  if (!secret) return { error: 'Document verification service unconfigured.' };

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const hash = inspectDocument(bytes, file.type);
    const filename = file.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 200) || defaultFilename;

    const reserved = await client.rpc('reserve_booking_document', {
      p_operation: randomUUID(),
      p_booking: bookingId,
      p_revision: revision,
      p_kind: kind,
      p_filename: filename,
      p_mime: file.type,
      p_size: bytes.length,
      p_sha256: hash,
    });

    if (reserved.error || !reserved.data) {
      return { error: safeError(reserved.error) };
    }

    const documentId = reserved.data;
    const uploaded = await client.storage.from('booking-documents').upload(documentId, bytes, {
      contentType: file.type,
      upsert: false,
    });

    if (uploaded.error && !['409', '400'].includes(String(uploaded.error.statusCode))) {
      return { error: 'Document upload did not complete. Please retry.' };
    }

    const attestation = createHmac('sha256', secret).update(`${documentId}:${hash}`).digest('hex');
    const finalized = await client.rpc('finalize_booking_document', {
      p_document: documentId,
      p_revision: revision,
      p_attestation: attestation,
    });

    if (finalized.error) {
      return { error: safeError(finalized.error) };
    }

    return { documentId, nextRevision: revision + 1 };
  } catch (err) {
    return { error: err instanceof Error ? err.message : typeErrorMessage };
  }
}

export async function recordVehicleInvoice(_: ActionState, form: FormData): Promise<ActionState> {
  const asRole = textField(form, 'as_role', 32) || undefined;
  const { client } = await requireStaff(asRole);
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  let revision = Number(form.get('revision'));

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before saving Tally & invoice details.' };
  }

  const tallyVoucherNo = textField(form, 'tally_voucher_no', 64);
  const tallyEntryDate = textField(form, 'tally_entry_date', 10) || new Date().toISOString().split('T')[0];
  const tallyNarration = textField(form, 'tally_narration', 500);
  const invoiceNumber = textField(form, 'invoice_number', 64);
  const invoiceDate = textField(form, 'invoice_date', 10) || tallyEntryDate;
  const exShowroomRaw = textField(form, 'ex_showroom_amount', 32);
  const tcsRaw = textField(form, 'tcs_amount', 32);
  const totalAmountRaw = textField(form, 'total_invoice_amount', 32);
  const exShowroom = exShowroomRaw ? Number(exShowroomRaw) : undefined;
  const tcs = tcsRaw ? Number(tcsRaw) : 0;
  const totalAmount = totalAmountRaw ? Number(totalAmountRaw) : undefined;

  if (!tallyVoucherNo) return { error: 'Enter the Tally number.' };
  if (!invoiceNumber) return { error: 'Enter the Tally invoice number.' };
  if (exShowroom !== undefined && (!Number.isFinite(exShowroom) || exShowroom <= 0)) {
    return { error: 'Enter a valid ex-showroom price.' };
  }
  if (!Number.isFinite(tcs) || tcs < 0) {
    return { error: 'Enter a valid TCS amount.' };
  }
  if (totalAmount !== undefined && (!Number.isFinite(totalAmount) || totalAmount <= 0)) {
    return { error: 'Enter a valid total invoice amount.' };
  }

  let documentId: string | null = null;
  const invoiceFile = form.get('invoice_file');
  if (invoiceFile instanceof File && invoiceFile.size > 0) {
    const up = await uploadAccountsDocument({
      client,
      bookingId: id,
      revision,
      kind: 'vehicle_invoice',
      file: invoiceFile,
      defaultFilename: 'tally_form',
      typeErrorMessage: 'Tally Form must be a PDF or JPEG document.',
    });
    if ('error' in up) return { error: up.error };
    documentId = up.documentId;
    revision = up.nextRevision;
  } else {
    const { data: existingRec } = await client
      .from('accounts_records')
      .select('invoice_document_id')
      .eq('booking_id', id)
      .maybeSingle();
    if (!existingRec?.invoice_document_id) {
      return { error: 'Upload the Tally Form (PDF or JPEG).' };
    }
  }

  const result = await client.rpc('record_vehicle_invoice', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
    p_invoice_number: invoiceNumber,
    p_invoice_date: invoiceDate,
    p_ex_showroom: exShowroom,
    p_tcs: tcs,
    p_total_amount: totalAmount,
    p_document_id: documentId || undefined,
    p_tally_voucher_no: tallyVoucherNo,
    p_tally_entry_date: tallyEntryDate,
    p_tally_narration: tallyNarration || undefined,
  });

  if (result.error) return { error: safeError(result.error) };

  revalidateAccountsPaths(id);
  return { success: 'Tally details & Tally Form saved.' };
}

export async function recordFastagIssuance(_: ActionState, form: FormData): Promise<ActionState> {
  const asRole = textField(form, 'as_role', 32) || undefined;
  const { client } = await requireStaff(asRole);
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  let revision = Number(form.get('revision'));

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before saving FASTag details.' };
  }

  const tagId = textField(form, 'fastag_tag_id', 64);
  const bank = textField(form, 'fastag_bank', 64);
  const fastagMobile = textField(form, 'fastag_mobile', 32);
  const portalRef = textField(form, 'fastag_portal_ref', 64);
  const remarks = textField(form, 'fastag_remarks', 500);
  const depositRaw = form.get('fastag_security_deposit');
  const walletRaw = form.get('fastag_wallet_balance');
  const deposit = depositRaw !== null && String(depositRaw).trim() !== '' ? Number(depositRaw) : 200;
  const wallet = walletRaw !== null && String(walletRaw).trim() !== '' ? Number(walletRaw) : 300;

  if (!bank) return { error: 'Select or enter the FASTag company.' };
  if (!tagId) return { error: 'Enter the FASTag number.' };
  if (!Number.isFinite(deposit) || deposit < 0) return { error: 'Enter a valid security deposit amount.' };
  if (!Number.isFinite(wallet) || wallet < 0) return { error: 'Enter a valid initial wallet balance.' };

  let documentId: string | null = null;
  const fastagFile = form.get('fastag_file');
  if (fastagFile instanceof File && fastagFile.size > 0) {
    const up = await uploadAccountsDocument({
      client,
      bookingId: id,
      revision,
      kind: 'fastag_document',
      file: fastagFile,
      defaultFilename: 'fastag_issuance_slip',
      typeErrorMessage: 'FASTag receipt must be a PDF or JPEG file.',
    });
    if ('error' in up) return { error: up.error };
    documentId = up.documentId;
    revision = up.nextRevision;
  } else {
    const { data: existingRec } = await client
      .from('accounts_records')
      .select('fastag_document_id')
      .eq('booking_id', id)
      .maybeSingle();
    if (!existingRec?.fastag_document_id) {
      return { error: 'Upload the FASTag receipt (PDF or JPEG).' };
    }
  }

  const result = await client.rpc('record_fastag_issuance', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
    p_fastag_tag_id: tagId,
    p_fastag_bank: bank,
    p_security_deposit: deposit,
    p_wallet_balance: wallet,
    p_document_id: documentId || undefined,
    p_fastag_mobile: fastagMobile || undefined,
    p_portal_ref: portalRef || undefined,
    p_remarks: remarks || undefined,
  });

  if (result.error) return { error: safeError(result.error) };

  revalidateAccountsPaths(id, ['/cashier']);
  return { success: 'FASTag details & receipt saved.' };
}

export async function acknowledgeFastagHandover(_: ActionState, form: FormData): Promise<ActionState> {
  const asRole = textField(form, 'as_role', 32) || undefined;
  const { client } = await requireStaff(asRole);
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  const revision = Number(form.get('revision'));

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before acknowledging handover.' };
  }

  const notes = textField(form, 'notes', 200);

  const result = await client.rpc('acknowledge_fastag_handover', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
    p_notes: notes || undefined,
  });

  if (result.error) return { error: safeError(result.error) };

  revalidateAccountsPaths(id, ['/cashier']);
  return { success: 'FASTag handover acknowledged.' };
}

export async function recordRoadTaxPayment(_: ActionState, form: FormData): Promise<ActionState> {
  const asRole = textField(form, 'as_role', 32) || undefined;
  const { client } = await requireStaff(asRole);
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  let revision = Number(form.get('revision'));

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before saving road tax details.' };
  }

  const receiptNo = textField(form, 'road_tax_receipt_no', 64);
  const amount = Number(form.get('road_tax_amount'));
  const paymentMode = textField(form, 'road_tax_payment_mode', 32) || 'e_treasury_netbanking';
  const paidDate = textField(form, 'road_tax_paid_date', 10) || new Date().toISOString().split('T')[0];

  if (!receiptNo) return { error: 'Enter the VAHAN / e-Treasury road tax reference ID.' };
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'Enter a valid road tax amount.' };

  let documentId: string | null = null;
  const taxFile = form.get('road_tax_file');
  if (taxFile instanceof File && taxFile.size > 0) {
    const up = await uploadAccountsDocument({
      client,
      bookingId: id,
      revision,
      kind: 'road_tax_receipt',
      file: taxFile,
      defaultFilename: 'road_tax_challan',
      typeErrorMessage: 'Road tax receipt must be a PDF or JPEG document.',
    });
    if ('error' in up) return { error: up.error };
    documentId = up.documentId;
    revision = up.nextRevision;
  } else {
    const { data: existingRec } = await client
      .from('accounts_records')
      .select('road_tax_document_id')
      .eq('booking_id', id)
      .maybeSingle();
    if (!existingRec?.road_tax_document_id) {
      return { error: 'Upload the Road Tax receipt (PDF or JPEG).' };
    }
  }

  const result = await client.rpc('record_road_tax_payment', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
    p_receipt_no: receiptNo,
    p_amount: amount,
    p_payment_mode: paymentMode,
    p_paid_date: paidDate,
    p_document_id: documentId || undefined,
  });

  if (result.error) {
    const msg = result.error.message || '';
    if (msg.includes('bo_vahan_verification_required')) {
      return { error: 'Back Office must verify the VAHAN documents & values first before Road Tax can be recorded.' };
    }
    return { error: safeError(result.error) };
  }

  const { data: bookingRegRow } = await client
    .from('bookings')
    .select('data')
    .eq('id', id)
    .maybeSingle();
  const regType =
    bookingRegRow?.data &&
    typeof bookingRegRow.data === 'object' &&
    !Array.isArray(bookingRegRow.data)
      ? String((bookingRegRow.data as Record<string, unknown>).registration_type || '').toLowerCase()
      : '';
  // Temporary Registration now waits for Back Office to upload the Temporary Registration Certificate
  // before SO receives the temp_reg_completed notification.
  if (regType !== 'temporary') {
    await notifyAssignedSoStage({
      client,
      bookingId: id,
      stage: 'perm_waiting_plate',
    });
  }

  revalidateAccountsPaths(id);
  return { success: 'Road tax reference & receipt recorded.' };
}

export async function returnAccountsTallyFastagToBo(_: ActionState, form: FormData): Promise<ActionState> {
  const asRole = textField(form, 'as_role', 32) || undefined;
  const { client } = await requireStaff(asRole);
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  const revision = Number(form.get('revision'));

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before sending Tally & FASTag back to Back Office.' };
  }

  const result = await client.rpc('return_accounts_tally_fastag_to_bo', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
  });

  if (result.error) {
    const msg = result.error.message || '';
    if (msg.includes('tally_number_missing')) {
      return { error: 'Save Tally Number before sending back to Back Office.' };
    }
    if (msg.includes('tally_invoice_missing')) {
      return { error: 'Save Tally Invoice Number before sending back to Back Office.' };
    }
    if (msg.includes('tally_document_missing')) {
      return { error: 'Upload the Tally Form (PDF or JPEG) before sending back to Back Office.' };
    }
    if (msg.includes('fastag_company_missing')) {
      return { error: 'Save FASTag Company before sending back to Back Office.' };
    }
    if (msg.includes('fastag_missing')) {
      return { error: 'Save FASTag Number before sending back to Back Office.' };
    }
    if (msg.includes('fastag_document_missing')) {
      return { error: 'Upload the FASTag receipt (PDF or JPEG) before sending back to Back Office.' };
    }
    return { error: safeError(result.error) };
  }

  revalidateAccountsPaths(id);
  return { success: 'Tally form & FASTag receipt sent back to Back Office.' };
}

export async function completeAccountsClearance(_: ActionState, form: FormData): Promise<ActionState> {
  const asRole = textField(form, 'as_role', 32) || undefined;
  const { client } = await requireStaff(asRole);
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  const revision = Number(form.get('revision'));

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before completing clearance.' };
  }

  const result = await client.rpc('complete_accounts_clearance', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
  });

  if (result.error) return { error: safeError(result.error) };

  revalidateAccountsPaths(id);
  return { success: 'Accounts clearance completed and returned to Back Office.' };
}

export async function fillDemoAccounts(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff();
  const id = String(form.get('booking'));
  let revision = Number(form.get('revision'));
  const returnTo = textField(form, 'return_to', 200);
  const asParam = textField(form, 'as', 32);
  void returnTo;
  void asParam;

  if (!uuid.test(id) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before running demo pre-fill.' };
  }

  // 1. Generate synthetic Invoice PDF
  const secret = process.env.DOCUMENT_VERIFICATION_SECRET;
  if (!secret) return { error: 'Document verification unconfigured.' };

  const invoicePdf = Buffer.from(
    '%PDF-1.4\n1 0 obj\n<< /Title (Nippon Toyota Commercial Tax Invoice) /Author (Accounts Dept) >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\nxref\n0 4\n0000000000 65535 f \n0000000010 00000 n \n0000000095 00000 n \n0000000155 00000 n \ntrailer\n<< /Root 2 0 R /Size 4 >>\nstartxref\n225\n%%EOF\n'
  );
  const invHash = inspectDocument(invoicePdf, 'application/pdf');
  const invDocId = (await client.rpc('reserve_booking_document', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
    p_kind: 'vehicle_invoice',
    p_filename: 'demo_commercial_invoice.pdf',
    p_mime: 'application/pdf',
    p_size: invoicePdf.length,
    p_sha256: invHash,
  })).data;

  if (invDocId) {
    await client.storage.from('booking-documents').upload(invDocId, invoicePdf, { contentType: 'application/pdf' });
    const att = createHmac('sha256', secret).update(`${invDocId}:${invHash}`).digest('hex');
    await client.rpc('finalize_booking_document', {
      p_document: invDocId,
      p_revision: revision,
      p_attestation: att,
    });
    revision++;
  }

  // 2. Record Vehicle Tax Invoice
  const invRes = await client.rpc('record_vehicle_invoice', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
    p_invoice_number: `INV-NT-2026-${Math.floor(10000 + Math.random() * 90000)}`,
    p_invoice_date: new Date().toISOString().split('T')[0],
    p_ex_showroom: 1850000,
    p_tcs: 18500,
    p_total_amount: 1868500,
    p_document_id: invDocId || undefined,
  });
  if (invRes.error) return { error: safeError(invRes.error) };
  revision++;

  // 3. Record FASTag Issuance
  const fastagRes = await client.rpc('record_fastag_issuance', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
    p_fastag_tag_id: `607417-TAG-${Math.floor(100000 + Math.random() * 900000)}`,
    p_fastag_bank: 'ICICI Bank (NETC FASTag)',
    p_security_deposit: 200,
    p_wallet_balance: 300,
  });
  if (fastagRes.error) return { error: safeError(fastagRes.error) };
  revision++;

  // 4. Generate synthetic Road Tax Challan PDF
  const taxPdf = Buffer.from(
    '%PDF-1.4\n1 0 obj\n<< /Title (Kerala Motor Vehicle Dept e-Treasury Challan) /Author (e-Treasury MVD) >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\nxref\n0 4\n0000000000 65535 f \n0000000010 00000 n \n0000000105 00000 n \n0000000165 00000 n \ntrailer\n<< /Root 2 0 R /Size 4 >>\nstartxref\n235\n%%EOF\n'
  );
  const taxHash = inspectDocument(taxPdf, 'application/pdf');
  const taxDocId = (await client.rpc('reserve_booking_document', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
    p_kind: 'road_tax_receipt',
    p_filename: 'demo_kerala_road_tax_challan.pdf',
    p_mime: 'application/pdf',
    p_size: taxPdf.length,
    p_sha256: taxHash,
  })).data;

  if (taxDocId) {
    await client.storage.from('booking-documents').upload(taxDocId, taxPdf, { contentType: 'application/pdf' });
    const att = createHmac('sha256', secret).update(`${taxDocId}:${taxHash}`).digest('hex');
    await client.rpc('finalize_booking_document', {
      p_document: taxDocId,
      p_revision: revision,
      p_attestation: att,
    });
    revision++;
  }

  // 5. Record Kerala Road Tax Payment
  const taxRes = await client.rpc('record_road_tax_payment', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
    p_receipt_no: `KL-ETR-2026-${Math.floor(100000 + Math.random() * 900000)}`,
    p_amount: 277500,
    p_payment_mode: 'e_treasury_netbanking',
    p_paid_date: new Date().toISOString().split('T')[0],
    p_document_id: taxDocId || undefined,
  });
  if (taxRes.error) return { error: safeError(taxRes.error) };
  revision++;

  // 6. Complete Accounts Clearance
  const clearRes = await client.rpc('complete_accounts_clearance', {
    p_operation: randomUUID(),
    p_booking: id,
    p_revision: revision,
  });
  if (clearRes.error) return { error: safeError(clearRes.error) };

  revalidateAccountsPaths(id);
  return { success: 'Accounts clearance completed and returned to Back Office.' };
}
