'use client';

import { startTransition, useActionState, useRef, useState } from 'react';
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

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

function GitBranchIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M9.5 3.25a2.25 2.25 0 1 1 3 2.122V6A2.5 2.5 0 0 1 10 8.5H6a1 1 0 0 0-1 1v1.128a2.251 2.251 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.5 0v1.836A2.493 2.493 0 0 1 6 7h4a1 1 0 0 0 1-1v-.628A2.25 2.25 0 0 1 9.5 3.25Zm-6 0a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Zm8.25-.75a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5ZM4.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z" />
    </svg>
  );
}

function GitMergeIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M5.45 5.154A4.25 4.25 0 0 0 9.25 7.5h1.378a2.251 2.251 0 1 1 0 1.5H9.25A5.734 5.734 0 0 1 5 7.123v3.505a2.25 2.25 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.95-.218ZM4.25 13.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm8.5-4.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Z" />
    </svg>
  );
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

function BranchElbowConnector({ stroke = '#d0d7de' }: { stroke?: string }) {
  return (
    <svg className={styles.branchElbow} viewBox="0 0 24 22" fill="none" aria-hidden="true">
      <path d="M 1 0 L 1 8 Q 1 15 8 15 L 24 15" stroke={stroke} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function CommitRow({
  payment,
  nodeTitle,
  slipLabel,
}: {
  payment: TrackerPaymentRow;
  nodeTitle: string;
  slipLabel: string;
}) {
  const isApproved = payment.status === 'verified' && Boolean(payment.receipt_document_id);

  return (
    <div className={styles.commitRowWrap}>
      <span
        className={`${styles.commitDot} ${isApproved ? styles.dotVerified : styles.dotPending}`}
        aria-hidden="true"
      />
      <div
        className={`${styles.commitRow} ${isApproved ? styles.commitRowVerified : styles.commitRowPending}`}
      >
        <div className={styles.commitLeft}>
          <span className={styles.commitTitle}>{nodeTitle}</span>
          <span className={styles.commitAmount}>{formatInr(payment.amount)}</span>
          <span className={styles.commitHash}>{formatMethod(payment.payment_method)}</span>
          {payment.reference_no && (
            <span className={styles.commitHash}>{payment.reference_no}</span>
          )}
          <span className={styles.commitMeta}>
            {isApproved ? formatDate(payment.verified_at || payment.created_at) : formatDate(payment.created_at)}
          </span>
        </div>

        <div className={styles.commitRight}>
          {payment.proof_document_id && (
            <DocumentPreviewModal
              documentId={payment.proof_document_id}
              label={slipLabel}
              title={`${nodeTitle} — ${slipLabel}`}
              subtitle={`${formatInr(payment.amount)} · ${payment.reference_no || formatMethod(payment.payment_method)}`}
            />
          )}
          {payment.receipt_document_id && (
            <DocumentPreviewModal
              documentId={payment.receipt_document_id}
              label="Receipt"
              title={payment.receipt_no ? `Official Dealership Receipt #${payment.receipt_no}` : 'Official Dealership Receipt'}
              subtitle={`${nodeTitle} · ${formatInr(payment.amount)}`}
            />
          )}
          {isApproved ? (
            <span className={styles.badgeVerified}>
              <CheckIcon />
              {payment.receipt_no ? `#${payment.receipt_no}` : 'Verified'}
            </span>
          ) : (
            <span className={styles.badgePending}>
              <ClockIcon />
              With Cashier
            </span>
          )}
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
  const [showAddChunk, setShowAddChunk] = useState(false);
  const [opId, setOpId] = useState(() =>
    typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
  );
  const formRef = useRef<HTMLFormElement>(null);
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

  const isRegistrationPaymentReady =
    financeType === 'in_house'
      ? verifiedLoanPayments.length > 0
      : payments.some(
          p =>
            ['balance_payment', 'margin_money', 'loan_disbursement'].includes(p.payment_type) &&
            p.status === 'verified' &&
            Boolean(p.receipt_document_id),
        );

  let finBadgeClass = styles.finBadgeCash;
  let finLabel = 'Finance Classification Pending';
  let finSubtitle = 'Record customer part payments; Cashier Official Receipt merges each branch.';
  if (financeType === 'in_house') {
    finBadgeClass = styles.finBadgeInHouse;
    finLabel = 'In-House Finance (Ideal)';
    finSubtitle = 'Finance Officer triggers Bank DO -> Cashier issues Official Receipt -> branch merges green.';
  } else if (financeType === 'outer' || financeType === 'outer_finance') {
    finBadgeClass = styles.finBadgeOuter;
    finLabel = outerFinanceBank ? `Outer Finance · ${outerFinanceBank}` : 'Outer Finance';
    finSubtitle = 'Record customer part payments -> Cashier verifies each receipt.';
  } else if (financeType === 'cash') {
    finBadgeClass = styles.finBadgeCash;
    finLabel = 'Cash Purchase';
    finSubtitle = 'Record customer part payments -> Cashier verifies each receipt.';
  }

  const advVerifiedCount = advancePayments.filter(
    p => p.status === 'verified' && Boolean(p.receipt_document_id),
  ).length;
  const chunkVerifiedCount = chunkPayments.filter(
    p => p.status === 'verified' && Boolean(p.receipt_document_id),
  ).length;

  return (
    <section className={styles.wrapper} aria-label="Payment and Disbursement Branch Graph">
      <div className={styles.header}>
        <div>
          <div className={styles.titleRow}>
            <h2 className={styles.title}>Payments &amp; Disbursement</h2>
            <span className={finBadgeClass}>{finLabel}</span>
          </div>
          <p className={styles.subtitle}>{finSubtitle}</p>
        </div>

        <div className={styles.headerActions}>
          <span className={styles.rollupVerified}>Approved: {formatInr(verifiedTotal)}</span>
          {pendingTotal > 0 && <span className={styles.rollupPending}>With Cashier: {formatInr(pendingTotal)}</span>}
          {canRecordChunks && (
            <button
              type="button"
              className={showAddChunk ? styles.addChunkBtnCancel : styles.addChunkBtn}
              onClick={() => setShowAddChunk(prev => !prev)}
            >
              {showAddChunk ? 'Cancel' : '+ Add Part Payment'}
            </button>
          )}
        </div>
      </div>

      {showAddChunk && canRecordChunks && (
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
              gap: '12px',
              flexWrap: 'wrap',
              marginTop: '10px',
            }}
          >
            <label className={styles.fieldLabel} style={{ flex: '1 1 260px' }}>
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
            <p role="alert" style={{ margin: '8px 0 0', fontSize: '12px', color: '#b91c1c', fontWeight: 600 }}>
              {state.error}
            </p>
          )}
        </form>
      )}

      {/* GitHub Branch-Like Payment Ledger Graph */}
      <div className={styles.gitGraph}>
        <div className={styles.trunkAnchor}>
          <span className={styles.trunkNodeIcon} aria-hidden="true">
            <GitBranchIcon size={12} />
          </span>
          <span className={styles.trunkTitle}>main · payment-ledger</span>
          <span className={styles.trunkSub}>Cashier-verified receipts merge each branch</span>
        </div>

        {/* Branch 1: advance */}
        <div className={styles.branchCluster}>
          <BranchElbowConnector stroke={advVerifiedCount > 0 ? '#82e596' : '#d0d7de'} />
          <div className={styles.branchHeader}>
            <div className={styles.branchBadgeGroup}>
              <span
                className={`${styles.branchRefPill} ${
                  advVerifiedCount > 0
                    ? styles.branchRefGreen
                    : advancePayments.length > 0
                    ? styles.branchRefAmber
                    : styles.branchRefSlate
                }`}
              >
                <GitBranchIcon size={11} />
                booking-advance
              </span>
              <span className={styles.branchTitleText}>Booking Advance</span>
            </div>
            <span className={styles.branchSummaryText}>
              {advancePayments.length > 0
                ? `${advVerifiedCount}/${advancePayments.length} verified · ${formatInr(
                    advancePayments.reduce((s, p) => s + Number(p.amount || 0), 0),
                  )}`
                : 'No advance'}
            </span>
          </div>

          <div
            className={`${styles.commitLane} ${
              advVerifiedCount > 0
                ? styles.laneGreen
                : advancePayments.length > 0
                ? styles.laneAmber
                : styles.laneSlate
            }`}
          >
            {advancePayments.length === 0 ? (
              <div className={styles.commitRowWrap}>
                <span className={`${styles.commitDot} ${styles.dotIdle}`} aria-hidden="true" />
                <div className={styles.emptyBranchRow}>No booking advance recorded.</div>
              </div>
            ) : (
              advancePayments.map((p, idx) => (
                <CommitRow
                  key={p.id}
                  payment={p}
                  nodeTitle={advancePayments.length > 1 ? `Advance #${idx + 1}` : 'Booking Advance'}
                  slipLabel="Slip"
                />
              ))
            )}
          </div>
        </div>

        {/* Branch 2: in-house-do */}
        {showDoGroup && (
          <div className={styles.branchCluster}>
            <BranchElbowConnector
              stroke={
                verifiedLoanPayments.length > 0
                  ? '#82e596'
                  : hasPendingLoanDo
                  ? '#eac54f'
                  : '#80ccff'
              }
            />
            <div className={styles.branchHeader}>
              <div className={styles.branchBadgeGroup}>
                <span
                  className={`${styles.branchRefPill} ${
                    verifiedLoanPayments.length > 0
                      ? styles.branchRefGreen
                      : hasPendingLoanDo
                      ? styles.branchRefAmber
                      : styles.branchRefBlue
                  }`}
                >
                  <GitBranchIcon size={11} />
                  bank-delivery-order
                </span>
                <span className={styles.branchTitleText}>In-House Bank Delivery Order (DO)</span>
              </div>
              <span className={styles.branchSummaryText}>
                {verifiedLoanPayments.length > 0
                  ? `${verifiedLoanPayments.length} approved · ${formatInr(
                      verifiedLoanPayments.reduce((s, p) => s + Number(p.amount || 0), 0),
                    )}`
                  : hasPendingLoanDo
                  ? 'With Cashier'
                  : 'Awaiting Finance DO'}
              </span>
            </div>

            <div
              className={`${styles.commitLane} ${
                verifiedLoanPayments.length > 0
                  ? styles.laneGreen
                  : hasPendingLoanDo
                  ? styles.laneAmber
                  : styles.laneBlue
              }`}
            >
              {verifiedLoanPayments.length === 0 ? (
                <div className={styles.commitRowWrap}>
                  <span
                    className={`${styles.commitDot} ${hasPendingLoanDo ? styles.dotPending : styles.dotIdle}`}
                    aria-hidden="true"
                  />
                  <div className={styles.emptyBranchRow}>
                    {hasPendingLoanDo
                      ? 'Bank DO triggered by Finance Officer to Cashier — awaiting Cashier Official Receipt verification.'
                      : 'Awaiting Finance Officer to trigger Bank DO to Cashier.'}
                  </div>
                </div>
              ) : (
                verifiedLoanPayments.map((p, idx) => (
                  <CommitRow
                    key={p.id}
                    payment={p}
                    nodeTitle={verifiedLoanPayments.length > 1 ? `Bank DO #${idx + 1}` : 'Bank Delivery Order (DO)'}
                    slipLabel="DO Copy"
                  />
                ))
              )}
            </div>
          </div>
        )}

        {/* Branch 3: part-payments */}
        {showChunkGroup && (
          <div className={styles.branchCluster}>
            <BranchElbowConnector
              stroke={
                chunkVerifiedCount > 0
                  ? '#82e596'
                  : chunkPayments.length > 0
                  ? '#eac54f'
                  : '#d0d7de'
              }
            />
            <div className={styles.branchHeader}>
              <div className={styles.branchBadgeGroup}>
                <span
                  className={`${styles.branchRefPill} ${
                    chunkVerifiedCount > 0
                      ? styles.branchRefGreen
                      : chunkPayments.length > 0
                      ? styles.branchRefAmber
                      : styles.branchRefSlate
                  }`}
                >
                  <GitBranchIcon size={11} />
                  part-payments
                </span>
                <span className={styles.branchTitleText}>Customer Part Payments</span>
              </div>
              <span className={styles.branchSummaryText}>
                {chunkPayments.length > 0
                  ? `${chunkVerifiedCount}/${chunkPayments.length} approved · ${formatInr(
                      chunkPayments.reduce((s, p) => s + Number(p.amount || 0), 0),
                    )}`
                  : 'No part payments'}
              </span>
            </div>

            <div
              className={`${styles.commitLane} ${
                chunkVerifiedCount > 0
                  ? styles.laneGreen
                  : chunkPayments.length > 0
                  ? styles.laneAmber
                  : styles.laneSlate
              }`}
            >
              {chunkPayments.length === 0 ? (
                <div className={styles.commitRowWrap}>
                  <span className={`${styles.commitDot} ${styles.dotIdle}`} aria-hidden="true" />
                  <div className={styles.emptyBranchRow}>
                    Use &ldquo;+ Add Part Payment&rdquo; when customer installments or margin money arrive.
                  </div>
                </div>
              ) : (
                chunkPayments.map((p, idx) => (
                  <CommitRow
                    key={p.id}
                    payment={p}
                    nodeTitle={
                      p.payment_type === 'margin_money'
                        ? `Margin Money #${idx + 1}`
                        : `Part Payment #${idx + 1}`
                    }
                    slipLabel="Slip"
                  />
                ))
              )}
            </div>
          </div>
        )}

        <div className={styles.mergeFooter}>
          <span
            className={isRegistrationPaymentReady ? styles.mergeIconReady : styles.mergeIconBlocked}
            aria-hidden="true"
          >
            <GitMergeIcon size={12} />
          </span>
          <span className={isRegistrationPaymentReady ? styles.mergeTextReady : styles.mergeTextBlocked}>
            {isRegistrationPaymentReady
              ? 'Merged to Registration — Official Receipt verified; Customer Registration unlocked ✓'
              : 'Merge blocked — awaiting Cashier Official Receipt for DO / Part Payment'}
          </span>
        </div>
      </div>
    </section>
  );
}
