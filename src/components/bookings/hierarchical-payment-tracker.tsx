'use client';

import { startTransition, useActionState, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { recordPayment } from '@/modules/cashier/actions';
import type { ActionState } from '@/modules/identity/actions';
import { toast } from '@/components/toast';
import styles from './hierarchical-payment-tracker.module.css';

export type TrackerPaymentRow = {
  id: string;
  payment_type: string;
  payment_method: string;
  amount: number | string;
  reference_no: string | null;
  status: string;
  receipt_no: string | null;
  proof_document_id: string | null;
  receipt_document_id: string | null;
  created_at: string;
  verified_at: string | null;
  notes?: string | null;
};

type Props = {
  bookingId: string;
  financeType?: string | null;
  outerFinanceBank?: string | null;
  payments: TrackerPaymentRow[];
  canRecordChunks: boolean;
};

const CHUNK_METHOD_OPTIONS = [
  { value: 'upi', label: 'UPI (QR / GPay / PhonePe)' },
  { value: 'neft_rtgs', label: 'NEFT / RTGS / IMPS' },
  { value: 'card', label: 'Card (POS)' },
  { value: 'cheque', label: 'Cheque / DD' },
  { value: 'cash', label: 'Cash Counter' },
] as const;

const PART_PAYMENT_CATEGORY_OPTIONS = [
  { value: 'balance_payment', label: 'Part Payment / Installment' },
  { value: 'margin_money', label: 'Customer Margin Money' },
] as const;

function formatInr(amount: number | string): string {
  return `₹${Number(amount || 0).toLocaleString('en-IN')}`;
}

function formatMethod(method: string): string {
  if (method === 'neft_rtgs') return 'NEFT / RTGS';
  if (method === 'finance_do') return 'Bank DO';
  if (method === 'upi') return 'UPI';
  return method.toUpperCase();
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

function CheckIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <polyline points="12 7 12 12 15 14" />
    </svg>
  );
}

type TrackKey = 'advance' | 'do' | 'chunks';

function LaneRails({
  advColor,
  doColor,
  doDashed,
  showDoGroup,
  chunkColor,
  chunkDashed,
  showChunkGroup,
  activeLane,
  dotColor,
  dotHalo,
}: {
  advColor: string;
  doColor: string;
  doDashed: boolean;
  showDoGroup: boolean;
  chunkColor: string;
  chunkDashed: boolean;
  showChunkGroup: boolean;
  activeLane?: TrackKey | null;
  dotColor?: string;
  dotHalo?: string;
}) {
  const spineX = 14;
  const doX = 31;
  const chunkX = showDoGroup ? 48 : 31;
  const dotX =
    activeLane === 'advance'
      ? spineX
      : activeLane === 'do'
      ? doX
      : activeLane === 'chunks'
      ? chunkX
      : null;

  return (
    <div className={styles.laneRails} aria-hidden="true">
      <svg className={styles.rowLaneSvg} viewBox="0 0 68 100" preserveAspectRatio="none" fill="none">
        <line
          x1={spineX}
          y1="0"
          x2={spineX}
          y2="100"
          stroke={advColor}
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
        {showDoGroup && (
          <line
            x1={doX}
            y1="0"
            x2={doX}
            y2="100"
            stroke={doColor}
            strokeWidth="2"
            strokeDasharray={doDashed ? '4 4' : undefined}
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {showChunkGroup && (
          <line
            x1={chunkX}
            y1="0"
            x2={chunkX}
            y2="100"
            stroke={chunkColor}
            strokeWidth="2"
            strokeDasharray={chunkDashed ? '4 4' : undefined}
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      {dotX !== null && dotColor && (
        <>
          <span
            className={styles.laneConnector}
            style={{ left: dotX, width: 68 - dotX, background: dotHalo || dotColor }}
          />
          <span
            className={styles.laneDot}
            style={{
              left: dotX,
              background: dotColor,
              boxShadow: `0 0 0 3px ${dotHalo || '#e2e8f0'}`,
            }}
          />
        </>
      )}
    </div>
  );
}

function PaymentTimelineSection({
  advancePayments,
  verifiedLoanPayments,
  hasPendingLoanDo,
  showDoGroup,
  chunkPayments,
  showChunkGroup,
  verifiedTotal,
  pendingTotal,
}: {
  advancePayments: TrackerPaymentRow[];
  verifiedLoanPayments: TrackerPaymentRow[];
  hasPendingLoanDo: boolean;
  showDoGroup: boolean;
  chunkPayments: TrackerPaymentRow[];
  showChunkGroup: boolean;
  verifiedTotal: number;
  pendingTotal: number;
}) {
  const advDoneCount = advancePayments.filter(p => p.status === 'verified' && Boolean(p.receipt_document_id)).length;
  const advVerified = advancePayments.length > 0 && advDoneCount === advancePayments.length;
  const doVerified = verifiedLoanPayments.length > 0;
  const chunkDoneCount = chunkPayments.filter(p => p.status === 'verified' && Boolean(p.receipt_document_id)).length;
  const chunksVerified = chunkPayments.length > 0 && chunkDoneCount === chunkPayments.length;

  const spineX = 14;
  const doX = 31;
  const chunkX = showDoGroup ? 48 : 31;

  const advColor = advVerified ? '#10b981' : advancePayments.length > 0 ? '#f59e0b' : '#cbd5e1';
  const doColor = doVerified ? '#3b82f6' : hasPendingLoanDo ? '#f59e0b' : '#93c5fd';
  const chunkColor = chunksVerified ? '#8b5cf6' : chunkPayments.length > 0 ? '#f59e0b' : '#c4b5fd';

  const allCleared = verifiedTotal > 0 && pendingTotal === 0 && (!showDoGroup || doVerified);

  const renderTimelinePayment = (
    p: TrackerPaymentRow,
    lane: TrackKey,
    title: string,
    slipLabel: string,
    laneColor: string,
    laneHalo: string,
  ) => {
    const isApproved = p.status === 'verified' && Boolean(p.receipt_document_id);
    const dotBg = isApproved ? laneColor : '#f59e0b';
    const dotGlow = isApproved ? laneHalo : '#fde68a';
    const primaryTime = formatDateTime(isApproved ? p.verified_at || p.created_at : p.created_at);
    const recordedTime = p.created_at ? formatDateTime(p.created_at) : '';
    const showDistinctRecorded = Boolean(isApproved && recordedTime && recordedTime !== primaryTime);

    return (
      <div key={p.id} className={styles.timelineNodeRow}>
        <LaneRails
          advColor={advColor}
          doColor={doColor}
          doDashed={!doVerified}
          showDoGroup={showDoGroup}
          chunkColor={chunkColor}
          chunkDashed={chunkPayments.length === 0}
          showChunkGroup={showChunkGroup}
          activeLane={lane}
          dotColor={dotBg}
          dotHalo={dotGlow}
        />
        <div className={`${styles.nodeCard} ${isApproved ? styles.nodeCardVerified : styles.nodeCardPending}`}>
          <div className={styles.nodeTopLine}>
            <div className={styles.nodeTitleAmt}>
              <span className={styles.commitTitle}>{title}</span>
              <span className={styles.commitAmount}>{formatInr(p.amount)}</span>
            </div>
            <div className={styles.nodeActionsRight}>
              {p.proof_document_id && (
                <DocumentPreviewModal
                  documentId={p.proof_document_id}
                  label={slipLabel}
                  title={`${title} — ${slipLabel}`}
                  subtitle={`${formatInr(p.amount)} · ${p.reference_no || formatMethod(p.payment_method)}`}
                />
              )}
              {p.receipt_document_id && (
                <DocumentPreviewModal
                  documentId={p.receipt_document_id}
                  label="Receipt"
                  title={p.receipt_no ? `Official Receipt #${p.receipt_no}` : 'Official Receipt'}
                  subtitle={`${title} · ${formatInr(p.amount)}`}
                />
              )}
              {isApproved ? (
                <span className={styles.badgeVerified}>
                  <CheckIcon />
                  {p.receipt_no ? `#${p.receipt_no}` : 'Verified'}
                </span>
              ) : (
                <span className={styles.badgePending}>
                  <ClockIcon />
                  With Cashier
                </span>
              )}
            </div>
          </div>
          <div className={styles.nodeSubLine}>
            <div className={styles.nodeMetaLeft}>
              <span className={styles.commitHash}>{formatMethod(p.payment_method)}</span>
              {p.reference_no && <span className={styles.commitHash}>{p.reference_no}</span>}
              <span className={styles.commitMeta}>{primaryTime}</span>
              {showDistinctRecorded && (
                <span className={styles.commitMeta}>· Recorded {recordedTime}</span>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className={styles.timelineSection} aria-label="Payment Track Timeline">
      <div className={styles.timelineGraph}>
        {/* Top Branch Fork */}
        <div className={styles.timelineCapRow}>
          <div className={styles.timelineCapSvgWrap}>
            <svg className={styles.gitCapSvg} viewBox="0 0 68 36" fill="none" aria-hidden="true">
              <motion.path
                d={`M ${spineX} 14 L ${spineX} 36`}
                stroke={advColor}
                strokeWidth="2"
                strokeLinecap="round"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.35 }}
              />
              {showDoGroup && (
                <motion.path
                  d={`M ${spineX} 14 C ${spineX} 26, ${doX} 22, ${doX} 36`}
                  stroke={doColor}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeDasharray={!doVerified ? '4 4' : undefined}
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.4, delay: 0.05 }}
                />
              )}
              {showChunkGroup && (
                <motion.path
                  d={`M ${spineX} 14 C ${spineX} 24, ${chunkX} 18, ${chunkX} 36`}
                  stroke={chunkColor}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeDasharray={chunkPayments.length === 0 ? '4 4' : undefined}
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.45, delay: 0.1 }}
                />
              )}
              <circle cx={spineX} cy="14" r="5" fill="#0f172a" stroke="#e2e8f0" strokeWidth="2.5" />
            </svg>
          </div>
          <span className={styles.capLabel}>Payment Timeline</span>
        </div>

        {/* Advance Track Nodes */}
        {advancePayments.length > 0 ? (
          advancePayments.map((p, idx) =>
            renderTimelinePayment(
              p,
              'advance',
              advancePayments.length > 1 ? `Advance #${idx + 1}` : 'Booking Advance',
              'Slip',
              '#10b981',
              '#a7f3d0',
            ),
          )
        ) : (
          <div className={styles.timelineNodeRow}>
            <LaneRails
              advColor={advColor}
              doColor={doColor}
              doDashed={!doVerified}
              showDoGroup={showDoGroup}
              chunkColor={chunkColor}
              chunkDashed={chunkPayments.length === 0}
              showChunkGroup={showChunkGroup}
              activeLane="advance"
              dotColor="#ffffff"
              dotHalo="#cbd5e1"
            />
            <div className={styles.nodeCard}>
              <div className={styles.nodeTopLine}>
                <span className={styles.commitTitle}>Booking Advance</span>
                <span className={styles.commitMeta}>Pending</span>
              </div>
            </div>
          </div>
        )}

        {/* Bank DO Track Node(s) */}
        {showDoGroup && (
          verifiedLoanPayments.length > 0 ? (
            verifiedLoanPayments.map((p, idx) =>
              renderTimelinePayment(
                p,
                'do',
                verifiedLoanPayments.length > 1 ? `Bank DO #${idx + 1}` : 'Bank Delivery Order (DO)',
                'DO Copy',
                '#3b82f6',
                '#bfdbfe',
              ),
            )
          ) : (
            <div className={styles.timelineNodeRow}>
              <LaneRails
                advColor={advColor}
                doColor={doColor}
                doDashed={!doVerified}
                showDoGroup={showDoGroup}
                chunkColor={chunkColor}
                chunkDashed={chunkPayments.length === 0}
                showChunkGroup={showChunkGroup}
                activeLane="do"
                dotColor={hasPendingLoanDo ? '#f59e0b' : '#ffffff'}
                dotHalo={hasPendingLoanDo ? '#fde68a' : '#93c5fd'}
              />
              <div className={`${styles.nodeCard} ${hasPendingLoanDo ? styles.nodeCardPending : ''}`}>
                <div className={styles.nodeTopLine}>
                  <span className={styles.commitTitle}>Bank Delivery Order (DO)</span>
                  <span className={styles.commitMeta}>
                    {hasPendingLoanDo ? 'With Cashier' : 'Awaiting Finance DO'}
                  </span>
                </div>
                <span className={styles.commitMeta}>
                  {hasPendingLoanDo
                    ? 'Awaiting Cashier Official Receipt verification.'
                    : 'Awaiting Finance Officer to trigger DO.'}
                </span>
              </div>
            </div>
          )
        )}

        {/* Part Payment Track Nodes */}
        {showChunkGroup && (
          chunkPayments.length > 0 ? (
            chunkPayments.map((p, idx) =>
              renderTimelinePayment(
                p,
                'chunks',
                p.payment_type === 'margin_money' ? `Margin Money #${idx + 1}` : `Part Payment #${idx + 1}`,
                'Slip',
                '#8b5cf6',
                '#ddd6fe',
              ),
            )
          ) : (
            <div className={styles.timelineNodeRow}>
              <LaneRails
                advColor={advColor}
                doColor={doColor}
                doDashed={!doVerified}
                showDoGroup={showDoGroup}
                chunkColor={chunkColor}
                chunkDashed
                showChunkGroup={showChunkGroup}
                activeLane="chunks"
                dotColor="#ffffff"
                dotHalo="#ddd6fe"
              />
              <div className={styles.nodeCard}>
                <div className={styles.nodeTopLine}>
                  <span className={styles.commitTitle}>Customer Part Payments</span>
                  <span className={styles.commitMeta}>None yet</span>
                </div>
              </div>
            </div>
          )
        )}

        {/* Bottom Settlement Merge */}
        <div className={styles.timelineCapRow}>
          <div className={styles.timelineCapSvgWrap}>
            <svg className={styles.gitCapSvg} viewBox="0 0 68 36" fill="none" aria-hidden="true">
              <path d={`M ${spineX} 0 L ${spineX} 22`} stroke={advColor} strokeWidth="2" strokeLinecap="round" />
              {showDoGroup && (
                <path
                  d={`M ${doX} 0 C ${doX} 14, ${spineX} 10, ${spineX} 22`}
                  stroke={doColor}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeDasharray={!doVerified ? '4 4' : undefined}
                />
              )}
              {showChunkGroup && (
                <path
                  d={`M ${chunkX} 0 C ${chunkX} 18, ${spineX} 12, ${spineX} 22`}
                  stroke={chunkColor}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeDasharray={chunkPayments.length === 0 ? '4 4' : undefined}
                />
              )}
              <circle
                cx={spineX}
                cy="22"
                r="5.5"
                fill={allCleared ? '#10b981' : '#ffffff'}
                stroke={allCleared ? '#a7f3d0' : '#f59e0b'}
                strokeWidth="2.5"
              />
            </svg>
          </div>
          <div className={styles.railFooterText}>
            <span style={{ color: allCleared ? '#15803d' : '#b45309' }}>
              {allCleared ? 'All active tracks cleared' : 'Awaiting pending leg'}
            </span>
            <span style={{ color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{formatInr(verifiedTotal)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function HierarchicalPaymentTracker({
  bookingId,
  financeType,
  outerFinanceBank,
  payments,
  canRecordChunks,
}: Props) {
  const router = useRouter();
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [open, setOpen] = useState(false);
  const [showAddChunk, setShowAddChunk] = useState(false);
  const [opId, setOpId] = useState(() =>
    typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
  );
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const [state, submit, pending] = useActionState(
    async (prev: ActionState, formData: FormData) => {
      const res = await recordPayment(prev, formData);
      if (res.error) {
        toast.error(res.error);
      } else if (res.success) {
        toast.success(res.success);
        formRef.current?.reset();
        setShowAddChunk(false);
        setOpId(
          typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : String(Date.now()),
        );
        router.refresh();
      }
      return res;
    },
    {} as ActionState,
  );

  const advancePayments = payments.filter(p => p.payment_type === 'booking_advance');
  const loanPayments = payments.filter(p => p.payment_type === 'loan_disbursement');
  const verifiedLoanPayments = loanPayments.filter(
    p => p.status === 'verified' && Boolean(p.receipt_document_id),
  );
  const hasPendingLoanDo = loanPayments.length > verifiedLoanPayments.length;
  const chunkPayments = payments.filter(
    p => p.payment_type === 'balance_payment' || p.payment_type === 'margin_money',
  );

  const verifiedTotal = payments
    .filter(p => p.status === 'verified' && Boolean(p.receipt_document_id))
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);

  const pendingTotal = [...advancePayments, ...chunkPayments]
    .filter(p => p.status !== 'verified' || !p.receipt_document_id)
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);

  const showDoGroup = financeType === 'in_house' || verifiedLoanPayments.length > 0 || hasPendingLoanDo;
  const showChunkGroup = financeType !== 'in_house' || chunkPayments.length > 0;

  let finBadgeClass = styles.finBadgeCash;
  let finLabel = 'Finance Classification Pending';
  if (financeType === 'in_house') {
    finBadgeClass = styles.finBadgeInHouse;
    finLabel = 'In-House Finance';
  } else if (financeType === 'outer' || financeType === 'outer_finance') {
    finBadgeClass = styles.finBadgeOuter;
    finLabel = outerFinanceBank ? `Outer Finance · ${outerFinanceBank}` : 'Outer Finance';
  } else if (financeType === 'cash') {
    finBadgeClass = styles.finBadgeCash;
    finLabel = 'Cash Purchase';
  }

  const advVerifiedAmt = advancePayments
    .filter(p => p.status === 'verified' && Boolean(p.receipt_document_id))
    .reduce((s, p) => s + Number(p.amount || 0), 0);
  const doVerifiedAmt = verifiedLoanPayments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const chunkVerifiedAmt = chunkPayments
    .filter(p => p.status === 'verified' && Boolean(p.receipt_document_id))
    .reduce((s, p) => s + Number(p.amount || 0), 0);
  const safeDenominator = Math.max(verifiedTotal, 1);
  const advPct = Math.round((advVerifiedAmt / safeDenominator) * 100);
  const doPct = Math.round((doVerifiedAmt / safeDenominator) * 100);
  const chunkPct = Math.max(0, 100 - advPct - doPct);
  const verifiedLegsCount = payments.filter(p => p.status === 'verified' && Boolean(p.receipt_document_id)).length;

  return (
    <MotionConfig reducedMotion="user">
      <button
        type="button"
        className={styles.topTriggerBtn}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        {pendingTotal > 0 && <span className={styles.topTriggerPendingDot} aria-hidden="true" />}
        <span>Payments</span>
      </button>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                key="payments-drawer-backdrop"
                className={styles.drawerBackdrop}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                onClick={() => setOpen(false)}
              >
                <motion.aside
                  key="payments-drawer-panel"
                  className={styles.drawerPanel}
                  role="dialog"
                  aria-modal="true"
                  aria-label="Payments and Disbursement"
                  initial={{ x: '100%' }}
                  animate={{ x: 0 }}
                  exit={{ x: '100%' }}
                  transition={{ type: 'spring', stiffness: 360, damping: 36, mass: 0.85 }}
                  onClick={e => e.stopPropagation()}
                >
                  <div className={styles.drawerHeader}>
                    <div className={styles.drawerHeadLeft}>
                      <div className={styles.drawerTitleRow}>
                        <h2 className={styles.drawerTitle}>Payments &amp; Disbursement</h2>
                        <span className={finBadgeClass}>{finLabel}</span>
                      </div>
                    </div>
                    <div className={styles.drawerHeaderRight}>
                      {canRecordChunks && (
                        <button
                          type="button"
                          className={showAddChunk ? styles.addChunkBtnCancel : styles.addChunkBtn}
                          onClick={() => setShowAddChunk(prev => !prev)}
                        >
                          {showAddChunk ? 'Cancel Add' : '+ Add Payment'}
                        </button>
                      )}
                      <button
                        type="button"
                        className={styles.redCloseBtn}
                        onClick={() => setOpen(false)}
                      >
                        Close
                      </button>
                    </div>
                  </div>

                  <div className={styles.drawerBody}>
                    <div className={styles.summaryBox}>
                      <div className={styles.summaryTop}>
                        <div className={styles.summaryTotalGroup}>
                          <span className={styles.summaryAmount}>{formatInr(verifiedTotal)}</span>
                          <span className={styles.summarySub}>
                            Approved ({verifiedLegsCount} {verifiedLegsCount === 1 ? 'receipt' : 'receipts'})
                          </span>
                          {pendingTotal > 0 && (
                            <span className={styles.summaryPendingPill}>With Cashier: {formatInr(pendingTotal)}</span>
                          )}
                        </div>
                        <span className={styles.summaryStatusPill}>
                          {showDoGroup
                            ? verifiedLoanPayments.length > 0
                              ? 'Bank DO Verified'
                              : hasPendingLoanDo
                              ? 'Bank DO With Cashier'
                              : 'Awaiting Bank DO'
                            : 'Direct / Customer'}
                        </span>
                      </div>

                      <div className={styles.allocationBar} aria-hidden="true">
                        {advVerifiedAmt > 0 && (
                          <div className={styles.barSeg} style={{ width: `${advPct}%`, background: '#10b981' }} />
                        )}
                        {doVerifiedAmt > 0 && (
                          <div className={styles.barSeg} style={{ width: `${doPct}%`, background: '#3b82f6' }} />
                        )}
                        {chunkVerifiedAmt > 0 && (
                          <div className={styles.barSeg} style={{ width: `${chunkPct}%`, background: '#8b5cf6' }} />
                        )}
                      </div>

                      <div className={styles.legendRow}>
                        <span className={styles.legendItem}>
                          <span className={styles.railDot} style={{ background: '#10b981' }} />
                          Advance {formatInr(advVerifiedAmt)}
                        </span>
                        {showDoGroup && (
                          <span className={styles.legendItem}>
                            <span className={styles.railDot} style={{ background: '#3b82f6' }} />
                            Bank DO {doVerifiedAmt > 0 ? formatInr(doVerifiedAmt) : 'Pending'}
                          </span>
                        )}
                        {showChunkGroup && (
                          <span className={styles.legendItem}>
                            <span className={styles.railDot} style={{ background: '#8b5cf6' }} />
                            Part Payments {formatInr(chunkVerifiedAmt)}
                          </span>
                        )}
                      </div>
                    </div>

                    {canRecordChunks && showAddChunk && (
                      <form
                        ref={formRef}
                        className={styles.formCard}
                        action={submit}
                        onSubmit={event => {
                          event.preventDefault();
                          const form = new FormData(event.currentTarget);
                          if (typeof window !== 'undefined') {
                            const asParam = new URLSearchParams(window.location.search).get('as');
                            if (asParam) {
                              if (!form.has('as')) form.append('as', asParam);
                              if (!form.has('as_role')) form.append('as_role', asParam);
                            }
                          }
                          startTransition(() => submit(form));
                        }}
                      >
                        <div className={styles.formHeader}>
                          <span className={styles.formTitle}>Record Part Payment / Margin Money</span>
                        </div>
                        <input type="hidden" name="operation" value={opId} />
                        <input type="hidden" name="booking" value={bookingId} />
                        <input type="hidden" name="action_type" value="send_to_cashier" />
                        <div className={styles.formGrid}>
                          <InHouseSelect
                            name="payment_type"
                            label="Payment Type"
                            size="sm"
                            options={PART_PAYMENT_CATEGORY_OPTIONS}
                            defaultValue="balance_payment"
                          />
                          <InHouseSelect
                            name="method"
                            label="Payment Mode"
                            size="sm"
                            options={CHUNK_METHOD_OPTIONS}
                            defaultValue="neft_rtgs"
                          />
                          <label className={styles.fieldLabel}>
                            Amount (Rs.) *
                            <input
                              name="amount"
                              type="number"
                              required
                              min="1"
                              step="1"
                              placeholder="e.g. 300000"
                              className={styles.input}
                            />
                          </label>
                          <label className={styles.fieldLabel}>
                            Reference / UTR (Optional)
                            <input
                              name="reference"
                              type="text"
                              maxLength={100}
                              placeholder="UTR / Cheque / Card auth"
                              className={styles.input}
                            />
                          </label>
                        </div>

                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'flex-end',
                            justifyContent: 'space-between',
                            gap: '10px',
                            flexWrap: 'wrap',
                          }}
                        >
                          <label className={styles.fieldLabel} style={{ flex: '1 1 220px' }}>
                            Customer Slip / Screenshot (Optional for Cash)
                            <input
                              name="proof_file"
                              type="file"
                              accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg"
                              className={styles.fileInput}
                            />
                          </label>
                          <button type="submit" className={styles.submitBtn} disabled={pending}>
                            {pending ? 'Sending to Cashier…' : 'Send to Cashier →'}
                          </button>
                        </div>
                        {state.error && (
                          <p role="alert" style={{ margin: '4px 0 0', fontSize: '12px', color: '#b91c1c', fontWeight: 600 }}>
                            {state.error}
                          </p>
                        )}
                      </form>
                    )}

                    <PaymentTimelineSection
                      advancePayments={advancePayments}
                      verifiedLoanPayments={verifiedLoanPayments}
                      hasPendingLoanDo={hasPendingLoanDo}
                      showDoGroup={showDoGroup}
                      chunkPayments={chunkPayments}
                      showChunkGroup={showChunkGroup}
                      verifiedTotal={verifiedTotal}
                      pendingTotal={pendingTotal}
                    />
                  </div>
                </motion.aside>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </MotionConfig>
  );
}
