'use client';

import { useState, useMemo, type ReactNode } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { DiscountItemsSummary } from '@/components/bookings/discount-breakdown-box';
import {
  AUTHORITY_TIER_META,
  CLAIM_PROOF_STATUS_META,
  computeInvoiceAmounts,
  evaluateDealAgainstMatrix,
  INVOICE_TREATMENT_META,
  normalizeDiscountItems,
  normalizeInvoiceTreatment,
  sumDiscountItems,
  type DiscountInvoiceTreatment,
  type SmAuthorityTier,
  type SmClaimProofStatus,
  type SmMonthlyMatrixRow,
} from '@/modules/bookings/discounts';
import styles from './sm-discount-split-control.module.css';

function round2(v: number): number {
  return Math.round(Math.max(0, v) * 100) / 100;
}

function inr(v: number): string {
  return `Rs. ${Math.round(v).toLocaleString('en-IN')}`;
}

export interface SmApprovePayload {
  approvedDiscount: number;
  tkmShare: number;
  nipponShare: number;
  invoiceTreatment: DiscountInvoiceTreatment;
  invoiceDeduction: number;
  existingCustomer: boolean;
  remarks: string;
  matrixId: string | null;
  authorityTier: SmAuthorityTier;
  thresholdLimit: number;
  dealerSchemeShare: number;
  kittyDelta: number;
  subventionShare: number;
  claimProofStatus: SmClaimProofStatus;
}

export function SmDiscountSplitControl({
  discountItemsRaw,
  soTypedDiscount,
  matchedMatrix,
  initialApprovedDiscount,
  initialTkmShare,
  initialNipponShare,
  initialAuthorityTier,
  initialKittyDelta,
  initialClaimProofStatus,
  initialInvoiceTreatment,
  initialInvoiceDeduction,
  initialExistingCustomer,
  initialRemarks,
  isVerified,
  verifierName,
  verifiedAt,
  isPending,
  onApprove,
  secondaryActionSlot,
}: {
  discountItemsRaw: unknown;
  soTypedDiscount: number;
  matchedMatrix?: SmMonthlyMatrixRow | null;
  initialApprovedDiscount?: number | null;
  initialTkmShare?: number | null;
  initialNipponShare?: number | null;
  initialAuthorityTier?: string | null;
  initialKittyDelta?: number | null;
  initialClaimProofStatus?: string | null;
  initialInvoiceTreatment?: string | null;
  initialInvoiceDeduction?: number | null;
  initialExistingCustomer: boolean;
  initialRemarks?: string | null;
  isVerified: boolean;
  verifierName?: string | null;
  verifiedAt?: string | null;
  isPending: boolean;
  onApprove: (payload: SmApprovePayload) => void;
  secondaryActionSlot?: ReactNode;
}) {
  const normalizedItems = useMemo(
    () => normalizeDiscountItems(discountItemsRaw, soTypedDiscount),
    [discountItemsRaw, soTypedDiscount],
  );
  const itemsTotal = useMemo(() => sumDiscountItems(normalizedItems), [normalizedItems]);
  const baseTotal = round2(
    initialApprovedDiscount !== undefined && initialApprovedDiscount !== null && isVerified
      ? Number(initialApprovedDiscount)
      : itemsTotal > 0
      ? itemsTotal
      : Number(soTypedDiscount) || 0,
  );
  const initialEval = useMemo(
    () =>
      evaluateDealAgainstMatrix({
        items: normalizedItems,
        totalDiscount: baseTotal,
        matrix: matchedMatrix || null,
      }),
    [normalizedItems, baseTotal, matchedMatrix],
  );

  const [totalStr, setTotalStr] = useState<string>(() => (baseTotal > 0 ? String(baseTotal) : '0'));
  const [tkmStr, setTkmStr] = useState<string>(() => {
    if (isVerified && initialTkmShare !== undefined && initialTkmShare !== null) {
      return String(round2(Math.min(baseTotal, Number(initialTkmShare))));
    }
    if (initialTkmShare !== undefined && initialTkmShare !== null && Number(initialTkmShare) > 0) {
      return String(round2(Math.min(baseTotal, Number(initialTkmShare))));
    }
    return String(round2(Math.min(baseTotal, initialEval.tkmShare)));
  });
  const [nipponStr, setNipponStr] = useState<string>(() => {
    if (isVerified && initialNipponShare !== undefined && initialNipponShare !== null) {
      return String(round2(Number(initialNipponShare)));
    }
    if (initialTkmShare !== undefined && initialTkmShare !== null && Number(initialTkmShare) > 0) {
      return String(round2(Math.max(0, baseTotal - round2(Number(initialTkmShare)))));
    }
    return String(round2(initialEval.nipponShare));
  });
  const [treatment, setTreatment] = useState<DiscountInvoiceTreatment>(() =>
    normalizeInvoiceTreatment(initialInvoiceTreatment),
  );
  const [partialDedStr, setPartialDedStr] = useState<string>(() => {
    if (
      initialInvoiceDeduction !== undefined &&
      initialInvoiceDeduction !== null &&
      Number(initialInvoiceDeduction) > 0 &&
      Number(initialInvoiceDeduction) < baseTotal
    ) {
      return String(round2(Number(initialInvoiceDeduction)));
    }
    return baseTotal > 1 ? String(Math.round(baseTotal / 2)) : '';
  });
  const [existingCustomer, setExistingCustomer] = useState(initialExistingCustomer);
  const [remarks, setRemarks] = useState(initialRemarks || '');

  const totalNum = round2(Number(totalStr) || 0);
  const tkmNum = round2(Number(tkmStr) || 0);
  const nipponNum = round2(Number(nipponStr) || 0);
  const partialNum = round2(Number(partialDedStr) || 0);

  const splitValid = Math.abs((tkmNum + nipponNum) - totalNum) <= 0.01;
  const partialValid =
    treatment !== 'partial' || (totalNum > 0 && partialNum > 0 && partialNum < totalNum);

  const matrixEval = useMemo(
    () =>
      evaluateDealAgainstMatrix({
        items: normalizedItems,
        totalDiscount: totalNum,
        matrix: matchedMatrix || null,
      }),
    [normalizedItems, totalNum, matchedMatrix],
  );

  const { invoiceDeduction, offInvoice } = useMemo(
    () => computeInvoiceAmounts(totalNum, treatment, partialNum),
    [totalNum, treatment, partialNum],
  );

  function handleTotalChange(raw: string) {
    setTotalStr(raw);
    const nextTotal = round2(Number(raw) || 0);
    const clampedTkm = round2(Math.min(tkmNum, nextTotal));
    setTkmStr(String(clampedTkm));
    setNipponStr(String(round2(nextTotal - clampedTkm)));
  }

  function handleTkmChange(raw: string) {
    setTkmStr(raw);
    const nextTkm = round2(Number(raw) || 0);
    if (nextTkm <= totalNum) {
      setNipponStr(String(round2(totalNum - nextTkm)));
    } else {
      setTotalStr(String(nextTkm));
      setNipponStr('0');
    }
  }

  function handleNipponChange(raw: string) {
    setNipponStr(raw);
    const nextNippon = round2(Number(raw) || 0);
    if (nextNippon <= totalNum) {
      setTkmStr(String(round2(totalNum - nextNippon)));
    } else {
      setTotalStr(String(nextNippon));
      setTkmStr('0');
    }
  }

  if (isVerified) {
    const savedTotal = round2(Number(initialApprovedDiscount ?? baseTotal));
    const savedTkm = round2(Number(initialTkmShare ?? 0));
    const savedNippon = round2(Number(initialNipponShare ?? savedTotal));
    const savedTreat = normalizeInvoiceTreatment(initialInvoiceTreatment);
    const savedInv = computeInvoiceAmounts(savedTotal, savedTreat, Number(initialInvoiceDeduction ?? 0));
    const savedTier = initialAuthorityTier ? AUTHORITY_TIER_META[initialAuthorityTier as SmAuthorityTier] : null;
    const savedKitty = initialKittyDelta !== undefined && initialKittyDelta !== null ? Number(initialKittyDelta) : null;
    const savedProof = initialClaimProofStatus ? CLAIM_PROOF_STATUS_META[initialClaimProofStatus as SmClaimProofStatus] : null;
    return (
      <div className={styles.panel}>
        <div className={styles.schemeStrip}>
          <div>
            <span className={styles.schemeLabel}>Discount Schemes</span>
            <DiscountItemsSummary items={normalizedItems} fallbackTotal={savedTotal} />
          </div>
          {secondaryActionSlot}
        </div>
        <div className={styles.verifiedSummaryBanner}>
          <div>
            <strong>Approved {inr(savedTotal)}</strong>
            {' · '}
            <span>TKM Bearership: {inr(savedTkm)}</span>
            {' · '}
            <span>Nippon Share: {inr(savedNippon)}</span>
            {savedTier && (
              <>
                {' · '}
                <span>{savedTier.label}</span>
              </>
            )}
            {savedKitty !== null && savedKitty !== 0 && (
              <>
                {' · '}
                <span style={{ color: savedKitty > 0 ? '#15803d' : '#b91c1c', fontWeight: 700 }}>
                  {savedKitty > 0 ? `+${inr(savedKitty)} to KITTY` : `-${inr(Math.abs(savedKitty))} KITTY Draw`}
                </span>
              </>
            )}
            {savedProof && savedProof.tone !== 'gray' && (
              <>
                {' · '}
                <span>{savedProof.label}</span>
              </>
            )}
            {' · '}
            <span>
              Invoice: {INVOICE_TREATMENT_META[savedTreat].shortLabel} ({inr(savedInv.invoiceDeduction)} on invoice / {inr(savedInv.offInvoice)} off-invoice)
            </span>
          </div>
          <span>
            Verified by {verifierName || 'Sales Manager'}
            {verifiedAt ? ` · ${new Date(verifiedAt).toLocaleDateString('en-IN')}` : ''}
          </span>
        </div>
      </div>
    );
  }

  const tierMeta = AUTHORITY_TIER_META[matrixEval.authorityTier];

  return (
    <div className={styles.panel}>
      {/* Scheme breakdown entered by SO & verified by TL */}
      <div className={styles.schemeStrip}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className={styles.schemeLabel}>SO / TL Discount Schemes</span>
          <DiscountItemsSummary items={normalizedItems} fallbackTotal={soTypedDiscount} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => {
              setTkmStr(String(matrixEval.tkmShare));
              setNipponStr(String(matrixEval.nipponShare));
            }}
            style={{
              height: 28,
              padding: '0 10px',
              borderRadius: 6,
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: '#0f172a',
              fontSize: 11.5,
              fontWeight: 650,
              cursor: 'pointer',
            }}
          >
            Auto-Split ({matchedMatrix ? `${matchedMatrix.model}` : '50/50 Rules'})
          </button>
          {secondaryActionSlot}
        </div>
      </div>

      {/* SM Hierarchy Threshold, KITTY P&L & Proof Strip */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
          padding: '8px 12px',
          borderRadius: 8,
          background: '#f8fafc',
          border: '1px solid #e2e8f0',
          fontSize: 11.5,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span
            style={{
              padding: '2px 8px',
              borderRadius: 999,
              fontWeight: 700,
              background:
                tierMeta.tone === 'green'
                  ? '#dcfce7'
                  : tierMeta.tone === 'blue'
                  ? '#dbeafe'
                  : tierMeta.tone === 'amber'
                  ? '#fef3c7'
                  : '#fee2e2',
              color:
                tierMeta.tone === 'green'
                  ? '#166534'
                  : tierMeta.tone === 'blue'
                  ? '#1e40af'
                  : tierMeta.tone === 'amber'
                  ? '#92400e'
                  : '#991b1b',
            }}
          >
            {tierMeta.label}
          </span>
          <span style={{ color: '#475569' }}>
            {matchedMatrix
              ? `SO ≤ ${inr(matchedMatrix.so_limit)} · TL ≤ ${inr(matchedMatrix.tl_limit)} · SM ≤ ${inr(matchedMatrix.sm_limit)}`
              : 'Default limits: SO ₹10k · TL ₹20k · SM ₹30k (set per Model/Suffix in Schemes & KITTY tab)'}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {matchedMatrix && (
            <span
              style={{
                padding: '2px 8px',
                borderRadius: 999,
                fontWeight: 700,
                background: matrixEval.kittyDelta >= 0 ? '#dcfce7' : '#fee2e2',
                color: matrixEval.kittyDelta >= 0 ? '#166534' : '#991b1b',
              }}
            >
              {matrixEval.kittyDelta >= 0
                ? `+${inr(matrixEval.kittyDelta)} Added to KITTY${matrixEval.kittyGiven > 0 ? ` (${inr(matrixEval.kittyGiven)} KITTY used)` : ''}`
                : `-${inr(Math.abs(matrixEval.kittyDelta))} Drawn from KITTY (${inr(matrixEval.kittyGiven)} used)`}
            </span>
          )}
          <span
            style={{
              padding: '2px 8px',
              borderRadius: 999,
              fontWeight: 700,
              background: matrixEval.requiredProofs.length > 0 ? '#fef3c7' : '#f1f5f9',
              color: matrixEval.requiredProofs.length > 0 ? '#92400e' : '#475569',
            }}
          >
            {matrixEval.requiredProofs.length > 0
              ? `Proof Needed: ${matrixEval.requiredProofs.join(', ')}`
              : 'Claim Proof: Not Needed'}
          </span>
        </div>
      </div>

      {/* Bearership Split: Approved Total = TKM Share + Nippon Share */}
      <div className={styles.splitGrid}>
        <label className={styles.fieldCol}>
          <span className={styles.fieldHead}>
            <span>Approve Discount</span>
          </span>
          <div className={styles.inputBox}>
            <span className={styles.inputPrefix}>Rs.</span>
            <input
              type="number"
              min={0}
              step="100"
              aria-label="Total Approved Discount (Rs.)"
              className={styles.numInput}
              value={totalStr}
              onChange={(e) => handleTotalChange(e.target.value)}
            />
          </div>
        </label>

        <label className={styles.fieldCol}>
          <span className={styles.fieldHead}>
            <span>TKM Share</span>
            <span className={styles.tagTkm}>OEM</span>
          </span>
          <div className={styles.inputBox}>
            <span className={styles.inputPrefix}>Rs.</span>
            <input
              type="number"
              min={0}
              step="100"
              aria-label="TKM Share (Rs.)"
              className={styles.numInput}
              value={tkmStr}
              onChange={(e) => handleTkmChange(e.target.value)}
            />
          </div>
        </label>

        <label className={styles.fieldCol}>
          <span className={styles.fieldHead}>
            <span>Nippon Share</span>
            <span className={styles.tagNippon}>Dealer</span>
          </span>
          <div className={styles.inputBox}>
            <span className={styles.inputPrefix}>Rs.</span>
            <input
              type="number"
              min={0}
              step="100"
              aria-label="Nippon Dealer Share (Rs.)"
              className={styles.numInput}
              value={nipponStr}
              onChange={(e) => handleNipponChange(e.target.value)}
            />
          </div>
        </label>

        <label className={styles.fieldCol}>
          <span className={styles.fieldHead}>
            <span>SM Comment (Optional)</span>
          </span>
          <div className={styles.inputBox}>
            <input
              type="text"
              aria-label="SM Comment"
              className={styles.textInput}
              placeholder="Reason or TKM scheme ref..."
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />
          </div>
        </label>
      </div>

      {/* Invoice Treatment Selector */}
      <div className={styles.treatmentBar}>
        <div className={styles.treatmentGroup}>
          <span className={styles.fieldHead}>Invoice Application</span>
          <div className={styles.segmentedRow} role="radiogroup" aria-label="Invoice Treatment">
            {(['full', 'partial', 'none'] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                role="radio"
                aria-checked={treatment === opt}
                className={`${styles.segBtn} ${treatment === opt ? styles.segBtnActive : ''}`}
                onClick={() => setTreatment(opt)}
              >
                {opt === 'full'
                  ? 'Deduct on Invoice'
                  : opt === 'partial'
                  ? 'Partial Reduction'
                  : 'Not Shown on Invoice'}
              </button>
            ))}
          </div>
        </div>

        <AnimatePresence initial={false}>
          {treatment === 'partial' && (
            <motion.label
              key="partial-ded-input"
              initial={{ opacity: 0, width: 0 }}
              animate={{ opacity: 1, width: 175 }}
              exit={{ opacity: 0, width: 0 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className={styles.fieldCol}
              style={{ overflow: 'hidden' }}
            >
              <span className={styles.fieldHead}>Reduce on Invoice (Rs.)</span>
              <div className={styles.inputBox}>
                <span className={styles.inputPrefix}>Rs.</span>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, totalNum - 1)}
                  step="100"
                  aria-label="Partial invoice deduction amount"
                  className={styles.numInput}
                  value={partialDedStr}
                  onChange={(e) => setPartialDedStr(e.target.value)}
                />
              </div>
            </motion.label>
          )}
        </AnimatePresence>

        <div className={styles.treatmentSummary}>
          <span className={`${styles.invMetricPill} ${styles.invMetricDeduct}`}>
            On Invoice: -{inr(invoiceDeduction)}
          </span>
          {offInvoice > 0 && (
            <span className={`${styles.invMetricPill} ${styles.invMetricOff}`}>
              Off-Invoice: {inr(offInvoice)}
            </span>
          )}
        </div>
      </div>

      {(!splitValid || !partialValid) && (
        <div className={styles.errorNote}>
          {!splitValid
            ? `Split mismatch: TKM (${inr(tkmNum)}) + Nippon (${inr(nipponNum)}) must equal Total (${inr(totalNum)}).`
            : `Enter an invoice reduction strictly between Rs. 1 and ${inr(Math.max(0, totalNum - 1))}.`}
        </div>
      )}

      <div className={styles.actionFooter}>
        <label className={styles.checkToggle}>
          <input
            type="checkbox"
            checked={existingCustomer}
            onChange={(e) => setExistingCustomer(e.target.checked)}
          />
          Existing Toyota Customer (Loyalty verified)
        </label>

        <div className={styles.btnRow}>
          <button
            type="button"
            className={styles.approveBtn}
            disabled={isPending || !splitValid || !partialValid}
            onClick={() =>
              onApprove({
                approvedDiscount: totalNum,
                tkmShare: tkmNum,
                nipponShare: nipponNum,
                invoiceTreatment: treatment,
                invoiceDeduction,
                existingCustomer,
                remarks,
                matrixId: matchedMatrix?.id || null,
                authorityTier: matrixEval.authorityTier,
                thresholdLimit: matrixEval.thresholdLimit,
                dealerSchemeShare: Math.min(nipponNum, matrixEval.dealerSchemeShare),
                kittyDelta: matrixEval.kittyDelta,
                subventionShare: Math.min(nipponNum, matrixEval.subventionShare),
                claimProofStatus: matrixEval.claimProofStatus,
              })
            }
          >
            {isPending ? 'Approving...' : 'Approve Discount & Send to BO ✓'}
          </button>
        </div>
      </div>
    </div>
  );
}
