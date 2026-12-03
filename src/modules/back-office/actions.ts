'use server';

import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/modules/identity/session';
import type { Json } from '@/lib/database.types';
import { uuid } from '@/lib/errors';
import type { Form20Data } from './form20-types';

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

    return { success: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to save Form 20 data.' };
  }
}
