'use server';
import { createHmac } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/modules/identity/actions';
import { requireStaff } from '@/modules/identity/session';
import { safeError, uuid, textField } from '@/lib/errors';
import { inspectDocument, requiredBookingFields } from '@/modules/bookings/documents';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';

export async function recordPayment(_: ActionState, form: FormData): Promise<ActionState> {
  const asRole = textField(form, 'as_role', 30) || textField(form, 'as', 30) || undefined;
  const { client } = await requireStaff(asRole);
  const id = textField(form, 'booking', 36);
  const operation = textField(form, 'operation', 36);
  const method = textField(form, 'method', 20);
  const reference = textField(form, 'reference', 100) || '';
  let document = textField(form, 'document', 36) || null;
  const rawAmount = Number(form.get('amount'));
  const proofFile = form.get('proof_file');
  const actionType = textField(form, 'action_type', 30) || 'send_to_cashier';
  const paymentType = textField(form, 'payment_type', 30) || 'booking_advance';

  if (!id || !uuid.test(id) || !operation || !uuid.test(operation)) {
    return { error: 'Refresh the booking before recording payment.' };
  }
  if (!rawAmount || Number.isNaN(rawAmount) || rawAmount <= 0) {
    return { error: 'Enter a valid payment amount greater than zero.' };
  }
  if (!method || !['card', 'upi', 'cheque', 'cash', 'neft_rtgs'].includes(method)) {
    return { error: 'Select a valid payment mode (UPI, NEFT/RTGS, Card, Cheque, or Cash).' };
  }
  if (document && !uuid.test(document)) {
    return { error: 'Invalid document proof reference.' };
  }

  const { data: bookingRow, error: bookingFetchErr } = await client
    .from('bookings')
    .select('revision, state, data')
    .eq('id', id)
    .single();

  if (bookingFetchErr || !bookingRow) {
    return { error: 'Booking file unavailable.' };
  }

  if (actionType === 'send_to_cashier' && paymentType === 'booking_advance') {
    const rawData =
      bookingRow.data && typeof bookingRow.data === 'object' && !Array.isArray(bookingRow.data)
        ? (bookingRow.data as Record<string, unknown>)
        : {};
    const missing = Object.entries(requiredBookingFields)
      .filter(([key]) => !String(rawData[key] || '').trim())
      .map(([, label]) => label);
    if (missing.length > 0) {
      return {
        error: `Complete & save missed Booking Details first (${missing.join(', ')}) before sending to Cashier.`,
      };
    }
  }

  // Upload proof document if file is provided by SO
  if (proofFile instanceof File && proofFile.size > 0) {
    const secret = process.env.DOCUMENT_VERIFICATION_SECRET;
    if (!secret) return { error: 'Document verification is not configured.' };

    try {
      const bytes = new Uint8Array(await proofFile.arrayBuffer());
      const hash = inspectDocument(bytes, proofFile.type);
      const filename = proofFile.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 200) || 'payment_proof';

      const reserveOp = crypto.randomUUID();
      const reserved = await client.rpc('reserve_booking_document', {
        p_operation: reserveOp,
        p_booking: id,
        p_revision: bookingRow.revision,
        p_kind: 'payment_receipt',
        p_filename: filename,
        p_mime: proofFile.type,
        p_size: bytes.length,
        p_sha256: hash,
      });

      if (reserved.error || !reserved.data) {
        return { error: safeError(reserved.error) };
      }

      const docId = reserved.data;
      const uploaded = await client.storage.from('booking-documents').upload(docId, bytes, {
        contentType: proofFile.type,
        upsert: false,
      });

      if (uploaded.error && !['409', '400'].includes(String(uploaded.error.statusCode))) {
        return { error: 'File upload did not complete. Please retry.' };
      }

      const attestation = createHmac('sha256', secret).update(`${docId}:${hash}`).digest('hex');
      const finalized = await client.rpc('finalize_booking_document', {
        p_document: docId,
        p_revision: bookingRow.revision,
        p_attestation: attestation,
      });

      if (finalized.error) {
        return { error: safeError(finalized.error) };
      }

      document = docId;
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Invalid proof document file. Choose a valid PDF, JPEG, or PNG.' };
    }
  }

  const result = await client.rpc('record_booking_payment', {
    p_operation: operation,
    p_booking: id,
    p_amount: rawAmount,
    p_method: method,
    p_reference: reference,
    p_proof_document: document || undefined,
    p_payment_type: paymentType,
  });

  if (result.error) return { error: safeError(result.error) };

  if (
    actionType === 'send_to_cashier' &&
    paymentType === 'booking_advance' &&
    bookingRow.state === 'draft'
  ) {
    const sendRes = await client.rpc('send_booking_to_cashier', {
      p_operation: crypto.randomUUID(),
      p_booking: id,
      p_revision: bookingRow.revision,
    });
    if (sendRes.error) {
      const msg = sendRes.error.message || '';
      if (msg.includes('booking_details_required')) {
        return { error: 'Payment recorded, but complete missed Booking Details before sending to Cashier.' };
      }
      return { error: safeError(sendRes.error) };
    }
  }

  revalidatePath('/cashier');
  revalidatePath('/bookings');
  revalidatePath(`/bookings/${id}`);
  revalidatePath('/finance');
  revalidatePath(`/finance/${id}`);
  invalidateTags(CACHE_TAGS.queues.cashier, CACHE_TAGS.queues.salesManager, CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.finance);
  return {
    success:
      actionType === 'send_to_cashier' && paymentType === 'booking_advance'
        ? 'Booking sent to Cashier for advance verification & official receipt upload.'
        : 'Payment recorded and queued for Cashier verification.',
  };
}

export async function sendPaymentToCashier(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff();
  const paymentId = textField(form, 'payment_id', 36);
  const bookingId = textField(form, 'booking_id', 36);
  if (!paymentId || !uuid.test(paymentId)) return { error: 'Invalid payment record.' };

  const { data: pay } = await client
    .from('booking_payments')
    .select('branch_id, booking_id, status')
    .eq('id', paymentId)
    .single();

  if (!pay) return { error: 'Payment record not found.' };
  if (pay.status === 'verified') return { error: 'Payment is already verified by Cashier.' };

  revalidatePath('/cashier');
  if (bookingId || pay.booking_id) revalidatePath(`/bookings/${bookingId || pay.booking_id}`);
  revalidatePath('/bookings');
  invalidateTags(CACHE_TAGS.queues.cashier, CACHE_TAGS.queues.salesManager, CACHE_TAGS.queues.bookings);
  return { success: 'Booking advance payment dispatched to Cashier desk for verification.' };
}

async function uploadPaymentDocument(
  client: Awaited<ReturnType<typeof requireStaff>>['client'],
  bookingId: string,
  kind: 'payment_receipt' | 'cashier_receipt',
  file: File,
  fallbackName: string,
): Promise<{ docId?: string; error?: string }> {
  const secret = process.env.DOCUMENT_VERIFICATION_SECRET;
  if (!secret) return { error: 'Document verification is not configured.' };

  const { data: b, error: bError } = await client
    .from('bookings')
    .select('revision')
    .eq('id', bookingId)
    .single();

  if (bError || !b) return { error: 'Booking file unavailable.' };

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const hash = inspectDocument(bytes, file.type);
    const filename = file.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 200) || fallbackName;

    const reserved = await client.rpc('reserve_booking_document', {
      p_operation: crypto.randomUUID(),
      p_booking: bookingId,
      p_revision: b.revision,
      p_kind: kind,
      p_filename: filename,
      p_mime: file.type,
      p_size: bytes.length,
      p_sha256: hash,
    });

    if (reserved.error || !reserved.data) {
      return { error: safeError(reserved.error) };
    }

    const docId = reserved.data;
    const uploaded = await client.storage.from('booking-documents').upload(docId, bytes, {
      contentType: file.type,
      upsert: false,
    });

    if (uploaded.error && !['409', '400'].includes(String(uploaded.error.statusCode))) {
      return { error: 'File upload did not complete. Please retry.' };
    }

    const attestation = createHmac('sha256', secret).update(`${docId}:${hash}`).digest('hex');
    const finalized = await client.rpc('finalize_booking_document', {
      p_document: docId,
      p_revision: b.revision,
      p_attestation: attestation,
    });

    if (finalized.error) {
      return { error: safeError(finalized.error) };
    }

    return { docId };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Invalid receipt file. Choose a valid PDF or JPEG.',
    };
  }
}

export async function verifyPayment(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff('cashier');
  const paymentId = textField(form, 'payment_id', 36);
  const operation = textField(form, 'operation', 36);
  const receiptNo = textField(form, 'receipt_no', 50) || '';
  let receiptDocId = textField(form, 'document', 36) || null;
  const receiptFile = form.get('proof_file');

  if (!paymentId || !uuid.test(paymentId) || !operation || !uuid.test(operation)) {
    return { error: 'Refresh the cashier page before verifying.' };
  }
  if (receiptDocId && !uuid.test(receiptDocId)) {
    return { error: 'Invalid receipt document reference.' };
  }

  const { data: pay, error: payError } = await client
    .from('booking_payments')
    .select('booking_id')
    .eq('id', paymentId)
    .single();

  if (payError || !pay) return { error: 'Payment record not found.' };

  if (receiptFile instanceof File && receiptFile.size > 0) {
    const uploaded = await uploadPaymentDocument(
      client,
      pay.booking_id,
      'cashier_receipt',
      receiptFile,
      'cashier_receipt',
    );
    if (uploaded.error || !uploaded.docId) {
      return { error: uploaded.error || 'Could not upload Cashier receipt.' };
    }
    receiptDocId = uploaded.docId;
  }

  if (!receiptDocId) {
    return { error: 'Upload the official Cashier Receipt (PDF, JPEG, or PNG) to verify this payment.' };
  }

  const result = await client.rpc('verify_booking_payment', {
    p_operation: operation,
    p_payment_id: paymentId,
    p_receipt_no: receiptNo || undefined,
    p_proof_document: receiptDocId,
  });

  if (result.error) {
    const msg = result.error.message || '';
    if (msg.includes('proof_document_required') || msg.includes('invalid_proof_document')) {
      return { error: 'Cashier must upload an official Receipt (PDF, JPEG, or PNG) for every payment.' };
    }
    return { error: safeError(result.error) };
  }

  revalidatePath(`/bookings/${pay.booking_id}`);
  revalidatePath(`/sales-manager/${pay.booking_id}`);
  revalidatePath(`/team-leader/${pay.booking_id}`);
  revalidatePath(`/finance/${pay.booking_id}`);
  revalidatePath(`/accounts/${pay.booking_id}`);
  revalidatePath('/bookings');
  revalidatePath('/sales-manager');
  revalidatePath('/finance');
  revalidatePath('/cashier');
  invalidateTags(CACHE_TAGS.queues.cashier, CACHE_TAGS.queues.salesManager, CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.finance, CACHE_TAGS.queues.accounts);
  return {
    success: receiptNo
      ? `Receipt ${receiptNo} uploaded and payment verified.`
      : 'Official receipt uploaded and payment verified.',
  };
}

export async function returnToSOCashier(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff('cashier');
  const bookingId = textField(form, 'booking', 36);
  const operation = textField(form, 'operation', 36);
  const revision = Number(form.get('revision'));
  const reason = textField(form, 'reason', 500);

  if (!bookingId || !uuid.test(bookingId) || !operation || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the cashier view before returning this file.' };
  }
  if (!reason || reason.trim().length < 3) {
    return { error: 'Enter a clear reason for returning to Sales Officer.' };
  }

  const result = await client.rpc('return_booking_cashier', {
    p_operation: operation,
    p_booking: bookingId,
    p_revision: revision,
    p_reason: reason.trim(),
  });

  if (result.error) {
    if (result.error.message?.includes('stale_revision') || result.error.code === '40001') {
      return { error: 'This booking changed in another tab. Refresh Cashier queue and retry.' };
    }
    return { error: safeError(result.error) };
  }

  revalidatePath('/cashier');
  revalidatePath('/bookings');
  revalidatePath(`/bookings/${bookingId}`);
  invalidateTags(CACHE_TAGS.queues.cashier, CACHE_TAGS.queues.bookings);
  return { success: 'File returned to Sales Officer for correction.' };
}

export async function issueCashierReceipt(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff('cashier');
  const bookingId = textField(form, 'booking', 36);
  const operation = textField(form, 'operation', 36);
  const paymentType = textField(form, 'payment_type', 30) || 'booking_advance';
  const method = textField(form, 'method', 20);
  const reference = textField(form, 'reference', 100) || '';
  const receiptNo = textField(form, 'receipt_no', 50) || '';
  const rawAmount = Number(form.get('amount'));
  const receiptFile = form.get('receipt_file');

  if (!bookingId || !uuid.test(bookingId) || !operation || !uuid.test(operation)) {
    return { error: 'Select a valid Order ID before issuing a receipt.' };
  }
  if (!['booking_advance', 'balance_payment'].includes(paymentType)) {
    return { error: 'Choose Advance or Balance payment.' };
  }
  if (!rawAmount || Number.isNaN(rawAmount) || rawAmount <= 0) {
    return { error: 'Enter a valid amount greater than zero.' };
  }
  if (!method || !['card', 'upi', 'cheque', 'cash'].includes(method)) {
    return { error: 'Select a valid payment mode.' };
  }
  if (!(receiptFile instanceof File) || receiptFile.size <= 0) {
    return { error: 'Attach the official Cashier Receipt (PDF, JPEG, or PNG).' };
  }

  const uploaded = await uploadPaymentDocument(
    client,
    bookingId,
    'cashier_receipt',
    receiptFile,
    'cashier_receipt',
  );
  if (uploaded.error || !uploaded.docId) {
    return { error: uploaded.error || 'Could not upload Cashier receipt.' };
  }

  const result = await client.rpc('issue_cashier_receipt', {
    p_operation: operation,
    p_booking: bookingId,
    p_payment_type: paymentType,
    p_amount: rawAmount,
    p_method: method,
    p_reference: reference,
    p_receipt_no: receiptNo || undefined,
    p_receipt_document: uploaded.docId,
  });

  if (result.error) {
    return { error: safeError(result.error) };
  }

  revalidatePath('/cashier');
  revalidatePath('/bookings');
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath('/sales-manager');
  revalidatePath(`/sales-manager/${bookingId}`);
  invalidateTags(CACHE_TAGS.queues.cashier, CACHE_TAGS.queues.salesManager, CACHE_TAGS.queues.bookings);
  return {
    success: receiptNo
      ? `Official receipt ${receiptNo} uploaded and returned to SO.`
      : 'Official receipt uploaded and returned to SO.',
  };
}
