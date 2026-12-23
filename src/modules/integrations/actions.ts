'use server';

import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/modules/identity/session';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';
import { uuid } from '@/lib/errors';

export interface CtdmsOrderPreview {
  id: string;
  order_id: string;
  customer_name: string | null;
  communication_address: string | null;
  contact_person: string | null;
  mobile: string | null;
  email: string | null;
  pin: string | null;
  booking_date: string | null;
  model: string | null;
  suffix: string | null;
  colour: string | null;
  interior_colour: string | null;
  gst_billing: string | null;
  registration_type: string | null;
  customer_code: string | null;
  enquiry_number: string | null;
  tl_name: string | null;
  source: string;
}

export interface StockBlockPreview {
  id: string;
  order_id: string;
  vin_chassis: string | null;
  engine_no: string | null;
  block_ref: string | null;
  match_status: string;
  event_type: string;
}

export interface OrderLookupResult {
  error?: string;
  orderId?: string;
  ctdms?: CtdmsOrderPreview | null;
  stockBlock?: StockBlockPreview | null;
  existingBooking?: { id: string; state: string; customerName: string } | null;
}

function normalizeOrderId(v: string): string {
  return v.trim().replace(/\s+/g, '').toUpperCase();
}

export async function lookupOrderIntake(input: {
  branchId: string;
  orderId: string;
  asRole?: string;
}): Promise<OrderLookupResult> {
  const session = await requireStaff(input.asRole || 'so');
  const membership = session.memberships.find(
    (m) => m.branch_id === input.branchId && ['SO', 'TL', 'SM', 'BO', 'Admin'].includes(m.role),
  );
  if (!membership) {
    return { error: 'Branch staff permission required.' };
  }

  const rawOrder = input.orderId.trim();
  const norm = normalizeOrderId(rawOrder);
  if (!norm) {
    return { error: 'Enter an Order ID to look up.' };
  }

  const [ctdmsRes, stockRes, bookingsRes] = await Promise.all([
    session.client
      .from('ctdms_orders')
      .select(
        'id,order_id,customer_name,communication_address,contact_person,mobile,email,pin,booking_date,model,suffix,colour,interior_colour,gst_billing,registration_type,customer_code,enquiry_number,tl_name,source',
      )
      .eq('branch_id', input.branchId)
      .eq('norm_order_id', norm)
      .maybeSingle(),
    session.client
      .from('stock_block_events')
      .select('id,order_id,vin_chassis,engine_no,block_ref,match_status,event_type,created_at')
      .eq('branch_id', input.branchId)
      .ilike('order_id', `%${rawOrder}%`)
      .order('created_at', { ascending: false })
      .limit(10),
    session.client
      .from('bookings')
      .select('id,state,data')
      .eq('branch_id', input.branchId)
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
      .limit(200),
  ]);

  const matchedStock =
    (stockRes.data || []).find(
      (ev) =>
        normalizeOrderId(ev.order_id) === norm &&
        ev.event_type !== 'released' &&
        Boolean(ev.vin_chassis),
    ) || null;

  const existingRow = (bookingsRes.data || []).find((b) => {
    const d = b.data as Record<string, unknown> | null;
    const bn = typeof d?.booking_number === 'string' ? d.booking_number : '';
    return normalizeOrderId(bn) === norm;
  });

  return {
    orderId: ctdmsRes.data?.order_id || matchedStock?.order_id || rawOrder,
    ctdms: ctdmsRes.data || null,
    stockBlock: matchedStock
      ? {
          id: matchedStock.id,
          order_id: matchedStock.order_id,
          vin_chassis: matchedStock.vin_chassis,
          engine_no: matchedStock.engine_no,
          block_ref: matchedStock.block_ref,
          match_status: matchedStock.match_status,
          event_type: matchedStock.event_type,
        }
      : null,
    existingBooking: existingRow
      ? {
          id: existingRow.id,
          state: existingRow.state,
          customerName:
            String((existingRow.data as Record<string, unknown>)?.customer_name || 'Customer File'),
        }
      : null,
  };
}

export async function syncCtdmsOrderAction(input: {
  branchId: string;
  orderId: string;
  customerName?: string;
  communicationAddress?: string;
  contactPerson?: string;
  pin?: string;
  bookingDate?: string;
  model?: string;
  suffix?: string;
  colour?: string;
  interiorColour?: string;
  gstBilling?: string;
  registrationType?: string;
  customerCode?: string;
  enquiryNumber?: string;
  tlName?: string;
  asRole?: string;
}): Promise<{ success?: boolean; id?: string; error?: string; message?: string }> {
  const session = await requireStaff(input.asRole || 'so');
  const membership = session.memberships.find(
    (m) => m.branch_id === input.branchId && ['SO', 'TL', 'SM', 'BO', 'Admin'].includes(m.role),
  );
  if (!membership || !uuid.test(input.branchId)) {
    return { error: 'Permission denied for this branch.' };
  }
  if (!input.orderId.trim()) {
    return { error: 'Order ID is required.' };
  }

  const bookingDate =
    input.bookingDate && /^\d{4}-\d{2}-\d{2}$/.test(input.bookingDate.trim())
      ? input.bookingDate.trim()
      : undefined;

  const { data, error } = await session.client.rpc('upsert_ctdms_order', {
    p_branch: input.branchId,
    p_order_id: input.orderId.trim(),
    p_customer_name: input.customerName?.trim() || undefined,
    p_communication_address: input.communicationAddress?.trim() || undefined,
    p_contact_person: input.contactPerson?.trim() || input.customerName?.trim() || undefined,
    p_pin: input.pin?.trim() || undefined,
    p_booking_date: bookingDate,
    p_model: input.model?.trim() || undefined,
    p_suffix: input.suffix?.trim() || undefined,
    p_colour: input.colour?.trim() || undefined,
    p_interior_colour: input.interiorColour?.trim() || undefined,
    p_gst_billing: input.gstBilling?.trim() || undefined,
    p_registration_type: input.registrationType?.trim() || undefined,
    p_customer_code: input.customerCode?.trim() || undefined,
    p_enquiry_number: input.enquiryNumber?.trim() || undefined,
    p_tl_name: input.tlName?.trim() || undefined,
  });

  if (error) {
    return { error: error.message || 'Failed to sync CTDMS order.' };
  }

  invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.suggestions);
  revalidatePath('/bookings/new');
  revalidatePath('/bookings');

  return {
    success: true,
    id: data || undefined,
    message: `CTDMS Order ${input.orderId.trim()} synced and ready for intake.`,
  };
}
