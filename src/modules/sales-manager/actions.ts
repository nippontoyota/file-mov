'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/modules/identity/session';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';
import { uuid } from '@/lib/errors';
import type { Json } from '@/lib/database.types';
import {
  computeInvoiceAmounts,
  normalizeInvoiceTreatment,
  type DiscountInvoiceTreatment,
  type DiscountLineItem,
} from '@/modules/bookings/discounts';

export interface SmActionResult {
  success?: boolean;
  message?: string;
  error?: string;
  bookingId?: string;
  matchStatus?: string;
  state?: string;
}

function revalidateSalesPaths(bookingId?: string | null) {
  revalidatePath('/sales-manager');
  revalidatePath('/team-leader');
  revalidatePath('/bookings');
  revalidatePath('/back-office');
  revalidatePath('/accounts');
  revalidatePath('/finance');
  if (bookingId) {
    revalidatePath(`/sales-manager/${bookingId}`);
    revalidatePath(`/team-leader/${bookingId}`);
    revalidatePath(`/bookings/${bookingId}`);
    revalidatePath(`/back-office/${bookingId}`);
    revalidatePath(`/accounts/${bookingId}`);
    revalidatePath(`/finance/${bookingId}`);
  }
  invalidateTags(
    CACHE_TAGS.queues.salesManager,
    CACHE_TAGS.queues.bookings,
    CACHE_TAGS.queues.backOffice,
    CACHE_TAGS.queues.accounts,
    CACHE_TAGS.queues.finance,
  );
}

export async function verifyDiscountSM(input: {
  bookingId: string;
  revision: number;
  approvedDiscount: number;
  existingCustomer: boolean;
  remarks?: string;
  tkmShare?: number;
  nipponShare?: number;
  invoiceTreatment?: DiscountInvoiceTreatment;
  invoiceDeduction?: number;
  discountItems?: DiscountLineItem[];
  asRole?: string;
}): Promise<SmActionResult> {
  const session = await requireStaff(input.asRole || 'sm');
  const smRole = session.memberships.find(m => ['SM', 'Admin'].includes(m.role));
  if (!smRole) {
    return { error: 'Permission denied: Sales Manager role required.' };
  }
  if (!uuid.test(input.bookingId) || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    return { error: 'Refresh the file before verifying the discount.' };
  }
  const discount = Number(input.approvedDiscount);
  if (!Number.isFinite(discount) || discount < 0) {
    return { error: 'Approved discount must be 0 or greater.' };
  }

  const tkmShare = input.tkmShare !== undefined ? Number(input.tkmShare) : 0;
  const nipponShare = input.nipponShare !== undefined ? Number(input.nipponShare) : discount;
  if (!Number.isFinite(tkmShare) || !Number.isFinite(nipponShare) || tkmShare < 0 || nipponShare < 0) {
    return { error: 'TKM Share and Nippon Share must be 0 or greater.' };
  }
  if (Math.abs((tkmShare + nipponShare) - discount) > 0.01) {
    return { error: 'TKM Share + Nippon Share must equal the Total Approved Discount.' };
  }

  const treatment = normalizeInvoiceTreatment(input.invoiceTreatment);
  const { invoiceDeduction } = computeInvoiceAmounts(
    discount,
    treatment,
    input.invoiceDeduction,
  );
  if (treatment === 'partial' && (discount <= 0 || invoiceDeduction <= 0 || invoiceDeduction >= discount)) {
    return { error: 'For Partial Invoice Reduction, enter an invoice deduction strictly between Rs. 1 and Total Discount.' };
  }

  const { data, error } = await session.client.rpc('verify_discount_sm', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_revision: input.revision,
    p_approved_discount: discount,
    p_existing_customer: input.existingCustomer,
    p_remarks: input.remarks?.trim() || undefined,
    p_tkm_share: tkmShare,
    p_nippon_share: nipponShare,
    p_invoice_treatment: treatment,
    p_invoice_deduction: invoiceDeduction,
    p_discount_items: input.discountItems ? (input.discountItems as unknown as Json) : undefined,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('stale_revision')) {
      return { error: 'This booking file was updated elsewhere. Refresh and try again.' };
    }
    if (msg.includes('tl_approval_required')) {
      return { error: 'Team Leader approval is required before Sales Manager verification.' };
    }
    if (msg.includes('discount_split_mismatch')) {
      return { error: 'TKM Share + Nippon Share must equal the Total Approved Discount.' };
    }
    if (msg.includes('invalid_partial_deduction')) {
      return { error: 'Partial invoice deduction must be strictly between Rs. 1 and Total Discount.' };
    }
    return { error: msg || 'Failed to verify discount.' };
  }

  revalidateSalesPaths(data || input.bookingId);
  return {
    success: true,
    bookingId: data || input.bookingId,
    message: 'Discount split & invoice treatment approved and forwarded to Back Office.',
  };
}

export async function returnBookingSM(input: {
  bookingId: string;
  revision: number;
  reason: string;
  asRole?: string;
}): Promise<SmActionResult> {
  const session = await requireStaff(input.asRole || 'sm');
  const smRole = session.memberships.find(m => ['SM', 'Admin'].includes(m.role));
  if (!smRole) {
    return { error: 'Permission denied: Sales Manager role required.' };
  }
  if (!uuid.test(input.bookingId) || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    return { error: 'Refresh the file before returning it.' };
  }
  if (!input.reason || input.reason.trim().length < 3) {
    return { error: 'Enter a clear reason for returning the discount/deal.' };
  }

  const { data, error } = await session.client.rpc('return_booking_sm', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_revision: input.revision,
    p_reason: input.reason.trim(),
  });

  if (error) {
    return { error: error.message || 'Failed to return booking for discount revision.' };
  }

  revalidateSalesPaths(data || input.bookingId);
  return {
    success: true,
    bookingId: data || input.bookingId,
    message: 'File returned to Sales Officer / TL for discount revision.',
  };
}

export async function syncStockBlockByOrder(input: {
  branchId: string;
  orderId: string;
  vin: string;
  engineNo?: string;
  model?: string;
  suffix?: string;
  colour?: string;
  blockRef?: string;
  eventType?: 'blocked' | 'reallotted' | 'released';
  asRole?: string;
}): Promise<SmActionResult> {
  const session = await requireStaff(input.asRole || 'sm');
  const allowed = session.memberships.find(m => ['SM', 'BO', 'Admin'].includes(m.role));
  if (!allowed) {
    return { error: 'Permission denied: SM or Back Office role required.' };
  }
  if (!uuid.test(input.branchId) || !input.orderId.trim()) {
    return { error: 'Branch and Order ID are required.' };
  }
  if ((input.eventType || 'blocked') !== 'released' && !input.vin.trim()) {
    return { error: 'VIN / Chassis number is required when blocking stock.' };
  }

  const { data, error } = await session.client.rpc('sync_stock_block_by_order', {
    p_operation: randomUUID(),
    p_branch: input.branchId,
    p_order_id: input.orderId.trim(),
    p_vin: input.vin.trim(),
    p_engine_no: input.engineNo?.trim() || undefined,
    p_model: input.model?.trim() || undefined,
    p_suffix: input.suffix?.trim() || undefined,
    p_colour: input.colour?.trim() || undefined,
    p_block_ref: input.blockRef?.trim() || undefined,
    p_event_type: input.eventType || 'blocked',
  });

  if (error) {
    return { error: error.message || 'Failed to match stock block by Order ID.' };
  }

  const result = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  const matchStatus = typeof result.match_status === 'string' ? result.match_status : 'matched';
  const bookingId = typeof result.booking_id === 'string' ? result.booking_id : undefined;

  revalidateSalesPaths(bookingId);

  if (matchStatus === 'unmatched_order_id') {
    return {
      success: true,
      matchStatus,
      message: `No active booking found matching Order ID "${input.orderId.trim()}". Logged to Unmatched Queue for re-linking.`,
    };
  }
  if (matchStatus === 'ambiguous_order_id') {
    return {
      success: true,
      matchStatus,
      message: `Multiple bookings found for Order ID "${input.orderId.trim()}". Logged to Sync Queue for manual assignment.`,
    };
  }
  return {
    success: true,
    matchStatus,
    bookingId,
    state: typeof result.state === 'string' ? result.state : undefined,
    message: `Stock block matched Order ID "${input.orderId.trim()}" and reflected on customer file.`,
  };
}

export async function rematchStockBlockEvent(input: {
  eventId: string;
  bookingId: string;
  asRole?: string;
}): Promise<SmActionResult> {
  const session = await requireStaff(input.asRole || 'sm');
  const allowed = session.memberships.find(m => ['SM', 'BO', 'Admin'].includes(m.role));
  if (!allowed) {
    return { error: 'Permission denied: SM or Back Office role required.' };
  }
  if (!uuid.test(input.eventId) || !uuid.test(input.bookingId)) {
    return { error: 'Select a valid stock block event and target booking.' };
  }

  const { data, error } = await session.client.rpc('rematch_stock_block_event', {
    p_operation: randomUUID(),
    p_event_id: input.eventId,
    p_booking: input.bookingId,
  });

  if (error) {
    return { error: error.message || 'Failed to match stock block event to booking.' };
  }

  revalidateSalesPaths(input.bookingId);
  const result = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  return {
    success: true,
    bookingId: input.bookingId,
    state: typeof result.state === 'string' ? result.state : undefined,
    message: 'Stock block linked and VIN/Chassis updated on booking.',
  };
}
