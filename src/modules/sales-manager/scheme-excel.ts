import { buildXlsxBuffer, parseSpreadsheetBuffer } from '../../lib/excel-xlsx';
import type { SmSchemeRule } from '../bookings/discounts';

export interface ParsedSchemeImportRow {
  rowNumber: number;
  model: string;
  suffix: string;
  soLimit: number;
  tlLimit: number;
  smLimit: number;
  managementBudget: number;
  kittyAllowance: number;
  schemeRules: SmSchemeRule[];
  notes: string;
  warning?: string;
}

export const SM_SCHEME_EXCEL_HEADERS = [
  'Model',
  'Suffix',
  'SO Limit',
  'TL Limit',
  'SM Limit',
  'Management Budget',
  'KITTY Allowance',
  'NTL',
  'NTL TKM %',
  'Exchange Bonus',
  'Exchange TKM %',
  'Loyalty Bonus',
  'Loyalty TKM %',
  'Special Exchange',
  'Early Bird Scheme',
  'KITTY Cap',
  'Subvention',
  'Notes',
] as const;

export const DUMMY_SAMPLE_SCHEME_ROWS: Array<Array<string | number>> = [
  [
    'Innova HyCross',
    'ZX(O) 7S Hybrid',
    10000,
    20000,
    30000,
    35000,
    30000,
    10000,
    50,
    10000,
    50,
    10000,
    50,
    0,
    0,
    30000,
    0,
    'Dummy template row: edit monthly TKM & Nippon limits before importing',
  ],
  [
    'Innova HyCross',
    'GX 7S',
    10000,
    20000,
    25000,
    30000,
    25000,
    10000,
    50,
    10000,
    50,
    5000,
    50,
    5000,
    0,
    25000,
    0,
    'Dummy petrol variant matrix',
  ],
  [
    'Glanza',
    'G AMT',
    8000,
    15000,
    22000,
    25000,
    22000,
    8000,
    50,
    10000,
    50,
    5000,
    50,
    5000,
    3000,
    20000,
    0,
    'Dummy hatchback scheme + Early Bird',
  ],
  [
    'Urban Cruiser Hyryder',
    'V Strong Hybrid e-CVT',
    10000,
    20000,
    30000,
    35000,
    30000,
    12000,
    50,
    10000,
    50,
    10000,
    50,
    0,
    5000,
    30000,
    0,
    'Dummy SUV Hybrid circular',
  ],
  [
    'Fortuner',
    '',
    15000,
    25000,
    40000,
    45000,
    40000,
    15000,
    50,
    15000,
    50,
    10000,
    50,
    0,
    0,
    40000,
    0,
    'Blank Suffix = applies as default across all Fortuner suffixes',
  ],
];

export function buildSampleSchemeWorkbook(monthYm: string): Buffer {
  return buildXlsxBuffer([
    {
      name: 'SM Monthly Schemes',
      headers: [...SM_SCHEME_EXCEL_HEADERS],
      rows: DUMMY_SAMPLE_SCHEME_ROWS,
    },
    {
      name: 'Guide',
      headers: ['Column / Rule', 'How It Works'],
      rows: [
        ['Month Context', `Selected Month on upload (${monthYm}) receives all rows cleanly without altering prior approved bookings.`],
        ['Suffix (Blank)', 'Leave Suffix blank to create a Model-wide default rule when an exact Suffix row is not present.'],
        ['NTL TKM % / Exchange TKM %', 'Enter TKM share percentage (0-100). Nippon share automatically equals 100 - TKM %.'],
        ['Proof Rules', 'NTL & Early Bird require no customer proof; Exchange & Loyalty require submitting Old RC Book at month-end.'],
      ],
    },
  ]);
}

function pickCol(record: Record<string, string>, keys: readonly string[]): string {
  for (const k of keys) {
    if (record[k] !== undefined && record[k] !== '') return record[k];
  }
  return '';
}

function parseAmount(raw: string, fallback = 0): number {
  if (!raw) return fallback;
  const cleaned = raw.replace(/[₹,\s]/g, '');
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num * 100) / 100;
}

function parsePct(raw: string, fallback = 50): number {
  if (!raw) return fallback;
  const cleaned = raw.replace(/[%\s]/g, '');
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(100, Math.max(0, Math.round(num * 100) / 100));
}

export function parseSchemeSpreadsheet(
  buffer: Buffer,
  filename: string,
): ParsedSchemeImportRow[] {
  const rawRecords = parseSpreadsheetBuffer(buffer, filename);
  const parsed: ParsedSchemeImportRow[] = [];

  rawRecords.forEach((rec, idx) => {
    const model = pickCol(rec, ['model', 'car_model', 'vehicle_model', 'toyota_model']).trim();
    const suffix = pickCol(rec, ['suffix', 'variant', 'grade', 'product_suffix']).trim();
    if (!model) return;

    const soLimit = parseAmount(pickCol(rec, ['so_limit', 'so_threshold', 'so']), 10000);
    const tlLimit = parseAmount(pickCol(rec, ['tl_limit', 'tl_threshold', 'tl']), 20000);
    const smLimit = parseAmount(pickCol(rec, ['sm_limit', 'sm_threshold', 'sm', 'max_sm']), 30000);
    const managementBudget = parseAmount(
      pickCol(rec, ['management_budget', 'mgmt_budget', 'budget', 'total_budget']),
      Math.max(smLimit, 35000),
    );
    const kittyAllowance = parseAmount(
      pickCol(rec, ['kitty_allowance', 'kitty_budget', 'allowance']),
      smLimit,
    );

    const ntlAmt = parseAmount(pickCol(rec, ['ntl', 'ntl_amount', 'non_target_linked']), 0);
    const ntlTkm = parsePct(pickCol(rec, ['ntl_tkm', 'ntl_tkm_pct', 'ntl_tkm_share']), 50);

    const exchAmt = parseAmount(pickCol(rec, ['exchange_bonus', 'exchange', 'exchange_amount']), 0);
    const exchTkm = parsePct(pickCol(rec, ['exchange_tkm', 'exchange_tkm_pct']), 50);

    const loyAmt = parseAmount(pickCol(rec, ['loyalty_bonus', 'loyalty', 'loyalty_amount']), 0);
    const loyTkm = parsePct(pickCol(rec, ['loyalty_tkm', 'loyalty_tkm_pct']), 50);

    const specExchAmt = parseAmount(pickCol(rec, ['special_exchange', 'special_exchange_bonus']), 0);
    const earlyBirdAmt = parseAmount(pickCol(rec, ['early_bird_scheme', 'early_bird']), 0);
    const kittyCapAmt = parseAmount(pickCol(rec, ['kitty_cap', 'kitty', 'kitti']), smLimit);
    const subventionAmt = parseAmount(pickCol(rec, ['subvention', 'finance_subvention']), 0);

    const notes = pickCol(rec, ['notes', 'remarks', 'circular_notes']).trim();

    const schemeRules: SmSchemeRule[] = [
      {
        key: 'ntl',
        label: 'NTL',
        max_amount: ntlAmt,
        tkm_pct: ntlTkm,
        dealer_pct: 100 - ntlTkm,
        requires_proof: false,
        proof_label: '',
        auto_apply_all_units: true,
      },
      {
        key: 'exchange_bonus',
        label: 'Exchange Bonus',
        max_amount: exchAmt,
        tkm_pct: exchTkm,
        dealer_pct: 100 - exchTkm,
        requires_proof: true,
        proof_label: 'Old RC Book',
        auto_apply_all_units: false,
      },
      {
        key: 'loyalty_bonus',
        label: 'Loyalty Bonus',
        max_amount: loyAmt,
        tkm_pct: loyTkm,
        dealer_pct: 100 - loyTkm,
        requires_proof: true,
        proof_label: 'Old RC Book',
        auto_apply_all_units: false,
      },
      {
        key: 'special_exchange',
        label: 'Special Exchange',
        max_amount: specExchAmt,
        tkm_pct: 50,
        dealer_pct: 50,
        requires_proof: true,
        proof_label: 'Exchange / Old RC Proof',
        auto_apply_all_units: false,
      },
      {
        key: 'early_bird_scheme',
        label: 'Early Bird Scheme',
        max_amount: earlyBirdAmt,
        tkm_pct: 50,
        dealer_pct: 50,
        requires_proof: false,
        proof_label: '',
        auto_apply_all_units: false,
      },
      {
        key: 'kitty',
        label: 'KITTY',
        max_amount: kittyCapAmt,
        tkm_pct: 0,
        dealer_pct: 100,
        requires_proof: false,
        proof_label: '',
        auto_apply_all_units: false,
      },
      {
        key: 'subvention',
        label: 'Subvention',
        max_amount: subventionAmt,
        tkm_pct: 0,
        dealer_pct: 100,
        requires_proof: false,
        proof_label: '',
        auto_apply_all_units: false,
      },
    ];

    let warning: string | undefined;
    if (tlLimit < soLimit || smLimit < tlLimit) {
      warning = 'Check hierarchy order (SO ≤ TL ≤ SM)';
    }

    parsed.push({
      rowNumber: idx + 2,
      model,
      suffix,
      soLimit,
      tlLimit,
      smLimit,
      managementBudget,
      kittyAllowance,
      schemeRules,
      notes,
      warning,
    });
  });

  return parsed;
}
