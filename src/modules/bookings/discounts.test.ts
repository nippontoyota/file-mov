import { describe, expect, it } from 'vitest';
import {
  computeInvoiceAmounts,
  DEFAULT_MATRIX_SCHEME_RULES,
  evaluateDealAgainstMatrix,
  matchMonthlySchemeMatrix,
  normalizeDiscountItems,
  resolveDiscountBoxCatalog,
  type SmMonthlyMatrixRow,
} from './discounts';

const sampleMatrix: SmMonthlyMatrixRow = {
  id: 'matrix-1',
  branch_id: 'branch-1',
  month_ym: '2026-12',
  model: 'Innova HyCross',
  suffix: 'ZX(O) 7S Hybrid',
  so_limit: 10000,
  tl_limit: 20000,
  sm_limit: 30000,
  management_budget: 35000,
  kitty_allowance: 30000,
  scheme_rules: [...DEFAULT_MATRIX_SCHEME_RULES],
  notes: 'Dec circular',
  active: true,
  updated_by_name: 'Sales Manager',
  updated_at: '2026-12-27T00:00:00Z',
};

describe('SM Monthly Schemes & KITTY Math', () => {
  it('matches exact model+suffix or falls back to model default', () => {
    const fallbackMatrix: SmMonthlyMatrixRow = {
      ...sampleMatrix,
      id: 'matrix-fallback',
      suffix: '',
    };
    const exact = matchMonthlySchemeMatrix(
      [fallbackMatrix, sampleMatrix],
      'Innova HyCross',
      'ZX(O) 7S Hybrid',
      '2026-12',
    );
    expect(exact?.id).toBe('matrix-1');

    const fallback = matchMonthlySchemeMatrix(
      [fallbackMatrix, sampleMatrix],
      'Innova HyCross',
      'VX 7S Hybrid',
      '2026-12',
    );
    expect(fallback?.id).toBe('matrix-fallback');
  });

  it('credits unspent KITTY allowance when NTL/KITTY stays below allowance (Option B)', () => {
    const items = normalizeDiscountItems([
      { key: 'ntl', label: 'NTL', amount: 10000 },
      { key: 'kitty', label: 'KITTY', amount: 5000 },
    ]);
    const res = evaluateDealAgainstMatrix({
      items,
      totalDiscount: 15000,
      matrix: sampleMatrix,
    });

    expect(res.tkmShare).toBe(5000); // 50% of 10k NTL
    expect(res.nipponShare).toBe(10000); // 5k NTL + 5k KITTY
    expect(res.dealerSchemeShare).toBe(5000);
    expect(res.kittyGiven).toBe(5000);
    expect(res.kittyDelta).toBe(25000); // 30,000 KITTY allowance - 5,000 KITTY given = +25,000 added to KITTY
    expect(res.authorityTier).toBe('within_tl');
    expect(res.requiredProofs).toEqual([]);
    expect(res.claimProofStatus).toBe('not_required');
  });

  it('flags Old RC Book proof for Loyalty/Exchange and draws from KITTY when KITTY exceeds allowance', () => {
    const items = normalizeDiscountItems([
      { key: 'ntl', label: 'NTL', amount: 10000 },
      { key: 'loyalty_bonus', label: 'Loyalty Bonus', amount: 10000 },
      { key: 'kitty', label: 'KITTY', amount: 35000 },
    ]);
    const res = evaluateDealAgainstMatrix({
      items,
      totalDiscount: 55000,
      matrix: sampleMatrix,
    });

    expect(res.tkmShare).toBe(10000); // 50% of 10k NTL + 50% of 10k Loyalty = 10k TKM
    expect(res.nipponShare).toBe(45000); // 5k NTL + 5k Loyalty + 35k KITTY
    expect(res.kittyGiven).toBe(35000);
    expect(res.kittyDelta).toBe(-5000); // 30,000 allowance - 35,000 KITTY given = -5,000 drawn from KITTY
    expect(res.authorityTier).toBe('over_threshold');
    expect(res.requiredProofs).toEqual(['Old RC Book']);
    expect(res.claimProofStatus).toBe('pending_proof');
  });

  it('computes invoice vs off-invoice deductions accurately', () => {
    expect(computeInvoiceAmounts(15000, 'full')).toEqual({ invoiceDeduction: 15000, offInvoice: 0 });
    expect(computeInvoiceAmounts(15000, 'none')).toEqual({ invoiceDeduction: 0, offInvoice: 15000 });
    expect(computeInvoiceAmounts(15000, 'partial', 9000)).toEqual({ invoiceDeduction: 9000, offInvoice: 6000 });
  });

  it('resolves custom SM-configured schemes, pinned SO slots, and hidden disabled rules into SO catalog', () => {
    const customMatrix: SmMonthlyMatrixRow = {
      ...sampleMatrix,
      scheme_rules: [
        ...DEFAULT_MATRIX_SCHEME_RULES.map((r) =>
          r.key === 'subvention' ? { ...r, enabled: false } : r,
        ),
        {
          key: 'doctor_bonus',
          label: 'Doctor / CA Bonus',
          description: 'Requires ICAI / Medical ID',
          max_amount: 12000,
          tkm_pct: 50,
          dealer_pct: 50,
          requires_proof: true,
          proof_label: 'Doctor / CA ID',
          auto_apply_all_units: false,
          pinned_to_so: true,
          enabled: true,
        },
      ],
    };

    const resolved = resolveDiscountBoxCatalog({
      matrices: [customMatrix],
      model: 'Innova HyCross',
      suffix: 'ZX(O) 7S Hybrid',
    });

    expect(resolved.matchedMatrix?.id).toBe('matrix-1');
    expect(resolved.topEntries.some((t) => t.key === 'doctor_bonus' && t.proofLabel === 'Doctor / CA ID' && t.maxAmount === 12000)).toBe(true);
    expect(resolved.extraEntries.some((t) => t.key === 'subvention')).toBe(false);
    expect(resolved.ruleByKey.doctor_bonus?.description).toBe('Requires ICAI / Medical ID');
  });
});
