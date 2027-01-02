'use client';

import { useState, useRef, useActionState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence, type Variants } from 'framer-motion';
import { allocateVehicleSM, handoverToBO } from '@/modules/bookings/actions';
import { verifyDiscountSM, syncStockBlockByOrder } from '@/modules/sales-manager/actions';
import { ObfPreviewModal, type SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { EXTRA_KYC_KIND_SET, kycKindLabel } from '@/modules/bookings/kyc';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { RegistrationTypePill } from '@/components/workspace/registration-type-pill';
import { FrozenFileBanner } from '@/components/workspace/frozen-file-banner';
import { RegistrationFlowModal } from '@/components/bookings/registration-flow-modal';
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
  normalizeDiscountItems,
  normalizeInvoiceTreatment,
  type SmMonthlyMatrixRow,
} from '@/modules/bookings/discounts';
import type { BookingData } from '@/modules/bookings/fields';
import type { Json } from '@/lib/database.types';
import styles from './sm-file-workbench.module.css';

interface BookingDoc {
  id: string;
  kind: string;
  filename: string;
  status: string;
  version: number;
}

interface PaymentRecord {
  id: string;
  amount: number | string;
  payment_method: string;
  payment_type: string;
  reference_no: string;
  status: string;
  receipt_no?: string | null;
  created_at: string;
  proof_document_id?: string | null;
  receipt_document_id?: string | null;
}

interface StockEventSummary {
  id: string;
  order_id: string;
  vin_chassis: string | null;
  engine_no: string | null;
  block_ref: string | null;
  event_type: string;
  match_status: string;
  blocked_by_external: string | null;
  created_at: string;
}

type ExtendedSubmissionInfo = SubmissionInfo & {
  tl_approved_at?: string | null;
  tl_confirmed_delivery_date?: string | null;
  tl_special_request?: boolean | null;
  tl_special_request_notes?: string | null;
  tl_second_choice_model?: string | null;
  tl_second_choice_suffix?: string | null;
  tl_second_choice_colour?: string | null;
  stock_block_unlocked_at?: string | null;
  proposed_discount?: number | null;
  approved_discount?: number | null;
  discount_verified_at?: string | null;
  discount_verifier_name?: string | null;
  discount_remarks?: string | null;
  stock_block_ref?: string | null;
  stock_blocked_at?: string | null;
  stock_block_source?: string | null;
  engine_no?: string | null;
  sm_authority_tier?: string | null;
  sm_kitty_delta?: number | string | null;
  sm_claim_proof_status?: string | null;
};

interface SmFileWorkbenchProps {
  booking: {
    id: string;
    branch_id: string;
    customer_id?: string | null;
    state: string;
    revision: number;
    updated_at: string;
    data: Json;
    so_name?: string | null;
    branches?: { name: string } | null;
    teams?: { name: string } | null;
  };
  data: BookingData;
  sub?: ExtendedSubmissionInfo | null;
  delivery?: {
    status?: string | null;
    financial_closure_at?: string | null;
    sm_gate_pass_approved_at?: string | null;
    sm_gate_pass_approved_by_name?: string | null;
    sm_gate_pass_no?: string | null;
    gate_pass_no?: string | null;
  } | null;
  documents: BookingDoc[];
  payments: PaymentRecord[];
  stockEvents?: StockEventSummary[];
  matchedMatrix?: SmMonthlyMatrixRow | null;
  asParam?: string;
}

const containerVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.08,
      delayChildren: 0.04,
    },
  },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 14 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] },
  },
};

export function SmFileWorkbench({
  booking,
  data,
  sub,
  delivery = null,
  documents,
  payments,
  stockEvents = [],
  matchedMatrix = null,
  asParam,
}: SmFileWorkbenchProps) {
  const router = useRouter();
  const [isPendingTransition, startTransition] = useTransition();

  const savedRegS1 = (sub?.registration_stage1_data as Partial<RegistrationStage1Data> | null) || null;
  const savedRegS2 = (sub?.registration_stage2_data as Partial<RegistrationStage2Data> | null) || null;
  const soTypedDiscount = Number(savedRegS2?.discounts_e ?? data.requested_discount ?? sub?.proposed_discount ?? 0);
  const initialRequested = soTypedDiscount;
  const existingCustomer = data.existing_customer === 'yes';
  const discountRemarks = sub?.discount_remarks || '';
  const [isRevisingDiscount, setIsRevisingDiscount] = useState(false);
  const [discountFeedback, setDiscountFeedback] = useState<{ error?: string; success?: string } | null>(null);
  const [openSections, setOpenSections] = useState<{
    consumer: boolean;
    registration: boolean;
    payment: boolean;
    tlVerified: boolean;
  }>({
    consumer: true,
    registration: true,
    payment: true,
    tlVerified: true,
  });

  function toggleSection(key: 'consumer' | 'registration' | 'payment' | 'tlVerified') {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  const [showFallbackForm, setShowFallbackForm] = useState(false);
  const [allocationRef, setAllocationRef] = useState('');
  const [quickSyncVin, setQuickSyncVin] = useState('');
  const [quickSyncEngine, setQuickSyncEngine] = useState('');
  const [quickSyncFeedback, setQuickSyncFeedback] = useState<{ error?: string; success?: string } | null>(null);

  const operationRef = useRef<string | null>(null);
  const [formState, formAction, isFallbackPending] = useActionState(
    async (prev: { error?: string; success?: string }, formData: FormData) => {
      if (!operationRef.current) {
        operationRef.current = crypto.randomUUID();
      }
      formData.set('operation', operationRef.current);
      const result = await allocateVehicleSM(prev, formData);
      operationRef.current = null;
      return result;
    },
    {},
  );

  const isSmReview = booking.state === 'sm_review';
  const isAllocated = booking.state === 'allocated';
  const isDiscountVerified = Boolean(sub?.discount_verified_at);
  const currentChassis = sub?.allocation_ref || ((data as Record<string, unknown>).allocation_ref as string) || '';
  const hasStockMatch = Boolean(currentChassis);
  const isGatePassFrozen = Boolean(delivery?.sm_gate_pass_approved_at || delivery?.gate_pass_no);
  const gatePassNo = delivery?.sm_gate_pass_no || delivery?.gate_pass_no || '';
  const isFinancialClosed = Boolean(delivery?.financial_closure_at);
  const isProgressedToBo = ['bo_review', 'insurance_pending', 'accounts_pending', 'rto_pending', 'accessories_pending', 'ready_for_delivery', 'delivered', 'archived'].includes(
    booking.state,
  );

  const advancePayment = payments.find(p => p.payment_type === 'booking_advance') || payments[0] || null;
  const postAdvancePayments = payments.filter(p =>
    ['balance_payment', 'margin_money', 'loan_disbursement'].includes(p.payment_type),
  );
  const verifiedPostAdvance = postAdvancePayments.filter(
    p => p.status === 'verified' && Boolean(p.receipt_document_id),
  );
  const hasVerifiedPostAdvance = verifiedPostAdvance.length > 0;
  const verifiedPostAdvanceTotal = verifiedPostAdvance.reduce((s, p) => s + Number(p.amount || 0), 0);
  const latestVerifiedPostAdvance = verifiedPostAdvance[0] || null;
  const primaryPostAdvance = latestVerifiedPostAdvance || postAdvancePayments[0] || null;
  const aadhaarDoc = documents.find(d => d.kind === 'aadhaar' && d.status === 'ready');
  const panDoc = documents.find(d => d.kind === 'pan' && d.status === 'ready');
  const extraKycDocs = Array.from(
    documents
      .filter(d => d.status === 'ready' && EXTRA_KYC_KIND_SET.has(d.kind))
      .reduce((acc, doc) => {
        if (!acc.has(doc.kind)) acc.set(doc.kind, doc);
        return acc;
      }, new Map<string, (typeof documents)[number]>())
      .values(),
  );
  const customerPhotoDoc = documents.find(d => d.kind === 'customer_photo' && d.status === 'ready');
  const dlDoc = documents.find(d => d.kind === 'driving_licence' && d.status === 'ready');
  const registrationUnlocked = hasVerifiedPostAdvance;
  const regStage1Defaults = buildDefaultStage1({
    bookingData: data,
    financeType: sub?.finance_type,
    outerFinanceBank: sub?.outer_finance_bank,
    tlConfirmedDeliveryDate: sub?.tl_confirmed_delivery_date,
    savedStage1: savedRegS1,
    customerPhotoDocId: customerPhotoDoc?.id || null,
    drivingLicenceDocId: dlDoc?.id || null,
  });
  const regStage2Defaults = buildDefaultStage2({
    bookingData: data,
    savedStage2: savedRegS2,
    savedStage1: savedRegS1,
    approvedDiscount: sub?.approved_discount,
    proposedDiscount: sub?.proposed_discount,
    submissionDiscountItems: sub?.discount_items,
    discountRemarks: sub?.discount_remarks,
  });
  const verifiedRegPayments = payments
    .filter(p => p.status === 'verified' && Boolean(p.receipt_document_id))
    .map(p => ({
      id: p.id,
      receipt_no: p.receipt_no,
      payment_method: p.payment_method,
      amount: p.amount,
      created_at: p.created_at,
    }));
  const [boOpId, setBoOpId] = useState(() => crypto.randomUUID());
  const [boState, boHandoverAction, isHandoverPending] = useActionState(
    async (prev: { error?: string; success?: string }, fd: FormData) => {
      const res = await handoverToBO(prev, fd);
      if (res.success) setBoOpId(crypto.randomUUID());
      return res;
    },
    {},
  );

  const asQuery = asParam ? `?as=${asParam}` : '';

  function handleVerifySplitDiscount(payload: SmApprovePayload) {
    setDiscountFeedback(null);
    const items = normalizeDiscountItems(
      sub?.discount_items ?? savedRegS2?.discount_items ?? data.discount_items,
      payload.approvedDiscount,
    );

    startTransition(async () => {
      const res = await verifyDiscountSM({
        bookingId: booking.id,
        revision: booking.revision,
        approvedDiscount: payload.approvedDiscount,
        tkmShare: payload.tkmShare,
        nipponShare: payload.nipponShare,
        invoiceTreatment: payload.invoiceTreatment,
        invoiceDeduction: payload.invoiceDeduction,
        discountItems: items,
        existingCustomer: payload.existingCustomer,
        remarks: payload.remarks.trim(),
        matrixId: payload.matrixId,
        authorityTier: payload.authorityTier,
        thresholdLimit: payload.thresholdLimit,
        dealerSchemeShare: payload.dealerSchemeShare,
        kittyDelta: payload.kittyDelta,
        subventionShare: payload.subventionShare,
        claimProofStatus: payload.claimProofStatus,
        asRole: asParam || 'sm',
      });
      if (res.error) {
        setDiscountFeedback({ error: res.error });
        return;
      }
      setIsRevisingDiscount(false);
      setDiscountFeedback({ success: res.message || 'Discount split & invoice treatment verified.' });
      router.refresh();
    });
  }

  function handleQuickStockSync(e: React.FormEvent) {
    e.preventDefault();
    setQuickSyncFeedback(null);
    if (!data.booking_number) {
      setQuickSyncFeedback({ error: 'Booking Order ID is missing on this file.' });
      return;
    }
    startTransition(async () => {
      const res = await syncStockBlockByOrder({
        branchId: booking.branch_id,
        orderId: data.booking_number || '',
        vin: quickSyncVin.trim().toUpperCase(),
        engineNo: quickSyncEngine.trim().toUpperCase() || undefined,
        asRole: asParam || 'sm',
      });
      if (res.error) {
        setQuickSyncFeedback({ error: res.error });
        return;
      }
      setQuickSyncFeedback({ success: res.message || 'Stock block synced by Order ID.' });
      setQuickSyncVin('');
      setQuickSyncEngine('');
      router.refresh();
    });
  }

  return (
    <motion.div
      className={styles.workbench}
      variants={containerVariants}
      initial="hidden"
      animate="visible"
    >
      {/* Top Navigation */}
      <motion.div className={styles.topBar} variants={itemVariants}>
        <Link href={`/sales-manager${asQuery}`} className={styles.backLink}>
          ← Back to Sales Manager Desk
        </Link>
        <div className={styles.topBarActions}>
          {isGatePassFrozen ? (
            <Link
              href={`/bookings/${booking.id}/print-gate-pass${asQuery}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 14px',
                borderRadius: '8px',
                fontSize: '12.5px',
                fontWeight: 750,
                background: '#0f172a',
                color: '#ffffff',
                textDecoration: 'none',
              }}
            >
              Preview &amp; Print 1-Page Gate Pass →
            </Link>
          ) : isFinancialClosed ? (
            <Link
              href={`/bookings/${booking.id}/print-gate-pass${asQuery}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 14px',
                borderRadius: '8px',
                fontSize: '12.5px',
                fontWeight: 750,
                background: '#0f172a',
                color: '#ffffff',
                textDecoration: 'none',
              }}
            >
              Issue Gatepass →
            </Link>
          ) : (
            <ObfPreviewModal booking={booking} advancePayment={advancePayment} submission={sub} />
          )}
        </div>
      </motion.div>

      {isGatePassFrozen && (
        <FrozenFileBanner
          bookingId={booking.id}
          passNo={gatePassNo}
          approvedAt={delivery?.sm_gate_pass_approved_at}
          approvedBy={delivery?.sm_gate_pass_approved_by_name}
          asParam={asParam || 'sm'}
          canPreviewGatePass
          subtitle="Gate Pass issued. Sales Manager file controls are frozen — only 1-Page Gate Pass preview and printing are active."
        />
      )}

      {/* Main Header Card */}
      <motion.div
        className={styles.headerCard}
        variants={itemVariants}
        style={isGatePassFrozen ? { opacity: 0.72, background: '#f8fafc' } : undefined}
      >
        <div className={styles.headerTitleGroup}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0 }}>{data.customer_name || 'Customer Booking File'}</h1>
            <RegistrationTypePill type={data.registration_type} showMissing />
            <SpecialRequestBadge active={Boolean(sub?.tl_special_request)} notes={sub?.tl_special_request_notes} />
          </div>
          <div className={styles.headerMeta}>
            <span>Order ID: #{data.booking_number || booking.id.slice(0, 8)}</span>
            <span className={styles.dot} />
            <span>{booking.branches?.name || 'Showroom'}</span>
            <span className={styles.dot} />
            <span>SO: {booking.so_name || 'Sales Officer'}</span>
          </div>
        </div>

        <div>
          {isProgressedToBo ? (
            <span className={`${styles.statusBadge} ${styles.badgeGreen}`}>
              Progressed ({booking.state === 'bo_review' ? 'With Back Office' : booking.state.toUpperCase()})
            </span>
          ) : isAllocated ? (
            <span className={`${styles.statusBadge} ${styles.badgeGreen}`}>
              Discount Approved &amp; VIN Allocated
            </span>
          ) : (isDiscountVerified && hasStockMatch) ? (
            <span className={`${styles.statusBadge} ${styles.badgeGreen}`}>
              Discount Approved &amp; Stock Blocked
            </span>
          ) : isDiscountVerified ? (
            <span className={`${styles.statusBadge} ${styles.badgeBlue}`}>
              Discount Approved · Awaiting Stock Block
            </span>
          ) : isSmReview ? (
            <span className={`${styles.statusBadge} ${styles.badgeAmber}`}>
              Pending Discount Verification
            </span>
          ) : (
            <span className={`${styles.statusBadge} ${styles.badgeBlue}`}>
              Status: {booking.state.toUpperCase()}
            </span>
          )}
        </div>
      </motion.div>

      {/* 2-Column Responsive Layout */}
      <fieldset
        disabled={isGatePassFrozen}
        style={
          isGatePassFrozen
            ? {
                border: 'none',
                margin: 0,
                padding: 0,
                opacity: 0.56,
                filter: 'grayscale(0.45)',
                pointerEvents: 'none',
              }
            : { border: 'none', margin: 0, padding: 0 }
        }
      >
      <div className={styles.grid}>
        {/* Left Column: Clean Single-Sheet 4-Part Expandable Accordion */}
        <div className={styles.leftColumn}>
          <div className={styles.accordionSheet}>
            {/* 1. Consumer & Vehicle Data */}
            <div className={styles.accordionSection}>
              <button
                type="button"
                onClick={() => toggleSection('consumer')}
                aria-expanded={openSections.consumer}
                className={styles.accordionTrigger}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <h2 className={styles.cardTitle}>1. Consumer &amp; Vehicle Data</h2>
                  <span className={`${styles.statusBadge} ${aadhaarDoc && panDoc ? styles.badgeGreen : styles.badgeAmber}`} style={{ padding: '2px 9px', fontSize: '11px' }}>
                    {aadhaarDoc && panDoc ? 'KYC Ready' : 'KYC Missing'}
                  </span>
                </div>
                <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--muted)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <motion.span
                    animate={{ rotate: openSections.consumer ? 180 : 0 }}
                    transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                    style={{ display: 'inline-block' }}
                  >
                    ▼
                  </motion.span>
                  <span>{openSections.consumer ? 'Hide' : 'Expand'}</span>
                </span>
              </button>

              <AnimatePresence initial={false}>
                {openSections.consumer && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                    style={{ overflow: 'hidden' }}
                  >
                    <div className={styles.accordionBody}>
                  <div className={styles.dataList}>
                    <div className={styles.dataRow}>
                      <span className={styles.dataLabel}>Customer Name:</span>
                      <span className={styles.dataValue}>{data.customer_name || '—'}</span>
                    </div>
                    <div className={styles.dataRow}>
                      <span className={styles.dataLabel}>Vehicle &amp; VIN:</span>
                      <span className={styles.dataValue}>
                        {[data.model, data.suffix_1, data.colour_1, currentChassis ? `VIN ${currentChassis}` : ''].filter(Boolean).join(' · ') || '—'}
                      </span>
                    </div>
                    <div className={styles.dataRow}>
                      <span className={styles.dataLabel}>Mobile &amp; Email:</span>
                      <span className={styles.dataValue}>{[data.mobile, data.email].filter(Boolean).join(' · ') || '—'}</span>
                    </div>
                    <div className={styles.dataRow}>
                      <span className={styles.dataLabel}>Address &amp; SO:</span>
                      <span className={styles.dataValue}>
                        {[data.communication_address, data.pin, booking.so_name].filter(Boolean).join(' · ') || '—'}
                      </span>
                    </div>
                  </div>

                  <div className={styles.inlineDocRow}>
                    <span style={{ fontWeight: 700, color: '#475569' }}>Documents:</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      {aadhaarDoc ? (
                        <DocumentPreviewModal documentId={aadhaarDoc.id} label="Aadhaar ✓" title="Aadhaar Card Preview" />
                      ) : (
                        <span style={{ color: '#b45309' }}>Aadhaar Missing</span>
                      )}
                      {panDoc ? (
                        <DocumentPreviewModal documentId={panDoc.id} label="PAN ✓" title="PAN Card Preview" />
                      ) : (
                        <span style={{ color: '#b45309' }}>PAN Missing</span>
                      )}
                      {extraKycDocs.map((doc) => (
                        <DocumentPreviewModal
                          key={doc.id}
                          documentId={doc.id}
                          label={`${kycKindLabel(doc.kind)} ✓`}
                          title={`${kycKindLabel(doc.kind)} Preview`}
                        />
                      ))}
                      {customerPhotoDoc ? (
                        <DocumentPreviewModal documentId={customerPhotoDoc.id} label="Customer Photo ✓" title="Customer Photo Preview" />
                      ) : (
                        <span style={{ color: 'var(--muted)' }}>Photo Pending</span>
                      )}
                    </div>
                  </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* 2. Registration Form (Stage 1 & Stage 2) */}
            <div className={styles.accordionSection}>
              <button
                type="button"
                onClick={() => toggleSection('registration')}
                aria-expanded={openSections.registration}
                className={styles.accordionTrigger}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <h2 className={styles.cardTitle}>2. Registration Form (Stage 1 &amp; 2)</h2>
                  {sub?.registration_tl_verified_at ? (
                    <span className={`${styles.statusBadge} ${styles.badgeGreen}`} style={{ padding: '2px 9px', fontSize: '11px' }}>
                      TL Verified
                    </span>
                  ) : sub?.registration_stage2_saved_at ? (
                    <span className={`${styles.statusBadge} ${styles.badgeBlue}`} style={{ padding: '2px 9px', fontSize: '11px' }}>
                      Stage 1 &amp; 2 Complete
                    </span>
                  ) : (
                    <span className={`${styles.statusBadge} ${styles.badgeAmber}`} style={{ padding: '2px 9px', fontSize: '11px' }}>
                      Pending Entry
                    </span>
                  )}
                </div>
                <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--muted)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <motion.span
                    animate={{ rotate: openSections.registration ? 180 : 0 }}
                    transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                    style={{ display: 'inline-block' }}
                  >
                    ▼
                  </motion.span>
                  <span>{openSections.registration ? 'Hide' : 'Expand'}</span>
                </span>
              </button>

              <AnimatePresence initial={false}>
                {openSections.registration && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                    style={{ overflow: 'hidden' }}
                  >
                    <div className={styles.accordionBody}>
                  {sub?.registration_stage1_saved_at ? (
                    <div className={styles.dataList}>
                      <div className={styles.dataRow}>
                        <span className={styles.dataLabel}>Registered &amp; RTO:</span>
                        <span className={styles.dataValue}>
                          {regStage1Defaults.customer_name || '—'} · RTO {regStage1Defaults.rto_name || '—'}
                        </span>
                      </div>
                      <div className={styles.dataRow}>
                        <span className={styles.dataLabel}>Delivery Schedule:</span>
                        <span className={styles.dataValue}>
                          {regStage1Defaults.delivery_date || '—'} {regStage1Defaults.delivery_time || ''}
                        </span>
                      </div>
                      <div className={styles.dataRow}>
                        <span className={styles.dataLabel}>Finance &amp; Insurance:</span>
                        <span className={styles.dataValue}>
                          {regStage1Defaults.finance_source === 'dlr_dsa' ? 'Dlr / DSA' : 'Customer'} ({regStage1Defaults.hypothecation || '—'}) · {regStage1Defaults.insurance_provider === 'nippon' ? 'Nippon' : 'Direct'}
                        </span>
                      </div>
                      <div className={styles.dataRow}>
                        <span className={styles.dataLabel}>Ex-Showroom &amp; TCS:</span>
                        <span className={styles.dataValue}>
                          ₹{Math.round(regStage2Defaults.ex_showroom || 0).toLocaleString('en-IN')} · TCS ₹{Math.round(regStage2Defaults.tcs || 0).toLocaleString('en-IN')}
                        </span>
                      </div>
                      <div className={styles.dataRow}>
                        <span className={styles.dataLabel}>Total (A) &amp; SO Disc:</span>
                        <span className={styles.dataValue} style={{ fontWeight: 700, color: '#0f172a' }}>
                          ₹{Math.round(regStage2Defaults.total_a || 0).toLocaleString('en-IN')} · Disc ₹{Math.round(regStage2Defaults.discounts_e || 0).toLocaleString('en-IN')}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--muted)' }}>
                      Registration Stage 1 &amp; Stage 2 not yet saved.
                    </p>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: '6px', borderTop: '1px solid #f1f5f9' }}>
                    <RegistrationFlowModal
                      key={`sm-reg-${booking.id}-${booking.revision}`}
                      bookingId={booking.id}
                      revision={booking.revision}
                      orderNumber={data.booking_number || booking.id.slice(0, 8)}
                      customerLabel={data.customer_name || 'Customer'}
                      canOpen
                      canEdit={false}
                      isManagerView
                      compactButtonOnly
                      unlocked={registrationUnlocked}
                      unlockReason={
                        sub?.finance_type === 'in_house'
                          ? 'Locked until Cashier verifies In-House Bank DO with Official Receipt.'
                          : 'Locked until Cashier verifies a Part Payment with Official Receipt.'
                      }
                      stage1SavedAt={sub?.registration_stage1_saved_at}
                      stage2SavedAt={sub?.registration_stage2_saved_at}
                      editedBySmName={sub?.registration_edited_by_sm_name}
                      sentToTlAt={sub?.registration_sent_to_tl_at}
                      tlVerifiedAt={sub?.registration_tl_verified_at}
                      tlVerifierName={sub?.registration_tl_verifier_name}
                      tlComments={sub?.registration_tl_comments}
                      sentToSmAt={sub?.registration_sent_to_sm_at}
                      defaultStage1={regStage1Defaults}
                      defaultStage2={regStage2Defaults}
                      aadhaarDoc={aadhaarDoc ? { id: aadhaarDoc.id, filename: aadhaarDoc.filename, version: aadhaarDoc.version } : null}
                      panDoc={panDoc ? { id: panDoc.id, filename: panDoc.filename, version: panDoc.version } : null}
                      customerPhotoDoc={customerPhotoDoc ? { id: customerPhotoDoc.id, filename: customerPhotoDoc.filename, version: customerPhotoDoc.version } : null}
                      dlDoc={dlDoc ? { id: dlDoc.id, filename: dlDoc.filename, version: dlDoc.version } : null}
                      verifiedPayments={verifiedRegPayments}
                      accessoriesBillB={0}
                      discountMatrices={matchedMatrix ? [matchedMatrix] : undefined}
                      asRole={asParam || 'sm'}
                    />
                  </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* 3. Payment Form & Receipts */}
            <div className={styles.accordionSection}>
              <button
                type="button"
                onClick={() => toggleSection('payment')}
                aria-expanded={openSections.payment}
                className={styles.accordionTrigger}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <h2 className={styles.cardTitle}>3. Payment Form &amp; Receipts</h2>
                  <span
                    className={`${styles.statusBadge} ${advancePayment?.status === 'verified' ? styles.badgeGreen : styles.badgeAmber}`}
                    style={{ padding: '2px 9px', fontSize: '11px' }}
                  >
                    {advancePayment?.status === 'verified'
                      ? `${payments.filter((p) => p.status === 'verified').length} Verified`
                      : 'Pending Verification'}
                  </span>
                </div>
                <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--muted)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <motion.span
                    animate={{ rotate: openSections.payment ? 180 : 0 }}
                    transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                    style={{ display: 'inline-block' }}
                  >
                    ▼
                  </motion.span>
                  <span>{openSections.payment ? 'Hide' : 'Expand'}</span>
                </span>
              </button>

              <AnimatePresence initial={false}>
                {openSections.payment && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                    style={{ overflow: 'hidden' }}
                  >
                    <div className={styles.accordionBody}>
                  {payments.length > 0 ? (
                    <div className={styles.flatPayList}>
                      {payments.map((p) => (
                        <div key={p.id} className={styles.flatPayRow}>
                          <div>
                            <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a' }}>
                              ₹{Number(p.amount).toLocaleString('en-IN')} · {p.payment_type.replace(/_/g, ' ')}
                            </div>
                            <div style={{ fontSize: '11.5px', color: '#475569' }}>
                              {p.payment_method.toUpperCase()} {p.reference_no ? `· Ref ${p.reference_no}` : ''} ·{' '}
                              <strong>
                                {p.receipt_no
                                  ? `Receipt #${p.receipt_no}`
                                  : p.receipt_document_id
                                  ? 'Official Receipt Attached'
                                  : 'Pending Cashier Receipt'}
                              </strong>
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            {p.receipt_document_id && (
                              <DocumentPreviewModal
                                documentId={p.receipt_document_id}
                                label="Official Receipt"
                                title={p.receipt_no ? `Official Receipt #${p.receipt_no}` : 'Official Receipt'}
                              />
                            )}
                            {p.proof_document_id && p.proof_document_id !== p.receipt_document_id && (
                              <DocumentPreviewModal
                                documentId={p.proof_document_id}
                                label="Proof"
                                title="Payment Proof"
                              />
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p style={{ color: 'var(--muted)', fontSize: '13px', margin: 0 }}>
                      No payment records found for this booking.
                    </p>
                  )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* 4. Verified by TL */}
            <div className={styles.accordionSection}>
              <button
                type="button"
                onClick={() => toggleSection('tlVerified')}
                aria-expanded={openSections.tlVerified}
                className={styles.accordionTrigger}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <h2 className={styles.cardTitle}>4. Verified by TL</h2>
                  <span
                    className={`${styles.statusBadge} ${
                      sub?.registration_tl_verified_at || sub?.tl_approved_at ? styles.badgeGreen : styles.badgeAmber
                    }`}
                    style={{ padding: '2px 9px', fontSize: '11px' }}
                  >
                    {sub?.registration_tl_verified_at
                      ? 'Registration TL Verified'
                      : sub?.tl_approved_at
                      ? 'OBF Signed by TL'
                      : 'Pending TL'}
                  </span>
                </div>
                <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--muted)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <motion.span
                    animate={{ rotate: openSections.tlVerified ? 180 : 0 }}
                    transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                    style={{ display: 'inline-block' }}
                  >
                    ▼
                  </motion.span>
                  <span>{openSections.tlVerified ? 'Hide' : 'Expand'}</span>
                </span>
              </button>

              <AnimatePresence initial={false}>
                {openSections.tlVerified && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                    style={{ overflow: 'hidden' }}
                  >
                    <div className={styles.accordionBody}>
                  <div className={styles.dataList}>
                    <div className={styles.dataRow}>
                      <span className={styles.dataLabel}>OBF Counter-Check:</span>
                      <span className={styles.dataValue} style={{ color: '#047857' }}>
                        {sub?.tl_approved_at
                          ? `Signed on ${new Date(sub.tl_approved_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' })}`
                          : 'Pending'}
                      </span>
                    </div>
                    {sub?.registration_tl_verified_at && (
                      <div className={styles.dataRow}>
                        <span className={styles.dataLabel}>Registration Verify:</span>
                        <span className={styles.dataValue} style={{ color: '#047857' }}>
                          {sub.registration_tl_verifier_name || 'Team Leader'} ·{' '}
                          {new Date(sub.registration_tl_verified_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}
                        </span>
                      </div>
                    )}
                    {sub?.registration_tl_comments && (
                      <div className={styles.dataRow}>
                        <span className={styles.dataLabel}>TL Comment:</span>
                        <span className={styles.dataValue} style={{ color: '#065f46' }}>
                          {sub.registration_tl_comments}
                        </span>
                      </div>
                    )}
                  </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* Right Column: Card 1 = SM Discount Verification, Card 2 = Stock Blocking Match */}
        <div className={styles.rightColumn}>
          {/* CARD 1: DISCOUNT VERIFICATION */}
          <motion.div
            className={`${styles.actionCard} ${isDiscountVerified ? styles.actionCardAllocated : isSmReview ? styles.actionCardReady : ''}`}
            variants={itemVariants}
          >
            <div className={styles.cardHeader} style={{ marginBottom: '12px', paddingBottom: '10px' }}>
              <h2 className={styles.cardTitle}>
                {isDiscountVerified ? 'Discount Verified & Approved' : 'Discount Verification & Approval'}
              </h2>
              {isDiscountVerified && (
                <span className={`${styles.statusBadge} ${styles.badgeGreen}`} style={{ padding: '3px 10px', fontSize: '11px' }}>
                  Verified
                </span>
              )}
            </div>

            <div className={styles.discountSummaryBox}>
              <div className={styles.discountRow}>
                <span className={styles.dataLabel}>SO Typed Discount:</span>
                <span className={styles.dataValue} style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a' }}>
                  ₹{initialRequested.toLocaleString('en-IN')}
                </span>
              </div>
              <div className={styles.discountRow}>
                <span className={styles.dataLabel}>Existing Customer:</span>
                <span className={styles.dataValue}>
                  {data.existing_customer === 'yes' ? 'Yes (Existing Toyota Owner)' : 'No / Not Marked'}
                </span>
              </div>
              {data.discount_notes && (
                <div className={styles.discountRow}>
                  <span className={styles.dataLabel}>SO Remarks:</span>
                  <span className={styles.dataValue}>{data.discount_notes}</span>
                </div>
              )}
              {(sub?.stock_block_unlocked_at || sub?.tl_approved_at) && (
                <div className={styles.discountRow}>
                  <span className={styles.dataLabel}>TL Approval &amp; Block Status:</span>
                  <span className={styles.dataValue} style={{ color: '#15803d', fontWeight: 700 }}>
                    Stock-Block Unlocked
                    {sub.tl_confirmed_delivery_date ? ` · Delivery ${sub.tl_confirmed_delivery_date}` : ''}
                    {sub.tl_special_request ? ' · Special Request' : ''}
                    {(sub.tl_second_choice_model || sub.tl_second_choice_suffix || sub.tl_second_choice_colour)
                      ? ` · 2nd Choice: ${[sub.tl_second_choice_model || data.model, sub.tl_second_choice_suffix, sub.tl_second_choice_colour].filter(Boolean).join(' ')}`
                      : ''}
                  </span>
                </div>
              )}
            </div>

            <AnimatePresence>
              {discountFeedback?.error && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  style={{
                    padding: '10px 14px',
                    borderRadius: '6px',
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    color: '#991b1b',
                    fontSize: '13px',
                    marginBottom: '12px',
                  }}
                >
                  {discountFeedback.error}
                </motion.div>
              )}
              {discountFeedback?.success && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  style={{
                    padding: '10px 14px',
                    borderRadius: '6px',
                    background: '#ecfdf5',
                    border: '1px solid #a7f3d0',
                    color: '#065f46',
                    fontSize: '13px',
                    fontWeight: 600,
                    marginBottom: '12px',
                  }}
                >
                  {discountFeedback.success}
                </motion.div>
              )}
            </AnimatePresence>

            {isDiscountVerified && !isRevisingDiscount ? (
              <div>
                <div className={styles.allocatedBadgeWrap} style={{ marginTop: 0 }}>
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#047857' }}>
                      SM Approved Discount / VAS
                    </div>
                    <div className={styles.allocatedVin} style={{ fontSize: '22px' }}>
                      ₹{Number(sub?.approved_discount || 0).toLocaleString('en-IN')}
                    </div>
                    <div style={{ fontSize: '12px', fontWeight: 650, color: '#065f46', marginTop: '4px' }}>
                      TKM: ₹{Math.round(Number(sub?.sm_tkm_share || 0)).toLocaleString('en-IN')} ·{' '}
                      Nippon: ₹{Math.round(Number(sub?.sm_nippon_share ?? sub?.approved_discount ?? 0)).toLocaleString('en-IN')} ·{' '}
                      {INVOICE_TREATMENT_META[normalizeInvoiceTreatment(sub?.discount_invoice_treatment)].shortLabel}
                      {' '}
                      (On Invoice: ₹{Math.round(Number(sub?.discount_invoice_deduction ?? sub?.approved_discount ?? 0)).toLocaleString('en-IN')} /{' '}
                      Off-Invoice: ₹{Math.round(Number(sub?.discount_off_invoice ?? 0)).toLocaleString('en-IN')})
                    </div>
                    {sub?.discount_verified_at && (
                      <div className={styles.allocatedMeta}>
                        Verified{' '}
                        {new Date(sub.discount_verified_at).toLocaleString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                        {sub.discount_verifier_name ? ` by ${sub.discount_verifier_name}` : ''}
                      </div>
                    )}
                    {sub?.discount_remarks && (
                      <div style={{ fontSize: '12px', color: '#065f46', marginTop: '6px' }}>
                        Note: {sub.discount_remarks}
                      </div>
                    )}
                  </div>
                </div>

                {isSmReview && (
                  <button
                    type="button"
                    onClick={() => setIsRevisingDiscount(true)}
                    className={styles.secondaryBtn}
                    style={{ marginTop: '12px' }}
                  >
                    Revise Verified Split / Discount
                  </button>
                )}
              </div>
            ) : isSmReview || isRevisingDiscount ? (
              <div>
                <SmDiscountSplitControl
                  key={`wb-${booking.id}-${booking.revision}-${isRevisingDiscount ? 'edit' : 'init'}-${matchedMatrix?.id || 'nomatrix'}`}
                  discountItemsRaw={sub?.discount_items ?? savedRegS2?.discount_items ?? data.discount_items}
                  soTypedDiscount={soTypedDiscount}
                  matchedMatrix={matchedMatrix}
                  initialApprovedDiscount={
                    sub?.approved_discount !== null && sub?.approved_discount !== undefined
                      ? Number(sub.approved_discount)
                      : undefined
                  }
                  initialTkmShare={
                    sub?.sm_tkm_share !== null && sub?.sm_tkm_share !== undefined
                      ? Number(sub.sm_tkm_share)
                      : undefined
                  }
                  initialNipponShare={
                    sub?.sm_nippon_share !== null && sub?.sm_nippon_share !== undefined
                      ? Number(sub.sm_nippon_share)
                      : undefined
                  }
                  initialAuthorityTier={sub?.sm_authority_tier}
                  initialKittyDelta={
                    sub?.sm_kitty_delta !== null && sub?.sm_kitty_delta !== undefined
                      ? Number(sub.sm_kitty_delta)
                      : undefined
                  }
                  initialClaimProofStatus={sub?.sm_claim_proof_status}
                  initialInvoiceTreatment={sub?.discount_invoice_treatment}
                  initialInvoiceDeduction={
                    sub?.discount_invoice_deduction !== null &&
                    sub?.discount_invoice_deduction !== undefined
                      ? Number(sub.discount_invoice_deduction)
                      : undefined
                  }
                  initialExistingCustomer={existingCustomer}
                  initialRemarks={discountRemarks}
                  isVerified={false}
                  isPending={isPendingTransition}
                  onApprove={handleVerifySplitDiscount}
                  secondaryActionSlot={
                    isRevisingDiscount ? (
                      <button
                        type="button"
                        onClick={() => setIsRevisingDiscount(false)}
                        className={styles.secondaryBtn}
                      >
                        Cancel Revision
                      </button>
                    ) : undefined
                  }
                />
              </div>
            ) : isProgressedToBo ? (
              <p style={{ fontSize: '13px', color: '#047857', margin: 0 }}>
                Progressed prior to SM Discount Verification ({booking.state.toUpperCase()}). SM deal approval and chassis allotment were already completed.
              </p>
            ) : (
              <p style={{ fontSize: '13px', color: 'var(--muted)', margin: 0 }}>
                Discount review is available once the Team Leader forwards this file to Sales Manager review.
              </p>
            )}
          </motion.div>

          {/* CARD 2: STOCK BLOCKING MATCH BY ORDER ID */}
          <motion.div
            className={`${styles.actionCard} ${hasStockMatch ? styles.actionCardAllocated : ''}`}
            variants={itemVariants}
          >
            <div className={styles.cardHeader} style={{ marginBottom: '12px', paddingBottom: '10px' }}>
              <h2 className={styles.cardTitle}>Stock Blocking Match</h2>
              <span className={`${styles.statusBadge} ${hasStockMatch ? styles.badgeGreen : styles.badgeAmber}`} style={{ padding: '3px 10px', fontSize: '11px' }}>
                {hasStockMatch ? (sub?.stock_blocked_at ? 'Matched by Order ID' : 'VIN Assigned') : 'Awaiting Stock Block'}
              </span>
            </div>

            <div className={styles.discountSummaryBox} style={{ marginBottom: '12px' }}>
              <div className={styles.discountRow}>
                <span className={styles.dataLabel}>Match Key (Order ID):</span>
                <span className={`${styles.dataValue} ${styles.monoCode}`}>
                  {data.booking_number || 'Not Assigned'}
                </span>
              </div>
              {sub?.stock_block_source && (
                <div className={styles.discountRow}>
                  <span className={styles.dataLabel}>Allotment Source:</span>
                  <span className={styles.dataValue}>
                    {sub.stock_block_source === 'manual_fallback' ? 'Manual SM Fallback' : 'Stock Blocking Application'}
                  </span>
                </div>
              )}
              {sub?.stock_block_ref && (
                <div className={styles.discountRow}>
                  <span className={styles.dataLabel}>Block Reference:</span>
                  <span className={`${styles.dataValue} ${styles.monoCode}`}>{sub.stock_block_ref}</span>
                </div>
              )}
            </div>

            {hasStockMatch ? (
              <div>
                <div className={styles.allocatedBadgeWrap} style={{ marginTop: 0 }}>
                  <img
                    src="/images/verified.png"
                    alt="Verified Signatory Stamp"
                    className={styles.verifiedStamp}
                  />
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#047857' }}>
                      Matched VIN / Chassis
                    </div>
                    <div className={styles.allocatedVin}>{currentChassis}</div>
                    {sub?.engine_no && (
                      <div className={styles.allocatedMeta}>
                        Engine No: <strong className={styles.monoCode}>{sub.engine_no}</strong>
                      </div>
                    )}
                    {(sub?.stock_blocked_at || sub?.allocated_at) && (
                      <div className={styles.allocatedMeta}>
                        {sub?.stock_blocked_at ? 'Blocked' : 'Allocated'}{' '}
                        {new Date((sub.stock_blocked_at || sub.allocated_at)!).toLocaleString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                        {sub.allocator_name ? ` · ${sub.allocator_name}` : ''}
                      </div>
                    )}
                  </div>
                </div>

                <div className={styles.handoverBox}>
                  {isProgressedToBo ? (
                    <>
                      <strong>Current Stage: Back Office Coordination</strong>
                      <p style={{ margin: '4px 0 0' }}>
                        Vehicle allotment, SM discount approval, and balance verification are complete. This file is progressing through Back Office &amp; downstream departments.
                      </p>
                    </>
                  ) : isAllocated ? (
                    <>
                      <strong>Current Stage: VIN Allocated · Balance &amp; BO Handover</strong>
                      <p style={{ margin: '4px 0 0' }}>
                        {hasVerifiedPostAdvance
                          ? 'Bank DO or customer part payment is verified with Cashier Receipt. You can hand this file over to Back Office now.'
                          : 'Awaiting customer intimation and Cashier Official Receipt verification for Bank DO or part payment before handing over to Back Office.'}
                      </p>
                      <div style={{ marginTop: '10px', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                        {hasVerifiedPostAdvance ? (
                          <form action={boHandoverAction} style={{ margin: 0 }}>
                            <input type="hidden" name="operation" value={boOpId} />
                            <input type="hidden" name="booking" value={booking.id} />
                            <input type="hidden" name="revision" value={booking.revision} />
                            <button type="submit" disabled={isHandoverPending} className={styles.primaryButton} style={{ padding: '8px 14px', fontSize: '13px' }}>
                              {isHandoverPending ? 'Handing over...' : 'Hand Over to Back Office →'}
                            </button>
                            {boState.error && (
                              <div style={{ fontSize: '12px', color: '#991b1b', marginTop: '6px' }}>{boState.error}</div>
                            )}
                          </form>
                        ) : (
                          <Link href={`/bookings/${booking.id}${asQuery}`} className={styles.secondaryBtn} style={{ width: 'auto' }}>
                            Open Customer File (DO / Part Payments) →
                          </Link>
                        )}
                      </div>
                    </>
                  ) : isDiscountVerified ? (
                    <>
                      <strong>Current Stage: Ready for Back Office</strong>
                      <p style={{ margin: '4px 0 0' }}>
                        Both SM discount approval and Stock Block VIN match are complete.
                      </p>
                    </>
                  ) : (
                    <>
                      <strong>Action Needed: Verify Discount Above</strong>
                      <p style={{ margin: '4px 0 0' }}>
                        Vehicle VIN has been matched automatically by Order ID. Verify and approve the customer discount above to advance this file.
                      </p>
                    </>
                  )}
                </div>
                {primaryPostAdvance && (
                  <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid #f1f5f9' }}>
                    <div className={styles.dataRow}>
                      <span className={styles.dataLabel}>
                        {primaryPostAdvance.payment_type === 'loan_disbursement' ? 'Bank DO / Loan:' : 'Part Payments:'}
                      </span>
                      <span className={styles.dataValue} style={{ fontWeight: 700, color: hasVerifiedPostAdvance ? '#047857' : '#b45309' }}>
                        {hasVerifiedPostAdvance
                          ? `₹${verifiedPostAdvanceTotal.toLocaleString('en-IN')} Verified (${verifiedPostAdvance.length} Receipt${verifiedPostAdvance.length > 1 ? 's' : ''})`
                          : `₹${Number(primaryPostAdvance.amount).toLocaleString('en-IN')} (Awaiting Cashier)`}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <p style={{ fontSize: '13px', color: 'var(--muted)', margin: 0, lineHeight: 1.45 }}>
                  When the external Stock Blocking application blocks a vehicle for Order ID{' '}
                  <strong className={styles.monoCode}>{data.booking_number || 'N/A'}</strong>, its VIN/Chassis and Engine No. appear here automatically.
                </p>

                {data.booking_number && (
                  <form onSubmit={handleQuickStockSync} style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px', background: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#334155' }}>
                      Quick Order-ID Stock Block Match (Simulator)
                    </div>
                    <input
                      required
                      value={quickSyncVin}
                      onChange={(e) => setQuickSyncVin(e.target.value.toUpperCase())}
                      placeholder="VIN / Chassis (e.g. MBJ11AB40P0009821)"
                      className={styles.vinInput}
                      style={{ fontSize: '13px', padding: '8px 10px' }}
                    />
                    <input
                      value={quickSyncEngine}
                      onChange={(e) => setQuickSyncEngine(e.target.value.toUpperCase())}
                      placeholder="Engine No. (optional, e.g. M20A-E009821)"
                      className={styles.numberInput}
                      style={{ fontSize: '12.5px', fontWeight: 600 }}
                    />
                    {quickSyncFeedback?.error && (
                      <div style={{ fontSize: '12px', color: '#991b1b' }}>{quickSyncFeedback.error}</div>
                    )}
                    {quickSyncFeedback?.success && (
                      <div style={{ fontSize: '12px', color: '#065f46', fontWeight: 600 }}>{quickSyncFeedback.success}</div>
                    )}
                    <button
                      type="submit"
                      disabled={isPendingTransition || !quickSyncVin.trim()}
                      className={styles.secondaryBtn}
                      style={{ background: '#1d4ed8', color: '#ffffff', borderColor: '#1d4ed8' }}
                    >
                      {isPendingTransition ? 'Matching...' : `Match Stock Block for ${data.booking_number}`}
                    </button>
                  </form>
                )}

                {isSmReview && isDiscountVerified ? (
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowFallbackForm(!showFallbackForm)}
                      className={styles.fallbackToggle}
                    >
                      <span>Manual / Emergency VIN Override (Fallback)</span>
                      <span>{showFallbackForm ? 'Hide' : 'Expand'}</span>
                    </button>

                    {showFallbackForm && (
                      <form action={formAction} className={styles.allocationForm}>
                        <input type="hidden" name="booking" value={booking.id} />
                        <input type="hidden" name="revision" value={booking.revision} />
                        <input type="hidden" name="return_to" value="sm_desk" />
                        <input type="hidden" name="as" value={asParam || 'sm'} />

                        {formState.error && (
                          <div style={{ fontSize: '12px', color: '#991b1b' }}>{formState.error}</div>
                        )}

                        <div className={styles.inputGroup}>
                          <label className={styles.inputLabel} htmlFor="allocation_ref">
                            Manual VIN / Chassis Override *
                          </label>
                          <input
                            id="allocation_ref"
                            name="allocation_ref"
                            required
                            placeholder="e.g. MBJ11AB40P000982"
                            value={allocationRef}
                            onChange={(e) => setAllocationRef(e.target.value.toUpperCase())}
                            className={styles.vinInput}
                            maxLength={50}
                          />
                        </div>

                        <button
                          type="submit"
                          disabled={isFallbackPending || !allocationRef.trim()}
                          className={styles.secondaryBtn}
                        >
                          {isFallbackPending ? 'Applying Override...' : 'Apply Manual VIN Override'}
                        </button>
                      </form>
                    )}
                  </div>
                ) : isSmReview ? (
                  <div style={{ fontSize: '12px', color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '9px 12px' }}>
                    Verify and sign off the customer discount above before manual VIN override or allocation is permitted.
                  </div>
                ) : null}
              </div>
            )}

            {stockEvents.length > 0 && (
              <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: '1px solid #f1f5f9' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)', marginBottom: '6px' }}>
                  Recent Stock Events ({stockEvents.length})
                </div>
                {stockEvents.slice(0, 3).map((ev) => (
                  <div key={ev.id} style={{ fontSize: '12px', display: 'flex', justifyContent: 'space-between', padding: '4px 0', color: '#334155' }}>
                    <span className={styles.monoCode}>{ev.vin_chassis || ev.order_id}</span>
                    <span>{ev.event_type} · {ev.match_status}</span>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        </div>
      </div>
      </fieldset>

    </motion.div>
  );
}
