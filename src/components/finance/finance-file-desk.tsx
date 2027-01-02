'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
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
import { FrozenPortalShell } from '@/components/workspace/frozen-file-banner';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { bookingDocumentsEndpoint } from '@/lib/role-url';
import {
  CASH_PURCHASE_REASONS,
  DISBURSEMENT_METHOD_OPTIONS,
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
  if (t === 'loan_disbursement') return 'Bank DO';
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
  deliveryRecord = null,
  payments,
  financeLedger,
  isMonthLocked,
}: FinanceFileDeskProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const asQuery = asParam ? `?as=${encodeURIComponent(asParam)}` : '';
  const isGatePassFrozen = Boolean(
    deliveryRecord?.sm_gate_pass_approved_at || deliveryRecord?.gate_pass_no,
  );

  const doFileInputRef = useRef<HTMLInputElement | null>(null);
  const [doMethod, setDoMethod] = useState<'finance_do' | 'neft_rtgs' | 'cheque'>('finance_do');
  const [doAmount, setDoAmount] = useState('');
  const [doRef, setDoRef] = useState('');
  const [doFile, setDoFile] = useState<File | null>(null);
  const [doLocalUrl, setDoLocalUrl] = useState<string | null>(null);
  const [previewLocalDo, setPreviewLocalDo] = useState(false);

  const savedFinType: FinanceDealType | null =
    financeLedger?.finance_type === 'in_house' ||
    financeLedger?.finance_type === 'cash' ||
    financeLedger?.finance_type === 'outer'
      ? financeLedger.finance_type
      : null;

  const [selectedFinType, setSelectedFinType] = useState<FinanceDealType | null>(savedFinType);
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
  const [showNonInhouseForm, setShowNonInhouseForm] = useState(false);
  const [showSoPayments, setShowSoPayments] = useState(false);

  useEffect(() => {
    return () => {
      if (doLocalUrl) URL.revokeObjectURL(doLocalUrl);
    };
  }, [doLocalUrl]);

  const handleDoFileChange = (file: File | null) => {
    if (doLocalUrl) URL.revokeObjectURL(doLocalUrl);
    setDoFile(file);
    setDoLocalUrl(file ? URL.createObjectURL(file) : null);
    if (!file) setPreviewLocalDo(false);
  };

  const doPayments = payments.filter(p => p.payment_type === 'loan_disbursement');
  const soPayments = payments.filter(p => p.payment_type !== 'loan_disbursement');
  const soVerifiedTotal = soPayments
    .filter(p => p.status === 'verified')
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const soVerifiedCount = soPayments.filter(p => p.status === 'verified').length;

  const handleSelectFinType = (typeKey: FinanceDealType) => {
    if (isMonthLocked || isPending) return;
    setSelectedFinType(typeKey);

    if (typeKey === 'in_house') {
      setShowNonInhouseForm(false);
      setNonInhouseReason('');
      setOuterBank('');
      setOuterRoi('');
      if (savedFinType === 'in_house') return;
      startTransition(async () => {
        const res = await saveFinanceDealType({
          bookingId: booking.id,
          financeType: 'in_house',
          asRole: asParam,
        });
        if (res.error) {
          toast.error(res.error);
          return;
        }
        toast.success('In-House Finance saved.');
        router.refresh();
      });
      return;
    }

    if (savedFinType !== typeKey) {
      setNonInhouseReason('');
      if (typeKey !== 'outer') {
        setOuterBank('');
        setOuterRoi('');
      }
    }
    setShowNonInhouseForm(true);
  };

  const canSaveNonInhouse =
    !isPending &&
    !isMonthLocked &&
    ((selectedFinType === 'cash' && Boolean(nonInhouseReason.trim())) ||
      (selectedFinType === 'outer' &&
        Boolean(outerBank.trim()) &&
        Boolean(nonInhouseReason.trim())));

  const handleSaveNonInhouse = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSaveNonInhouse || (selectedFinType !== 'cash' && selectedFinType !== 'outer')) return;
    startTransition(async () => {
      const res = await saveFinanceDealType({
        bookingId: booking.id,
        financeType: selectedFinType,
        reason: nonInhouseReason,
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
      setShowNonInhouseForm(false);
      router.refresh();
    });
  };

  const handleSaveDisbursement = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending || isMonthLocked) return;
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
          toast.error(uploadJson.error || 'Failed to upload DO copy.');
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
        asRole: asParam,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Bank DO sent to Cashier.');
      setDoAmount('');
      setDoRef('');
      handleDoFileChange(null);
      if (doFileInputRef.current) doFileInputRef.current.value = '';
      router.refresh();
    });
  };

  const canSendDo =
    !isPending && !isMonthLocked && Number(doAmount) > 0 && Boolean(doRef.trim());

  return (
    <div className={styles.container} style={{ gap: 18 }}>
      {/* Clean Header */}
      <div className={styles.headerRow}>
        <div>
          <Link href={`/finance${asQuery}`} className={styles.outlineBtn} style={{ marginBottom: 8 }}>
            ← Finance Desk
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h1>{customerName || 'Customer'}</h1>
            <SpecialRequestBadge
              active={Boolean(submission?.tl_special_request)}
              notes={submission?.tl_special_request_notes}
            />
          </div>
          <p className={styles.subtitle}>
            #{bookingNumber || booking.id.slice(0, 8)} · {modelLine || 'Vehicle'}
            {allocationRef ? ` · ${allocationRef}` : ''}
            {submission?.ctdms_invoice_no ? ` · CTDMS ${submission.ctdms_invoice_no}` : ''}
          </p>
        </div>

        {isMonthLocked && financeLedger?.month_closed_ym && (
          <span className={`${styles.pill} ${styles.pillGreen}`}>
            Closed ({financeLedger.month_closed_ym})
          </span>
        )}
      </div>

      {/* 1. Financing Type (1-click In-House, inline details only for Cash/Outer) */}
      <FrozenPortalShell
        frozen={isGatePassFrozen}
        bookingId={booking.id}
        passNo={deliveryRecord?.sm_gate_pass_no || deliveryRecord?.gate_pass_no}
        approvedAt={deliveryRecord?.sm_gate_pass_approved_at}
        approvedBy={deliveryRecord?.sm_gate_pass_approved_by_name}
        canPreviewGatePass={false}
      >
      <section style={{ borderTop: '1px solid #e2e8f0', paddingTop: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13.5, fontWeight: 750, color: '#0f172a' }}>Financing Type</span>
            {savedFinType && !showNonInhouseForm && savedFinType !== 'in_house' && (
              <span className={styles.cellSub}>
                {savedFinType === 'outer' && financeLedger?.outer_finance_bank
                  ? `${financeLedger.outer_finance_bank}${financeLedger.outer_finance_roi ? ` (${financeLedger.outer_finance_roi}%)` : ''} · `
                  : ''}
                {labelForReason(savedFinType, financeLedger?.finance_non_inhouse_reason)}
              </span>
            )}
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }} role="radiogroup" aria-label="Financing Type">
            {(
              [
                { key: 'in_house', label: 'In-House Finance', activeBg: '#ecfdf5', activeBorder: '#10b981', activeColor: '#047857' },
                { key: 'cash', label: 'Cash Purchase', activeBg: '#fffbeb', activeBorder: '#f59e0b', activeColor: '#b45309' },
                { key: 'outer', label: 'Outer Finance', activeBg: '#fef2f2', activeBorder: '#ef4444', activeColor: '#b91c1c' },
              ] as const
            ).map(opt => {
              const isActive = (selectedFinType ?? savedFinType) === opt.key;
              const isSaved = savedFinType === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  disabled={isMonthLocked || isPending}
                  onClick={() => handleSelectFinType(opt.key)}
                  style={{
                    minHeight: 34,
                    padding: '6px 14px',
                    borderRadius: 999,
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: isMonthLocked || isPending ? 'not-allowed' : 'pointer',
                    border: `1.5px solid ${isActive ? opt.activeBorder : '#cbd5e1'}`,
                    background: isActive ? opt.activeBg : '#ffffff',
                    color: isActive ? opt.activeColor : '#334155',
                    transition: 'all 0.14s ease',
                  }}
                >
                  {opt.label}{isSaved ? ' ✓' : ''}
                </button>
              );
            })}
          </div>
        </div>

        {showNonInhouseForm && selectedFinType && selectedFinType !== 'in_house' && (
          <form
            onSubmit={handleSaveNonInhouse}
            style={{
              display: 'flex',
              alignItems: 'flex-end',
              gap: 10,
              flexWrap: 'wrap',
              paddingTop: 6,
            }}
          >
            {selectedFinType === 'outer' && (
              <>
                <div className={styles.fieldLabel} style={{ minWidth: 210, flex: '1 1 210px' }}>
                  <span>Bank *</span>
                  <InHouseSelect
                    id="fin-outer-bank"
                    name="outer_bank"
                    label="Bank"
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
                <label className={styles.fieldLabel} style={{ width: 96 }}>
                  <span>ROI %</span>
                  <input
                    id="fin-outer-roi"
                    type="number"
                    step="0.01"
                    min="0.01"
                    max="49.99"
                    value={outerRoi}
                    onChange={e => setOuterRoi(e.target.value)}
                    disabled={isMonthLocked || isPending}
                    placeholder="8.45"
                    className={styles.fieldInput}
                  />
                </label>
              </>
            )}

            <div className={styles.fieldLabel} style={{ minWidth: 230, flex: '1.2 1 230px' }}>
              <span>Reason *</span>
              <InHouseSelect
                id={selectedFinType === 'cash' ? 'fin-cash-reason' : 'fin-outer-reason'}
                name="finance_reason"
                label="Reason"
                compact
                size="sm"
                disabled={isMonthLocked || isPending}
                value={nonInhouseReason}
                onChange={setNonInhouseReason}
                options={[
                  { value: '', label: 'Select reason...' },
                  ...(selectedFinType === 'cash' ? CASH_PURCHASE_REASONS : OUTER_FINANCE_REASONS),
                ]}
              />
            </div>

            <label className={styles.fieldLabel} style={{ minWidth: 180, flex: '1 1 180px' }}>
              <span>Remarks</span>
              <input
                id="fin-case-comments"
                type="text"
                value={caseComments}
                onChange={e => setCaseComments(e.target.value)}
                disabled={isMonthLocked || isPending}
                placeholder="Optional note..."
                className={styles.fieldInput}
                maxLength={1000}
              />
            </label>

            <button type="submit" className={styles.primaryBtn} disabled={!canSaveNonInhouse}>
              {isPending ? 'Saving...' : 'Save'}
            </button>
          </form>
        )}
      </section>

      {/* 2. Bank DO & Disbursement (Direct inline bar + preview, zero nested box) */}
      <section style={{ borderTop: '1px solid #e2e8f0', paddingTop: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13.5, fontWeight: 750, color: '#0f172a' }}>
            Bank DO / Loan Disbursement
          </span>
          {doPayments.length > 0 && (
            <span className={styles.cellSub}>
              {doPayments.length} {doPayments.length === 1 ? 'entry' : 'entries'}
            </span>
          )}
        </div>

        {!isMonthLocked && (
          <form
            onSubmit={handleSaveDisbursement}
            style={{ display: 'flex', alignItems: 'flex-end', gap: 10, flexWrap: 'wrap' }}
          >
            <div className={styles.fieldLabel} style={{ minWidth: 185, flex: '1 1 185px' }}>
              <span>Method</span>
              <InHouseSelect
                id="fin-do-method"
                name="do_method"
                label="Method"
                compact
                size="sm"
                value={doMethod}
                onChange={val => setDoMethod(val as typeof doMethod)}
                options={DISBURSEMENT_METHOD_OPTIONS}
              />
            </div>

            <label className={styles.fieldLabel} style={{ minWidth: 140, flex: '0.8 1 140px' }}>
              <span>Amount (Rs.) *</span>
              <input
                type="number"
                min="1"
                required
                value={doAmount}
                onChange={e => setDoAmount(e.target.value)}
                placeholder="1200000"
                className={styles.fieldInput}
              />
            </label>

            <label className={styles.fieldLabel} style={{ minWidth: 170, flex: '1 1 170px' }}>
              <span>DO / UTR Ref *</span>
              <input
                type="text"
                required
                value={doRef}
                onChange={e => setDoRef(e.target.value)}
                placeholder="DO or UTR No."
                className={styles.fieldInput}
              />
            </label>

            <input
              ref={doFileInputRef}
              type="file"
              accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
              style={{ display: 'none' }}
              onChange={e => handleDoFileChange(e.target.files?.[0] || null)}
            />

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className={styles.outlineBtn}
                disabled={isPending}
                onClick={() => doFileInputRef.current?.click()}
              >
                {doFile ? doFile.name.slice(0, 18) : '+ DO Copy'}
              </button>

              {doLocalUrl && (
                <button
                  type="button"
                  className={styles.outlineBtn}
                  onClick={() => setPreviewLocalDo(true)}
                >
                  Preview
                </button>
              )}

              <button type="submit" className={styles.primaryBtn} disabled={!canSendDo}>
                {isPending ? 'Sending...' : 'Send DO →'}
              </button>
            </div>
          </form>
        )}

        {doPayments.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {doPayments.map(p => (
              <div
                key={p.id}
                style={{
                  borderBottom: '1px solid #f1f5f9',
                  padding: '8px 0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13.5, color: '#0f172a' }}>
                    {inr(Number(p.amount))}
                  </strong>
                  <span className={styles.monoCode}>{p.payment_method.toUpperCase()}</span>
                  <span className={styles.cellSub}>{p.reference_no}</span>
                  {p.receipt_no && <span className={styles.cellSub}>· #{p.receipt_no}</span>}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {p.proof_document_id && (
                    <DocumentPreviewModal
                      documentId={p.proof_document_id}
                      label="DO Copy"
                      title={`Bank DO ${p.reference_no}`}
                      subtitle={`${customerName} · ${inr(Number(p.amount))}`}
                    />
                  )}
                  {p.receipt_document_id && (
                    <DocumentPreviewModal
                      documentId={p.receipt_document_id}
                      label="Official Receipt"
                      title={p.receipt_no ? `Official Receipt #${p.receipt_no}` : 'Official Receipt'}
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

      {/* 3. Quiet Borderless Expandable SO & Customer Payments */}
      <section style={{ borderTop: '1px solid #e2e8f0', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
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
            <span style={{ fontSize: 13, fontWeight: 700, color: '#64748b' }}>
              SO &amp; Customer Payments
            </span>
            <span className={styles.cellSub}>
              {soPayments.length === 0
                ? 'None recorded yet'
                : `${soVerifiedCount}/${soPayments.length} Cashier Verified · ${inr(soVerifiedTotal)}`}
            </span>
          </div>
          {soPayments.length > 0 && (
            <span style={{ fontSize: 12, fontWeight: 650, color: '#64748b' }}>
              {showSoPayments ? 'Hide ▴' : 'View ▾'}
            </span>
          )}
        </button>

        {showSoPayments && soPayments.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4 }}>
            {soPayments.map(p => (
              <div
                key={p.id}
                style={{
                  borderBottom: '1px solid #f1f5f9',
                  padding: '6px 0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 13, fontWeight: 650, color: '#334155' }}>
                    {financePaymentLabel(p.payment_type)} · {inr(Number(p.amount))}
                  </span>
                  <span className={styles.monoCode}>{p.payment_method.toUpperCase()}</span>
                  {p.reference_no && <span className={styles.cellSub}>{p.reference_no}</span>}
                  {p.receipt_no && <span className={styles.cellSub}>· #{p.receipt_no}</span>}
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
        )}
      </section>

      {/* Local DO Copy Preview Modal (before submitting) */}
      {previewLocalDo && doLocalUrl && doFile && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Preview Bank DO Copy"
          onClick={() => setPreviewLocalDo(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 90,
            background: 'rgba(15, 23, 42, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              width: 'min(860px, 100%)',
              maxHeight: '90vh',
              background: '#ffffff',
              borderRadius: 12,
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 20px 50px rgba(15, 23, 42, 0.3)',
            }}
          >
            <div style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 14 }}>{doFile.name}</strong>
              <button type="button" className={styles.outlineBtn} onClick={() => setPreviewLocalDo(false)}>
                Close
              </button>
            </div>
            <div style={{ height: '72vh', background: '#0f172a', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {doFile.type === 'application/pdf' ? (
                <iframe src={doLocalUrl} title={doFile.name} style={{ width: '100%', height: '100%', border: 0 }} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={doLocalUrl} alt={doFile.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
              )}
            </div>
          </div>
        </div>
      )}
      </FrozenPortalShell>
    </div>
  );
}
