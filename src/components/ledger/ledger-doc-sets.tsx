'use client';

import { useState } from 'react';
import { InlineDocumentSheet } from '@/components/inline-document-sheet';
import { ObfDocumentSheet } from '@/components/bookings/obf-preview-modal';
import { bookingData } from '@/modules/bookings/fields';
import { getDefaultForm20Data } from '@/modules/back-office/form20-types';
import {
  FORM20_OVERLAY_SPECS,
  form20AreaPosStyle,
  form20FieldPosStyle,
} from '@/modules/back-office/form20-layout';
import {
  EXTRA_FORM_DEFS,
  getDefaultExtraFormValues,
  resolveExtraFormOverlayText,
} from '@/modules/back-office/extra-forms';
import type { CustomerFileLedgerProps, LedgerScope, ResolvedLedgerView } from './ledger-types';
import { formatLedgerInr, formatLedgerFullDate } from './ledger-types';
import styles from './customer-file-ledger.module.css';

type SetKey = 'set1' | 'set2' | 'set3' | 'set4';

function ReceiptVoucherSheet({
  customerName,
  receiptNo,
  dateStr,
  amount,
  method,
  modelName,
}: {
  customerName: string;
  receiptNo: string;
  dateStr: string;
  amount: string;
  method: string;
  modelName: string;
}) {
  return (
    <div
      style={{
        border: '1px solid #94a3b8',
        background: '#ffffff',
        padding: '18px 20px',
        fontFamily: 'Helvetica Neue, Arial, sans-serif',
        color: '#0f172a',
        fontSize: 11,
      }}
    >
      <div style={{ textAlign: 'center', fontWeight: 800, fontSize: 12, lineHeight: 1.35 }}>
        NIPPON MOTOR CORPORATION PVT. LTD.<br />
        XIX/9C, NIPPON TOYOTA, KALAMASSERY - 683104
      </div>
      <div style={{ textAlign: 'center', fontWeight: 700, margin: '8px 0 10px', textDecoration: 'underline' }}>
        Receipt Voucher
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
        <span><strong>No. :</strong> {receiptNo || 'VRA/REC'}</span>
        <span><strong>Dated :</strong> {dateStr || '—'}</span>
      </div>
      <div style={{ borderTop: '1px solid #334155', borderBottom: '1px solid #334155', padding: '8px 0', display: 'flex', justifyContent: 'space-between' }}>
        <div>
          <div style={{ fontWeight: 700, textTransform: 'uppercase' }}>{customerName || 'Customer Account'}</div>
          <div style={{ color: '#475569', marginTop: 4 }}>
            Through {method || 'FT'} · {modelName || 'Toyota Vehicle'}
          </div>
        </div>
        <div style={{ fontWeight: 800, fontSize: 12 }}>₹ {amount || '—'}</div>
      </div>
    </div>
  );
}

export function LedgerDocSets({
  props,
  vm,
  scope,
}: {
  props: CustomerFileLedgerProps;
  vm: ResolvedLedgerView;
  scope?: LedgerScope;
}) {
  const allowedSets = scope?.allowedSets || ['set1', 'set2', 'set3', 'set4'];
  const [activeSet, setActiveSet] = useState<SetKey>(allowedSets[0] || 'set1');
  const currentSet = allowedSets.includes(activeSet) ? activeSet : allowedSets[0] || 'set1';
  const showObf = scope ? scope.set1IncludeObf : true;
  const showReceipts = scope ? scope.set1IncludeReceipts : true;
  const set4Kinds = scope?.set4Kinds || ['insurance_policy', 'vehicle_invoice', 'road_tax_receipt'];
  const parsedBooking = bookingData(props.booking.data);
  const resolvedBranchName = props.branchName ?? props.booking.branches?.name ?? null;

  const hasSavedForm20 = Boolean(props.savedForm20 && Object.keys(props.savedForm20).length > 0);
  const resolvedForm20 = hasSavedForm20
    ? getDefaultForm20Data(
        parsedBooking,
        props.submission?.allocation_ref,
        resolvedBranchName,
        props.savedForm20
      )
    : null;

  const resolvedExtraForms = (['form21', 'form22', 'form34'] as const).flatMap(formKey => {
    const saved = props.savedFormsData?.[formKey];
    if (!saved || Object.keys(saved).length === 0) return [];
    return [{
      def: EXTRA_FORM_DEFS[formKey],
      values: getDefaultExtraFormValues(
        formKey,
        parsedBooking,
        props.submission?.allocation_ref,
        resolvedBranchName,
        props.savedForm20,
        props.savedFormsData
      ),
    }];
  });

  const set1Count = (showObf ? 1 : 0) + (showReceipts ? vm.allPayments.length : 0);
  const set2Count = (props.aadhaarDoc ? 1 : 0) + (props.panDoc ? 1 : 0);
  const set3Count =
    (resolvedForm20 || props.form20Doc ? 1 : 0) +
    (resolvedExtraForms.some(x => x.def.key === 'form21') || props.form21Doc ? 1 : 0) +
    (resolvedExtraForms.some(x => x.def.key === 'form22') || props.form22Doc ? 1 : 0) +
    (resolvedExtraForms.some(x => x.def.key === 'form34') || props.form34Doc ? 1 : 0);
  const set4Count =
    (set4Kinds.includes('insurance_policy') && props.insurancePolicyDoc ? 1 : 0) +
    (set4Kinds.includes('vehicle_invoice') && props.vehicleInvoiceDoc ? 1 : 0) +
    (set4Kinds.includes('road_tax_receipt') && props.roadTaxDoc ? 1 : 0);

  return (
    <div className={styles.setsBinderWrap}>
      <div className={styles.setsSpineStrip} aria-hidden="true">
        <span className={styles.punchHole} />
        <div className={styles.plasticClipVertical} />
        <span className={styles.punchHole} />
      </div>

      <div className={styles.setsMain}>
        <div className={styles.setsTabRow} role="tablist" aria-label="Bound Document Sets">
          {allowedSets.includes('set1') && (
            <button
              type="button"
              role="tab"
              aria-selected={currentSet === 'set1'}
              className={`${styles.setDividerTab} ${currentSet === 'set1' ? styles.setDividerTabActive : ''}`}
              onClick={() => setActiveSet('set1')}
            >
              <span className={styles.setDividerTitle}>
                {showObf && showReceipts ? 'Set 1 · Booking & Payments' : showObf ? 'Set 1 · Order Booking Form' : 'Set 1 · Payment Receipts'}
              </span>
              <span className={styles.setDividerCount}>{set1Count} sheet(s)</span>
            </button>
          )}

          {allowedSets.includes('set2') && (
            <button
              type="button"
              role="tab"
              aria-selected={currentSet === 'set2'}
              className={`${styles.setDividerTab} ${currentSet === 'set2' ? styles.setDividerTabActive : ''}`}
              onClick={() => setActiveSet('set2')}
            >
              <span className={styles.setDividerTitle}>Set 2 · KYC &amp; Proofs</span>
              <span className={styles.setDividerCount}>{set2Count}/2 uploaded</span>
            </button>
          )}

          {allowedSets.includes('set3') && (
            <button
              type="button"
              role="tab"
              aria-selected={currentSet === 'set3'}
              className={`${styles.setDividerTab} ${currentSet === 'set3' ? styles.setDividerTabActive : ''}`}
              onClick={() => setActiveSet('set3')}
            >
              <span className={styles.setDividerTitle}>Set 3 · RTO &amp; Forms</span>
              <span className={styles.setDividerCount}>{set3Count} form(s)</span>
            </button>
          )}

          {allowedSets.includes('set4') && (
            <button
              type="button"
              role="tab"
              aria-selected={currentSet === 'set4'}
              className={`${styles.setDividerTab} ${currentSet === 'set4' ? styles.setDividerTabActive : ''}`}
              onClick={() => setActiveSet('set4')}
            >
              <span className={styles.setDividerTitle}>
                {set4Kinds.length === 1 && set4Kinds[0] === 'insurance_policy' ? 'Set 4 · Policy Copy' : 'Set 4 · Insurance, Tax & Gate'}
              </span>
              <span className={styles.setDividerCount}>{set4Count} doc(s)</span>
            </button>
          )}
        </div>

        <div className={styles.setsSheetList}>
          {currentSet === 'set1' && allowedSets.includes('set1') && (
            <>
              {showObf && (
                <div className={styles.setItemCard}>
                  <div className={styles.setItemCaption}>
                    <span>Order Booking Form (OBF)</span>
                    <span className={`${styles.setItemStatusPill} ${styles.setItemStatusReady}`}>Bound</span>
                  </div>
                  <ObfDocumentSheet
                    booking={props.booking}
                    advancePayment={props.advancePayment}
                    submission={props.submission}
                    compact
                  />
                </div>
              )}

              {showReceipts &&
                vm.allPayments.map((pay, idx) => (
                  <div key={pay.id || `pay-${idx}`} className={styles.setItemCard}>
                    <div className={styles.setItemCaption}>
                      <span>Receipt Voucher #{idx + 1}</span>
                      <span className={`${styles.setItemStatusPill} ${styles.setItemStatusReady}`}>
                        {pay.status === 'verified' ? 'Verified' : pay.status || 'Recorded'}
                      </span>
                    </div>
                    <ReceiptVoucherSheet
                      customerName={vm.parsed.customer_name || ''}
                      receiptNo={pay.receipt_no || pay.reference_no || ''}
                      dateStr={formatLedgerFullDate(pay.created_at)}
                      amount={formatLedgerInr(pay.amount)}
                      method={(pay.payment_method || '').toUpperCase()}
                      modelName={[vm.parsed.model, vm.parsed.suffix_1].filter(Boolean).join(' ')}
                    />
                  </div>
                ))}
            </>
          )}

          {currentSet === 'set2' && allowedSets.includes('set2') && (
            <>
              <div className={styles.setItemCard}>
                <div className={styles.setItemCaption}>
                  <span>Aadhaar Card</span>
                  <span
                    className={`${styles.setItemStatusPill} ${
                      props.aadhaarDoc ? styles.setItemStatusReady : styles.setItemStatusMissing
                    }`}
                  >
                    {props.aadhaarDoc ? 'Attached' : 'Pending'}
                  </span>
                </div>
                {props.aadhaarDoc ? (
                  <InlineDocumentSheet documentId={props.aadhaarDoc.id} title="Aadhaar Card" />
                ) : (
                  <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: '#64748b' }}>
                    Aadhaar scan not attached yet.
                  </div>
                )}
              </div>

              <div className={styles.setItemCard}>
                <div className={styles.setItemCaption}>
                  <span>PAN Card</span>
                  <span
                    className={`${styles.setItemStatusPill} ${
                      props.panDoc ? styles.setItemStatusReady : styles.setItemStatusMissing
                    }`}
                  >
                    {props.panDoc ? 'Attached' : 'Pending'}
                  </span>
                </div>
                {props.panDoc ? (
                  <InlineDocumentSheet documentId={props.panDoc.id} title="PAN Card" />
                ) : (
                  <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: '#64748b' }}>
                    PAN card scan not attached yet.
                  </div>
                )}
              </div>
            </>
          )}

          {currentSet === 'set3' && allowedSets.includes('set3') && (
            <>
              {resolvedForm20 &&
                ([1, 2, 3, 4] as const).map(pageNum => {
                  const pageFields = FORM20_OVERLAY_SPECS.filter(f => f.page === pageNum);
                  return (
                    <div key={`set3-f20-${pageNum}`} className={styles.setItemCard}>
                      <div className={styles.setItemCaption}>
                        <span>Form 20 (Page {pageNum} of 4)</span>
                        <span className={`${styles.setItemStatusPill} ${styles.setItemStatusReady}`}>Filled</span>
                      </div>
                      <div className={styles.mappedA4Preview}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/templates/form20-page-${pageNum}.png`}
                          alt={`Form 20 Page ${pageNum}`}
                          className={styles.mappedA4Img}
                        />
                        {pageFields.map(field => {
                          const text = field.getValue(resolvedForm20);
                          if (!text) return null;
                          const pos =
                            field.mode === 'area'
                              ? form20AreaPosStyle(
                                  field.x,
                                  field.y,
                                  field.w,
                                  field.h ?? 36,
                                  resolvedForm20.field_offsets?.[field.id]
                                )
                              : form20FieldPosStyle(
                                  field.x,
                                  field.y,
                                  field.w,
                                  resolvedForm20.field_offsets?.[field.id]
                                );
                          return (
                            <div key={field.id} className={styles.mappedA4Field} style={pos}>
                              <span className={styles.mappedA4Value}>{text}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

              {props.form20Doc && (
                <div className={styles.setItemCard}>
                  <div className={styles.setItemCaption}>
                    <span>Signed Form 20 Scan (v{props.form20Doc.version || 1})</span>
                    <span className={`${styles.setItemStatusPill} ${styles.setItemStatusReady}`}>Signed</span>
                  </div>
                  <InlineDocumentSheet documentId={props.form20Doc.id} title="Signed Form 20" />
                </div>
              )}

              {resolvedExtraForms.map(({ def, values }) => {
                const pages = Array.from({ length: def.pageCount }, (_, i) => i + 1);
                return pages.map(pageNum => {
                  const overlays = def.overlays.filter(o => o.page === pageNum);
                  return (
                    <div key={`set3-${def.key}-${pageNum}`} className={styles.setItemCard}>
                      <div className={styles.setItemCaption}>
                        <span>{def.code}{def.pageCount > 1 ? ` (Page ${pageNum} of ${def.pageCount})` : ''}</span>
                        <span className={`${styles.setItemStatusPill} ${styles.setItemStatusReady}`}>Saved</span>
                      </div>
                      <div className={styles.mappedA4Preview}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/templates/${def.pageImagePrefix}-${pageNum}.png`}
                          alt={`${def.code} Page ${pageNum}`}
                          className={styles.mappedA4Img}
                        />
                        {overlays.map(spec => {
                          const text = resolveExtraFormOverlayText(def.key, values, spec.id);
                          if (!text) return null;
                          const pos = form20FieldPosStyle(spec.x, spec.y, spec.w, values.field_offsets?.[spec.id]);
                          return (
                            <div key={spec.id} className={styles.mappedA4Field} style={pos}>
                              <span className={styles.mappedA4Value}>{text}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                });
              })}

              {props.form21Doc && (
                <div className={styles.setItemCard}>
                  <div className={styles.setItemCaption}>
                    <span>Signed Form 21 Scan</span>
                    <span className={`${styles.setItemStatusPill} ${styles.setItemStatusReady}`}>Signed</span>
                  </div>
                  <InlineDocumentSheet documentId={props.form21Doc.id} title="Signed Form 21" />
                </div>
              )}
              {props.form22Doc && (
                <div className={styles.setItemCard}>
                  <div className={styles.setItemCaption}>
                    <span>Signed Form 22 Scan</span>
                    <span className={`${styles.setItemStatusPill} ${styles.setItemStatusReady}`}>Signed</span>
                  </div>
                  <InlineDocumentSheet documentId={props.form22Doc.id} title="Signed Form 22" />
                </div>
              )}
              {props.form34Doc && (
                <div className={styles.setItemCard}>
                  <div className={styles.setItemCaption}>
                    <span>Signed Form 34 Scan</span>
                    <span className={`${styles.setItemStatusPill} ${styles.setItemStatusReady}`}>Signed</span>
                  </div>
                  <InlineDocumentSheet documentId={props.form34Doc.id} title="Signed Form 34" />
                </div>
              )}

              {set3Count === 0 && (
                <div className={styles.setItemCard} style={{ textAlign: 'center', color: '#64748b', fontSize: 12, padding: 24 }}>
                  No RTO / statutory forms saved or uploaded yet.
                </div>
              )}
            </>
          )}

          {currentSet === 'set4' && allowedSets.includes('set4') && (
            <>
              {set4Kinds.includes('insurance_policy') && props.insurancePolicyDoc && (
                <div className={styles.setItemCard}>
                  <div className={styles.setItemCaption}>
                    <span>Motor Insurance Policy</span>
                    <span className={`${styles.setItemStatusPill} ${styles.setItemStatusReady}`}>Issued</span>
                  </div>
                  <InlineDocumentSheet documentId={props.insurancePolicyDoc.id} title="Insurance Policy" />
                </div>
              )}
              {set4Kinds.includes('vehicle_invoice') && props.vehicleInvoiceDoc && (
                <div className={styles.setItemCard}>
                  <div className={styles.setItemCaption}>
                    <span>Commercial Vehicle Tax Invoice</span>
                    <span className={`${styles.setItemStatusPill} ${styles.setItemStatusReady}`}>Invoiced</span>
                  </div>
                  <InlineDocumentSheet documentId={props.vehicleInvoiceDoc.id} title="Vehicle Tax Invoice" />
                </div>
              )}
              {set4Kinds.includes('road_tax_receipt') && props.roadTaxDoc && (
                <div className={styles.setItemCard}>
                  <div className={styles.setItemCaption}>
                    <span>Kerala Road Tax Receipt</span>
                    <span className={`${styles.setItemStatusPill} ${styles.setItemStatusReady}`}>Paid</span>
                  </div>
                  <InlineDocumentSheet documentId={props.roadTaxDoc.id} title="Road Tax Receipt" />
                </div>
              )}
              {set4Count === 0 && (
                <div className={styles.setItemCard} style={{ textAlign: 'center', color: '#64748b', fontSize: 12, padding: 24 }}>
                  Insurance policy, vehicle invoice, and road tax documents will appear here once issued.
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
