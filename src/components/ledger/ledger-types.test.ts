import { describe, expect, it } from 'vitest';
import { resolveLedgerScope, scopeLedgerProps, type CustomerFileLedgerProps } from './ledger-types';

const sampleProps: CustomerFileLedgerProps = {
  booking: {
    id: '00000000-0000-0000-0000-000000000001',
    customer_id: '1',
    so_name: 'Demo SO',
    state: 'bo_review',
    data: { booking_number: '1', customer_name: 'Shiva' },
  },
  advancePayment: { id: 'p1', amount: 50000, payment_method: 'card', status: 'verified' },
  payments: [{ id: 'p1', amount: 50000, payment_method: 'card', status: 'verified' }],
  insurancePolicy: { status: 'issued', policy_number: 'POL-1', premium_amount: 45000 },
  accountsRecord: { status: 'cleared', invoice_number: 'INV-1', ex_showroom_amount: 900000 },
  accessoriesRecord: { status: 'billed', bill_number: 'ACC-1', total_bill_amount: 25000 },
  deliveryRecord: { status: 'gate_pass_issued', gate_pass_no: 'GP-1' },
  financeLedger: {
    finance_commission: 12000,
    insurance_commission: 8000,
    nett_profit: 32000,
  },
  docs: [
    { id: 'd1', kind: 'aadhaar', status: 'ready' },
    { id: 'd2', kind: 'pan', status: 'ready' },
    { id: 'd3', kind: 'form20', status: 'ready' },
    { id: 'd4', kind: 'insurance_policy', status: 'ready' },
    { id: 'd5', kind: 'vehicle_invoice', status: 'ready' },
    { id: 'd6', kind: 'road_tax_receipt', status: 'ready' },
    { id: 'd7', kind: 'gate_pass', status: 'ready' },
  ],
  aadhaarDoc: { id: 'd1' },
  panDoc: { id: 'd2' },
  form20Doc: { id: 'd3' },
  insurancePolicyDoc: { id: 'd4' },
  vehicleInvoiceDoc: { id: 'd5' },
  roadTaxDoc: { id: 'd6' },
};

describe('role-scoped customer file ledger', () => {
  it('restricts Side 3 commercial P&L to Finance and Admin only', () => {
    expect(resolveLedgerScope('Finance').showSide3).toBe(true);
    expect(resolveLedgerScope('Admin').showSide3).toBe(true);

    for (const role of ['SO', 'TL', 'SM', 'BO', 'Insurance', 'Cashier', 'Accounts', 'Accessories', 'Security'] as const) {
      expect(resolveLedgerScope(role).showSide3).toBe(false);
      const scoped = scopeLedgerProps({ ...sampleProps, viewerRole: role });
      expect(scoped.financeLedger).toBeNull();
    }
  });

  it('defaults omitted viewerRole safely to SO least privilege', () => {
    const scope = resolveLedgerScope(undefined);
    expect(scope.role).toBe('SO');
    expect(scope.showSide3).toBe(false);
    expect(scope.showSide4).toBe(false);
    expect(scope.allowedSets).toEqual(['set1', 'set2']);
  });

  it('scopes BO, Insurance, Cashier, Accessories, and Security doc sets cleanly', () => {
    const bo = scopeLedgerProps({ ...sampleProps, viewerRole: 'BO' });
    expect(bo.financeLedger).toBeNull();
    expect(bo.form20Doc).toEqual({ id: 'd3' });
    expect(bo.vehicleInvoiceDoc).toEqual({ id: 'd5' });

    const ins = scopeLedgerProps({ ...sampleProps, viewerRole: 'Insurance' });
    expect(ins.insurancePolicyDoc).toEqual({ id: 'd4' });
    expect(ins.vehicleInvoiceDoc).toBeNull();
    expect(ins.roadTaxDoc).toBeNull();
    expect(ins.form20Doc).toBeNull();
    expect(ins.payments).toEqual([]);

    const cashier = scopeLedgerProps({ ...sampleProps, viewerRole: 'Cashier' });
    expect(cashier.aadhaarDoc).toBeNull();
    expect(cashier.panDoc).toBeNull();
    expect(cashier.accountsRecord).toBeNull();
    expect(cashier.payments).toHaveLength(1);

    const accs = scopeLedgerProps({ ...sampleProps, viewerRole: 'Accessories' });
    expect(accs.aadhaarDoc).toBeNull();
    expect(accs.vehicleInvoiceDoc).toBeNull();
    expect(accs.payments).toEqual([]);

    const sec = scopeLedgerProps({ ...sampleProps, viewerRole: 'Security' });
    expect(sec.docs?.map(d => d.kind)).toEqual(['gate_pass']);
    expect(sec.aadhaarDoc).toBeNull();
    expect(sec.payments).toEqual([]);
  });
});
