'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { toast } from '@/components/toast';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import {
  closeFinanceMonth,
  forwardReceiptsToAccounts,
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

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(d);
}

function paymentTypeLabel(t: string): string {
  if (t === 'loan_disbursement') return 'Bank DO / Loan';
  if (t === 'margin_money') return 'Margin Money';
  if (t === 'balance_payment') return 'Part Payment';
  if (t === 'accessories') return 'Accessories';
  return 'Booking Advance';
}

export function FinanceControlTower({
  branchId,
  asParam = 'fin',
  initialTab,
  defaultMonthYm,
  bookings,
  receipts,
  closings,
}: FinanceControlTowerProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const initialMainTab =
    initialTab === 'receipts' || initialTab === 'closing' ? initialTab : 'tracking';
  const [activeTab, setActiveTab] = useState<'tracking' | 'receipts' | 'closing'>(initialMainTab);

  // Tab 1: Overall Tracking filters
  const [stageFilter, setStageFilter] = useState<'all' | FinanceBookingRow['stageKey']>('all');
  const [finTypeFilter, setFinTypeFilter] = useState<'all' | 'pending' | 'in_house' | 'cash' | 'outer'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Tab 2: Receipts Forwarding state
  const [receiptFilter, setReceiptFilter] = useState<'awaiting' | 'forwarded' | 'pending_cashier' | 'all'>('awaiting');
  const [receiptSearch, setReceiptSearch] = useState('');
  const [selectedReceiptIds, setSelectedReceiptIds] = useState<string[]>([]);
  const [batchRef, setBatchRef] = useState('');
  const [batchNotes, setBatchNotes] = useState('');
  const [showDoModal, setShowDoModal] = useState(false);
  const [doBookingId, setDoBookingId] = useState(bookings[0]?.id || '');
  const [doMethod, setDoMethod] = useState<'finance_do' | 'neft_rtgs' | 'cheque'>('finance_do');
  const [doAmount, setDoAmount] = useState('');
  const [doRef, setDoRef] = useState('');
  const [doNotes, setDoNotes] = useState('');

  // Tab 3: Month-End Closing state
  const [periodYm, setPeriodYm] = useState(defaultMonthYm);
  const [cohortBasis, setCohortBasis] = useState<'invoice_date' | 'delivery_date' | 'booking_date'>('invoice_date');
  const [closingFilter, setClosingFilter] = useState<'all' | 'ready' | 'exceptions'>('all');
  const [closeNotes, setCloseNotes] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [showReopenBox, setShowReopenBox] = useState(false);

  const asQuery = asParam ? `?as=${encodeURIComponent(asParam)}` : '';

  // Top KPI computations
  const awaitingForward = useMemo(
    () => receipts.filter(r => r.status === 'verified' && !r.forwarded_to_accounts_at),
    [receipts]
  );
  const forwardedReceipts = useMemo(
    () => receipts.filter(r => r.status === 'verified' && Boolean(r.forwarded_to_accounts_at)),
    [receipts]
  );
  const currentClosing = useMemo(
    () => closings.find(c => c.period_ym === periodYm) || null,
    [closings, periodYm]
  );

  // Tab 1 Filtered Bookings
  const filteredBookings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bookings.filter(b => {
      if (stageFilter !== 'all' && b.stageKey !== stageFilter) return false;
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
  }, [bookings, stageFilter, finTypeFilter, searchQuery]);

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

  // Tab 2 Filtered Receipts
  const filteredReceipts = useMemo(() => {
    const q = receiptSearch.trim().toLowerCase();
    return receipts.filter(r => {
      if (receiptFilter === 'awaiting' && !(r.status === 'verified' && !r.forwarded_to_accounts_at)) return false;
      if (receiptFilter === 'forwarded' && !(r.status === 'verified' && Boolean(r.forwarded_to_accounts_at))) return false;
      if (receiptFilter === 'pending_cashier' && r.status !== 'pending_verification') return false;
      if (!q) return true;
      return (
        r.customer_name.toLowerCase().includes(q) ||
        r.booking_number.toLowerCase().includes(q) ||
        r.reference_no.toLowerCase().includes(q) ||
        (r.receipt_no || '').toLowerCase().includes(q)
      );
    });
  }, [receipts, receiptFilter, receiptSearch]);

  const selectableAwaitingIds = useMemo(
    () => filteredReceipts.filter(r => r.status === 'verified' && !r.forwarded_to_accounts_at).map(r => r.id),
    [filteredReceipts]
  );

  const toggleReceiptSelection = (id: string) => {
    setSelectedReceiptIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const handleForwardIds = (ids: string[]) => {
    if (ids.length === 0 || isPending) return;
    startTransition(async () => {
      const res = await forwardReceiptsToAccounts({
        paymentIds: ids,
        batchRef,
        notes: batchNotes,
        asRole: asParam,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Receipts forwarded to Accounts.');
      setSelectedReceiptIds([]);
      setBatchRef('');
      setBatchNotes('');
      router.refresh();
    });
  };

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
        const receiptsClean = b.verifiedReceiptCount > 0 && b.verifiedReceiptCount === b.forwardedReceiptCount;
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

  return (
    <div className={styles.container}>
      {/* Top Header */}
      <div className={styles.headerRow}>
        <div>
          <h1>Finance Desk</h1>
        </div>

        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.outlineBtn}
            onClick={() => setShowDoModal(true)}
          >
            + Bank DO / NEFT
          </button>
        </div>
      </div>

      {/* Tight KPI Summary */}
      <div className={styles.kpiGrid} style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Active Files</span>
          <span className={styles.kpiValue}>{bookings.length}</span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Finance Mix</span>
          <span className={styles.kpiValue} style={{ fontSize: 18 }}>
            {financeMix.inHouse} In-House · {financeMix.cash} Cash · {financeMix.outer} Outer
          </span>
          {financeMix.pending > 0 && (
            <span className={styles.kpiMeta}>{financeMix.pending} awaiting classification</span>
          )}
        </div>

        <div className={`${styles.kpiCard} ${awaitingForward.length > 0 ? styles.kpiCardAlert : ''}`}>
          <span className={styles.kpiLabel}>Receipts to Forward</span>
          <span className={styles.kpiValue}>{awaitingForward.length}</span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Month-End ({periodYm})</span>
          <span className={styles.kpiValue}>
            {currentClosing?.status === 'closed' ? 'Closed' : 'Open'}
          </span>
        </div>
      </div>

      {/* Workspace Tabs */}
      <div className={styles.tabsBar}>
        <div className={styles.tabGroup} role="tablist" aria-label="Finance Officer Sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'tracking'}
            className={`${styles.tabBtn} ${activeTab === 'tracking' ? styles.tabBtnActive : ''}`}
            onClick={() => setActiveTab('tracking')}
          >
            <span>Files</span>
            <span className={styles.tabCountBadge}>{bookings.length}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'receipts'}
            className={`${styles.tabBtn} ${activeTab === 'receipts' ? styles.tabBtnActive : ''}`}
            onClick={() => setActiveTab('receipts')}
          >
            <span>Forward Receipts</span>
            <span className={styles.tabCountBadge}>{awaitingForward.length}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'closing'}
            className={`${styles.tabBtn} ${activeTab === 'closing' ? styles.tabBtnActive : ''}`}
            onClick={() => setActiveTab('closing')}
          >
            <span>Month-End</span>
            <span className={styles.tabCountBadge}>{monthStats.count}</span>
          </button>
        </div>
      </div>

      {/* TAB 1: FILES */}
      {activeTab === 'tracking' && (
        <>
          <div className={styles.filterRow}>
            <div className={styles.pillRow}>
              {[
                { key: 'all', label: 'All' },
                { key: 'sales', label: 'Sales' },
                { key: 'bo_ins', label: 'BO / Ins' },
                { key: 'accounts', label: 'Accounts' },
                { key: 'accessories', label: 'Accessories' },
                { key: 'delivered', label: 'Delivered' },
              ].map(p => (
                <button
                  key={p.key}
                  type="button"
                  className={`${styles.filterPill} ${stageFilter === p.key ? styles.filterPillActive : ''}`}
                  onClick={() => setStageFilter(p.key as typeof stageFilter)}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className={styles.pillRow}>
              {[
                { key: 'all', label: 'All Types' },
                { key: 'pending', label: `Unclassified (${financeMix.pending})` },
                { key: 'in_house', label: `In-House (${financeMix.inHouse})` },
                { key: 'cash', label: `Cash (${financeMix.cash})` },
                { key: 'outer', label: `Outer (${financeMix.outer})` },
              ].map(fp => (
                <button
                  key={fp.key}
                  type="button"
                  className={`${styles.filterPill} ${finTypeFilter === fp.key ? styles.filterPillActive : ''}`}
                  onClick={() => setFinTypeFilter(fp.key as typeof finTypeFilter)}
                >
                  {fp.label}
                </button>
              ))}
            </div>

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
                  <th>Receipts</th>
                  <th>Collected</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredBookings.length === 0 ? (
                  <tr>
                    <td colSpan={7} className={styles.emptyState}>
                      No files found.
                    </td>
                  </tr>
                ) : (
                  filteredBookings.map(b => (
                    <tr key={b.id}>
                      <td>
                        <div className={styles.cellStack}>
                          <span className={styles.cellPrimary}>{b.customer_name || 'Customer'}</span>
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
                          <div className={styles.cellStack}>
                            <span className={`${styles.pill} ${styles.pillGreen}`}>In-House · Ideal</span>
                            <span className={styles.cellSub}>
                              {b.hasInHouseDo ? 'DO Sent' : 'DO Pending'}
                            </span>
                          </div>
                        ) : b.financeType === 'cash' ? (
                          <div className={styles.cellStack}>
                            <span className={`${styles.pill} ${styles.pillAmber}`}>Cash Purchase</span>
                          </div>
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
                        {b.verifiedReceiptCount === 0 ? (
                          <span className={`${styles.pill} ${styles.pillSlate}`}>—</span>
                        ) : b.forwardedReceiptCount === b.verifiedReceiptCount ? (
                          <span className={`${styles.pill} ${styles.pillGreen}`}>
                            Forwarded ({b.forwardedReceiptCount})
                          </span>
                        ) : (
                          <span className={`${styles.pill} ${styles.pillAmber}`}>
                            {b.verifiedReceiptCount - b.forwardedReceiptCount} To Forward
                          </span>
                        )}
                      </td>
                      <td>
                        <div className={styles.cellStack}>
                          <span className={styles.numCell}>{inr(b.collectedTotal)}</span>
                          {b.invoicedAmount > 0 && (
                            <span className={styles.cellSub}>Inv {inr(b.invoicedAmount)}</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <Link href={`/finance/${b.id}${asQuery}`} className={styles.outlineBtn}>
                          Open →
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

      {/* TAB 2: FORWARD RECEIPTS TO ACCOUNTS */}
      {activeTab === 'receipts' && (
        <>
          <div className={styles.filterRow}>
            <div className={styles.pillRow}>
              {[
                { key: 'awaiting', label: `To Forward (${awaitingForward.length})` },
                { key: 'forwarded', label: `Forwarded (${forwardedReceipts.length})` },
                {
                  key: 'pending_cashier',
                  label: `Pending Cashier`,
                },
                { key: 'all', label: `All` },
              ].map(p => (
                <button
                  key={p.key}
                  type="button"
                  className={`${styles.filterPill} ${receiptFilter === p.key ? styles.filterPillActive : ''}`}
                  onClick={() => setReceiptFilter(p.key as typeof receiptFilter)}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <input
              type="search"
              placeholder="Search receipt #, reference, customer..."
              value={receiptSearch}
              onChange={e => setReceiptSearch(e.target.value)}
              className={styles.searchInput}
              aria-label="Search receipts"
            />
          </div>

          {selectableAwaitingIds.length > 0 && (
            <div className={styles.batchBar}>
              <div className={styles.batchInputs}>
                <button
                  type="button"
                  className={styles.outlineBtn}
                  onClick={() =>
                    setSelectedReceiptIds(
                      selectedReceiptIds.length === selectableAwaitingIds.length ? [] : selectableAwaitingIds
                    )
                  }
                >
                  {selectedReceiptIds.length === selectableAwaitingIds.length
                    ? 'Deselect All'
                    : `Select All Awaiting (${selectableAwaitingIds.length})`}
                </button>
                <input
                  type="text"
                  placeholder="Optional Batch Ref (e.g. FIN-BATCH-16DEC)"
                  value={batchRef}
                  onChange={e => setBatchRef(e.target.value)}
                  className={styles.batchInput}
                />
                <input
                  type="text"
                  placeholder="Optional note for Accounts..."
                  value={batchNotes}
                  onChange={e => setBatchNotes(e.target.value)}
                  className={styles.batchInput}
                />
              </div>

              <button
                type="button"
                className={styles.greenBtn}
                disabled={selectedReceiptIds.length === 0 || isPending}
                onClick={() => handleForwardIds(selectedReceiptIds)}
              >
                {isPending
                  ? 'Forwarding...'
                  : `Forward Selected to Accounts (${selectedReceiptIds.length})`}
              </button>
            </div>
          )}

          <div className={styles.tableCard}>
            <table className={styles.dataTable}>
              <thead>
                <tr>
                  <th style={{ width: 38 }} />
                  <th>Customer &amp; Booking</th>
                  <th>Receipt &amp; Type</th>
                  <th>Mode &amp; Reference</th>
                  <th>Amount</th>
                  <th>Accounts Status</th>
                  <th>Proof / Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredReceipts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className={styles.emptyState}>
                      No receipts found for this filter.
                    </td>
                  </tr>
                ) : (
                  filteredReceipts.map(r => {
                    const canSelect = r.status === 'verified' && !r.forwarded_to_accounts_at;
                    const checked = selectedReceiptIds.includes(r.id);
                    return (
                      <tr key={r.id}>
                        <td>
                          {canSelect && (
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleReceiptSelection(r.id)}
                              aria-label={`Select receipt ${r.receipt_no || r.reference_no}`}
                            />
                          )}
                        </td>
                        <td>
                          <div className={styles.cellStack}>
                            <Link href={`/finance/${r.booking_id}${asQuery}`} className={styles.cellPrimary}>
                              {r.customer_name || 'Customer'}
                            </Link>
                            <span className={styles.cellSub}>
                              #{r.booking_number || r.booking_id.slice(0, 8)} · {r.model || 'Toyota'}
                            </span>
                          </div>
                        </td>
                        <td>
                          <div className={styles.cellStack}>
                            <strong>
                              {r.receipt_no || (r.receipt_document_id ? 'Receipt Attached' : 'Pending Receipt')}
                            </strong>
                            <span className={styles.cellSub}>{paymentTypeLabel(r.payment_type)}</span>
                          </div>
                        </td>
                        <td>
                          <div className={styles.cellStack}>
                            <span className={styles.monoCode}>
                              {r.payment_method.toUpperCase()} · {r.reference_no}
                            </span>
                            <span className={styles.cellSub}>{formatDate(r.created_at)}</span>
                          </div>
                        </td>
                        <td className={styles.numCell}>{inr(r.amount)}</td>
                        <td>
                          {r.status !== 'verified' ? (
                            <span className={`${styles.pill} ${styles.pillSlate}`}>Awaiting Cashier</span>
                          ) : r.forwarded_to_accounts_at ? (
                            <div className={styles.cellStack}>
                              <span className={`${styles.pill} ${styles.pillGreen}`}>Forwarded</span>
                              <span className={styles.cellSub}>
                                {formatDate(r.forwarded_to_accounts_at)}
                                {r.finance_batch_ref ? ` · ${r.finance_batch_ref}` : ''}
                              </span>
                            </div>
                          ) : (
                            <span className={`${styles.pill} ${styles.pillAmber}`}>Ready</span>
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            {r.receipt_document_id && (
                              <DocumentPreviewModal
                                documentId={r.receipt_document_id}
                                label="Official Receipt"
                                title={`Official Receipt · ${r.receipt_no || r.reference_no}`}
                                subtitle={`${r.customer_name} · ${inr(r.amount)}`}
                              />
                            )}
                            {r.proof_document_id && r.proof_document_id !== r.receipt_document_id && (
                              <DocumentPreviewModal
                                documentId={r.proof_document_id}
                                label={r.payment_type === 'loan_disbursement' ? 'DO Copy' : 'SO Slip'}
                                title={`Submitted Proof · ${r.reference_no || paymentTypeLabel(r.payment_type)}`}
                                subtitle={`${r.customer_name} · ${inr(r.amount)}`}
                              />
                            )}
                            {canSelect && (
                              <button
                                type="button"
                                className={styles.greenBtn}
                                disabled={isPending}
                                onClick={() => handleForwardIds([r.id])}
                              >
                                Forward →
                              </button>
                            )}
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

      {/* TAB 3: MONTH-END CLOSING */}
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

              <label className={styles.fieldLabel}>
                Cohort Basis
                <select
                  value={cohortBasis}
                  onChange={e => setCohortBasis(e.target.value as typeof cohortBasis)}
                  className={styles.monthInput}
                >
                  <option value="invoice_date">Invoice Date (Retail Books)</option>
                  <option value="delivery_date">Delivery Date</option>
                  <option value="booking_date">Booking Date</option>
                </select>
              </label>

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

            <label className={styles.fieldLabel}>
              Customer Booking File
              <select
                value={doBookingId}
                onChange={e => setDoBookingId(e.target.value)}
                required
                className={styles.fieldInput}
              >
                <option value="">Select a booking...</option>
                {bookings.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.customer_name} (#{b.booking_number || b.id.slice(0, 8)} · {b.model})
                  </option>
                ))}
              </select>
            </label>

            <div className={styles.formGrid2}>
              <label className={styles.fieldLabel}>
                Method
                <select
                  value={doMethod}
                  onChange={e => setDoMethod(e.target.value as typeof doMethod)}
                  className={styles.fieldInput}
                >
                  <option value="finance_do">Financier Delivery Order (DO)</option>
                  <option value="neft_rtgs">Bank NEFT / RTGS</option>
                  <option value="cheque">Bank DD / Cheque</option>
                </select>
              </label>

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
