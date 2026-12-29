'use server';
import { randomUUID, createHash, createHmac } from 'node:crypto';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/modules/identity/actions';
import { requireStaff, getActiveRole } from '@/modules/identity/session';
import { safeError, uuid, textField } from '@/lib/errors';
import { inspectDocument } from './documents';
import { bookingFields, registrationCopies, type BookingData, generateSampleBookingData } from './fields';
import { normalizeDiscountItems, serializeDiscountItems, sumDiscountItems } from './discounts';
import type { RegistrationStage1Data, RegistrationStage2Data } from './registration';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';
import type { Json } from '@/lib/database.types';

async function redirectWithRole(path: string, form?: FormData): Promise<never> {
  const formRole = form ? String(form.get('as') || form.get('as_role') || '') : '';
  const activeRole = formRole || await getActiveRole();
  if (activeRole && !path.includes('as=')) {
    const sep = path.includes('?') ? '&' : '?';
    redirect(`${path}${sep}as=${encodeURIComponent(activeRole)}`);
  }
  redirect(path);
}

export async function saveBooking(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff();
  const operation = textField(form, 'operation', 36);
  const membership = textField(form, 'membership', 36);
  const id = textField(form, 'booking', 36);
  const revision = Number(form.get('revision'));
  if (!uuid.test(operation) || !uuid.test(membership) || (id && (!uuid.test(id) || !Number.isSafeInteger(revision) || revision<1))) return { error: 'Refresh and select your current Sales Officer assignment.' };
  const rawSame = form.get('registration_same');
  const same: 'yes' | 'no' = rawSame === 'yes' ? 'yes' : 'no';
  if (rawSame !== null && rawSame !== 'yes' && rawSame !== 'no') {
    return { error: 'Choose whether registration details match the booking.' };
  }
  const data: BookingData = { registration_same: same };
  for (const field of bookingFields) {
    const value = form.get(field.key);
    const max = 'type' in field && field.type === 'textarea' ? 2000 : 200;
    if (value === null) {
      data[field.key] = '';
      continue;
    }
    if (typeof value !== 'string' || value.trim().length > max) {
      return { error: `Check ${field.label.toLowerCase()}. Use at most ${max} characters.` };
    }
    data[field.key] = value.trim();
  }
  const rawDiscountItems = form.get('discount_items');
  if (typeof rawDiscountItems === 'string' && rawDiscountItems.trim().length > 0) {
    if (rawDiscountItems.trim().length > 4000) {
      return { error: 'Discount breakdown exceeds maximum size.' };
    }
    const normItems = normalizeDiscountItems(rawDiscountItems);
    data.discount_items = serializeDiscountItems(normItems);
    const itemsSum = sumDiscountItems(normItems);
    if (itemsSum > 0) {
      data.requested_discount = String(itemsSum);
    }
  }
  if (same === 'yes') {
    for (const [target, source] of Object.entries(registrationCopies)) {
      data[target as keyof BookingData] = data[source] || '';
    }
  }
  if (data.registration_type !== 'permanent' && data.registration_type !== 'temporary') {
    return { error: 'Select Registration type (Permanent or Temporary).' };
  }
  const result = await client.rpc('save_booking_draft', { p_operation: operation, p_membership: membership, p_data: data, p_confirmed: true, p_booking: id || undefined, p_revision: id ? revision : undefined });
  if (result.error || !result.data) {
    if (result.error?.message?.includes('duplicate_order_id') || result.error?.code === '23505') {
      return { error: 'An active customer file for this Order ID already exists in your branch.' };
    }
    return { error: safeError(result.error) };
  }
  revalidatePath('/bookings');
  revalidatePath('/sales-manager');
  revalidatePath(`/bookings/${result.data}`);
  invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.salesManager, CACHE_TAGS.suggestions);
  if (id) {
    return { success: 'Booking details saved.' };
  }
  return await redirectWithRole(`/bookings/${result.data}?saved=1`, form);
}

export async function createTestBooking(_: ActionState, form: FormData): Promise<ActionState> {
  const { client, memberships } = await requireStaff();
  const so = memberships.find(m => m.role === 'SO');
  if (!so) return { error: 'An active Sales Officer assignment is required to create a booking draft.' };

  const operation = textField(form, 'operation', 36) || randomUUID();
  const testData = generateSampleBookingData();

  const result = await client.rpc('save_booking_draft', {
    p_operation: operation,
    p_membership: so.id,
    p_data: testData,
    p_confirmed: true,
  });

  if (result.error || !result.data) return { error: safeError(result.error) };
  const bookingId = result.data;
  let revision = 1;

  // Automatically attach sample KYC documents and advance payment for Shiva (test)
  const secret = process.env.DOCUMENT_VERIFICATION_SECRET;
  if (secret) {
    try {
      const dummyPdf = Buffer.from(
        '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\nxref\n0 4\n0000000000 65535 f\n0000000009 00000 n\n0000000052 00000 n\n0000000101 00000 n\ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n178\n%%EOF\n'
      );
      const hash = createHash('sha256').update(dummyPdf).digest('hex');

      for (const kind of ['aadhaar', 'pan'] as const) {
        const reserveOp = randomUUID();
        const reserved = await client.rpc('reserve_booking_document', {
          p_operation: reserveOp,
          p_booking: bookingId,
          p_revision: revision,
          p_kind: kind,
          p_filename: `${kind}_shiva_test.pdf`,
          p_mime: 'application/pdf',
          p_size: dummyPdf.length,
          p_sha256: hash,
        });

        if (reserved.data) {
          const docId = reserved.data;
          await client.storage.from('booking-documents').upload(docId, dummyPdf, {
            contentType: 'application/pdf',
            upsert: true,
          });
          const attestation = createHmac('sha256', secret).update(`${docId}:${hash}`).digest('hex');
          await client.rpc('finalize_booking_document', {
            p_document: docId,
            p_revision: revision,
            p_attestation: attestation,
          });
          revision++;
        }
      }

      // Attach sample payment proof slip
      const paySlipOp = randomUUID();
      const reservedSlip = await client.rpc('reserve_booking_document', {
        p_operation: paySlipOp,
        p_booking: bookingId,
        p_revision: revision,
        p_kind: 'payment_receipt',
        p_filename: 'advance_payment_slip_shiva_test.pdf',
        p_mime: 'application/pdf',
        p_size: dummyPdf.length,
        p_sha256: hash,
      });

      let proofDocId: string | undefined = undefined;
      if (reservedSlip.data) {
        proofDocId = reservedSlip.data;
        await client.storage.from('booking-documents').upload(proofDocId, dummyPdf, {
          contentType: 'application/pdf',
          upsert: true,
        });
        const attestation = createHmac('sha256', secret).update(`${proofDocId}:${hash}`).digest('hex');
        await client.rpc('finalize_booking_document', {
          p_document: proofDocId,
          p_revision: revision,
          p_attestation: attestation,
        });
        revision++;
      }

      // Record initial booking advance payment (₹25,000 via UPI)
      await client.rpc('record_booking_payment', {
        p_operation: randomUUID(),
        p_booking: bookingId,
        p_amount: 25000,
        p_method: 'upi',
        p_reference: `UPI-NT-${Math.floor(100000 + Math.random() * 900000)}`,
        p_payment_type: 'booking_advance',
        p_proof_document: proofDocId,
      });
    } catch {
      // Continue even if simulation attachment fails
    }
  }

  revalidatePath('/bookings');
  revalidatePath('/cashier');
  revalidatePath(`/bookings/${bookingId}`);
  invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.cashier, CACHE_TAGS.suggestions);
  return await redirectWithRole(`/bookings/${bookingId}?saved=1`, form);
}

export async function sendToCashier(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff();
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  const revision = Number(form.get('revision'));
  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the booking before sending to Cashier.' };
  }
  const result = await client.rpc('send_booking_to_cashier', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
  });
  if (result.error) {
    const msg = result.error.message || '';
    if (msg.includes('booking_details_required')) {
      return { error: 'Complete and save all missed required Booking Details before sending to Cashier.' };
    }
    if (msg.includes('stale_revision') || result.error.code === '40001') {
      return { error: 'This booking updated in another tab. Refresh the page and retry.' };
    }
    return { error: safeError(result.error) };
  }
  revalidatePath('/bookings');
  revalidatePath(`/bookings/${id}`);
  revalidatePath('/cashier');
  invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.cashier);
  return { success: 'File sent to Cashier for advance verification and official receipt upload.' };
}

export async function requestVehicleChange(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff('so');
  const operation = textField(form, 'operation', 36);
  const bookingId = textField(form, 'booking', 36);
  const newModel = textField(form, 'new_model', 200);
  const newSuffix = textField(form, 'new_suffix', 200);
  const newColour = textField(form, 'new_colour', 200);
  const newInterior = textField(form, 'new_interior', 200) || '';
  const reason = textField(form, 'reason', 500) || '';
  const proofFile = form.get('proof_file');

  if (!uuid.test(operation) || !uuid.test(bookingId)) {
    return { error: 'Refresh the booking before submitting a vehicle change.' };
  }
  if (!newModel || !newSuffix || !newColour) {
    return { error: 'Select the new vehicle model, suffix, and colour.' };
  }
  if (!(proofFile instanceof File) || proofFile.size <= 0) {
    return { error: 'Upload the customer-signed letter as proof of vehicle change (PDF or JPEG).' };
  }

  const secret = process.env.DOCUMENT_VERIFICATION_SECRET;
  if (!secret) return { error: 'Document verification is not configured.' };

  const { data: b, error: bError } = await client
    .from('bookings')
    .select('revision, state')
    .eq('id', bookingId)
    .single();

  if (bError || !b || b.state === 'archived') {
    return { error: 'Booking file unavailable for modification.' };
  }

  let proofDocId: string;
  try {
    const bytes = new Uint8Array(await proofFile.arrayBuffer());
    const hash = inspectDocument(bytes, proofFile.type);
    const filename =
      proofFile.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 200) || 'vehicle_change_letter';

    const reserved = await client.rpc('reserve_booking_document', {
      p_operation: randomUUID(),
      p_booking: bookingId,
      p_revision: b.revision,
      p_kind: 'vehicle_change_letter',
      p_filename: filename,
      p_mime: proofFile.type,
      p_size: bytes.length,
      p_sha256: hash,
    });
    if (reserved.error || !reserved.data) {
      return { error: safeError(reserved.error) };
    }

    proofDocId = reserved.data;
    const uploaded = await client.storage.from('booking-documents').upload(proofDocId, bytes, {
      contentType: proofFile.type,
      upsert: false,
    });
    if (uploaded.error && !['409', '400'].includes(String(uploaded.error.statusCode))) {
      return { error: 'Proof letter upload failed. Please retry.' };
    }

    const attestation = createHmac('sha256', secret).update(`${proofDocId}:${hash}`).digest('hex');
    const finalized = await client.rpc('finalize_booking_document', {
      p_document: proofDocId,
      p_revision: b.revision,
      p_attestation: attestation,
    });
    if (finalized.error) {
      return { error: safeError(finalized.error) };
    }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Invalid proof letter. Upload a valid PDF or JPEG.',
    };
  }

  const res = await client.rpc('request_vehicle_change', {
    p_operation: operation,
    p_booking: bookingId,
    p_new_model: newModel,
    p_new_suffix: newSuffix,
    p_new_colour: newColour,
    p_new_interior: newInterior,
    p_reason: reason,
    p_proof_document: proofDocId,
  });

  if (res.error) {
    const msg = res.error.message || '';
    if (msg.includes('vehicle_change_already_pending')) {
      return { error: 'A pending vehicle change request is already awaiting Team Leader approval.' };
    }
    if (msg.includes('vehicle_unchanged')) {
      return { error: 'Choose a different model, suffix, or colour from the current vehicle.' };
    }
    return { error: safeError(res.error) };
  }

  revalidatePath('/bookings');
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath('/team-leader');
  revalidatePath(`/team-leader/${bookingId}`);
  invalidateTags(CACHE_TAGS.queues.bookings);
  return { success: 'Vehicle change request & customer proof letter submitted to Team Leader.' };
}

export async function sendToTL(_:ActionState,form:FormData):Promise<ActionState>{
 const {client}=await requireStaff();const id=String(form.get('booking'));const operation=String(form.get('operation'));const revision=Number(form.get('revision'));
 if(!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) return {error:'Refresh the booking before sending.'};
 const result=await client.rpc('send_booking_to_tl',{p_operation:operation,p_booking:id,p_revision:revision});
 if(result.error) {
   const msg = result.error.message || '';
   if (msg.includes('pending_payment_verification')) {
     return { error: 'The booking advance payment is awaiting Cashier verification and receipt upload before sending to Team Leader.' };
   }
   if (msg.includes('advance_receipt_required')) {
     return { error: 'Cashier must issue and upload the official Advance Receipt before sending to Team Leader.' };
   }
   if (msg.includes('booking_details_required')) {
     return { error: 'Complete all missed required Booking Details before sending to Team Leader.' };
   }
   if (msg.includes('owner_documents_required')) {
     return { error: 'Customer or registration details changed after uploading KYC documents. Please re-attach Aadhaar and PAN below.' };
   }
   if (msg.includes('team_leader_required')) {
     return { error: 'Assign an active Team Leader to this team before sending for verification.' };
   }
   if (msg.includes('stale_revision') || result.error.code === '40001') {
     return { error: 'This booking updated in another action or tab. Refresh the page and click Send to TL again.' };
   }
   return {error:result.error.code==='22023'?'Complete the required booking details, attach both Aadhaar and PAN documents and ensure your team has an active TL.':safeError(result.error)};
 }
 revalidatePath('/bookings');
 revalidatePath(`/bookings/${id}`);
 revalidatePath('/team-leader');
 revalidatePath(`/team-leader/${id}`);
 revalidatePath('/sales-manager');
 invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.salesManager);
 return { success: 'Sent to Team Leader for verification.' };
}
export async function receiveFile(_:ActionState,form:FormData):Promise<ActionState>{
 const {client}=await requireStaff();const id=String(form.get('booking'));const revision=Number(form.get('revision'));
 if(!uuid.test(id) || !Number.isSafeInteger(revision)) return {error:'Refresh the file before confirming receipt.'};
 const result=await client.rpc('receive_sales_file',{p_booking:id,p_revision:revision});
 if(result.error) return {error:safeError(result.error)};
 revalidatePath('/bookings');
 revalidatePath(`/bookings/${id}`);
 invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.salesManager);
 return { success: 'Physical file receipt recorded.' };
}

export async function approveTL(_:ActionState,form:FormData):Promise<ActionState>{
 const {client}=await requireStaff();const id=String(form.get('booking'));const operation=String(form.get('operation'));const revision=Number(form.get('revision'));
 if(!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) return {error:'Refresh the file before approving.'};
 
 // Automatically ensure file receipt is recorded so Team Leader has a seamless 1-click verification
 try {
   await client.rpc('receive_sales_file', { p_booking: id, p_revision: revision });
 } catch {
   // Ignore if already received
 }

 const result=await client.rpc('approve_booking_tl',{p_operation:operation,p_booking:id,p_revision:revision});
 if(result.error) return {error:safeError(result.error)};
 revalidatePath('/bookings');
 revalidatePath(`/bookings/${id}`);
 invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.salesManager);
 return { success: 'Verified and sent to Sales Manager.' };
}

export async function returnToSO(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff();
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  const revision = Number(form.get('revision'));
  const reason = textField(form, 'reason', 500);

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before returning.' };
  }
  if (!reason || reason.length < 3) {
    return { error: 'Enter a clear reason for returning the file to the Sales Officer.' };
  }

  const result = await client.rpc('return_booking_tl', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
    p_reason: reason,
  });

  if (result.error) return { error: safeError(result.error) };
  revalidatePath('/bookings');
  revalidatePath(`/bookings/${id}`);
  invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.salesManager);
  return { success: 'File returned to Sales Officer for correction.' };
}

export async function allocateVehicleSM(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff();
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  const revision = Number(form.get('revision'));
  const allocation = textField(form, 'allocation_ref', 100);

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before signing and allocating vehicle.' };
  }
  if (!allocation) {
    return { error: 'Enter the vehicle allocation reference (Chassis or VIN number).' };
  }

  const result = await client.rpc('allocate_vehicle_sm', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
    p_allocation_ref: allocation,
  });

  if (result.error) {
    const msg = result.error.message || '';
    if (msg.includes('balance_payment_required')) {
      return { error: 'Balance payment must be recorded and Cashier-verified before handing over to Back Office.' };
    }
    if (msg.includes('bo_stage1_finalisation_required')) {
      return { error: 'Finalise and save Stage 1 details in Back Office before dispatching.' };
    }
    if (msg.includes('pdi_passed_required_for_insurance')) {
      return { error: 'Pre-Delivery Inspection (PDI) must be passed before dispatching to Insurance.' };
    }
    if (msg.includes('vahan_entry_required_for_insurance')) {
      return { error: 'VAHAN Application Reference Number must be entered before dispatching to Insurance.' };
    }
    if (msg.includes('insurance_4_kyc_docs_required')) {
      const missingPart = msg.split('insurance_4_kyc_docs_required:')[1]?.trim();
      return {
        error: missingPart
          ? `All 4 KYC documents (Customer Photo, Aadhaar, PAN, Driving Licence) are required before sending to Insurance. Missing: ${missingPart}.`
          : 'All 4 KYC documents (Customer Photo, Aadhaar, PAN, Driving Licence) are required before sending to Insurance.',
      };
    }
    if (msg.includes('insurance_dispatch_required_before_accounts')) {
      return { error: 'Step 1 (Insurance) must be dispatched before Accounts.' };
    }
    if (msg.includes('insurance_must_precede_invoicing')) {
      return { error: 'Insurance policy must be issued before dispatching to Accounts for invoicing (Rule D-16).' };
    }
    if (msg.includes('accounts_dispatch_required_before_accessories')) {
      return { error: 'Step 2 (Accounts) must be dispatched before Accessories.' };
    }
    return { error: safeError(result.error) };
  }
  revalidatePath('/bookings');
  revalidatePath(`/bookings/${id}`);
  revalidatePath('/sales-manager');
  revalidatePath(`/sales-manager/${id}`);
  revalidatePath('/back-office');
  revalidatePath(`/back-office/${id}`);
  invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.salesManager, CACHE_TAGS.queues.backOffice, CACHE_TAGS.suggestions);
  return { success: 'Vehicle allocated and OBF certified.' };
}

export async function recordIntimation(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff();
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  const revision = Number(form.get('revision'));
  const notes = textField(form, 'notes', 1000);

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before saving intimation details.' };
  }
  if (!notes) {
    return { error: 'Enter details of customer intimation (call discussion, payment arrangement).' };
  }

  const result = await client.rpc('record_customer_intimation', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
    p_notes: notes,
  });

  if (result.error) {
    const msg = result.error.message || '';
    if (msg.includes('balance_payment_required')) {
      return { error: 'Balance payment must be recorded and Cashier-verified before handing over to Back Office.' };
    }
    if (msg.includes('bo_stage1_finalisation_required')) {
      return { error: 'Finalise and save Stage 1 details in Back Office before dispatching.' };
    }
    if (msg.includes('pdi_passed_required_for_insurance')) {
      return { error: 'Pre-Delivery Inspection (PDI) must be passed before dispatching to Insurance.' };
    }
    if (msg.includes('vahan_entry_required_for_insurance')) {
      return { error: 'VAHAN Application Reference Number must be entered before dispatching to Insurance.' };
    }
    if (msg.includes('insurance_4_kyc_docs_required')) {
      const missingPart = msg.split('insurance_4_kyc_docs_required:')[1]?.trim();
      return {
        error: missingPart
          ? `All 4 KYC documents (Customer Photo, Aadhaar, PAN, Driving Licence) are required before sending to Insurance. Missing: ${missingPart}.`
          : 'All 4 KYC documents (Customer Photo, Aadhaar, PAN, Driving Licence) are required before sending to Insurance.',
      };
    }
    if (msg.includes('insurance_dispatch_required_before_accounts')) {
      return { error: 'Step 1 (Insurance) must be dispatched before Accounts.' };
    }
    if (msg.includes('insurance_must_precede_invoicing')) {
      return { error: 'Insurance policy must be issued before dispatching to Accounts for invoicing (Rule D-16).' };
    }
    if (msg.includes('accounts_dispatch_required_before_accessories')) {
      return { error: 'Step 2 (Accounts) must be dispatched before Accessories.' };
    }
    return { error: safeError(result.error) };
  }
  revalidatePath('/bookings');
  revalidatePath(`/bookings/${id}`);
  revalidatePath('/sales-manager');
  revalidatePath(`/sales-manager/${id}`);
  invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.salesManager);
  return { success: 'Customer intimation recorded.' };
}

export async function handoverToBO(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff();
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  const revision = Number(form.get('revision'));

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before handing over to Back Office.' };
  }

  const result = await client.rpc('handover_to_bo_sm', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
  });

  if (result.error) {
    const msg = result.error.message || '';
    if (msg.includes('balance_payment_required')) {
      return { error: 'Balance payment must be recorded and Cashier-verified before handing over to Back Office.' };
    }
    if (msg.includes('bo_stage1_finalisation_required')) {
      return { error: 'Finalise and save Stage 1 details in Back Office before dispatching.' };
    }
    if (msg.includes('pdi_passed_required_for_insurance')) {
      return { error: 'Pre-Delivery Inspection (PDI) must be passed before dispatching to Insurance.' };
    }
    if (msg.includes('vahan_entry_required_for_insurance')) {
      return { error: 'VAHAN Application Reference Number must be entered before dispatching to Insurance.' };
    }
    if (msg.includes('insurance_4_kyc_docs_required')) {
      const missingPart = msg.split('insurance_4_kyc_docs_required:')[1]?.trim();
      return {
        error: missingPart
          ? `All 4 KYC documents (Customer Photo, Aadhaar, PAN, Driving Licence) are required before sending to Insurance. Missing: ${missingPart}.`
          : 'All 4 KYC documents (Customer Photo, Aadhaar, PAN, Driving Licence) are required before sending to Insurance.',
      };
    }
    if (msg.includes('insurance_dispatch_required_before_accounts')) {
      return { error: 'Step 1 (Insurance) must be dispatched before Accounts.' };
    }
    if (msg.includes('insurance_must_precede_invoicing')) {
      return { error: 'Insurance policy must be issued before dispatching to Accounts for invoicing (Rule D-16).' };
    }
    if (msg.includes('accounts_dispatch_required_before_accessories')) {
      return { error: 'Step 2 (Accounts) must be dispatched before Accessories.' };
    }
    return { error: safeError(result.error) };
  }
  revalidatePath('/bookings');
  revalidatePath(`/bookings/${id}`);
  revalidatePath('/sales-manager');
  revalidatePath(`/sales-manager/${id}`);
  revalidatePath('/back-office');
  revalidatePath(`/back-office/${id}`);
  invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.salesManager, CACHE_TAGS.queues.backOffice, CACHE_TAGS.suggestions);
  return { success: 'File handed over to Back Office.' };
}

export async function approveSM(_:ActionState,form:FormData):Promise<ActionState>{
 const {client}=await requireStaff();const id=String(form.get('booking'));const operation=String(form.get('operation'));const revision=Number(form.get('revision'));
 const allocation=textField(form,'allocation_ref',100);
 if(!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) return {error:'Refresh the file before approving.'};
 if(!allocation) return {error:'Enter the vehicle allocation reference (Chassis or VIN number).'};
 const result=await client.rpc('approve_booking_sm',{p_operation:operation,p_booking:id,p_revision:revision,p_allocation_ref:allocation});
 if(result.error) return {error:safeError(result.error)};
 revalidatePath('/bookings');
 revalidatePath(`/bookings/${id}`);
 revalidatePath('/sales-manager');
 revalidatePath(`/sales-manager/${id}`);
 revalidatePath('/back-office');
 revalidatePath(`/back-office/${id}`);
 invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.salesManager, CACHE_TAGS.queues.backOffice);
 return { success: 'Sales Manager approval recorded.' };
}

export async function recordBOPdi(_:ActionState,form:FormData):Promise<ActionState>{
 const {client}=await requireStaff();const id=String(form.get('booking'));const operation=String(form.get('operation'));const revision=Number(form.get('revision'));
 const returnTo = textField(form, 'return_to', 200);
 void returnTo;
 const status=textField(form,'pdi_status',20);
 const inspector=textField(form,'inspector',100);
 const notes=textField(form,'notes',1000);
 if(!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) return {error:'Refresh the file before saving PDI details.'};
 if(!status || !['passed','rework','failed'].includes(status)) return {error:'Choose a valid PDI status (Passed, Rework, or Failed).'};
 const result=await client.rpc('record_bo_pdi',{p_operation:operation,p_booking:id,p_revision:revision,p_status:status,p_inspector:inspector,p_notes:notes});
 if(result.error) return {error:safeError(result.error)};
 revalidatePath('/bookings');
 revalidatePath('/back-office');
 revalidatePath(`/bookings/${id}`);
 revalidatePath(`/back-office/${id}`);
 invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.backOffice);
 return { success: 'Pre-Delivery Inspection status saved.' };
}

export async function recordBOVahanAndStatutory(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff();
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  let revision = Number(form.get('revision'));
  const vahan = textField(form, 'vahan_app_no', 64);
  const form20 = form.get('form20_signed') === 'true' || form.get('form20_signed') === 'on';
  const disclaimer = form.get('disclaimer_signed') === 'true' || form.get('disclaimer_signed') === 'on';

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before saving VAHAN details.' };
  }

  // Handle optional VAHAN acknowledgement slip upload
  const vahanAckFile = form.get('vahan_ack_file');
  if (vahanAckFile instanceof File && vahanAckFile.size > 0) {
    if (!['application/pdf', 'image/jpeg'].includes(vahanAckFile.type)) {
      return { error: 'VAHAN acknowledgement slip must be a PDF or JPEG document.' };
    }
    const secret = process.env.DOCUMENT_VERIFICATION_SECRET;
    if (!secret) return { error: 'Document verification service unconfigured.' };

    try {
      const bytes = new Uint8Array(await vahanAckFile.arrayBuffer());
      const hash = inspectDocument(bytes, vahanAckFile.type);
      const filename = vahanAckFile.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 200) || 'vahan_ack';

      const reserveOp = randomUUID();
      const reserved = await client.rpc('reserve_booking_document', {
        p_operation: reserveOp,
        p_booking: id,
        p_revision: revision,
        p_kind: 'vahan_ack',
        p_filename: filename,
        p_mime: vahanAckFile.type,
        p_size: bytes.length,
        p_sha256: hash,
      });

      if (reserved.error || !reserved.data) {
        return { error: safeError(reserved.error) };
      }

      const docId = reserved.data;
      const uploaded = await client.storage.from('booking-documents').upload(docId, bytes, {
        contentType: vahanAckFile.type,
        upsert: false,
      });

      if (uploaded.error && !['409', '400'].includes(String(uploaded.error.statusCode))) {
        return { error: 'File upload did not complete. Please retry.' };
      }

      const attestation = createHmac('sha256', secret).update(`${docId}:${hash}`).digest('hex');
      const finalized = await client.rpc('finalize_booking_document', {
        p_document: docId,
        p_revision: revision,
        p_attestation: attestation,
      });

      if (finalized.error) {
        return { error: safeError(finalized.error) };
      }
      revision++;
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Upload failed. Choose a valid PDF or JPEG.' };
    }
  }

  const result = await client.rpc('record_bo_vahan_and_statutory', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
    p_vahan_app_no: vahan,
    p_form20_signed: form20,
    p_disclaimer_signed: disclaimer,
  });

  const returnTo = textField(form, 'return_to', 200);
  void returnTo;

  if (result.error) return { error: safeError(result.error) };
  revalidatePath('/bookings');
  revalidatePath('/back-office');
  revalidatePath('/insurance');
  revalidatePath('/accounts');
  revalidatePath('/accessories');
  revalidatePath(`/bookings/${id}`);
  revalidatePath(`/back-office/${id}`);
  invalidateTags(
    CACHE_TAGS.queues.bookings,
    CACHE_TAGS.queues.backOffice,
    CACHE_TAGS.queues.insurance,
    CACHE_TAGS.queues.accounts,
    CACHE_TAGS.queues.accessories,
  );
  return { success: 'VAHAN and statutory details saved.' };
}

export async function dispatchBODepartment(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff();
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  const revision = Number(form.get('revision'));
  const dept = textField(form, 'target_dept', 20);
  const returnTo = textField(form, 'return_to', 200);
  void returnTo;

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before dispatching.' };
  }
  if (!dept || !['pdi', 'insurance', 'accounts', 'accessories'].includes(dept)) {
    return { error: 'Choose a valid department to dispatch.' };
  }

  const result = await client.rpc('dispatch_bo_department', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
    p_target_dept: dept,
  });

  if (result.error) {
    const msg = result.error.message || '';
    if (msg.includes('balance_payment_required')) {
      return { error: 'Balance payment must be recorded and Cashier-verified before handing over to Back Office.' };
    }
    if (msg.includes('bo_stage1_finalisation_required')) {
      return { error: 'Finalise and save Stage 1 details in Back Office before dispatching.' };
    }
    if (msg.includes('pdi_passed_required_for_insurance')) {
      return { error: 'Pre-Delivery Inspection (PDI) must be passed before dispatching to Insurance.' };
    }
    if (msg.includes('vahan_entry_required_for_insurance')) {
      return { error: 'VAHAN Application Reference Number must be entered before dispatching to Insurance.' };
    }
    if (msg.includes('insurance_4_kyc_docs_required')) {
      const missingPart = msg.split('insurance_4_kyc_docs_required:')[1]?.trim();
      return {
        error: missingPart
          ? `All 4 KYC documents (Customer Photo, Aadhaar, PAN, Driving Licence) are required before sending to Insurance. Missing: ${missingPart}.`
          : 'All 4 KYC documents (Customer Photo, Aadhaar, PAN, Driving Licence) are required before sending to Insurance.',
      };
    }
    if (msg.includes('insurance_dispatch_required_before_accounts')) {
      return { error: 'Step 1 (Insurance) must be dispatched before Accounts.' };
    }
    if (msg.includes('insurance_must_precede_invoicing')) {
      return { error: 'Insurance policy must be issued before dispatching to Accounts for invoicing (Rule D-16).' };
    }
    if (msg.includes('accounts_dispatch_required_before_accessories')) {
      return { error: 'Step 2 (Accounts) must be dispatched before Accessories.' };
    }
    return { error: safeError(result.error) };
  }
  revalidatePath('/bookings');
  revalidatePath('/back-office');
  revalidatePath('/pdi');
  revalidatePath('/insurance');
  revalidatePath('/accounts');
  revalidatePath('/accessories');
  revalidatePath(`/bookings/${id}`);
  revalidatePath(`/back-office/${id}`);
  revalidatePath(`/pdi/${id}`);
  invalidateTags(
    CACHE_TAGS.queues.bookings,
    CACHE_TAGS.queues.backOffice,
    CACHE_TAGS.queues.insurance,
    CACHE_TAGS.queues.accounts,
    CACHE_TAGS.queues.accessories,
  );
  const deptLabel =
    dept === 'pdi'
      ? 'PDI Desk'
      : dept === 'insurance'
      ? 'Insurance Desk'
      : dept === 'accounts'
      ? 'Accounts Desk'
      : 'Accessories Desk';
  return { success: `File dispatched to ${deptLabel}.` };
}

export async function softDeleteBooking(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireStaff();
  const bookingId = textField(form, 'booking_id', 36);
  const reason = textField(form, 'reason', 200) || 'Removed from workspace';
  if (!bookingId || !uuid.test(bookingId)) {
    return { error: 'Invalid booking identifier.' };
  }

  const result = await client.rpc('soft_delete_booking', {
    p_booking_id: bookingId,
    p_reason: reason,
  });

  if (result.error) {
    return { error: safeError(result.error) };
  }

  revalidatePath('/bookings');
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath('/sales-manager');
  revalidatePath(`/sales-manager/${bookingId}`);
  revalidatePath('/back-office');
  revalidatePath(`/back-office/${bookingId}`);
  revalidatePath('/insurance');
  revalidatePath(`/insurance/${bookingId}`);
  revalidatePath('/accounts');
  revalidatePath(`/accounts/${bookingId}`);
  revalidatePath('/accessories');
  revalidatePath('/security');
  revalidatePath('/cashier');
  invalidateTags(
    CACHE_TAGS.suggestions,
    CACHE_TAGS.queues.bookings,
    CACHE_TAGS.queues.salesManager,
    CACHE_TAGS.queues.backOffice,
    CACHE_TAGS.queues.insurance,
    CACHE_TAGS.queues.accounts,
    CACHE_TAGS.queues.accessories,
    CACHE_TAGS.queues.security,
    CACHE_TAGS.queues.cashier,
  );
  return { success: 'Booking removed from active list.' };
}

export async function saveRegistrationStage1Action(input: {
  bookingId: string;
  payload: RegistrationStage1Data;
  asRole?: string;
}): Promise<{ error?: string; message?: string }> {
  const { client } = await requireStaff(input.asRole || 'so');
  if (!uuid.test(input.bookingId)) {
    return { error: 'Invalid booking reference.' };
  }

  const res = await client.rpc('save_registration_stage1', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_payload: input.payload as unknown as Json,
  });

  if (res.error) {
    const msg = res.error.message || '';
    if (msg.includes('registration_payment_required')) {
      return { error: 'Cashier must verify the Bank DO or Customer Part Payment with an Official Receipt first.' };
    }
    if (msg.includes('mandatory_registration_docs_missing')) {
      return { error: 'Customer Photo, Aadhaar, PAN, and Driving Licence upload are all mandatory before saving Stage 1.' };
    }
    if (msg.includes('registration_identity_required')) {
      return { error: 'Customer Name, RTO Name, Permanent Address, and 6-digit PIN are required.' };
    }
    if (msg.includes('invalid_temp_pin')) {
      return { error: 'Temporary PIN must be 6 digits.' };
    }
    if (msg.includes('contact_pan_required')) {
      return { error: 'Phone Number (Aadhaar & FASTag), E-mail, and PAN No. are required.' };
    }
    if (msg.includes('nominee_required')) {
      return { error: 'Nominee Name and Relation are required.' };
    }
    if (msg.includes('invalid_delivery_date')) {
      return { error: 'Select a valid Likely Delivery Date.' };
    }
    return { error: safeError(res.error) };
  }

  revalidatePath(`/bookings/${input.bookingId}`);
  revalidatePath(`/team-leader/${input.bookingId}`);
  revalidatePath('/team-leader');
  revalidatePath(`/sales-manager/${input.bookingId}`);
  revalidatePath(`/back-office/${input.bookingId}`);
  revalidatePath(`/accounts/${input.bookingId}`);
  revalidatePath(`/finance/${input.bookingId}`);
  revalidatePath(`/insurance/${input.bookingId}`);
  invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.salesManager, CACHE_TAGS.queues.backOffice, CACHE_TAGS.suggestions);
  return { message: 'Stage 1 Registration & Delivery Date saved. Proceed to Stage 2 Customer Ledger.' };
}

export async function saveRegistrationStage2Action(input: {
  bookingId: string;
  payload: RegistrationStage2Data;
  asRole?: string;
}): Promise<{ error?: string; message?: string }> {
  const { client } = await requireStaff(input.asRole || 'so');
  if (!uuid.test(input.bookingId)) {
    return { error: 'Invalid booking reference.' };
  }

  const res = await client.rpc('save_registration_stage2', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_payload: input.payload as unknown as Json,
  });

  if (res.error) {
    const msg = res.error.message || '';
    if (msg.includes('stage1_required')) {
      return { error: 'Save Stage 1 Registration & Insurance details before saving Stage 2.' };
    }
    if (msg.includes('ex_showroom_required')) {
      return { error: 'Enter a valid Ex-Showroom price greater than 0.' };
    }
    if (msg.includes('registration_incomplete_fields:')) {
      const fields = msg.split('registration_incomplete_fields:')[1]?.trim() || '';
      return { error: `Fill all mandatory cost & ledger fields before saving Stage 2: ${fields}` };
    }
    return { error: safeError(res.error) };
  }

  revalidatePath(`/bookings/${input.bookingId}`);
  revalidatePath(`/team-leader/${input.bookingId}`);
  revalidatePath('/team-leader');
  revalidatePath(`/sales-manager/${input.bookingId}`);
  revalidatePath(`/back-office/${input.bookingId}`);
  revalidatePath(`/accounts/${input.bookingId}`);
  revalidatePath(`/finance/${input.bookingId}`);
  invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.salesManager, CACHE_TAGS.queues.accounts);
  return { message: 'Stage 2 Customer Ledger saved and synced to File Ledger & Manager review.' };
}

export async function sendRegistrationToTLAction(input: {
  bookingId: string;
  asRole?: string;
}): Promise<{ error?: string; message?: string }> {
  const { client } = await requireStaff(input.asRole || 'so');
  if (!uuid.test(input.bookingId)) {
    return { error: 'Invalid booking reference.' };
  }

  const res = await client.rpc('send_registration_to_tl', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
  });

  if (res.error) {
    const msg = res.error.message || '';
    if (msg.includes('registration_stages_required')) {
      return { error: 'Complete and save both Registration Stage 1 and Stage 2 before sending to TL.' };
    }
    if (msg.includes('registration_incomplete_fields:')) {
      const fields = msg.split('registration_incomplete_fields:')[1]?.trim() || '';
      return { error: `Complete all mandatory KYC, Cost & Discount fields before sending to TL: ${fields}` };
    }
    return { error: safeError(res.error) };
  }

  revalidatePath(`/bookings/${input.bookingId}`);
  revalidatePath('/bookings');
  revalidatePath('/team-leader');
  revalidatePath(`/team-leader/${input.bookingId}`);
  revalidatePath(`/sales-manager/${input.bookingId}`);
  invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.salesManager);
  return { message: 'Registration Stage 1 & Stage 2 forwarded to Team Leader for verification.' };
}
