'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { DatePickerPopover } from '@/components/ui/date-picker-popover';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { SearchSelect } from '@/components/search-select';
import { DiscountBreakdownBox } from '@/components/bookings/discount-breakdown-box';
import { formatHypothecation, parseHypothecation, useBankBranchRegistry } from '@/lib/bank-branch-store';
import { resolveDiscountBoxCatalog, type SmMonthlyMatrixRow } from '@/modules/bookings/discounts';
import {
  defaultColourChoices,
  defaultSuffixChoices,
  modelColours,
  modelSuffixes,
  toyotaModels,
} from '@/modules/bookings/options';
import { toast } from '@/components/toast';
import { bookingDocumentsEndpoint } from '@/lib/role-url';
import {
  DELIVERY_TIME_SLOTS,
  KERALA_RTO_OPTIONS,
  calculateAutoTcs,
  getMissingRegistrationApprovalFields,
  join4AddressLines,
  type RegistrationStage1Data,
  type RegistrationStage2Data,
} from '@/modules/bookings/registration';
import {
  saveRegistrationStage1Action,
  saveRegistrationStage2Action,
  sendRegistrationToTLAction,
} from '@/modules/bookings/actions';
import styles from './registration-flow-modal.module.css';

interface DocRef {
  id: string;
  filename: string;
  version: number;
}

interface VerifiedPaymentLine {
  id: string;
  receipt_no?: string | null;
  payment_method: string;
  amount: number | string;
  created_at: string;
}

interface RegistrationFlowModalProps {
  bookingId: string;
  revision: number;
  orderNumber: string;
  customerLabel: string;
  canOpen: boolean;
  canEdit: boolean;
  isManagerView?: boolean;
  isTlView?: boolean;
  unlocked: boolean;
  unlockReason: string;
  stage1SavedAt?: string | null;
  stage2SavedAt?: string | null;
  editedBySmName?: string | null;
  sentToTlAt?: string | null;
  tlVerifiedAt?: string | null;
  tlVerifierName?: string | null;
  tlComments?: string | null;
  sentToSmAt?: string | null;
  canSendToTl?: boolean;
  defaultStage1: RegistrationStage1Data;
  defaultStage2: RegistrationStage2Data;
  aadhaarDoc: DocRef | null;
  panDoc: DocRef | null;
  customerPhotoDoc: DocRef | null;
  dlDoc?: DocRef | null;
  verifiedPayments: VerifiedPaymentLine[];
  accessoriesBillB: number;
  asRole?: string;
  compactButtonOnly?: boolean;
  onOpenChange?: (open: boolean) => void;
  discountMatrices?: readonly SmMonthlyMatrixRow[];
  bankSuggestions?: readonly string[];
  branchSuggestions?: readonly string[];
}

function inr(v: number): string {
  return `₹${Math.round(v || 0).toLocaleString('en-IN')}`;
}

export function RegistrationFlowModal({
  bookingId,
  revision,
  orderNumber,
  customerLabel,
  canOpen,
  canEdit,
  isManagerView = false,
  isTlView = false,
  unlocked,
  unlockReason,
  stage1SavedAt,
  stage2SavedAt,
  editedBySmName,
  sentToTlAt,
  tlVerifiedAt,
  tlVerifierName,
  tlComments,
  sentToSmAt,
  canSendToTl = false,
  defaultStage1,
  defaultStage2,
  aadhaarDoc,
  panDoc,
  customerPhotoDoc: initialPhotoDoc,
  dlDoc: initialDlDoc = null,
  verifiedPayments,
  accessoriesBillB,
  asRole = 'so',
  compactButtonOnly = false,
  defaultOpen = false,
  onOpenChange,
  discountMatrices,
  bankSuggestions = [],
  branchSuggestions = [],
}: RegistrationFlowModalProps & { defaultOpen?: boolean }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(() => Boolean(defaultOpen && unlocked && canOpen));

  useEffect(() => {
    onOpenChange?.(open);
    return () => onOpenChange?.(false);
  }, [open, onOpenChange]);
  const [step, setStep] = useState<1 | 2>(stage1SavedAt && !stage2SavedAt ? 2 : 1);

  const [uploadedPhotoDoc, setUploadedPhotoDoc] = useState<DocRef | null>(null);
  const [uploadedDlDoc, setUploadedDlDoc] = useState<DocRef | null>(null);
  const photoDoc = uploadedPhotoDoc ?? initialPhotoDoc;
  const dlDoc = uploadedDlDoc ?? initialDlDoc;
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadingDl, setUploadingDl] = useState(false);
  const [currentRevision, setCurrentRevision] = useState(revision);
  const [localStage1Done, setLocalStage1Done] = useState(false);
  const [localStage2Done, setLocalStage2Done] = useState(false);
  const stage1Done = localStage1Done || Boolean(stage1SavedAt);
  const stage2Done = localStage2Done || Boolean(stage2SavedAt);
  const [localSentToTl, setLocalSentToTl] = useState(false);

  const isSentToTl = localSentToTl || Boolean(sentToTlAt);
  const isTlVerified = Boolean(tlVerifiedAt);
  const isSentToSm = Boolean(sentToSmAt);

  const [s1, setS1] = useState<RegistrationStage1Data>(defaultStage1);
  const [s2, setS2] = useState<RegistrationStage2Data>(defaultStage2);
  const [tcsAutoSync, setTcsAutoSync] = useState(true);
  const [extraComplimentarySlots, setExtraComplimentarySlots] = useState<number>(1);

  const activeStage1 = open ? s1 : defaultStage1;
  const activeStage2 = open ? s2 : defaultStage2;

  const currentStage1BankBranch = parseHypothecation(
    activeStage1.hypothecation,
    activeStage1.hypothecation_bank,
    activeStage1.hypothecation_branch,
  );
  const { bankOptions, branchOptions, rememberBank, rememberBranch } = useBankBranchRegistry({
    serverBanks: bankSuggestions,
    serverBranches: branchSuggestions,
    selectedBank: currentStage1BankBranch.bank,
    includeCashOption: true,
  });

  const missingFields = useMemo(
    () =>
      getMissingRegistrationApprovalFields({
        stage1: activeStage1,
        stage2: activeStage2,
        hasAadhaar: Boolean(aadhaarDoc),
        hasPan: Boolean(panDoc),
        hasCustomerPhoto: Boolean(photoDoc),
        hasDrivingLicence: Boolean(dlDoc),
      }),
    [activeStage1, activeStage2, aadhaarDoc, panDoc, photoDoc, dlDoc],
  );

  const totalPaymentsD = useMemo(
    () => verifiedPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0),
    [verifiedPayments],
  );

  const totalA = useMemo(
    () =>
      (Number(s2.ex_showroom) || 0) +
      (Number(s2.tcs) || 0) +
      (Number(s2.insurance) || 0) +
      (Number(s2.road_tax) || 0) +
      (Number(s2.extended_warranty) || 0) +
      (Number(s2.smiles) || 0) +
      (Number(s2.rto_fees) || 0) +
      (Number(s2.fastag) || 0) +
      (Number(s2.vtd) || 0) +
      (Number(s2.basic_acc) || 0) +
      (Number(s2.temp_fee) || 0),
    [s2],
  );
  const grandTotalC = totalA + (Number(accessoriesBillB) || 0);
  const totalWithDiscountF = totalPaymentsD + (Number(s2.discounts_e) || 0);
  const excessRefund = grandTotalC > 0 && totalWithDiscountF > grandTotalC ? totalWithDiscountF - grandTotalC : 0;
  const complimentaryTotalG = useMemo(
    () =>
      (Number(s2.cash_vas_amount) || 0) +
      s2.complimentary_items.reduce((sum, item) => sum + (Number(item.amount) || 0), 0),
    [s2.cash_vas_amount, s2.complimentary_items],
  );
  const grandComplimentaryTotal = complimentaryTotalG + (Number(s2.additional_discount) || 0);

  async function handleKycUpload(kind: 'customer_photo' | 'driving_licence', file: File | null) {
    const isPhoto = kind === 'customer_photo';
    const isBusy = isPhoto ? uploadingPhoto : uploadingDl;
    if (!file || isBusy) return;

    if (isPhoto) setUploadingPhoto(true);
    else setUploadingDl(true);

    const docTitle = isPhoto ? 'Customer Photo' : 'Driving Licence';
    try {
      const form = new FormData();
      form.set('booking', bookingId);
      form.set('revision', String(currentRevision));
      form.set('operation', crypto.randomUUID());
      form.set('kind', kind);
      form.set('file', file);

      const res = await fetch(bookingDocumentsEndpoint(), { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok || !data.documentId) {
        toast.error(data.error || `Could not upload ${docTitle} (PDF, JPEG, or PNG).`);
        return;
      }
      if (typeof data.revision === 'number') {
        setCurrentRevision(data.revision);
      }
      const nextRef: DocRef = {
        id: data.documentId,
        filename: data.document?.filename || file.name,
        version: data.document?.version || 1,
      };
      if (isPhoto) {
        setUploadedPhotoDoc(nextRef);
        setS1((prev) => ({ ...prev, customer_photo_document_id: data.documentId }));
      } else {
        setUploadedDlDoc(nextRef);
        setS1((prev) => ({ ...prev, driving_licence_document_id: data.documentId }));
      }
      toast.success(`${docTitle} uploaded.`);
      router.refresh();
    } catch {
      toast.error(`Upload interrupted. Retry uploading ${docTitle}.`);
    } finally {
      if (isPhoto) setUploadingPhoto(false);
      else setUploadingDl(false);
    }
  }

  function handleSaveStage1(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || isPending) return;
    if (!photoDoc || !aadhaarDoc || !panDoc || !dlDoc) {
      toast.error('Customer Photo, Aadhaar, PAN, and Driving Licence are all mandatory before saving Stage 1.');
      return;
    }

    startTransition(async () => {
      const resolvedBankBranch = parseHypothecation(s1.hypothecation, s1.hypothecation_bank, s1.hypothecation_branch);
      if (resolvedBankBranch.bank) rememberBank(resolvedBankBranch.bank);
      if (resolvedBankBranch.branch) rememberBranch(resolvedBankBranch.bank, resolvedBankBranch.branch);
      const formattedHypo =
        formatHypothecation(resolvedBankBranch.bank, resolvedBankBranch.branch) || s1.hypothecation;
      const pLines = [
        s1.perm_addr_1 || '',
        s1.perm_addr_2 || '',
        s1.perm_addr_3 || '',
        s1.perm_addr_4 || '',
      ];
      const permJoined = join4AddressLines(pLines) || s1.permanent_address;
      const tLines = s1.temporary_same_as_permanent
        ? pLines
        : [s1.temp_addr_1 || '', s1.temp_addr_2 || '', s1.temp_addr_3 || '', s1.temp_addr_4 || ''];
      const tempJoined = s1.temporary_same_as_permanent
        ? permJoined
        : join4AddressLines(tLines) || s1.temporary_address;
      const res = await saveRegistrationStage1Action({
        bookingId,
        payload: {
          ...s1,
          perm_addr_1: pLines[0],
          perm_addr_2: pLines[1],
          perm_addr_3: pLines[2],
          perm_addr_4: pLines[3],
          permanent_address: permJoined,
          temp_addr_1: tLines[0],
          temp_addr_2: tLines[1],
          temp_addr_3: tLines[2],
          temp_addr_4: tLines[3],
          temporary_address: tempJoined,
          temporary_pin: s1.temporary_same_as_permanent ? s1.permanent_pin : s1.temporary_pin,
          mobile_fastag: s1.mobile_aadhaar,
          hypothecation: formattedHypo,
          hypothecation_bank: resolvedBankBranch.bank,
          hypothecation_branch: resolvedBankBranch.branch,
          customer_photo_document_id: photoDoc.id,
          driving_licence_document_id: dlDoc.id,
        },
        asRole,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setLocalStage1Done(true);
      if (asRole === 'so') {
        setLocalSentToTl(false);
      }
      setCurrentRevision((prev) => prev + 1);
      const nextTaxiPvt = s1.insurance_usage === 'taxi' ? 'Taxi' : 'Private';
      setS2((prev) => ({
        ...prev,
        taxi_pvt: nextTaxiPvt,
      }));
      if (
        stage2Done &&
        (Number(s2.ex_showroom) || 0) > 0 &&
        (Number(s2.road_tax) || 0) > 0 &&
        (Number(s2.rto_fees) || 0) > 0 &&
        (Number(s2.fastag) || 0) > 0 &&
        s2.no_of_vehicle.trim() &&
        s2.source_of_enquiry.trim() &&
        (s1.insurance_provider !== 'nippon' || (Number(s2.insurance) || 0) > 0)
      ) {
        await saveRegistrationStage2Action({
          bookingId,
          payload: {
            ...s2,
            taxi_pvt: nextTaxiPvt,
            total_a: totalA,
          },
          asRole,
        });
      }
      toast.success(res.message || 'Stage 1 saved.');
      setStep(2);
      router.refresh();
    });
  }

  function handleSaveStage2(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || isPending) return;
    startTransition(async () => {
      const res = await saveRegistrationStage2Action({
        bookingId,
        payload: {
          ...s2,
          total_a: totalA,
        },
        asRole,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setLocalStage2Done(true);
      if (asRole === 'so') {
        setLocalSentToTl(false);
      }
      setCurrentRevision((prev) => prev + 1);
      toast.success(res.message || 'Stage 2 saved cleanly.');
      setOpen(false);
      router.refresh();
    });
  }

  function handleSendToTl() {
    if (!canSendToTl || isPending) return;
    if (missingFields.length > 0) {
      toast.error(`Complete all mandatory fields before sending to TL: ${missingFields.join(', ')}`);
      return;
    }
    startTransition(async () => {
      const res = await sendRegistrationToTLAction({
        bookingId,
        asRole,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setLocalSentToTl(true);
      toast.success(res.message || 'Registration forwarded to Team Leader.');
      router.refresh();
    });
  }

  function updateStage2Price(
    field:
      | 'ex_showroom'
      | 'tcs'
      | 'insurance'
      | 'road_tax'
      | 'extended_warranty'
      | 'smiles'
      | 'rto_fees'
      | 'fastag'
      | 'vtd'
      | 'basic_acc'
      | 'temp_fee'
      | 'discounts_e'
      | 'cash_vas_amount'
      | 'additional_discount',
    rawVal: string,
  ) {
    const val = Math.max(0, Number(rawVal) || 0);
    setS2((prev) => {
      const next = { ...prev, [field]: val };
      if (field === 'ex_showroom' && tcsAutoSync) {
        next.tcs = calculateAutoTcs(val);
      }
      if (field === 'tcs') {
        setTcsAutoSync(false);
      }
      return next;
    });
  }

  if (!canOpen || (!unlocked && !stage1Done && !stage2Done)) return null;

  const actionButton = (
    <button
      type="button"
      disabled={!unlocked}
      onClick={() => {
        setS1(defaultStage1);
        setS2(defaultStage2);
        setStep(stage1Done && !stage2Done ? 2 : 1);
        setOpen(true);
      }}
      className={
        !unlocked
          ? styles.triggerBtnDisabled
          : stage2Done && !compactButtonOnly
          ? styles.triggerBtnSecondary
          : styles.triggerBtn
      }
    >
      {!unlocked
        ? 'Registration Locked'
        : isManagerView
        ? canEdit
          ? 'Review / Edit Registration →'
          : 'View Registration →'
        : isTlView
        ? 'Review & Edit Full Registration →'
        : stage2Done
        ? 'Edit Registration'
        : stage1Done
        ? 'Continue Stage 2 (Ledger) →'
        : 'Move to Registration →'}
    </button>
  );

  return (
    <>
      {compactButtonOnly ? (
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {actionButton}
          {unlocked && stage1Done && stage2Done && canSendToTl && !isSentToTl && (
            <button
              type="button"
              disabled={isPending || missingFields.length > 0}
              title={missingFields.length > 0 ? `Missing: ${missingFields.join(', ')}` : undefined}
              onClick={handleSendToTl}
              className={styles.triggerBtn}
            >
              {isPending ? 'Sending...' : 'Send to TL →'}
            </button>
          )}
        </div>
      ) : (
        <div className={`${styles.triggerRow} ${!unlocked ? styles.triggerRowLocked : ''}`}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h3 className={styles.triggerTitle}>Customer Registration &amp; Ledger</h3>
              {isSentToSm ? (
                <span className={styles.badgeDone}>Verified &amp; Sent to SM</span>
              ) : isTlVerified ? (
                <span className={styles.badgeDone}>TL Verified</span>
              ) : isSentToTl ? (
                <span className={styles.badgeProgress}>Sent to TL · Awaiting Verify</span>
              ) : stage2Done ? (
                <span className={styles.badgeDone}>Stage 1 &amp; 2 Complete</span>
              ) : stage1Done ? (
                <span className={styles.badgeProgress}>Stage 1 Saved · Stage 2 Pending</span>
              ) : null}
              {editedBySmName && (
                <span className={styles.badgeProgress}>Reviewed by {editedBySmName}</span>
              )}
            </div>
            <p className={styles.triggerSub}>
              {!unlocked
                ? unlockReason
                : isTlVerified && tlVerifierName
                ? `Verified by ${tlVerifierName}${tlComments ? ` · Note: "${tlComments}"` : ''} · Delivery: ${s1.delivery_date || '—'} · Total (A): ${inr(totalA)}`
                : stage2Done
                ? `Delivery: ${s1.delivery_date || '—'} ${s1.delivery_time || ''} · Total (A): ${inr(totalA)} · RTO: ${s1.rto_name || '—'}`
                : stage1Done
                ? `RTO: ${s1.rto_name} · Delivery: ${s1.delivery_date} ${s1.delivery_time} — Continue to Stage 2 Pricing (TCS, Ex-Showroom).`
                : isManagerView
                ? canEdit
                  ? 'View or edit SO-submitted Registration details & Customer Ledger pricing.'
                  : 'Read-only view of SO-entered & TL-verified Registration details.'
                : isTlView
                ? 'Review or edit SO-entered Registration details and verify before forwarding to SM.'
                : 'Allotted & payment verified. Complete Stage 1 (Registration to Insurance + Delivery) and Stage 2 (Prices & TCS).'}
            </p>
          </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {actionButton}

            {unlocked && stage1Done && stage2Done && canSendToTl && !isSentToTl && (
              <button
                type="button"
                disabled={isPending || missingFields.length > 0}
                title={missingFields.length > 0 ? `Missing: ${missingFields.join(', ')}` : undefined}
                onClick={handleSendToTl}
                className={styles.triggerBtn}
              >
                {isPending ? 'Sending...' : 'Send to TL →'}
              </button>
            )}
          </div>
          {unlocked && stage1Done && stage2Done && canSendToTl && !isSentToTl && missingFields.length > 0 && (
            <div style={{ flexBasis: '100%', width: '100%', marginTop: 6, padding: '8px 10px', borderRadius: 6, background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: 12 }}>
              <strong>Fill all mandatory KYC, Cost &amp; Discount fields before Send to TL:</strong>{' '}
              {missingFields.join(', ')}
            </div>
          )}
        </div>
      )}

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className={styles.backdrop}
            role="dialog"
            aria-modal="true"
            aria-label="Customer Registration Two-Stage Form"
            onClick={() => setOpen(false)}
          >
          <div className={styles.dialog} onClick={(e) => e.stopPropagation()}>
            <div className={styles.dialogHeader}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 15, color: '#0f172a' }}>
                    Registration · #{orderNumber} · {customerLabel}
                  </strong>
                  {isManagerView && (
                    <span className={canEdit ? styles.badgeProgress : styles.badgeDone}>
                      {canEdit ? 'Manager Editable' : 'Read-Only · TL Verified Copy'}
                    </span>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div className={styles.stepTabs}>
                  <button
                    type="button"
                    className={`${styles.stepTab} ${step === 1 ? styles.stepTabActive : ''}`}
                    onClick={() => setStep(1)}
                  >
                    1. Registration &amp; Insurance
                  </button>
                  <button
                    type="button"
                    className={`${styles.stepTab} ${step === 2 ? styles.stepTabActive : ''}`}
                    disabled={!stage1Done}
                    title={!stage1Done ? 'Save Stage 1 first' : undefined}
                    onClick={() => stage1Done && setStep(2)}
                  >
                    2. Prices &amp; TCS
                  </button>
                </div>
              </div>
            </div>

            {step === 1 ? (
              <form id="reg-stage-1-form" onSubmit={handleSaveStage1} style={{ display: 'contents' }}>
                <div className={styles.dialogBody}>
                  {/* Mandatory Documents Check */}
                  <div className={styles.sectionBox}>
                    <div className={styles.sectionTitleRow}>
                      <h4 className={styles.sectionTitle}>KYC DOCUMENTS</h4>
                    </div>
                    <div className={styles.docStrip}>
                      <div className={photoDoc ? styles.docCardOk : styles.docCardPending}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ fontSize: 12.5 }}>1. Customer Photo *</strong>
                          <span className={photoDoc ? styles.badgeDone : styles.badgeProgress}>
                            {uploadingPhoto ? 'Uploading...' : photoDoc ? 'Attached' : 'Mandatory'}
                          </span>
                        </div>
                        <span style={{ fontSize: 11.5, color: '#475569' }}>
                          {photoDoc ? photoDoc.filename : 'Passport photo (JPEG / PNG / PDF)'}
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          {photoDoc && (
                            <DocumentPreviewModal documentId={photoDoc.id} label="Preview" title="Customer Photo" />
                          )}
                          {canEdit && (
                            <label style={{ fontSize: 11.5, fontWeight: 700, color: '#0f766e', cursor: 'pointer' }}>
                              {photoDoc ? 'Replace' : 'Upload Photo *'}
                              <input
                                type="file"
                                accept="image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf"
                                style={{ display: 'none' }}
                                disabled={uploadingPhoto}
                                onChange={(e) => handleKycUpload('customer_photo', e.target.files?.[0] || null)}
                              />
                            </label>
                          )}
                        </div>
                      </div>

                      <div className={aadhaarDoc ? styles.docCardOk : styles.docCardPending}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ fontSize: 12.5 }}>2. Aadhaar Card *</strong>
                          <span className={aadhaarDoc ? styles.badgeDone : styles.badgeProgress}>
                            {aadhaarDoc ? 'Verified' : 'Missing'}
                          </span>
                        </div>
                        <span style={{ fontSize: 11.5, color: '#475569' }}>
                          {aadhaarDoc ? aadhaarDoc.filename : 'Not on file'}
                        </span>
                        {aadhaarDoc && (
                          <DocumentPreviewModal documentId={aadhaarDoc.id} label="Preview" title="Aadhaar Card" />
                        )}
                      </div>

                      <div className={panDoc ? styles.docCardOk : styles.docCardPending}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ fontSize: 12.5 }}>3. PAN Card *</strong>
                          <span className={panDoc ? styles.badgeDone : styles.badgeProgress}>
                            {panDoc ? 'Verified' : 'Missing'}
                          </span>
                        </div>
                        <span style={{ fontSize: 11.5, color: '#475569' }}>
                          {panDoc ? panDoc.filename : 'Not on file'}
                        </span>
                        {panDoc && (
                          <DocumentPreviewModal documentId={panDoc.id} label="Preview" title="PAN Card" />
                        )}
                      </div>

                      <div className={dlDoc ? styles.docCardOk : styles.docCardPending}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ fontSize: 12.5 }}>4. Driving Licence *</strong>
                          <span className={dlDoc ? styles.badgeDone : styles.badgeProgress}>
                            {uploadingDl ? 'Uploading...' : dlDoc ? 'Attached' : 'Mandatory'}
                          </span>
                        </div>
                        <span style={{ fontSize: 11.5, color: '#475569' }}>
                          {dlDoc ? dlDoc.filename : 'DL copy (PDF / JPEG / PNG)'}
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          {dlDoc && (
                            <DocumentPreviewModal documentId={dlDoc.id} label="Preview" title="Driving Licence" />
                          )}
                          {canEdit && (
                            <label style={{ fontSize: 11.5, fontWeight: 700, color: '#0f766e', cursor: 'pointer' }}>
                              {dlDoc ? 'Replace' : 'Upload DL *'}
                              <input
                                type="file"
                                accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
                                style={{ display: 'none' }}
                                disabled={uploadingDl}
                                onChange={(e) => handleKycUpload('driving_licence', e.target.files?.[0] || null)}
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* REGISTRATION Box */}
                  <div className={styles.sectionBox}>
                    <h4 className={styles.sectionTitle}>Registration Details</h4>
                    <div className={styles.grid3}>
                      <label className={styles.fieldLabel}>
                        Customer Name (Registered) *
                        <input
                          required
                          className={styles.input}
                          disabled={!canEdit}
                          value={s1.customer_name}
                          onChange={(e) => setS1({ ...s1, customer_name: e.target.value })}
                        />
                      </label>
                      <label className={styles.fieldLabel}>
                        S/o - D/o - W/o - Designation *
                        <input
                          required
                          className={styles.input}
                          disabled={!canEdit}
                          placeholder="e.g. Managing Partner / S/o ..."
                          value={s1.relation_designation}
                          onChange={(e) => setS1({ ...s1, relation_designation: e.target.value })}
                        />
                      </label>
                      <div className={styles.fieldLabel}>
                        <span>RTO *</span>
                        <SearchSelect
                          name="stage1_rto_name"
                          label="RTO"
                          options={KERALA_RTO_OPTIONS.map((r) => ({ value: r, label: r }))}
                          value={s1.rto_name}
                          allowCustom
                          required
                          flush
                          size="lg"
                          disabled={!canEdit}
                          placeholder="Search RTO (e.g. KL-41 Aluva)"
                          onChange={(nextRto) => setS1({ ...s1, rto_name: nextRto })}
                        />
                      </div>
                    </div>

                    <div className={styles.sameAddressRow}>
                      <label className={styles.inlineCheckLabel}>
                        <input
                          type="checkbox"
                          className={styles.checkboxInput}
                          disabled={!canEdit}
                          checked={s1.temporary_same_as_permanent}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setS1((prev) => {
                              const p1 = prev.perm_addr_1 || '';
                              const p2 = prev.perm_addr_2 || '';
                              const p3 = prev.perm_addr_3 || '';
                              const p4 = prev.perm_addr_4 || '';
                              return {
                                ...prev,
                                temporary_same_as_permanent: checked,
                                temp_addr_1: checked ? p1 : prev.temp_addr_1,
                                temp_addr_2: checked ? p2 : prev.temp_addr_2,
                                temp_addr_3: checked ? p3 : prev.temp_addr_3,
                                temp_addr_4: checked ? p4 : prev.temp_addr_4,
                                temporary_address: checked ? prev.permanent_address : prev.temporary_address,
                                temporary_pin: checked ? prev.permanent_pin : prev.temporary_pin,
                              };
                            });
                          }}
                        />
                        <span>Temporary Address: Same as Permanent</span>
                      </label>
                    </div>

                    <div className={styles.grid2}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div className={styles.fieldHeadRow}>
                          <span style={{ fontSize: 13.5, fontWeight: 750, color: '#0f172a' }}>Permanent Address *</span>
                        </div>
                        <label className={styles.fieldLabel}>
                          <span className={styles.subFieldText}>Address Line 1 *</span>
                          <input
                            required
                            className={styles.input}
                            disabled={!canEdit}
                            placeholder="House / Flat No., Building"
                            value={s1.perm_addr_1 || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setS1((prev) => {
                                const lines = [val, prev.perm_addr_2 || '', prev.perm_addr_3 || '', prev.perm_addr_4 || ''];
                                const joined = join4AddressLines(lines);
                                return {
                                  ...prev,
                                  perm_addr_1: val,
                                  permanent_address: joined,
                                  ...(prev.temporary_same_as_permanent
                                    ? {
                                        temp_addr_1: lines[0],
                                        temp_addr_2: lines[1],
                                        temp_addr_3: lines[2],
                                        temp_addr_4: lines[3],
                                        temporary_address: joined,
                                      }
                                    : {}),
                                };
                              });
                            }}
                          />
                        </label>
                        <div className={styles.grid2}>
                          {([
                            ['perm_addr_2', 'Address Line 2 *', 'Street / Locality', true],
                            ['perm_addr_3', 'Address Line 3', 'Area / Post Office', false],
                          ] as const).map(([key, labelText, ph, req], offset) => {
                            const idx = offset + 1;
                            return (
                              <label key={key} className={styles.fieldLabel}>
                                <span className={styles.subFieldText}>{labelText}</span>
                                <input
                                  required={req}
                                  className={styles.input}
                                  disabled={!canEdit}
                                  placeholder={ph}
                                  value={s1[key] || ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setS1((prev) => {
                                      const lines = [
                                        prev.perm_addr_1 || '',
                                        prev.perm_addr_2 || '',
                                        prev.perm_addr_3 || '',
                                        prev.perm_addr_4 || '',
                                      ];
                                      lines[idx] = val;
                                      const joined = join4AddressLines(lines);
                                      return {
                                        ...prev,
                                        [key]: val,
                                        permanent_address: joined,
                                        ...(prev.temporary_same_as_permanent
                                          ? {
                                              temp_addr_1: lines[0],
                                              temp_addr_2: lines[1],
                                              temp_addr_3: lines[2],
                                              temp_addr_4: lines[3],
                                              temporary_address: joined,
                                            }
                                          : {}),
                                      };
                                    });
                                  }}
                                />
                              </label>
                            );
                          })}
                        </div>
                        <div className={styles.grid2}>
                          <label className={styles.fieldLabel}>
                            <span className={styles.subFieldText}>Address Line 4</span>
                            <input
                              className={styles.input}
                              disabled={!canEdit}
                              placeholder="City / District"
                              value={s1.perm_addr_4 || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setS1((prev) => {
                                  const lines = [prev.perm_addr_1 || '', prev.perm_addr_2 || '', prev.perm_addr_3 || '', val];
                                  const joined = join4AddressLines(lines);
                                  return {
                                    ...prev,
                                    perm_addr_4: val,
                                    permanent_address: joined,
                                    ...(prev.temporary_same_as_permanent
                                      ? {
                                          temp_addr_1: lines[0],
                                          temp_addr_2: lines[1],
                                          temp_addr_3: lines[2],
                                          temp_addr_4: lines[3],
                                          temporary_address: joined,
                                        }
                                      : {}),
                                  };
                                });
                              }}
                            />
                          </label>
                          <label className={styles.fieldLabel}>
                            <span className={styles.subFieldText}>Permanent PIN *</span>
                            <input
                              required
                              pattern="\d{6}"
                              maxLength={6}
                              className={styles.input}
                              disabled={!canEdit}
                              value={s1.permanent_pin}
                              onChange={(e) => {
                                const next = e.target.value.replace(/\D/g, '').slice(0, 6);
                                setS1((prev) => ({
                                  ...prev,
                                  permanent_pin: next,
                                  temporary_pin: prev.temporary_same_as_permanent ? next : prev.temporary_pin,
                                }));
                              }}
                            />
                          </label>
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div className={styles.fieldHeadRow}>
                          <span style={{ fontSize: 13.5, fontWeight: 750, color: '#0f172a' }}>Temporary Address *</span>
                        </div>
                        <label className={styles.fieldLabel}>
                          <span className={styles.subFieldText}>Address Line 1 *</span>
                          <input
                            required
                            className={styles.input}
                            disabled={!canEdit || s1.temporary_same_as_permanent}
                            placeholder="House / Flat No., Building"
                            value={s1.temporary_same_as_permanent ? (s1.perm_addr_1 || '') : (s1.temp_addr_1 || '')}
                            onChange={(e) => {
                              const val = e.target.value;
                              setS1((prev) => {
                                const lines = [val, prev.temp_addr_2 || '', prev.temp_addr_3 || '', prev.temp_addr_4 || ''];
                                return { ...prev, temp_addr_1: val, temporary_address: join4AddressLines(lines) };
                              });
                            }}
                          />
                        </label>
                        <div className={styles.grid2}>
                          {([
                            ['temp_addr_2', 'perm_addr_2', 'Address Line 2 *', 'Street / Locality', true],
                            ['temp_addr_3', 'perm_addr_3', 'Address Line 3', 'Area / Post Office', false],
                          ] as const).map(([key, permKey, labelText, ph, req], offset) => {
                            const idx = offset + 1;
                            return (
                              <label key={key} className={styles.fieldLabel}>
                                <span className={styles.subFieldText}>{labelText}</span>
                                <input
                                  required={req}
                                  className={styles.input}
                                  disabled={!canEdit || s1.temporary_same_as_permanent}
                                  placeholder={ph}
                                  value={s1.temporary_same_as_permanent ? (s1[permKey] || '') : (s1[key] || '')}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setS1((prev) => {
                                      const lines = [
                                        prev.temp_addr_1 || '',
                                        prev.temp_addr_2 || '',
                                        prev.temp_addr_3 || '',
                                        prev.temp_addr_4 || '',
                                      ];
                                      lines[idx] = val;
                                      return { ...prev, [key]: val, temporary_address: join4AddressLines(lines) };
                                    });
                                  }}
                                />
                              </label>
                            );
                          })}
                        </div>
                        <div className={styles.grid2}>
                          <label className={styles.fieldLabel}>
                            <span className={styles.subFieldText}>Address Line 4</span>
                            <input
                              className={styles.input}
                              disabled={!canEdit || s1.temporary_same_as_permanent}
                              placeholder="City / District"
                              value={s1.temporary_same_as_permanent ? (s1.perm_addr_4 || '') : (s1.temp_addr_4 || '')}
                              onChange={(e) => {
                                const val = e.target.value;
                                setS1((prev) => {
                                  const lines = [prev.temp_addr_1 || '', prev.temp_addr_2 || '', prev.temp_addr_3 || '', val];
                                  return { ...prev, temp_addr_4: val, temporary_address: join4AddressLines(lines) };
                                });
                              }}
                            />
                          </label>
                          <label className={styles.fieldLabel}>
                            <span className={styles.subFieldText}>Temporary PIN *</span>
                            <input
                              required
                              pattern="\d{6}"
                              maxLength={6}
                              className={styles.input}
                              disabled={!canEdit || s1.temporary_same_as_permanent}
                              value={s1.temporary_same_as_permanent ? s1.permanent_pin : s1.temporary_pin}
                              onChange={(e) =>
                                setS1({ ...s1, temporary_pin: e.target.value.replace(/\D/g, '').slice(0, 6) })
                              }
                            />
                          </label>
                        </div>
                      </div>
                    </div>

                    <div className={styles.grid2}>
                      <label className={styles.fieldLabel}>
                        Phone Number (Aadhaar &amp; FASTag) *
                        <input
                          required
                          className={styles.input}
                          disabled={!canEdit}
                          placeholder="e.g. 9847013013"
                          value={s1.mobile_aadhaar}
                          onChange={(e) =>
                            setS1({
                              ...s1,
                              mobile_aadhaar: e.target.value,
                              mobile_fastag: e.target.value,
                            })
                          }
                        />
                      </label>
                      <label className={styles.fieldLabel}>
                        E-mail *
                        <input
                          required
                          type="email"
                          className={styles.input}
                          disabled={!canEdit}
                          value={s1.email}
                          onChange={(e) => setS1({ ...s1, email: e.target.value })}
                        />
                      </label>
                    </div>

                    <div className={styles.grid3}>
                      <label className={styles.fieldLabel}>
                        Aadhaar Number *
                        <input
                          required
                          maxLength={14}
                          className={styles.input}
                          disabled={!canEdit}
                          placeholder="e.g. 1234 5678 9012"
                          value={s1.aadhaar_no}
                          onChange={(e) => setS1({ ...s1, aadhaar_no: e.target.value })}
                        />
                      </label>
                      <label className={styles.fieldLabel}>
                        PAN No. *
                        <input
                          required
                          maxLength={20}
                          className={styles.input}
                          disabled={!canEdit}
                          placeholder="e.g. AAGFK6328P"
                          value={s1.pan_no}
                          onChange={(e) => setS1({ ...s1, pan_no: e.target.value.toUpperCase() })}
                        />
                      </label>
                      <label className={styles.fieldLabel}>
                        Driving Licence No. *
                        <input
                          required
                          className={styles.input}
                          disabled={!canEdit}
                          placeholder="e.g. KL0720190012345"
                          value={s1.driving_licence_no}
                          onChange={(e) => setS1({ ...s1, driving_licence_no: e.target.value.toUpperCase() })}
                        />
                      </label>
                    </div>
                  </div>

                  {/* ROW 1: FINANCE & NOMINEE (ONE CLEAN HORIZONTAL CARD) */}
                  <div className={styles.sectionBox}>
                    <h4 className={styles.sectionTitle}>Finance &amp; Nominee Details</h4>
                    {(() => {
                      const { bank: selectedBank, branch: selectedBranch } = parseHypothecation(
                        s1.hypothecation,
                        s1.hypothecation_bank,
                        s1.hypothecation_branch,
                      );
                      const isCashBank = selectedBank.trim().toUpperCase() === 'CASH PURCHASE';
                      return (
                        <div className={styles.financeRow}>
                          <div className={styles.fieldLabel}>
                            <span>Finance Arranged By</span>
                            <div className={styles.pillToggleRow}>
                              {(['dlr_dsa', 'customer'] as const).map((src) => (
                                <button
                                  key={src}
                                  type="button"
                                  disabled={!canEdit}
                                  className={`${styles.pillOpt} ${s1.finance_source === src ? styles.pillOptActive : ''}`}
                                  onClick={() => {
                                    const currentParsed = parseHypothecation(
                                      s1.hypothecation,
                                      s1.hypothecation_bank,
                                      s1.hypothecation_branch,
                                    );
                                    if (src === 'dlr_dsa' && currentParsed.bank.toUpperCase() === 'CASH PURCHASE') {
                                      setS1({
                                        ...s1,
                                        finance_source: src,
                                        hypothecation_bank: '',
                                        hypothecation_branch: '',
                                        hypothecation: '',
                                      });
                                    } else {
                                      setS1({ ...s1, finance_source: src });
                                    }
                                  }}
                                >
                                  {src === 'dlr_dsa' ? 'Dlr DSA' : 'Customer'}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className={styles.fieldLabel}>
                            <span>Bank / Financier *</span>
                            <SearchSelect
                              name="stage1_hypothecation_bank"
                              label="Bank / Financier"
                              options={bankOptions.map((v) => ({ value: v, label: v }))}
                              value={selectedBank}
                              allowCustom
                              required
                              flush
                              size="lg"
                              disabled={!canEdit}
                              placeholder="Select bank or CASH PURCHASE"
                              onAddCustom={rememberBank}
                              onChange={(nextBank) => {
                                const nextIsCash = nextBank.trim().toUpperCase() === 'CASH PURCHASE';
                                const nextBranch = nextIsCash ? '' : selectedBranch;
                                setS1({
                                  ...s1,
                                  hypothecation_bank: nextBank,
                                  hypothecation_branch: nextBranch,
                                  hypothecation: formatHypothecation(nextBank, nextBranch),
                                });
                              }}
                            />
                          </div>
                          <div className={styles.fieldLabel}>
                            <span>Branch</span>
                            <SearchSelect
                              name="stage1_hypothecation_branch"
                              label="Bank Branch"
                              options={branchOptions.map((v) => ({ value: v, label: v }))}
                              value={isCashBank ? '' : selectedBranch}
                              allowCustom
                              flush
                              size="lg"
                              disabled={!canEdit || isCashBank}
                              placeholder={isCashBank ? 'Not required for Cash' : 'Type branch or pick saved'}
                              onAddCustom={(newBranch) => rememberBranch(selectedBank, newBranch)}
                              onChange={(nextBranch) => {
                                setS1({
                                  ...s1,
                                  hypothecation_bank: selectedBank,
                                  hypothecation_branch: nextBranch,
                                  hypothecation: formatHypothecation(selectedBank, nextBranch),
                                });
                              }}
                            />
                          </div>
                        </div>
                      );
                    })()}

                    <div className={styles.nomineeRow}>
                      <label className={styles.fieldLabel}>
                        Nominee Name *
                        <input
                          required
                          className={styles.input}
                          disabled={!canEdit}
                          value={s1.nominee_name}
                          onChange={(e) => setS1({ ...s1, nominee_name: e.target.value })}
                        />
                      </label>
                      <label className={styles.fieldLabel}>
                        Nominee Age *
                        <input
                          required
                          type="number"
                          min="1"
                          max="120"
                          className={styles.input}
                          disabled={!canEdit}
                          value={s1.nominee_age}
                          onChange={(e) => setS1({ ...s1, nominee_age: e.target.value })}
                        />
                      </label>
                      <label className={styles.fieldLabel}>
                        Nominee Relation *
                        <input
                          required
                          className={styles.input}
                          disabled={!canEdit}
                          placeholder="e.g. Spouse"
                          value={s1.nominee_relation}
                          onChange={(e) => setS1({ ...s1, nominee_relation: e.target.value })}
                        />
                      </label>
                    </div>
                  </div>

                  {/* ROW 2: INSURANCE (ONE CLEAN HORIZONTAL CARD) */}
                  <div className={styles.sectionBox}>
                    <h4 className={styles.sectionTitle}>Insurance</h4>
                    <div className={styles.insuranceTopRow}>
                      <div className={styles.fieldLabel}>
                        <span>Arranged By</span>
                        <div className={styles.pillToggleRow}>
                          {(['nippon', 'direct'] as const).map((p) => (
                            <button
                              key={p}
                              type="button"
                              disabled={!canEdit}
                              className={`${styles.pillOpt} ${s1.insurance_provider === p ? styles.pillOptActive : ''}`}
                              onClick={() => setS1({ ...s1, insurance_provider: p })}
                            >
                              {p === 'nippon' ? 'Nippon' : 'Direct'}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className={styles.fieldLabel}>
                        <span>Category</span>
                        <div className={styles.pillToggleRow}>
                          {(['private', 'taxi'] as const).map((u) => (
                            <button
                              key={u}
                              type="button"
                              disabled={!canEdit}
                              className={`${styles.pillOpt} ${s1.insurance_usage === u ? styles.pillOptActive : ''}`}
                              onClick={() => setS1({ ...s1, insurance_usage: u })}
                            >
                              {u === 'private' ? 'Private' : 'Taxi'}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className={styles.fieldLabel}>
                        <span>NCB</span>
                        <div className={styles.pillToggleRow}>
                          {(['yes', 'no'] as const).map((n) => (
                            <button
                              key={n}
                              type="button"
                              disabled={!canEdit}
                              className={`${styles.pillOpt} ${s1.insurance_ncb === n ? styles.pillOptActive : ''}`}
                              onClick={() => setS1({ ...s1, insurance_ncb: n })}
                            >
                              {n === 'yes' ? 'Yes' : 'No'}
                            </button>
                          ))}
                        </div>
                      </div>

                      <label className={styles.fieldLabel}>
                        <span>Insurance (Rs.) {s1.insurance_provider === 'nippon' ? '*' : ''}</span>
                        <input
                          type="number"
                          required={s1.insurance_provider === 'nippon'}
                          min={s1.insurance_provider === 'nippon' ? 1 : 0}
                          step="1"
                          disabled={!canEdit}
                          placeholder="e.g. 46000"
                          className={styles.input}
                          value={s2.insurance || ''}
                          onChange={(e) => updateStage2Price('insurance', e.target.value)}
                        />
                      </label>
                    </div>

                    {s1.insurance_ncb === 'yes' ? (
                      <div className={styles.insuranceBottomRow}>
                        <label className={styles.fieldLabel}>
                          NCB % *
                          <input
                            required
                            className={styles.input}
                            disabled={!canEdit}
                            placeholder="e.g. 20% or 50%"
                            value={s1.insurance_ncb_pct}
                            onChange={(e) => setS1({ ...s1, insurance_ncb_pct: e.target.value })}
                          />
                        </label>
                        <label className={styles.fieldLabel}>
                          Insurance Special Request
                          <input
                            className={styles.input}
                            disabled={!canEdit}
                            placeholder="e.g. Zero Dep / RTI"
                            value={s1.insurance_special_request}
                            onChange={(e) => setS1({ ...s1, insurance_special_request: e.target.value })}
                          />
                        </label>
                      </div>
                    ) : (
                      <label className={styles.fieldLabel}>
                        Insurance Special Request
                        <input
                          className={styles.input}
                          disabled={!canEdit}
                          placeholder="e.g. Zero Dep / RTI"
                          value={s1.insurance_special_request}
                          onChange={(e) => setS1({ ...s1, insurance_special_request: e.target.value })}
                        />
                      </label>
                    )}
                  </div>

                  {/* ROW 3: VEHICLE DETAILS (SUBTLE COLOURED EMPHASIS, BOLDER & BIGGER) */}
                  <div className={styles.vehicleHighlightBox}>
                    <h4 className={styles.sectionTitle}>Vehicle Details</h4>
                    <div className={styles.grid3}>
                      <div className={styles.fieldLabel}>
                        <span>Model *</span>
                        <SearchSelect
                          name="stage1_vehicle_model"
                          label="Model"
                          options={toyotaModels.map((m) => ({ value: m, label: m }))}
                          value={s1.model}
                          allowCustom
                          required
                          flush
                          size="lg"
                          disabled={!canEdit}
                          onChange={(nextModel) => setS1({ ...s1, model: nextModel })}
                        />
                      </div>
                      <div className={styles.fieldLabel}>
                        <span>Suffix *</span>
                        <SearchSelect
                          name="stage1_vehicle_suffix"
                          label="Suffix"
                          options={(modelSuffixes[s1.model] || defaultSuffixChoices).map((v) => ({ value: v, label: v }))}
                          value={s1.suffix}
                          allowCustom
                          required
                          flush
                          size="lg"
                          disabled={!canEdit}
                          onChange={(nextSuffix) => setS1({ ...s1, suffix: nextSuffix })}
                        />
                      </div>
                      <div className={styles.fieldLabel}>
                        <span>Colour *</span>
                        <SearchSelect
                          name="stage1_vehicle_colour"
                          label="Colour"
                          options={(modelColours[s1.model] || defaultColourChoices).map((c) => ({ value: c, label: c }))}
                          value={s1.colour}
                          allowCustom
                          required
                          flush
                          size="lg"
                          disabled={!canEdit}
                          onChange={(nextColour) => setS1({ ...s1, colour: nextColour })}
                        />
                      </div>
                    </div>
                  </div>

                  {/* ROW 4 (LAST CARD): DELIVERY SCHEDULE (OPTIONAL) & DISCOUNT */}
                  <div className={styles.sectionBox}>
                    <h4 className={styles.sectionTitle}>Likely Delivery Date &amp; Discount (Optional Delivery)</h4>
                    <div className={styles.grid3}>
                      <div className={styles.fieldLabel}>
                        <span className={styles.fieldHeadRow}>Delivery Date (Optional)</span>
                        <DatePickerPopover
                          id="reg-delivery-date"
                          label="Likely Delivery Date"
                          value={s1.delivery_date}
                          disabled={!canEdit}
                          onChange={(next) => setS1({ ...s1, delivery_date: next })}
                        />
                      </div>
                      <div className={styles.fieldLabel}>
                        <span className={styles.fieldHeadRow}>Delivery Time (Optional)</span>
                        <InHouseSelect
                          name="reg_delivery_time"
                          label="Delivery Time"
                          size="sm"
                          placeholder="Optional"
                          disabled={!canEdit}
                          value={s1.delivery_time}
                          onChange={(val) => setS1({ ...s1, delivery_time: val })}
                          options={DELIVERY_TIME_SLOTS.map((t) => ({ value: t, label: t }))}
                        />
                      </div>
                      <label className={styles.fieldLabel}>
                        Discount Details *
                        <input
                          required
                          className={styles.input}
                          disabled={!canEdit}
                          placeholder="e.g. Rs. 15,000 corporate scheme or Nil"
                          value={s1.discount_details}
                          onChange={(e) => setS1({ ...s1, discount_details: e.target.value })}
                        />
                      </label>
                    </div>
                  </div>
                </div>

                <div className={styles.dialogFooter} style={{ justifyContent: 'flex-end' }}>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className={styles.triggerBtnSecondary} onClick={() => setOpen(false)}>
                      Close
                    </button>
                    {canEdit && (
                      <button type="submit" className={styles.triggerBtn} disabled={isPending || uploadingPhoto || uploadingDl}>
                        {isPending ? 'Saving...' : 'Save & Next →'}
                      </button>
                    )}
                  </div>
                </div>
              </form>
            ) : (
              <form id="reg-stage-2-form" onSubmit={handleSaveStage2} style={{ display: 'contents' }}>
                <div className={styles.dialogBody}>
                  <div className={styles.grid2}>
                    {/* Left: PRICES */}
                    <div className={styles.sectionBox}>
                      <div className={styles.sectionTitleRow}>
                        <h4 className={styles.sectionTitle}>Prices</h4>
                        <span style={{ fontSize: 11.5, color: '#0f766e', fontWeight: 700 }}>
                          {[s1.model, s1.suffix].filter(Boolean).join(' ')}
                        </span>
                      </div>

                      <div className={styles.grid2}>
                        <div className={styles.fieldLabel}>
                          <span className={styles.fieldHeadRow}>Ex-Showroom (Rs.) *</span>
                          <input
                            type="number"
                            required
                            min="1"
                            step="1"
                            disabled={!canEdit}
                            className={styles.input}
                            value={s2.ex_showroom || ''}
                            onChange={(e) => updateStage2Price('ex_showroom', e.target.value)}
                          />
                        </div>
                        <div className={styles.fieldLabel}>
                          <div className={styles.fieldHeadRow}>
                            <span>TCS (1% &gt; ₹10L)</span>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTcsAutoSync(true);
                                  setS2((prev) => ({ ...prev, tcs: calculateAutoTcs(prev.ex_showroom) }));
                                }}
                                style={{ border: 0, background: 'transparent', color: '#0f766e', fontSize: 11, fontWeight: 700, cursor: 'pointer', padding: 0, minHeight: 0 }}
                              >
                                Auto 1%
                              </button>
                            )}
                          </div>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            disabled={!canEdit}
                            className={styles.input}
                            value={s2.tcs || ''}
                            onChange={(e) => updateStage2Price('tcs', e.target.value)}
                          />
                        </div>

                        <label className={styles.fieldLabel}>
                          Road Tax (Rs.) *
                          <input type="number" required min="1" step="1" disabled={!canEdit} className={styles.input} value={s2.road_tax || ''} onChange={(e) => updateStage2Price('road_tax', e.target.value)} />
                        </label>
                        <label className={styles.fieldLabel}>
                          RTO Fees *
                          <input type="number" required min="1" step="1" disabled={!canEdit} className={styles.input} value={s2.rto_fees || ''} onChange={(e) => updateStage2Price('rto_fees', e.target.value)} />
                        </label>
                        <label className={styles.fieldLabel}>
                          FASTag *
                          <input type="number" required min="1" step="1" disabled={!canEdit} className={styles.input} value={s2.fastag || ''} onChange={(e) => updateStage2Price('fastag', e.target.value)} />
                        </label>
                        <label className={styles.fieldLabel}>
                          Extended Warranty
                          <input type="number" min="0" step="1" disabled={!canEdit} className={styles.input} value={s2.extended_warranty || ''} onChange={(e) => updateStage2Price('extended_warranty', e.target.value)} />
                        </label>
                        <label className={styles.fieldLabel}>
                          SMILES
                          <input type="number" min="0" step="1" disabled={!canEdit} className={styles.input} value={s2.smiles || ''} onChange={(e) => updateStage2Price('smiles', e.target.value)} />
                        </label>
                        <label className={styles.fieldLabel}>
                          VTD
                          <input type="number" min="0" step="1" disabled={!canEdit} className={styles.input} value={s2.vtd || ''} onChange={(e) => updateStage2Price('vtd', e.target.value)} />
                        </label>
                        <label className={styles.fieldLabel}>
                          Basic Acc (F+M)
                          <input type="number" min="0" step="1" disabled={!canEdit} className={styles.input} value={s2.basic_acc || ''} onChange={(e) => updateStage2Price('basic_acc', e.target.value)} />
                        </label>
                        <label className={styles.fieldLabel}>
                          Temp Fee
                          <input type="number" min="0" step="1" disabled={!canEdit} className={styles.input} value={s2.temp_fee || ''} onChange={(e) => updateStage2Price('temp_fee', e.target.value)} />
                        </label>
                      </div>

                      <div className={styles.summaryGrid}>
                        <div className={styles.summaryCell}>
                          <span style={{ color: '#475569' }}>Insurance (Stage 1)</span>
                          <strong>{inr(s2.insurance)}</strong>
                        </div>
                        <div className={styles.summaryCell}>
                          <span style={{ color: '#475569' }}>Total (A)</span>
                          <strong>{inr(totalA)}</strong>
                        </div>
                        <div className={styles.summaryCell}>
                          <span style={{ color: '#475569' }}>Acc Bill (B)</span>
                          <strong>{inr(accessoriesBillB)}</strong>
                        </div>
                        <div className={styles.summaryCell} style={{ color: '#0f766e' }}>
                          <span><strong>Grand Total (C)</strong></span>
                          <strong>{inr(grandTotalC)}</strong>
                        </div>
                      </div>
                    </div>

                    {/* Right: Auto Payments, Discounts E, Complimentary */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div className={styles.sectionBox}>
                        <div className={styles.sectionTitleRow}>
                          <h4 className={styles.sectionTitle}>Payments &amp; Discounts (E)</h4>
                          <span className={styles.badgeDone}>Total (D): {inr(totalPaymentsD)}</span>
                        </div>

                        {verifiedPayments.length > 0 && (
                          <div style={{ fontSize: 12, color: '#475569', display: 'flex', flexDirection: 'column', gap: 4 }}>
                            {verifiedPayments.map((p) => (
                              <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: 3 }}>
                                <span>{p.receipt_no ? `#${p.receipt_no} · ` : ''}{p.payment_method.toUpperCase()}</span>
                                <strong>{inr(Number(p.amount))}</strong>
                              </div>
                            ))}
                          </div>
                        )}

                        <div style={{ marginTop: 2 }}>
                          {(() => {
                            const resolved = resolveDiscountBoxCatalog({
                              matrices: discountMatrices,
                              model: s1.model,
                              suffix: s1.suffix,
                            });
                            return (
                              <DiscountBreakdownBox
                                compact
                                editable={canEdit}
                                value={s2.discount_items}
                                legacyTotal={s2.discounts_e}
                                title="Discounts (E)"
                                topCatalog={resolved.topEntries}
                                extraCatalog={resolved.extraEntries}
                                thresholdHints={
                                  resolved.matchedMatrix
                                    ? {
                                        soLimit: resolved.matchedMatrix.so_limit,
                                        tlLimit: resolved.matchedMatrix.tl_limit,
                                        matrixLabel: `${resolved.matchedMatrix.model}${resolved.matchedMatrix.suffix ? ` · ${resolved.matchedMatrix.suffix}` : ''}`,
                                      }
                                    : null
                                }
                                onChange={(items, total) => {
                                  setS2((prev) => ({
                                    ...prev,
                                    discount_items: items,
                                    discounts_e: total,
                                  }));
                                }}
                              />
                            );
                          })()}
                        </div>

                        <div className={styles.summaryStrip}>
                          <span><strong>Received (D+E=F):</strong> {inr(totalWithDiscountF)}</span>
                          <span style={{ color: excessRefund > 0 ? '#b45309' : '#0f172a' }}>
                            <strong>Excess Refund (H-C):</strong> {excessRefund > 0 ? inr(excessRefund) : '₹0'}
                          </span>
                        </div>
                      </div>

                      <div className={styles.sectionBox}>
                        <h4 className={styles.sectionTitle}>Additional Details &amp; Complimentary</h4>
                        <div className={styles.grid3}>
                          <div className={styles.fieldLabel}>
                            <span className={styles.fieldHeadRow}>Existing Customer</span>
                            <div className={styles.pillToggleRow}>
                              {(['yes', 'no'] as const).map((yn) => (
                                <button
                                  key={yn}
                                  type="button"
                                  disabled={!canEdit}
                                  className={`${styles.pillOpt} ${s2.existing_customer === yn ? styles.pillOptActive : ''}`}
                                  onClick={() => setS2({ ...s2, existing_customer: yn })}
                                >
                                  {yn === 'yes' ? 'Yes' : 'No'}
                                </button>
                              ))}
                            </div>
                          </div>
                          <label className={styles.fieldLabel}>
                            <span className={styles.fieldHeadRow}>No. of Vehicle *</span>
                            <input
                              required
                              className={styles.input}
                              disabled={!canEdit}
                              placeholder="e.g. 1"
                              value={s2.no_of_vehicle}
                              onChange={(e) => setS2({ ...s2, no_of_vehicle: e.target.value })}
                            />
                          </label>
                          <label className={styles.fieldLabel}>
                            <span className={styles.fieldHeadRow}>Taxi / Pvt *</span>
                            <input
                              required
                              className={styles.input}
                              disabled={!canEdit}
                              value={s2.taxi_pvt}
                              onChange={(e) => setS2({ ...s2, taxi_pvt: e.target.value })}
                            />
                          </label>
                        </div>

                        <div className={styles.grid2}>
                          <label className={styles.fieldLabel}>
                            Source of Enquiry *
                            <input
                              required
                              className={styles.input}
                              disabled={!canEdit}
                              placeholder="e.g. Showroom / Walk-in"
                              value={s2.source_of_enquiry}
                              onChange={(e) => setS2({ ...s2, source_of_enquiry: e.target.value })}
                            />
                          </label>
                          <label className={styles.fieldLabel}>
                            Referred by
                            <input
                              className={styles.input}
                              disabled={!canEdit}
                              value={s2.referred_by}
                              onChange={(e) => setS2({ ...s2, referred_by: e.target.value })}
                            />
                          </label>
                        </div>

                        {(() => {
                          const highestFilledCount = s2.complimentary_items.reduce(
                            (last, item, i) => (item.particulars.trim() || item.amount > 0 ? i + 1 : last),
                            0,
                          );
                          const visibleCount = Math.min(
                            s2.complimentary_items.length,
                            Math.max(extraComplimentarySlots, highestFilledCount, 1),
                          );
                          return (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, fontWeight: 700, color: '#334155' }}>
                                <span>Cash / VAS &amp; Complimentary</span>
                                {canEdit && visibleCount < s2.complimentary_items.length && (
                                  <button
                                    type="button"
                                    className={styles.addItemBtn}
                                    onClick={() => setExtraComplimentarySlots(visibleCount + 1)}
                                  >
                                    + Add Item
                                  </button>
                                )}
                              </div>
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 6, alignItems: 'center' }}>
                                <span style={{ fontSize: 12, fontWeight: 700, color: '#0f172a', paddingLeft: 2 }}>CASH / VAS</span>
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  className={styles.input}
                                  disabled={!canEdit}
                                  placeholder="Amount"
                                  value={s2.cash_vas_amount || ''}
                                  onChange={(e) => updateStage2Price('cash_vas_amount', e.target.value)}
                                />
                              </div>
                              {s2.complimentary_items.slice(0, visibleCount).map((item, idx) => (
                                <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 6 }}>
                                  <input
                                    className={styles.input}
                                    disabled={!canEdit}
                                    placeholder={`Item #${idx + 1} particulars`}
                                    value={item.particulars}
                                    onChange={(e) => {
                                      const next = [...s2.complimentary_items];
                                      next[idx] = { ...next[idx], particulars: e.target.value };
                                      setS2({ ...s2, complimentary_items: next });
                                    }}
                                  />
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    className={styles.input}
                                    disabled={!canEdit}
                                    placeholder="Amount"
                                    value={item.amount || ''}
                                    onChange={(e) => {
                                      const next = [...s2.complimentary_items];
                                      next[idx] = { ...next[idx], amount: Math.max(0, Number(e.target.value) || 0) };
                                      setS2({ ...s2, complimentary_items: next });
                                    }}
                                  />
                                </div>
                              ))}
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 6, alignItems: 'center' }}>
                                <span style={{ fontSize: 12, fontWeight: 600, color: '#334155', paddingLeft: 2 }}>Additional Discount</span>
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  className={styles.input}
                                  disabled={!canEdit}
                                  placeholder="Amount"
                                  value={s2.additional_discount || ''}
                                  onChange={(e) => updateStage2Price('additional_discount', e.target.value)}
                                />
                              </div>
                              <div className={styles.summaryStrip}>
                                <span><strong>Complimentary (G):</strong> {inr(complimentaryTotalG)}</span>
                                <span style={{ color: '#0f766e' }}><strong>Total:</strong> {inr(grandComplimentaryTotal)}</span>
                              </div>
                            </div>
                          );
                        })()}

                        <label className={styles.fieldLabel}>
                          Remarks
                          <input
                            className={styles.input}
                            disabled={!canEdit}
                            placeholder="Optional notes"
                            value={s2.other_remarks}
                            onChange={(e) => setS2({ ...s2, other_remarks: e.target.value })}
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                </div>

                <div className={styles.dialogFooter}>
                  <button type="button" className={styles.triggerBtnSecondary} onClick={() => setStep(1)}>
                    ← Back to Stage 1
                  </button>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className={styles.triggerBtnSecondary} onClick={() => setOpen(false)}>
                      Close
                    </button>
                    {canEdit && (
                      <button type="submit" className={styles.triggerBtn} disabled={isPending}>
                        {isPending ? 'Saving...' : 'Save & Complete ✓'}
                      </button>
                    )}
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>,
          document.body,
        )}
    </>
  );
}
