'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/modules/identity/session';
import { invalidateTags, CACHE_TAGS } from '@/lib/cache-tags';
import { uuid } from '@/lib/errors';
import type { Json } from '@/lib/database.types';

export interface FinanceActionResult {
  success?: boolean;
  message?: string;
  error?: string;
  count?: number;
  id?: string;
}

export async function forwardReceiptsToAccounts(input: {
  paymentIds: string[];
  batchRef?: string;
  notes?: string;
  asRole?: string;
}): Promise<FinanceActionResult> {
  const session = await requireStaff(input.asRole || 'fin');
  const finRole = session.memberships.find(m => ['Finance', 'Admin'].includes(m.role));
  if (!finRole) {
    return { error: 'Permission denied: Finance Officer role required.' };
  }

  const validIds = (input.paymentIds || []).filter(id => uuid.test(id));
  if (validIds.length === 0) {
    return { error: 'Select at least one verified receipt to forward.' };
  }

  const { data, error } = await session.client.rpc('forward_receipts_to_accounts', {
    p_operation: randomUUID(),
    p_payment_ids: validIds,
    p_batch_ref: input.batchRef?.trim() || undefined,
    p_notes: input.notes?.trim() || undefined,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('payment_not_verified')) {
      return { error: 'Only Cashier-verified receipts can be forwarded to Accounts.' };
    }
    if (msg.includes('forbidden')) {
      return { error: 'Permission denied for one or more selected receipts.' };
    }
    return { error: msg || 'Failed to forward receipts to Accounts.' };
  }

  const count = typeof data === 'number' ? data : validIds.length;
  invalidateTags(CACHE_TAGS.queues.finance, CACHE_TAGS.queues.accounts, CACHE_TAGS.queues.cashier);
  revalidatePath('/finance');
  revalidatePath('/accounts');

  return {
    success: true,
    count,
    message:
      count === 0
        ? 'Selected receipts were already forwarded to Accounts.'
        : `${count} receipt${count === 1 ? '' : 's'} forwarded to Accounts.`,
  };
}

export async function recordFinanceDisbursementReceipt(input: {
  bookingId: string;
  amount: number;
  method: 'finance_do' | 'neft_rtgs' | 'cheque' | 'upi' | 'card' | 'cash';
  referenceNo: string;
  receiptNo?: string;
  proofDocumentId?: string | null;
  forwardImmediately?: boolean;
  notes?: string;
  asRole?: string;
}): Promise<FinanceActionResult> {
  const session = await requireStaff(input.asRole || 'fin');
  const finRole = session.memberships.find(m => ['Finance', 'Admin'].includes(m.role));
  if (!finRole) {
    return { error: 'Permission denied: Finance Officer role required.' };
  }
  if (!uuid.test(input.bookingId)) {
    return { error: 'Invalid booking identifier.' };
  }
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    return { error: 'Enter a valid DO / disbursement amount greater than 0.' };
  }
  if (!input.referenceNo.trim()) {
    return { error: 'Enter the Bank DO / UTR Reference number.' };
  }

  const { data, error } = await session.client.rpc('record_finance_disbursement_receipt', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_amount: input.amount,
    p_method: input.method,
    p_reference: input.referenceNo.trim(),
    p_receipt_no: input.receiptNo?.trim() || undefined,
    p_proof_document: input.proofDocumentId && uuid.test(input.proofDocumentId) ? input.proofDocumentId : undefined,
    p_forward_immediately: false,
    p_notes: input.notes?.trim() || undefined,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('invalid_proof_document')) {
      return { error: 'Uploaded DO copy document is not ready or does not belong to this booking.' };
    }
    return { error: msg || 'Failed to trigger Bank DO to Cashier.' };
  }

  invalidateTags(CACHE_TAGS.queues.finance, CACHE_TAGS.queues.cashier, CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.accounts);
  revalidatePath('/finance');
  revalidatePath(`/finance/${input.bookingId}`);
  revalidatePath('/cashier');
  revalidatePath('/accounts');
  revalidatePath(`/accounts/${input.bookingId}`);
  revalidatePath(`/bookings/${input.bookingId}`);

  return {
    success: true,
    id: data || undefined,
    message: 'Bank DO triggered to Cashier. Awaiting Cashier Official Receipt verification.',
  };
}

export interface FinanceLedgerPayload {
  finance_company?: string;
  dsa_dma?: string;
  finance_commission?: number;
  finance_subvention?: number;
  finance_balance?: number;
  insurance_commission?: number;
  tkm_non_target?: number;
  tkm_target?: number;
  incentive_so?: number;
  incentive_insurance?: number;
  incentive_finance?: number;
  incentive_accessories?: number;
  dealer_discount?: number;
  veh_margin?: number;
  acc_incentive?: number;
  admn_incentive?: number;
  kmpl_interest?: number;
  other_income?: number;
  other_expense?: number;
  remarks?: string;
  cheque_responsibility_no?: string;
  cheque_responsibility_amt?: number | null;
  cheque_responsibility_date?: string;
}

export async function saveFinanceLedgerEntry(
  bookingId: string,
  payload: FinanceLedgerPayload,
  asRole?: string
): Promise<FinanceActionResult> {
  const session = await requireStaff(asRole || 'fin');
  const finRole = session.memberships.find(m => ['Finance', 'Admin'].includes(m.role));
  if (!finRole) {
    return { error: 'Permission denied: Finance Officer role required.' };
  }
  if (!uuid.test(bookingId)) {
    return { error: 'Invalid booking identifier.' };
  }

  const { error } = await session.client.rpc('save_finance_ledger_entry', {
    p_booking: bookingId,
    p_payload: payload as unknown as Json,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('month_locked')) {
      return { error: 'This booking belongs to a closed month. Reopen the month-end period before editing.' };
    }
    return { error: msg || 'Failed to save Finance Ledger entries.' };
  }

  invalidateTags(CACHE_TAGS.queues.finance, CACHE_TAGS.queues.accounts);
  revalidatePath('/finance');
  revalidatePath(`/finance/${bookingId}`);
  revalidatePath(`/accounts/${bookingId}`);
  revalidatePath(`/bookings/${bookingId}`);

  return { success: true, message: 'Side 3 commercial calculations and NETT saved.' };
}

export async function closeFinanceMonth(input: {
  branchId: string;
  periodYm: string;
  cohortBasis: 'invoice_date' | 'delivery_date' | 'booking_date';
  bookingIds: string[];
  notes?: string;
  snapshot?: Record<string, unknown>;
  asRole?: string;
}): Promise<FinanceActionResult> {
  const session = await requireStaff(input.asRole || 'fin');
  const finRole = session.memberships.find(m => ['Finance', 'Admin'].includes(m.role));
  if (!finRole) {
    return { error: 'Permission denied: Finance Officer role required.' };
  }
  if (!uuid.test(input.branchId)) {
    return { error: 'Invalid branch identifier.' };
  }
  if (!/^\d{4}-\d{2}$/.test(input.periodYm)) {
    return { error: 'Invalid month period (expected YYYY-MM).' };
  }

  const validBookings = (input.bookingIds || []).filter(id => uuid.test(id));
  const { data, error } = await session.client.rpc('close_finance_month', {
    p_operation: randomUUID(),
    p_branch: input.branchId,
    p_period_ym: input.periodYm,
    p_cohort_basis: input.cohortBasis,
    p_booking_ids: validBookings,
    p_notes: input.notes?.trim() || undefined,
    p_snapshot: (input.snapshot || {}) as Json,
  });

  if (error) {
    return { error: error.message || 'Failed to close month-end period.' };
  }

  invalidateTags(CACHE_TAGS.queues.finance, CACHE_TAGS.queues.accounts);
  revalidatePath('/finance');

  return {
    success: true,
    id: data || undefined,
    message: `Month-end period ${input.periodYm} closed (${validBookings.length} file${validBookings.length === 1 ? '' : 's'}).`,
  };
}

export async function reopenFinanceMonth(input: {
  branchId: string;
  periodYm: string;
  reason: string;
  asRole?: string;
}): Promise<FinanceActionResult> {
  const session = await requireStaff(input.asRole || 'fin');
  const finRole = session.memberships.find(m => ['Finance', 'Admin'].includes(m.role));
  if (!finRole) {
    return { error: 'Permission denied: Finance Officer role required.' };
  }
  if (!input.reason || input.reason.trim().length < 3) {
    return { error: 'Enter a clear audit reason to reopen a closed month.' };
  }

  const { data, error } = await session.client.rpc('reopen_finance_month', {
    p_operation: randomUUID(),
    p_branch: input.branchId,
    p_period_ym: input.periodYm,
    p_reason: input.reason.trim(),
  });

  if (error) {
    return { error: error.message || 'Failed to reopen month-end closing.' };
  }

  invalidateTags(CACHE_TAGS.queues.finance, CACHE_TAGS.queues.accounts);
  revalidatePath('/finance');

  return {
    success: true,
    id: data || undefined,
    message: `Month-end closing ${input.periodYm} reopened for adjustments.`,
  };
}

export async function saveFinanceDealType(input: {
  bookingId: string;
  financeType: 'in_house' | 'cash' | 'outer';
  reason?: string;
  outerBank?: string;
  outerRoi?: number | string | null;
  comments?: string;
  asRole?: string;
}): Promise<FinanceActionResult> {
  const session = await requireStaff(input.asRole || 'fin');
  const finRole = session.memberships.find(m => ['Finance', 'Admin'].includes(m.role));
  if (!finRole) {
    return { error: 'Permission denied: Finance Officer role required.' };
  }
  if (!uuid.test(input.bookingId)) {
    return { error: 'Invalid booking identifier.' };
  }
  if (!['in_house', 'cash', 'outer'].includes(input.financeType)) {
    return { error: 'Choose In-House Finance, Cash Purchase, or Outer Finance.' };
  }

  const cleanReason = input.reason?.trim() || '';
  const cleanBank = input.outerBank?.trim() || '';
  const cleanComments = input.comments?.trim() || '';

  if (input.financeType === 'cash' && !cleanReason) {
    return { error: 'Select the reason why customer chose Cash Purchase.' };
  }
  if (input.financeType === 'outer') {
    if (!cleanBank) {
      return { error: 'Select the external Bank / Financier for Outer Finance.' };
    }
    if (!cleanReason) {
      return { error: 'Select the reason why customer chose Outer Finance.' };
    }
  }

  let parsedRoi: number | undefined;
  const rawRoi = input.outerRoi === null || input.outerRoi === undefined ? '' : String(input.outerRoi).trim();
  if (input.financeType === 'outer' && rawRoi !== '') {
    const n = Number(rawRoi);
    if (!Number.isFinite(n) || n <= 0 || n >= 50) {
      return { error: 'Enter a valid interest rate % (between 0.01 and 49.99).' };
    }
    parsedRoi = Math.round(n * 100) / 100;
  }

  const { data, error } = await session.client.rpc('save_finance_deal_type', {
    p_operation: randomUUID(),
    p_booking: input.bookingId,
    p_finance_type: input.financeType,
    p_reason: cleanReason || undefined,
    p_outer_bank: cleanBank || undefined,
    p_outer_roi: parsedRoi,
    p_comments: cleanComments || undefined,
  });

  if (error) {
    const msg = error.message || '';
    if (msg.includes('month_closed')) {
      return { error: 'This booking belongs to a closed month. Reopen the month-end period before editing.' };
    }
    if (msg.includes('cash_reason_required')) {
      return { error: 'Select the reason why customer chose Cash Purchase.' };
    }
    if (msg.includes('outer_bank_required')) {
      return { error: 'Select the external Bank / Financier for Outer Finance.' };
    }
    if (msg.includes('outer_reason_required')) {
      return { error: 'Select the reason why customer chose Outer Finance.' };
    }
    return { error: msg || 'Failed to save Finance Type classification.' };
  }

  invalidateTags(CACHE_TAGS.queues.finance, CACHE_TAGS.queues.accounts, CACHE_TAGS.queues.bookings, CACHE_TAGS.queues.cashier);
  revalidatePath('/finance');
  revalidatePath(`/finance/${input.bookingId}`);
  revalidatePath(`/accounts/${input.bookingId}`);
  revalidatePath(`/bookings/${input.bookingId}`);
  revalidatePath(`/sales-manager/${input.bookingId}`);
  revalidatePath('/cashier');

  return {
    success: true,
    id: data || input.bookingId,
    message:
      input.financeType === 'in_house'
        ? 'Classified as In-House Finance (Ideal).'
        : input.financeType === 'cash'
        ? 'Saved Cash Purchase classification & reason.'
        : `Saved Outer Finance (${cleanBank}) conversion details.`,
  };
}
