'use server';

import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/modules/identity/session';
import type { Json } from '@/lib/database.types';
import { uuid } from '@/lib/errors';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';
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
  invalidateTags(CACHE_TAGS.queues.backOffice, CACHE_TAGS.queues.insurance, CACHE_TAGS.queues.accounts);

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
    invalidateTags(CACHE_TAGS.queues.backOffice, CACHE_TAGS.queues.insurance, CACHE_TAGS.queues.accounts);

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
