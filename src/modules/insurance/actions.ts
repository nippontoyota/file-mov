'use server';
import { randomUUID, createHmac } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/modules/identity/actions';
import { requireStaff } from '@/modules/identity/session';
import { safeError, uuid, textField } from '@/lib/errors';
import { inspectDocument } from '@/modules/bookings/documents';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';
import { FIXED_INSURANCE_COMPANY } from './constants';
import { notifyAssignedSoStage } from '@/modules/notifications/so-whatsapp';

function revalidateInsuranceScopes(bookingId: string) {
  revalidatePath('/bookings');
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath('/back-office');
  revalidatePath(`/back-office/${bookingId}`);
  revalidatePath('/insurance');
  revalidatePath(`/insurance/${bookingId}`);
  revalidatePath('/finance');
  revalidatePath(`/finance/${bookingId}`);
  invalidateTags(
    CACHE_TAGS.queues.insurance,
    CACHE_TAGS.queues.backOffice,
    CACHE_TAGS.queues.accounts,
    CACHE_TAGS.queues.bookings,
  );
}

async function submitInsurancePolicy(form: FormData, complete: boolean): Promise<ActionState> {
  const { client } = await requireStaff();
  const id = String(form.get('booking'));
  const operation = String(form.get('operation'));
  let revision = Number(form.get('revision'));

  if (!uuid.test(id) || !uuid.test(operation) || !Number.isSafeInteger(revision)) {
    return { error: 'Refresh the file before saving insurance details.' };
  }

  const company = textField(form, 'company_name', 100) || FIXED_INSURANCE_COMPANY;
  const policyNumber = textField(form, 'policy_number', 100);
  const policyTenureType = textField(form, 'policy_tenure_type', 40) || '1_3';
  const coverageType = textField(form, 'coverage_type', 40) || 'bumper_to_bumper';
  const rawIdv = form.get('idv_amount') ? Number(form.get('idv_amount')) : null;
  const rawPremium = form.get('premium_amount') ? Number(form.get('premium_amount')) : null;
  const rawMargin =
    form.get('margin_amount') !== null && String(form.get('margin_amount')).trim() !== ''
      ? Number(form.get('margin_amount'))
      : null;
  const paCover = textField(form, 'pa_cover', 160);
  const tallyRef = textField(form, 'tally_ref', 100);
  const returnToRaw = textField(form, 'return_to', 240);
  const uiStrict = form.get('ui_strict') === '1';
  const hasExistingDoc = form.get('has_existing_doc') === '1';
  const policyFileEntry = form.get('policy_file');
  const hasNewFile = policyFileEntry instanceof File && policyFileEntry.size > 0;

  if (uiStrict) {
    if (!hasExistingDoc && !hasNewFile) {
      return { error: 'Upload the official Policy document (PDF or JPEG).' };
    }
    if (!company) {
      return { error: 'Select the Insurance Company Name.' };
    }
    if (!policyTenureType) {
      return { error: 'Select the Policy Tenure Type (e.g. 1 + 3, 3 + 3).' };
    }
    if (!coverageType) {
      return { error: 'Select the Coverage / Plan Type (e.g. Bumper to Bumper).' };
    }
    if (!policyNumber) {
      return { error: 'Enter the Policy / Cover Note No.' };
    }
    if (rawPremium === null || !Number.isFinite(rawPremium) || rawPremium <= 0) {
      return { error: 'Enter a valid Premium Amount greater than 0.' };
    }
    if (rawMargin === null || !Number.isFinite(rawMargin) || rawMargin < 0) {
      return { error: 'Enter a valid Margin / Profit amount (0 or higher).' };
    }
  }
  void returnToRaw;

  if (!policyNumber) return { error: 'Enter the issued insurance policy or cover note number.' };
  if (rawIdv !== null && (!Number.isFinite(rawIdv) || rawIdv <= 0)) {
    return { error: 'Enter a valid positive Insured Declared Value (IDV).' };
  }
  if (rawPremium !== null && (!Number.isFinite(rawPremium) || rawPremium <= 0)) {
    return { error: 'Enter a valid positive gross premium amount.' };
  }

  // Optional policy file upload
  let documentId: string | null = null;
  const policyFile = form.get('policy_file');
  if (policyFile instanceof File && policyFile.size > 0) {
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(policyFile.type)) {
      return { error: 'Insurance policy must be a PDF, JPEG, or PNG document.' };
    }
    const secret = process.env.DOCUMENT_VERIFICATION_SECRET;
    if (!secret) return { error: 'Document verification service unconfigured.' };

    try {
      const bytes = new Uint8Array(await policyFile.arrayBuffer());
      const hash = inspectDocument(bytes, policyFile.type);
      const filename = policyFile.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 200) || 'insurance_policy';

      const reserveOp = randomUUID();
      const reserved = await client.rpc('reserve_booking_document', {
        p_operation: reserveOp,
        p_booking: id,
        p_revision: revision,
        p_kind: 'insurance_policy',
        p_filename: filename,
        p_mime: policyFile.type,
        p_size: bytes.length,
        p_sha256: hash,
      });

      if (reserved.error || !reserved.data) {
        return { error: safeError(reserved.error) };
      }

      documentId = reserved.data;
      const uploaded = await client.storage.from('booking-documents').upload(documentId, bytes, {
        contentType: policyFile.type,
        upsert: false,
      });

      if (uploaded.error && !['409', '400'].includes(String(uploaded.error.statusCode))) {
        return { error: 'Policy upload did not complete. Please retry.' };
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
      return { error: err instanceof Error ? err.message : 'Invalid policy document file. Choose a valid PDF or JPEG.' };
    }
  }

  const result = await client.rpc('record_insurance_policy', {
    p_operation: operation,
    p_booking: id,
    p_revision: revision,
    p_policy_number: policyNumber,
    p_company_name: company,
    p_idv: rawIdv ?? undefined,
    p_premium: rawPremium ?? undefined,
    p_document_id: documentId || undefined,
    p_tally_ref: tallyRef || undefined,
    p_complete: complete,
    p_policy_tenure_type: policyTenureType,
    p_coverage_type: coverageType,
    p_margin: rawMargin ?? 0,
    p_pa_cover: paCover || undefined,
  });

  if (result.error) return { error: safeError(result.error) };

  if (complete) {
    await notifyAssignedSoStage({ client, bookingId: id, stage: 'insurance_done' });
  }

  revalidateInsuranceScopes(id);
  return {
    success: complete
      ? 'Insurance policy issued and returned to Back Office.'
      : 'Policy details saved.',
  };
}

export async function recordInsurancePolicy(_: ActionState, form: FormData): Promise<ActionState> {
  return submitInsurancePolicy(form, true);
}

export async function saveInsurancePolicy(_: ActionState, form: FormData): Promise<ActionState> {
  return submitInsurancePolicy(form, false);
}

export async function returnInsuranceToBo(input: {
  bookingId: string;
  operationId: string;
  revision: number;
}): Promise<{ ok: boolean; error?: string; message?: string }> {
  const { client } = await requireStaff();
  const { bookingId, operationId, revision } = input;

  if (!uuid.test(bookingId) || !uuid.test(operationId) || !Number.isSafeInteger(revision)) {
    return { ok: false, error: 'Refresh the file before sending to Back Office.' };
  }

  const result = await client.rpc('return_insurance_to_bo', {
    p_operation: operationId,
    p_booking: bookingId,
    p_revision: revision,
  });

  if (result.error) {
    return { ok: false, error: safeError(result.error) };
  }

  await notifyAssignedSoStage({ client, bookingId, stage: 'insurance_done' });

  revalidateInsuranceScopes(bookingId);
  return { ok: true, message: 'Policy issued and file returned to Back Office.' };
}

export async function saveInsuranceReferenceAction(input: {
  bookingId: string;
  payload: Record<string, unknown>;
  asRole?: string;
}): Promise<{ ok: boolean; error?: string; message?: string }> {
  const { client } = await requireStaff(input.asRole || 'ins');
  if (!uuid.test(input.bookingId)) {
    return { ok: false, error: 'Invalid booking reference.' };
  }

  const res = await client.rpc('save_insurance_reference_stage1', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_payload: input.payload as never,
  });

  if (res.error) {
    return { ok: false, error: safeError(res.error) };
  }

  revalidateInsuranceScopes(input.bookingId);
  return { ok: true, message: 'Customer & registration reference edits saved.' };
}
