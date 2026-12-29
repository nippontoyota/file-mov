import type { BookingData } from '@/modules/bookings/fields';
import { formatHypothecation, parseHypothecation } from '@/lib/bank-branch-format';
import {
  formatDiscountSummary,
  normalizeDiscountItems,
  sumDiscountItems,
  type DiscountLineItem,
} from './discounts';

export interface RegistrationStage1Data {
  customer_name: string;
  relation_designation: string;
  rto_name: string;
  perm_addr_1?: string;
  perm_addr_2?: string;
  perm_addr_3?: string;
  perm_addr_4?: string;
  permanent_address: string;
  permanent_pin: string;
  temporary_same_as_permanent: boolean;
  temp_addr_1?: string;
  temp_addr_2?: string;
  temp_addr_3?: string;
  temp_addr_4?: string;
  temporary_address: string;
  temporary_pin: string;
  model: string;
  suffix: string;
  colour: string;
  mobile_aadhaar: string;
  mobile_fastag: string;
  email: string;
  aadhaar_no: string;
  pan_no: string;
  finance_source: 'dlr_dsa' | 'customer';
  hypothecation: string;
  hypothecation_bank?: string;
  hypothecation_branch?: string;
  insurance_provider: 'nippon' | 'direct';
  insurance_usage: 'private' | 'taxi';
  insurance_ncb: 'yes' | 'no';
  insurance_ncb_pct: string;
  insurance_special_request: string;
  driving_licence_no: string;
  nominee_name: string;
  nominee_age: string;
  nominee_relation: string;
  delivery_date: string;
  delivery_time: string;
  discount_details: string;
  ctdms_invoice_no?: string;
  customer_photo_document_id?: string | null;
  driving_licence_document_id?: string | null;
}

export interface ComplimentaryLineItem {
  particulars: string;
  amount: number;
}

export interface RegistrationStage2Data {
  ex_showroom: number;
  tcs: number;
  insurance: number;
  road_tax: number;
  extended_warranty: number;
  smiles: number;
  rto_fees: number;
  fastag: number;
  vtd: number;
  basic_acc: number;
  temp_fee: number;
  total_a: number;
  discounts_e: number;
  discount_items?: DiscountLineItem[];
  cash_vas_amount: number;
  existing_customer: 'yes' | 'no';
  no_of_vehicle: string;
  complimentary_items: ComplimentaryLineItem[];
  additional_discount: number;
  source_of_enquiry: string;
  referred_by: string;
  taxi_pvt: string;
  other_remarks: string;
}

export const KERALA_RTO_OPTIONS = [
  'KL-07 Ernakulam',
  'KL-41 Aluva',
  'KL-17 Muvattupuzha',
  'KL-40 Perumbavoor',
  'KL-42 North Paravur',
  'KL-43 Mattancherry',
  'KL-39 Tripunithura',
  'KL-63 Angamaly',
  'KL-44 Kothamangalam',
  'KL-38 Thodupuzha',
  'KL-06 Idukki',
  'KL-08 Thrissur',
  'KL-45 Irinjalakuda',
  'KL-46 Chavakkad',
  'KL-47 Kodungallur',
  'KL-64 Chalakudy',
  'KL-05 Kottayam',
  'KL-33 Changanassery',
  'KL-34 Kanjirappally',
  'KL-35 Pala',
  'KL-36 Vaikom',
  'KL-04 Alappuzha',
  'KL-32 Cherthala',
  'KL-29 Kayamkulam',
  'KL-30 Chengannur',
  'KL-01 Thiruvananthapuram',
  'KL-02 Kollam',
  'KL-03 Pathanamthitta',
  'KL-09 Palakkad',
  'KL-10 Malappuram',
  'KL-11 Kozhikode',
  'KL-12 Wayanad',
  'KL-13 Kannur',
  'KL-14 Kasaragod',
] as const;

export function splitAddressInto4Lines(
  full?: string | null,
  explicit?: readonly [string?, string?, string?, string?],
): [string, string, string, string] {
  const e1 = (explicit?.[0] || '').trim();
  const e2 = (explicit?.[1] || '').trim();
  const e3 = (explicit?.[2] || '').trim();
  const e4 = (explicit?.[3] || '').trim();
  if (e1 || e2 || e3 || e4) {
    return [e1, e2, e3, e4];
  }
  const raw = (full || '').trim();
  if (!raw) return ['', '', '', ''];
  const parts = raw
    .split(/\r?\n|,/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 4) {
    return [parts[0] || '', parts[1] || '', parts[2] || '', parts[3] || ''];
  }
  return [parts[0], parts[1], parts[2], parts.slice(3).join(', ')];
}

export function join4AddressLines(lines: readonly string[]): string {
  return lines
    .map((l) => (l || '').trim())
    .filter(Boolean)
    .join(', ');
}

export function normalizeKeralaRto(raw?: string | null): string {
  const clean = (raw || '').trim();
  if (!clean) return 'KL-07 Ernakulam';
  const upper = clean.toUpperCase();
  const matched = KERALA_RTO_OPTIONS.find((opt) => {
    const optUpper = opt.toUpperCase();
    const namePart = optUpper.replace(/^KL-\d+\s+/, '');
    return optUpper === upper || namePart === upper;
  });
  return matched || clean;
}

export const DELIVERY_TIME_SLOTS = [
  '09:30 AM',
  '10:00 AM',
  '10:30 AM',
  '11:00 AM',
  '11:30 AM',
  '12:00 PM',
  '02:00 PM',
  '02:30 PM',
  '03:00 PM',
  '03:30 PM',
  '04:00 PM',
  '04:30 PM',
  '05:00 PM',
] as const;

function pickNonEmptyDiscountItems(...sources: unknown[]): DiscountLineItem[] {
  for (const src of sources) {
    const items = normalizeDiscountItems(src);
    if (items.length > 0) return items;
  }
  return [];
}

function pickPositiveDiscountScalar(...values: unknown[]): number {
  for (const val of values) {
    const num = Number(val || 0);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 0;
}

export function calculateAutoTcs(exShowroom: number): number {
  if (!Number.isFinite(exShowroom) || exShowroom <= 1000000) return 0;
  return Math.round(exShowroom * 0.01);
}

export function buildDefaultStage1(params: {
  bookingData: BookingData;
  raw?: Record<string, unknown>;
  financeType?: string | null;
  outerFinanceBank?: string | null;
  tlConfirmedDeliveryDate?: string | null;
  savedStage1?: Partial<RegistrationStage1Data> | null;
  ctdmsInvoiceNo?: string | null;
  customerPhotoDocId?: string | null;
  drivingLicenceDocId?: string | null;
  approvedDiscount?: number | string | null;
  proposedDiscount?: number | string | null;
  submissionDiscountItems?: unknown;
  discountRemarks?: string | null;
}): RegistrationStage1Data {
  const {
    bookingData: d,
    financeType,
    outerFinanceBank,
    tlConfirmedDeliveryDate,
    savedStage1,
    ctdmsInvoiceNo,
    customerPhotoDocId,
    drivingLicenceDocId,
    approvedDiscount,
    proposedDiscount,
    submissionDiscountItems,
    discountRemarks,
  } = params;

  const permAddress = savedStage1?.permanent_address || d.registration_address || d.communication_address || '';
  const permPin = savedStage1?.permanent_pin || d.registration_pin || d.pin || '';
  const tempSame = savedStage1?.temporary_same_as_permanent ?? true;

  let defaultFinSource: 'dlr_dsa' | 'customer' = financeType === 'in_house' ? 'dlr_dsa' : 'customer';
  if (savedStage1?.finance_source === 'dlr_dsa' || savedStage1?.finance_source === 'customer') {
    defaultFinSource = savedStage1.finance_source;
  }

  let defaultHypo = savedStage1?.hypothecation || d.financier_name || '';
  if (!defaultHypo) {
    if (financeType === 'cash') defaultHypo = 'CASH PURCHASE';
    else if (financeType === 'outer' && outerFinanceBank) defaultHypo = outerFinanceBank;
  }
  const parsedBankBranch = parseHypothecation(
    defaultHypo,
    savedStage1?.hypothecation_bank || (financeType === 'cash' ? 'CASH PURCHASE' : d.financier_name || outerFinanceBank || ''),
    savedStage1?.hypothecation_branch || d.financier_branch || '',
  );
  const formattedHypo =
    savedStage1?.hypothecation?.trim() ||
    formatHypothecation(parsedBankBranch.bank, parsedBankBranch.branch) ||
    defaultHypo;

  const fallbackDiscountScalar = pickPositiveDiscountScalar(
    approvedDiscount,
    proposedDiscount,
    d.requested_discount,
  );
  const directItems = pickNonEmptyDiscountItems(submissionDiscountItems, d.discount_items);
  const resolvedDiscountItems =
    directItems.length > 0
      ? directItems
      : normalizeDiscountItems(undefined, fallbackDiscountScalar);
  const resolvedDiscountSummary = formatDiscountSummary(resolvedDiscountItems);
  const defaultDiscountDetails =
    savedStage1?.discount_details ||
    resolvedDiscountSummary ||
    discountRemarks ||
    d.discount_notes ||
    (fallbackDiscountScalar > 0
      ? `Rs. ${fallbackDiscountScalar.toLocaleString('en-IN')}`
      : '');

  const permLines = splitAddressInto4Lines(permAddress, [
    savedStage1?.perm_addr_1,
    savedStage1?.perm_addr_2,
    savedStage1?.perm_addr_3,
    savedStage1?.perm_addr_4,
  ]);
  const joinedPermAddr = join4AddressLines(permLines) || permAddress;
  const rawTempAddr = savedStage1?.temporary_address || (tempSame ? joinedPermAddr : '');
  const tempLines = tempSame
    ? permLines
    : splitAddressInto4Lines(rawTempAddr, [
        savedStage1?.temp_addr_1,
        savedStage1?.temp_addr_2,
        savedStage1?.temp_addr_3,
        savedStage1?.temp_addr_4,
      ]);
  const joinedTempAddr = join4AddressLines(tempLines) || rawTempAddr;
  const unifiedMobile = savedStage1?.mobile_aadhaar || savedStage1?.mobile_fastag || d.mobile || '';
  return {
    customer_name: savedStage1?.customer_name || d.registration_name || d.customer_name || '',
    relation_designation: savedStage1?.relation_designation || '',
    rto_name: normalizeKeralaRto(savedStage1?.rto_name),
    perm_addr_1: permLines[0],
    perm_addr_2: permLines[1],
    perm_addr_3: permLines[2],
    perm_addr_4: permLines[3],
    permanent_address: joinedPermAddr,
    permanent_pin: permPin,
    temporary_same_as_permanent: tempSame,
    temp_addr_1: tempLines[0],
    temp_addr_2: tempLines[1],
    temp_addr_3: tempLines[2],
    temp_addr_4: tempLines[3],
    temporary_address: joinedTempAddr,
    temporary_pin: tempSame ? permPin : savedStage1?.temporary_pin || '',
    model: savedStage1?.model || d.registration_model || d.model || '',
    suffix: savedStage1?.suffix || d.registration_suffix || d.suffix_1 || '',
    colour: savedStage1?.colour || d.registration_colour || d.colour_1 || '',
    mobile_aadhaar: unifiedMobile,
    mobile_fastag: unifiedMobile,
    email: savedStage1?.email || d.email || '',
    aadhaar_no: savedStage1?.aadhaar_no || '',
    pan_no: savedStage1?.pan_no || '',
    finance_source: defaultFinSource,
    hypothecation: formattedHypo,
    hypothecation_bank: parsedBankBranch.bank,
    hypothecation_branch: parsedBankBranch.branch,
    insurance_provider: savedStage1?.insurance_provider === 'direct' ? 'direct' : 'nippon',
    insurance_usage: savedStage1?.insurance_usage === 'taxi' ? 'taxi' : 'private',
    insurance_ncb: savedStage1?.insurance_ncb === 'yes' ? 'yes' : 'no',
    insurance_ncb_pct: savedStage1?.insurance_ncb_pct || '',
    insurance_special_request: savedStage1?.insurance_special_request || '',
    driving_licence_no: savedStage1?.driving_licence_no || '',
    nominee_name: savedStage1?.nominee_name || d.nominee_name || '',
    nominee_age: savedStage1?.nominee_age || '',
    nominee_relation: savedStage1?.nominee_relation || d.nominee_relation || '',
    delivery_date: savedStage1?.delivery_date || tlConfirmedDeliveryDate || d.likely_delivery_date || '',
    delivery_time: savedStage1?.delivery_time || '',
    discount_details: defaultDiscountDetails,
    customer_photo_document_id: savedStage1?.customer_photo_document_id || customerPhotoDocId || null,
    driving_licence_document_id: savedStage1?.driving_licence_document_id || drivingLicenceDocId || null,
    ctdms_invoice_no: savedStage1?.ctdms_invoice_no || ctdmsInvoiceNo || '',
  };
}

export function buildDefaultStage2(params: {
  bookingData: BookingData;
  savedStage2?: Partial<RegistrationStage2Data> | null;
  savedStage1?: Partial<RegistrationStage1Data> | null;
  accountsRecord?: {
    ex_showroom_amount?: number | string | null;
    tcs_amount?: number | string | null;
    road_tax_amount?: number | string | null;
    fastag_security_deposit?: number | string | null;
  } | null;
  insurancePremium?: number | string | null;
  approvedDiscount?: number | string | null;
  proposedDiscount?: number | string | null;
  submissionDiscountItems?: unknown;
  discountRemarks?: string | null;
}): RegistrationStage2Data {
  const { bookingData: d, savedStage2, savedStage1, accountsRecord, insurancePremium, approvedDiscount, proposedDiscount, submissionDiscountItems, discountRemarks } = params;
  const n = (v: unknown) => {
    const val = Number(v || 0);
    return Number.isFinite(val) && val > 0 ? val : 0;
  };

  const exShowroom = n(savedStage2?.ex_showroom ?? accountsRecord?.ex_showroom_amount);
  const tcs = savedStage2?.tcs !== undefined ? n(savedStage2.tcs) : n(accountsRecord?.tcs_amount) || calculateAutoTcs(exShowroom);
  const insurance = n(savedStage2?.insurance ?? insurancePremium);
  const roadTax = n(savedStage2?.road_tax ?? accountsRecord?.road_tax_amount);
  const extendedWarranty = n(savedStage2?.extended_warranty);
  const smiles = n(savedStage2?.smiles);
  const rtoFees = n(savedStage2?.rto_fees);
  const fastag = savedStage2?.fastag !== undefined ? n(savedStage2.fastag) : n(accountsRecord?.fastag_security_deposit) || 500;
  const vtd = n(savedStage2?.vtd);
  const basicAcc = n(savedStage2?.basic_acc);
  const tempFee = n(savedStage2?.temp_fee);

  const compRaw = Array.isArray(savedStage2?.complimentary_items) ? savedStage2.complimentary_items : [];
  const complimentary_items: ComplimentaryLineItem[] = Array.from({ length: 4 }, (_, idx) => ({
    particulars: String(compRaw[idx]?.particulars || ''),
    amount: n(compRaw[idx]?.amount),
  }));

  const fallbackDiscScalar = pickPositiveDiscountScalar(
    savedStage2?.discounts_e,
    approvedDiscount,
    proposedDiscount,
    d.requested_discount,
  );
  const directStage2Items = pickNonEmptyDiscountItems(
    savedStage2?.discount_items,
    submissionDiscountItems,
    d.discount_items,
  );
  const discount_items =
    directStage2Items.length > 0
      ? directStage2Items
      : normalizeDiscountItems(undefined, fallbackDiscScalar);
  const resolvedDiscountsE =
    discount_items.length > 0 ? sumDiscountItems(discount_items) : fallbackDiscScalar;

  return {
    ex_showroom: exShowroom,
    tcs,
    insurance,
    road_tax: roadTax,
    extended_warranty: extendedWarranty,
    smiles,
    rto_fees: rtoFees,
    fastag,
    vtd,
    basic_acc: basicAcc,
    temp_fee: tempFee,
    total_a:
      exShowroom +
      tcs +
      insurance +
      roadTax +
      extendedWarranty +
      smiles +
      rtoFees +
      fastag +
      vtd +
      basicAcc +
      tempFee,
    discounts_e: resolvedDiscountsE,
    discount_items,
    cash_vas_amount: n(savedStage2?.cash_vas_amount),
    existing_customer:
      savedStage2?.existing_customer === 'yes' || d.existing_customer === 'yes' ? 'yes' : 'no',
    no_of_vehicle: savedStage2?.no_of_vehicle || '',
    complimentary_items,
    additional_discount: n(savedStage2?.additional_discount),
    source_of_enquiry: savedStage2?.source_of_enquiry || '',
    referred_by: savedStage2?.referred_by || '',
    taxi_pvt:
      savedStage2?.taxi_pvt ||
      (savedStage1?.insurance_usage === 'taxi' ? 'Taxi' : 'Private'),
    other_remarks: savedStage2?.other_remarks || discountRemarks || d.discount_notes || '',
  };
}

export function getMissingRegistrationApprovalFields(params: {
  stage1: RegistrationStage1Data;
  stage2: RegistrationStage2Data;
  hasAadhaar: boolean;
  hasPan: boolean;
  hasCustomerPhoto: boolean;
  hasDrivingLicence?: boolean;
}): string[] {
  const { stage1: s1, stage2: s2, hasAadhaar, hasPan, hasCustomerPhoto, hasDrivingLicence = true } = params;
  const missing: string[] = [];

  if (!hasCustomerPhoto) missing.push('Customer Photo');
  if (!hasAadhaar) missing.push('Aadhaar Card');
  if (!hasPan) missing.push('PAN Card');
  if (!hasDrivingLicence) missing.push('Driving Licence Copy');

  if (!s1.customer_name.trim()) missing.push('Customer Name');
  if (!s1.relation_designation.trim()) missing.push('S/o - D/o - W/o - Designation');
  if (!s1.rto_name.trim()) missing.push('RTO Name');
  if (!s1.permanent_address.trim()) missing.push('Permanent Address');
  if (!/^\d{6}$/.test(s1.permanent_pin.trim())) missing.push('Permanent PIN');
  const tempAddr = s1.temporary_same_as_permanent ? s1.permanent_address : s1.temporary_address;
  const tempPin = s1.temporary_same_as_permanent ? s1.permanent_pin : s1.temporary_pin;
  if (!tempAddr.trim()) missing.push('Temporary Address');
  if (!/^\d{6}$/.test(tempPin.trim())) missing.push('Temporary PIN');
  if (!s1.mobile_aadhaar.trim()) missing.push('Phone Number (Aadhaar & FASTag)');
  if (!s1.email.trim()) missing.push('E-mail');
  if (!s1.aadhaar_no.trim()) missing.push('Aadhaar Number');
  if (!s1.pan_no.trim()) missing.push('PAN No.');
  if (!s1.driving_licence_no.trim()) missing.push('Driving Licence No.');
  if (!s1.hypothecation.trim()) missing.push('Hypothecation');
  if (s1.insurance_ncb === 'yes' && !s1.insurance_ncb_pct.trim()) missing.push('NCB %');
  if (!s1.nominee_name.trim()) missing.push('Nominee Name');
  if (!s1.nominee_age.trim()) missing.push('Nominee Age');
  if (!s1.nominee_relation.trim()) missing.push('Nominee Relation');
  if (s1.delivery_date.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(s1.delivery_date.trim())) {
    missing.push('Delivery Date');
  }
  if (!s1.discount_details.trim()) missing.push('Discount Details');
  if (!s1.model.trim()) missing.push('Model');
  if (!s1.suffix.trim()) missing.push('Suffix');
  if (!s1.colour.trim()) missing.push('Colour');

  if ((Number(s2.ex_showroom) || 0) <= 0) missing.push('Ex-Showroom Price');
  if (s1.insurance_provider === 'nippon' && (Number(s2.insurance) || 0) <= 0) {
    missing.push('Insurance Amount');
  }
  if ((Number(s2.road_tax) || 0) <= 0) missing.push('Road Tax');
  if ((Number(s2.rto_fees) || 0) <= 0) missing.push('RTO Fees');
  if ((Number(s2.fastag) || 0) <= 0) missing.push('FASTag');
  if (!s2.no_of_vehicle.trim()) missing.push('No. of Vehicle');
  if (!s2.taxi_pvt.trim()) missing.push('Taxi / Pvt');
  if (!s2.source_of_enquiry.trim()) missing.push('Source of Enquiry');

  return missing;
}
