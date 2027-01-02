import 'server-only';
import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { sendDoubleTickTemplateMessage } from '@/lib/doubletick';
import { bookingData } from '@/modules/bookings/fields';
import { formatShortDeliveryDate } from '@/modules/bookings/delivery-schedule';
import type { RegistrationStage1Data } from '@/modules/bookings/registration';
import {
  buildDepartmentTomorrowWhatsappTemplate,
  type DepartmentTomorrowRole,
} from './templates';

interface PreparedDeptRecipient {
  notification_id: string;
  target_role: DepartmentTomorrowRole;
  recipient_staff_id: string;
  recipient_name: string;
  recipient_phone: string | null;
}

export interface DeptTomorrowNotifySummary {
  totalRecipients: number;
  sent: number;
  simulated: number;
  skippedNoPhone: number;
  failed: number;
  recipients: Array<{
    role: DepartmentTomorrowRole;
    name: string;
    status: 'sent' | 'simulated' | 'skipped_no_phone' | 'failed';
  }>;
}

/**
 * Dispatches clean DoubleTick WhatsApp alerts to active PDI and Accessories branch team members
 * whenever SO schedules or updates a booking's delivery date to Tomorrow (IST).
 */
export async function notifyPdiAndAccessoriesTomorrowDelivery(params: {
  client: SupabaseClient<Database>;
  bookingId: string;
  alertId?: string | null;
  deliveryDateYmd: string;
  deliveryTime?: string | null;
}): Promise<DeptTomorrowNotifySummary> {
  const empty: DeptTomorrowNotifySummary = {
    totalRecipients: 0,
    sent: 0,
    simulated: 0,
    skippedNoPhone: 0,
    failed: 0,
    recipients: [],
  };

  try {
    const { client, bookingId, alertId, deliveryDateYmd, deliveryTime } = params;
    const { data: bookingRow, error: bookingErr } = await client
      .from('bookings')
      .select(`
        id, so_name, data,
        sales_submissions ( allocation_ref, registration_stage1_data ),
        bo_preparations ( pdi_status, rto_registration_no, reg_completion_mode ),
        accessories_records ( bill_number, total_bill_amount, stock_status )
      `)
      .eq('id', bookingId)
      .maybeSingle();

    if (bookingErr || !bookingRow) return empty;

    const prepRes = await client.rpc('prepare_department_whatsapp_notifications', {
      p_booking: bookingId,
      p_alert_id: alertId || undefined,
      p_delivery_date: deliveryDateYmd,
      p_delivery_time: deliveryTime || undefined,
    });

    if (prepRes.error || !Array.isArray(prepRes.data)) {
      return empty;
    }

    const recipients = prepRes.data as unknown as PreparedDeptRecipient[];
    if (recipients.length === 0) return empty;

    const parsed = bookingData(bookingRow.data);
    const sub = Array.isArray(bookingRow.sales_submissions)
      ? bookingRow.sales_submissions[0]
      : bookingRow.sales_submissions;
    const prep = Array.isArray(bookingRow.bo_preparations)
      ? bookingRow.bo_preparations[0]
      : bookingRow.bo_preparations;
    const acc = Array.isArray(bookingRow.accessories_records)
      ? bookingRow.accessories_records[0]
      : bookingRow.accessories_records;
    const s1 = (sub?.registration_stage1_data || null) as Partial<RegistrationStage1Data> | null;

    const customerName = s1?.customer_name || parsed.customer_name || 'Customer';
    const customerMobile = s1?.mobile_aadhaar || parsed.mobile || s1?.mobile_fastag || '';
    const orderId = parsed.booking_number || bookingRow.id.slice(0, 8);
    const vehicleLabel = [
      s1?.model || parsed.model,
      s1?.suffix || parsed.suffix_1,
      s1?.colour || parsed.colour_1 ? `(${s1?.colour || parsed.colour_1})` : '',
    ]
      .filter(Boolean)
      .join(' ') || 'Toyota Vehicle';
    const vin = sub?.allocation_ref || '';
    const regDisplay =
      prep?.rto_registration_no ||
      (prep?.reg_completion_mode === 'temporary' ? 'Temp Reg Done' : 'Registration In-Process');
    const dateLabel = formatShortDeliveryDate(deliveryDateYmd) || deliveryDateYmd;

    const summary: DeptTomorrowNotifySummary = {
      totalRecipients: recipients.length,
      sent: 0,
      simulated: 0,
      skippedNoPhone: 0,
      failed: 0,
      recipients: [],
    };

    for (const r of recipients) {
      const extraSummary =
        r.target_role === 'PDI'
          ? `PDI status: ${prep?.pdi_status || 'pending'}`
          : acc?.bill_number
          ? `Bill ${acc.bill_number} · ₹${Number(acc.total_bill_amount || 0).toLocaleString('en-IN')}`
          : `Stock: ${acc?.stock_status || 'pending'}`;

      const built = buildDepartmentTomorrowWhatsappTemplate({
        targetRole: r.target_role,
        recipientName: r.recipient_name,
        deliveryDateLabel: dateLabel,
        deliveryTime: deliveryTime || undefined,
        customerName,
        customerMobile,
        orderId,
        vehicleLabel,
        vin,
        regDisplay,
        soName: bookingRow.so_name || 'Sales Officer',
        extraSummary,
      });

      if (!r.recipient_phone) {
        await client.rpc('record_department_whatsapp_result', {
          p_notification_id: r.notification_id,
          p_template_name: built.templateName,
          p_placeholders: built.placeholders,
          p_message_preview: built.messagePreview,
          p_status: 'skipped_no_phone',
          p_error_message: `No WhatsApp number saved for ${r.recipient_name} (${r.target_role}).`,
        });
        summary.skippedNoPhone += 1;
        summary.recipients.push({
          role: r.target_role,
          name: r.recipient_name,
          status: 'skipped_no_phone',
        });
        continue;
      }

      const res = await sendDoubleTickTemplateMessage({
        messageId: r.notification_id,
        to: r.recipient_phone,
        templateName: built.templateName,
        language: built.language,
        placeholders: built.placeholders,
      });

      if (res.mode === 'sent') {
        await client.rpc('record_department_whatsapp_result', {
          p_notification_id: r.notification_id,
          p_template_name: built.templateName,
          p_placeholders: built.placeholders,
          p_message_preview: built.messagePreview,
          p_status: 'sent',
          p_provider_message_id: res.providerMessageId,
        });
        summary.sent += 1;
        summary.recipients.push({ role: r.target_role, name: r.recipient_name, status: 'sent' });
      } else if (res.mode === 'simulated') {
        await client.rpc('record_department_whatsapp_result', {
          p_notification_id: r.notification_id,
          p_template_name: built.templateName,
          p_placeholders: built.placeholders,
          p_message_preview: built.messagePreview,
          p_status: 'simulated',
          p_error_message: res.reason,
        });
        summary.simulated += 1;
        summary.recipients.push({ role: r.target_role, name: r.recipient_name, status: 'simulated' });
      } else {
        await client.rpc('record_department_whatsapp_result', {
          p_notification_id: r.notification_id,
          p_template_name: built.templateName,
          p_placeholders: built.placeholders,
          p_message_preview: built.messagePreview,
          p_status: 'failed',
          p_error_message: res.error,
        });
        summary.failed += 1;
        summary.recipients.push({ role: r.target_role, name: r.recipient_name, status: 'failed' });
      }
    }

    revalidatePath('/pdi');
    revalidatePath(`/pdi/${bookingId}`);
    revalidatePath('/accessories');
    revalidatePath(`/accessories/${bookingId}`);
    revalidatePath(`/bookings/${bookingId}`);
    return summary;
  } catch {
    return empty;
  }
}
