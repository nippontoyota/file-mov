'use server';

import { createHmac, randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/modules/identity/session';
import type { Json } from '@/lib/database.types';
import { safeError, textField, uuid } from '@/lib/errors';
import { inspectDocument } from '@/modules/bookings/documents';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';
import { notifyAssignedSoStage } from '@/modules/notifications/so-whatsapp';
import type { Form20Data } from './form20-types';
import type { BoFormKey } from './forms-catalog';
import type { ExtraFormKey, ExtraFormValues } from './extra-forms';
import type { RegistrationStage1Data } from '@/modules/bookings/registration';

export interface BoFinaliseStage1Result {
  success?: boolean;
  message?: string;
  error?: string;
}

export async function boFinaliseStage1Action(input: {
  bookingId: string;
  revision: number;
  payload: RegistrationStage1Data;
  asRole?: string;
}): Promise<BoFinaliseStage1Result> {
  const session = await requireStaff(input.asRole || 'bo');
  const boRole = session.memberships.find(m => ['BO', 'Admin'].includes(m.role));
  if (!boRole) {
    return { error: 'Permission denied: Back Office role required.' };
  }
  if (!uuid.test(input.bookingId) || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    return { error: 'Refresh the file before finalising Stage 1.' };
  }
  if (!String(input.payload.ctdms_invoice_no || '').trim()) {
    return { error: 'Enter the CTDMS Invoice No. before finalising Stage 1.' };
  }

  const { error } = await session.client.rpc('bo_finalise_stage1', {
    p_operation: crypto.randomUUID(),
    p_booking: input.bookingId,
    p_revision: input.revision,
    p_payload: input.payload as unknown as Json,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('stale_revision')) {
      return { error: 'This file was updated elsewhere. Refresh and retry.' };
    }
    if (msg.includes('registration_identity_required')) {
      return { error: 'Registered Customer Name, RTO Name, Permanent Address, and 6-digit PIN are mandatory.' };
    }
    if (msg.includes('contact_pan_required')) {
      return { error: 'Customer Mobile (Aadhaar) and PAN Number are mandatory.' };
    }
    if (msg.includes('ctdms_invoice_no_required')) {
      return { error: 'CTDMS Invoice No. is required before finalising Stage 1.' };
    }
    return { error: msg || 'Could not finalise Stage 1 details.' };
  }

  revalidatePath('/back-office');
  revalidatePath(`/back-office/${input.bookingId}`);
  revalidatePath('/pdi');
  revalidatePath(`/pdi/${input.bookingId}`);
  revalidatePath(`/insurance/${input.bookingId}`);
  revalidatePath(`/accessories/${input.bookingId}`);
  revalidatePath(`/accounts/${input.bookingId}`);
  revalidatePath(`/bookings/${input.bookingId}`);
  invalidateTags(CACHE_TAGS.queues.backOffice, CACHE_TAGS.queues.insurance, CACHE_TAGS.queues.accounts, CACHE_TAGS.suggestions);

  return {
    success: true,
    message: 'Stage 1 finalised and saved. PDI, Insurance, and Accessories dispatches are now unlocked.',
  };
}

export interface Form20SaveResult {
  success?: boolean;
  error?: string;
}

export async function saveForm20Data(
  bookingId: string,
  formData: Form20Data
): Promise<Form20SaveResult> {
  const session = await requireStaff();
  const boRole = session.memberships.find(m => ['BO', 'SM', 'Admin'].includes(m.role));
  if (!boRole) {
    return { error: 'Permission denied: Back Office or Manager role required.' };
  }

  if (!uuid.test(bookingId)) {
    return { error: 'Invalid booking identifier.' };
  }

  try {
    const { error } = await session.client.rpc('save_bo_form20_data', {
      p_booking: bookingId,
      p_form20: formData as unknown as Json,
    });

    if (error) {
      const msg = error.message || '';
      if (msg.includes('pdi_passed_required')) {
        return { error: 'Complete and pass PDI Inspection before filling Form 20.' };
      }
      if (msg.includes('booking_not_found')) {
        return { error: 'Booking file not found.' };
      }
      if (msg.includes('forbidden')) {
        return { error: 'Permission denied for this branch booking.' };
      }
      if (msg.includes('save_bo_form20_data')) {
        return { error: 'Database RPC save_bo_form20_data is missing; run the latest SQL migration.' };
      }
      return { error: msg || 'Failed to save Form 20 data.' };
    }

    revalidatePath(`/back-office/${bookingId}`);
    revalidatePath(`/bookings/${bookingId}`);
    invalidateTags(CACHE_TAGS.queues.backOffice, CACHE_TAGS.queues.insurance, CACHE_TAGS.queues.accounts, CACHE_TAGS.suggestions);

    return { success: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to save Form 20 data.' };
  }
}

export interface BoAddedFormsResult {
  success?: boolean;
  addedForms?: BoFormKey[];
  error?: string;
}

export async function saveBoAddedForms(
  bookingId: string,
  forms: BoFormKey[]
): Promise<BoAddedFormsResult> {
  const session = await requireStaff();
  const boRole = session.memberships.find(m => ['BO', 'SM', 'Admin'].includes(m.role));
  if (!boRole) {
    return { error: 'Permission denied: Back Office or Manager role required.' };
  }

  if (!uuid.test(bookingId)) {
    return { error: 'Invalid booking identifier.' };
  }

  try {
    const { data, error } = await session.client.rpc('set_bo_added_forms', {
      p_booking: bookingId,
      p_forms: forms,
    });

    if (error) {
      const msg = error.message || '';
      if (msg.includes('pdi_passed_required')) {
        return { error: 'Complete and pass PDI Inspection before adding forms.' };
      }
      if (msg.includes('booking_not_found')) {
        return { error: 'Booking file not found.' };
      }
      if (msg.includes('forbidden')) {
        return { error: 'Permission denied for this branch booking.' };
      }
      return { error: msg || 'Failed to update selected forms.' };
    }

    revalidatePath(`/back-office/${bookingId}`);
    revalidatePath(`/bookings/${bookingId}`);
    invalidateTags(CACHE_TAGS.queues.backOffice);

    return {
      success: true,
      addedForms: (Array.isArray(data) ? data : forms) as BoFormKey[],
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to update selected forms.' };
  }
}

export interface SaveBoVahanResult {
  success?: boolean;
  vahanAppNo?: string;
  message?: string;
  error?: string;
}

export async function saveBoVahanApplicationAction(
  form: FormData,
): Promise<SaveBoVahanResult> {
  const asRole = String(form.get('as_role') || form.get('as') || 'bo').trim() || 'bo';
  const session = await requireStaff(asRole);
  const boRole = session.memberships.find((m) => ['BO', 'Admin'].includes(m.role));
  if (!boRole) {
    return { error: 'Permission denied: Back Office role required.' };
  }

  const bookingId = String(form.get('booking') || '');
  const operation = String(form.get('operation') || randomUUID());
  let revision = Number(form.get('revision'));
  const vahanAppNo = textField(form, 'vahan_app_no', 100).toUpperCase();

  if (!uuid.test(bookingId) || !uuid.test(operation) || !Number.isSafeInteger(revision) || revision < 1) {
    return { error: 'Refresh the file before saving VAHAN Application Number.' };
  }
  if (vahanAppNo.length < 3) {
    return { error: 'Enter a valid VAHAN Application Number (minimum 3 characters).' };
  }

  // Optional VAHAN acknowledgement PDF/JPEG/PNG upload
  const vahanAckFile = form.get('vahan_ack_file');
  if (vahanAckFile instanceof File && vahanAckFile.size > 0) {
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(vahanAckFile.type)) {
      return { error: 'VAHAN acknowledgement slip must be a PDF, JPEG, or PNG document.' };
    }
    const secret = process.env.DOCUMENT_VERIFICATION_SECRET;
    if (!secret) return { error: 'Document verification service unconfigured.' };

    try {
      const bytes = new Uint8Array(await vahanAckFile.arrayBuffer());
      const hash = inspectDocument(bytes, vahanAckFile.type);
      const filename =
        vahanAckFile.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 200) || 'vahan_ack';

      const reserved = await session.client.rpc('reserve_booking_document', {
        p_operation: randomUUID(),
        p_booking: bookingId,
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
      const uploaded = await session.client.storage.from('booking-documents').upload(docId, bytes, {
        contentType: vahanAckFile.type,
        upsert: false,
      });
      if (uploaded.error && !['409', '400'].includes(String(uploaded.error.statusCode))) {
        return { error: 'File upload did not complete. Please retry.' };
      }

      const attestation = createHmac('sha256', secret).update(`${docId}:${hash}`).digest('hex');
      const finalized = await session.client.rpc('finalize_booking_document', {
        p_document: docId,
        p_revision: revision,
        p_attestation: attestation,
      });
      if (finalized.error) {
        return { error: safeError(finalized.error) };
      }
      revision += 1;
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'Upload failed. Choose a valid PDF or JPEG.',
      };
    }
  }

  const { error } = await session.client.rpc('save_bo_vahan_application', {
    p_operation: operation,
    p_booking: bookingId,
    p_revision: revision,
    p_vahan_app_no: vahanAppNo,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('insurance_completion_required')) {
      return { error: 'Insurance must return this file to Back Office before saving the VAHAN Application Number.' };
    }
    if (msg.includes('stale_revision')) {
      return { error: 'This file was updated elsewhere. Refresh and retry.' };
    }
    if (msg.includes('invalid_vahan_app_no')) {
      return { error: 'Enter a valid VAHAN Application Number.' };
    }
    return { error: msg || 'Could not save VAHAN Application Number.' };
  }

  revalidatePath('/back-office');
  revalidatePath(`/back-office/${bookingId}`);
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath(`/accounts/${bookingId}`);
  revalidatePath('/accounts');
  revalidatePath(`/insurance/${bookingId}`);
  invalidateTags(CACHE_TAGS.queues.backOffice, CACHE_TAGS.queues.insurance, CACHE_TAGS.queues.accounts, CACHE_TAGS.suggestions);

  return {
    success: true,
    vahanAppNo,
    message: `VAHAN Application No. ${vahanAppNo} saved.`,
  };
}

export async function verifyBoVahanAndSendRoadTaxAction(form: FormData): Promise<{
  success?: boolean;
  message?: string;
  error?: string;
}> {
  const asRole = String(form.get('as_role') || form.get('as') || 'bo').trim() || 'bo';
  const session = await requireStaff(asRole);
  const boRole = session.memberships.find((m) => ['BO', 'Admin'].includes(m.role));
  if (!boRole) {
    return { error: 'Permission denied: Back Office role required.' };
  }

  const bookingId = String(form.get('booking') || '');
  const operation = String(form.get('operation') || randomUUID());
  const revision = Number(form.get('revision'));

  if (!uuid.test(bookingId) || !uuid.test(operation) || !Number.isSafeInteger(revision) || revision < 1) {
    return { error: 'Refresh the file before verifying VAHAN documents.' };
  }

  const { error } = await session.client.rpc('verify_bo_vahan_and_send_road_tax', {
    p_operation: operation,
    p_booking: bookingId,
    p_revision: revision,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('accounts_return_required')) {
      return { error: 'Accounts must upload and return Tally & FASTag first.' };
    }
    if (msg.includes('stale_revision')) {
      return { error: 'This file was updated elsewhere. Refresh and retry.' };
    }
    return { error: msg || 'Could not verify VAHAN documents for Road Tax.' };
  }

  revalidatePath('/back-office');
  revalidatePath(`/back-office/${bookingId}`);
  revalidatePath('/accounts');
  revalidatePath(`/accounts/${bookingId}`);
  revalidatePath(`/bookings/${bookingId}`);
  invalidateTags(CACHE_TAGS.queues.backOffice, CACHE_TAGS.queues.accounts);

  return {
    success: true,
    message: 'VAHAN documents & values verified — sent to Accounts for Road Tax.',
  };
}

export type BoStatutoryDocKind = 'sale_letter' | 'disclaimer' | 'vahan_ack' | 'temp_registration_certificate';

export async function uploadBoStatutoryDocAction(form: FormData): Promise<{
  success?: boolean;
  docId?: string;
  filename?: string;
  message?: string;
  error?: string;
}> {
  const asRole = String(form.get('as_role') || form.get('as') || 'bo').trim() || 'bo';
  const session = await requireStaff(asRole);
  const boRole = session.memberships.find((m) => ['BO', 'Admin'].includes(m.role));
  if (!boRole) {
    return { error: 'Permission denied: Back Office role required.' };
  }

  const bookingId = String(form.get('booking') || '');
  const revision = Number(form.get('revision'));
  const kind = String(form.get('kind') || '') as BoStatutoryDocKind;
  const file = form.get('file');

  if (!uuid.test(bookingId) || !Number.isSafeInteger(revision) || revision < 1) {
    return { error: 'Refresh the file before uploading documents.' };
  }
  if (!['sale_letter', 'disclaimer', 'vahan_ack', 'temp_registration_certificate'].includes(kind)) {
    return { error: 'Unsupported document type for Back Office upload.' };
  }
  if (!(file instanceof File) || file.size <= 0) {
    return { error: 'Select a PDF, JPEG, or PNG file to upload.' };
  }
  if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) {
    return { error: 'Document must be a PDF, JPEG, or PNG file.' };
  }
  const secret = process.env.DOCUMENT_VERIFICATION_SECRET;
  if (!secret) return { error: 'Document verification service unconfigured.' };

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const hash = inspectDocument(bytes, file.type);
    const filename = file.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 200) || `${kind}.pdf`;

    const reserved = await session.client.rpc('reserve_booking_document', {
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

    const docId = reserved.data;
    const uploaded = await session.client.storage.from('booking-documents').upload(docId, bytes, {
      contentType: file.type,
      upsert: false,
    });
    if (uploaded.error && !['409', '400'].includes(String(uploaded.error.statusCode))) {
      return { error: 'File upload did not complete. Please retry.' };
    }

    const attestation = createHmac('sha256', secret).update(`${docId}:${hash}`).digest('hex');
    const finalized = await session.client.rpc('finalize_booking_document', {
      p_document: docId,
      p_revision: revision,
      p_attestation: attestation,
    });
    if (finalized.error) {
      return { error: safeError(finalized.error) };
    }

    revalidatePath('/back-office');
    revalidatePath(`/back-office/${bookingId}`);
    revalidatePath(`/accounts/${bookingId}`);
    revalidatePath(`/bookings/${bookingId}`);
    invalidateTags(CACHE_TAGS.queues.backOffice, CACHE_TAGS.queues.accounts);

    const friendly =
      kind === 'sale_letter'
        ? 'Sale Letter'
        : kind === 'disclaimer'
        ? 'Customer Disclaimer'
        : kind === 'temp_registration_certificate'
        ? 'Temporary Registration Certificate'
        : 'VAHAN Acknowledgement';

    return {
      success: true,
      docId,
      filename,
      message:
        kind === 'temp_registration_certificate'
          ? 'Temporary Registration Certificate uploaded. Confirm completion to mark registration done.'
          : `${friendly} uploaded and attached for Accounts.`,
    };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Upload failed. Choose a valid PDF, JPEG, or PNG.',
    };
  }
}

export interface CompleteTempRegResult {
  success?: boolean;
  message?: string;
  error?: string;
}

export async function completeTempRegistrationAction(
  form: FormData,
): Promise<CompleteTempRegResult> {
  const asRole = String(form.get('as_role') || form.get('as') || 'bo').trim() || 'bo';
  const session = await requireStaff(asRole);
  const boRole = session.memberships.find((m) => ['BO', 'Admin'].includes(m.role));
  if (!boRole) {
    return { error: 'Permission denied: Back Office role required.' };
  }

  const bookingId = String(form.get('booking') || '');
  const operation = String(form.get('operation') || randomUUID());
  let revision = Number(form.get('revision'));
  const tempRegNo = textField(form, 'temp_reg_no', 64).toUpperCase();
  let documentId = String(form.get('temp_cert_doc_id') || '').trim();
  const certFile = form.get('temp_cert_file');

  if (!uuid.test(bookingId) || !uuid.test(operation) || !Number.isSafeInteger(revision) || revision < 1) {
    return { error: 'Refresh the file before completing Temporary Registration.' };
  }

  if (certFile instanceof File && certFile.size > 0) {
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(certFile.type)) {
      return { error: 'Temporary Registration Certificate must be a PDF, JPEG, or PNG file.' };
    }
    const secret = process.env.DOCUMENT_VERIFICATION_SECRET;
    if (!secret) return { error: 'Document verification service unconfigured.' };

    try {
      const bytes = new Uint8Array(await certFile.arrayBuffer());
      const hash = inspectDocument(bytes, certFile.type);
      const filename =
        certFile.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 200) ||
        'temp_registration_certificate.pdf';

      const reserved = await session.client.rpc('reserve_booking_document', {
        p_operation: randomUUID(),
        p_booking: bookingId,
        p_revision: revision,
        p_kind: 'temp_registration_certificate',
        p_filename: filename,
        p_mime: certFile.type,
        p_size: bytes.length,
        p_sha256: hash,
      });

      if (reserved.error || !reserved.data) {
        return { error: safeError(reserved.error) };
      }

      const uploadedId = reserved.data;
      const uploaded = await session.client.storage.from('booking-documents').upload(uploadedId, bytes, {
        contentType: certFile.type,
        upsert: false,
      });
      if (uploaded.error && !['409', '400'].includes(String(uploaded.error.statusCode))) {
        return { error: 'File upload did not complete. Please retry.' };
      }

      const attestation = createHmac('sha256', secret).update(`${uploadedId}:${hash}`).digest('hex');
      const finalized = await session.client.rpc('finalize_booking_document', {
        p_document: uploadedId,
        p_revision: revision,
        p_attestation: attestation,
      });
      if (finalized.error) {
        return { error: safeError(finalized.error) };
      }
      revision += 1;
      documentId = uploadedId;
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'Upload failed. Choose a valid PDF, JPEG, or PNG.',
      };
    }
  } else if (!uuid.test(documentId)) {
    const { data: latestCert } = await session.client
      .from('booking_documents')
      .select('id')
      .eq('booking_id', bookingId)
      .eq('kind', 'temp_registration_certificate')
      .in('status', ['ready', 'finalized'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestCert?.id) {
      documentId = latestCert.id;
    }
  }

  if (!uuid.test(documentId)) {
    return { error: 'Upload the Temporary Registration Certificate (PDF, JPEG, or PNG) first.' };
  }

  const { error } = await session.client.rpc('complete_temp_registration', {
    p_operation: operation,
    p_booking: bookingId,
    p_revision: revision,
    p_document_id: documentId,
    p_temp_reg_no: tempRegNo || undefined,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('stale_revision')) {
      return { error: 'This file was updated elsewhere. Refresh and retry.' };
    }
    if (msg.includes('road_tax_payment_required')) {
      return { error: 'Accounts must pay and return Road Tax before completing Temporary Registration.' };
    }
    if (msg.includes('temp_reg_certificate_required')) {
      return { error: 'Upload the Temporary Registration Certificate (PDF, JPEG, or PNG) before completing.' };
    }
    if (msg.includes('temp_registration_required')) {
      return { error: 'This booking is Permanent Registration; allocate a number plate instead.' };
    }
    return { error: msg || 'Could not complete Temporary Registration.' };
  }

  await notifyAssignedSoStage({
    client: session.client,
    bookingId,
    stage: 'temp_reg_completed',
  });

  revalidatePath('/back-office');
  revalidatePath(`/back-office/${bookingId}`);
  revalidatePath('/sales-manager');
  revalidatePath(`/sales-manager/${bookingId}`);
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath(`/accounts/${bookingId}`);
  invalidateTags(
    CACHE_TAGS.queues.backOffice,
    CACHE_TAGS.queues.salesManager,
    CACHE_TAGS.queues.accounts,
  );

  return {
    success: true,
    message: 'Temporary Registration Certificate saved and registration marked completed.',
  };
}

export async function saveBoExtraFormData(
  bookingId: string,
  formKey: ExtraFormKey,
  formData: ExtraFormValues
): Promise<Form20SaveResult> {
  const session = await requireStaff();
  const boRole = session.memberships.find(m => ['BO', 'SM', 'Admin'].includes(m.role));
  if (!boRole) {
    return { error: 'Permission denied: Back Office or Manager role required.' };
  }

  if (!uuid.test(bookingId)) {
    return { error: 'Invalid booking identifier.' };
  }

  try {
    const { error } = await session.client.rpc('save_bo_form_data', {
      p_booking: bookingId,
      p_form_key: formKey,
      p_data: formData as unknown as Json,
    });

    if (error) {
      const msg = error.message || '';
      if (msg.includes('pdi_passed_required')) {
        return { error: 'Complete and pass PDI Inspection before filling forms.' };
      }
      if (msg.includes('booking_not_found')) {
        return { error: 'Booking file not found.' };
      }
      if (msg.includes('forbidden')) {
        return { error: 'Permission denied for this branch booking.' };
      }
      return { error: msg || `Failed to save ${formKey.toUpperCase()} data.` };
    }

    revalidatePath(`/back-office/${bookingId}`);
    revalidatePath(`/bookings/${bookingId}`);
    invalidateTags(CACHE_TAGS.queues.backOffice);

    return { success: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to save form data.' };
  }
}
