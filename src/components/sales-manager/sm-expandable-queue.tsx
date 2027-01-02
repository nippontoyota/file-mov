'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { verifyDiscountSM } from '@/modules/sales-manager/actions';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { EXTRA_KYC_KIND_SET, kycKindLabel } from '@/modules/bookings/kyc';
import { RegistrationFlowModal } from '@/components/bookings/registration-flow-modal';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { RegistrationTypePill } from '@/components/workspace/registration-type-pill';
import {
  SmDiscountSplitControl,
  type SmApprovePayload,
} from '@/components/sales-manager/sm-discount-split-control';
import {
  buildDefaultStage1,
  buildDefaultStage2,
  type RegistrationStage1Data,
  type RegistrationStage2Data,
} from '@/modules/bookings/registration';
import {
  INVOICE_TREATMENT_META,
  matchMonthlySchemeMatrix,
  normalizeDiscountItems,
  normalizeInvoiceTreatment,
  type SmMonthlyMatrixRow,
} from '@/modules/bookings/discounts';
import type { BookingData } from '@/modules/bookings/fields';
import { toast } from '@/components/toast';
import styles from '@/app/(workspace)/sales-manager/sales-manager.module.css';

export interface SmQueueDoc {
  id: string;
  kind: string;
  filename: string;
  status: string;
  version: number;
}

export interface SmQueuePayment {
  id: string;
  amount: number | string;
  payment_method: string;
  payment_type: string;
  reference_no: string;
  status: string;
  receipt_no: string | null;
  created_at: string;
  proof_document_id: string | null;
  receipt_document_id: string | null;
}

export interface SmQueueItem {
  id: string;
  customer_id: string | null;
  state: string;
  revision: number;
  updated_at: string;
  so_name: string | null;
  team_name: string;
  data: BookingData;
  sub: {
    allocation_ref?: string | null;
    tl_approved_at?: string | null;
    proposed_discount?: number | string | null;
    approved_discount?: number | string | null;
    discount_items?: unknown;
    sm_tkm_share?: number | string | null;
    sm_nippon_share?: number | string | null;
    sm_authority_tier?: string | null;
    sm_kitty_delta?: number | string | null;
    sm_claim_proof_status?: string | null;
    discount_invoice_treatment?: string | null;
    discount_invoice_deduction?: number | string | null;
    discount_off_invoice?: number | string | null;
    discount_verified_at?: string | null;
    discount_verifier_name?: string | null;
    discount_remarks?: string | null;
    stock_block_ref?: string | null;
    stock_blocked_at?: string | null;
    tl_special_request?: boolean | null;
    tl_special_request_notes?: string | null;
    finance_type?: string | null;
    outer_finance_bank?: string | null;
    tl_confirmed_delivery_date?: string | null;
    registration_stage1_data?: unknown;
    registration_stage1_saved_at?: string | null;
    registration_stage2_data?: unknown;
    registration_stage2_saved_at?: string | null;
    registration_edited_by_sm_name?: string | null;
    registration_sent_to_tl_at?: string | null;
    registration_tl_verified_at?: string | null;
    registration_tl_verifier_name?: string | null;
    registration_tl_comments?: string | null;
    registration_sent_to_sm_at?: string | null;
    registration_sent_to_sm_by_name?: string | null;
  } | null;
  delivery?: {
    financial_closure_at?: string | null;
    sm_gate_pass_approved_at?: string | null;
    sm_gate_pass_no?: string | null;
    gate_pass_no?: string | null;
  } | null;
  documents: SmQueueDoc[];
  payments: SmQueuePayment[];
}

function inr(v: number | string | null | undefined): string {
  return `₹${Math.round(Number(v) || 0).toLocaleString('en-IN')}`;
}

export function SmExpandableQueue({
  items,
  matrices = [],
  currentMonthYm = '',
  asParam = '',
}: {
  items: SmQueueItem[];
  matrices?: SmMonthlyMatrixRow[];
  currentMonthYm?: string;
  asParam?: string;
}) {
  const router = useRouter();
  const [expandedIds, setExpandedIds] = useState<string[]>(() => {
    const firstReady = items.find((item) => Boolean(item.sub?.registration_sent_to_sm_at) && !item.sub?.discount_verified_at);
    return firstReady ? [firstReady.id] : [];
  });
  const toggleRow = (id: string) => {
    setExpandedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };
  const [isPending, startTransition] = useTransition();
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const asQueryQuestion = asParam ? `?as=${asParam}` : '';

  function handleApproveDiscount(item: SmQueueItem, payload: SmApprovePayload) {
    const items = normalizeDiscountItems(
      item.sub?.discount_items ?? item.data.discount_items,
      payload.approvedDiscount,
    );
    setSubmittingId(item.id);
    startTransition(async () => {
      const res = await verifyDiscountSM({
        bookingId: item.id,
        revision: item.revision,
        approvedDiscount: payload.approvedDiscount,
        tkmShare: payload.tkmShare,
        nipponShare: payload.nipponShare,
        invoiceTreatment: payload.invoiceTreatment,
        invoiceDeduction: payload.invoiceDeduction,
        discountItems: items,
        existingCustomer: payload.existingCustomer,
        remarks: payload.remarks,
        matrixId: payload.matrixId,
        authorityTier: payload.authorityTier,
        thresholdLimit: payload.thresholdLimit,
        dealerSchemeShare: payload.dealerSchemeShare,
        kittyDelta: payload.kittyDelta,
        subventionShare: payload.subventionShare,
        claimProofStatus: payload.claimProofStatus,
        asRole: asParam || 'sm',
      });
      setSubmittingId(null);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(
        item.sub?.registration_sent_to_sm_at
          ? 'Discount split approved and sent to Back Office.'
          : res.message || 'Discount split approved.',
      );
      router.refresh();
    });
  }

  return (
    <motion.div
      className={styles.tableCard}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
    >
      <table className={styles.queueTable}>
        <thead>
          <tr>
            <th style={{ width: '58px' }}>Sl. No.</th>
            <th>Order ID &amp; Customer</th>
            <th>Vehicle &amp; VIN</th>
            <th>Payments &amp; Receipt</th>
            <th>Registration &amp; TL Check</th>
            <th>Discount / Status</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => {
            const isExpanded = expandedIds.includes(item.id);
            const isGatePassFrozen = Boolean(item.delivery?.sm_gate_pass_approved_at || item.delivery?.gate_pass_no);
            const gatePassNo = item.delivery?.sm_gate_pass_no || item.delivery?.gate_pass_no || '';
            const isSmReview = item.state === 'sm_review';
            const discountVerified = Boolean(item.sub?.discount_verified_at);
            const hasSentToBo = item.state === 'bo_review' || item.state === 'delivered' || item.state === 'archived';
            const s1 = (item.sub?.registration_stage1_data || null) as Partial<RegistrationStage1Data> | null;
            const s2 = (item.sub?.registration_stage2_data || null) as Partial<RegistrationStage2Data> | null;
            const soDiscount = Number(s2?.discounts_e ?? item.data.requested_discount ?? item.sub?.proposed_discount ?? 0);
            const approvedDiscount = Number(item.sub?.approved_discount ?? 0);

            const aadhaarDoc = item.documents.find((d) => d.kind === 'aadhaar' && d.status === 'ready') || null;
            const panDoc = item.documents.find((d) => d.kind === 'pan' && d.status === 'ready') || null;
            const extraKycDocs = Array.from(
              item.documents
                .filter((d) => d.status === 'ready' && EXTRA_KYC_KIND_SET.has(d.kind))
                .reduce((acc, doc) => {
                  if (!acc.has(doc.kind)) acc.set(doc.kind, doc);
                  return acc;
                }, new Map<string, SmQueueDoc>())
                .values(),
            );
            const photoDoc = item.documents.find((d) => d.kind === 'customer_photo' && d.status === 'ready') || null;
            const dlDoc = item.documents.find((d) => d.kind === 'driving_licence' && d.status === 'ready') || null;

            const verifiedPayments = item.payments.filter(
              (p) => p.status === 'verified' && Boolean(p.receipt_document_id),
            );
            const verifiedTotal = verifiedPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
            const postAdvanceOk = verifiedPayments.some((p) =>
              ['balance_payment', 'margin_money', 'loan_disbursement'].includes(p.payment_type),
            );

            const regStage1 = buildDefaultStage1({
              bookingData: item.data,
              financeType: item.sub?.finance_type,
              outerFinanceBank: item.sub?.outer_finance_bank,
              tlConfirmedDeliveryDate: item.sub?.tl_confirmed_delivery_date,
              savedStage1: s1,
              customerPhotoDocId: photoDoc?.id || null,
              drivingLicenceDocId: dlDoc?.id || null,
            });
            const regStage2 = buildDefaultStage2({
              bookingData: item.data,
              savedStage2: s2,
              savedStage1: s1,
              approvedDiscount: item.sub?.approved_discount,
              proposedDiscount: item.sub?.proposed_discount,
              submissionDiscountItems: item.sub?.discount_items,
              discountRemarks: item.sub?.discount_remarks,
            });
            const regUnlocked = postAdvanceOk;
            const matchedMatrix = matchMonthlySchemeMatrix(
              matrices,
              item.data.model,
              item.data.suffix_1,
              currentMonthYm,
            );

            return (
              <FragmentRow
                key={item.id}
                isExpanded={isExpanded}
                isFrozen={isGatePassFrozen}
                onToggle={() => toggleRow(item.id)}
                rowCells={
                  <>
                    <td className={styles.slCol}>{idx + 1}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span className={styles.fileLink}>
                          {item.data.booking_number || item.customer_id || item.id.slice(0, 8)}
                        </span>
                        <span style={{ fontSize: '11px', color: 'var(--muted)', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                          <motion.span
                            animate={{ rotate: isExpanded ? 180 : 0 }}
                            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                            style={{ display: 'inline-block' }}
                          >
                            ▼
                          </motion.span>
                          <span>{isExpanded ? 'Hide' : 'Review'}</span>
                        </span>
                      </div>
                      <div style={{ fontSize: '12.5px', fontWeight: 650, color: 'var(--ink)', marginTop: '2px' }}>
                        {item.data.customer_name || 'Customer'}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
                        SO: {item.so_name || 'Sales Officer'} · {item.team_name}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                        <RegistrationTypePill type={item.data.registration_type} compact showMissing />
                        {item.sub?.tl_special_request && (
                          <SpecialRequestBadge active notes={item.sub.tl_special_request_notes} compact />
                        )}
                      </div>
                    </td>

                    <td>
                      <div style={{ fontWeight: 650, fontSize: '13px' }}>
                        {item.data.model || '—'}
                      </div>
                      <div style={{ fontSize: '11.5px', color: 'var(--muted)' }}>
                        {[item.data.suffix_1, item.data.colour_1].filter(Boolean).join(' · ') || '—'}
                      </div>
                      {item.sub?.allocation_ref ? (
                        <div style={{ fontSize: '11px', fontFamily: 'monospace', color: '#1e40af', marginTop: '2px', fontWeight: 700 }}>
                          {item.sub.allocation_ref}
                        </div>
                      ) : (
                        <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                          VIN awaiting block sync
                        </div>
                      )}
                    </td>

                    <td>
                      <div style={{ fontWeight: 700, fontSize: '13px', color: '#065f46' }}>
                        {inr(verifiedTotal)}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
                        {verifiedPayments.length} verified receipt{verifiedPayments.length === 1 ? '' : 's'}
                      </div>
                    </td>

                    <td>
                      {item.sub?.registration_sent_to_sm_at ? (
                        <div>
                          <span className={`${styles.badge} ${styles.badgeGreen}`}>TL Verified · Ready</span>
                          <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '3px' }}>
                            RTO {regStage1.rto_name} · Total {inr(regStage2.total_a)}
                          </div>
                        </div>
                      ) : item.sub?.registration_sent_to_tl_at ? (
                        <span className={`${styles.badge} ${styles.badgeAmber}`}>With TL for Verify</span>
                      ) : item.sub?.registration_stage2_saved_at ? (
                        <span className={`${styles.badge} ${styles.badgeBlue}`}>SO Draft Saved</span>
                      ) : (
                        <span className={`${styles.badge} ${styles.badgeGray}`}>Pending SO Reg</span>
                      )}
                    </td>

                    <td>
                      {isGatePassFrozen ? (
                        <div>
                          <span className={styles.badge} style={{ background: '#e2e8f0', color: '#334155', borderColor: '#cbd5e1' }}>
                            Gate Pass {gatePassNo || 'Issued'} · Frozen
                          </span>
                          <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '3px' }}>
                            Preview &amp; Print Gate Pass Only
                          </div>
                        </div>
                      ) : hasSentToBo ? (
                        <div>
                          <span className={`${styles.badge} ${styles.badgeGreen}`}>
                            Sent to BO · Disc {inr(approvedDiscount)}
                          </span>
                          <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '3px' }}>
                            TKM {inr(item.sub?.sm_tkm_share)} · Nippon {inr(item.sub?.sm_nippon_share ?? approvedDiscount)} ·{' '}
                            {INVOICE_TREATMENT_META[normalizeInvoiceTreatment(item.sub?.discount_invoice_treatment)].shortLabel}
                          </div>
                        </div>
                      ) : discountVerified ? (
                        <div>
                          <span className={`${styles.badge} ${styles.badgeGreen}`}>
                            Approved · {inr(approvedDiscount)}
                          </span>
                          <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '3px' }}>
                            TKM {inr(item.sub?.sm_tkm_share)} · Nippon {inr(item.sub?.sm_nippon_share ?? approvedDiscount)}
                          </div>
                        </div>
                      ) : isSmReview ? (
                        <div>
                          <span className={`${styles.badge} ${styles.badgeAmber}`}>
                            Approve Discount
                          </span>
                          <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#0f172a', marginTop: '3px' }}>
                            SO Disc: {inr(soDiscount)}
                          </div>
                        </div>
                      ) : (
                        <span className={`${styles.badge} ${styles.badgeGray}`}>
                          {item.state.replace(/_/g, ' ')}
                        </span>
                      )}
                    </td>
                  </>
                }
                expandedContent={
                  <div className={styles.expandedDrawer} onClick={(e) => e.stopPropagation()}>
                    <div className={styles.drawerGrid}>
                      {/* 1. Consumer & KYC */}
                      <div className={styles.drawerBox}>
                        <div className={styles.drawerBoxHead}>
                          <strong>1. Consumer &amp; KYC</strong>
                          <span>{aadhaarDoc && panDoc ? 'KYC Verified' : 'KYC Missing'}</span>
                        </div>
                        <div className={styles.drawerRows}>
                          <div><span>Customer:</span><strong>{item.data.customer_name || '—'}</strong></div>
                          <div><span>Mobile / Email:</span><span>{[item.data.mobile, item.data.email].filter(Boolean).join(' · ') || '—'}</span></div>
                          <div><span>Address:</span><span>{[item.data.communication_address, item.data.pin].filter(Boolean).join(', ') || '—'}</span></div>
                        </div>
                        <div className={styles.drawerDocLinks}>
                          {aadhaarDoc && <DocumentPreviewModal documentId={aadhaarDoc.id} label="Aadhaar" title="Aadhaar Preview" />}
                          {panDoc && <DocumentPreviewModal documentId={panDoc.id} label="PAN" title="PAN Preview" />}
                          {extraKycDocs.map((doc) => (
                            <DocumentPreviewModal key={doc.id} documentId={doc.id} label={kycKindLabel(doc.kind)} title={`${kycKindLabel(doc.kind)} Preview`} />
                          ))}
                          {photoDoc && <DocumentPreviewModal documentId={photoDoc.id} label="Photo" title="Customer Photo Preview" />}
                        </div>
                      </div>

                      {/* 2. Filled Registration Forms (Stage 1 & 2) */}
                      <div className={styles.drawerBox}>
                        <div className={styles.drawerBoxHead}>
                          <strong>2. Filled Registration Forms</strong>
                          <span>{item.sub?.registration_stage2_saved_at ? 'Stage 1 & 2 Saved' : 'Pending'}</span>
                        </div>
                        <div className={styles.drawerRows}>
                          <div><span>Registered / RTO:</span><strong>{regStage1.customer_name || '—'} · {regStage1.rto_name || '—'}</strong></div>
                          <div><span>PAN / Delivery:</span><span>{regStage1.pan_no || '—'} · {regStage1.delivery_date || '—'} {regStage1.delivery_time || ''}</span></div>
                          <div><span>Ex-Showroom / TCS:</span><span>{inr(regStage2.ex_showroom)} / TCS {inr(regStage2.tcs)}</span></div>
                          <div><span>Total (A) / SO Disc:</span><strong>{inr(regStage2.total_a)} / {inr(soDiscount)}</strong></div>
                        </div>
                        <div style={{ marginTop: '8px' }}>
                          <RegistrationFlowModal
                            key={`sm-qreg-${item.id}-${item.revision}`}
                            bookingId={item.id}
                            revision={item.revision}
                            orderNumber={item.data.booking_number || item.id.slice(0, 8)}
                            customerLabel={item.data.customer_name || 'Customer'}
                            canOpen
                            canEdit={false}
                            isManagerView
                            compactButtonOnly
                            unlocked={regUnlocked}
                            unlockReason="Locked until Cashier verifies Bank DO or Part Payment with Official Receipt."
                            stage1SavedAt={item.sub?.registration_stage1_saved_at}
                            stage2SavedAt={item.sub?.registration_stage2_saved_at}
                            editedBySmName={item.sub?.registration_edited_by_sm_name}
                            sentToTlAt={item.sub?.registration_sent_to_tl_at}
                            tlVerifiedAt={item.sub?.registration_tl_verified_at}
                            tlVerifierName={item.sub?.registration_tl_verifier_name}
                            tlComments={item.sub?.registration_tl_comments}
                            sentToSmAt={item.sub?.registration_sent_to_sm_at}
                            defaultStage1={regStage1}
                            defaultStage2={regStage2}
                            aadhaarDoc={aadhaarDoc}
                            panDoc={panDoc}
                            customerPhotoDoc={photoDoc}
                            dlDoc={dlDoc}
                            verifiedPayments={verifiedPayments}
                            accessoriesBillB={0}
                            discountMatrices={matrices}
                            asRole={asParam || 'sm'}
                          />
                        </div>
                      </div>

                      {/* 3. Payments & Receipts */}
                      <div className={styles.drawerBox}>
                        <div className={styles.drawerBoxHead}>
                          <strong>3. Payments &amp; Receipts</strong>
                          <span>{verifiedPayments.length} Verified</span>
                        </div>
                        <div className={styles.drawerRows}>
                          {item.payments.length === 0 ? (
                            <div style={{ color: 'var(--muted)' }}>No payment records yet.</div>
                          ) : (
                            item.payments.slice(0, 4).map((p) => (
                              <div key={p.id} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                                <span>
                                  {p.payment_type.replace(/_/g, ' ')} ·{' '}
                                  {p.receipt_no ? `#${p.receipt_no}` : p.receipt_document_id ? 'Receipt Attached' : 'Pending'}
                                </span>
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                  <strong>{inr(p.amount)}</strong>
                                  {p.receipt_document_id && (
                                    <DocumentPreviewModal documentId={p.receipt_document_id} label="Slip" title={p.receipt_no ? `Receipt #${p.receipt_no}` : 'Official Receipt'} />
                                  )}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>

                      {/* 4. Verified by TL & Approval Box */}
                      <div className={styles.drawerBox}>
                        <div className={styles.drawerBoxHead}>
                          <strong>4. Verified by TL</strong>
                          <span>{item.sub?.registration_tl_verified_at ? 'TL Signed' : item.sub?.tl_approved_at ? 'OBF Signed' : 'Waiting'}</span>
                        </div>
                        <div className={styles.drawerRows}>
                          <div>
                            <span>TL Verify:</span>
                            <strong>
                              {item.sub?.registration_tl_verifier_name || (item.sub?.tl_approved_at ? 'TL Counter-Checked' : 'Pending')}
                            </strong>
                          </div>
                          {item.sub?.registration_tl_comments && (
                            <div className={styles.tlCommentBox}>
                              TL Comment: &ldquo;{item.sub.registration_tl_comments}&rdquo;
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* SM Discount Split & Invoice Treatment Control */}
                    <SmDiscountSplitControl
                      key={`${item.id}-${item.revision}-${item.sub?.discount_verified_at || 'pending'}-${matchedMatrix?.id || 'nomatrix'}`}
                      discountItemsRaw={item.sub?.discount_items ?? s2?.discount_items ?? item.data.discount_items}
                      soTypedDiscount={soDiscount}
                      matchedMatrix={matchedMatrix}
                      initialApprovedDiscount={
                        item.sub?.approved_discount !== null && item.sub?.approved_discount !== undefined
                          ? Number(item.sub.approved_discount)
                          : undefined
                      }
                      initialTkmShare={
                        item.sub?.sm_tkm_share !== null && item.sub?.sm_tkm_share !== undefined
                          ? Number(item.sub.sm_tkm_share)
                          : undefined
                      }
                      initialNipponShare={
                        item.sub?.sm_nippon_share !== null && item.sub?.sm_nippon_share !== undefined
                          ? Number(item.sub.sm_nippon_share)
                          : undefined
                      }
                      initialAuthorityTier={item.sub?.sm_authority_tier}
                      initialKittyDelta={
                        item.sub?.sm_kitty_delta !== null && item.sub?.sm_kitty_delta !== undefined
                          ? Number(item.sub.sm_kitty_delta)
                          : undefined
                      }
                      initialClaimProofStatus={item.sub?.sm_claim_proof_status}
                      initialInvoiceTreatment={item.sub?.discount_invoice_treatment}
                      initialInvoiceDeduction={
                        item.sub?.discount_invoice_deduction !== null &&
                        item.sub?.discount_invoice_deduction !== undefined
                          ? Number(item.sub.discount_invoice_deduction)
                          : undefined
                      }
                      initialExistingCustomer={item.data.existing_customer === 'yes'}
                      initialRemarks={item.sub?.discount_remarks}
                      isVerified={!isSmReview || discountVerified}
                      verifierName={item.sub?.discount_verifier_name}
                      verifiedAt={item.sub?.discount_verified_at}
                      isPending={isPending && submittingId === item.id}
                      onApprove={(payload) => handleApproveDiscount(item, payload)}
                      secondaryActionSlot={
                        isGatePassFrozen ? (
                          <Link
                            href={`/bookings/${item.id}/print-gate-pass${asQueryQuestion || '?as=sm'}`}
                            className={styles.fullWorkbenchRedBtn}
                            style={{ background: '#0f172a', borderColor: '#0f172a' }}
                          >
                            Preview &amp; Print Gate Pass →
                          </Link>
                        ) : (
                          <Link
                            href={`/sales-manager/${item.id}${asQueryQuestion}`}
                            className={styles.fullWorkbenchRedBtn}
                          >
                            Full Workbench →
                          </Link>
                        )
                      }
                    />
                  </div>
                }
              />
            );
          })}
        </tbody>
      </table>
    </motion.div>
  );
}

function FragmentRow({
  isExpanded,
  isFrozen = false,
  onToggle,
  rowCells,
  expandedContent,
}: {
  isExpanded: boolean;
  isFrozen?: boolean;
  onToggle: () => void;
  rowCells: React.ReactNode;
  expandedContent: React.ReactNode;
}) {
  return (
    <>
      <tr
        onClick={onToggle}
        className={`${styles.clickableRow} ${isExpanded ? styles.expandedHeaderRow : ''}`}
        style={isFrozen ? { opacity: 0.72, background: '#f1f5f9' } : undefined}
      >
        {rowCells}
      </tr>
      <AnimatePresence initial={false}>
        {isExpanded && (
          <tr className={styles.expandedDetailRow}>
            <td colSpan={6} style={{ padding: 0, background: '#f8fafc' }}>
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
                style={{ overflow: 'hidden' }}
              >
                {expandedContent}
              </motion.div>
            </td>
          </tr>
        )}
      </AnimatePresence>
    </>
  );
}
