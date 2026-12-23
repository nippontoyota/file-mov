/**
 * Structured Customer Discount Catalog & Normalization
 *
 * Update `TOP_DISCOUNT_TYPES` or `EXTRA_DISCOUNT_TYPES` below whenever exact
 * dealership / TKM scheme labels are renamed by Nippon Toyota management.
 */

export interface DiscountCatalogEntry {
  key: string;
  label: string;
}

export interface DiscountLineItem {
  key: string;
  label: string;
  amount: number;
}

export type DiscountInvoiceTreatment = 'full' | 'partial' | 'none';

export const TOP_DISCOUNT_TYPES: readonly DiscountCatalogEntry[] = [
  { key: 'ntl', label: 'NTL' },
  { key: 'consumer_scheme', label: 'Consumer Scheme' },
  { key: 'exchange_bonus', label: 'Exchange Bonus' },
] as const;

export const EXTRA_DISCOUNT_TYPES: readonly DiscountCatalogEntry[] = [
  { key: 'loyalty_bonus', label: 'Loyalty Bonus' },
  { key: 'corporate_institutional', label: 'Corporate / Institutional' },
  { key: 'mss_mso_support', label: 'MSS / MSO Support' },
  { key: 'rural_agriculture', label: 'Rural / Agriculture Scheme' },
  { key: 'special_dealer_support', label: 'Special Dealer Support' },
  { key: 'accessories_vas_support', label: 'Accessories / VAS Support' },
  { key: 'other_discount', label: 'Other Discount' },
] as const;

export const ALL_DISCOUNT_TYPES: readonly DiscountCatalogEntry[] = [
  ...TOP_DISCOUNT_TYPES,
  ...EXTRA_DISCOUNT_TYPES,
];

export const INVOICE_TREATMENT_META: Record<
  DiscountInvoiceTreatment,
  { label: string; shortLabel: string; hint: string }
> = {
  full: {
    label: 'Deduct on Invoice (Full)',
    shortLabel: 'Deducted on Invoice',
    hint: 'Entire approved discount is reduced and shown on the customer sales invoice.',
  },
  partial: {
    label: 'Partial Invoice Deduction',
    shortLabel: 'Partial on Invoice',
    hint: 'Selected amount is reduced on the sales invoice; remaining benefit settles off-invoice.',
  },
  none: {
    label: 'Not Shown on Invoice (Off-Invoice)',
    shortLabel: 'Off-Invoice Benefit',
    hint: 'Full billing on customer sales invoice; discount benefit settled off-invoice.',
  },
};

function sanitizeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

/**
 * Parses discount items from raw DB JSON (array or serialized JSON string).
 * Optionally falls back to a legacy scalar requested/discounts_e amount as NTL / General Discount.
 */
export function normalizeDiscountItems(
  raw: unknown,
  legacyScalar?: unknown,
): DiscountLineItem[] {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      parsed = [];
    } else {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        parsed = [];
      }
    }
  }

  const out: DiscountLineItem[] = [];
  const seenKeys = new Set<string>();

  if (Array.isArray(parsed)) {
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const rawLabel = typeof obj.label === 'string' ? obj.label.trim() : '';
      const rawKey = typeof obj.key === 'string' ? obj.key.trim() : '';
      const matchedCatalog = ALL_DISCOUNT_TYPES.find(
        (c) => c.key === rawKey || c.label.toLowerCase() === rawLabel.toLowerCase(),
      );
      const label = (matchedCatalog?.label || rawLabel || rawKey).slice(0, 80);
      const key = sanitizeKey(matchedCatalog?.key || rawKey || label);
      const amount = Math.round(Math.max(0, Number(obj.amount) || 0) * 100) / 100;
      if (!label || amount <= 0 || !key) continue;

      if (seenKeys.has(key)) {
        const existing = out.find((item) => item.key === key);
        if (existing) existing.amount = Math.round((existing.amount + amount) * 100) / 100;
      } else {
        seenKeys.add(key);
        out.push({ key, label, amount });
      }
    }
  }

  if (out.length === 0) {
    const fallbackAmount = Math.round(Math.max(0, Number(legacyScalar) || 0) * 100) / 100;
    if (fallbackAmount > 0) {
      out.push({
        key: TOP_DISCOUNT_TYPES[0].key,
        label: TOP_DISCOUNT_TYPES[0].label,
        amount: fallbackAmount,
      });
    }
  }

  return out;
}

export function sumDiscountItems(items: readonly DiscountLineItem[]): number {
  return Math.round(items.reduce((acc, item) => acc + (Number(item.amount) || 0), 0) * 100) / 100;
}

export function serializeDiscountItems(items: readonly DiscountLineItem[]): string {
  const cleaned = items
    .map((item) => ({
      key: sanitizeKey(item.key || item.label),
      label: item.label.trim().slice(0, 80),
      amount: Math.round(Math.max(0, Number(item.amount) || 0) * 100) / 100,
    }))
    .filter((item) => item.key && item.label && item.amount > 0);
  return JSON.stringify(cleaned);
}

export function formatDiscountSummary(items: readonly DiscountLineItem[]): string {
  const cleaned = items.filter((item) => (Number(item.amount) || 0) > 0);
  if (cleaned.length === 0) return '';
  return cleaned
    .map((item) => `${item.label}: Rs. ${Math.round(item.amount).toLocaleString('en-IN')}`)
    .join(' · ');
}

export function normalizeInvoiceTreatment(value: unknown): DiscountInvoiceTreatment {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (v === 'partial' || v === 'none' || v === 'full') return v;
  return 'full';
}

export function computeInvoiceAmounts(
  approvedDiscount: number,
  treatment: DiscountInvoiceTreatment,
  partialDeduction?: number,
): { invoiceDeduction: number; offInvoice: number } {
  const total = Math.round(Math.max(0, Number(approvedDiscount) || 0) * 100) / 100;
  if (treatment === 'full') {
    return { invoiceDeduction: total, offInvoice: 0 };
  }
  if (treatment === 'none') {
    return { invoiceDeduction: 0, offInvoice: total };
  }
  const ded = Math.round(Math.min(total, Math.max(0, Number(partialDeduction) || 0)) * 100) / 100;
  return {
    invoiceDeduction: ded,
    offInvoice: Math.round((total - ded) * 100) / 100,
  };
}
