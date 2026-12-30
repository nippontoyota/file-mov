'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import type {
  LedgerAccessoriesRecord,
  LedgerAccountsRecord,
  LedgerBookingRecord,
  LedgerDeliveryRecord,
  LedgerDocItem,
  LedgerFinanceEntry,
  LedgerInsuranceRecord,
  LedgerPaymentItem,
} from '@/components/ledger/ledger-types';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { ExtraFormsDataMap } from '@/modules/back-office/extra-forms';
import { toast } from '@/components/toast';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { bookingDocumentsEndpoint } from '@/lib/role-url';
import {
  CASH_PURCHASE_REASONS,
  FINANCE_TYPE_META,
  OUTER_FINANCE_BANKS,
  OUTER_FINANCE_REASONS,
  labelForReason,
  type FinanceDealType,
} from '@/modules/finance/options';
import {
  recordFinanceDisbursementReceipt,
  saveFinanceDealType,
} from '@/modules/finance/actions';
import styles from './finance.module.css';

interface FinanceFileDeskProps {
  booking: LedgerBookingRecord & { revision: number };
  customerName: string;
  bookingNumber: string;
  modelLine: string;
  allocationRef: string;
  asParam?: string;
  submission?: SubmissionInfo | null;
  prep?: Record<string, unknown> | null;
  insurancePolicy?: LedgerInsuranceRecord | null;
  accountsRecord?: LedgerAccountsRecord | null;
  accessoriesRecord?: LedgerAccessoriesRecord | null;
  deliveryRecord?: LedgerDeliveryRecord | null;
  payments: Array<
    LedgerPaymentItem & {
      id: string;
      payment_type: string;
      payment_method: string;
      reference_no: string;
      forwarded_to_accounts_at?: string | null;
      forwarded_by_name?: string | null;
      finance_batch_ref?: string | null;
      proof_document_id?: string | null;
      receipt_document_id?: string | null;
    }
  >;
  docs: LedgerDocItem[];
  savedForm20?: Partial<Form20Data> | null;
  savedFormsData?: ExtraFormsDataMap | null;
  financeLedger?: LedgerFinanceEntry | null;
  isMonthLocked: boolean;
}

function inr(n: number): string {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

function financePaymentLabel(t: string): string {
  if (t === 'loan_disbursement') return 'In-House Bank DO';
  if (t === 'balance_payment') return 'Part Payment';
  if (t === 'margin_money') return 'Margin Money';
  if (t === 'booking_advance') return 'Booking Advance';
  return t.replace('_', ' ');
}

export function FinanceFileDesk({
  booking,
  customerName,
  bookingNumber,
  modelLine,
  allocationRef,
  asParam = 'fin',
  submission,
  payments,
  financeLedger,
  isMonthLocked,
}: FinanceFileDeskProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const asQuery = asParam ? `?as=${encodeURIComponent(asParam)}` : '';

  // Receipt forwarding & Bank DO state
  const [showDoForm, setShowDoForm] = useState(false);
  const [doMethod, setDoMethod] = useState<'finance_do' | 'neft_rtgs' | 'cheque'>('finance_do');
  const [doAmount, setDoAmount] = useState('');
  const [doRef, setDoRef] = useState('');
  const [doNotes, setDoNotes] = useState('');
  const [doFile, setDoFile] = useState<File | null>(null);

  // Finance Deal Type Classification state (In-House Ideal / Cash / Outer Finance)
  const savedFinType: FinanceDealType | null =
    financeLedger?.finance_type === 'in_house' ||
    financeLedger?.finance_type === 'cash' ||
    financeLedger?.finance_type === 'outer'
      ? financeLedger.finance_type
      : null;
  const initialFinType: FinanceDealType = savedFinType || 'in_house';
  const [editingFinType, setEditingFinType] = useState(!savedFinType);
  const [selectedFinType, setSelectedFinType] = useState<FinanceDealType>(initialFinType);
  const [nonInhouseReason, setNonInhouseReason] = useState(
    financeLedger?.finance_non_inhouse_reason || '',
  );
  const [outerBank, setOuterBank] = useState(financeLedger?.outer_finance_bank || '');
  const [outerRoi, setOuterRoi] = useState(
    financeLedger?.outer_finance_roi !== null && financeLedger?.outer_finance_roi !== undefined
      ? String(financeLedger.outer_finance_roi)
      : '',
  );
  const [caseComments, setCaseComments] = useState(financeLedger?.finance_case_comments || '');
  const [showSoPayments, setShowSoPayments] = useState(false);

  const doPayments = payments.filter(p => p.payment_type === 'loan_disbursement');
  const soPayments = payments.filter(p => p.payment_type !== 'loan_disbursement');
  const soVerifiedTotal = soPayments
    .filter(p => p.status === 'verified')
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const soVerifiedCount = soPayments.filter(p => p.status === 'verified').length;

  const canSubmitFinType =
    !isPending &&
    !isMonthLocked &&
    (selectedFinType === 'in_house' ||
      (selectedFinType === 'cash' && Boolean(nonInhouseReason.trim())) ||
      (selectedFinType === 'outer' &&
        Boolean(outerBank.trim()) &&
        Boolean(nonInhouseReason.trim())));

  const handleSaveDealType = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmitFinType) return;
    startTransition(async () => {
      const res = await saveFinanceDealType({
        bookingId: booking.id,
        financeType: selectedFinType,
        reason: selectedFinType !== 'in_house' ? nonInhouseReason : undefined,
        outerBank: selectedFinType === 'outer' ? outerBank : undefined,
        outerRoi: selectedFinType === 'outer' && outerRoi.trim() ? outerRoi.trim() : undefined,
        comments: caseComments,
        asRole: asParam,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Finance classification saved.');
      setEditingFinType(false);
      router.refresh();
    });
  };

  const handleSaveDisbursement = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending) return;
    const amt = Number(doAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Enter a valid amount greater than 0.');
      return;
    }

    startTransition(async () => {
      let proofDocId: string | null = null;
      if (doFile) {
        const body = new FormData();
        body.set('booking', booking.id);
        body.set('revision', String(booking.revision));
        body.set('operation', crypto.randomUUID());
        body.set('kind', 'payment_receipt');
        body.set('file', doFile);
        const uploadRes = await fetch(bookingDocumentsEndpoint(), { method: 'POST', body });
        const uploadJson = await uploadRes.json();
        if (!uploadRes.ok || !uploadJson.documentId) {
          toast.error(uploadJson.error || 'Failed to upload bank receipt proof.');
          return;
        }
        proofDocId = uploadJson.documentId;
      }

      const res = await recordFinanceDisbursementReceipt({
        bookingId: booking.id,
        amount: amt,
        method: doMethod,
        referenceNo: doRef,
        proofDocumentId: proofDocId,
        forwardImmediately: false,
        notes: doNotes,
        asRole: asParam,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Bank receipt recorded.');
      setShowDoForm(false);
      setDoAmount('');
      setDoRef('');
      setDoNotes('');
      setDoFile(null);
      router.refresh();
    });
  };

  return (
    <div className={styles.container}>
      <div className={styles.headerRow}>
        <div>
          <Link href={`/finance${asQuery}`} className={styles.outlineBtn} style={{ marginBottom: 10 }}>
            ← Finance Desk
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h1>{customerName || 'Customer'}</h1>
            <SpecialRequestBadge
              active={Boolean(submission?.tl_special_request)}
              notes={submission?.tl_special_request_notes}
            />
            {financeLedger?.finance_type === 'in_house' && (
              <span className={`${styles.pill} ${styles.pillGreen}`}>In-House Finance</span>
            )}
            {financeLedger?.finance_type === 'cash' && (
              <span className={`${styles.pill} ${styles.pillAmber}`}>Cash Purchase</span>
            )}
            {financeLedger?.finance_type === 'outer' && (
              <span className={`${styles.pill} ${styles.pillRed}`}>
                Outer · {financeLedger.outer_finance_bank || 'External Bank'}
                {financeLedger.outer_finance_roi ? ` · ${financeLedger.outer_finance_roi}%` : ''}
              </span>
            )}
          </div>
          <p className={styles.subtitle}>
            #{bookingNumber || booking.id.slice(0, 8)} · {modelLine || 'Vehicle'}
            {allocationRef ? ` · ${allocationRef}` : ''}
            {submission?.ctdms_invoice_no ? ` · CTDMS Inv: ${submission.ctdms_invoice_no}` : ''}
          </p>
        </div>

        {isMonthLocked && financeLedger?.month_closed_ym && (
          <div className={styles.headerActions}>
            <span className={`${styles.pill} ${styles.pillGreen}`}>
              Closed ({financeLedger.month_closed_ym})
            </span>
          </div>
        )}
      </div>

      {/* Finance Officer Deal Classification */}
      <section className={styles.panelCard} aria-label="Finance Type Classification">
        <div className={styles.panelHeader} style={{ marginBottom: editingFinType ? 12 : 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h2>Financing Type</h2>
            {savedFinType ? (
              <span
                className={`${styles.pill} ${
                  savedFinType === 'in_house'
                    ? styles.pillGreen
                    : savedFinType === 'cash'
                    ? styles.pillAmber
                    : styles.pillRed
                }`}
              >
                {FINANCE_TYPE_META[savedFinType].label}
                {savedFinType === 'outer' && financeLedger?.outer_finance_bank
                  ? ` · ${financeLedger.outer_finance_bank}`
                  : ''}
                {savedFinType === 'outer' && financeLedger?.outer_finance_roi
                  ? ` · ${financeLedger.outer_finance_roi}%`
                  : ''}
              </span>
            ) : (
              <span className={`${styles.pill} ${styles.pillSlate}`}>Awaiting Classification</span>
            )}
            {savedFinType && !editingFinType && (
              <span className={styles.cellSub}>
                {financeLedger?.finance_non_inhouse_reason
                  ? labelForReason(savedFinType, financeLedger.finance_non_inhouse_reason)
                  : savedFinType === 'in_house'
                  ? 'Dealer tie-up financing — trigger Bank DO below once sanctioned.'
                  : ''}
                {financeLedger?.finance_case_comments ? ` · ${financeLedger.finance_case_comments}` : ''}
              </span>
            )}
          </div>
          {!isMonthLocked && savedFinType && (
            <button
              type="button"
              className={styles.outlineBtn}
              onClick={() => setEditingFinType(v => !v)}
            >
              {editingFinType ? 'Cancel' : 'Change'}
            </button>
          )}
        </div>

        {editingFinType && (
          <form onSubmit={handleSaveDealType} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className={styles.finTypeGrid} role="radiogroup" aria-label="Select Financing Type">
              {(['in_house', 'cash', 'outer'] as const).map(typeKey => {
                const meta = FINANCE_TYPE_META[typeKey];
                const isSelected = selectedFinType === typeKey;
                const activeClass =
                  !isSelected
                    ? ''
                    : typeKey === 'in_house'
                    ? styles.finTypeOptionInHouseActive
                    : typeKey === 'cash'
                    ? styles.finTypeOptionCashActive
                    : styles.finTypeOptionOuterActive;
                return (
                  <button
                    key={typeKey}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={isMonthLocked || isPending}
                    onClick={() => {
                      if (typeKey !== selectedFinType) {
                        setSelectedFinType(typeKey);
                        setNonInhouseReason('');
                        if (typeKey !== 'outer') {
                          setOuterBank('');
                          setOuterRoi('');
                        }
                      }
                    }}
                    className={`${styles.finTypeOption} ${activeClass}`}
                  >
                    <div className={styles.finTypeTitleRow}>
                      <span className={styles.finTypeTitle}>{meta.label}</span>
                      {meta.tag && (
                        <span className={`${styles.pill} ${styles.pillGreen}`} style={{ fontSize: 10.5, padding: '1px 7px' }}>
                          {meta.tag}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

          {selectedFinType === 'cash' && (
            <div className={styles.formGrid2} style={{ alignItems: 'start' }}>
              <div className={styles.fieldLabel}>
                <span>Why Cash Purchase? *</span>
                <InHouseSelect
                  id="fin-cash-reason"
                  name="cash_reason"
                  label="Why Cash Purchase?"
                  compact
                  size="sm"
                  disabled={isMonthLocked || isPending}
                  value={nonInhouseReason}
                  onChange={setNonInhouseReason}
                  options={[
                    { value: '', label: 'Select reason for cash purchase...' },
                    ...CASH_PURCHASE_REASONS,
                  ]}
                />
              </div>

              <label className={styles.fieldLabel}>
                <span>Comments (Optional)</span>
                <input
                  id="fin-case-comments"
                  type="text"
                  value={caseComments}
                  onChange={e => setCaseComments(e.target.value)}
                  disabled={isMonthLocked || isPending}
                  placeholder="Optional customer context or RTGS plan..."
                  className={styles.fieldInput}
                  maxLength={1000}
                />
              </label>
            </div>
          )}

          {selectedFinType === 'outer' && (
            <div className={styles.formGrid3} style={{ alignItems: 'start' }}>
              <div className={styles.fieldLabel}>
                <span>Which Bank? *</span>
                <InHouseSelect
                  id="fin-outer-bank"
                  name="outer_bank"
                  label="Which Bank?"
                  compact
                  size="sm"
                  disabled={isMonthLocked || isPending}
                  value={outerBank}
                  onChange={setOuterBank}
                  options={[
                    { value: '', label: 'Select external bank...' },
                    ...OUTER_FINANCE_BANKS,
                  ]}
                />
              </div>

              <div className={styles.fieldLabel}>
                <span>Reason for Outer Finance? *</span>
                <InHouseSelect
                  id="fin-outer-reason"
                  name="outer_reason"
                  label="Reason for Outer Finance?"
                  compact
                  size="sm"
                  disabled={isMonthLocked || isPending}
                  value={nonInhouseReason}
                  onChange={setNonInhouseReason}
                  options={[
                    { value: '', label: 'Select reason...' },
                    ...OUTER_FINANCE_REASONS,
                  ]}
                />
              </div>

              <label className={styles.fieldLabel}>
                <span>Rate It Went At (% p.a., Optional)</span>
                <input
                  id="fin-outer-roi"
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="49.99"
                  value={outerRoi}
                  onChange={e => setOuterRoi(e.target.value)}
                  disabled={isMonthLocked || isPending}
                  placeholder="e.g. 8.45"
                  className={styles.fieldInput}
                />
              </label>

              <label className={styles.fieldLabel} style={{ gridColumn: '1 / -1' }}>
                <span>Comments (Optional)</span>
                <input
                  id="fin-case-comments"
                  type="text"
                  value={caseComments}
                  onChange={e => setCaseComments(e.target.value)}
                  disabled={isMonthLocked || isPending}
                  placeholder="Optional details on competitor sanction, processing waiver, or customer feedback..."
                  className={styles.fieldInput}
                  maxLength={1000}
                />
              </label>
            </div>
          )}

          {selectedFinType === 'in_house' && (
            <label className={styles.fieldLabel}>
              <span>Finance Officer Notes (Optional)</span>
              <input
                id="fin-case-comments"
                type="text"
                value={caseComments}
                onChange={e => setCaseComments(e.target.value)}
                disabled={isMonthLocked || isPending}
                placeholder="Optional financier tie-up / DO expected date note..."
                className={styles.fieldInput}
                maxLength={1000}
              />
            </label>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10 }}>
            {!isMonthLocked && (
              <button type="submit" className={styles.primaryBtn} disabled={!canSubmitFinType}>
                {isPending
                  ? 'Saving...'
                  : selectedFinType === 'in_house'
                  ? 'Save In-House Finance'
                  : selectedFinType === 'cash'
                  ? 'Save Cash Purchase'
                  : 'Save Outer Finance'}
              </button>
            )}
          </div>
          </form>
        )}
      </section>

        <section className={styles.panelCard} aria-label="Bank DO and Loan Disbursement">
          <div className={styles.panelHeader}>
            <div>
              <h2>Bank DO &amp; Disbursement</h2>
            </div>
            {!isMonthLocked && (
              <button
                type="button"
                className={!showDoForm ? styles.primaryBtn : styles.outlineBtn}
                onClick={() => setShowDoForm(v => !v)}
              >
                {showDoForm ? 'Close' : '+ Add Bank DO / NEFT'}
              </button>
            )}
          </div>

          {showDoForm && (
            <form
              onSubmit={handleSaveDisbursement}
              style={{
                padding: 14,
                borderRadius: 10,
                background: '#f8fafc',
                border: '1px solid #cbd5e1',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <strong style={{ fontSize: 13 }}>Add Bank DO / Loan Disbursement to Cashier</strong>
              <div className={styles.formGrid3}>
                <label className={styles.fieldLabel}>
                  Method
                  <select
                    value={doMethod}
                    onChange={e => setDoMethod(e.target.value as typeof doMethod)}
                    className={styles.fieldInput}
                  >
                    <option value="finance_do">Financier Delivery Order (DO)</option>
                    <option value="neft_rtgs">Bank NEFT / RTGS</option>
                    <option value="cheque">DD / Cheque</option>
                  </select>
                </label>
                <label className={styles.fieldLabel}>
                  Amount (Rs.) *
                  <input
                    type="number"
                    min="1"
                    required
                    value={doAmount}
                    onChange={e => setDoAmount(e.target.value)}
                    placeholder="e.g. 1200000"
                    className={styles.fieldInput}
                  />
                </label>
                <label className={styles.fieldLabel}>
                  DO / UTR Reference No. *
                  <input
                    type="text"
                    required
                    value={doRef}
                    onChange={e => setDoRef(e.target.value)}
                    placeholder="Bank UTR or DO No."
                    className={styles.fieldInput}
                  />
                </label>
              </div>
              <label className={styles.fieldLabel}>
                Attach Bank DO Copy (PDF, JPEG, or PNG, optional)
                <input
                  type="file"
                  accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
                  onChange={e => setDoFile(e.target.files?.[0] || null)}
                />
              </label>
              <label className={styles.fieldLabel}>
                Bank / Financier Notes
                <input
                  type="text"
                  value={doNotes}
                  onChange={e => setDoNotes(e.target.value)}
                  placeholder="e.g. TFS / SBI Sanction DO"
                  className={styles.fieldInput}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="submit" className={styles.primaryBtn} disabled={isPending}>
                  {isPending ? 'Saving...' : 'Send DO to Cashier →'}
                </button>
              </div>
            </form>
          )}

          {doPayments.length === 0 ? (
            <div className={styles.emptyState}>
              No Bank DO recorded yet. Use <strong>+ Add Bank DO / NEFT</strong> when sanctioned.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {doPayments.map(p => (
                <div
                  key={p.id}
                  style={{
                    border: p.status === 'verified' ? '1px solid #86efac' : '1px solid #e2e8f0',
                    background: p.status === 'verified' ? '#f0fdf4' : '#ffffff',
                    borderRadius: 9,
                    padding: '10px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div className={styles.cellStack}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong>
                        {p.receipt_no
                          ? `Receipt #${p.receipt_no}`
                          : p.status === 'verified'
                          ? 'Cashier Verified'
                          : 'With Cashier · Receipt Pending'}
                      </strong>
                      <span className={styles.monoCode}>{p.payment_method.toUpperCase()}</span>
                      <span className={styles.cellSub}>{p.reference_no}</span>
                    </div>
                    <span className={styles.cellSub}>
                      {financePaymentLabel(p.payment_type)} · <strong>{inr(Number(p.amount))}</strong>
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {p.receipt_document_id && (
                      <DocumentPreviewModal
                        documentId={p.receipt_document_id}
                        label="Official Receipt"
                        title={p.receipt_no ? `Official Receipt #${p.receipt_no}` : 'Official Receipt'}
                        subtitle={`${customerName} · ${inr(Number(p.amount))}`}
                      />
                    )}
                    {p.proof_document_id && p.proof_document_id !== p.receipt_document_id && (
                      <DocumentPreviewModal
                        documentId={p.proof_document_id}
                        label="DO Copy"
                        title={`Bank DO ${p.reference_no}`}
                        subtitle={`${customerName} · ${inr(Number(p.amount))}`}
                      />
                    )}
                    <span className={`${styles.pill} ${p.status === 'verified' ? styles.pillGreen : styles.pillAmber}`}>
                      {p.status === 'verified' ? 'Verified' : 'With Cashier'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Quiet Collapsible Reference: Customer / Cash Payments already recorded by SO */}
        <section className={styles.panelCard} aria-label="SO Customer Payments">
          <button
            type="button"
            onClick={() => setShowSoPayments(v => !v)}
            aria-expanded={showSoPayments}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              width: '100%',
              background: 'transparent',
              border: 0,
              padding: 0,
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13.5, fontWeight: 700, color: '#475569' }}>
                SO &amp; Customer Payments
              </span>
              <span className={styles.cellSub}>
                {soPayments.length === 0
                  ? 'None recorded yet'
                  : `${soVerifiedCount}/${soPayments.length} Cashier Verified · ${inr(soVerifiedTotal)}`}
              </span>
            </div>
            <span style={{ fontSize: 12, fontWeight: 650, color: '#64748b' }}>
              {showSoPayments ? 'Hide ▴' : 'View ▾'}
            </span>
          </button>

          {showSoPayments && (
            soPayments.length === 0 ? (
              <div className={styles.emptyState}>No customer payments recorded by SO yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {soPayments.map(p => (
                  <div
                    key={p.id}
                    style={{
                      border: '1px solid #e2e8f0',
                      background: '#f8fafc',
                      borderRadius: 8,
                      padding: '8px 12px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div className={styles.cellStack}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 13, fontWeight: 650, color: '#0f172a' }}>
                          {financePaymentLabel(p.payment_type)} · {inr(Number(p.amount))}
                        </span>
                        <span className={styles.monoCode}>{p.payment_method.toUpperCase()}</span>
                        {p.reference_no && <span className={styles.cellSub}>{p.reference_no}</span>}
                      </div>
                      <span className={styles.cellSub}>
                        {p.receipt_no ? `Receipt #${p.receipt_no} · ` : ''}
                        {p.status === 'verified' ? 'Cashier Verified' : 'With Cashier'}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      {p.receipt_document_id && (
                        <DocumentPreviewModal
                          documentId={p.receipt_document_id}
                          label="Receipt"
                          title={p.receipt_no ? `Official Receipt #${p.receipt_no}` : 'Official Receipt'}
                          subtitle={`${customerName} · ${inr(Number(p.amount))}`}
                        />
                      )}
                      {p.proof_document_id && p.proof_document_id !== p.receipt_document_id && (
                        <DocumentPreviewModal
                          documentId={p.proof_document_id}
                          label="Slip"
                          title="Payment Slip"
                          subtitle={`${customerName} · ${inr(Number(p.amount))}`}
                        />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )
          )}
        </section>
    </div>
  );
}
