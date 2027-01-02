'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/modules/identity/session';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';
import { safeError, uuid } from '@/lib/errors';

export interface PdiActionResult {
  success?: boolean;
  message?: string;
  error?: string;
}

export async function recordPdiInspectionAction(input: {
  bookingId: string;
  revision: number;
  status: 'passed' | 'rework' | 'failed';
  inspector: string;
  notes?: string;
  likelyDeliveryDate?: string;
  asRole?: string;
}): Promise<PdiActionResult> {
  const session = await requireStaff(input.asRole || 'pdi');
  const pdiRole = session.memberships.find(m => ['PDI', 'BO', 'Admin'].includes(m.role));
  if (!pdiRole) {
    return { error: 'Permission denied: PDI or Back Office role required.' };
  }
  if (!uuid.test(input.bookingId) || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    return { error: 'Refresh the file before saving PDI inspection.' };
  }
  if (!['passed', 'rework', 'failed'].includes(input.status)) {
    return { error: 'Choose a valid PDI status.' };
  }
  const inspector = input.inspector.trim();
  if (!inspector) {
    return { error: 'Enter Inspector Name & Stockyard.' };
  }
  const delDate = (input.likelyDeliveryDate || '').trim();
  if (delDate && !/^\d{4}-\d{2}-\d{2}$/.test(delDate)) {
    return { error: 'Select a valid Likely Delivery Date.' };
  }

  const { error } = await session.client.rpc('record_pdi_inspection', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_revision: input.revision,
    p_status: input.status,
    p_inspector: inspector,
    p_notes: input.notes?.trim() || '',
    p_likely_delivery_date: delDate || undefined,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('stale_revision')) {
      return { error: 'This booking file was updated elsewhere. Refresh and try again.' };
    }
    if (msg.includes('pdi_not_dispatched')) {
      return { error: 'Back Office must finalise Stage 1 and dispatch this file to PDI first.' };
    }
    return { error: safeError(error) };
  }

  revalidatePath('/pdi');
  revalidatePath(`/pdi/${input.bookingId}`);
  revalidatePath('/back-office');
  revalidatePath(`/back-office/${input.bookingId}`);
  revalidatePath(`/bookings/${input.bookingId}`);
  revalidatePath(`/insurance/${input.bookingId}`);
  revalidatePath('/team-leader');
  revalidatePath(`/team-leader/${input.bookingId}`);
  revalidatePath('/sales-manager');
  revalidatePath(`/sales-manager/${input.bookingId}`);
  revalidatePath('/accounts');
  revalidatePath(`/accounts/${input.bookingId}`);
  invalidateTags(
    CACHE_TAGS.queues.pdi,
    CACHE_TAGS.queues.backOffice,
    CACHE_TAGS.queues.bookings,
    CACHE_TAGS.queues.insurance,
    CACHE_TAGS.queues.salesManager,
    CACHE_TAGS.queues.accounts,
  );

  return {
    success: true,
    message:
      input.status === 'passed'
        ? 'PDI inspection marked Passed. Confirm below to send to Accounts for clearance.'
        : 'PDI status and delivery readiness updated.',
  };
}

export async function sendPdiToAccountsAction(input: {
  bookingId: string;
  revision: number;
  asRole?: string;
}): Promise<PdiActionResult> {
  const session = await requireStaff(input.asRole || 'pdi');
  const pdiRole = session.memberships.find(m => ['PDI', 'BO', 'Admin'].includes(m.role));
  if (!pdiRole) {
    return { error: 'Permission denied: PDI or Back Office role required.' };
  }
  if (!uuid.test(input.bookingId) || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    return { error: 'Refresh the file before sending PDI clearance to Accounts.' };
  }

  const { error } = await session.client.rpc('send_pdi_to_accounts', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_revision: input.revision,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('stale_revision')) {
      return { error: 'This booking file was updated elsewhere. Refresh and try again.' };
    }
    if (msg.includes('pdi_pass_required_before_accounts_send')) {
      return { error: 'Save PDI Inspection outcome as Passed before sending to Accounts.' };
    }
    return { error: safeError(error) };
  }

  revalidatePath('/pdi');
  revalidatePath(`/pdi/${input.bookingId}`);
  revalidatePath('/accounts');
  revalidatePath(`/accounts/${input.bookingId}`);
  revalidatePath('/back-office');
  revalidatePath(`/back-office/${input.bookingId}`);
  revalidatePath('/sales-manager');
  revalidatePath('/bookings');
  revalidatePath(`/bookings/${input.bookingId}`);
  invalidateTags(
    CACHE_TAGS.queues.pdi,
    CACHE_TAGS.queues.accounts,
    CACHE_TAGS.queues.backOffice,
    CACHE_TAGS.queues.salesManager,
    CACHE_TAGS.queues.bookings,
  );
  return {
    success: true,
    message: 'PDI confirmed complete and sent to Accounts for final clearance.',
  };
}
