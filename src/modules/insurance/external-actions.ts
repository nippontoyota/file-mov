'use server';

import { randomUUID, createHmac } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/modules/identity/actions';
import { requireStaff } from '@/modules/identity/session';
import { safeError, textField, uuid } from '@/lib/errors';
import { inspectDocument } from '@/modules/bookings/documents';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';
import { EXTERNAL_INSURANCE_REASONS } from './constants';
import { notifyAssignedSoStage } from '@/modules/notifications/so-whatsapp';

const VALID_EXTERNAL_REASONS = new Set<string>(EXTERNAL_INSURANCE_REASONS.map(r => r.value));

export async function recordExternalInsuranceAction(
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const { client, memberships } = await requireStaff('insurance');
  if (!memberships.some(m => ['Insurance', 'Admin'].includes(m.role))) {
    return { error: 'Permission denied: Insurance role required.' };
  }

  const id = String(form.get('booking') || '');
  const operation = String(form.get('operation') || '') || randomUUID();
  let revision = Number(form.get('revision'));

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision) || revision < 1) {
    return { error: 'Refresh the file before recording external insurance.' };
  }

  const reason = textField(form, 'external_reason', 80);
  if (!reason || !VALID_EXTERNAL_REASONS.has(reason)) {
    return { error: 'Select the reason the customer chose External Insurance.' };
  }

  const notes = textField(form, 'external_notes', 400);
  const companyName = textField(form, 'external_company_name', 100);
  const policyNumber = textField(form, 'external_policy_number', 100);

  let documentId: string | null = null;
  const externalFile = form.get('external_policy_file');
  if (externalFile instanceof File && externalFile.size > 0) {
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(externalFile.type)) {
      return { error: 'Uploaded policy copy must be a PDF, JPEG, or PNG file.' };
    }
    const secret = process.env.DOCUMENT_VERIFICATION_SECRET;
    if (!secret) {
      return { error: 'Document verification service unconfigured.' };
    }

    try {
      const bytes = new Uint8Array(await externalFile.arrayBuffer());
      const hash = inspectDocument(bytes, externalFile.type);
      const filename =
        externalFile.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 200) || 'external_policy';

      const reserved = await client.rpc('reserve_booking_document', {
        p_operation: randomUUID(),
        p_booking: id,
        p_revision: revision,
        p_kind: 'insurance_policy',
        p_filename: filename,
        p_mime: externalFile.type,
        p_size: bytes.length,
        p_sha256: hash,
      });

      if (reserved.error || !reserved.data) {
        return { error: safeError(reserved.error) };
      }

      documentId = reserved.data;
      const uploaded = await client.storage.from('booking-documents').upload(documentId, bytes, {
        contentType: externalFile.type,
        upsert: false,
      });

      if (uploaded.error && !['409', '400'].includes(String(uploaded.error.statusCode))) {
        return { error: 'External policy upload did not complete. Please retry.' };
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
      revision++;
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'Invalid file. Choose a valid PDF or JPEG.',
      };
    }
  }

  const result = await client.rpc('record_external_insurance', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
    p_reason: reason,
    p_notes: notes || undefined,
    p_company_name: companyName || undefined,
    p_policy_number: policyNumber || undefined,
    p_document_id: documentId || undefined,
    p_complete: true,
  });

  if (result.error) {
    const msg = result.error.message || '';
    if (msg.includes('stale_revision')) {
      return { error: 'This booking file was updated elsewhere. Refresh and try again.' };
    }
    return { error: safeError(result.error) };
  }

  await notifyAssignedSoStage({ client, bookingId: id, stage: 'insurance_done' });

  revalidatePath('/insurance');
  revalidatePath(`/insurance/${id}`);
  revalidatePath('/back-office');
  revalidatePath(`/back-office/${id}`);
  revalidatePath('/accounts');
  revalidatePath(`/accounts/${id}`);
  revalidatePath('/finance');
  revalidatePath(`/finance/${id}`);
  revalidatePath('/bookings');
  revalidatePath(`/bookings/${id}`);
  invalidateTags(
    CACHE_TAGS.queues.insurance,
    CACHE_TAGS.queues.backOffice,
    CACHE_TAGS.queues.accounts,
    CACHE_TAGS.queues.bookings,
  );

  return {
    success: 'External Insurance recorded with reason and returned to Back Office.',
  };
}
