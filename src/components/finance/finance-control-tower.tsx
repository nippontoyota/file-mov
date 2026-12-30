'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from '@/components/toast';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { DISBURSEMENT_METHOD_OPTIONS } from '@/modules/finance/options';
import {
  closeFinanceMonth,
  recordFinanceDisbursementReceipt,
  reopenFinanceMonth,
} from '@/modules/finance/actions';
import styles from './finance.module.css';

export interface FinanceBookingRow {
  id: string;
  customer_id: string | null;
  customer_name: string;
  booking_number: string;
  booking_date: string;
  model: string;
  suffix: string;
  colour: string;
  allocation_ref: string;
  special_request?: boolean;
  special_request_notes?: string;
  state: string;
  so_name: string;
  updated_at: string;
  stageKey: 'sales' | 'bo_ins' | 'accounts' | 'accessories' | 'delivered';
  stageLabel: string;
  nextOwner: string;
  daysOpen: number;
  exShowroom: number;
  tcs: number;
  insurancePremium: number;
  roadTax: number;
  fastag: number;
  accessoriesTotal: number;
  grandTotalC: number;
  invoiceNumber: string;
  invoiceDate: string;
  invoicedAmount: number;
  insuranceIssued: boolean;
  roadTaxPaid: boolean;
  accessoriesDone: boolean;
  deliveredDate: string;
  archivedAt: string;
  securityReturned: boolean;
  collectedTotal: number;
  forwardedTotal: number;
  verifiedReceiptCount: number;
  forwardedReceiptCount: number;
  pendingReceiptCount: number;
  excessRefund: number;
  balanceDue: number;
  nettProfit: number | null;
  monthClosedYm: string | null;
  financeType: 'in_house' | 'cash' | 'outer' | null;
  financeReason: string | null;
  outerBank: string | null;
  outerRoi: number | null;
  hasInHouseDo: boolean;
  tlApproved: boolean;
}

export interface FinanceReceiptRow {
  id: string;
  booking_id: string;
  customer_name: string;
  booking_number: string;
  model: string;
  payment_type: string;
  payment_method: string;
  amount: number;
  reference_no: string;
  receipt_no: string | null;
  status: string;
  proof_document_id: string | null;
  receipt_document_id: string | null;
  created_at: string;
  verified_at: string | null;
  forwarded_to_accounts_at: string | null;
  forwarded_by_name: string | null;
  finance_batch_ref: string | null;
  finance_notes: string | null;
}

export interface MonthClosingRecord {
  id: string;
  period_ym: string;
  cohort_basis: string;
  status: string;
  closed_booking_count: number;
  total_invoiced_amount: number;
  total_collected_amount: number;
  total_nett_amount: number;
  notes: string | null;
  closed_by_name: string;
  closed_at: string;
  reopened_by_name: string | null;
  reopened_at: string | null;
  reopen_reason: string | null;
}

interface FinanceControlTowerProps {
  branchId: string;
  branchName: string;
  asParam?: string;
  initialTab?: string;
  defaultMonthYm: string;
  bookings: FinanceBookingRow[];
  receipts: FinanceReceiptRow[];
  closings: MonthClosingRecord[];
}

function inr(n: number): string {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

export function FinanceControlTower({
  branchId,
  asParam = 'fin',
  initialTab,
  defaultMonthYm,
  bookings,
  closings,
}: FinanceControlTowerProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const initialMainTab = initialTab === 'closing' ? 'closing' : 'tracking';
  const [activeTab, setActiveTab] = useState<'tracking' | 'closing'>(initialMainTab);

  // Tab 1: Overall Tracking filters
  const [finTypeFilter, setFinTypeFilter] = useState<'all' | 'pending' | 'in_house' | 'cash' | 'outer'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [showDoModal, setShowDoModal] = useState(false);
  const [doBookingId, setDoBookingId] = useState(bookings[0]?.id || '');
  const [doMethod, setDoMethod] = useState<'finance_do' | 'neft_rtgs' | 'cheque'>('finance_do');
  const [doAmount, setDoAmount] = useState('');
  const [doRef, setDoRef] = useState('');
  const [doNotes, setDoNotes] = useState('');

  // Month-End Closing state
  const [periodYm, setPeriodYm] = useState(defaultMonthYm);
  const [cohortBasis, setCohortBasis] = useState<'invoice_date' | 'delivery_date' | 'booking_date'>('invoice_date');
  const [closingFilter, setClosingFilter] = useState<'all' | 'ready' | 'exceptions'>('all');
  const [closeNotes, setCloseNotes] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [showReopenBox, setShowReopenBox] = useState(false);

  const asQuery = asParam ? `?as=${encodeURIComponent(asParam)}` : '';

  const currentClosing = useMemo(
    () => closings.find(c => c.period_ym === periodYm) || null,
    [closings, periodYm]
  );

  // Tab 1 Filtered Bookings
  const filteredBookings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bookings.filter(b => {
      if (finTypeFilter === 'pending' && b.financeType !== null) return false;
      if (finTypeFilter !== 'all' && finTypeFilter !== 'pending' && b.financeType !== finTypeFilter) return false;
      if (!q) return true;
      return (
        b.customer_name.toLowerCase().includes(q) ||
        b.booking_number.toLowerCase().includes(q) ||
        (b.customer_id || '').toLowerCase().includes(q) ||
        b.allocation_ref.toLowerCase().includes(q) ||
        b.model.toLowerCase().includes(q) ||
        (b.outerBank || '').toLowerCase().includes(q)
      );
    });
  }, [bookings, finTypeFilter, searchQuery]);

  const financeMix = useMemo(() => {
    let inHouse = 0;
    let cash = 0;
    let outer = 0;
    let pending = 0;
    for (const b of bookings) {
      if (b.financeType === 'in_house') inHouse += 1;
      else if (b.financeType === 'cash') cash += 1;
      else if (b.financeType === 'outer') outer += 1;
      else pending += 1;
    }
    return { inHouse, cash, outer, pending };
  }, [bookings]);

  const handleCreateDisbursement = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending) return;
    const amt = Number(doAmount);
    if (!doBookingId || !Number.isFinite(amt) || amt <= 0) {
      toast.error('Select a booking and enter a valid amount.');
      return;
    }
    startTransition(async () => {
      const res = await recordFinanceDisbursementReceipt({
        bookingId: doBookingId,
        amount: amt,
        method: doMethod,
        referenceNo: doRef,
        forwardImmediately: false,
        notes: doNotes,
        asRole: asParam,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Bank disbursement receipt recorded.');
      setShowDoModal(false);
      setDoAmount('');
      setDoRef('');
      setDoNotes('');
      router.refresh();
    });
  };

  // Tab 3 Month-End Cohort Computation
  const monthCohort = useMemo(() => {
    return bookings
      .filter(b => {
        const rawDate =
          cohortBasis === 'invoice_date'
            ? b.invoiceDate
            : cohortBasis === 'delivery_date'
            ? b.deliveredDate
            : b.booking_date;
        if (!rawDate) return false;
        return rawDate.slice(0, 7) === periodYm;
      })
      .map(b => {
        const receiptsClean = b.verifiedReceiptCount > 0 && b.pendingReceiptCount === 0;
        const isReadyToClose =
          receiptsClean &&
          b.insuranceIssued &&
          Boolean(b.invoiceNumber) &&
          b.roadTaxPaid &&
          b.nettProfit !== null;
        return {
          ...b,
          receiptsClean,
          isReadyToClose,
        };
      });
  }, [bookings, cohortBasis, periodYm]);

  const filteredMonthCohort = useMemo(() => {
    if (closingFilter === 'ready') return monthCohort.filter(b => b.isReadyToClose);
    if (closingFilter === 'exceptions') return monthCohort.filter(b => !b.isReadyToClose);
    return monthCohort;
  }, [monthCohort, closingFilter]);

  const monthStats = useMemo(() => {
    const invoiced = monthCohort.reduce((s, b) => s + b.invoicedAmount, 0);
    const collected = monthCohort.reduce((s, b) => s + b.collectedTotal, 0);
    const nett = monthCohort.reduce((s, b) => s + (b.nettProfit || 0), 0);
    const readyCount = monthCohort.filter(b => b.isReadyToClose).length;
    return {
      count: monthCohort.length,
      readyCount,
      exceptionCount: monthCohort.length - readyCount,
      invoiced,
      collected,
      nett,
    };
  }, [monthCohort]);

  const handleCloseMonth = () => {
    if (isPending) return;
    startTransition(async () => {
      const eligibleIds = monthCohort.filter(b => b.isReadyToClose).map(b => b.id);
      const res = await closeFinanceMonth({
        branchId,
        periodYm,
        cohortBasis,
        bookingIds: eligibleIds,
        notes: closeNotes,
        snapshot: {
          cohort_count: monthStats.count,
          ready_count: monthStats.readyCount,
          exception_count: monthStats.exceptionCount,
          total_invoiced: monthStats.invoiced,
          total_collected: monthStats.collected,
          total_nett: monthStats.nett,
        },
        asRole: asParam,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || `Month-end ${periodYm} closed.`);
      setCloseNotes('');
      router.refresh();
    });
  };

  const handleReopenMonth = () => {
    if (isPending) return;
    startTransition(async () => {
      const res = await reopenFinanceMonth({
        branchId,
        periodYm,
        reason: reopenReason,
        asRole: asParam,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || `Month-end ${periodYm} reopened.`);
      setShowReopenBox(false);
      setReopenReason('');
      router.refresh();
    });
  };

  const typeFilterPills = useMemo(() => {
    const pills: Array<{ key: 'all' | 'pending' | 'in_house' | 'cash' | 'outer'; label: string }> = [
      { key: 'all', label: 'All' },
    ];
    if (financeMix.pending > 0) pills.push({ key: 'pending', label: `Unclassified (${financeMix.pending})` });
    if (financeMix.inHouse > 0) pills.push({ key: 'in_house', label: `In-House (${financeMix.inHouse})` });
    if (financeMix.cash > 0) pills.push({ key: 'cash', label: `Cash (${financeMix.cash})` });
    if (financeMix.outer > 0) pills.push({ key: 'outer', label: `Outer (${financeMix.outer})` });
    return pills;
  }, [financeMix]);

  return (
    <div className={styles.container}>
      {/* Single Compact Header, Tabs & Action Bar */}
      <div className={styles.tabsBar}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', color: '#0f172a' }}>
            Finance Desk
          </h1>

          <div className={styles.tabGroup} role="tablist" aria-label="Finance Officer Sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'tracking'}
              className={`${styles.tabBtn} ${activeTab === 'tracking' ? styles.tabBtnActive : ''}`}
              onClick={() => setActiveTab('tracking')}
            >
              <span>Files</span>
              {bookings.length > 0 && <span className={styles.tabCountBadge}>{bookings.length}</span>}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'closing'}
              className={`${styles.tabBtn} ${activeTab === 'closing' ? styles.tabBtnActive : ''}`}
              onClick={() => setActiveTab('closing')}
            >
              <span>Month-End</span>
              {currentClosing?.status === 'closed' && (
                <span className={styles.tabCountBadge}>Closed</span>
              )}
            </button>
          </div>
        </div>

        <button
          type="button"
          className={styles.outlineBtn}
          onClick={() => setShowDoModal(true)}
        >
          + Bank DO / NEFT
        </button>
      </div>

      {/* TAB 1: FILES */}
      {activeTab === 'tracking' && (
        <>
          <div className={styles.filterRow}>
            {typeFilterPills.length > 2 && (
              <div className={styles.pillRow}>
                {typeFilterPills.map(fp => (
                  <button
                    key={fp.key}
                    type="button"
                    className={`${styles.filterPill} ${finTypeFilter === fp.key ? styles.filterPillActive : ''}`}
                    onClick={() => setFinTypeFilter(fp.key)}
                  >
                    {fp.label}
                  </button>
                ))}
              </div>
            )}

            <input
              type="search"
              placeholder="Search customer, Order ID, VIN..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className={styles.searchInput}
              aria-label="Search finance files"
            />
          </div>

          <div className={styles.tableCard}>
            <table className={styles.dataTable}>
              <thead>
                <tr>
                  <th>Customer &amp; Order</th>
                  <th>Vehicle &amp; VIN</th>
                  <th>Finance Type</th>
                  <th>Stage</th>
                  <th>Bank DO</th>
                  <th>Payments</th>
                </tr>
              </thead>
              <tbody>
                {filteredBookings.length === 0 ? (
                  <tr>
                    <td colSpan={6} className={styles.emptyState}>
                      No files found.
                    </td>
                  </tr>
                ) : (
                  filteredBookings.map(b => {
                    const targetHref = `/finance/${b.id}${asQuery}`;
                    return (
                    <tr
                      key={b.id}
                      onClick={() => router.push(targetHref)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td>
                        <div className={styles.cellStack}>
                          <Link
                            href={targetHref}
                            className={styles.cellPrimary}
                            onClick={e => e.stopPropagation()}
                          >
                            {b.customer_name || 'Customer'}
                          </Link>
                          <span className={styles.cellSub}>
                            #{b.booking_number || b.id.slice(0, 8)} · {b.so_name || 'SO'}
                          </span>
                          {b.special_request && (
                            <span style={{ marginTop: '3px', display: 'inline-block' }}>
                              <SpecialRequestBadge active notes={b.special_request_notes} compact />
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className={styles.cellStack}>
                          <span>{[b.model, b.suffix].filter(Boolean).join(' ') || '—'}</span>
                          {b.allocation_ref ? (
                            <code className={styles.monoCode}>{b.allocation_ref}</code>
                          ) : (
                            <span className={styles.cellSub}>Unallotted</span>
                          )}
                        </div>
                      </td>
                      <td>
                        {b.financeType === 'in_house' ? (
                          <span className={`${styles.pill} ${styles.pillGreen}`}>In-House</span>
                        ) : b.financeType === 'cash' ? (
                          <span className={`${styles.pill} ${styles.pillAmber}`}>Cash Purchase</span>
                        ) : b.financeType === 'outer' ? (
                          <div className={styles.cellStack}>
                            <span className={`${styles.pill} ${styles.pillRed}`}>
                              Outer · {b.outerBank || 'Bank'}
                            </span>
                            {b.outerRoi && (
                              <span className={styles.cellSub}>{b.outerRoi}% ROI</span>
                            )}
                          </div>
                        ) : (
                          <span className={`${styles.pill} ${styles.pillSlate}`}>
                            {b.tlApproved ? 'Classify Deal' : 'Pending TL'}
                          </span>
                        )}
                      </td>
                      <td>
                        <span
                          className={`${styles.pill} ${
                            b.stageKey === 'delivered'
                              ? styles.pillGreen
                              : b.stageKey === 'accounts'
                              ? styles.pillBlue
                              : styles.pillAmber
                          }`}
                        >
                          {b.stageLabel}
                        </span>
                      </td>
                      <td>
                        {b.financeType === 'in_house' || b.hasInHouseDo ? (
                          <span className={`${styles.pill} ${b.hasInHouseDo ? styles.pillGreen : styles.pillAmber}`}>
                            {b.hasInHouseDo ? 'DO Added' : 'DO Pending'}
                          </span>
                        ) : (
                          <span className={styles.cellSub}>—</span>
                        )}
                      </td>
                      <td>
                        <div className={styles.cellStack}>
                          <span className={styles.numCell}>{inr(b.collectedTotal)}</span>
                          <span className={styles.cellSub}>
                            {b.pendingReceiptCount > 0
                              ? `${b.pendingReceiptCount} with Cashier`
                              : `${b.verifiedReceiptCount} verified`}
                          </span>
                        </div>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* TAB 2: MONTH-END CLOSING */}
      {activeTab === 'closing' && (
        <>
          <div className={`${styles.closingBanner} ${currentClosing?.status === 'closed' ? styles.closingBannerLocked : ''}`}>
            <div className={styles.monthControls}>
              <label className={styles.fieldLabel}>
                Closing Month
                <input
                  type="month"
                  value={periodYm}
                  onChange={e => setPeriodYm(e.target.value)}
                  className={styles.monthInput}
                />
              </label>

              <div className={styles.fieldLabel} style={{ minWidth: 215 }}>
                <span>Cohort Basis</span>
                <InHouseSelect
                  id="fin-cohort-basis"
                  name="cohort_basis"
                  label="Cohort Basis"
                  compact
                  size="sm"
                  value={cohortBasis}
                  onChange={val => setCohortBasis(val as typeof cohortBasis)}
                  options={[
                    { value: 'invoice_date', label: 'Invoice Date (Retail Books)' },
                    { value: 'delivery_date', label: 'Delivery Date' },
                    { value: 'booking_date', label: 'Booking Date' },
                  ]}
                />
              </div>

              <div className={styles.cellStack} style={{ paddingLeft: 6 }}>
                <strong>
                  {currentClosing?.status === 'closed'
                    ? `Books Closed (${periodYm})`
                    : `${monthStats.readyCount} of ${monthStats.count} files reconciled for ${periodYm}`}
                </strong>
                <span className={styles.cellSub}>
                  Invoiced: {inr(monthStats.invoiced)} · Collected: {inr(monthStats.collected)} · Side 3 Nett: {inr(monthStats.nett)}
                </span>
              </div>
            </div>

            <div className={styles.monthControls}>
              {currentClosing?.status === 'closed' ? (
                <>
                  <span className={`${styles.pill} ${styles.pillGreen}`}>
                    Closed by {currentClosing.closed_by_name}
                  </span>
                  <button
                    type="button"
                    className={styles.outlineBtn}
                    onClick={() => setShowReopenBox(v => !v)}
                  >
                    Reopen Month
                  </button>
                </>
              ) : (
                <>
                  <input
                    type="text"
                    placeholder="Closing notes (optional)..."
                    value={closeNotes}
                    onChange={e => setCloseNotes(e.target.value)}
                    className={styles.batchInput}
                  />
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={isPending || monthStats.readyCount === 0}
                    onClick={handleCloseMonth}
                    title={
                      monthStats.readyCount === 0
                        ? 'At least one fully reconciled file in this month cohort is required to close'
                        : `Lock ${monthStats.readyCount} reconciled files for ${periodYm}`
                    }
                  >
                    {isPending ? 'Closing...' : `Close Month-End (${monthStats.readyCount} Files)`}
                  </button>
                </>
              )}
            </div>
          </div>

          {showReopenBox && currentClosing?.status === 'closed' && (
            <div className={styles.batchBar}>
              <input
                type="text"
                placeholder="Mandatory audit reason to reopen closed month..."
                value={reopenReason}
                onChange={e => setReopenReason(e.target.value)}
                className={styles.batchInput}
                style={{ flex: 1, minWidth: 260 }}
              />
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={isPending || reopenReason.trim().length < 3}
                onClick={handleReopenMonth}
              >
                Confirm Reopen
              </button>
            </div>
          )}

          <div className={styles.filterRow}>
            <div className={styles.pillRow}>
              {[
                { key: 'all', label: `Cohort Files (${monthCohort.length})` },
                { key: 'ready', label: `Ready to Close (${monthStats.readyCount})` },
                { key: 'exceptions', label: `Open Exceptions (${monthStats.exceptionCount})` },
              ].map(p => (
                <button
                  key={p.key}
                  type="button"
                  className={`${styles.filterPill} ${closingFilter === p.key ? styles.filterPillActive : ''}`}
                  onClick={() => setClosingFilter(p.key as typeof closingFilter)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.tableCard}>
            <table className={styles.dataTable}>
              <thead>
                <tr>
                  <th>Booking &amp; Customer</th>
                  <th>Receipts Forwarded</th>
                  <th>Insurance &amp; Invoice</th>
                  <th>Tax &amp; Security</th>
                  <th>Side 3 NETT</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredMonthCohort.length === 0 ? (
                  <tr>
                    <td colSpan={7} className={styles.emptyState}>
                      No files match period {periodYm} under {cohortBasis.replace('_', ' ')}. Try switching Cohort Basis or Month.
                    </td>
                  </tr>
                ) : (
                  filteredMonthCohort.map(b => (
                    <tr key={b.id}>
                      <td>
                        <div className={styles.cellStack}>
                          <span className={styles.cellPrimary}>{b.customer_name}</span>
                          <span className={styles.cellSub}>
                            #{b.booking_number || b.id.slice(0, 8)} · {b.allocation_ref || b.model}
                          </span>
                        </div>
                      </td>
                      <td>
                        {b.receiptsClean ? (
                          <span className={`${styles.pill} ${styles.pillGreen}`}>
                            {inr(b.forwardedTotal)}
                          </span>
                        ) : (
                          <span className={`${styles.pill} ${styles.pillAmber}`}>
                            Pending Forward
                          </span>
                        )}
                      </td>
                      <td>
                        <div className={styles.cellStack}>
                          <span>{b.invoiceNumber || 'Uninvoiced'}</span>
                          <span className={styles.cellSub}>
                            {b.insuranceIssued ? 'Insured' : 'Ins Pending'} ·{' '}
                            {b.invoicedAmount > 0 ? inr(b.invoicedAmount) : '—'}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className={styles.cellStack}>
                          <span>{b.roadTaxPaid ? 'Road Tax Paid' : 'Tax Pending'}</span>
                          <span className={styles.cellSub}>
                            {b.securityReturned ? 'File Returned' : b.deliveredDate ? 'Delivered' : 'In Progress'}
                          </span>
                        </div>
                      </td>
                      <td className={styles.numCell}>
                        {b.nettProfit !== null ? inr(b.nettProfit) : 'Pending'}
                      </td>
                      <td>
                        {b.monthClosedYm === periodYm ? (
                          <span className={`${styles.pill} ${styles.pillGreen}`}>Locked ({periodYm})</span>
                        ) : b.isReadyToClose ? (
                          <span className={`${styles.pill} ${styles.pillBlue}`}>Ready</span>
                        ) : (
                          <span className={`${styles.pill} ${styles.pillAmber}`}>Exception</span>
                        )}
                      </td>
                      <td>
                        <Link href={`/finance/${b.id}${asQuery}`} className={styles.outlineBtn}>
                          {b.nettProfit === null ? 'Complete Side 3 →' : 'Inspect →'}
                        </Link>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Modal: Trigger Bank Loan DO to Cashier */}
      {showDoModal && (
        <div className={styles.modalBackdrop} role="dialog" aria-modal="true" aria-label="Trigger Bank Loan DO to Cashier" onClick={() => setShowDoModal(false)}>
          <form className={styles.modalCard} onClick={e => e.stopPropagation()} onSubmit={handleCreateDisbursement}>
            <h3 className={styles.modalTitle}>Trigger Bank Loan DO to Cashier</h3>

            <div className={styles.fieldLabel}>
              <span>Customer Booking File</span>
              <InHouseSelect
                id="fin-modal-booking"
                name="booking_id"
                label="Customer Booking File"
                compact
                size="sm"
                placeholder="Select a booking..."
                value={doBookingId}
                onChange={setDoBookingId}
                options={bookings.map(b => ({
                  value: b.id,
                  label: `${b.customer_name} (#${b.booking_number || b.id.slice(0, 8)} · ${b.model})`,
                }))}
              />
            </div>

            <div className={styles.formGrid2}>
              <div className={styles.fieldLabel}>
                <span>Method</span>
                <InHouseSelect
                  id="fin-modal-method"
                  name="do_method"
                  label="Method"
                  compact
                  size="sm"
                  value={doMethod}
                  onChange={val => setDoMethod(val as typeof doMethod)}
                  options={DISBURSEMENT_METHOD_OPTIONS}
                />
              </div>

              <label className={styles.fieldLabel}>
                Amount (Rs.) *
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={doAmount}
                  onChange={e => setDoAmount(e.target.value)}
                  placeholder="e.g. 1200000"
                  className={styles.fieldInput}
                />
              </label>
            </div>

            <label className={styles.fieldLabel}>
              Bank UTR / DO Number *
              <input
                type="text"
                required
                value={doRef}
                onChange={e => setDoRef(e.target.value)}
                placeholder="e.g. HDFC-DO-88241 or UTR..."
                className={styles.fieldInput}
              />
            </label>

            <label className={styles.fieldLabel}>
              Financier / Bank Note (Optional)
              <input
                type="text"
                value={doNotes}
                onChange={e => setDoNotes(e.target.value)}
                placeholder="e.g. TFS Sanction DO sent to Cashier for Official Receipt"
                className={styles.fieldInput}
              />
            </label>

            <div className={styles.modalActions}>
              <button type="button" className={styles.outlineBtn} onClick={() => setShowDoModal(false)}>
                Cancel
              </button>
              <button type="submit" className={styles.primaryBtn} disabled={isPending}>
                {isPending ? 'Triggering...' : 'Trigger DO to Cashier →'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
