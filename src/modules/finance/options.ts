export type FinanceDealType = 'in_house' | 'cash' | 'outer';

export const FINANCE_TYPE_META: Record<
  FinanceDealType,
  { label: string; tag?: string; hint: string }
> = {
  in_house: {
    label: 'In-House Finance',
    hint: 'Arranged via Nippon Toyota tie-up financiers; eligible for payout commission & subvention.',
  },
  cash: {
    label: 'Cash Purchase',
    hint: 'Customer is paying 100% directly without dealer or outside auto finance.',
  },
  outer: {
    label: 'Outer Finance',
    hint: 'Customer arranged loan independently through an external bank or branch.',
  },
};

export const CASH_PURCHASE_REASONS = [
  { value: 'own_funds', label: 'Customer own funds / self-financed' },
  { value: 'avoid_interest', label: 'Avoiding loan interest & processing charges' },
  { value: 'corporate_direct', label: 'Company / corporate direct purchase' },
  { value: 'od_fd_liquidity', label: 'Existing OD / FD / business liquidity' },
  { value: 'instant_settlement', label: 'Prefers direct 1-shot RTGS / cheque settlement' },
  { value: 'loan_ineligible', label: 'Unable to obtain loan sanction / low CIBIL' },
  { value: 'other', label: 'Other reason (specify in comments)' },
] as const;

export const OUTER_FINANCE_BANKS = [
  { value: 'State Bank of India (SBI)', label: 'State Bank of India (SBI)' },
  { value: 'HDFC Bank', label: 'HDFC Bank' },
  { value: 'ICICI Bank', label: 'ICICI Bank' },
  { value: 'Federal Bank', label: 'Federal Bank' },
  { value: 'Axis Bank', label: 'Axis Bank' },
  { value: 'South Indian Bank', label: 'South Indian Bank' },
  { value: 'Canara Bank', label: 'Canara Bank' },
  { value: 'Bank of Baroda', label: 'Bank of Baroda' },
  { value: 'Union Bank of India', label: 'Union Bank of India' },
  { value: 'Kotak Mahindra Bank / Prime', label: 'Kotak Mahindra Bank / Prime' },
  { value: 'IndusInd Bank', label: 'IndusInd Bank' },
  { value: 'Kerala Bank / Co-operative Bank', label: 'Kerala Bank / Co-operative Bank' },
  { value: 'Employer / PSU Society Loan', label: 'Employer / PSU Society Loan' },
  { value: 'Other Bank / NBFC', label: 'Other Bank / NBFC' },
] as const;

export const OUTER_FINANCE_REASONS = [
  { value: 'lower_roi', label: 'Lower interest rate (ROI %) offered outside' },
  { value: 'lower_fees', label: 'Zero / lower processing fee & foreclosure terms' },
  { value: 'existing_bank_relation', label: 'Existing salary / business banking relationship' },
  { value: 'employer_tieup', label: 'Corporate / PSU / government employee tie-up scheme' },
  { value: 'higher_ltv_tenure', label: 'Higher loan-to-value (LTV) or longer tenure outside' },
  { value: 'faster_sanction', label: 'Already pre-approved / instant sanction with own bank' },
  { value: 'other', label: 'Other reason (specify in comments)' },
] as const;

export const DISBURSEMENT_METHOD_OPTIONS = [
  { value: 'finance_do', label: 'Financier DO' },
  { value: 'neft_rtgs', label: 'Bank NEFT / RTGS' },
  { value: 'cheque', label: 'DD / Cheque' },
] as const;

export function labelForReason(
  type: FinanceDealType | null | undefined,
  reasonValue: string | null | undefined,
): string {
  if (!reasonValue) return '';
  if (type === 'cash') {
    return CASH_PURCHASE_REASONS.find(r => r.value === reasonValue)?.label || reasonValue;
  }
  if (type === 'outer') {
    return OUTER_FINANCE_REASONS.find(r => r.value === reasonValue)?.label || reasonValue;
  }
  return reasonValue;
}
