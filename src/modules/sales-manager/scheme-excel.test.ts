import { describe, expect, it } from 'vitest';
import { buildSampleSchemeWorkbook, parseSchemeSpreadsheet } from './scheme-excel';

describe('SM Monthly Scheme Excel Workbook & Parser', () => {
  it('round-trips the dummy .xlsx template with all models, limits, percentages, and proof rules', () => {
    const buf = buildSampleSchemeWorkbook('2026-12');
    const rows = parseSchemeSpreadsheet(buf, 'sm-schemes-2026-12.xlsx');

    expect(rows.length).toBe(5);
    expect(rows[0].model).toBe('Innova HyCross');
    expect(rows[0].suffix).toBe('ZX(O) 7S Hybrid');
    expect(rows[0].soLimit).toBe(10000);
    expect(rows[0].tlLimit).toBe(20000);
    expect(rows[0].smLimit).toBe(30000);
    expect(rows[0].kittyAllowance).toBe(30000);

    const ntl = rows[0].schemeRules.find((r) => r.key === 'ntl');
    const loyalty = rows[0].schemeRules.find((r) => r.key === 'loyalty_bonus');
    expect(ntl?.max_amount).toBe(10000);
    expect(ntl?.tkm_pct).toBe(50);
    expect(ntl?.requires_proof).toBe(false);
    expect(loyalty?.requires_proof).toBe(true);
    expect(loyalty?.proof_label).toBe('Old RC Book');

    expect(rows[4].model).toBe('Fortuner');
    expect(rows[4].suffix).toBe('');
  });

  it('parses .csv circulars with currency symbols and flexible header names', () => {
    const csv = [
      'Car Model,Variant,SO Threshold,TL Threshold,SM Threshold,NTL Amount,Exchange,Loyalty,Early Bird,KITTY',
      'Glanza,V AMT,"₹8,000","₹15,000","₹22,000","₹10,000","₹10,000","₹5,000","₹3,000","₹20,000"',
    ].join('\n');

    const rows = parseSchemeSpreadsheet(Buffer.from(csv, 'utf8'), 'glanza-circular.csv');
    expect(rows.length).toBe(1);
    expect(rows[0].model).toBe('Glanza');
    expect(rows[0].suffix).toBe('V AMT');
    expect(rows[0].soLimit).toBe(8000);
    expect(rows[0].schemeRules.find((r) => r.key === 'ntl')?.max_amount).toBe(10000);
    expect(rows[0].schemeRules.find((r) => r.key === 'early_bird_scheme')?.max_amount).toBe(3000);
  });
});
