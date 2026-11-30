'use server';

import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/modules/identity/session';
import { invitationClient } from '@/lib/supabase/admin';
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
    const admin = invitationClient();

    // 1. Fetch current booking data
    const { data: booking, error: fetchErr } = await admin
      .from('bookings')
      .select('id, data, revision')
      .eq('id', bookingId)
      .maybeSingle();

    if (fetchErr || !booking) {
      return { error: 'Booking file not found.' };
    }

    const currentData = (booking.data && typeof booking.data === 'object' && !Array.isArray(booking.data))
      ? booking.data as Record<string, unknown>
      : {};

    const updatedData = {
      ...currentData,
      form20: formData,
    };

    // 2. Persist updated JSON inside bookings table
    const { error: updateErr } = await admin
      .from('bookings')
      .update({
        data: updatedData,
        updated_at: new Date().toISOString(),
      })
      .eq('id', bookingId);

    if (updateErr) {
      return { error: updateErr.message || 'Failed to save Form 20 data.' };
    }

    // 3. Mark form20 prepared in bo_preparations if record exists
    await admin
      .from('bo_preparations')
      .update({
        updated_at: new Date().toISOString(),
      })
      .eq('booking_id', bookingId);

    revalidatePath(`/back-office/${bookingId}`);
    revalidatePath(`/bookings/${bookingId}`);
    revalidatePath('/back-office');

    return { success: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to save Form 20 data.' };
  }
}
