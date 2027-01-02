import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { Icon } from '@/components/workspace/icon';
import { bookingData } from '@/modules/bookings/fields';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { CashierVerifyForm } from '@/components/cashier/cashier-verify-form';
import { IssueReceiptModal, type CashierBookingOption } from '@/components/cashier/issue-receipt-modal';
import { QueueAutoSearch } from '@/components/workspace/queue-auto-search';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { cachedQuery, CACHE_TAGS } from '@/lib/cache-tags';
import styles from './cashier.module.css';

export const metadata: Metadata = { title: 'Cashier' };

const METHOD_FILTERS = [
  { key: 'upi', label: 'UPI' },
  { key: 'card', label: 'Card' },
  { key: 'cheque', label: 'Cheque' },
  { key: 'cash', label: 'Cash' },
  { key: 'finance_do', label: 'Bank DO / NEFT' },
] as const;

export default async function CashierPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; method?: string; q?: string; as?: string }>;
}) {
  const params = await searchParams;
  const asParam = params.as || '';
  const queryText = (params.q || '').trim().toLowerCase();
  const rawTab = params.tab || params.method || 'all';
  const activeTab = ['all', 'pending', 'upi', 'card', 'cheque', 'cash', 'finance_do'].includes(rawTab)
    ? rawTab
    : 'all';

  const session = await requireStaff(asParam || 'cashier');
  const cashierMembership = session.memberships.find((m) => m.role === 'Cashier');
  if (!cashierMembership) redirect('/workspace');

  const branchId = cashierMembership.branch_id;

  const [payments, branchBookingsRes] = await Promise.all([
    cachedQuery(
      ['cashier-queue', branchId, session.user.id, cashierMembership.role],
      [CACHE_TAGS.queues.cashier],
      30,
      async () => {
        const { data, error } = await session.client
          .from('booking_payments')
          .select(
            'id,booking_id,amount,payment_method,payment_type,reference_no,proof_document_id,receipt_document_id,status,receipt_no,verified_at,created_at,bookings(state,revision,customer_id,data,deleted_at,sales_submissions(tl_special_request,tl_special_request_notes))',
          )
          .eq('branch_id', branchId)
          .order('created_at', { ascending: false });
        if (error) throw new Error('Cashier payments queue unavailable');
        return data || [];
      },
    ),
    session.client
      .from('bookings')
      .select('id,state,revision,cashier_sent_at,updated_at,data,delivery_records(sm_gate_pass_approved_at,gate_pass_no)')
      .eq('branch_id', branchId)
      .is('deleted_at', null)
      .neq('state', 'archived')
      .order('updated_at', { ascending: false })
      .limit(200),
  ]);

  const bookingOptions: CashierBookingOption[] = (branchBookingsRes.data || [])
    .filter((b) => {
      const dr = Array.isArray(b.delivery_records) ? b.delivery_records[0] : b.delivery_records;
      return !(dr?.sm_gate_pass_approved_at || dr?.gate_pass_no);
    })
    .map((b) => {
    const bd = bookingData(b.data);
    const order = bd.booking_number || b.id.slice(0, 8);
    const cust = bd.customer_name || 'Customer';
    const veh = bd.model ? ` · ${bd.model}` : '';
    return {
      id: b.id,
      state: b.state,
      label: `${order} · ${cust}${veh}`,
    };
  });

  const allPayments = (payments || [])
    .filter((p) => {
      const booking = p.bookings as { state: string; revision: number; customer_id: string | null; data: unknown; deleted_at: string | null } | null;
      return Boolean(booking && !booking.deleted_at);
    })
    .sort((a, b) => {
      const aPending = a.status === 'pending_verification' ? 0 : 1;
      const bPending = b.status === 'pending_verification' ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

  const bookingIdsWithPendingPay = new Set(
    allPayments.filter((p) => p.status === 'pending_verification').map((p) => p.booking_id),
  );
  const counterReviewBookings = (branchBookingsRes.data || []).filter(
    (b) => b.state === 'cashier_review' && !bookingIdsWithPendingPay.has(b.id),
  );

  const totalPending =
    allPayments.filter((p) => p.status === 'pending_verification').length + counterReviewBookings.length;

  const matchesMethodFilter = (p: (typeof allPayments)[number], key: string) => {
    if (key === 'finance_do') {
      return (
        p.payment_method === 'finance_do' ||
        p.payment_method === 'neft_rtgs' ||
        p.payment_type === 'loan_disbursement'
      );
    }
    return p.payment_method === key;
  };

  const methodCounts = Object.fromEntries(
    METHOD_FILTERS.map((m) => [m.key, allPayments.filter((p) => matchesMethodFilter(p, m.key)).length]),
  );

  let filtered =
    activeTab === 'pending'
      ? allPayments.filter((p) => p.status === 'pending_verification')
      : activeTab === 'all'
      ? allPayments
      : allPayments.filter((p) => matchesMethodFilter(p, activeTab));

  if (queryText) {
    filtered = filtered.filter((p) => {
      const bData = bookingData(p.bookings?.data);
      const hay = [
        bData.customer_name,
        bData.booking_number,
        bData.model,
        p.reference_no,
        p.receipt_no,
        p.payment_method,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(queryText);
    });
  }

  const buildTabHref = (tabKey: string) => {
    const sp = new URLSearchParams();
    if (tabKey !== 'all') sp.set('tab', tabKey);
    if (queryText) sp.set('q', queryText);
    if (asParam) sp.set('as', asParam);
    const qs = sp.toString();
    return qs ? `/cashier?${qs}` : '/cashier';
  };

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1>Cashier</h1>
      </div>

      <div className={styles.filterRow}>
        <div className={styles.filterBar}>
          <Link
            href={buildTabHref('all')}
            className={`${styles.filterPill} ${activeTab === 'all' ? styles.filterPillActive : ''}`}
          >
            All ({allPayments.length})
          </Link>
          <Link
            href={buildTabHref('pending')}
            className={`${styles.filterPill} ${activeTab === 'pending' ? styles.filterPillActive : ''}`}
          >
            {totalPending > 0 && <span className={styles.pendingDot} aria-hidden="true" />}
            Pending ({totalPending})
          </Link>
          {METHOD_FILTERS.filter((m) => (methodCounts[m.key] || 0) > 0 || activeTab === m.key).map((m) => (
            <Link
              key={m.key}
              href={buildTabHref(m.key)}
              className={`${styles.filterPill} ${activeTab === m.key ? styles.filterPillActive : ''}`}
            >
              {m.label} ({methodCounts[m.key] || 0})
            </Link>
          ))}
        </div>

        <QueueAutoSearch
          basePath="/cashier"
          initialQuery={params.q || ''}
          activeTab={activeTab}
          asParam={asParam}
          placeholder="Search customer, Order ID, receipt..."
          ariaLabel="Search Cashier transactions"
          wrapClassName={styles.searchWrap}
          inputClassName={styles.searchInput}
          clearClassName={styles.searchClear}
        />
      </div>

      <div className={styles.tableWrap}>
        {filtered.length === 0 && (activeTab !== 'all' && activeTab !== 'pending' || counterReviewBookings.length === 0) ? (
          <div className={styles.empty}>
            <Icon name="receipt" />
            <h3>No collections found</h3>
            <p>
              {queryText
                ? 'No payments match your search.'
                : activeTab === 'pending'
                ? 'All payments have been verified.'
                : 'No transactions recorded under this filter.'}
            </p>
          </div>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Sl. No.</th>
                <th>Customer &amp; Order</th>
                <th>Mode</th>
                <th>Reference &amp; Date</th>
                <th className={styles.amountHeader}>Amount</th>
                <th className={styles.actionHeader}>Verification / Receipt</th>
              </tr>
            </thead>
            <tbody>
              {(activeTab === 'all' || activeTab === 'pending') &&
                counterReviewBookings.map((cb, cIdx) => {
                  const bData = bookingData(cb.data);
                  return (
                    <tr key={`counter-${cb.id}`} style={{ background: '#fffbeb' }}>
                      <td className={styles.slCell}>C{cIdx + 1}</td>
                      <td>
                        <span className={styles.customerName}>{bData.customer_name || 'Customer Name'}</span>
                        <span className={styles.customerMeta}>
                          Order {bData.booking_number || 'Pending'} · {bData.model || 'Toyota Vehicle'}
                        </span>
                      </td>
                      <td>
                        <div className={styles.modeWrap}>
                          <span className={styles.methodBadge}>Counter</span>
                          <span className={styles.typePill}>Advance</span>
                        </div>
                      </td>
                      <td>
                        <span className={styles.refText}>Sent by SO for Receipt</span>
                        <span className={styles.dateSub}>
                          {new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(
                            new Date(cb.cashier_sent_at || cb.updated_at),
                          )}
                        </span>
                      </td>
                      <td className={styles.amountCell}>Enter at Desk</td>
                      <td>
                        <IssueReceiptModal
                          bookings={bookingOptions}
                          defaultBookingId={cb.id}
                          triggerLabel="Issue Receipt & Return to SO"
                          inline
                        />
                      </td>
                    </tr>
                  );
                })}
              {filtered.map((pay, idx) => {
                const bData = bookingData(pay.bookings?.data);
                const bookingMeta = pay.bookings as {
                  state?: string;
                  revision?: number;
                  sales_submissions?:
                    | { tl_special_request?: boolean | null; tl_special_request_notes?: string | null }
                    | Array<{ tl_special_request?: boolean | null; tl_special_request_notes?: string | null }>
                    | null;
                } | null;
                const bookingSub = Array.isArray(bookingMeta?.sales_submissions)
                  ? bookingMeta.sales_submissions[0]
                  : bookingMeta?.sales_submissions;
                const isVerified = pay.status === 'verified';
                const officialReceiptDocId = pay.receipt_document_id || null;
                const customerSlipDocId = pay.proof_document_id || null;

                return (
                  <tr key={pay.id}>
                    <td className={styles.slCell}>{idx + 1}</td>
                    <td>
                      <span className={styles.customerName}>{bData.customer_name || 'Customer Name'}</span>
                      <span className={styles.customerMeta}>
                        Order {bData.booking_number || 'Pending'} · {bData.model || 'Toyota Vehicle'}
                      </span>
                      {bookingSub?.tl_special_request && (
                        <div style={{ marginTop: '4px' }}>
                          <SpecialRequestBadge
                            active
                            notes={bookingSub.tl_special_request_notes}
                            compact
                          />
                        </div>
                      )}
                    </td>
                    <td>
                      <div className={styles.modeWrap}>
                        <span className={styles.methodBadge}>{pay.payment_method}</span>
                        <span
                          className={`${styles.typePill} ${
                            pay.payment_type === 'balance_payment' || pay.payment_type === 'loan_disbursement' || pay.payment_type === 'margin_money'
                              ? styles.typePillBalance
                              : ''
                          }`}
                        >
                          {pay.payment_type === 'loan_disbursement'
                            ? 'In-House DO'
                            : pay.payment_type === 'balance_payment'
                            ? 'Part Payment'
                            : pay.payment_type === 'margin_money'
                            ? 'Margin Money'
                            : 'Advance'}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className={`${styles.refText} ${!pay.reference_no ? styles.refEmpty : ''}`}>
                        {pay.reference_no || '—'}
                      </span>
                      <span className={styles.dateSub}>
                        {new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(
                          new Date(pay.created_at),
                        )}
                      </span>
                    </td>
                    <td className={styles.amountCell}>₹{Number(pay.amount).toLocaleString('en-IN')}</td>
                    <td>
                      {isVerified ? (
                        <div className={styles.verifiedCell}>
                          <div className={styles.verifiedInfo}>
                            <span className={styles.statusVerified}>Verified</span>
                            {pay.receipt_no ? (
                              <span className={styles.receiptNoText}>#{pay.receipt_no}</span>
                            ) : (
                              <span className={styles.receiptNoText}>Receipt Attached</span>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            {officialReceiptDocId && (
                              <DocumentPreviewModal
                                documentId={officialReceiptDocId}
                                label="Receipt"
                                title={`${pay.receipt_no ? `Official Receipt #${pay.receipt_no}` : 'Official Receipt'} · ${bData.customer_name || 'Customer'}`}
                                subtitle={`${pay.payment_method?.toUpperCase()} · ₹${Number(pay.amount).toLocaleString('en-IN')}`}
                              />
                            )}
                            {customerSlipDocId && customerSlipDocId !== officialReceiptDocId && (
                              <DocumentPreviewModal
                                documentId={customerSlipDocId}
                                label={pay.payment_type === 'loan_disbursement' ? 'DO Copy' : 'SO Slip'}
                                title={`${pay.payment_type === 'loan_disbursement' ? 'Bank DO Copy' : 'Customer Slip'} · ${bData.customer_name || 'Customer'}`}
                                subtitle={`${pay.payment_method?.toUpperCase()} · ₹${Number(pay.amount).toLocaleString('en-IN')}`}
                              />
                            )}
                          </div>
                        </div>
                      ) : (
                        <CashierVerifyForm
                          paymentId={pay.id}
                          bookingId={pay.booking_id}
                          bookingState={bookingMeta?.state}
                          bookingRevision={bookingMeta?.revision}
                          customerName={bData.customer_name}
                          amount={Number(pay.amount)}
                          paymentMethod={pay.payment_method}
                          paymentType={pay.payment_type}
                          referenceNo={pay.reference_no}
                          proofDocumentId={customerSlipDocId}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
