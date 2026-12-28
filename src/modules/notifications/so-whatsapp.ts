import 'server-only';
import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { sendDoubleTickTemplateMessage } from '@/lib/doubletick';
import { bookingData } from '@/modules/bookings/fields';
import { buildSoWhatsappTemplate, type SoWhatsappStage } from './templates';

interface PrepareNotificationResponse {
  notification_id: string;
  should_send: boolean;
  status: string;
  recipient_phone: string | null;
  so_id: string;
  so_name: string;
}

/**
 * Sends a non-blocking, idempotent WhatsApp notification via DoubleTick strictly to the
 * booking's assigned Sales Officer (`bookings.so_id`). Never throws or rolls back workflow state.
 */
export async function notifyAssignedSoStage(params: {
  client: SupabaseClient<Database>;
  bookingId: string;
  stage: SoWhatsappStage;
  allowRetry?: boolean;
}): Promise<{ ok: boolean; status?: string; error?: string }> {
  const { client, bookingId, stage, allowRetry = false } = params;

  try {
    const { data: bookingRow, error: bookingErr } = await client
      .from('bookings')
      .select(`
        id, so_id, so_name, data,
        insurance_policies ( insurance_channel, company_name, policy_number, external_reason ),
        bo_preparations ( vahan_app_no ),
        accounts_records ( road_tax_receipt_no, road_tax_amount )
      `)
      .eq('id', bookingId)
      .maybeSingle();

    if (bookingErr || !bookingRow) {
      return { ok: false, error: 'Booking unavailable for SO notification.' };
    }

    const parsed = bookingData(bookingRow.data);
    const ins = Array.isArray(bookingRow.insurance_policies)
      ? bookingRow.insurance_policies[0]
      : bookingRow.insurance_policies;
    const prep = Array.isArray(bookingRow.bo_preparations)
      ? bookingRow.bo_preparations[0]
      : bookingRow.bo_preparations;
    const acc = Array.isArray(bookingRow.accounts_records)
      ? bookingRow.accounts_records[0]
      : bookingRow.accounts_records;

    const vehicleLabel = [parsed.model, parsed.suffix_1].filter(Boolean).join(' ') || 'Toyota Vehicle';
    const orderId = parsed.booking_number || bookingRow.id.slice(0, 8);
    const customerName = parsed.customer_name || 'Customer';

    let insuranceSummary = 'Insurance Completed';
    if (ins?.insurance_channel === 'external') {
      insuranceSummary = ins.company_name
        ? `External Insurance (${ins.company_name})`
        : 'External Insurance';
    } else if (ins?.policy_number || ins?.company_name) {
      insuranceSummary = [ins.company_name, ins.policy_number ? `#${ins.policy_number}` : '']
        .filter(Boolean)
        .join(' ');
    }

    const built = buildSoWhatsappTemplate({
      stage,
      soName: bookingRow.so_name || 'Sales Officer',
      customerName,
      orderId,
      vehicleLabel,
      insuranceSummary,
      vahanAppNo: prep?.vahan_app_no || undefined,
      roadTaxRef: acc?.road_tax_receipt_no || undefined,
      roadTaxAmount: acc?.road_tax_amount ?? null,
    });

    const prepRes = await client.rpc('prepare_so_whatsapp_notification', {
      p_booking: bookingId,
      p_stage: built.stage,
      p_template_name: built.templateName,
      p_placeholders: built.placeholders,
      p_message_preview: built.messagePreview,
      p_allow_retry: allowRetry,
    });

    if (prepRes.error || !prepRes.data) {
      return { ok: false, error: prepRes.error?.message || 'Notification prepare failed.' };
    }

    const prepared = prepRes.data as unknown as PrepareNotificationResponse;
    if (!prepared.should_send) {
      return { ok: true, status: prepared.status };
    }

    if (!prepared.recipient_phone) {
      await client.rpc('record_so_whatsapp_result', {
        p_notification_id: prepared.notification_id,
        p_status: 'skipped_no_phone',
        p_error_message: `No WhatsApp number saved for ${prepared.so_name || 'assigned SO'}.`,
      });
      revalidatePath(`/bookings/${bookingId}`);
      return { ok: true, status: 'skipped_no_phone' };
    }

    const sent = await sendDoubleTickTemplateMessage({
      messageId: prepared.notification_id,
      to: prepared.recipient_phone,
      templateName: built.templateName,
      language: built.language,
      placeholders: built.placeholders,
    });

    if (sent.mode === 'sent') {
      await client.rpc('record_so_whatsapp_result', {
        p_notification_id: prepared.notification_id,
        p_status: 'sent',
        p_provider_message_id: sent.providerMessageId,
      });
    } else if (sent.mode === 'simulated') {
      await client.rpc('record_so_whatsapp_result', {
        p_notification_id: prepared.notification_id,
        p_status: 'simulated',
        p_error_message: sent.reason,
      });
    } else {
      await client.rpc('record_so_whatsapp_result', {
        p_notification_id: prepared.notification_id,
        p_status: 'failed',
        p_error_message: sent.error,
      });
    }

    revalidatePath(`/bookings/${bookingId}`);
    return { ok: true, status: sent.mode };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'SO WhatsApp notification error.',
    };
  }
}
