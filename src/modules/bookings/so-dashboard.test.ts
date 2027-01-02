import { describe, expect, it } from 'vitest';
import { buildSoDashboardSummary, type SoBookingQueryRow } from './so-dashboard';

function makeRow(overrides: Partial<SoBookingQueryRow> & { id: string }): SoBookingQueryRow {
  return {
    state: 'draft',
    customer_id: 'CUST-1',
    revision: 1,
    updated_at: '2026-12-30T10:00:00Z',
    so_name: 'Sales Officer',
    cashier_return_reason: null,
    data: {
      booking_number: `ORD-${overrides.id}`,
      customer_name: `Customer ${overrides.id}`,
      mobile: '9847013013',
      model: 'Innova HyCross',
      suffix_1: 'ZX(O) 7S Hybrid',
      colour_1: 'Blackish Ageha Glass Flake',
      registration_type: 'temporary',
    },
    ...overrides,
  };
}

describe('buildSoDashboardSummary', () => {
  it('excludes unverified drafts from Total Bookings and tracks current department holders in Registration', () => {
    const rows: SoBookingQueryRow[] = [
      makeRow({ id: '0', state: 'draft', booking_payments: [] }),
      makeRow({
        id: '1',
        state: 'draft',
        booking_payments: [
          { payment_type: 'booking_advance', status: 'verified', amount: 100000, receipt_document_id: 'doc-1' },
        ],
      }),
      makeRow({
        id: '2',
        state: 'sm_review',
        sales_submissions: {
          allocation_ref: 'MBJVIN002',
          tl_special_request: true,
          tl_special_request_notes: 'VIP delivery',
        },
        booking_payments: [
          { payment_type: 'booking_advance', status: 'verified', amount: 100000, receipt_document_id: 'doc-2' },
        ],
      }),
      makeRow({
        id: '3',
        state: 'bo_review',
        sales_submissions: {
          allocation_ref: 'MBJVIN003',
          registration_sent_to_sm_at: '2026-12-30T11:00:00Z',
        },
        bo_preparations: {
          bo_stage1_finalised_at: '2026-12-30T11:15:00Z',
          insurance_dispatched_at: '2026-12-30T11:20:00Z',
          pdi_dispatched_at: '2026-12-30T11:20:00Z',
          pdi_status: 'pending',
        },
      }),
      makeRow({
        id: '3b',
        state: 'sm_review',
        sales_submissions: {
          allocation_ref: 'MBJVIN03B',
          registration_sent_to_tl_at: '2026-12-30T11:00:00Z',
        },
      }),
      makeRow({
        id: '4',
        state: 'bo_review',
        sales_submissions: {
          allocation_ref: 'MBJVIN004',
          tl_confirmed_delivery_date: '2026-12-31',
        },
        bo_preparations: {
          reg_completed_at: '2026-12-30T12:00:00Z',
          rto_registration_no: 'KL-07-TMP-04',
        },
      }),
      makeRow({
        id: '5',
        state: 'archived',
        delivery_records: {
          status: 'archived',
          delivered_at: '2026-12-30T15:00:00Z',
        },
      }),
    ];

    const summary = buildSoDashboardSummary(rows);

    expect(summary.pendingIntake.map(x => x.id)).toEqual(['0']);
    expect(summary.total.map(x => x.id)).toEqual(['1', '2', '3', '3b', '4', '5']);
    expect(summary.allocation.map(x => x.id)).toEqual(['2']);
    expect(summary.registration.map(x => x.id)).toEqual(['3', '3b']);
    expect(summary.expected_delivery.map(x => x.id)).toEqual(['4']);

    expect(summary.allocation[0].specialRequest).toBe(true);
    expect(summary.allocation[0].autoPaymentStatus).toBe('advance_only');
    expect(summary.allocation[0].isPaymentSettled).toBe(false);
    expect(summary.registration[0].registrationDepts.map(d => d.key)).toEqual(['insurance', 'pdi']);
    expect(summary.registration[1].registrationDepts.map(d => d.key)).toEqual(['tl']);
    expect(summary.expected_delivery[0].regNo).toBe('KL-07-TMP-04');
    expect(summary.expected_delivery[0].deliveryDateDisplay).toBe('31 Dec 2026');
    expect(summary.expected_delivery[0].deliveryReadinessLabel).toBe('Ready for Financial Closure');
  });

  it('auto-selects Allocation payment status and unlocks Move to Registration when Cashier verifies DO or Full Cash', () => {
    const summary = buildSoDashboardSummary([
      makeRow({
        id: '11',
        state: 'allocated',
        sales_submissions: {
          allocation_ref: 'VIN11',
          finance_type: 'in_house',
          discount_verified_at: '2026-12-30T10:15:00Z',
        },
        booking_payments: [
          { payment_type: 'booking_advance', status: 'verified', amount: 100000, receipt_document_id: 'doc-a' },
          { payment_type: 'loan_disbursement', status: 'verified', amount: 1500000, receipt_document_id: 'doc-b' },
        ],
      }),
      makeRow({
        id: '12',
        state: 'allocated',
        sales_submissions: { allocation_ref: 'VIN12', finance_type: 'cash' },
        booking_payments: [
          { payment_type: 'booking_advance', status: 'verified', amount: 100000, receipt_document_id: 'doc-c' },
          { payment_type: 'balance_payment', status: 'verified', amount: 2900000, receipt_document_id: 'doc-d' },
        ],
      }),
      makeRow({
        id: '13',
        state: 'sm_review',
        sales_submissions: { allocation_ref: 'VIN13' },
        booking_payments: [
          { payment_type: 'booking_advance', status: 'verified', amount: 100000, receipt_document_id: 'doc-e' },
          { payment_type: 'balance_payment', status: 'pending_verification', amount: 500000, receipt_document_id: null },
        ],
      }),
    ]);

    expect(summary.allocation.map(x => [x.id, x.autoPaymentStatus, x.isPaymentSettled])).toEqual([
      ['11', 'do_received', true],
      ['12', 'full_cash_paid', true],
      ['13', 'pending_cashier', false],
    ]);
  });

  it('prefers Stage 1 registered customer details and mobile_aadhaar when saved', () => {
    const summary = buildSoDashboardSummary([
      makeRow({
        id: '10',
        state: 'bo_review',
        sales_submissions: {
          registration_stage1_data: {
            customer_name: 'Rahul Menon',
            mobile_aadhaar: '9995228904',
            model: 'Fortuner',
            colour: 'Attitude Black',
            suffix: '4x2 AT',
          },
          registration_stage1_saved_at: '2026-12-30T10:30:00Z',
        },
      }),
    ]);

    const item = summary.total[0];
    expect(item.customerName).toBe('Rahul Menon');
    expect(item.mobile).toBe('9995228904');
    expect(item.model).toBe('Fortuner');
    expect(item.colour).toBe('Attitude Black');
    expect(item.suffix).toBe('4x2 AT');
  });

  it('reflects Accounts Final Clearance and SM 1-Page Gate Pass Approval cleanly on Card 4', () => {
    const summary = buildSoDashboardSummary([
      makeRow({
        id: '21',
        state: 'bo_review',
        bo_preparations: {
          reg_completed_at: '2026-12-31T10:00:00Z',
          pdi_dispatched_at: '2026-12-31T08:00:00Z',
          pdi_sent_to_accounts_at: '2026-12-31T09:00:00Z',
          accessories_dispatched_at: '2026-12-31T08:00:00Z',
          accessories_sent_to_accounts_at: '2026-12-31T09:30:00Z',
        },
        delivery_records: {
          status: 'financial_closed',
          financial_closure_at: '2026-12-31T11:00:00Z',
        },
      }),
      makeRow({
        id: '22',
        state: 'bo_review',
        bo_preparations: { reg_completed_at: '2026-12-31T10:00:00Z' },
        delivery_records: {
          status: 'sm_gate_pass_approved',
          financial_closure_at: '2026-12-31T11:00:00Z',
          sm_gate_pass_approved_at: '2026-12-31T12:00:00Z',
          sm_gate_pass_no: 'GP-ORD22',
        },
      }),
    ]);

    expect(summary.expected_delivery.map(x => [x.id, x.deliveryReadinessLabel, x.deliveryReadinessTone, x.canViewGatePass])).toEqual([
      ['21', 'Accounts Cleared · Awaiting SM Gate Pass', 'gate', false],
      ['22', 'Gate Pass Approved · GP-ORD22', 'ready', true],
    ]);
    expect(summary.total.find(x => x.id === '22')?.canViewGatePass).toBe(true);
    expect(summary.total.find(x => x.id === '21')?.canViewGatePass).toBe(false);
  });
});
