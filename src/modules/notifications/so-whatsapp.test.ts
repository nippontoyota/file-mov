import { describe, expect, it } from 'vitest';
import {
  buildSoWhatsappTemplate,
  normalizeWhatsappPhone,
} from './templates';

describe('SO WhatsApp DoubleTick helpers', () => {
  it('normalizes 10-digit Indian numbers, 91-prefixed numbers, and rejects invalid phones', () => {
    expect(normalizeWhatsappPhone('9995228904')).toBe('+919995228904');
    expect(normalizeWhatsappPhone('91 98470-13013')).toBe('+919847013013');
    expect(normalizeWhatsappPhone('+919847013013')).toBe('+919847013013');
    expect(normalizeWhatsappPhone('')).toBeNull();
    expect(normalizeWhatsappPhone('12345')).toBeNull();
    expect(normalizeWhatsappPhone('000')).toBeNull();
  });

  it('builds insurance_done template with env overrides', () => {
    const res = buildSoWhatsappTemplate({
      stage: 'insurance_done',
      soName: 'Muhammed Rauf',
      customerName: 'Shiva Sajay',
      orderId: 'ORD26100438',
      vehicleLabel: 'Innova HyCross ZX(O)',
      insuranceSummary: 'Toyota Tsusho Insurance #POL-991',
      env: {
        DOUBLETICK_TEMPLATE_LANGUAGE: 'en',
        DOUBLETICK_TEMPLATE_INSURANCE_DONE: 'custom_ins_tmpl',
      },
    });
    expect(res.templateName).toBe('custom_ins_tmpl');
    expect(res.placeholders).toEqual([
      'Muhammed Rauf',
      'Shiva Sajay',
      'ORD26100438',
      'Innova HyCross ZX(O)',
      'Toyota Tsusho Insurance #POL-991',
    ]);
    expect(res.messagePreview).toContain('Insurance is completed');
    expect(res.messagePreview).toContain('ORD26100438');
  });

  it('builds temp_reg_completed combined message cleanly', () => {
    const res = buildSoWhatsappTemplate({
      stage: 'temp_reg_completed',
      soName: 'Sales Officer',
      customerName: 'Kummenchery Hardwares',
      orderId: 'ORD26100255',
      vehicleLabel: 'Innova HyCross ZX7(O)',
      vahanAppNo: 'KL26092914138925',
      roadTaxRef: 'KL-TEMP-TAX-01',
      roadTaxAmount: 2950,
    });
    expect(res.templateName).toBe('nt_so_temp_reg_completed');
    expect(res.placeholders).toContain('KL-TEMP-TAX-01');
    expect(res.messagePreview).toContain('Temporary Registration is COMPLETED');
    expect(res.messagePreview).toContain('Rs. 2,950');
  });

  it('builds perm_waiting_plate message cleanly', () => {
    const res = buildSoWhatsappTemplate({
      stage: 'perm_waiting_plate',
      soName: 'Sales Officer',
      customerName: 'Kummenchery Hardwares',
      orderId: 'ORD26100256',
      vehicleLabel: 'Innova HyCross ZX7(O)',
      vahanAppNo: 'KL26092914138926',
      roadTaxRef: 'KL-ETR-2026-98124',
      roadTaxAmount: 700580,
    });
    expect(res.templateName).toBe('nt_so_perm_waiting_plate');
    expect(res.messagePreview).toContain('WAITING for Vehicle Number Plate allocation');
    expect(res.messagePreview).toContain('Rs. 7,00,580');
  });
});
