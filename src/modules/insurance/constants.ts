export const TIB_PORTAL_URL =
  process.env.NEXT_PUBLIC_TIB_PORTAL_URL || 'https://tib-portal.example.invalid';

export const FIXED_INSURANCE_COMPANY = 'Toyota Insurance Broker';

export const INSURANCE_COMPANY_OPTIONS = [
  { value: 'Toyota Insurance (TATA AIG)', label: 'Toyota Insurance · TATA AIG' },
  { value: 'Toyota Insurance (ICICI Lombard)', label: 'Toyota Insurance · ICICI Lombard' },
  { value: 'Toyota Insurance (Bajaj Allianz)', label: 'Toyota Insurance · Bajaj Allianz' },
  { value: 'Toyota Insurance (HDFC ERGO)', label: 'Toyota Insurance · HDFC ERGO' },
  { value: 'Toyota Insurance (New India Assurance)', label: 'Toyota Insurance · New India Assurance' },
  { value: 'Toyota Insurance (SBI General)', label: 'Toyota Insurance · SBI General' },
  { value: 'Toyota Insurance (Cholamandalam MS)', label: 'Toyota Insurance · Cholamandalam MS' },
  { value: FIXED_INSURANCE_COMPANY, label: FIXED_INSURANCE_COMPANY },
] as const;

export const POLICY_TENURE_OPTIONS = [
  { value: '1_3', label: '1 + 3 (1 Yr OD + 3 Yr TP)' },
  { value: '3_3', label: '3 + 3 (3 Yr OD + 3 Yr TP)' },
  { value: '1_1', label: '1 + 1 (Annual Comprehensive)' },
  { value: '1_5', label: '1 + 5 (Two-Wheeler / Special)' },
  { value: 'standalone_od', label: 'Standalone OD (Own Damage)' },
] as const;

export const INSURANCE_COVERAGE_OPTIONS = [
  { value: 'bumper_to_bumper', label: 'Bumper to Bumper (Zero Dep)' },
  { value: 'bumper_to_bumper_rti', label: 'Bumper to Bumper + RTI & Engine' },
  { value: 'comprehensive', label: 'Comprehensive (Standard)' },
  { value: 'third_party', label: 'Third Party Only (TP)' },
] as const;

export const EXTERNAL_INSURANCE_REASONS = [
  {
    value: 'lower_external_quote',
    label: 'Lower Premium Quote Outside',
    hint: 'Customer produced cheaper quote from outside broker / online portal',
  },
  {
    value: 'ncb_retention_existing_insurer',
    label: 'Existing Insurer / NCB Retention',
    hint: 'Transferring existing No Claim Bonus (NCB) or loyal family insurer',
  },
  {
    value: 'corporate_fleet_tieup',
    label: 'Corporate / Group / Fleet Policy',
    hint: 'Company-wide group motor policy or fleet tie-up',
  },
  {
    value: 'customer_relative_agent',
    label: 'Customer Preferred / Known Agent',
    hint: 'Insured via personal agent, relative, or bank-bundled insurance',
  },
] as const;

export function getPolicyTenureLabel(value: string | null | undefined): string {
  return POLICY_TENURE_OPTIONS.find((item) => item.value === value)?.label ?? (value || '1 + 3');
}

export function getCoverageTypeLabel(value: string | null | undefined): string {
  return (
    INSURANCE_COVERAGE_OPTIONS.find((item) => item.value === value)?.label ??
    (value || 'Bumper to Bumper')
  );
}

export function getExternalReasonLabel(value: string | null | undefined): string {
  return EXTERNAL_INSURANCE_REASONS.find((item) => item.value === value)?.label ?? (value || 'External');
}
