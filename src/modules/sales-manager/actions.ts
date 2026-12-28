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
  type SmAuthorityTier,
  type SmClaimProofStatus,
  type SmSchemeRule,
} from '@/modules/bookings/discounts';
import {
  parseSchemeSpreadsheet,
  type ParsedSchemeImportRow,
} from '@/modules/sales-manager/scheme-excel';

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
  matrixId?: string | null;
  authorityTier?: SmAuthorityTier | null;
  thresholdLimit?: number;
  dealerSchemeShare?: number;
  kittyDelta?: number;
  subventionShare?: number;
  claimProofStatus?: SmClaimProofStatus | null;
  asRole?: string;
}): Promise<SmActionResult> {
  const session = await requireStaff(input.asRole || 'sm');
  const smRole = session.memberships.find(m => m.role === 'SM');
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
    p_matrix_id: input.matrixId && uuid.test(input.matrixId) ? input.matrixId : undefined,
    p_authority_tier: input.authorityTier || undefined,
    p_threshold_limit: input.thresholdLimit !== undefined ? Number(input.thresholdLimit) : undefined,
    p_dealer_scheme_share: input.dealerSchemeShare !== undefined ? Number(input.dealerSchemeShare) : undefined,
    p_kitty_delta: input.kittyDelta !== undefined ? Number(input.kittyDelta) : undefined,
    p_subvention_share: input.subventionShare !== undefined ? Number(input.subventionShare) : undefined,
    p_claim_proof_status: input.claimProofStatus || undefined,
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

export async function upsertSmSchemeMatrixAction(input: {
  branchId: string;
  monthYm: string;
  model: string;
  suffix?: string;
  soLimit: number;
  tlLimit: number;
  smLimit: number;
  managementBudget: number;
  kittyAllowance: number;
  schemeRules: SmSchemeRule[];
  notes?: string;
  applyEverywhereMonth?: boolean;
  applyCapsEverywhere?: boolean;
  asRole?: string;
}): Promise<SmActionResult & { id?: string; propagatedCount?: number }> {
  const session = await requireStaff(input.asRole || 'sm');
  const smRole = session.memberships.find(m => m.role === 'SM' && m.branch_id === input.branchId);
  if (!smRole) {
    return { error: 'Only Sales Manager can configure monthly scheme matrices.' };
  }
  if (!uuid.test(input.branchId) || !/^\d{4}-\d{2}$/.test(input.monthYm) || !input.model.trim()) {
    return { error: 'Month (YYYY-MM) and Model are required.' };
  }

  const { data, error } = await session.client.rpc('upsert_sm_scheme_matrix', {
    p_branch: input.branchId,
    p_month_ym: input.monthYm,
    p_model: input.model.trim(),
    p_suffix: (input.suffix || '').trim(),
    p_so_limit: Math.max(0, Number(input.soLimit) || 0),
    p_tl_limit: Math.max(0, Number(input.tlLimit) || 0),
    p_sm_limit: Math.max(0, Number(input.smLimit) || 0),
    p_management_budget: Math.max(0, Number(input.managementBudget) || 0),
    p_kitty_allowance: Math.max(0, Number(input.kittyAllowance) || 0),
    p_scheme_rules: input.schemeRules as unknown as Json,
    p_notes: input.notes?.trim() || undefined,
  });

  if (error) {
    return { error: error.message || 'Could not save monthly scheme rule.' };
  }

  let propagatedCount = 0;
  if (input.applyEverywhereMonth) {
    const { data: propData, error: propError } = await session.client.rpc(
      'apply_sm_schemes_everywhere_month',
      {
        p_branch: input.branchId,
        p_month_ym: input.monthYm,
        p_scheme_rules: input.schemeRules as unknown as Json,
        p_source_model: input.model.trim(),
        p_source_suffix: (input.suffix || '').trim(),
        p_overwrite_caps: Boolean(input.applyCapsEverywhere),
      },
    );
    if (propError) {
      return { error: propError.message || 'Saved primary rule, but month-wide scheme sync failed.' };
    }
    const parsedProp = propData as { updated_rules?: number } | null;
    propagatedCount = Number(parsedProp?.updated_rules || 0);
  }

  revalidateSalesPaths();
  return {
    success: true,
    id: data || undefined,
    propagatedCount,
    message:
      propagatedCount > 0
        ? `Saved ${input.monthYm} rule for ${input.model.trim()} & applied scheme configuration across ${propagatedCount + 1} rules (live in SO, TL & SM).`
        : `Saved ${input.monthYm} rule for ${input.model.trim()}${input.suffix?.trim() ? ` · ${input.suffix.trim()}` : ' (All Suffixes)'} — active across SO, TL & SM.`,
  };
}

export async function deleteSmSchemeMatrixAction(input: {
  matrixId: string;
  asRole?: string;
}): Promise<SmActionResult> {
  const session = await requireStaff(input.asRole || 'sm');
  const smRole = session.memberships.find(m => m.role === 'SM');
  if (!smRole) {
    return { error: 'Only Sales Manager can remove scheme matrix rules.' };
  }
  if (!uuid.test(input.matrixId)) {
    return { error: 'Invalid matrix rule identifier.' };
  }

  const { error } = await session.client.rpc('delete_sm_scheme_matrix', {
    p_matrix_id: input.matrixId,
  });
  if (error) {
    return { error: error.message || 'Could not delete matrix rule.' };
  }

  revalidateSalesPaths();
  return { success: true, message: 'Monthly scheme rule removed.' };
}

export async function copySmSchemeMatrixMonthAction(input: {
  branchId: string;
  fromMonth: string;
  toMonth: string;
  asRole?: string;
}): Promise<SmActionResult> {
  const session = await requireStaff(input.asRole || 'sm');
  const smRole = session.memberships.find(m => m.role === 'SM' && m.branch_id === input.branchId);
  if (!smRole) {
    return { error: 'Only Sales Manager can copy monthly matrices.' };
  }

  const { data, error } = await session.client.rpc('copy_sm_scheme_matrix_month', {
    p_branch: input.branchId,
    p_from_month: input.fromMonth,
    p_to_month: input.toMonth,
  });
  if (error) {
    return { error: error.message || 'Could not copy scheme rules.' };
  }

  revalidateSalesPaths();
  const count = Number(data || 0);
  return {
    success: true,
    message:
      count > 0
        ? `Copied ${count} Model × Suffix rule${count === 1 ? '' : 's'} from ${input.fromMonth} into ${input.toMonth}.`
        : `No active rules found in ${input.fromMonth} to copy.`,
  };
}

export async function upsertSmKittyPoolAction(input: {
  branchId: string;
  monthYm: string;
  openingBalance: number;
  carryForwardEnabled: boolean;
  notes?: string;
  asRole?: string;
}): Promise<SmActionResult> {
  const session = await requireStaff(input.asRole || 'sm');
  const smRole = session.memberships.find(m => m.role === 'SM' && m.branch_id === input.branchId);
  if (!smRole) {
    return { error: 'Only Sales Manager can manage the monthly KITTY pool.' };
  }

  const { error } = await session.client.rpc('upsert_sm_kitty_pool', {
    p_branch: input.branchId,
    p_month_ym: input.monthYm,
    p_opening_balance: Number(input.openingBalance) || 0,
    p_carry_forward: Boolean(input.carryForwardEnabled),
    p_notes: input.notes?.trim() || undefined,
  });
  if (error) {
    return { error: error.message || 'Could not save KITTY pool settings.' };
  }

  revalidateSalesPaths();
  return { success: true, message: `Updated ${input.monthYm} KITTY opening pool.` };
}

export async function updateSmClaimProofStatusAction(input: {
  bookingId: string;
  status: SmClaimProofStatus;
  notes?: string;
  asRole?: string;
}): Promise<SmActionResult> {
  const session = await requireStaff(input.asRole || 'sm');
  const smRole = session.memberships.find(m => m.role === 'SM');
  if (!smRole) {
    return { error: 'Only Sales Manager can update claim proof status.' };
  }
  if (!uuid.test(input.bookingId)) {
    return { error: 'Invalid booking reference.' };
  }

  const { error } = await session.client.rpc('update_sm_claim_proof_status', {
    p_booking: input.bookingId,
    p_status: input.status,
    p_notes: input.notes?.trim() || undefined,
  });
  if (error) {
    return { error: error.message || 'Could not update claim proof status.' };
  }

  revalidateSalesPaths(input.bookingId);
  return { success: true, bookingId: input.bookingId, message: 'Month-end claim proof status updated.' };
}

export async function parseSmSchemeExcelAction(
  formData: FormData,
): Promise<SmActionResult & { rows?: ParsedSchemeImportRow[]; filename?: string }> {
  const asRole = String(formData.get('as_role') || 'sm');
  const session = await requireStaff(asRole);
  const smRole = session.memberships.find((m) => m.role === 'SM');
  if (!smRole) {
    return { error: 'Only Sales Manager can upload monthly scheme spreadsheets.' };
  }

  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return { error: 'Choose an .xlsx or .csv file first.' };
  }
  if (file.size > 5 * 1024 * 1024) {
    return { error: 'Spreadsheet exceeds 5 MB limit.' };
  }

  const name = file.name.toLowerCase();
  if (!name.endsWith('.xlsx') && !name.endsWith('.csv')) {
    return { error: 'Only .xlsx (Excel) or .csv files are supported.' };
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const rows = parseSchemeSpreadsheet(buffer, file.name);
    if (rows.length === 0) {
      return {
        error:
          'No valid Model rows found. Make sure the first row has column headers (Model, Suffix, SO Limit, TL Limit, SM Limit, NTL, Exchange Bonus, Loyalty Bonus, KITTY Allowance).',
      };
    }
    return {
      success: true,
      filename: file.name,
      rows,
      message: `Parsed ${rows.length} Model × Suffix row${rows.length === 1 ? '' : 's'} ready for preview.`,
    };
  } catch {
    return { error: 'Could not read spreadsheet. Re-save as standard .xlsx or .csv and try again.' };
  }
}

export async function importSmSchemeMatricesAction(input: {
  branchId: string;
  monthYm: string;
  rows: ParsedSchemeImportRow[];
  overwrite: boolean;
  asRole?: string;
}): Promise<SmActionResult> {
  const session = await requireStaff(input.asRole || 'sm');
  const smRole = session.memberships.find((m) => m.role === 'SM' && m.branch_id === input.branchId);
  if (!smRole) {
    return { error: 'Only Sales Manager can import monthly scheme matrices.' };
  }
  if (!uuid.test(input.branchId) || !/^\d{4}-\d{2}$/.test(input.monthYm)) {
    return { error: 'Valid branch and target month (YYYY-MM) are required.' };
  }
  if (!Array.isArray(input.rows) || input.rows.length === 0) {
    return { error: 'No parsed rows to import.' };
  }

  const payloadRows = input.rows.map((r) => ({
    model: r.model,
    suffix: r.suffix,
    so_limit: r.soLimit,
    tl_limit: r.tlLimit,
    sm_limit: r.smLimit,
    management_budget: r.managementBudget,
    kitty_allowance: r.kittyAllowance,
    scheme_rules: r.schemeRules,
    notes: r.notes || null,
  }));

  const { data, error } = await session.client.rpc('bulk_upsert_sm_scheme_matrices', {
    p_branch: input.branchId,
    p_month_ym: input.monthYm,
    p_rows: payloadRows as unknown as Json,
    p_overwrite: Boolean(input.overwrite),
  });

  if (error) {
    return { error: error.message || 'Could not import spreadsheet rules.' };
  }

  revalidateSalesPaths();
  const res = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  const inserted = Number(res.inserted || 0);
  const updated = Number(res.updated || 0);
  const skipped = Number(res.skipped || 0);
  return {
    success: true,
    message: `Auto-populated ${input.monthYm}: ${inserted} added, ${updated} updated${skipped > 0 ? `, ${skipped} skipped` : ''}.`,
  };
}
