'use server';

import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/modules/identity/actions';
import { requireStaff } from '@/modules/identity/session';
import { textField, uuid } from '@/lib/errors';
import { notifyAssignedSoStage } from './so-whatsapp';
import type { SoWhatsappStage } from './templates';

const ALLOWED_STAGES: ReadonlySet<SoWhatsappStage> = new Set([
  'insurance_done',
  'temp_reg_completed',
  'perm_waiting_plate',
]);

export async function retrySoWhatsappAction(_: ActionState, form: FormData): Promise<ActionState> {
  const asRole = textField(form, 'as_role', 32) || undefined;
  const { client } = await requireStaff(asRole);
  const bookingId = String(form.get('booking') || '');
  const stage = textField(form, 'stage', 40) as SoWhatsappStage;

  if (!uuid.test(bookingId) || !ALLOWED_STAGES.has(stage)) {
    return { error: 'Invalid SO WhatsApp notification request.' };
  }

  const res = await notifyAssignedSoStage({
    client,
    bookingId,
    stage,
    allowRetry: true,
  });

  revalidatePath(`/bookings/${bookingId}`);
  if (!res.ok) {
    return { error: res.error || 'Could not dispatch SO WhatsApp notification.' };
  }
  if (res.status === 'skipped_no_phone') {
    return { error: 'Add a WhatsApp number for the assigned SO in Staff Access before sending.' };
  }
  if (res.status === 'failed') {
    return { error: 'DoubleTick delivery failed. Check provider configuration and retry.' };
  }
  if (res.status === 'simulated') {
    return { success: 'Simulated DoubleTick WhatsApp logged (set DOUBLETICK_API_KEY & sender to send live).' };
  }
  return { success: 'DoubleTick WhatsApp sent to assigned SO.' };
}
