'use client';

import { useState, useMemo, type ReactNode } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { DiscountItemsSummary } from '@/components/bookings/discount-breakdown-box';
import {
  computeInvoiceAmounts,
  INVOICE_TREATMENT_META,
  normalizeDiscountItems,
  normalizeInvoiceTreatment,
  sumDiscountItems,
  type DiscountInvoiceTreatment,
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
}

export function SmDiscountSplitControl({
  discountItemsRaw,
  soTypedDiscount,
  initialApprovedDiscount,
  initialTkmShare,
  initialNipponShare,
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
  initialApprovedDiscount?: number | null;
  initialTkmShare?: number | null;
  initialNipponShare?: number | null;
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

  const [totalStr, setTotalStr] = useState<string>(() => (baseTotal > 0 ? String(baseTotal) : '0'));
  const [tkmStr, setTkmStr] = useState<string>(() => {
    const t = initialTkmShare !== undefined && initialTkmShare !== null ? Number(initialTkmShare) : 0;
    return String(round2(Math.min(baseTotal, t)));
  });
  const [nipponStr, setNipponStr] = useState<string>(() => {
    if (initialNipponShare !== undefined && initialNipponShare !== null && isVerified) {
      return String(round2(Number(initialNipponShare)));
    }
    const t = initialTkmShare !== undefined && initialTkmShare !== null ? Number(initialTkmShare) : 0;
    return String(round2(Math.max(0, baseTotal - round2(t))));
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

  return (
    <div className={styles.panel}>
      {/* Scheme breakdown entered by SO & verified by TL */}
      <div className={styles.schemeStrip}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className={styles.schemeLabel}>SO / TL Discount Schemes</span>
          <DiscountItemsSummary items={normalizedItems} fallbackTotal={soTypedDiscount} />
        </div>
        {secondaryActionSlot}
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
