import { bookingData, type BookingData } from '../../modules/bookings/fields';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { ExtraFormsDataMap } from '@/modules/back-office/extra-forms';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import type { Json } from '@/lib/database.types';
import type { RegistrationStage1Data, RegistrationStage2Data } from '@/modules/bookings/registration';
import {
  computeInvoiceAmounts,
  normalizeDiscountItems,
  normalizeInvoiceTreatment,
  type DiscountInvoiceTreatment,
  type DiscountLineItem,
} from '../../modules/bookings/discounts';

export interface LedgerPaymentItem {
  id?: string;
  amount: number | string;
  payment_method?: string;
  payment_type?: string;
  reference_no?: string;
  receipt_no?: string | null;
  status?: string;
  created_at?: string;
}

export interface LedgerBookingRecord {
  id: string;
  customer_id?: string | null;
  so_name?: string | null;
  state?: string | null;
  data: Json;
  branches?: { name: string } | null;
  teams?: { name: string } | null;
}

export interface LedgerDocItem {
  id: string;
  kind?: string;
  filename?: string;
  status?: string;
  version?: number;
}

export interface LedgerInsuranceRecord {
  status?: string | null;
  company_name?: string | null;
  policy_number?: string | null;
  premium_amount?: number | string | null;
}

export interface LedgerAccountsRecord {
  status?: string | null;
  invoice_number?: string | null;
  invoice_date?: string | null;
  ex_showroom_amount?: number | string | null;
  tcs_amount?: number | string | null;
  road_tax_amount?: number | string | null;
  fastag_security_deposit?: number | string | null;
}

export interface LedgerAccessoriesRecord {
  status?: string | null;
  bill_number?: string | null;
  total_bill_amount?: number | string | null;
  profit_loss_amount?: number | string | null;
}

export interface LedgerDeliveryRecord {
  status?: string | null;
  gate_pass_no?: string | null;
  sm_gate_pass_approved_at?: string | null;
  sm_gate_pass_approved_by_name?: string | null;
  sm_gate_pass_no?: string | null;
  delivered_at?: string | null;
  security_file_returned_at?: string | null;
}

export interface LedgerFinanceEntry {
  finance_company?: string | null;
  dsa_dma?: string | null;
  finance_commission?: number | string | null;
  finance_subvention?: number | string | null;
  finance_balance?: number | string | null;
  insurance_commission?: number | string | null;
  tkm_non_target?: number | string | null;
  tkm_target?: number | string | null;
  incentive_so?: number | string | null;
  incentive_insurance?: number | string | null;
  incentive_finance?: number | string | null;
  incentive_accessories?: number | string | null;
  dealer_discount?: number | string | null;
  veh_margin?: number | string | null;
  acc_incentive?: number | string | null;
  admn_incentive?: number | string | null;
  kmpl_interest?: number | string | null;
  other_income?: number | string | null;
  other_expense?: number | string | null;
  nett_profit?: number | string | null;
  remarks?: string | null;
  cheque_responsibility_no?: string | null;
  cheque_responsibility_amt?: number | string | null;
  cheque_responsibility_date?: string | null;
  month_closed_ym?: string | null;
  finance_type?: string | null;
  finance_non_inhouse_reason?: string | null;
  outer_finance_bank?: string | null;
  outer_finance_roi?: number | string | null;
  finance_case_comments?: string | null;
  finance_type_recorded_at?: string | null;
  finance_type_recorded_by_name?: string | null;
}

export type LedgerViewerRole =
  | 'SO'
  | 'TL'
  | 'SM'
  | 'BO'
  | 'Insurance'
  | 'Accounts'
  | 'Finance'
  | 'Cashier'
  | 'Accessories'
  | 'Security'
  | 'Admin';

export interface LedgerScope {
  role: LedgerViewerRole;
  label: string;
  showSide1: boolean;
  showSide2: boolean;
  showSide3: boolean;
  showSide4: boolean;
  showSets: boolean;
  allowedSets: Array<'set1' | 'set2' | 'set3' | 'set4'>;
  side2Mode: 'full' | 'cashier_receipts' | 'accessories_only';
  set1IncludeObf: boolean;
  set1IncludeReceipts: boolean;
  set4Kinds: Array<'insurance_policy' | 'vehicle_invoice' | 'road_tax_receipt'>;
  defaultPosition: 'side1' | 'spread' | 'side2' | 'side3' | 'sets' | 'side4';
}

export interface CustomerFileLedgerProps {
  viewerRole?: LedgerViewerRole;
  booking: LedgerBookingRecord;
  submission?: SubmissionInfo | null;
  advancePayment?: LedgerPaymentItem | null;
  payments?: LedgerPaymentItem[];
  prep?: Record<string, unknown> | null;
  insurancePolicy?: LedgerInsuranceRecord | null;
  accountsRecord?: LedgerAccountsRecord | null;
  accessoriesRecord?: LedgerAccessoriesRecord | null;
  deliveryRecord?: LedgerDeliveryRecord | null;
  financeLedger?: LedgerFinanceEntry | null;
  docs?: LedgerDocItem[];
  aadhaarDoc?: { id: string } | null;
  panDoc?: { id: string } | null;
  form20Doc?: { id: string; version?: number } | null;
  form21Doc?: { id: string; version?: number } | null;
  form22Doc?: { id: string; version?: number } | null;
  form34Doc?: { id: string; version?: number } | null;
  insurancePolicyDoc?: { id: string; version?: number } | null;
  vehicleInvoiceDoc?: { id: string; version?: number } | null;
  roadTaxDoc?: { id: string; version?: number } | null;
  savedForm20?: Partial<Form20Data> | null;
  savedFormsData?: ExtraFormsDataMap | null;
  branchName?: string | null;
  compact?: boolean;
  onExpandBook?: () => void;
}

const ROLE_SCOPE_MAP: Record<LedgerViewerRole, LedgerScope> = {
  Finance: {
    role: 'Finance',
    label: 'Finance & Month-End (Full 4-Side Ledger)',
    showSide1: true,
    showSide2: true,
    showSide3: true,
    showSide4: true,
    showSets: true,
    allowedSets: ['set1', 'set2', 'set3', 'set4'],
    side2Mode: 'full',
    set1IncludeObf: true,
    set1IncludeReceipts: true,
    set4Kinds: ['insurance_policy', 'vehicle_invoice', 'road_tax_receipt'],
    defaultPosition: 'spread',
  },
  Admin: {
    role: 'Admin',
    label: 'Administrator (Full 4-Side Ledger)',
    showSide1: true,
    showSide2: true,
    showSide3: true,
    showSide4: true,
    showSets: true,
    allowedSets: ['set1', 'set2', 'set3', 'set4'],
    side2Mode: 'full',
    set1IncludeObf: true,
    set1IncludeReceipts: true,
    set4Kinds: ['insurance_policy', 'vehicle_invoice', 'road_tax_receipt'],
    defaultPosition: 'spread',
  },
  SO: {
    role: 'SO',
    label: 'Sales Officer View (Cover, Booking Ledger & KYC)',
    showSide1: true,
    showSide2: true,
    showSide3: false,
    showSide4: false,
    showSets: true,
    allowedSets: ['set1', 'set2'],
    side2Mode: 'full',
    set1IncludeObf: true,
    set1IncludeReceipts: true,
    set4Kinds: [],
    defaultPosition: 'side1',
  },
  TL: {
    role: 'TL',
    label: 'Team Leader View (Cover, Booking Ledger & KYC)',
    showSide1: true,
    showSide2: true,
    showSide3: false,
    showSide4: false,
    showSets: true,
    allowedSets: ['set1', 'set2'],
    side2Mode: 'full',
    set1IncludeObf: true,
    set1IncludeReceipts: true,
    set4Kinds: [],
    defaultPosition: 'side1',
  },
  SM: {
    role: 'SM',
    label: 'Sales Manager View (Cover, Discount Ledger & KYC)',
    showSide1: true,
    showSide2: true,
    showSide3: false,
    showSide4: false,
    showSets: true,
    allowedSets: ['set1', 'set2'],
    side2Mode: 'full',
    set1IncludeObf: true,
    set1IncludeReceipts: true,
    set4Kinds: [],
    defaultPosition: 'side2',
  },
  BO: {
    role: 'BO',
    label: 'Back Office View (Prep, Statutory Forms & Checklist)',
    showSide1: true,
    showSide2: true,
    showSide3: false,
    showSide4: true,
    showSets: true,
    allowedSets: ['set1', 'set2', 'set3', 'set4'],
    side2Mode: 'full',
    set1IncludeObf: true,
    set1IncludeReceipts: true,
    set4Kinds: ['insurance_policy', 'vehicle_invoice', 'road_tax_receipt'],
    defaultPosition: 'side1',
  },
  Insurance: {
    role: 'Insurance',
    label: 'Insurance View (Cover, KYC & Policy)',
    showSide1: true,
    showSide2: false,
    showSide3: false,
    showSide4: false,
    showSets: true,
    allowedSets: ['set1', 'set2', 'set4'],
    side2Mode: 'full',
    set1IncludeObf: true,
    set1IncludeReceipts: false,
    set4Kinds: ['insurance_policy'],
    defaultPosition: 'side1',
  },
  Cashier: {
    role: 'Cashier',
    label: 'Cashier View (Payments & Receipts)',
    showSide1: false,
    showSide2: true,
    showSide3: false,
    showSide4: false,
    showSets: true,
    allowedSets: ['set1'],
    side2Mode: 'cashier_receipts',
    set1IncludeObf: false,
    set1IncludeReceipts: true,
    set4Kinds: [],
    defaultPosition: 'side2',
  },
  Accounts: {
    role: 'Accounts',
    label: 'Accounts View (Customer Ledger, Statutory & Archive)',
    showSide1: true,
    showSide2: true,
    showSide3: false,
    showSide4: true,
    showSets: true,
    allowedSets: ['set1', 'set3', 'set4'],
    side2Mode: 'full',
    set1IncludeObf: true,
    set1IncludeReceipts: true,
    set4Kinds: ['insurance_policy', 'vehicle_invoice', 'road_tax_receipt'],
    defaultPosition: 'side2',
  },
  Accessories: {
    role: 'Accessories',
    label: 'Accessories View (Vehicle Cover & Accessories Bill)',
    showSide1: true,
    showSide2: true,
    showSide3: false,
    showSide4: false,
    showSets: true,
    allowedSets: ['set1'],
    side2Mode: 'accessories_only',
    set1IncludeObf: true,
    set1IncludeReceipts: false,
    set4Kinds: [],
    defaultPosition: 'side2',
  },
  Security: {
    role: 'Security',
    label: 'Security View (Vehicle Cover & Delivery Checklist)',
    showSide1: true,
    showSide2: false,
    showSide3: false,
    showSide4: true,
    showSets: false,
    allowedSets: [],
    side2Mode: 'full',
    set1IncludeObf: false,
    set1IncludeReceipts: false,
    set4Kinds: [],
    defaultPosition: 'side4',
  },
};

export function resolveLedgerScope(viewerRole?: LedgerViewerRole): LedgerScope {
  if (!viewerRole || !ROLE_SCOPE_MAP[viewerRole]) {
    return ROLE_SCOPE_MAP.SO;
  }
  return ROLE_SCOPE_MAP[viewerRole];
}

export function scopeLedgerProps<T extends CustomerFileLedgerProps>(props: T): T {
  const scope = resolveLedgerScope(props.viewerRole);
  const allowSet2 = scope.allowedSets.includes('set2');
  const allowSet3 = scope.allowedSets.includes('set3');
  const allowSet4 = scope.allowedSets.includes('set4');
  const allowPolicy = allowSet4 && scope.set4Kinds.includes('insurance_policy');
  const allowInvoice = allowSet4 && scope.set4Kinds.includes('vehicle_invoice');
  const allowRoadTax = allowSet4 && scope.set4Kinds.includes('road_tax_receipt');

  const allowedDocKinds = new Set<string>();
  if (allowSet2) {
    allowedDocKinds.add('aadhaar');
    allowedDocKinds.add('pan');
  }
  if (allowSet3) {
    allowedDocKinds.add('form20');
    allowedDocKinds.add('form21');
    allowedDocKinds.add('form22');
    allowedDocKinds.add('form34');
    allowedDocKinds.add('vahan_ack');
    allowedDocKinds.add('disclaimer');
  }
  if (allowPolicy) allowedDocKinds.add('insurance_policy');
  if (allowInvoice) allowedDocKinds.add('vehicle_invoice');
  if (allowRoadTax) allowedDocKinds.add('road_tax_receipt');
  if (scope.role === 'BO' || scope.role === 'Accounts' || scope.role === 'Finance' || scope.role === 'Admin') {
    allowedDocKinds.add('accessories_bill');
    allowedDocKinds.add('temp_registration_certificate');
    allowedDocKinds.add('rto_rc_copy');
    allowedDocKinds.add('gate_pass');
    allowedDocKinds.add('delivery_acknowledgment');
  }
  if (scope.role === 'Accessories') allowedDocKinds.add('accessories_bill');
  if (scope.role === 'Security') {
    allowedDocKinds.add('gate_pass');
    allowedDocKinds.add('delivery_acknowledgment');
  }

  return {
    ...props,
    viewerRole: scope.role,
    financeLedger: scope.showSide3 ? props.financeLedger : null,
    advancePayment: scope.set1IncludeReceipts ? props.advancePayment : null,
    payments: scope.set1IncludeReceipts ? props.payments : [],
    accountsRecord:
      scope.showSide2 && scope.side2Mode === 'full' ? props.accountsRecord : null,
    insurancePolicy:
      scope.showSide2 && scope.side2Mode === 'full'
        ? props.insurancePolicy
        : scope.role === 'Insurance'
        ? props.insurancePolicy
        : null,
    aadhaarDoc: allowSet2 ? props.aadhaarDoc : null,
    panDoc: allowSet2 ? props.panDoc : null,
    form20Doc: allowSet3 ? props.form20Doc : null,
    form21Doc: allowSet3 ? props.form21Doc : null,
    form22Doc: allowSet3 ? props.form22Doc : null,
    form34Doc: allowSet3 ? props.form34Doc : null,
    savedFormsData: allowSet3 ? props.savedFormsData : null,
    insurancePolicyDoc: allowPolicy ? props.insurancePolicyDoc : null,
    vehicleInvoiceDoc: allowInvoice ? props.vehicleInvoiceDoc : null,
    roadTaxDoc: allowRoadTax ? props.roadTaxDoc : null,
    docs: (props.docs || []).filter(d => d.kind && allowedDocKinds.has(String(d.kind))),
  };
}

export function formatLedgerInr(val: number | string | null | undefined): string {
  if (val === null || val === undefined || val === '') return '';
  const num = typeof val === 'number' ? val : Number(String(val).replace(/,/g, ''));
  if (!Number.isFinite(num) || num === 0) return '';
  return Math.round(num).toLocaleString('en-IN');
}

export function formatLedgerShortDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
}

export function formatLedgerFullDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function splitPinDigits(pin: string | null | undefined): string[] {
  const digits = String(pin || '').replace(/\D/g, '');
  return Array.from({ length: 6 }, (_, i) => digits[i] || '');
}

export interface ResolvedLedgerView {
  parsed: BookingData;
  raw: Record<string, string>;
  soName: string;
  tlName: string;
  smName: string;
  allocationRef: string;
  engineNo: string;
  stockBlockRef: string;
  vahanAppNo: string;
  approvedDiscount: number;
  requestedDiscount: number;
  discountItems: DiscountLineItem[];
  smTkmShare: number;
  smNipponShare: number;
  discountInvoiceTreatment: DiscountInvoiceTreatment;
  discountInvoiceDeduction: number;
  discountOffInvoice: number;
  isDiscountVerified: boolean;
  discountVerifierName: string;
  discountRemarks: string;
  existingCustomer: 'yes' | 'no' | '';
  regPerm: boolean;
  regTemp: boolean;
  gstYes: boolean;
  commPinDigits: string[];
  permPinDigits: string[];
  tempPinDigits: string[];
  allPayments: LedgerPaymentItem[];
  verifiedPaymentsTotal: number;
  regStage1: Partial<RegistrationStage1Data> | null;
  regStage2: Partial<RegistrationStage2Data> | null;
  customerPhotoDocId: string | null;
  prices: {
    exShowroom: number;
    tcs: number;
    insurance: number;
    roadTax: number;
    extendedWarranty: number;
    smiles: number;
    rtoFees: number;
    fastag: number;
    vtd: number;
    basicAcc: number;
    tempFee: number;
    totalA: number;
    accessoriesB: number;
    grandTotalC: number;
  };
  excessRefund: number;
  bookingDateStr: string;
  deliveryDateStr: string;
  daysHeld: number | null;
  effectiveInterestDays: number | null;
  docChecklist: Array<{ num: number; label: string; status: 'yes' | 'no' | 'blank'; remark: string }>;
  isSmApproved: boolean;
  isTlApproved: boolean;
  isAccountsCleared: boolean;
  isInsuranceIssued: boolean;
  isSecurityChecked: boolean;
}

export function resolveLedgerViewModel(props: CustomerFileLedgerProps): ResolvedLedgerView {
  const parsed = bookingData(props.booking.data);
  const raw =
    props.booking.data && typeof props.booking.data === 'object' && !Array.isArray(props.booking.data)
      ? (props.booking.data as Record<string, string>)
      : {};

  const f20 = props.savedForm20 || undefined;
  const sub = props.submission || undefined;
  const regStage1 = (sub?.registration_stage1_data as Partial<RegistrationStage1Data> | null) || null;
  const regStage2 = (sub?.registration_stage2_data as Partial<RegistrationStage2Data> | null) || null;
  const prep = props.prep || undefined;
  const pol = props.insurancePolicy || undefined;
  const acc = props.accountsRecord || undefined;
  const acs = props.accessoriesRecord || undefined;
  const del = props.deliveryRecord || undefined;

  const allocationRef =
    sub?.allocation_ref ||
    f20?.chassis_no ||
    raw.allocation_ref ||
    '';

  const engineNo =
    f20?.engine_no ||
    sub?.engine_no ||
    raw.engine_no ||
    (prep?.engine_no ? String(prep.engine_no) : '');

  const stockBlockRef = sub?.stock_block_ref || '';
  const vahanAppNo = prep?.vahan_app_no ? String(prep.vahan_app_no) : '';

  const soName = props.booking.so_name || raw.so_name || '';
  const tlName =
    parsed.tl_name ||
    (sub as Record<string, unknown> | undefined)?.tl_approver_name as string ||
    '';
  const smName =
    sub?.discount_verifier_name ||
    sub?.allocator_name ||
    sub?.sm_approver_name ||
    raw.sm_signer_name ||
    '';

  const isTlApproved = Boolean(
    (sub as Record<string, unknown> | undefined)?.tl_approved_at ||
      raw.tl_approved_at ||
      ['sm_review', 'allocated', 'bo_review'].includes(props.booking.state || '')
  );
  const isSmApproved = Boolean(
    sub?.discount_verified_at ||
      allocationRef ||
      sub?.sm_approved_at ||
      sub?.allocated_at ||
      raw.sm_signed_at
  );

  const regTemp = parsed.registration_type === 'temporary';
  const regPerm = !regTemp;
  const gstYes = parsed.gst_billing === 'yes';

  const commPinDigits = splitPinDigits(parsed.pin);
  const permPinDigits = splitPinDigits(regStage1?.permanent_pin || parsed.registration_pin || parsed.pin);
  const tempPinDigits = splitPinDigits(
    (regStage1?.temporary_same_as_permanent ? regStage1?.permanent_pin : regStage1?.temporary_pin) ||
      regStage1?.temporary_pin ||
      regStage1?.permanent_pin ||
      parsed.pin,
  );

  const basePayments =
    props.payments && props.payments.length > 0
      ? props.payments
      : props.advancePayment
      ? [props.advancePayment]
      : [];

  const allPayments = [...basePayments].reverse();
  const verifiedPaymentsTotal = allPayments.reduce((sum, p) => {
    const amt = typeof p.amount === 'number' ? p.amount : Number(String(p.amount).replace(/,/g, ''));
    return sum + (Number.isFinite(amt) ? amt : 0);
  }, 0);

  const numVal = (v: unknown) => {
    if (v === null || v === undefined || v === '') return 0;
    const n = Number(String(v).replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
  };

  const exShowroom = numVal(acc?.ex_showroom_amount ?? regStage2?.ex_showroom);
  const tcs = numVal(acc?.tcs_amount ?? regStage2?.tcs);
  const insurance = numVal(pol?.premium_amount ?? regStage2?.insurance);
  const roadTax = numVal(acc?.road_tax_amount ?? regStage2?.road_tax);
  const extendedWarranty = numVal(regStage2?.extended_warranty);
  const smiles = numVal(regStage2?.smiles);
  const rtoFees = numVal(regStage2?.rto_fees);
  const fastag = numVal(acc?.fastag_security_deposit ?? regStage2?.fastag);
  const vtd = numVal(regStage2?.vtd);
  const basicAcc = numVal(regStage2?.basic_acc);
  const tempFee = numVal(regStage2?.temp_fee);
  const totalA = exShowroom + tcs + insurance + roadTax + extendedWarranty + smiles + rtoFees + fastag + vtd + basicAcc + tempFee;
  const accessoriesB = numVal(acs?.total_bill_amount);
  const grandTotalC = totalA + accessoriesB;
  const approvedDiscount = sub?.discount_verified_at
    ? numVal(sub.approved_discount)
    : numVal(regStage2?.discounts_e) || numVal(props.financeLedger?.dealer_discount);
  const requestedDiscount = numVal(parsed.requested_discount || sub?.proposed_discount);
  const discountItems = normalizeDiscountItems(
    sub?.discount_items ?? regStage2?.discount_items ?? parsed.discount_items,
    approvedDiscount || requestedDiscount,
  );
  const smTkmShare = sub?.discount_verified_at ? numVal(sub.sm_tkm_share) : 0;
  const smNipponShare = sub?.discount_verified_at
    ? numVal(sub.sm_nippon_share ?? approvedDiscount)
    : approvedDiscount;
  const discountInvoiceTreatment = normalizeInvoiceTreatment(sub?.discount_invoice_treatment);
  const computedInv = computeInvoiceAmounts(
    approvedDiscount,
    discountInvoiceTreatment,
    sub?.discount_invoice_deduction ?? undefined,
  );
  const discountInvoiceDeduction = sub?.discount_verified_at
    ? (sub.discount_invoice_deduction !== null && sub.discount_invoice_deduction !== undefined
        ? numVal(sub.discount_invoice_deduction)
        : computedInv.invoiceDeduction)
    : approvedDiscount;
  const discountOffInvoice = sub?.discount_verified_at
    ? (sub.discount_off_invoice !== null && sub.discount_off_invoice !== undefined
        ? numVal(sub.discount_off_invoice)
        : computedInv.offInvoice)
    : 0;
  const isDiscountVerified = Boolean(sub?.discount_verified_at);
  const discountVerifierName = sub?.discount_verifier_name || '';
  const discountRemarks = regStage2?.other_remarks || sub?.discount_remarks || parsed.discount_notes || '';
  const existingCustomer =
    regStage2?.existing_customer === 'yes' || parsed.existing_customer === 'yes'
      ? 'yes'
      : regStage2?.existing_customer === 'no' || parsed.existing_customer === 'no'
      ? 'no'
      : '';

  const totalWithDiscountF = verifiedPaymentsTotal + discountInvoiceDeduction;
  const excessRefund =
    grandTotalC > 0 && totalWithDiscountF > grandTotalC ? totalWithDiscountF - grandTotalC : 0;

  const bookingDateStr = formatLedgerFullDate(parsed.booking_date);
  const deliveryDateStr = del?.delivered_at
    ? formatLedgerFullDate(String(del.delivered_at))
    : regStage1?.delivery_date
    ? formatLedgerFullDate(regStage1.delivery_date)
    : '';

  let daysHeld: number | null = null;
  let effectiveInterestDays: number | null = null;
  if (parsed.booking_date && del?.delivered_at) {
    const start = new Date(parsed.booking_date).getTime();
    const end = new Date(String(del.delivered_at)).getTime();
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      daysHeld = Math.round((end - start) / 86400000);
      effectiveInterestDays = Math.max(0, daysHeld - 7);
    }
  }

  const readyKinds = new Set<string>(
    (props.docs || []).filter(d => d.status === 'ready' && d.kind).map(d => String(d.kind))
  );
  if (props.aadhaarDoc) readyKinds.add('aadhaar');
  if (props.panDoc) readyKinds.add('pan');
  if (props.form20Doc) readyKinds.add('form20');
  if (props.form21Doc) readyKinds.add('form21');
  if (props.form22Doc) readyKinds.add('form22');
  if (props.form34Doc) readyKinds.add('form34');
  if (props.insurancePolicyDoc) readyKinds.add('insurance_policy');

  const isHypothecated = Boolean(f20?.agreement_type && f20.agreement_type !== 'none');

  const docChecklist: Array<{ num: number; label: string; status: 'yes' | 'no' | 'blank'; remark: string }> = [
    { num: 1, label: 'BOOKING FORM (DULY FILLED & SIGNED)', status: 'yes', remark: parsed.booking_number || '' },
    { num: 2, label: 'COMMITMENT CHECKLIST', status: isTlApproved ? 'yes' : 'blank', remark: '' },
    {
      num: 3,
      label: 'FINANCE PROPOSAL FORM',
      status: isHypothecated ? 'yes' : 'no',
      remark: isHypothecated ? f20?.financier_name || '' : '',
    },
    {
      num: 4,
      label: 'ACCESSORY ORDER FORM',
      status: accessoriesB > 0 || acs?.bill_number ? 'yes' : 'blank',
      remark: acs?.bill_number ? String(acs.bill_number) : '',
    },
    { num: 5, label: 'ADDRESS PROOF (XEROX / ORIGINAL)', status: readyKinds.has('aadhaar') ? 'yes' : 'blank', remark: readyKinds.has('aadhaar') ? 'Aadhaar Attached' : '' },
    { num: 6, label: 'REGISTRATION / RELEASE BANK LETTER', status: isHypothecated ? 'blank' : 'no', remark: '' },
    { num: 7, label: 'PAN CARD / FORM 60', status: readyKinds.has('pan') ? 'yes' : 'blank', remark: f20?.pan_number || '' },
    {
      num: 8,
      label: 'RECEIPTS FOR PAYMENTS',
      status: allPayments.length > 0 ? 'yes' : 'blank',
      remark: allPayments.length > 0 ? `${allPayments.length} receipt(s)` : '',
    },
    { num: 9, label: 'AUTHORISATION LETTER', status: 'blank', remark: '' },
    { num: 10, label: 'ADDRESS CHANGE REQUEST LETTER', status: 'blank', remark: '' },
    {
      num: 11,
      label: 'INSURANCE',
      status: Boolean(pol?.policy_number) || readyKinds.has('insurance_policy') ? 'yes' : 'blank',
      remark: pol?.policy_number ? String(pol.policy_number) : '',
    },
    {
      num: 12,
      label: 'FORM 20',
      status: readyKinds.has('form20') || Boolean(prep?.form20_signed) ? 'yes' : 'blank',
      remark: readyKinds.has('form20') ? 'Signed' : f20 ? 'Drafted' : '',
    },
    {
      num: 13,
      label: 'FORM 21',
      status: readyKinds.has('form21') ? 'yes' : 'blank',
      remark: readyKinds.has('form21') ? 'Signed' : props.savedFormsData?.form21 ? 'Drafted' : '',
    },
    {
      num: 14,
      label: 'FORM 22',
      status: readyKinds.has('form22') ? 'yes' : 'blank',
      remark: readyKinds.has('form22') ? 'Signed' : props.savedFormsData?.form22 ? 'Drafted' : '',
    },
    { num: 15, label: 'EXISTING VEHICLE RC COPY', status: 'blank', remark: '' },
    {
      num: 16,
      label: 'PASSPORT SIZE PHOTOGRAPH',
      status: readyKinds.has('customer_photo') || Boolean(regStage1?.customer_photo_document_id) ? 'yes' : 'blank',
      remark: readyKinds.has('customer_photo') || regStage1?.customer_photo_document_id ? 'Attached' : '',
    },
  ];
  const customerPhotoDoc = (props.docs || []).find(d => d.kind === 'customer_photo' && d.status === 'ready');
  const customerPhotoDocId = customerPhotoDoc?.id || regStage1?.customer_photo_document_id || null;

  const isAccountsCleared = Boolean(prep?.accounts_completed_at || acc?.status === 'cleared' || acc?.invoice_number);
  const isInsuranceIssued = Boolean(prep?.insurance_completed_at || pol?.status === 'issued' || pol?.policy_number);
  const isSecurityChecked = Boolean(del?.gate_pass_no || del?.security_file_returned_at || del?.delivered_at);

  return {
    parsed,
    raw,
    soName,
    tlName,
    smName,
    allocationRef,
    engineNo,
    stockBlockRef,
    vahanAppNo,
    approvedDiscount,
    requestedDiscount,
    discountItems,
    smTkmShare,
    smNipponShare,
    discountInvoiceTreatment,
    discountInvoiceDeduction,
    discountOffInvoice,
    isDiscountVerified,
    discountVerifierName,
    discountRemarks,
    existingCustomer,
    regPerm,
    regTemp,
    gstYes,
    commPinDigits,
    permPinDigits,
    tempPinDigits,
    allPayments,
    verifiedPaymentsTotal,
    prices: {
      exShowroom,
      tcs,
      insurance,
      roadTax,
      extendedWarranty,
      smiles,
      rtoFees,
      fastag,
      vtd,
      basicAcc,
      tempFee,
      totalA,
      accessoriesB,
      grandTotalC,
    },
    regStage1,
    regStage2,
    customerPhotoDocId,
    excessRefund,
    bookingDateStr,
    deliveryDateStr,
    daysHeld,
    effectiveInterestDays,
    docChecklist,
    isSmApproved,
    isTlApproved,
    isAccountsCleared,
    isInsuranceIssued,
    isSecurityChecked,
  };
}
