export const CORE_KYC_KINDS = ['aadhaar', 'pan'] as const;

export const EXTRA_KYC_TYPES = [
  { key: 'driving_licence', label: 'Driving Licence' },
  { key: 'passport', label: 'Passport' },
  { key: 'voter_id', label: 'Voter ID' },
  { key: 'address_proof', label: 'Address Proof' },
  { key: 'gst_certificate', label: 'GST Certificate' },
] as const;

export type CoreKycKind = (typeof CORE_KYC_KINDS)[number];
export type ExtraKycKind = (typeof EXTRA_KYC_TYPES)[number]['key'];
export type AnyKycKind = CoreKycKind | ExtraKycKind;

export const EXTRA_KYC_KIND_SET = new Set<string>(EXTRA_KYC_TYPES.map((t) => t.key));

export function kycKindLabel(kind: string): string {
  if (kind === 'aadhaar') return 'Aadhaar';
  if (kind === 'pan') return 'PAN';
  const match = EXTRA_KYC_TYPES.find((t) => t.key === kind);
  return match ? match.label : kind;
}
