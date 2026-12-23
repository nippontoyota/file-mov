'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/modules/identity/session';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';
import { uuid } from '@/lib/errors';
import { parseSpreadsheetBuffer } from '@/lib/excel-xlsx';
import type { Json } from '@/lib/database.types';

export interface TlActionResult {
  success?: boolean;
  message?: string;
  error?: string;
  bookingId?: string;
  revision?: number;
  updated?: number;
  skipped?: number;
}

export type TlAddressStatus = 'right' | 'corrected' | 'wrong';
export type TlDocStatus = 'right' | 'replaced' | 'wrong';

function revalidateTlPaths(bookingId?: string | null) {
  revalidatePath('/team-leader');
  revalidatePath('/bookings');
  revalidatePath('/sales-manager');
  if (bookingId) {
    revalidatePath(`/team-leader/${bookingId}`);
    revalidatePath(`/bookings/${bookingId}`);
    revalidatePath(`/sales-manager/${bookingId}`);
  }
  invalidateTags(
    CACHE_TAGS.queues.bookings,
    CACHE_TAGS.queues.salesManager,
  );
}

export async function saveTlCounterCheck(input: {
  bookingId: string;
  revision: number;
  data: Record<string, string>;
  addressStatus: TlAddressStatus;
  addressNotes?: string;
  aadhaarStatus: TlDocStatus;
  panStatus: TlDocStatus;
  correctionSummary?: string;
  asRole?: string;
}): Promise<TlActionResult> {
  const session = await requireStaff(input.asRole || 'tl');
  const tlRole = session.memberships.find((m) => ['TL', 'Admin'].includes(m.role));
  if (!tlRole) {
    return { error: 'Permission denied: Team Leader role required.' };
  }
  if (!uuid.test(input.bookingId) || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    return { error: 'Refresh the file before saving corrections.' };
  }

  const sanitizedData: Record<string, string> = {};
  for (const [key, val] of Object.entries(input.data)) {
    if (typeof val === 'string') {
      sanitizedData[key] = val.trim();
    }
  }

  // Keep registration_same consistency rule satisfied if SO previously set registration_same='yes'
  if (sanitizedData.registration_same === 'yes') {
    sanitizedData.registration_name = sanitizedData.customer_name || '';
    sanitizedData.registration_address = sanitizedData.communication_address || '';
    sanitizedData.registration_pin = sanitizedData.pin || '';
    sanitizedData.registration_model = sanitizedData.model || '';
    sanitizedData.registration_suffix = sanitizedData.suffix_1 || '';
    sanitizedData.registration_colour = sanitizedData.colour_1 || '';
  }

  const { data, error } = await session.client.rpc('save_tl_counter_check', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_revision: input.revision,
    p_data: sanitizedData as Json,
    p_address_status: input.addressStatus,
    p_address_notes: input.addressNotes?.trim() || undefined,
    p_aadhaar_status: input.aadhaarStatus,
    p_pan_status: input.panStatus,
    p_correction_summary: input.correctionSummary?.trim() || undefined,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('stale_revision')) {
      return { error: 'File changed elsewhere. Refresh and retry.' };
    }
    if (msg.includes('invalid_input')) {
      return { error: 'Check field formatting (dates, lengths, or options) and retry.' };
    }
    return { error: msg || 'Could not save TL counter-check.' };
  }

  revalidateTlPaths(data || input.bookingId);
  return {
    success: true,
    bookingId: data || input.bookingId,
    revision: input.revision + 1,
    message: 'Counter-check & corrections saved.',
  };
}

export async function verifyTLDetails(input: {
  bookingId: string;
  revision: number;
  data: Record<string, string>;
  addressStatus: TlAddressStatus;
  addressNotes?: string;
  aadhaarStatus: TlDocStatus;
  panStatus: TlDocStatus;
  correctionSummary?: string;
  asRole?: string;
}): Promise<TlActionResult> {
  const session = await requireStaff(input.asRole || 'tl');
  const tlRole = session.memberships.find((m) => ['TL', 'Admin'].includes(m.role));
  if (!tlRole) {
    return { error: 'Permission denied: Team Leader role required.' };
  }
  if (!uuid.test(input.bookingId) || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    return { error: 'Refresh the file before verifying.' };
  }
  if (
    input.addressStatus === 'wrong' ||
    input.aadhaarStatus === 'wrong' ||
    input.panStatus === 'wrong'
  ) {
    return {
      error: 'Mark items Right or Corrected (or return to SO if Wrong) before completing customer verification.',
    };
  }

  const sanitizedData: Record<string, string> = {};
  for (const [key, val] of Object.entries(input.data)) {
    if (typeof val === 'string') {
      sanitizedData[key] = val.trim();
    }
  }
  if (sanitizedData.registration_same === 'yes') {
    sanitizedData.registration_name = sanitizedData.customer_name || '';
    sanitizedData.registration_address = sanitizedData.communication_address || '';
    sanitizedData.registration_pin = sanitizedData.pin || '';
    sanitizedData.registration_model = sanitizedData.model || '';
    sanitizedData.registration_suffix = sanitizedData.suffix_1 || '';
    sanitizedData.registration_colour = sanitizedData.colour_1 || '';
  }

  const { data, error } = await session.client.rpc('verify_tl_details', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_revision: input.revision,
    p_data: sanitizedData as Json,
    p_address_status: input.addressStatus,
    p_address_notes: input.addressNotes?.trim() || undefined,
    p_aadhaar_status: input.aadhaarStatus,
    p_pan_status: input.panStatus,
    p_correction_summary: input.correctionSummary?.trim() || undefined,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('kyc_documents_required')) {
      return { error: 'Both Aadhaar and PAN documents must be attached before completing verification.' };
    }
    if (msg.includes('stale_revision')) {
      return { error: 'File changed elsewhere. Refresh and retry.' };
    }
    return { error: msg || 'Could not verify customer details.' };
  }

  revalidateTlPaths(data || input.bookingId);
  return {
    success: true,
    bookingId: data || input.bookingId,
    revision: input.revision + 1,
    message: 'Customer & KYC details verified. Now confirm Delivery Date, Special Request, and 2nd Choice.',
  };
}

export async function approveTLUnlockStockBlock(input: {
  bookingId: string;
  revision: number;
  deliveryDate?: string;
  specialRequest: boolean;
  specialRequestNotes?: string;
  secondModel?: string;
  secondSuffix?: string;
  secondColour?: string;
  asRole?: string;
}): Promise<TlActionResult> {
  const session = await requireStaff(input.asRole || 'tl');
  const tlRole = session.memberships.find((m) => ['TL', 'Admin'].includes(m.role));
  if (!tlRole) {
    return { error: 'Permission denied: Team Leader role required.' };
  }
  if (!uuid.test(input.bookingId) || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    return { error: 'Refresh the file before unlocking Stock Block.' };
  }

  const currentRevision = input.revision;
  const receiveRes = await session.client.rpc('receive_sales_file', {
    p_booking: input.bookingId,
    p_revision: currentRevision,
  });
  if (receiveRes.error && receiveRes.error.message?.includes('stale_revision')) {
    return { error: 'File revision changed. Refresh and retry.' };
  }

  const cleanDate = input.deliveryDate?.trim() || '';
  if (cleanDate && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return { error: 'Choose a valid Likely Delivery Date.' };
  }

  const { data, error } = await session.client.rpc('approve_tl_unlock_stock_block', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_revision: currentRevision,
    p_delivery_date: cleanDate || undefined,
    p_special_request: input.specialRequest,
    p_special_request_notes: input.specialRequestNotes?.trim() || undefined,
    p_second_model: input.secondModel?.trim() || undefined,
    p_second_suffix: input.secondSuffix?.trim() || undefined,
    p_second_colour: input.secondColour?.trim() || undefined,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('tl_details_verification_required')) {
      return { error: 'Verify customer & KYC details (Step 1) first.' };
    }
    if (msg.includes('kyc_documents_required')) {
      return { error: 'Both Aadhaar and PAN documents must be verified before approving.' };
    }
    if (msg.includes('stale_revision')) {
      return { error: 'File changed elsewhere. Refresh and retry.' };
    }
    return { error: msg || 'Could not approve TL order & unlock Stock Block.' };
  }

  revalidateTlPaths(data || input.bookingId);
  return {
    success: true,
    bookingId: data || input.bookingId,
    revision: currentRevision + 1,
    message: 'Verified & Signed by TL — Order Completed. Vehicle Blocking is now unlocked.',
  };
}

export async function triggerVehicleBlockingTL(input: {
  bookingId: string;
  asRole?: string;
}): Promise<
  TlActionResult & {
    triggerRef?: string;
    webhookDispatched?: boolean;
  }
> {
  const session = await requireStaff(input.asRole || 'tl');
  const tlRole = session.memberships.find((m) => ['TL', 'SM', 'Admin'].includes(m.role));
  if (!tlRole) {
    return { error: 'Permission denied: Team Leader role required.' };
  }
  if (!uuid.test(input.bookingId)) {
    return { error: 'Invalid booking reference.' };
  }

  const { data: bookingRow } = await session.client
    .from('bookings')
    .select(
      'id,branch_id,state,data,so_name,sales_submissions(tl_approved_at,tl_approver_name,tl_confirmed_delivery_date,tl_special_request,tl_special_request_notes,tl_second_choice_model,tl_second_choice_suffix,tl_second_choice_colour)',
    )
    .eq('id', input.bookingId)
    .maybeSingle();

  const { data: trigData, error } = await session.client.rpc('trigger_stock_block_tl', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('tl_signature_required')) {
      return { error: 'Complete & sign TL Verification (Order Completed) before triggering Vehicle Blocking.' };
    }
    return { error: msg || 'Could not trigger Stock Blocking.' };
  }

  const trigObj = (trigData && typeof trigData === 'object' && !Array.isArray(trigData) ? trigData : {}) as Record<string, string>;
  const triggerRef = trigObj.trigger_ref || `SB-REQ-${input.bookingId.slice(0, 8).toUpperCase()}`;

  let webhookDispatched = false;
  const outboundUrl = process.env.STOCK_BLOCK_OUTBOUND_WEBHOOK_URL?.trim();
  if (outboundUrl && bookingRow) {
    const raw = (bookingRow.data && typeof bookingRow.data === 'object' && !Array.isArray(bookingRow.data) ? bookingRow.data : {}) as Record<string, string>;
    const sub = Array.isArray(bookingRow.sales_submissions) ? bookingRow.sales_submissions[0] : bookingRow.sales_submissions;
    try {
      const resp = await fetch(outboundUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.STOCK_BLOCK_WEBHOOK_SECRET
            ? { 'x-stock-block-secret': process.env.STOCK_BLOCK_WEBHOOK_SECRET }
            : {}),
        },
        body: JSON.stringify({
          event: 'stock_block.requested',
          trigger_ref: triggerRef,
          booking_id: bookingRow.id,
          branch_id: bookingRow.branch_id,
          order_id: raw.booking_number || '',
          customer_name: raw.customer_name || '',
          primary_choice: {
            model: raw.model || '',
            suffix: raw.suffix_1 || '',
            colour: raw.colour_1 || '',
          },
          second_choice: {
            model: sub?.tl_second_choice_model || '',
            suffix: sub?.tl_second_choice_suffix || '',
            colour: sub?.tl_second_choice_colour || '',
          },
          confirmed_delivery_date: sub?.tl_confirmed_delivery_date || raw.likely_delivery_date || null,
          special_request: Boolean(sub?.tl_special_request),
          special_request_notes: sub?.tl_special_request_notes || '',
          tl_signed_by: sub?.tl_approver_name || '',
          callback_endpoint: '/api/integrations/stock-block',
        }),
      });
      webhookDispatched = resp.ok;
    } catch {
      webhookDispatched = false;
    }
  }

  revalidateTlPaths(input.bookingId);
  return {
    success: true,
    bookingId: input.bookingId,
    triggerRef,
    webhookDispatched,
    message: webhookDispatched
      ? `Vehicle Blocking triggered & dispatched to Stock Blocking App (${triggerRef}).`
      : `Vehicle Blocking triggered (${triggerRef}) and queued for Stock Blocking sync.`,
  };
}

export async function syncStockBlockFromTL(input: {
  branchId: string;
  bookingId: string;
  orderId: string;
  vin: string;
  engineNo?: string;
  model?: string;
  suffix?: string;
  colour?: string;
  blockRef?: string;
  asRole?: string;
}): Promise<TlActionResult & { matchStatus?: string }> {
  const session = await requireStaff(input.asRole || 'tl');
  const tlRole = session.memberships.find((m) => ['TL', 'SM', 'BO', 'Admin'].includes(m.role));
  if (!tlRole) {
    return { error: 'Permission denied: Team Leader role required.' };
  }
  if (!uuid.test(input.branchId) || !input.orderId.trim() || !input.vin.trim()) {
    return { error: 'Order ID and VIN / Chassis number are required.' };
  }

  // Ensure TL outbound block trigger is recorded first if not yet stamped
  await session.client.rpc('trigger_stock_block_tl', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_trigger_ref: input.blockRef?.trim() || undefined,
  });

  const { data, error } = await session.client.rpc('sync_stock_block_by_order', {
    p_operation: randomUUID(),
    p_branch: input.branchId,
    p_order_id: input.orderId.trim(),
    p_vin: input.vin.trim().toUpperCase(),
    p_engine_no: input.engineNo?.trim().toUpperCase() || undefined,
    p_model: input.model?.trim() || undefined,
    p_suffix: input.suffix?.trim() || undefined,
    p_colour: input.colour?.trim() || undefined,
    p_block_ref: input.blockRef?.trim() || undefined,
    p_event_type: 'blocked',
  });

  if (error) {
    return { error: error.message || 'Could not sync blocked VIN from Stock Blocking.' };
  }

  const resObj = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<string, string>;
  revalidateTlPaths(resObj.booking_id || input.bookingId);
  return {
    success: true,
    bookingId: resObj.booking_id || input.bookingId,
    matchStatus: resObj.match_status || 'matched',
    message: `VIN ${input.vin.trim().toUpperCase()} synced from Stock Blocking App to Order ${input.orderId.trim()}.`,
  };
}

export async function decideVehicleChange(input: {
  requestId: string;
  bookingId: string;
  decision: 'approved' | 'rejected';
  notes?: string;
  asRole?: string;
}): Promise<TlActionResult> {
  const session = await requireStaff(input.asRole || 'tl');
  const tlRole = session.memberships.find((m) => m.role === 'TL');
  if (!tlRole) {
    return { error: 'Only an active Team Leader can approve or reject a vehicle change.' };
  }
  if (!uuid.test(input.requestId)) {
    return { error: 'Invalid vehicle change request reference.' };
  }

  const { error } = await session.client.rpc('decide_vehicle_change', {
    p_operation: randomUUID(),
    p_request_id: input.requestId,
    p_decision: input.decision,
    p_notes: input.notes?.trim() || '',
  });

  if (error) {
    return { error: error.message || 'Could not process vehicle change decision.' };
  }

  revalidateTlPaths(input.bookingId);
  revalidatePath('/bookings');
  revalidatePath(`/bookings/${input.bookingId}`);
  return {
    success: true,
    bookingId: input.bookingId,
    message:
      input.decision === 'approved'
        ? 'Vehicle change approved — new vehicle applied to booking.'
        : 'Vehicle change rejected — original vehicle retained.',
  };
}

export async function importTLExcelAction(formData: FormData): Promise<TlActionResult> {
  const asRole = String(formData.get('as') || 'tl');
  const session = await requireStaff(asRole);
  const tlRole = session.memberships.find((m) => ['TL', 'Admin'].includes(m.role));
  if (!tlRole) {
    return { error: 'Permission denied: Team Leader role required.' };
  }

  const file = formData.get('spreadsheet');
  if (!(file instanceof File) || file.size <= 0) {
    return { error: 'Choose an .xlsx or .csv file to import.' };
  }
  if (file.size > 5 * 1024 * 1024) {
    return { error: 'Spreadsheet exceeds 5 MB limit.' };
  }

  let parsed: Array<Record<string, string>>;
  try {
    const buf = Buffer.from(await file.arrayBuffer());
    parsed = parseSpreadsheetBuffer(buf, file.name);
  } catch {
    return { error: 'Could not read spreadsheet. Upload a valid .xlsx or .csv export.' };
  }

  if (!parsed.length) {
    return { error: 'No data rows found in the uploaded sheet.' };
  }

  const normalizedRows = parsed
    .map((r) => ({
      order_id: r.order_id || r.booking_number || r.booking_id || '',
      delivery_date:
        r.tl_confirmed_delivery_date ||
        r.confirmed_delivery_date ||
        r.likely_delivery_date ||
        r.delivery_date ||
        '',
      special_request: r.special_request || '',
      special_request_notes: r.special_request_notes || r.remarks || '',
      second_model: r['2nd_choice_model'] || r.second_choice_model || r.second_model || '',
      second_suffix: r['2nd_choice_suffix'] || r.second_choice_suffix || r.second_suffix || '',
      second_colour: r['2nd_choice_colour'] || r.second_choice_colour || r.second_colour || '',
    }))
    .filter((r) => Boolean(r.order_id))
    .slice(0, 500);

  if (!normalizedRows.length) {
    return { error: 'Include an "Order ID" column so bookings can be matched.' };
  }

  const { data, error } = await session.client.rpc('bulk_update_tl_from_excel', {
    p_operation: randomUUID(),
    p_rows: normalizedRows as unknown as Json,
  });

  if (error) {
    return { error: error.message || 'Excel import failed.' };
  }

  const resObj = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<string, number>;
  revalidateTlPaths(null);
  return {
    success: true,
    updated: Number(resObj.updated || 0),
    skipped: Number(resObj.skipped || 0),
    message: `Imported Excel sheet: ${Number(resObj.updated || 0)} updated, ${Number(resObj.skipped || 0)} skipped.`,
  };
}

export async function approveBookingTL(input: {
  bookingId: string;
  revision: number;
  data?: Record<string, string>;
  addressStatus: TlAddressStatus;
  addressNotes?: string;
  aadhaarStatus: TlDocStatus;
  panStatus: TlDocStatus;
  correctionSummary?: string;
  asRole?: string;
}): Promise<TlActionResult> {
  const session = await requireStaff(input.asRole || 'tl');
  const tlRole = session.memberships.find((m) => ['TL', 'Admin'].includes(m.role));
  if (!tlRole) {
    return { error: 'Permission denied: Team Leader role required.' };
  }
  if (!uuid.test(input.bookingId) || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    return { error: 'Refresh the file before verifying.' };
  }
  if (
    input.addressStatus === 'wrong' ||
    input.aadhaarStatus === 'wrong' ||
    input.panStatus === 'wrong'
  ) {
    return {
      error: 'Items marked Wrong must be corrected/replaced or returned to the Sales Officer before forwarding to SM.',
    };
  }

  let currentRevision = input.revision;

  // Ensure file receipt is recorded first (required gate in approve_booking_tl)
  const receiveRes = await session.client.rpc('receive_sales_file', {
    p_booking: input.bookingId,
    p_revision: currentRevision,
  });
  if (receiveRes.error) {
    const rMsg = receiveRes.error.message || '';
    if (rMsg.includes('stale_revision') || receiveRes.error.code === '40001') {
      return { error: 'File changed elsewhere. Refresh and retry.' };
    }
  }

  // Save latest edits + counter-check flags before forwarding to SM
  if (input.data) {
    const saveRes = await saveTlCounterCheck({
      bookingId: input.bookingId,
      revision: currentRevision,
      data: input.data,
      addressStatus: input.addressStatus,
      addressNotes: input.addressNotes,
      aadhaarStatus: input.aadhaarStatus,
      panStatus: input.panStatus,
      correctionSummary: input.correctionSummary,
      asRole: input.asRole,
    });
    if (saveRes.error) {
      return { error: saveRes.error };
    }
    currentRevision += 1;
  }

  const { data, error } = await session.client.rpc('approve_booking_tl', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_revision: currentRevision,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('wrong_items_must_be_corrected_or_returned')) {
      return { error: 'Fix or return items marked Wrong before sending to Sales Manager.' };
    }
    if (msg.includes('kyc_documents_required')) {
      return { error: 'Both Aadhaar card and PAN card must be ready before forwarding to SM.' };
    }
    if (msg.includes('stale_revision')) {
      return { error: 'File revision changed. Refresh and retry.' };
    }
    return { error: msg || 'Failed to verify and forward file to SM.' };
  }

  revalidateTlPaths(data || input.bookingId);
  return {
    success: true,
    bookingId: data || input.bookingId,
    message: 'Counter-check verified and forwarded to Sales Manager.',
  };
}

export async function returnBookingTL(input: {
  bookingId: string;
  revision: number;
  wrongItems: string[];
  reason: string;
  asRole?: string;
}): Promise<TlActionResult> {
  const session = await requireStaff(input.asRole || 'tl');
  const tlRole = session.memberships.find((m) => ['TL', 'Admin'].includes(m.role));
  if (!tlRole) {
    return { error: 'Permission denied: Team Leader role required.' };
  }
  if (!uuid.test(input.bookingId) || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    return { error: 'Refresh the file before returning it.' };
  }
  const cleanReason = input.reason.trim();
  const tagPrefix = input.wrongItems.length > 0 ? `[${input.wrongItems.join(', ')}] ` : '';
  const combinedReason = `${tagPrefix}${cleanReason}`.slice(0, 490);
  if (combinedReason.length < 3) {
    return { error: 'Specify what is wrong so the Sales Officer can correct it.' };
  }

  const { data, error } = await session.client.rpc('return_booking_tl', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_revision: input.revision,
    p_reason: combinedReason,
  });

  if (error) {
    return { error: error.message || 'Could not return file to Sales Officer.' };
  }

  revalidateTlPaths(data || input.bookingId);
  return {
    success: true,
    bookingId: data || input.bookingId,
    message: 'File returned to Sales Officer for corrections.',
  };
}

export async function verifyRegistrationTLAction(input: {
  bookingId: string;
  comments?: string;
  asRole?: string;
}): Promise<TlActionResult> {
  const session = await requireStaff(input.asRole || 'tl');
  const tlRole = session.memberships.find((m) => ['TL', 'Admin'].includes(m.role));
  if (!tlRole) {
    return { error: 'Permission denied: Team Leader role required.' };
  }
  if (!uuid.test(input.bookingId)) {
    return { error: 'Invalid booking reference.' };
  }

  const { data, error } = await session.client.rpc('verify_registration_tl', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_comments: input.comments?.trim() || undefined,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('registration_stages_required')) {
      return { error: 'Stage 1 & Stage 2 registration must be completed before verification.' };
    }
    if (msg.includes('registration_not_sent_to_tl')) {
      return { error: 'Registration must be forwarded by Sales Officer to TL before verification.' };
    }
    if (msg.includes('registration_incomplete_fields:')) {
      const fields = msg.split('registration_incomplete_fields:')[1]?.trim() || '';
      return { error: `Fill all mandatory Registration fields before verifying: ${fields}` };
    }
    return { error: msg || 'Could not verify registration.' };
  }

  revalidateTlPaths(data || input.bookingId);
  return {
    success: true,
    bookingId: data || input.bookingId,
    message: 'Registration verified by Team Leader. Send to SM is now unlocked.',
  };
}

export async function sendRegistrationToSMAction(input: {
  bookingId: string;
  asRole?: string;
}): Promise<TlActionResult> {
  const session = await requireStaff(input.asRole || 'tl');
  const tlRole = session.memberships.find((m) => ['TL', 'Admin'].includes(m.role));
  if (!tlRole) {
    return { error: 'Permission denied: Team Leader role required.' };
  }
  if (!uuid.test(input.bookingId)) {
    return { error: 'Invalid booking reference.' };
  }

  const { data, error } = await session.client.rpc('send_registration_to_sm', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('registration_tl_verification_required')) {
      return { error: 'Verify Registration first before forwarding to Sales Manager.' };
    }
    if (msg.includes('registration_incomplete_fields:')) {
      const fields = msg.split('registration_incomplete_fields:')[1]?.trim() || '';
      return { error: `Complete all mandatory KYC, Cost & Discount fields before sending to SM: ${fields}` };
    }
    return { error: msg || 'Could not send verified registration to Sales Manager.' };
  }

  revalidateTlPaths(data || input.bookingId);
  return {
    success: true,
    bookingId: data || input.bookingId,
    message: 'Verified registration package forwarded to Sales Manager for discount approval.',
  };
}
