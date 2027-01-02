import { bookingData } from './fields';
import type { RegistrationStage1Data, RegistrationStage2Data } from './registration';
import type { Json } from '../../lib/database.types';

export type SoStageKey = 'total' | 'allocation' | 'registration' | 'expected_delivery';

export type AllocationPaymentStatusKey =
  | 'advance_only'
  | 'pending_cashier'
  | 'part_payment_received'
  | 'do_received'
  | 'full_cash_paid';

export type RegistrationDeptKey =
  | 'so'
  | 'tl'
  | 'sm'
  | 'bo'
  | 'insurance'
  | 'accounts'
  | 'pdi'
  | 'accessories';

export interface RegistrationDeptBadge {
  key: RegistrationDeptKey;
  label: string;
}

export const ALLOCATION_PAYMENT_OPTIONS: ReadonlyArray<{
  value: AllocationPaymentStatusKey;
  label: string;
}> = [
  { value: 'advance_only', label: 'Advance Paid Only' },
  { value: 'pending_cashier', label: 'Awaiting Cashier Verification' },
  { value: 'part_payment_received', label: 'Part / Margin Payment Verified' },
  { value: 'do_received', label: 'Bank DO Verified' },
  { value: 'full_cash_paid', label: 'Full Cash Paid' },
];

export interface SoBookingQueryRow {
  id: string;
  state: string;
  customer_id: string | null;
  data: Json;
  revision: number;
  updated_at: string;
  so_name: string | null;
  cashier_return_reason: string | null;
  sales_submissions?: unknown;
  bo_preparations?: unknown;
  delivery_records?: unknown;
  booking_payments?: unknown;
}

export type DeliveryReadinessTone = 'ready' | 'gate' | 'pending';

export interface SoCandidateItem {
  id: string;
  revision: number;
  orderNumber: string;
  bookingState: string;
  customerName: string;
  mobile: string;
  model: string;
  colour: string;
  suffix: string;
  registrationType: string | null;
  specialRequest: boolean;
  specialRequestNotes?: string;
  hasVerifiedAdvance: boolean;
  autoPaymentStatus: AllocationPaymentStatusKey;
  isPaymentSettled: boolean;
  canAddPayment: boolean;
  verifiedTotalAmount: number;
  registrationDepts: RegistrationDeptBadge[];
  regNo?: string;
  gatePassNo?: string;
  smGatePassNo?: string;
  smGatePassApprovedAt?: string;
  financialClosureAt?: string;
  canViewGatePass?: boolean;
  deliveryReadinessLabel?: string;
  deliveryReadinessTone?: DeliveryReadinessTone;
  stageBucket: 'pending_advance' | 'intake' | 'allocation' | 'registration' | 'expected_delivery' | 'delivered';
  stageTag?: string;
  allocationRef?: string;
  vahanAppNo?: string;
  deliveryDate?: string;
  deliveryTime?: string;
  deliveryDateDisplay?: string;
}

export interface SoDashboardSummary {
  total: SoCandidateItem[];
  allocation: SoCandidateItem[];
  registration: SoCandidateItem[];
  expected_delivery: SoCandidateItem[];
  pendingIntake: SoCandidateItem[];
}

function unwrapOne<T extends Record<string, unknown>>(val: unknown): T | null {
  if (!val) return null;
  if (Array.isArray(val)) return (val[0] as T | undefined) ?? null;
  if (typeof val === 'object') return val as T;
  return null;
}

function unwrapMany(val: unknown): Array<Record<string, unknown>> {
  if (!val) return [];
  if (Array.isArray(val)) return val as Array<Record<string, unknown>>;
  if (typeof val === 'object') return [val as Record<string, unknown>];
  return [];
}

function formatFullDate(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '';
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(d);
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '';
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(d);
}

function computeRegistrationDepts(
  state: string,
  sub: Record<string, unknown> | null,
  prep: Record<string, unknown> | null,
): RegistrationDeptBadge[] {
  if (state !== 'bo_review') {
    if (sub?.registration_sent_to_sm_at && !sub?.discount_verified_at) {
      return [{ key: 'sm', label: 'SM' }];
    }
    if (sub?.registration_sent_to_tl_at && !sub?.registration_tl_verified_at) {
      return [{ key: 'tl', label: 'TL' }];
    }
    if (sub?.registration_tl_verified_at && !sub?.discount_verified_at) {
      return [{ key: 'sm', label: 'SM' }];
    }
    return [{ key: 'so', label: 'SO' }];
  }

  const depts: RegistrationDeptBadge[] = [];
  const withInsurance = Boolean(prep?.insurance_dispatched_at && !prep?.insurance_completed_at);
  const withAccounts = Boolean(
    (prep?.accounts_dispatched_at && !prep?.accounts_returned_at) ||
      (prep?.road_tax_dispatched_at && !prep?.accounts_completed_at),
  );
  const withPdi = Boolean(
    prep?.pdi_dispatched_at && (prep?.pdi_status !== 'passed' || !prep?.pdi_sent_to_accounts_at),
  );
  const withAccessories = Boolean(
    prep?.accessories_dispatched_at && !prep?.accessories_sent_to_accounts_at && !prep?.accessories_completed_at,
  );

  if (withInsurance) depts.push({ key: 'insurance', label: 'Insurance' });
  if (withAccounts) depts.push({ key: 'accounts', label: 'Accounts' });
  if (withPdi) depts.push({ key: 'pdi', label: 'PDI' });
  if (withAccessories) depts.push({ key: 'accessories', label: 'Accessories' });

  const boHasAction =
    !prep?.bo_stage1_finalised_at ||
    Boolean(prep?.insurance_completed_at && !prep?.vahan_app_no) ||
    Boolean(prep?.vahan_app_no && !prep?.accounts_dispatched_at) ||
    Boolean(prep?.accounts_returned_at && !prep?.vahan_docs_verified_at && !prep?.road_tax_dispatched_at);

  if (boHasAction || depts.length === 0) {
    depts.unshift({ key: 'bo', label: 'BO' });
  }

  return depts;
}

export function mapBookingToSoCandidate(row: SoBookingQueryRow): SoCandidateItem {
  const parsed = bookingData(row.data);
  const sub = unwrapOne<Record<string, unknown>>(row.sales_submissions);
  const prep = unwrapOne<Record<string, unknown>>(row.bo_preparations);
  const delivery = unwrapOne<Record<string, unknown>>(row.delivery_records);
  const payments = unwrapMany(row.booking_payments);
  const s1 = (sub?.registration_stage1_data ?? null) as Partial<RegistrationStage1Data> | null;
  const s2 = (sub?.registration_stage2_data ?? null) as Partial<RegistrationStage2Data> | null;

  const orderNumber = (parsed.booking_number || '').trim();
  const customerName = (s1?.customer_name || parsed.customer_name || '').trim() || 'Customer not entered';
  const mobile = (s1?.mobile_aadhaar || parsed.mobile || s1?.mobile_fastag || '').trim();
  const model = (s1?.model || parsed.model || '').trim() || 'Model pending';
  const colour = (s1?.colour || parsed.colour_1 || '').trim();
  const suffix = (s1?.suffix || parsed.suffix_1 || '').trim();
  const registrationType = parsed.registration_type || null;

  const specialRequest = Boolean(sub?.tl_special_request);
  const specialRequestNotes = sub?.tl_special_request_notes
    ? String(sub.tl_special_request_notes)
    : undefined;

  const allocationRef = sub?.allocation_ref ? String(sub.allocation_ref).trim() : undefined;
  const vahanAppNo = prep?.vahan_app_no ? String(prep.vahan_app_no).trim() : undefined;
  const rawDeliveryDate: string =
    (typeof s1?.delivery_date === 'string' && s1.delivery_date.trim()) ||
    (typeof sub?.tl_confirmed_delivery_date === 'string' && sub.tl_confirmed_delivery_date.trim()) ||
    (typeof parsed.likely_delivery_date === 'string' && parsed.likely_delivery_date.trim()) ||
    '';
  const rawDeliveryTime: string =
    (typeof s1?.delivery_time === 'string' && s1.delivery_time.trim()) ||
    (typeof sub?.tl_confirmed_delivery_time === 'string' && sub.tl_confirmed_delivery_time.trim()) ||
    (typeof (row.data as Record<string, unknown> | null)?.delivery_time === 'string' &&
      String((row.data as Record<string, unknown>).delivery_time).trim()) ||
    '';

  const hasVerifiedAdvanceReceipt = payments.some(
    p => p.payment_type === 'booking_advance' && p.status === 'verified' && Boolean(p.receipt_document_id),
  );
  const hasVerifiedAdvance =
    hasVerifiedAdvanceReceipt || !['draft', 'cashier_review'].includes(row.state);

  const verifiedPostAdvance = payments.filter(
    p =>
      ['loan_disbursement', 'balance_payment', 'margin_money'].includes(String(p.payment_type || '')) &&
      p.status === 'verified' &&
      Boolean(p.receipt_document_id),
  );
  const hasVerifiedDo = verifiedPostAdvance.some(p => p.payment_type === 'loan_disbursement');
  const hasVerifiedBalanceOrMargin = verifiedPostAdvance.some(
    p => p.payment_type === 'balance_payment' || p.payment_type === 'margin_money',
  );
  const hasPendingPostAdvance = payments.some(
    p =>
      ['loan_disbursement', 'balance_payment', 'margin_money'].includes(String(p.payment_type || '')) &&
      p.status === 'pending_verification',
  );

  const verifiedTotalAmount = payments
    .filter(p => p.status === 'verified' && Boolean(p.receipt_document_id))
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);

  const targetTotalA = Number(s2?.total_a || 0);
  const financeType = typeof sub?.finance_type === 'string' ? sub.finance_type : '';

  let autoPaymentStatus: AllocationPaymentStatusKey = 'advance_only';
  if (
    (financeType === 'cash' && hasVerifiedBalanceOrMargin) ||
    (targetTotalA > 0 && verifiedTotalAmount >= targetTotalA && hasVerifiedBalanceOrMargin)
  ) {
    autoPaymentStatus = 'full_cash_paid';
  } else if (hasVerifiedDo) {
    autoPaymentStatus = 'do_received';
  } else if (hasVerifiedBalanceOrMargin) {
    autoPaymentStatus = 'part_payment_received';
  } else if (hasPendingPostAdvance) {
    autoPaymentStatus = 'pending_cashier';
  }

  const isPaymentSettled =
    autoPaymentStatus === 'full_cash_paid' ||
    autoPaymentStatus === 'do_received' ||
    autoPaymentStatus === 'part_payment_received';

  const canAddPayment = ['sm_review', 'allocated', 'bo_review'].includes(row.state);

  const isCompletedDelivery =
    row.state === 'archived' ||
    Boolean(delivery?.delivered_at) ||
    delivery?.status === 'archived';

  const isExpectedDelivery =
    hasVerifiedAdvance &&
    !isCompletedDelivery &&
    (row.state === 'delivered' ||
      Boolean(
        delivery?.financial_closure_at ||
          delivery?.gate_pass_no ||
          prep?.reg_completed_at ||
          prep?.rto_registration_no ||
          prep?.accounts_completed_at,
      ));

  const isRegistration =
    hasVerifiedAdvance &&
    !isCompletedDelivery &&
    !isExpectedDelivery &&
    (row.state === 'bo_review' ||
      Boolean(
        sub?.registration_stage1_saved_at ||
          sub?.registration_sent_to_tl_at ||
          sub?.registration_sent_to_sm_at ||
          prep?.bo_stage1_finalised_at,
      ));

  const isAllocation =
    hasVerifiedAdvance &&
    !isCompletedDelivery &&
    !isExpectedDelivery &&
    !isRegistration &&
    (row.state === 'sm_review' ||
      row.state === 'allocated' ||
      Boolean(
        allocationRef ||
          sub?.stock_blocked_at ||
          sub?.tl_block_triggered_at ||
          sub?.stock_block_unlocked_at,
      ));

  const stageBucket: SoCandidateItem['stageBucket'] = !hasVerifiedAdvance
    ? 'pending_advance'
    : isCompletedDelivery
    ? 'delivered'
    : isExpectedDelivery
    ? 'expected_delivery'
    : isRegistration
    ? 'registration'
    : isAllocation
    ? 'allocation'
    : 'intake';

  const registrationDepts =
    stageBucket === 'registration' ? computeRegistrationDepts(row.state, sub, prep) : [];
  const regNo = prep?.rto_registration_no ? String(prep.rto_registration_no).trim() : undefined;
  const gatePassNo = delivery?.gate_pass_no ? String(delivery.gate_pass_no).trim() : undefined;
  const smGatePassNo = delivery?.sm_gate_pass_no ? String(delivery.sm_gate_pass_no).trim() : undefined;
  const smGatePassApprovedAt = delivery?.sm_gate_pass_approved_at
    ? String(delivery.sm_gate_pass_approved_at)
    : undefined;
  const financialClosureAt = delivery?.financial_closure_at
    ? String(delivery.financial_closure_at)
    : undefined;
  const canViewGatePass = Boolean(smGatePassApprovedAt || gatePassNo);
  const deliveryDateDisplay = formatFullDate(rawDeliveryDate) || undefined;
  let deliveryReadinessLabel: string | undefined;
  let deliveryReadinessTone: DeliveryReadinessTone | undefined;

  let stageTag: string | undefined;
  if (stageBucket === 'pending_advance') {
    stageTag =
      row.state === 'cashier_review'
        ? 'With Cashier'
        : row.cashier_return_reason
        ? 'Returned by Cashier'
        : 'Advance Pending';
  } else if (stageBucket === 'allocation') {
    stageTag = allocationRef
      ? allocationRef
      : sub?.stock_blocked_at
      ? 'Stock Blocked'
      : row.state === 'sm_review'
      ? 'With SM'
      : 'Stock Block Pending';
  } else if (stageBucket === 'registration') {
    stageTag = registrationDepts.map(d => d.label).join(' · ');
  } else if (stageBucket === 'expected_delivery') {
    const shortDt = formatShortDate(rawDeliveryDate);
    const pendingPdiAcc = Boolean(
      (prep?.pdi_dispatched_at && !prep?.pdi_sent_to_accounts_at) ||
        (prep?.accessories_dispatched_at && !prep?.accessories_sent_to_accounts_at),
    );
    if (smGatePassApprovedAt || gatePassNo) {
      const displayPass = smGatePassNo || gatePassNo || 'Approved';
      deliveryReadinessLabel = `Gate Pass Approved · ${displayPass}`;
      deliveryReadinessTone = 'ready';
      stageTag = shortDt ? `Gate Pass · ${shortDt}` : `Gate Pass ${displayPass}`;
    } else if (financialClosureAt) {
      deliveryReadinessLabel = 'Accounts Cleared · Awaiting SM Gate Pass';
      deliveryReadinessTone = 'gate';
      stageTag = shortDt ? `Accounts Cleared · ${shortDt}` : 'Awaiting SM Gate Pass';
    } else if (regNo) {
      deliveryReadinessLabel = pendingPdiAcc ? 'Waiting PDI / Acc → Accounts' : 'Ready for Financial Closure';
      deliveryReadinessTone = 'pending';
      stageTag = shortDt ? `${regNo} · ${shortDt}` : regNo;
    } else if (prep?.reg_completed_at) {
      deliveryReadinessLabel = pendingPdiAcc ? 'Waiting PDI / Acc → Accounts' : 'Reg Completed';
      deliveryReadinessTone = 'pending';
      stageTag = shortDt ? `Reg Done · ${shortDt}` : 'Reg Completed';
    } else {
      deliveryReadinessLabel = 'Accounts Tax Cleared';
      deliveryReadinessTone = 'gate';
      stageTag = shortDt ? `Expected ${shortDt}` : 'Accounts Cleared';
    }
  }

  return {
    id: row.id,
    revision: row.revision,
    orderNumber,
    bookingState: row.state,
    customerName,
    mobile,
    model,
    colour,
    suffix,
    registrationType,
    specialRequest,
    specialRequestNotes,
    hasVerifiedAdvance,
    autoPaymentStatus,
    isPaymentSettled,
    canAddPayment,
    verifiedTotalAmount,
    registrationDepts,
    regNo,
    gatePassNo,
    smGatePassNo,
    smGatePassApprovedAt,
    financialClosureAt,
    canViewGatePass,
    deliveryReadinessLabel,
    deliveryReadinessTone,
    stageBucket,
    stageTag,
    allocationRef,
    vahanAppNo,
    deliveryDate: rawDeliveryDate || undefined,
    deliveryTime: rawDeliveryTime || undefined,
    deliveryDateDisplay,
  };
}

export function buildSoDashboardSummary(rows: SoBookingQueryRow[]): SoDashboardSummary {
  const total: SoCandidateItem[] = [];
  const allocation: SoCandidateItem[] = [];
  const registration: SoCandidateItem[] = [];
  const expected_delivery: SoCandidateItem[] = [];
  const pendingIntake: SoCandidateItem[] = [];

  for (const row of rows) {
    const item = mapBookingToSoCandidate(row);
    if (!item.hasVerifiedAdvance) {
      pendingIntake.push(item);
      continue;
    }
    total.push(item);
    if (item.stageBucket === 'allocation') allocation.push(item);
    else if (item.stageBucket === 'registration') registration.push(item);
    else if (item.stageBucket === 'expected_delivery') expected_delivery.push(item);
  }

  return { total, allocation, registration, expected_delivery, pendingIntake };
}
