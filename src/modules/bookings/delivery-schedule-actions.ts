'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/modules/identity/session';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';
import { safeError, uuid } from '@/lib/errors';
import { notifyPdiAndAccessoriesTomorrowDelivery } from '@/modules/notifications/department-whatsapp';

export interface UpdateDeliveryScheduleResult {
  success?: boolean;
  message?: string;
  error?: string;
  isTomorrow?: boolean;
  revision?: number;
}

export async function updateDeliveryScheduleAction(input: {
  bookingId: string;
  revision: number;
  deliveryDate: string;
  deliveryTime?: string;
  reason?: string;
  asRole?: string;
}): Promise<UpdateDeliveryScheduleResult> {
  const session = await requireStaff(input.asRole || 'so');
  const allowedRole = session.memberships.find(m => ['SO', 'TL', 'SM', 'Admin'].includes(m.role));
  if (!allowedRole) {
    return { error: 'Permission denied: Sales Officer / Team Leader / SM role required.' };
  }

  if (!uuid.test(input.bookingId) || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    return { error: 'Refresh the file before updating the delivery date.' };
  }

  const cleanDate = (input.deliveryDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return { error: 'Select a valid delivery date (YYYY-MM-DD).' };
  }

  const cleanTime = (input.deliveryTime || '').trim().slice(0, 32);
  const cleanReason = (input.reason || '').trim().slice(0, 300);

  const rpcRes = await session.client.rpc('update_so_delivery_schedule', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_revision: input.revision,
    p_delivery_date: cleanDate,
    p_delivery_time: cleanTime || undefined,
    p_reason: cleanReason || undefined,
  });

  if (rpcRes.error || !rpcRes.data || typeof rpcRes.data !== 'object') {
    const msg = rpcRes.error?.message || '';
    if (msg.includes('stale_revision')) {
      return { error: 'This booking file was updated elsewhere. Refresh and try again.' };
    }
    return { error: rpcRes.error ? safeError(rpcRes.error) : 'Could not update delivery date.' };
  }

  const payload = rpcRes.data as {
    booking_id: string;
    revision: number;
    alert_id: string | null;
    new_date: string;
    delivery_time: string;
    is_tomorrow: boolean;
  };

  let whatsappNote = '';
  if (payload.is_tomorrow) {
    const waSummary = await notifyPdiAndAccessoriesTomorrowDelivery({
      client: session.client,
      bookingId: input.bookingId,
      alertId: payload.alert_id,
      deliveryDateYmd: payload.new_date,
      deliveryTime: payload.delivery_time || cleanTime || null,
    });
    if (waSummary.sent > 0) {
      whatsappNote = ` DoubleTick WhatsApp sent to ${waSummary.sent} PDI/Accessories contact(s).`;
    } else if (waSummary.simulated > 0) {
      whatsappNote = ` DoubleTick WhatsApp queued/logged for ${waSummary.simulated} PDI/Accessories contact(s).`;
    } else if (waSummary.totalRecipients > 0) {
      whatsappNote = ' PDI & Accessories WhatsApp alert prepared (save team WhatsApp numbers in Staff Access to send live).';
    }
  }

  const allPaths = [
    '/bookings',
    `/bookings/${input.bookingId}`,
    `/bookings/${input.bookingId}/print-gate-pass`,
    '/team-leader',
    `/team-leader/${input.bookingId}`,
    '/sales-manager',
    `/sales-manager/${input.bookingId}`,
    '/back-office',
    `/back-office/${input.bookingId}`,
    '/pdi',
    `/pdi/${input.bookingId}`,
    '/accessories',
    `/accessories/${input.bookingId}`,
    '/accounts',
    `/accounts/${input.bookingId}`,
    '/insurance',
    `/insurance/${input.bookingId}`,
    '/finance',
    `/finance/${input.bookingId}`,
    '/cashier',
    '/security',
    `/security/${input.bookingId}`,
  ];
  for (const p of allPaths) revalidatePath(p);

  invalidateTags(
    CACHE_TAGS.queues.bookings,
    CACHE_TAGS.queues.salesManager,
    CACHE_TAGS.queues.backOffice,
    CACHE_TAGS.queues.pdi,
    CACHE_TAGS.queues.accessories,
    CACHE_TAGS.queues.accounts,
    CACHE_TAGS.queues.insurance,
    CACHE_TAGS.queues.finance,
    CACHE_TAGS.queues.cashier,
    CACHE_TAGS.queues.security,
  );

  return {
    success: true,
    isTomorrow: Boolean(payload.is_tomorrow),
    revision: payload.revision,
    message: `Delivery schedule confirmed (${cleanDate}${cleanTime ? ` at ${cleanTime}` : ''}). All departments notified.${whatsappNote}`,
  };
}
