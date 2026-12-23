'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { CustomerFileLedgerModal } from '@/components/ledger/customer-file-ledger';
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
import {
  computeInvoiceAmounts,
  INVOICE_TREATMENT_META,
  normalizeInvoiceTreatment,
} from '@/modules/bookings/discounts';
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
  forwardReceiptsToAccounts,
  recordFinanceDisbursementReceipt,
  saveFinanceDealType,
  saveFinanceLedgerEntry,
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

function numStr(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  return Number.isFinite(n) && n !== 0 ? String(n) : '';
}

function numVal(s: string): number {
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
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
  prep,
  insurancePolicy,
  accountsRecord,
  accessoriesRecord,
  deliveryRecord,
  payments,
  docs,
  savedForm20,
  savedFormsData,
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

  // Side 3 Commercial Calculations state
  const defaultFinancier =
    financeLedger?.finance_company ||
    (savedForm20?.agreement_type && savedForm20.agreement_type !== 'none'
      ? savedForm20.financier_name || ''
      : '');
  const [financeCompany, setFinanceCompany] = useState(defaultFinancier);
  const [dsaDma, setDsaDma] = useState(financeLedger?.dsa_dma || '');
  const [finComm, setFinComm] = useState(numStr(financeLedger?.finance_commission));
  const [finSubv, setFinSubv] = useState(numStr(financeLedger?.finance_subvention));
  const [insComm, setInsComm] = useState(numStr(financeLedger?.insurance_commission));
  const [tkmNonTarget, setTkmNonTarget] = useState(numStr(financeLedger?.tkm_non_target));
  const [tkmTarget, setTkmTarget] = useState(
    numStr(
      financeLedger?.tkm_target ??
        (submission?.discount_verified_at ? submission?.sm_tkm_share : undefined),
    ),
  );
  const [incSo, setIncSo] = useState(numStr(financeLedger?.incentive_so));
  const [incIns, setIncIns] = useState(numStr(financeLedger?.incentive_insurance));
  const [incFin, setIncFin] = useState(numStr(financeLedger?.incentive_finance));
  const [incAcc, setIncAcc] = useState(numStr(financeLedger?.incentive_accessories));
  const [dealerDiscount, setDealerDiscount] = useState(
    numStr(
      financeLedger?.dealer_discount ??
        (submission?.discount_verified_at ? submission?.sm_nippon_share : undefined),
    ),
  );
  const [vehMargin, setVehMargin] = useState(numStr(financeLedger?.veh_margin));
  const [accInc, setAccInc] = useState(numStr(financeLedger?.acc_incentive));
  const [admnInc, setAdmnInc] = useState(numStr(financeLedger?.admn_incentive));
  const [kmplInt, setKmplInt] = useState(numStr(financeLedger?.kmpl_interest));
  const [otherIn, setOtherIn] = useState(numStr(financeLedger?.other_income));
  const [otherEx, setOtherEx] = useState(numStr(financeLedger?.other_expense));
  const [remarks, setRemarks] = useState(financeLedger?.remarks || '');
  const hasAdvancedValues = Boolean(
    tkmNonTarget || tkmTarget || incSo || incIns || incFin || incAcc || accInc || admnInc || kmplInt || otherIn || otherEx,
  );
  const [showAdvancedLedger, setShowAdvancedLedger] = useState(hasAdvancedValues);
  const [showSide3Form, setShowSide3Form] = useState(false);

  const accMargin = Number(accessoriesRecord?.profit_loss_amount || 0) || 0;
  const finBalance = numVal(finComm) - numVal(finSubv);
  const tkmTotal = numVal(tkmNonTarget) + numVal(tkmTarget);
  const incentiveTotal = numVal(incSo) + numVal(incIns) + numVal(incFin) + numVal(incAcc);

  const liveNett = useMemo(() => {
    const inflows =
      finBalance + numVal(insComm) + accMargin + numVal(vehMargin) + tkmTotal + numVal(otherIn);
    const outflows =
      incentiveTotal +
      numVal(dealerDiscount) +
      numVal(accInc) +
      numVal(admnInc) +
      numVal(kmplInt) +
      numVal(otherEx);
    return inflows - outflows;
  }, [
    finBalance,
    insComm,
    accMargin,
    vehMargin,
    tkmTotal,
    otherIn,
    incentiveTotal,
    dealerDiscount,
    accInc,
    admnInc,
    kmplInt,
    otherEx,
  ]);

  const aadhaarDoc = docs.find(d => d.kind === 'aadhaar' && d.status === 'ready') ?? null;
  const panDoc = docs.find(d => d.kind === 'pan' && d.status === 'ready') ?? null;
  const form20Doc = docs.find(d => d.kind === 'form20' && d.status === 'ready');
  const form21Doc = docs.find(d => d.kind === 'form21' && d.status === 'ready');
  const form22Doc = docs.find(d => d.kind === 'form22' && d.status === 'ready');
  const form34Doc = docs.find(d => d.kind === 'form34' && d.status === 'ready');
  const policyDoc = docs.find(d => d.kind === 'insurance_policy' && d.status === 'ready');
  const invoiceDoc = docs.find(d => d.kind === 'vehicle_invoice' && d.status === 'ready');
  const roadTaxDoc = docs.find(d => d.kind === 'road_tax_receipt' && d.status === 'ready');

  const unforwardedIds = payments
    .filter(p => p.status === 'verified' && !p.forwarded_to_accounts_at)
    .map(p => p.id);

  const handleForwardPayments = (ids: string[]) => {
    if (ids.length === 0 || isPending) return;
    startTransition(async () => {
      const res = await forwardReceiptsToAccounts({ paymentIds: ids, asRole: asParam });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Receipts forwarded to Accounts.');
      router.refresh();
    });
  };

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

  const handleSaveLedger = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending || isMonthLocked) return;
    startTransition(async () => {
      const res = await saveFinanceLedgerEntry(
        booking.id,
        {
          finance_company: financeCompany,
          dsa_dma: dsaDma,
          finance_commission: numVal(finComm),
          finance_subvention: numVal(finSubv),
          finance_balance: finBalance,
          insurance_commission: numVal(insComm),
          tkm_non_target: numVal(tkmNonTarget),
          tkm_target: numVal(tkmTarget),
          incentive_so: numVal(incSo),
          incentive_insurance: numVal(incIns),
          incentive_finance: numVal(incFin),
          incentive_accessories: numVal(incAcc),
          dealer_discount: numVal(dealerDiscount),
          veh_margin: numVal(vehMargin),
          acc_incentive: numVal(accInc),
          admn_incentive: numVal(admnInc),
          kmpl_interest: numVal(kmplInt),
          other_income: numVal(otherIn),
          other_expense: numVal(otherEx),
          remarks,
        },
        asParam
      );
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Side 3 commercial calculations saved.');
      router.refresh();
    });
  };

  const liveMergedFinance: LedgerFinanceEntry = {
    ...financeLedger,
    finance_company: financeCompany,
    dsa_dma: dsaDma,
    finance_commission: numVal(finComm),
    finance_subvention: numVal(finSubv),
    finance_balance: finBalance,
    insurance_commission: numVal(insComm),
    tkm_non_target: numVal(tkmNonTarget),
    tkm_target: numVal(tkmTarget),
    incentive_so: numVal(incSo),
    incentive_insurance: numVal(incIns),
    incentive_finance: numVal(incFin),
    incentive_accessories: numVal(incAcc),
    dealer_discount: numVal(dealerDiscount),
    veh_margin: numVal(vehMargin),
    acc_incentive: numVal(accInc),
    admn_incentive: numVal(admnInc),
    kmpl_interest: numVal(kmplInt),
    other_income: numVal(otherIn),
    other_expense: numVal(otherEx),
    nett_profit: liveNett,
    remarks,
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
              <span className={`${styles.pill} ${styles.pillGreen}`}>In-House Finance · Ideal</span>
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

        <div className={styles.headerActions}>
          {isMonthLocked && financeLedger?.month_closed_ym && (
            <span className={`${styles.pill} ${styles.pillGreen}`}>
              Closed ({financeLedger.month_closed_ym})
            </span>
          )}
          <CustomerFileLedgerModal
            viewerRole="Finance"
            label="File Ledger"
            booking={booking}
            advancePayment={payments.find(p => p.payment_type === 'booking_advance') || payments[0] || null}
            payments={payments}
            submission={submission}
            prep={prep}
            insurancePolicy={insurancePolicy}
            accountsRecord={accountsRecord}
            accessoriesRecord={accessoriesRecord}
            deliveryRecord={deliveryRecord}
            financeLedger={liveMergedFinance}
            docs={docs}
            aadhaarDoc={aadhaarDoc}
            panDoc={panDoc}
            form20Doc={form20Doc ? { id: form20Doc.id, version: form20Doc.version } : null}
            form21Doc={form21Doc ? { id: form21Doc.id, version: form21Doc.version } : null}
            form22Doc={form22Doc ? { id: form22Doc.id, version: form22Doc.version } : null}
            form34Doc={form34Doc ? { id: form34Doc.id, version: form34Doc.version } : null}
            insurancePolicyDoc={policyDoc ? { id: policyDoc.id, version: policyDoc.version } : null}
            vehicleInvoiceDoc={invoiceDoc ? { id: invoiceDoc.id, version: invoiceDoc.version } : null}
            roadTaxDoc={roadTaxDoc ? { id: roadTaxDoc.id, version: roadTaxDoc.version } : null}
            savedForm20={savedForm20}
            savedFormsData={savedFormsData}
            branchName={booking.branches?.name}
          />
        </div>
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

      <div className={styles.fileGrid}>
        {/* Left: Receipts & Forwarding to Accounts */}
        <section className={styles.panelCard} aria-label="Receipts and Forwarding">
          <div className={styles.panelHeader}>
            <div>
              <h2>
                {savedFinType === 'in_house' ? 'Bank DO & Receipts' : 'Receipts & Forward to Accounts'}
              </h2>
              {savedFinType === 'in_house' && (
                <span className={styles.cellSub}>
                  Issue Bank DO to Cashier for Official Receipt verification.
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {savedFinType === 'in_house' && (
                <button
                  type="button"
                  className={!showDoForm ? styles.primaryBtn : styles.outlineBtn}
                  onClick={() => setShowDoForm(v => !v)}
                >
                  {showDoForm ? 'Close Form' : '+ Trigger Bank DO'}
                </button>
              )}
              {unforwardedIds.length > 0 && (
                <button
                  type="button"
                  className={styles.greenBtn}
                  disabled={isPending}
                  onClick={() => handleForwardPayments(unforwardedIds)}
                >
                  Forward All ({unforwardedIds.length}) →
                </button>
              )}
            </div>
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
              <div>
                <strong style={{ fontSize: 13 }}>Trigger Bank DO / Loan Disbursement to Cashier</strong>
                <div className={styles.cellSub}>
                  Cashier will verify the DO and attach the Official Receipt so Sales Officer &amp; Accounts see approval.
                </div>
              </div>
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
                Attach Bank DO Copy (PDF / JPEG, optional)
                <input
                  type="file"
                  accept=".pdf,image/jpeg"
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
                  {isPending ? 'Triggering...' : 'Trigger DO to Cashier →'}
                </button>
              </div>
            </form>
          )}

          {payments.length === 0 ? (
            <div className={styles.emptyState}>No receipts or DOs recorded for this booking yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {payments.map(p => (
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
                          : p.receipt_document_id
                          ? 'Official Receipt Attached'
                          : p.status === 'verified'
                          ? 'Verified'
                          : p.payment_type === 'loan_disbursement'
                          ? 'With Cashier · DO Pending Receipt'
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
                        label={p.payment_type === 'loan_disbursement' ? 'DO Copy' : 'Slip'}
                        title={p.payment_type === 'loan_disbursement' ? `Bank DO ${p.reference_no}` : `Payment Slip`}
                        subtitle={`${customerName} · ${inr(Number(p.amount))}`}
                      />
                    )}
                    {p.status !== 'verified' ? (
                      <span className={`${styles.pill} ${styles.pillAmber}`}>Awaiting Cashier Receipt</span>
                    ) : p.forwarded_to_accounts_at ? (
                      <span className={`${styles.pill} ${styles.pillGreen}`}>Forwarded</span>
                    ) : (
                      <button
                        type="button"
                        className={styles.greenBtn}
                        disabled={isPending}
                        onClick={() => handleForwardPayments([p.id])}
                      >
                        Forward →
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right: Side 3 Commercial Calculations & P&L */}
        <section className={styles.panelCard} aria-label="Side 3 Commercial Calculations">
          <div className={styles.panelHeader} style={{ marginBottom: showSide3Form ? 12 : 0 }}>
            <div>
              <h2>Side 3 Commercials</h2>
              {!showSide3Form && (
                <span className={styles.cellSub}>
                  {liveNett !== 0 || financeCompany || finComm || insComm || vehMargin || dealerDiscount
                    ? `${financeCompany ? `${financeCompany} · ` : ''}Fin: ${inr(numVal(finComm))} · Ins: ${inr(numVal(insComm))} · Disc: ${inr(numVal(dealerDiscount))}`
                    : 'No commercial entries saved yet'}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className={styles.pill} style={{ background: '#f1f5f9', color: '#0f172a', fontWeight: 700 }}>
                NETT: {inr(liveNett)}
              </span>
              {isMonthLocked ? (
                <span className={`${styles.pill} ${styles.pillAmber}`}>Month Closed</span>
              ) : (
                <button
                  type="button"
                  className={styles.outlineBtn}
                  onClick={() => setShowSide3Form(v => !v)}
                >
                  {showSide3Form ? 'Collapse' : 'Edit Side 3'}
                </button>
              )}
            </div>
          </div>

          {submission?.discount_verified_at && (() => {
            const smTot = Number(submission.approved_discount || 0);
            const treat = normalizeInvoiceTreatment(submission.discount_invoice_treatment);
            const inv = computeInvoiceAmounts(
              smTot,
              treat,
              submission.discount_invoice_deduction ?? undefined,
            );
            return (
              <div
                style={{
                  marginTop: showSide3Form ? 0 : 10,
                  marginBottom: showSide3Form ? 12 : 0,
                  padding: '8px 11px',
                  borderRadius: 7,
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  fontSize: 12,
                  color: '#334155',
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span>
                  <strong>SM Split:</strong> Approved {inr(smTot)} · TKM Support{' '}
                  <strong>{inr(Number(submission.sm_tkm_share || 0))}</strong> · Nippon Discount{' '}
                  <strong>{inr(Number(submission.sm_nippon_share ?? smTot))}</strong>
                </span>
                <span>
                  {INVOICE_TREATMENT_META[treat].shortLabel}: Invoice -{inr(inv.invoiceDeduction)}
                  {inv.offInvoice > 0 ? ` · Off-Inv ${inr(inv.offInvoice)}` : ''}
                </span>
              </div>
            );
          })()}

          {showSide3Form && (
          <form onSubmit={handleSaveLedger} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className={styles.formGrid2}>
              <label className={styles.fieldLabel}>
                Finance Company
                <input
                  type="text"
                  value={financeCompany}
                  onChange={e => setFinanceCompany(e.target.value)}
                  disabled={isMonthLocked}
                  placeholder="Bank / Cash"
                  className={styles.fieldInput}
                />
              </label>
              <label className={styles.fieldLabel}>
                DSA / DMA
                <input
                  type="text"
                  value={dsaDma}
                  onChange={e => setDsaDma(e.target.value)}
                  disabled={isMonthLocked}
                  className={styles.fieldInput}
                />
              </label>
              <label className={styles.fieldLabel}>
                Finance Commission
                <input
                  type="number"
                  step="0.01"
                  value={finComm}
                  onChange={e => setFinComm(e.target.value)}
                  disabled={isMonthLocked}
                  className={styles.fieldInput}
                />
              </label>
              <label className={styles.fieldLabel}>
                Subvention
                <input
                  type="number"
                  step="0.01"
                  value={finSubv}
                  onChange={e => setFinSubv(e.target.value)}
                  disabled={isMonthLocked}
                  className={styles.fieldInput}
                />
              </label>
            </div>

            <div className={styles.formGrid3}>
              <label className={styles.fieldLabel}>
                Insurance Comm (B)
                <input
                  type="number"
                  step="0.01"
                  value={insComm}
                  onChange={e => setInsComm(e.target.value)}
                  disabled={isMonthLocked}
                  className={styles.fieldInput}
                />
              </label>
              <label className={styles.fieldLabel}>
                Vehicle Margin
                <input
                  type="number"
                  step="0.01"
                  value={vehMargin}
                  onChange={e => setVehMargin(e.target.value)}
                  disabled={isMonthLocked}
                  className={styles.fieldInput}
                />
              </label>
              <label className={styles.fieldLabel}>
                Dealer Discount (G)
                <input
                  type="number"
                  step="0.01"
                  value={dealerDiscount}
                  onChange={e => setDealerDiscount(e.target.value)}
                  disabled={isMonthLocked}
                  className={styles.fieldInput}
                />
              </label>
            </div>

            <button
              type="button"
              onClick={() => setShowAdvancedLedger(v => !v)}
              className={styles.outlineBtn}
              style={{ alignSelf: 'flex-start', fontSize: 12 }}
            >
              {showAdvancedLedger ? 'Hide TKM & Incentives' : '+ TKM Support & Incentives'}
            </button>

            {showAdvancedLedger && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 4, borderTop: '1px dashed #e2e8f0' }}>
                <div className={styles.formGrid2}>
                  <label className={styles.fieldLabel}>
                    TKM Non-Target
                    <input
                      type="number"
                      step="0.01"
                      value={tkmNonTarget}
                      onChange={e => setTkmNonTarget(e.target.value)}
                      disabled={isMonthLocked}
                      className={styles.fieldInput}
                    />
                  </label>
                  <label className={styles.fieldLabel}>
                    TKM Target
                    <input
                      type="number"
                      step="0.01"
                      value={tkmTarget}
                      onChange={e => setTkmTarget(e.target.value)}
                      disabled={isMonthLocked}
                      className={styles.fieldInput}
                    />
                  </label>
                  <label className={styles.fieldLabel}>
                    SO Incentive
                    <input
                      type="number"
                      step="0.01"
                      value={incSo}
                      onChange={e => setIncSo(e.target.value)}
                      disabled={isMonthLocked}
                      className={styles.fieldInput}
                    />
                  </label>
                  <label className={styles.fieldLabel}>
                    Insurance Incentive
                    <input
                      type="number"
                      step="0.01"
                      value={incIns}
                      onChange={e => setIncIns(e.target.value)}
                      disabled={isMonthLocked}
                      className={styles.fieldInput}
                    />
                  </label>
                  <label className={styles.fieldLabel}>
                    Finance Incentive
                    <input
                      type="number"
                      step="0.01"
                      value={incFin}
                      onChange={e => setIncFin(e.target.value)}
                      disabled={isMonthLocked}
                      className={styles.fieldInput}
                    />
                  </label>
                  <label className={styles.fieldLabel}>
                    Accessories Incentive
                    <input
                      type="number"
                      step="0.01"
                      value={incAcc}
                      onChange={e => setIncAcc(e.target.value)}
                      disabled={isMonthLocked}
                      className={styles.fieldInput}
                    />
                  </label>
                </div>

                <div className={styles.formGrid3}>
                  <label className={styles.fieldLabel}>
                    ACC INC
                    <input
                      type="number"
                      step="0.01"
                      value={accInc}
                      onChange={e => setAccInc(e.target.value)}
                      disabled={isMonthLocked}
                      className={styles.fieldInput}
                    />
                  </label>
                  <label className={styles.fieldLabel}>
                    ADMN INC
                    <input
                      type="number"
                      step="0.01"
                      value={admnInc}
                      onChange={e => setAdmnInc(e.target.value)}
                      disabled={isMonthLocked}
                      className={styles.fieldInput}
                    />
                  </label>
                  <label className={styles.fieldLabel}>
                    KMPL Interest
                    <input
                      type="number"
                      step="0.01"
                      value={kmplInt}
                      onChange={e => setKmplInt(e.target.value)}
                      disabled={isMonthLocked}
                      className={styles.fieldInput}
                    />
                  </label>
                </div>

                <div className={styles.formGrid2}>
                  <label className={styles.fieldLabel}>
                    Other Income
                    <input
                      type="number"
                      step="0.01"
                      value={otherIn}
                      onChange={e => setOtherIn(e.target.value)}
                      disabled={isMonthLocked}
                      className={styles.fieldInput}
                    />
                  </label>
                  <label className={styles.fieldLabel}>
                    Other Deductions
                    <input
                      type="number"
                      step="0.01"
                      value={otherEx}
                      onChange={e => setOtherEx(e.target.value)}
                      disabled={isMonthLocked}
                      className={styles.fieldInput}
                    />
                  </label>
                </div>
              </div>
            )}

            <label className={styles.fieldLabel}>
              Remarks
              <input
                type="text"
                value={remarks}
                onChange={e => setRemarks(e.target.value)}
                disabled={isMonthLocked}
                placeholder="Optional remarks..."
                className={styles.fieldInput}
              />
            </label>

            <div className={styles.nettStrip}>
              <strong>NETT</strong>
              <span className={styles.nettValue}>{inr(liveNett)}</span>
            </div>

            {!isMonthLocked && (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className={styles.primaryBtn} disabled={isPending}>
                  {isPending ? 'Saving...' : 'Save Side 3'}
                </button>
              </div>
            )}
          </form>
          )}
        </section>
      </div>
    </div>
  );
}
