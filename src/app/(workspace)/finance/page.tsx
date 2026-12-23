import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { bookingData } from '@/modules/bookings/fields';
import {
  FinanceControlTower,
  type FinanceBookingRow,
  type FinanceReceiptRow,
  type MonthClosingRecord,
} from '@/components/finance/finance-control-tower';

export const metadata: Metadata = { title: 'Finance' };

interface SearchParams {
  tab?: string;
  as?: string;
}

export default async function FinancePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const asParam = params.as || '';
  const session = await requireStaff(asParam || 'fin');
  const finMembership = session.memberships.find(m => ['Finance', 'Admin'].includes(m.role));
  if (!finMembership) redirect('/workspace');

  const branchId = finMembership.branch_id;
  const branchName = finMembership.branches?.name || 'Showroom';

  const [bookingsRes, paymentsRes, closingsRes] = await Promise.all([
    session.client
      .from('bookings')
      .select(`
        id,
        customer_id,
        state,
        so_name,
        data,
        created_at,
        updated_at,
        sales_submissions ( allocation_ref, allocated_at, tl_approved_at, sm_approved_at, tl_special_request, tl_special_request_notes ),
        bo_preparations ( pdi_status, insurance_dispatched_at, insurance_completed_at, accounts_dispatched_at, accounts_completed_at, accessories_dispatched_at ),
        insurance_policies ( status, policy_number, premium_amount ),
        accounts_records ( status, invoice_number, invoice_date, ex_showroom_amount, tcs_amount, total_invoice_amount, road_tax_receipt_no, road_tax_amount, fastag_security_deposit ),
        accessories_records ( status, total_bill_amount, profit_loss_amount ),
        delivery_records ( status, gate_pass_no, delivered_at, security_file_returned_at, archived_at ),
        finance_ledger_entries ( nett_profit, month_closed_ym, finance_type, finance_non_inhouse_reason, outer_finance_bank, outer_finance_roi )
      `)
      .eq('branch_id', branchId)
      .is('deleted_at', null)
      .order('updated_at', { ascending: false }),
    session.client
      .from('booking_payments')
      .select(`
        id,
        booking_id,
        payment_type,
        payment_method,
        amount,
        reference_no,
        receipt_no,
        status,
        proof_document_id,
        receipt_document_id,
        created_at,
        verified_at,
        forwarded_to_accounts_at,
        forwarded_by_name,
        finance_batch_ref,
        finance_notes,
        bookings ( data, deleted_at )
      `)
      .eq('branch_id', branchId)
      .order('created_at', { ascending: false }),
    session.client
      .from('month_end_closings')
      .select('*')
      .eq('branch_id', branchId)
      .order('period_ym', { ascending: false }),
  ]);

  if (bookingsRes.error) {
    throw new Error('Finance control tower bookings unavailable');
  }

  const allPayments = (paymentsRes.data || []).filter(p => {
    const bk = p.bookings as { data?: unknown; deleted_at?: string | null } | null;
    return !bk?.deleted_at;
  });

  const paymentsByBooking = new Map<string, typeof allPayments>();
  for (const p of allPayments) {
    const arr = paymentsByBooking.get(p.booking_id) || [];
    arr.push(p);
    paymentsByBooking.set(p.booking_id, arr);
  }

  const nowMs = new Date().getTime();
  const num = (v: unknown) => {
    if (v === null || v === undefined || v === '') return 0;
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  const bookingRows: FinanceBookingRow[] = (bookingsRes.data || []).map(b => {
    const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
    const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
    const pol = Array.isArray(b.insurance_policies) ? b.insurance_policies[0] : b.insurance_policies;
    const acc = Array.isArray(b.accounts_records) ? b.accounts_records[0] : b.accounts_records;
    const acs = Array.isArray(b.accessories_records) ? b.accessories_records[0] : b.accessories_records;
    const del = Array.isArray(b.delivery_records) ? b.delivery_records[0] : b.delivery_records;
    const fin = Array.isArray(b.finance_ledger_entries) ? b.finance_ledger_entries[0] : b.finance_ledger_entries;
    const d = bookingData(b.data);

    let stageKey: FinanceBookingRow['stageKey'] = 'sales';
    let stageLabel = 'Draft';
    let nextOwner = 'SO';

    if (b.state === 'archived' || del?.archived_at || del?.delivered_at || del?.gate_pass_no) {
      stageKey = 'delivered';
      stageLabel = del?.archived_at ? 'Archived' : del?.delivered_at ? 'Delivered' : 'Gate Pass Issued';
      nextOwner = del?.archived_at ? 'Completed' : 'Accounts / Security';
    } else if (prep?.accounts_dispatched_at && !acc?.invoice_number) {
      stageKey = 'accounts';
      stageLabel = 'Accounts Billing';
      nextOwner = 'Accounts';
    } else if (acc?.invoice_number && !acc?.road_tax_receipt_no) {
      stageKey = 'accounts';
      stageLabel = 'Road Tax Pending';
      nextOwner = 'Accounts';
    } else if (prep?.accessories_dispatched_at && acs?.status !== 'forwarded_bo' && !acs?.status) {
      stageKey = 'accessories';
      stageLabel = 'Accessories';
      nextOwner = 'Accessories';
    } else if (b.state === 'bo_review') {
      stageKey = 'bo_ins';
      if (prep?.insurance_dispatched_at && pol?.status !== 'issued') {
        stageLabel = 'With Insurance';
        nextOwner = 'Insurance';
      } else {
        stageLabel = 'Back Office Prep';
        nextOwner = 'Back Office';
      }
    } else if (b.state === 'allocated') {
      stageKey = 'sales';
      stageLabel = 'Allocated · Balance Due';
      nextOwner = 'SO / Cashier / SM';
    } else if (b.state === 'sm_review') {
      stageKey = 'sales';
      stageLabel = 'SM Allocation';
      nextOwner = 'Sales Manager';
    } else if (b.state === 'tl_review') {
      stageKey = 'sales';
      stageLabel = 'TL Review';
      nextOwner = 'Team Leader';
    }

    const bPays = paymentsByBooking.get(b.id) || [];
    const verified = bPays.filter(p => p.status === 'verified');
    const forwarded = verified.filter(p => Boolean(p.forwarded_to_accounts_at));
    const pending = bPays.filter(p => p.status === 'pending_verification');

    const collectedTotal = verified.reduce((s, p) => s + num(p.amount), 0);
    const forwardedTotal = forwarded.reduce((s, p) => s + num(p.amount), 0);

    const exShowroom = num(acc?.ex_showroom_amount);
    const tcs = num(acc?.tcs_amount);
    const insurancePremium = num(pol?.premium_amount);
    const roadTax = num(acc?.road_tax_amount);
    const fastag = num(acc?.fastag_security_deposit);
    const accessoriesTotal = num(acs?.total_bill_amount);
    const grandTotalC = exShowroom + tcs + insurancePremium + roadTax + fastag + accessoriesTotal;
    const invoicedAmount = num(acc?.total_invoice_amount) || (exShowroom + tcs);

    const excessRefund = grandTotalC > 0 && collectedTotal > grandTotalC ? collectedTotal - grandTotalC : 0;
    const balanceDue = grandTotalC > collectedTotal ? grandTotalC - collectedTotal : 0;
    const startTs = new Date(d.booking_date || b.created_at).getTime();
    const daysOpen = Number.isFinite(startTs) ? Math.max(0, Math.round((nowMs - startTs) / 86400000)) : 0;

    return {
      id: b.id,
      customer_id: b.customer_id,
      customer_name: d.customer_name || 'Customer Booking',
      booking_number: d.booking_number || '',
      booking_date: d.booking_date || b.created_at.slice(0, 10),
      model: d.model || '',
      suffix: d.suffix_1 || '',
      colour: d.colour_1 || '',
      allocation_ref: sub?.allocation_ref || '',
      special_request: Boolean(sub?.tl_special_request),
      special_request_notes: sub?.tl_special_request_notes || '',
      state: b.state,
      so_name: b.so_name || '',
      updated_at: b.updated_at,
      stageKey,
      stageLabel,
      nextOwner,
      daysOpen,
      exShowroom,
      tcs,
      insurancePremium,
      roadTax,
      fastag,
      accessoriesTotal,
      grandTotalC,
      invoiceNumber: acc?.invoice_number || '',
      invoiceDate: acc?.invoice_date || '',
      invoicedAmount,
      insuranceIssued: pol?.status === 'issued',
      roadTaxPaid: Boolean(acc?.road_tax_receipt_no),
      accessoriesDone: Boolean(acs?.status === 'forwarded_bo' || acs?.status === 'billed' || acs?.status === 'submitted_so'),
      deliveredDate: del?.delivered_at ? String(del.delivered_at).slice(0, 10) : '',
      archivedAt: del?.archived_at ? String(del.archived_at) : '',
      securityReturned: Boolean(del?.security_file_returned_at || del?.archived_at),
      collectedTotal,
      forwardedTotal,
      verifiedReceiptCount: verified.length,
      forwardedReceiptCount: forwarded.length,
      pendingReceiptCount: pending.length,
      excessRefund,
      balanceDue,
      nettProfit: fin?.nett_profit !== null && fin?.nett_profit !== undefined ? Number(fin.nett_profit) : null,
      monthClosedYm: fin?.month_closed_ym || null,
      financeType: (fin?.finance_type as 'in_house' | 'cash' | 'outer' | null) || null,
      financeReason: fin?.finance_non_inhouse_reason || null,
      outerBank: fin?.outer_finance_bank || null,
      outerRoi: fin?.outer_finance_roi !== null && fin?.outer_finance_roi !== undefined ? Number(fin.outer_finance_roi) : null,
      hasInHouseDo: bPays.some(p => p.payment_type === 'loan_disbursement'),
      tlApproved: Boolean(sub?.tl_approved_at),
    };
  });

  const receiptRows: FinanceReceiptRow[] = allPayments.map(p => {
    const bk = p.bookings as { data?: unknown } | null;
    const d = bookingData((bk?.data ?? {}) as never);
    return {
      id: p.id,
      booking_id: p.booking_id,
      customer_name: d.customer_name || 'Customer',
      booking_number: d.booking_number || '',
      model: d.model || '',
      payment_type: p.payment_type,
      payment_method: p.payment_method,
      amount: num(p.amount),
      reference_no: p.reference_no,
      receipt_no: p.receipt_no,
      status: p.status,
      proof_document_id: p.proof_document_id,
      receipt_document_id: p.receipt_document_id,
      created_at: p.created_at,
      verified_at: p.verified_at,
      forwarded_to_accounts_at: p.forwarded_to_accounts_at,
      forwarded_by_name: p.forwarded_by_name,
      finance_batch_ref: p.finance_batch_ref,
      finance_notes: p.finance_notes,
    };
  });

  const defaultMonthYm = new Date().toISOString().slice(0, 7);

  return (
    <FinanceControlTower
      branchId={branchId}
      branchName={branchName}
      asParam={asParam || 'fin'}
      initialTab={params.tab}
      defaultMonthYm={defaultMonthYm}
      bookings={bookingRows}
      receipts={receiptRows}
      closings={(closingsRes.data || []) as MonthClosingRecord[]}
    />
  );
}
