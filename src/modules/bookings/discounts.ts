/**
 * Structured Customer Discount Catalog, Normalization & SM Monthly Scheme Rules
 *
 * Update `TOP_DISCOUNT_TYPES` or `EXTRA_DISCOUNT_TYPES` below whenever exact
 * dealership / TKM scheme labels are renamed by Nippon Toyota management.
 */

export interface DiscountCatalogEntry {
  key: string;
  label: string;
  defaultTkmPct?: number;
  requiresProof?: boolean;
  proofLabel?: string;
  autoApplyAllUnits?: boolean;
  maxAmount?: number;
  description?: string;
}

export interface DiscountLineItem {
  key: string;
  label: string;
  amount: number;
}

export type DiscountInvoiceTreatment = 'full' | 'partial' | 'none';
export type SmAuthorityTier = 'within_so' | 'within_tl' | 'within_sm' | 'over_threshold';
export type SmClaimProofStatus = 'not_required' | 'pending_proof' | 'proof_ready' | 'submitted';

export interface SmSchemeRule {
  key: string;
  label: string;
  description?: string;
  max_amount: number;
  tkm_pct: number;
  dealer_pct: number;
  requires_proof: boolean;
  proof_label: string;
  auto_apply_all_units: boolean;
  pinned_to_so?: boolean;
  enabled?: boolean;
}

export interface SmMonthlyMatrixRow {
  id: string;
  branch_id: string;
  month_ym: string;
  model: string;
  suffix: string;
  so_limit: number;
  tl_limit: number;
  sm_limit: number;
  management_budget: number;
  kitty_allowance: number;
  scheme_rules: SmSchemeRule[];
  notes: string | null;
  active: boolean;
  updated_by_name: string | null;
  updated_at: string;
}

export interface SmKittyMonthlyPoolRow {
  branch_id: string;
  month_ym: string;
  opening_balance: number;
  carry_forward_enabled: boolean;
  notes: string | null;
  updated_by_name: string | null;
}

export interface SmKittyLedgerEntryRow {
  id: string;
  month_ym: string;
  booking_id: string | null;
  order_number: string | null;
  customer_name: string | null;
  model: string | null;
  suffix: string | null;
  entry_type: string;
  amount: number;
  threshold_limit: number;
  approved_discount: number;
  tkm_share: number;
  dealer_scheme_share: number;
  subvention_share: number;
  notes: string | null;
  actor_name: string | null;
  created_at: string;
}

export const TOP_DISCOUNT_TYPES: readonly DiscountCatalogEntry[] = [
  { key: 'ntl', label: 'NTL', defaultTkmPct: 50, requiresProof: false, autoApplyAllUnits: true },
  { key: 'exchange_bonus', label: 'Exchange Bonus', defaultTkmPct: 50, requiresProof: true, proofLabel: 'Old RC Book' },
  { key: 'loyalty_bonus', label: 'Loyalty Bonus', defaultTkmPct: 50, requiresProof: true, proofLabel: 'Old RC Book' },
] as const;

export const EXTRA_DISCOUNT_TYPES: readonly DiscountCatalogEntry[] = [
  { key: 'special_exchange', label: 'Special Exchange', defaultTkmPct: 50, requiresProof: true, proofLabel: 'Exchange / Old RC Proof' },
  { key: 'early_bird_scheme', label: 'Early Bird Scheme', defaultTkmPct: 50, requiresProof: false },
  { key: 'kitty', label: 'KITTY', defaultTkmPct: 0, requiresProof: false },
  { key: 'subvention', label: 'Subvention', defaultTkmPct: 0, requiresProof: false },
  { key: 'consumer_scheme', label: 'Consumer Scheme', defaultTkmPct: 50, requiresProof: false },
  { key: 'corporate_institutional', label: 'Corporate / Institutional', defaultTkmPct: 50, requiresProof: true, proofLabel: 'Corporate Proof' },
  { key: 'mss_mso_support', label: 'MSS / MSO Support', defaultTkmPct: 50, requiresProof: false },
  { key: 'rural_agriculture', label: 'Rural / Agriculture Scheme', defaultTkmPct: 50, requiresProof: false },
  { key: 'special_dealer_support', label: 'Special Dealer Support', defaultTkmPct: 0, requiresProof: false },
  { key: 'accessories_vas_support', label: 'Accessories / VAS Support', defaultTkmPct: 0, requiresProof: false },
  { key: 'other_discount', label: 'Other Discount', defaultTkmPct: 0, requiresProof: false },
] as const;

export const ALL_DISCOUNT_TYPES: readonly DiscountCatalogEntry[] = [
  ...TOP_DISCOUNT_TYPES,
  ...EXTRA_DISCOUNT_TYPES,
];

export const DEFAULT_MATRIX_SCHEME_RULES: readonly SmSchemeRule[] = [
  {
    key: 'ntl',
    label: 'NTL',
    max_amount: 10000,
    tkm_pct: 50,
    dealer_pct: 50,
    requires_proof: false,
    proof_label: '',
    auto_apply_all_units: true,
    pinned_to_so: true,
    enabled: true,
  },
  {
    key: 'exchange_bonus',
    label: 'Exchange Bonus',
    max_amount: 10000,
    tkm_pct: 50,
    dealer_pct: 50,
    requires_proof: true,
    proof_label: 'Old RC Book',
    auto_apply_all_units: false,
    pinned_to_so: true,
    enabled: true,
  },
  {
    key: 'loyalty_bonus',
    label: 'Loyalty Bonus',
    max_amount: 10000,
    tkm_pct: 50,
    dealer_pct: 50,
    requires_proof: true,
    proof_label: 'Old RC Book',
    auto_apply_all_units: false,
    pinned_to_so: true,
    enabled: true,
  },
  {
    key: 'special_exchange',
    label: 'Special Exchange',
    max_amount: 10000,
    tkm_pct: 50,
    dealer_pct: 50,
    requires_proof: true,
    proof_label: 'Exchange / Old RC Proof',
    auto_apply_all_units: false,
    pinned_to_so: false,
    enabled: true,
  },
  {
    key: 'early_bird_scheme',
    label: 'Early Bird Scheme',
    max_amount: 5000,
    tkm_pct: 50,
    dealer_pct: 50,
    requires_proof: false,
    proof_label: '',
    auto_apply_all_units: false,
    pinned_to_so: false,
    enabled: true,
  },
  {
    key: 'kitty',
    label: 'KITTY',
    max_amount: 30000,
    tkm_pct: 0,
    dealer_pct: 100,
    requires_proof: false,
    proof_label: '',
    auto_apply_all_units: false,
    pinned_to_so: false,
    enabled: true,
  },
  {
    key: 'subvention',
    label: 'Subvention',
    max_amount: 0,
    tkm_pct: 0,
    dealer_pct: 100,
    requires_proof: false,
    proof_label: '',
    auto_apply_all_units: false,
    pinned_to_so: false,
    enabled: true,
  },
];

export const AUTHORITY_TIER_META: Record<
  SmAuthorityTier,
  { label: string; tone: 'green' | 'blue' | 'amber' | 'red' }
> = {
  within_so: { label: 'Within SO Threshold', tone: 'green' },
  within_tl: { label: 'TL Escalation Tier', tone: 'blue' },
  within_sm: { label: 'SM Threshold Tier', tone: 'amber' },
  over_threshold: { label: 'Over SM Threshold (Draws KITTY / Loss)', tone: 'red' },
};

export const CLAIM_PROOF_STATUS_META: Record<
  SmClaimProofStatus,
  { label: string; tone: 'gray' | 'amber' | 'green' | 'blue' }
> = {
  not_required: { label: 'No Proof Needed', tone: 'gray' },
  pending_proof: { label: 'Old RC Book Pending', tone: 'amber' },
  proof_ready: { label: 'Proof Ready', tone: 'green' },
  submitted: { label: 'Claimed at Month-End', tone: 'blue' },
};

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

export function sanitizeSchemeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

function sanitizeKey(raw: string): string {
  return sanitizeSchemeKey(raw);
}

/**
 * Parses discount items from raw DB JSON (array or serialized JSON string).
 * Optionally falls back to a legacy scalar requested/discounts_e amount as NTL.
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

const DEFAULT_TOP_KEYS = new Set(TOP_DISCOUNT_TYPES.map((t) => t.key));

export function normalizeSchemeRules(raw: unknown): SmSchemeRule[] {
  if (!Array.isArray(raw)) return [...DEFAULT_MATRIX_SCHEME_RULES];
  const out: SmSchemeRule[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const label = typeof obj.label === 'string' ? obj.label.trim() : '';
    const rawKey = typeof obj.key === 'string' ? obj.key.trim() : '';
    const key = sanitizeKey(rawKey || label);
    if (!label || !key) continue;
    const tkmPct = Math.min(100, Math.max(0, Number(obj.tkm_pct) || 0));
    const pinnedToSo =
      typeof obj.pinned_to_so === 'boolean' ? obj.pinned_to_so : DEFAULT_TOP_KEYS.has(key);
    const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : true;
    out.push({
      key,
      label: label.slice(0, 80),
      description: typeof obj.description === 'string' ? obj.description.trim().slice(0, 200) : '',
      max_amount: Math.round(Math.max(0, Number(obj.max_amount) || 0) * 100) / 100,
      tkm_pct: tkmPct,
      dealer_pct: Math.round((100 - tkmPct) * 100) / 100,
      requires_proof: Boolean(obj.requires_proof),
      proof_label: typeof obj.proof_label === 'string' ? obj.proof_label.trim().slice(0, 80) : '',
      auto_apply_all_units: Boolean(obj.auto_apply_all_units),
      pinned_to_so: pinnedToSo,
      enabled,
    });
  }
  return out.length > 0 ? out : [...DEFAULT_MATRIX_SCHEME_RULES];
}

export function resolveDiscountBoxCatalog(params: {
  matrices?: readonly SmMonthlyMatrixRow[] | null;
  model?: string | null;
  suffix?: string | null;
  monthYm?: string | null;
}): {
  matchedMatrix: SmMonthlyMatrixRow | null;
  topEntries: DiscountCatalogEntry[];
  extraEntries: DiscountCatalogEntry[];
  ruleByKey: Record<string, SmSchemeRule>;
} {
  const list = (params.matrices || []).filter((m) => m.active);
  const matchedMatrix = matchMonthlySchemeMatrix(
    list,
    params.model,
    params.suffix,
    params.monthYm,
  );

  const ruleByKey: Record<string, SmSchemeRule> = {};
  const toCatalogEntry = (rule: SmSchemeRule): DiscountCatalogEntry => ({
    key: rule.key,
    label: rule.label,
    defaultTkmPct: rule.tkm_pct,
    requiresProof: rule.requires_proof,
    proofLabel: rule.proof_label || undefined,
    autoApplyAllUnits: rule.auto_apply_all_units,
    maxAmount: rule.max_amount > 0 ? rule.max_amount : undefined,
    description: rule.description || undefined,
  });

  if (matchedMatrix) {
    const enabledRules = normalizeSchemeRules(matchedMatrix.scheme_rules).filter(
      (r) => r.enabled !== false,
    );
    for (const r of enabledRules) {
      ruleByKey[r.key] = r;
    }

    const pinned = enabledRules.filter((r) => r.pinned_to_so);
    const nonPinned = enabledRules.filter((r) => !r.pinned_to_so);
    const topEntries = (
      pinned.length > 0
        ? pinned.map(toCatalogEntry)
        : [...TOP_DISCOUNT_TYPES]
    );
    const topKeySet = new Set(topEntries.map((t) => t.key));

    const extraMap = new Map<string, DiscountCatalogEntry>();
    for (const r of nonPinned) {
      if (!topKeySet.has(r.key)) {
        extraMap.set(r.key, toCatalogEntry(r));
      }
    }
    // Also surface any extra active circular schemes defined across other branch matrices (not disabled in this matrix)
    const disabledKeys = new Set(
      normalizeSchemeRules(matchedMatrix.scheme_rules)
        .filter((r) => r.enabled === false)
        .map((r) => r.key),
    );
    for (const m of list) {
      for (const r of normalizeSchemeRules(m.scheme_rules)) {
        if (r.enabled === false || topKeySet.has(r.key) || disabledKeys.has(r.key) || extraMap.has(r.key)) continue;
        extraMap.set(r.key, toCatalogEntry(r));
      }
    }
    for (const fallback of EXTRA_DISCOUNT_TYPES) {
      if (!topKeySet.has(fallback.key) && !disabledKeys.has(fallback.key) && !extraMap.has(fallback.key)) {
        extraMap.set(fallback.key, fallback);
      }
    }

    return {
      matchedMatrix,
      topEntries,
      extraEntries: Array.from(extraMap.values()),
      ruleByKey,
    };
  }

  // No exact Model x Suffix matrix match: collect any SM-configured schemes from latest month circular + defaults
  const branchCustomMap = new Map<string, SmSchemeRule>();
  const sorted = [...list].sort((a, b) => b.month_ym.localeCompare(a.month_ym));
  for (const m of sorted) {
    for (const r of normalizeSchemeRules(m.scheme_rules)) {
      if (r.enabled === false || branchCustomMap.has(r.key)) continue;
      branchCustomMap.set(r.key, r);
      ruleByKey[r.key] = r;
    }
  }

  const branchPinned = Array.from(branchCustomMap.values()).filter((r) => r.pinned_to_so);
  const topEntries =
    branchPinned.length > 0
      ? branchPinned.map(toCatalogEntry)
      : [...TOP_DISCOUNT_TYPES];
  const topKeySet = new Set(topEntries.map((t) => t.key));

  const extraMap = new Map<string, DiscountCatalogEntry>();
  for (const r of branchCustomMap.values()) {
    if (!topKeySet.has(r.key)) extraMap.set(r.key, toCatalogEntry(r));
  }
  for (const fallback of ALL_DISCOUNT_TYPES) {
    if (!topKeySet.has(fallback.key) && !extraMap.has(fallback.key)) {
      extraMap.set(fallback.key, fallback);
    }
  }

  return {
    matchedMatrix: null,
    topEntries,
    extraEntries: Array.from(extraMap.values()),
    ruleByKey,
  };
}

export function matchMonthlySchemeMatrix(
  matrices: readonly SmMonthlyMatrixRow[],
  model?: string | null,
  suffix?: string | null,
  monthYm?: string | null,
): SmMonthlyMatrixRow | null {
  const active = matrices.filter((m) => m.active);
  if (active.length === 0) return null;
  const targetModel = (model || '').trim().toLowerCase();
  const targetSuffix = (suffix || '').trim().toLowerCase();
  if (!targetModel) return null;

  const pool = monthYm
    ? active.filter((m) => m.month_ym === monthYm)
    : active;
  const candidates = pool.length > 0 ? pool : active;

  // 1. Exact Model + Suffix match (latest month first)
  const exact = [...candidates]
    .sort((a, b) => b.month_ym.localeCompare(a.month_ym))
    .find(
      (m) =>
        m.model.trim().toLowerCase() === targetModel &&
        m.suffix.trim().toLowerCase() === targetSuffix &&
        targetSuffix !== '',
    );
  if (exact) return exact;

  // 2. Model-wide rule (suffix = '')
  const modelWide = [...candidates]
    .sort((a, b) => b.month_ym.localeCompare(a.month_ym))
    .find(
      (m) =>
        m.model.trim().toLowerCase() === targetModel &&
        m.suffix.trim() === '',
    );
  if (modelWide) return modelWide;

  return null;
}

export function evaluateDealAgainstMatrix(params: {
  items: readonly DiscountLineItem[];
  totalDiscount: number;
  matrix: SmMonthlyMatrixRow | null;
}): {
  tkmShare: number;
  nipponShare: number;
  dealerSchemeShare: number;
  subventionShare: number;
  kittyGiven: number;
  kittyDelta: number;
  authorityTier: SmAuthorityTier;
  thresholdLimit: number;
  requiredProofs: string[];
  claimProofStatus: SmClaimProofStatus;
} {
  const total = Math.round(Math.max(0, Number(params.totalDiscount) || 0) * 100) / 100;
  const rules = params.matrix
    ? normalizeSchemeRules(params.matrix.scheme_rules)
    : [...DEFAULT_MATRIX_SCHEME_RULES];

  let tkmShare = 0;
  let dealerSchemeShare = 0;
  let subventionShare = 0;
  let kittyGiven = 0;
  const proofSet = new Set<string>();

  const itemSum = sumDiscountItems(params.items);
  const scale = itemSum > 0 && total > 0 ? total / itemSum : 1;

  if (params.items.length > 0 && itemSum > 0) {
    for (const item of params.items) {
      const scaledAmt = Math.round(item.amount * scale * 100) / 100;
      const rule =
        rules.find((r) => r.key === item.key && r.enabled !== false) ||
        ALL_DISCOUNT_TYPES.find((c) => c.key === item.key);
      const tkmPct =
        rule && 'tkm_pct' in rule
          ? rule.tkm_pct
          : rule && 'defaultTkmPct' in rule
          ? Number(rule.defaultTkmPct || 0)
          : 0;
      const tkmPart = Math.round((scaledAmt * (tkmPct / 100)) * 100) / 100;
      const dealerPart = Math.round((scaledAmt - tkmPart) * 100) / 100;
      tkmShare += tkmPart;

      if (item.key === 'kitty') {
        kittyGiven += scaledAmt;
      } else if (item.key === 'subvention') {
        subventionShare += dealerPart;
      } else {
        dealerSchemeShare += dealerPart;
      }

      const needsProof =
        rule && 'requires_proof' in rule
          ? rule.requires_proof
          : Boolean(rule && 'requiresProof' in rule && rule.requiresProof);
      if (needsProof && scaledAmt > 0) {
        const lbl =
          (rule && 'proof_label' in rule && rule.proof_label) ||
          (rule && 'proofLabel' in rule && rule.proofLabel) ||
          `${item.label} Proof`;
        proofSet.add(lbl);
      }
    }
  } else if (total > 0) {
    dealerSchemeShare = total;
  }

  tkmShare = Math.min(total, Math.round(tkmShare * 100) / 100);
  const nipponShare = Math.round((total - tkmShare) * 100) / 100;
  dealerSchemeShare = Math.min(nipponShare, Math.round(dealerSchemeShare * 100) / 100);
  subventionShare = Math.min(
    Math.round((nipponShare - dealerSchemeShare) * 100) / 100,
    Math.round(subventionShare * 100) / 100,
  );

  const soLim = params.matrix ? Number(params.matrix.so_limit) : 10000;
  const tlLim = params.matrix ? Number(params.matrix.tl_limit) : 20000;
  const smLim = params.matrix ? Number(params.matrix.sm_limit) : 30000;
  const kittyRule = rules.find((r) => r.key === 'kitty' && r.enabled !== false);
  const kittyAllowance = params.matrix
    ? Number(params.matrix.kitty_allowance ?? kittyRule?.max_amount ?? smLim)
    : 0;
  kittyGiven = Math.round(kittyGiven * 100) / 100;

  let authorityTier: SmAuthorityTier = 'within_so';
  if (total <= soLim) authorityTier = 'within_so';
  else if (total <= tlLim) authorityTier = 'within_tl';
  else if (total <= smLim) authorityTier = 'within_sm';
  else authorityTier = 'over_threshold';

  // Option B KITTY balancing: applies specifically to KITTY scheme allowance vs KITTY discretionary discount given
  // (e.g. Allowance 30k - KITTY 5k given = +25k added to KITTY pool; KITTY 35k given = -5k drawn from KITTY)
  const kittyDelta = params.matrix
    ? Math.round((kittyAllowance - kittyGiven) * 100) / 100
    : 0;

  const requiredProofs = Array.from(proofSet);
  const claimProofStatus: SmClaimProofStatus =
    requiredProofs.length > 0 ? 'pending_proof' : 'not_required';

  return {
    tkmShare,
    nipponShare,
    dealerSchemeShare,
    subventionShare,
    kittyGiven,
    kittyDelta,
    authorityTier,
    thresholdLimit: smLim,
    requiredProofs,
    claimProofStatus,
  };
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
