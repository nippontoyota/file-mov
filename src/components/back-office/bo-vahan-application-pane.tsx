'use client';

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { ActionForm } from '@/components/action-form';
import { toast } from '@/components/toast';
import {
  completeTempRegistrationAction,
  saveBoVahanApplicationAction,
  uploadBoStatutoryDocAction,
  verifyBoVahanAndSendRoadTaxAction,
  type BoStatutoryDocKind,
} from '@/modules/back-office/actions';
import { recordRTORegistration } from '@/modules/accessories/actions';
import type { RegistrationStage1Data } from '@/modules/bookings/registration';
import {
  getCoverageTypeLabel,
  getExternalReasonLabel,
  getPolicyTenureLabel,
} from '@/modules/insurance/constants';
import styles from './bo-vahan-application-pane.module.css';

interface DocRef {
  id: string;
  filename?: string | null;
  version?: number;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  if (!value.trim()) return null;

  return (
    <button
      type="button"
      className={`${styles.copyBtn} ${copied ? styles.copyBtnCopied : ''}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
      title={`Copy ${label}`}
      aria-label={`Copy ${label}`}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function inr(v: unknown): string {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return '';
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

type SectionKey = 'plate' | 'vahan_verify' | 'handoff' | 'docs' | 'insurance_ref' | 'dossier_ref';

function AccordionSection({
  title,
  summary,
  badgeLabel,
  tone,
  isOpen,
  onToggle,
  children,
}: {
  title: string;
  summary: string;
  badgeLabel: string;
  tone: 'priority' | 'done' | 'ref';
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const cardToneClass =
    tone === 'priority'
      ? styles.accordionCardPriority
      : tone === 'done'
      ? styles.accordionCardDone
      : '';
  const badgeClass =
    tone === 'priority'
      ? styles.accordionBadgePriority
      : tone === 'done'
      ? styles.accordionBadgeDone
      : styles.accordionBadgeRef;

  return (
    <section className={`${styles.accordionCard} ${cardToneClass}`}>
      <button
        type="button"
        className={styles.accordionTrigger}
        aria-expanded={isOpen}
        onClick={onToggle}
      >
        <div className={styles.accordionTitleWrap}>
          <div className={styles.accordionTitleRow}>
            <span className={styles.accordionTitle}>{title}</span>
            <span className={badgeClass}>{badgeLabel}</span>
          </div>
          {!isOpen && summary && <span className={styles.accordionSummary}>{summary}</span>}
        </div>
        <span className={styles.accordionRight}>
          <span className={`${styles.accordionChevron} ${isOpen ? styles.accordionChevronOpen : ''}`} aria-hidden="true">
            ▾
          </span>
        </span>
      </button>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            key="body"
            className={styles.accordionBodyWrap}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className={styles.accordionBodyInner}>{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

export function BoVahanApplicationPane({
  bookingId,
  revision,
  stage1,
  allocationRef,
  engineNo,
  ctdmsInvoiceNo,
  insuranceCompletedAt,
  vahanAppNo,
  vahanEnteredAt,
  insurancePolicy,
  aadhaarDoc,
  panDoc,
  customerPhotoDoc,
  insurancePolicyDoc,
  vahanAckDoc,
  saleLetterDoc,
  disclaimerDoc,
  vehicleInvoiceDoc,
  fastagDoc,
  roadTaxDoc,
  tempCertDoc,
  form20Doc,
  form21Doc,
  form22Doc,
  form34Doc,
  stage2RoadTax,
  stage2ExShowroom,
  stage2TotalA,
  registrationType = 'permanent',
  regCompletedAt,
  regCompletionMode,
  rtoRegistrationNo,
  rtoRegistrationDate,
  rtoLocation,
  hsrpStatus,
  rcStatus,
  accountsDispatchedAt,
  accountsReturnedAt,
  vahanDocsVerifiedAt,
  roadTaxDispatchedAt,
  accountsRecord,
  asRole = 'bo',
}: {
  bookingId: string;
  revision: number;
  stage1: RegistrationStage1Data;
  allocationRef?: string | null;
  engineNo?: string | null;
  ctdmsInvoiceNo?: string | null;
  insuranceCompletedAt?: string | null;
  vahanAppNo?: string | null;
  vahanEnteredAt?: string | null;
  insurancePolicy?: Record<string, unknown> | null;
  aadhaarDoc?: DocRef | null;
  panDoc?: DocRef | null;
  customerPhotoDoc?: DocRef | null;
  insurancePolicyDoc?: DocRef | null;
  vahanAckDoc?: DocRef | null;
  saleLetterDoc?: DocRef | null;
  disclaimerDoc?: DocRef | null;
  vehicleInvoiceDoc?: DocRef | null;
  fastagDoc?: DocRef | null;
  roadTaxDoc?: DocRef | null;
  tempCertDoc?: DocRef | null;
  form20Doc?: DocRef | null;
  form21Doc?: DocRef | null;
  form22Doc?: DocRef | null;
  form34Doc?: DocRef | null;
  stage2RoadTax?: number | string | null;
  stage2ExShowroom?: number | string | null;
  stage2TotalA?: number | string | null;
  registrationType?: 'temporary' | 'permanent';
  regCompletedAt?: string | null;
  regCompletionMode?: string | null;
  rtoRegistrationNo?: string | null;
  rtoRegistrationDate?: string | null;
  rtoLocation?: string | null;
  hsrpStatus?: string | null;
  rcStatus?: string | null;
  accountsDispatchedAt?: string | null;
  accountsReturnedAt?: string | null;
  vahanDocsVerifiedAt?: string | null;
  roadTaxDispatchedAt?: string | null;
  accountsRecord?: Record<string, unknown> | null;
  asRole?: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [uploadingKind, setUploadingKind] = useState<BoStatutoryDocKind | null>(null);
  const saleLetterInputRef = useRef<HTMLInputElement | null>(null);
  const disclaimerInputRef = useRef<HTMLInputElement | null>(null);
  const tempCertInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedTempCertFile, setSelectedTempCertFile] = useState<File | null>(null);
  const [tempRegNoInput, setTempRegNoInput] = useState(rtoRegistrationNo || '');
  const [appNoInput, setAppNoInput] = useState(vahanAppNo || '');
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [vahanDocsChecked, setVahanDocsChecked] = useState(Boolean(vahanDocsVerifiedAt || roadTaxDispatchedAt));
  const [vahanAmountChecked, setVahanAmountChecked] = useState(Boolean(vahanDocsVerifiedAt || roadTaxDispatchedAt));
  const [showRoadTaxPopup, setShowRoadTaxPopup] = useState(false);

  const isInsuranceReturned = Boolean(insuranceCompletedAt);
  const isAccountsDispatched = Boolean(accountsDispatchedAt);
  const isVahanDocsVerified = Boolean(vahanDocsVerifiedAt || roadTaxDispatchedAt);
  const roadTaxReceiptNo = accountsRecord?.road_tax_receipt_no ? String(accountsRecord.road_tax_receipt_no) : '';
  const roadTaxPaidDate = accountsRecord?.road_tax_paid_date ? String(accountsRecord.road_tax_paid_date) : '';
  const roadTaxAmountDisplay = inr(accountsRecord?.road_tax_amount);
  const expectedRoadTaxDisplay = inr(accountsRecord?.road_tax_amount ?? stage2RoadTax);
  const verifiedExShowroomDisplay = inr(accountsRecord?.ex_showroom_amount ?? stage2ExShowroom);
  const verifiedTotalDisplay = inr(accountsRecord?.total_invoice_amount ?? stage2TotalA);
  const isTemporaryReg = registrationType === 'temporary';
  const hasPermanentPlate = Boolean(rtoRegistrationNo && rtoRegistrationNo.trim());
  const isTempRegDone = isTemporaryReg && Boolean(regCompletedAt || regCompletionMode === 'temporary');
  const todayIso = new Date().toISOString().split('T')[0];

  useEffect(() => {
    if (!showRoadTaxPopup) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isPending) setShowRoadTaxPopup(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showRoadTaxPopup, isPending]);
  const hasTypedAppNo = appNoInput.trim().length >= 3;
  const isVahanAppSaved = Boolean(vahanAppNo && vahanAppNo.trim());
  const isReadyForAccounts = Boolean(isInsuranceReturned && isVahanAppSaved);

  const needsTempCertUpload = Boolean(roadTaxReceiptNo && isTemporaryReg && !isTempRegDone);
  const needsPlateAllocation = Boolean(roadTaxReceiptNo && !isTemporaryReg && !hasPermanentPlate);
  const needsFinalRegCompletion = needsTempCertUpload || needsPlateAllocation;
  const needsVahanRoadTaxVerify = Boolean(accountsReturnedAt && !isVahanDocsVerified);
  const needsVahanAndDocsEntry = Boolean(isInsuranceReturned && (!isVahanAppSaved || !isAccountsDispatched));

  function computePriorityOpenSet(): Record<SectionKey, boolean> {
    return {
      plate: needsFinalRegCompletion,
      vahan_verify: needsVahanRoadTaxVerify,
      handoff: needsVahanAndDocsEntry,
      docs: needsVahanAndDocsEntry || needsVahanRoadTaxVerify,
      insurance_ref: Boolean(isInsuranceReturned && !vahanAppNo),
      dossier_ref: Boolean(isInsuranceReturned && !vahanAppNo),
    };
  }

  const prioritySignature = `${needsFinalRegCompletion}-${isTempRegDone}-${needsVahanRoadTaxVerify}-${needsVahanAndDocsEntry}-${Boolean(vahanAppNo)}`;
  const [prevSig, setPrevSig] = useState(prioritySignature);
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>(computePriorityOpenSet);

  if (prioritySignature !== prevSig) {
    setPrevSig(prioritySignature);
    setOpenSections(computePriorityOpenSet());
  }

  const toggleSection = (key: SectionKey) => {
    setOpenSections(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const expandAllSections = () => {
    setOpenSections({
      plate: true,
      vahan_verify: true,
      handoff: true,
      docs: true,
      insurance_ref: true,
      dossier_ref: true,
    });
  };

  function handleDocUpload(kind: 'sale_letter' | 'disclaimer', e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isPending) return;

    const fd = new FormData();
    fd.set('booking', bookingId);
    fd.set('revision', String(revision));
    fd.set('kind', kind);
    fd.set('file', file);
    fd.set('as_role', asRole);

    setUploadingKind(kind);
    startTransition(async () => {
      const res = await uploadBoStatutoryDocAction(fd);
      setUploadingKind(null);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Document uploaded.');
      router.refresh();
    });
  }
  const isExternalInsurance = insurancePolicy?.insurance_channel === 'external';
  const companyName = insurancePolicy?.company_name ? String(insurancePolicy.company_name) : '';
  const policyNumber = insurancePolicy?.policy_number ? String(insurancePolicy.policy_number) : '';
  const tenureText = insurancePolicy?.policy_tenure_type
    ? getPolicyTenureLabel(String(insurancePolicy.policy_tenure_type))
    : '';
  const coverageText = insurancePolicy?.coverage_type
    ? getCoverageTypeLabel(String(insurancePolicy.coverage_type))
    : '';
  const externalReasonText = insurancePolicy?.external_reason
    ? getExternalReasonLabel(String(insurancePolicy.external_reason))
    : '';
  const policyStart = insurancePolicy?.policy_start_date
    ? String(insurancePolicy.policy_start_date)
    : insurancePolicy?.policy_start
    ? String(insurancePolicy.policy_start)
    : '';
  const policyEnd = insurancePolicy?.policy_end_date
    ? String(insurancePolicy.policy_end_date)
    : insurancePolicy?.policy_end
    ? String(insurancePolicy.policy_end)
    : '';
  const policyPeriod = [policyStart, policyEnd].filter(Boolean).join(' to ');
  const idvDisplay = inr(insurancePolicy?.idv_amount);
  const premiumDisplay = inr(insurancePolicy?.premium_amount);
  const paCover = insurancePolicy?.pa_cover ? String(insurancePolicy.pa_cover) : '';
  const externalNotes = insurancePolicy?.external_notes ? String(insurancePolicy.external_notes) : '';

  const permAddressFull = [stage1.permanent_address, stage1.permanent_pin ? `PIN ${stage1.permanent_pin}` : '']
    .filter(Boolean)
    .join(', ');
  const tempAddressRaw = stage1.temporary_same_as_permanent
    ? stage1.permanent_address
    : stage1.temporary_address;
  const tempPinRaw = stage1.temporary_same_as_permanent
    ? stage1.permanent_pin
    : stage1.temporary_pin;
  const tempAddressFull = [tempAddressRaw, tempPinRaw ? `PIN ${tempPinRaw}` : ''].filter(Boolean).join(', ');
  const financeDisplay = stage1.hypothecation
    ? `${stage1.finance_source === 'dlr_dsa' ? 'Dlr / DSA' : 'Customer'} · ${stage1.hypothecation}`
    : stage1.finance_source === 'dlr_dsa'
    ? 'Dlr / DSA'
    : 'Cash / Customer';
  const nomineeDisplay = [
    stage1.nominee_name,
    stage1.nominee_age ? `${stage1.nominee_age} yrs` : '',
    stage1.nominee_relation,
  ]
    .filter(Boolean)
    .join(' · ');
  const modelDisplay = [stage1.model, stage1.suffix].filter(Boolean).join(' · ');
  const deliveryDisplay = [stage1.delivery_date, stage1.delivery_time].filter(Boolean).join(' · ');

  function handleToggleDocsVerified(checked: boolean) {
    if (isPending || isVahanDocsVerified || !accountsReturnedAt) return;
    setVahanDocsChecked(checked);
    if (checked && vahanAmountChecked) {
      setShowRoadTaxPopup(true);
    }
  }

  function handleToggleAmountVerified(checked: boolean) {
    if (isPending || isVahanDocsVerified || !accountsReturnedAt) return;
    setVahanAmountChecked(checked);
    if (checked && vahanDocsChecked) {
      setShowRoadTaxPopup(true);
    }
  }

  function handleConfirmSendRoadTax() {
    if (isPending || isVahanDocsVerified || !accountsReturnedAt) return;

    const fd = new FormData();
    fd.set('operation', operationId);
    fd.set('booking', bookingId);
    fd.set('revision', String(revision));
    fd.set('as_role', asRole);

    startTransition(async () => {
      const res = await verifyBoVahanAndSendRoadTaxAction(fd);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setOperationId(crypto.randomUUID());
      setShowRoadTaxPopup(false);
      toast.success(res.message || 'Sent to Accounts for Road Tax payment.');
      router.refresh();
    });
  }

  function handleSaveVahan(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!isInsuranceReturned) {
      toast.error('Wait for Insurance to complete and return to Back Office first.');
      return;
    }
    const clean = appNoInput.trim().toUpperCase();
    if (clean.length < 3) {
      toast.error('Enter the VAHAN Application Number (minimum 3 characters).');
      return;
    }

    const fd = new FormData(e.currentTarget);
    fd.set('operation', operationId);
    fd.set('booking', bookingId);
    fd.set('revision', String(revision));
    fd.set('vahan_app_no', clean);
    fd.set('as_role', asRole);

    startTransition(async () => {
      const res = await saveBoVahanApplicationAction(fd);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setOperationId(crypto.randomUUID());
      setAppNoInput(res.vahanAppNo || clean);
      toast.success(res.message || 'VAHAN Application Number saved.');
      router.refresh();
    });
  }

  const docsCount = [
    aadhaarDoc,
    panDoc,
    customerPhotoDoc,
    insurancePolicyDoc,
    saleLetterDoc,
    disclaimerDoc,
    vahanAckDoc,
    vehicleInvoiceDoc,
    fastagDoc,
    tempCertDoc,
    form20Doc,
    form21Doc,
    form22Doc,
    form34Doc,
  ].filter(Boolean).length;

  function handleCompleteTempRegistration(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending) return;
    if (!selectedTempCertFile && !tempCertDoc?.id) {
      toast.error('Upload the Temporary Registration Certificate (PDF, JPEG, or PNG) first.');
      return;
    }

    const fd = new FormData();
    fd.set('operation', operationId);
    fd.set('booking', bookingId);
    fd.set('revision', String(revision));
    fd.set('as_role', asRole);
    fd.set('temp_reg_no', tempRegNoInput.trim());
    if (selectedTempCertFile) {
      fd.set('temp_cert_file', selectedTempCertFile);
    } else if (tempCertDoc?.id) {
      fd.set('temp_cert_doc_id', tempCertDoc.id);
    }

    startTransition(async () => {
      const res = await completeTempRegistrationAction(fd);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setSelectedTempCertFile(null);
      setOperationId(crypto.randomUUID());
      toast.success(res.message || 'Temporary Registration completed.');
      router.refresh();
    });
  }

  const sectionItems: Array<{
    key: SectionKey;
    visible: boolean;
    priority: number;
    render: () => ReactNode;
  }> = [
    {
      key: 'plate',
      visible: Boolean(roadTaxReceiptNo || hasPermanentPlate || isTempRegDone),
      priority: needsFinalRegCompletion ? 1 : 6,
      render: () => (
        <AccordionSection
          key="plate"
          title={
            isTemporaryReg
              ? isTempRegDone
                ? 'Temporary Registration · Completed'
                : 'Upload Temporary Registration Certificate'
              : hasPermanentPlate
              ? `Permanent Registration · ${rtoRegistrationNo}`
              : 'Allocate Permanent Vehicle Number Plate'
          }
          summary={
            isTemporaryReg
              ? isTempRegDone
                ? `Completed${rtoRegistrationNo ? ` · ${rtoRegistrationNo}` : ''} · Road Tax #${roadTaxReceiptNo}${roadTaxAmountDisplay ? ` (${roadTaxAmountDisplay})` : ''}`
                : `Road Tax #${roadTaxReceiptNo} paid · Upload Temporary Registration Certificate`
              : hasPermanentPlate
              ? `${rtoRegistrationNo} · Road Tax #${roadTaxReceiptNo}`
              : `Road Tax #${roadTaxReceiptNo} paid · Waiting for plate allocation`
          }
          badgeLabel={isTempRegDone || (!isTemporaryReg && hasPermanentPlate) ? 'Completed ✓' : 'Action Needed'}
          tone={isTempRegDone || (!isTemporaryReg && hasPermanentPlate) ? 'done' : 'priority'}
          isOpen={openSections.plate}
          onToggle={() => toggleSection('plate')}
        >
          {isTemporaryReg ? (
            isTempRegDone ? (
              <div className={styles.statusBannerDone}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <strong>Temporary Registration Completed ✓</strong>
                  {rtoRegistrationNo && (
                    <span className={styles.vahanPill}>{rtoRegistrationNo}</span>
                  )}
                  <span className={styles.vahanPill}>Road Tax #{roadTaxReceiptNo}</span>
                  <span style={{ fontSize: 12, color: '#047857' }}>
                    {roadTaxAmountDisplay ? `${roadTaxAmountDisplay} · ` : ''}
                    {roadTaxPaidDate ? `Paid ${roadTaxPaidDate} · ` : ''}
                    Surfaced to SM morning view.
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {tempCertDoc && (
                    <DocumentPreviewModal
                      documentId={tempCertDoc.id}
                      label={`Temp Certificate${tempCertDoc.version ? ` v${tempCertDoc.version}` : ''}`}
                      title="Temporary Registration Certificate"
                      subtitle={rtoRegistrationNo || `Road Tax #${roadTaxReceiptNo}`}
                    />
                  )}
                  {roadTaxDoc && (
                    <DocumentPreviewModal
                      documentId={roadTaxDoc.id}
                      label={`Road Tax Receipt${roadTaxDoc.version ? ` v${roadTaxDoc.version}` : ''}`}
                      title="Kerala e-Treasury Road Tax Receipt"
                      subtitle={roadTaxReceiptNo}
                    />
                  )}
                </div>
              </div>
            ) : (
              <section
                className={styles.vahanSaveCard}
                style={{ borderColor: '#fcd34d', background: '#fffbeb' }}
                aria-label="Upload Temporary Registration Certificate"
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <div>
                    <strong style={{ fontSize: 14.5, color: '#92400e' }}>
                      Temporary Registration Waiting · Upload Certificate to Complete
                    </strong>
                    <div style={{ fontSize: 12, color: '#78350f', marginTop: 2 }}>
                      Road Tax #{roadTaxReceiptNo}{roadTaxAmountDisplay ? ` (${roadTaxAmountDisplay})` : ''} paid{roadTaxPaidDate ? ` on ${roadTaxPaidDate}` : ''}. Upload the Temporary Registration Certificate (PDF, JPEG, or PNG) before Temporary Registration is considered complete.
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {tempCertDoc && (
                      <DocumentPreviewModal
                        documentId={tempCertDoc.id}
                        label={`Attached Cert${tempCertDoc.version ? ` v${tempCertDoc.version}` : ''}`}
                        title="Temporary Registration Certificate"
                        subtitle={tempCertDoc.filename || roadTaxReceiptNo}
                      />
                    )}
                    {roadTaxDoc && (
                      <DocumentPreviewModal
                        documentId={roadTaxDoc.id}
                        label={`Road Tax Receipt${roadTaxDoc.version ? ` v${roadTaxDoc.version}` : ''}`}
                        title="Kerala e-Treasury Road Tax Receipt"
                        subtitle={roadTaxReceiptNo}
                      />
                    )}
                  </div>
                </div>

                <form onSubmit={handleCompleteTempRegistration} style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, width: '100%' }}>
                    <div className={styles.fieldCol}>
                      <span className={styles.fieldLabel}>Temporary Registration Certificate (PDF / JPEG / PNG) *</span>
                      <input
                        ref={tempCertInputRef}
                        type="file"
                        accept="application/pdf,image/jpeg,image/png"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const file = e.target.files?.[0] || null;
                          setSelectedTempCertFile(file);
                        }}
                      />
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className={styles.copyBtn}
                          style={{
                            padding: '8px 14px',
                            fontSize: 13,
                            fontWeight: 700,
                            borderColor: selectedTempCertFile || tempCertDoc ? '#059669' : '#d97706',
                            background: selectedTempCertFile || tempCertDoc ? '#ecfdf5' : '#ffffff',
                            color: selectedTempCertFile || tempCertDoc ? '#047857' : '#92400e',
                          }}
                          disabled={isPending}
                          onClick={() => tempCertInputRef.current?.click()}
                        >
                          {selectedTempCertFile
                            ? `Selected: ${selectedTempCertFile.name}`
                            : tempCertDoc
                            ? `Replace Certificate (${tempCertDoc.filename || 'Attached'})`
                            : 'Choose Certificate File *'}
                        </button>
                        {selectedTempCertFile && (
                          <button
                            type="button"
                            className={styles.copyBtn}
                            disabled={isPending}
                            onClick={() => {
                              setSelectedTempCertFile(null);
                              if (tempCertInputRef.current) tempCertInputRef.current.value = '';
                            }}
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>

                    <label className={styles.fieldCol}>
                      <span className={styles.fieldLabel}>Temp Reg / Permit No. (Optional)</span>
                      <input
                        name="temp_reg_no"
                        value={tempRegNoInput}
                        onChange={(e) => setTempRegNoInput(e.target.value.toUpperCase())}
                        placeholder="e.g. KL-07-TMP-2026-101"
                        className={styles.vahanInput}
                      />
                    </label>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                    <button
                      type="submit"
                      className={styles.vahanSaveBtn}
                      disabled={isPending || (!selectedTempCertFile && !tempCertDoc?.id)}
                      style={{
                        opacity: isPending || (!selectedTempCertFile && !tempCertDoc?.id) ? 0.55 : 1,
                        cursor: isPending || (!selectedTempCertFile && !tempCertDoc?.id) ? 'not-allowed' : 'pointer',
                      }}
                    >
                      {isPending ? 'Uploading & Completing...' : 'Upload Certificate & Complete Temp Reg ✓'}
                    </button>
                  </div>
                </form>
              </section>
            )
          ) : hasPermanentPlate ? (
            <div className={styles.statusBannerDone}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <strong>Permanent Registration Completed ✓</strong>
                <span className={styles.vahanPill}>{rtoRegistrationNo}</span>
                <span style={{ fontSize: 12, color: '#047857' }}>
                  {[rtoLocation || '', rtoRegistrationDate || '', hsrpStatus ? `HSRP: ${hsrpStatus}` : '', rcStatus ? `RC: ${rcStatus}` : '']
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <CopyButton value={rtoRegistrationNo || ''} label="Vehicle Plate No" />
                {roadTaxDoc && (
                  <DocumentPreviewModal
                    documentId={roadTaxDoc.id}
                    label={`Road Tax Receipt${roadTaxDoc.version ? ` v${roadTaxDoc.version}` : ''}`}
                    title="Kerala e-Treasury Road Tax Receipt"
                    subtitle={roadTaxReceiptNo}
                  />
                )}
              </div>
            </div>
          ) : (
            <section className={styles.vahanSaveCard} style={{ borderColor: '#fcd34d', background: '#fffbeb' }} aria-label="Allocate Permanent Vehicle Number Plate">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <strong style={{ fontSize: 14.5, color: '#92400e' }}>
                    Waiting for Vehicle Number Plate Allocation
                  </strong>
                  <div style={{ fontSize: 12, color: '#78350f', marginTop: 2 }}>
                    Road Tax #{roadTaxReceiptNo}{roadTaxAmountDisplay ? ` (${roadTaxAmountDisplay})` : ''} paid{roadTaxPaidDate ? ` on ${roadTaxPaidDate}` : ''}. Enter allocated plate number to complete registration.
                  </div>
                </div>
                {roadTaxDoc && (
                  <DocumentPreviewModal
                    documentId={roadTaxDoc.id}
                    label={`Road Tax Receipt${roadTaxDoc.version ? ` v${roadTaxDoc.version}` : ''}`}
                    title="Kerala e-Treasury Road Tax Receipt"
                    subtitle={roadTaxReceiptNo}
                  />
                )}
              </div>

              <ActionForm action={recordRTORegistration} label="Allocate Number Plate & Complete ✓">
                <input type="hidden" name="operation" value={operationId} />
                <input type="hidden" name="booking" value={bookingId} />
                <input type="hidden" name="revision" value={revision} />
                <input type="hidden" name="as_role" value={asRole} />
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, width: '100%' }}>
                  <label className={styles.fieldCol}>
                    <span className={styles.fieldLabel}>Vehicle Number Plate *</span>
                    <input
                      name="registration_no"
                      required
                      placeholder="e.g. KL-07-CS-4491"
                      className={styles.vahanInput}
                    />
                  </label>
                  <label className={styles.fieldCol}>
                    <span className={styles.fieldLabel}>Registration Date *</span>
                    <input
                      name="registration_date"
                      type="date"
                      required
                      defaultValue={todayIso}
                      className={styles.vahanInput}
                      style={{ textTransform: 'none', fontFamily: 'inherit', fontSize: 13.5 }}
                    />
                  </label>
                  <label className={styles.fieldCol}>
                    <span className={styles.fieldLabel}>RTO Office</span>
                    <input
                      name="location"
                      defaultValue={stage1.rto_name ? `${stage1.rto_name} RTO` : 'Ernakulam RTO (KL-07)'}
                      className={styles.vahanInput}
                      style={{ textTransform: 'none', fontFamily: 'inherit', fontSize: 13.5 }}
                    />
                  </label>
                  <label className={styles.fieldCol}>
                    <span className={styles.fieldLabel}>HSRP Status</span>
                    <select name="hsrp_status" defaultValue="fitted" className={styles.vahanInput} style={{ textTransform: 'none', fontFamily: 'inherit', fontSize: 13.5 }}>
                      <option value="fitted">Plates Embossed &amp; Fitted</option>
                      <option value="received">Plates Received</option>
                      <option value="pending">Pending</option>
                    </select>
                  </label>
                  <label className={styles.fieldCol}>
                    <span className={styles.fieldLabel}>RC Status</span>
                    <select name="rc_status" defaultValue="generated" className={styles.vahanInput} style={{ textTransform: 'none', fontFamily: 'inherit', fontSize: 13.5 }}>
                      <option value="generated">Digital RC Generated</option>
                      <option value="dispatched">Dispatched by RTO Post</option>
                      <option value="received">Smart Card Received</option>
                    </select>
                  </label>
                </div>
              </ActionForm>
            </section>
          )}
        </AccordionSection>
      ),
    },
    {
      key: 'vahan_verify',
      visible: Boolean(accountsReturnedAt || vehicleInvoiceDoc || fastagDoc),
      priority: needsVahanRoadTaxVerify ? 1 : 5,
      render: () => (
        <AccordionSection
          key="vahan_verify"
          title="VAHAN Docs & Amount Check → Send for Road Tax"
          summary={[
            accountsRecord?.tally_voucher_no ? `Tally #${String(accountsRecord.tally_voucher_no)}` : '',
            accountsRecord?.fastag_tag_id ? `FASTag ${String(accountsRecord.fastag_tag_id)}` : '',
            isVahanDocsVerified ? 'Verified & Sent to Accounts ✓' : 'Verify VAHAN docs & amounts',
          ]
            .filter(Boolean)
            .join(' · ')}
          badgeLabel={isVahanDocsVerified ? 'Sent for Road Tax ✓' : 'Priority Action'}
          tone={isVahanDocsVerified ? 'done' : 'priority'}
          isOpen={openSections.vahan_verify}
          onToggle={() => toggleSection('vahan_verify')}
        >
          <div className={`${styles.vahanVerifyCard} ${isVahanDocsVerified ? styles.vahanVerifyCardDone : ''}`}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 13.5, color: '#0f172a' }}>
                  {accountsReturnedAt ? 'Returned from Accounts (Tally & FASTag)' : 'Accounts Uploads Ready'}
                </strong>
                {Boolean(accountsRecord?.tally_voucher_no || accountsRecord?.invoice_number) && (
                  <span className={styles.vahanPill}>
                    {[
                      accountsRecord?.tally_voucher_no ? `Tally #${String(accountsRecord.tally_voucher_no)}` : '',
                      accountsRecord?.invoice_number ? `Inv #${String(accountsRecord.invoice_number)}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
                {Boolean(accountsRecord?.fastag_tag_id || accountsRecord?.fastag_bank) && (
                  <span className={styles.vahanPill}>
                    FASTag:{' '}
                    {[accountsRecord?.fastag_bank, accountsRecord?.fastag_tag_id]
                      .filter(Boolean)
                      .map(v => String(v))
                      .join(' · ')}
                  </span>
                )}
                {vahanAppNo && <CopyButton value={vahanAppNo} label="VAHAN App No" />}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {vehicleInvoiceDoc && (
                  <DocumentPreviewModal
                    documentId={vehicleInvoiceDoc.id}
                    label={`Tally Form${vehicleInvoiceDoc.version ? ` v${vehicleInvoiceDoc.version}` : ''}`}
                    title="Tally Form / Commercial Tax Invoice"
                    subtitle={String(accountsRecord?.invoice_number || stage1.customer_name || '')}
                  />
                )}
                {fastagDoc && (
                  <DocumentPreviewModal
                    documentId={fastagDoc.id}
                    label={`FASTag Receipt${fastagDoc.version ? ` v${fastagDoc.version}` : ''}`}
                    title="FASTag Issuance Slip"
                    subtitle={String(accountsRecord?.fastag_tag_id || stage1.customer_name || '')}
                  />
                )}
              </div>
            </div>

            {accountsReturnedAt && (
              isVahanDocsVerified ? (
                <div className={`${styles.vahanVerifyToggle} ${styles.vahanVerifyToggleLocked}`}>
                  <span className={`${styles.vahanVerifyCheck} ${styles.vahanVerifyCheckDone}`} aria-hidden="true">
                    ✓
                  </span>
                  <span className={styles.vahanVerifyText}>
                    <strong>VAHAN Portal Documents &amp; Amounts Verified · Sent to Accounts for Road Tax ✓</strong>
                    <small>
                      Accounts pays Road Tax in VAHAN, enters the Reference ID, and uploads the challan receipt.
                    </small>
                  </span>
                </div>
              ) : (
                <>
                  <label className={`${styles.vahanVerifyToggle} ${vahanDocsChecked ? styles.vahanVerifyToggleLocked : ''}`}>
                    <input
                      type="checkbox"
                      checked={vahanDocsChecked}
                      disabled={isPending}
                      onChange={(e) => handleToggleDocsVerified(e.target.checked)}
                      style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }}
                    />
                    <span
                      className={`${styles.vahanVerifyCheck} ${vahanDocsChecked ? styles.vahanVerifyCheckDone : ''}`}
                      aria-hidden="true"
                    >
                      {vahanDocsChecked ? '✓' : ''}
                    </span>
                    <span className={styles.vahanVerifyText}>
                      <strong>1. Uploaded &amp; verified all documents on VAHAN portal</strong>
                      <small>
                        KYC, Insurance Policy, Sale Letter, Disclaimer, Tally Form &amp; FASTag Receipt checked on VAHAN.
                      </small>
                    </span>
                  </label>

                  <label className={`${styles.vahanVerifyToggle} ${vahanAmountChecked ? styles.vahanVerifyToggleLocked : ''}`}>
                    <input
                      type="checkbox"
                      checked={vahanAmountChecked}
                      disabled={isPending}
                      onChange={(e) => handleToggleAmountVerified(e.target.checked)}
                      style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }}
                    />
                    <span
                      className={`${styles.vahanVerifyCheck} ${vahanAmountChecked ? styles.vahanVerifyCheckDone : ''}`}
                      aria-hidden="true"
                    >
                      {vahanAmountChecked ? '✓' : ''}
                    </span>
                    <span className={styles.vahanVerifyText}>
                      <strong>2. Verified owner, vehicle values &amp; amounts on VAHAN portal</strong>
                      <small>
                        {[
                          expectedRoadTaxDisplay ? `Road Tax ${expectedRoadTaxDisplay}` : '',
                          verifiedExShowroomDisplay ? `Ex-Showroom ${verifiedExShowroomDisplay}` : '',
                          verifiedTotalDisplay ? `Invoice Total ${verifiedTotalDisplay}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Confirm owner, chassis/engine & fee amounts before sending for Road Tax.'}
                      </small>
                    </span>
                  </label>

                  {vahanDocsChecked && vahanAmountChecked && (
                    <div className={styles.vahanVerifyActions}>
                      <span style={{ fontSize: 12, fontWeight: 650, color: '#047857' }}>
                        ✓ Both VAHAN checks ticked — ready to send to Accounts for Road Tax
                      </span>
                      <button
                        type="button"
                        className={styles.openRoadTaxModalBtn}
                        disabled={isPending}
                        onClick={() => setShowRoadTaxPopup(true)}
                      >
                        Send to Accounts →
                      </button>
                    </div>
                  )}
                </>
              )
            )}
          </div>
        </AccordionSection>
      ),
    },
    {
      key: 'handoff',
      visible: true,
      priority: needsVahanAndDocsEntry ? 2 : 7,
      render: () => (
        <AccordionSection
          key="handoff"
          title="VAHAN Application No. & Optional Handoff Docs"
          summary={[
            vahanAppNo ? `VAHAN ${vahanAppNo}` : 'VAHAN App No. pending',
            saleLetterDoc?.id ? 'Sale Letter ✓' : '',
            disclaimerDoc?.id ? 'Disclaimer ✓' : '',
          ]
            .filter(Boolean)
            .join(' · ')}
          badgeLabel={isReadyForAccounts ? 'Saved ✓' : isInsuranceReturned ? 'Action Needed' : 'Waiting Insurance'}
          tone={isReadyForAccounts ? 'done' : isInsuranceReturned ? 'priority' : 'ref'}
          isOpen={openSections.handoff}
          onToggle={() => toggleSection('handoff')}
        >
          {/* 1. VAHAN Application Number */}
          <form onSubmit={handleSaveVahan} className={styles.vahanSaveCard}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 14.5, color: '#0f172a' }}>
                  VAHAN Application Number *
                </strong>
                {vahanEnteredAt && (
                  <span style={{ fontSize: 11.5, color: '#64748b' }}>
                    Saved {new Date(vahanEnteredAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'short' })}
                  </span>
                )}
              </div>
              {appNoInput.trim() && <CopyButton value={appNoInput.trim().toUpperCase()} label="VAHAN App No" />}
            </div>

            <div className={styles.vahanGrid}>
              <label className={styles.fieldCol}>
                <input
                  name="vahan_app_no"
                  aria-label="VAHAN Application No."
                  required
                  disabled={!isInsuranceReturned || isPending}
                  placeholder="e.g. KL26092914138925"
                  value={appNoInput}
                  onChange={(e) => setAppNoInput(e.target.value.toUpperCase())}
                  className={styles.vahanInput}
                />
              </label>

              {hasTypedAppNo && (
                <button
                  type="submit"
                  disabled={!isInsuranceReturned || isPending}
                  className={styles.saveBtn}
                >
                  {isPending && !uploadingKind
                    ? 'Saving...'
                    : vahanAppNo
                    ? 'Update Application No. ✓'
                    : 'Save Application No. ✓'}
                </button>
              )}
            </div>
          </form>

          {/* 2. Sale Letter & Customer Disclaimer (Optional) */}
          <section className={styles.sectionCard} aria-label="Optional Documents">
            <div className={styles.sectionHead}>
              <h3>Sale Letter &amp; Customer Disclaimer (Optional)</h3>
            </div>

            <div className={styles.uploadDocsGrid}>
              <div className={`${styles.uploadSlotCard} ${saleLetterDoc?.id ? styles.uploadSlotCardDone : ''}`}>
                <div className={styles.uploadSlotHead}>
                  <span className={styles.uploadSlotTitle}>Sale Letter</span>
                  <span className={saleLetterDoc?.id ? styles.checkPillDone : styles.checkPillPending}>
                    {saleLetterDoc?.id ? `Uploaded${saleLetterDoc.version ? ` v${saleLetterDoc.version}` : ''}` : 'Optional'}
                  </span>
                </div>
                {saleLetterDoc?.filename && (
                  <div className={styles.uploadSlotMeta}>{saleLetterDoc.filename}</div>
                )}
                <input
                  ref={saleLetterInputRef}
                  type="file"
                  accept=".pdf,image/jpeg,image/png"
                  aria-label="Upload Sale Letter"
                  style={{ display: 'none' }}
                  onChange={(e) => handleDocUpload('sale_letter', e)}
                />
                <div className={styles.uploadSlotActions}>
                  <button
                    type="button"
                    disabled={!isInsuranceReturned || isPending}
                    onClick={() => saleLetterInputRef.current?.click()}
                    className={`${styles.uploadTriggerBtn} ${saleLetterDoc?.id ? styles.uploadTriggerBtnDone : ''}`}
                  >
                    {uploadingKind === 'sale_letter'
                      ? 'Uploading...'
                      : saleLetterDoc?.id
                      ? 'Replace Sale Letter'
                      : 'Upload Sale Letter'}
                  </button>
                  {saleLetterDoc && (
                    <DocumentPreviewModal
                      documentId={saleLetterDoc.id}
                      label="Preview"
                      title="Sale Letter"
                      subtitle={stage1.customer_name || 'Customer'}
                    />
                  )}
                </div>
              </div>

              <div className={`${styles.uploadSlotCard} ${disclaimerDoc?.id ? styles.uploadSlotCardDone : ''}`}>
                <div className={styles.uploadSlotHead}>
                  <span className={styles.uploadSlotTitle}>Customer Disclaimer</span>
                  <span className={disclaimerDoc?.id ? styles.checkPillDone : styles.checkPillPending}>
                    {disclaimerDoc?.id ? `Uploaded${disclaimerDoc.version ? ` v${disclaimerDoc.version}` : ''}` : 'Optional'}
                  </span>
                </div>
                {disclaimerDoc?.filename && (
                  <div className={styles.uploadSlotMeta}>{disclaimerDoc.filename}</div>
                )}
                <input
                  ref={disclaimerInputRef}
                  type="file"
                  accept=".pdf,image/jpeg,image/png"
                  aria-label="Upload Customer Disclaimer Document"
                  style={{ display: 'none' }}
                  onChange={(e) => handleDocUpload('disclaimer', e)}
                />
                <div className={styles.uploadSlotActions}>
                  <button
                    type="button"
                    disabled={!isInsuranceReturned || isPending}
                    onClick={() => disclaimerInputRef.current?.click()}
                    className={`${styles.uploadTriggerBtn} ${disclaimerDoc?.id ? styles.uploadTriggerBtnDone : ''}`}
                  >
                    {uploadingKind === 'disclaimer'
                      ? 'Uploading...'
                      : disclaimerDoc?.id
                      ? 'Replace Disclaimer'
                      : 'Upload Disclaimer'}
                  </button>
                  {disclaimerDoc && (
                    <DocumentPreviewModal
                      documentId={disclaimerDoc.id}
                      label="Preview"
                      title="Customer Disclaimer Document"
                      subtitle={stage1.customer_name || 'Customer'}
                    />
                  )}
                </div>
              </div>
            </div>
          </section>
        </AccordionSection>
      ),
    },
    {
      key: 'docs',
      visible: docsCount > 0,
      priority: needsVahanAndDocsEntry || needsVahanRoadTaxVerify ? 3 : 8,
      render: () => (
        <AccordionSection
          key="docs"
          title="All Documents & Forms Pack (VAHAN Upload Set)"
          summary={`${docsCount} ready scans attached — click any pill to preview`}
          badgeLabel={`${docsCount} Ready`}
          tone="ref"
          isOpen={openSections.docs}
          onToggle={() => toggleSection('docs')}
        >
          <div className={styles.docsStripItems}>
            {aadhaarDoc && (
              <DocumentPreviewModal
                documentId={aadhaarDoc.id}
                label="Aadhaar"
                title="Aadhaar Card"
                subtitle={stage1.customer_name || 'Customer'}
              />
            )}
            {panDoc && (
              <DocumentPreviewModal
                documentId={panDoc.id}
                label="PAN"
                title="PAN Card"
                subtitle={stage1.customer_name || 'Customer'}
              />
            )}
            {customerPhotoDoc && (
              <DocumentPreviewModal
                documentId={customerPhotoDoc.id}
                label="Photo"
                title="Customer Photo"
                subtitle={stage1.customer_name || 'Customer'}
              />
            )}
            {insurancePolicyDoc && (
              <DocumentPreviewModal
                documentId={insurancePolicyDoc.id}
                label={`Insurance Policy${policyNumber ? ` #${policyNumber}` : ''}`}
                title="Motor Insurance Policy Copy"
                subtitle={companyName || stage1.customer_name || 'Policy'}
              />
            )}
            {saleLetterDoc && (
              <DocumentPreviewModal
                documentId={saleLetterDoc.id}
                label={`Sale Letter${saleLetterDoc.version ? ` v${saleLetterDoc.version}` : ''}`}
                title="Signed Sale Letter"
                subtitle={stage1.customer_name || 'Customer'}
              />
            )}
            {disclaimerDoc && (
              <DocumentPreviewModal
                documentId={disclaimerDoc.id}
                label={`Disclaimer${disclaimerDoc.version ? ` v${disclaimerDoc.version}` : ''}`}
                title="Customer Disclaimer Document"
                subtitle={stage1.customer_name || 'Customer'}
              />
            )}
            {vahanAckDoc && (
              <DocumentPreviewModal
                documentId={vahanAckDoc.id}
                label={`VAHAN Ack${vahanAppNo ? ` (${vahanAppNo})` : ''}`}
                title="VAHAN Acknowledgement Slip"
                subtitle={stage1.customer_name || 'Customer'}
              />
            )}
            {vehicleInvoiceDoc && (
              <DocumentPreviewModal
                documentId={vehicleInvoiceDoc.id}
                label={`Tally Form${vehicleInvoiceDoc.version ? ` v${vehicleInvoiceDoc.version}` : ''}`}
                title="Tally Form / Commercial Tax Invoice"
                subtitle={String(accountsRecord?.invoice_number || stage1.customer_name || '')}
              />
            )}
            {fastagDoc && (
              <DocumentPreviewModal
                documentId={fastagDoc.id}
                label={`FASTag Receipt${fastagDoc.version ? ` v${fastagDoc.version}` : ''}`}
                title="FASTag Issuance Slip"
                subtitle={String(accountsRecord?.fastag_tag_id || stage1.customer_name || '')}
              />
            )}
            {form20Doc && (
              <DocumentPreviewModal
                documentId={form20Doc.id}
                label={`Form 20${form20Doc.version ? ` v${form20Doc.version}` : ''}`}
                title="Form 20 (Registration Application)"
                subtitle={stage1.customer_name || 'Customer'}
              />
            )}
            {form21Doc && (
              <DocumentPreviewModal
                documentId={form21Doc.id}
                label={`Form 21${form21Doc.version ? ` v${form21Doc.version}` : ''}`}
                title="Form 21 (Sale Certificate)"
                subtitle={stage1.customer_name || 'Customer'}
              />
            )}
            {form22Doc && (
              <DocumentPreviewModal
                documentId={form22Doc.id}
                label={`Form 22${form22Doc.version ? ` v${form22Doc.version}` : ''}`}
                title="Form 22 (Roadworthiness)"
                subtitle={stage1.customer_name || 'Customer'}
              />
            )}
            {form34Doc && (
              <DocumentPreviewModal
                documentId={form34Doc.id}
                label={`Form 34${form34Doc.version ? ` v${form34Doc.version}` : ''}`}
                title="Form 34 (HP Endorsement)"
                subtitle={stage1.customer_name || 'Customer'}
              />
            )}
          </div>
        </AccordionSection>
      ),
    },
    {
      key: 'insurance_ref',
      visible: true,
      priority: isInsuranceReturned && !vahanAppNo ? 4 : 9,
      render: () => (
        <AccordionSection
          key="insurance_ref"
          title="Insurance Policy Details (Copy-Paste Reference)"
          summary={
            isExternalInsurance
              ? `External (${externalReasonText || 'Customer Own'})${policyNumber ? ` · #${policyNumber}` : ''}`
              : [companyName, policyNumber ? `Policy #${policyNumber}` : '', premiumDisplay].filter(Boolean).join(' · ') || 'Awaiting Insurance'
          }
          badgeLabel={isExternalInsurance ? 'External' : companyName ? 'In-House ✓' : 'Reference'}
          tone={isInsuranceReturned ? 'done' : 'ref'}
          isOpen={openSections.insurance_ref}
          onToggle={() => toggleSection('insurance_ref')}
        >
          <div className={styles.kvGrid}>
            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>
                  {isExternalInsurance ? 'External Insurer Name' : 'Insurance Company Name'}
                </span>
                <CopyButton value={companyName} label="Insurance Company" />
              </div>
              <span className={styles.kvValue}>{companyName || (isExternalInsurance ? 'External Insurance' : '—')}</span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>Policy / Cover Note Number</span>
                <CopyButton value={policyNumber} label="Policy Number" />
              </div>
              <span className={`${styles.kvValue} ${styles.kvValueMono}`}>{policyNumber || '—'}</span>
            </div>

            {!isExternalInsurance ? (
              <>
                <div className={styles.kvRow}>
                  <div className={styles.kvTop}>
                    <span className={styles.kvLabel}>Policy Tenure &amp; Coverage Plan</span>
                    <CopyButton
                      value={[tenureText, coverageText].filter(Boolean).join(' · ')}
                      label="Policy Plan"
                    />
                  </div>
                  <span className={styles.kvValue}>
                    {[tenureText, coverageText].filter(Boolean).join(' · ') || '—'}
                  </span>
                </div>

                <div className={styles.kvRow}>
                  <div className={styles.kvTop}>
                    <span className={styles.kvLabel}>Policy Period (Start → End)</span>
                    <CopyButton value={policyPeriod} label="Policy Period" />
                  </div>
                  <span className={styles.kvValue}>{policyPeriod || 'As on uploaded policy copy'}</span>
                </div>

                <div className={styles.kvRow}>
                  <div className={styles.kvTop}>
                    <span className={styles.kvLabel}>Premium &amp; IDV</span>
                    <CopyButton value={premiumDisplay || idvDisplay} label="Premium / IDV" />
                  </div>
                  <span className={styles.kvValue}>
                    {[
                      premiumDisplay ? `Premium ${premiumDisplay}` : '',
                      idvDisplay ? `IDV ${idvDisplay}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </span>
                </div>

                <div className={styles.kvRow}>
                  <div className={styles.kvTop}>
                    <span className={styles.kvLabel}>Personal Accident (PA) Cover</span>
                    <CopyButton value={paCover} label="PA Cover" />
                  </div>
                  <span className={styles.kvValue}>{paCover || '—'}</span>
                </div>
              </>
            ) : (
              <>
                <div className={styles.kvRow}>
                  <div className={styles.kvTop}>
                    <span className={styles.kvLabel}>External Reason</span>
                    <CopyButton value={externalReasonText} label="External Reason" />
                  </div>
                  <span className={styles.kvValue}>{externalReasonText || '—'}</span>
                </div>
                <div className={styles.kvRow}>
                  <div className={styles.kvTop}>
                    <span className={styles.kvLabel}>Reporting Remarks</span>
                    <CopyButton value={externalNotes} label="External Notes" />
                  </div>
                  <span className={styles.kvValue}>{externalNotes || '—'}</span>
                </div>
              </>
            )}
          </div>
        </AccordionSection>
      ),
    },
    {
      key: 'dossier_ref',
      visible: true,
      priority: isInsuranceReturned && !vahanAppNo ? 5 : 10,
      render: () => (
        <AccordionSection
          key="dossier_ref"
          title="VAHAN Entry Reference (Owner, Vehicle & KYC Copy-Paste)"
          summary={[stage1.customer_name, allocationRef, stage1.mobile_aadhaar, stage1.rto_name].filter(Boolean).join(' · ')}
          badgeLabel="Copy-Paste"
          tone="ref"
          isOpen={openSections.dossier_ref}
          onToggle={() => toggleSection('dossier_ref')}
        >
          <div className={styles.kvGrid}>
            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>Customer Name (Registered)</span>
                <CopyButton value={stage1.customer_name} label="Customer Name" />
              </div>
              <span className={styles.kvValue}>{stage1.customer_name || '—'}</span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>S/o · D/o · W/o · Designation</span>
                <CopyButton value={stage1.relation_designation} label="Relation / Designation" />
              </div>
              <span className={styles.kvValue}>{stage1.relation_designation || '—'}</span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>Customer Mobile (Aadhaar / VAHAN OTP)</span>
                <CopyButton value={stage1.mobile_aadhaar} label="Mobile Number" />
              </div>
              <span className={styles.kvValue} style={{ color: '#1d4ed8', fontWeight: 700 }}>
                {stage1.mobile_aadhaar || '—'}
              </span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>Mobile (FASTag) · E-mail</span>
                <CopyButton value={stage1.email || stage1.mobile_fastag} label="Email / FASTag Mobile" />
              </div>
              <span className={styles.kvValue}>
                {[stage1.mobile_fastag, stage1.email].filter(Boolean).join(' · ') || '—'}
              </span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>PAN No.</span>
                <CopyButton value={stage1.pan_no} label="PAN Number" />
              </div>
              <span className={`${styles.kvValue} ${styles.kvValueMono}`}>{stage1.pan_no || '—'}</span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>Driving Licence No.</span>
                <CopyButton value={stage1.driving_licence_no} label="Driving Licence" />
              </div>
              <span className={`${styles.kvValue} ${styles.kvValueMono}`}>
                {stage1.driving_licence_no || '—'}
              </span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>RTO Name &amp; Usage Category</span>
                <CopyButton value={stage1.rto_name} label="RTO Name" />
              </div>
              <span className={styles.kvValue}>
                {[stage1.rto_name, stage1.insurance_usage === 'taxi' ? 'Taxi' : 'Private'].filter(Boolean).join(' · ') || '—'}
              </span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>CTDMS Invoice No.</span>
                <CopyButton value={ctdmsInvoiceNo || stage1.ctdms_invoice_no || ''} label="CTDMS Invoice No" />
              </div>
              <span className={`${styles.kvValue} ${styles.kvValueMono}`}>
                {ctdmsInvoiceNo || stage1.ctdms_invoice_no || '—'}
              </span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>VIN / Chassis No.</span>
                <CopyButton value={allocationRef || ''} label="VIN / Chassis No" />
              </div>
              <span className={`${styles.kvValue} ${styles.kvValueMono}`}>{allocationRef || '—'}</span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>Engine No.</span>
                <CopyButton value={engineNo || ''} label="Engine No" />
              </div>
              <span className={`${styles.kvValue} ${styles.kvValueMono}`}>{engineNo || '—'}</span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>Car Model · Suffix · Colour</span>
                <CopyButton value={[modelDisplay, stage1.colour].filter(Boolean).join(' · ')} label="Vehicle" />
              </div>
              <span className={styles.kvValue}>
                {[modelDisplay, stage1.colour].filter(Boolean).join(' · ') || '—'}
              </span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>Delivery Schedule</span>
                <CopyButton value={deliveryDisplay} label="Delivery Schedule" />
              </div>
              <span className={styles.kvValue}>{deliveryDisplay || '—'}</span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>Permanent Address &amp; PIN</span>
                <CopyButton value={permAddressFull} label="Permanent Address" />
              </div>
              <span className={styles.kvValue}>{permAddressFull || '—'}</span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>Temporary Address &amp; PIN</span>
                <CopyButton value={tempAddressFull} label="Temporary Address" />
              </div>
              <span className={styles.kvValue}>{tempAddressFull || '—'}</span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>Finance / Hypothecation</span>
                <CopyButton value={stage1.hypothecation || financeDisplay} label="Hypothecation" />
              </div>
              <span className={styles.kvValue}>{financeDisplay}</span>
            </div>

            <div className={styles.kvRow}>
              <div className={styles.kvTop}>
                <span className={styles.kvLabel}>Nominee Details</span>
                <CopyButton value={stage1.nominee_name || nomineeDisplay} label="Nominee" />
              </div>
              <span className={styles.kvValue}>{nomineeDisplay || '—'}</span>
            </div>
          </div>
        </AccordionSection>
      ),
    },
  ];

  const orderedVisibleSections = sectionItems
    .filter(s => s.visible)
    .sort((a, b) => a.priority - b.priority);

  return (
    <div className={styles.wrap}>
      <div className={styles.topControlsRow}>
        <div className={styles.checklistRow}>
          <span className={isInsuranceReturned ? styles.checkPillDone : styles.checkPillPending}>
            {isInsuranceReturned ? '✓' : '1.'} Insurance Returned
          </span>
          <span className={isVahanAppSaved ? styles.checkPillDone : styles.checkPillPending}>
            {isVahanAppSaved ? '✓' : '2.'} VAHAN No.{isVahanAppSaved ? ` (${vahanAppNo})` : ''}
          </span>
        </div>

        <div className={styles.expandControlGroup}>
          <button
            type="button"
            className={styles.expandCtrlBtn}
            onClick={() => setOpenSections(computePriorityOpenSet())}
          >
            Focus Priority
          </button>
          <button
            type="button"
            className={styles.expandCtrlBtn}
            onClick={expandAllSections}
          >
            Expand All
          </button>
        </div>
      </div>

      {!isInsuranceReturned && (
        <div className={styles.statusBannerPending}>
          <span>
            <strong>Waiting on Insurance Desk</strong>
          </span>
        </div>
      )}

      {orderedVisibleSections.map(s => s.render())}

      {showRoadTaxPopup && !isVahanDocsVerified && (
        <div
          className={styles.roadTaxModalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-labelledby="bo-road-tax-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isPending) setShowRoadTaxPopup(false);
          }}
        >
          <div className={styles.roadTaxModal}>
            <div className={styles.roadTaxModalHead}>
              <h3 id="bo-road-tax-modal-title">Send to Accounts for Road Tax?</h3>
              <button
                type="button"
                className={styles.roadTaxCloseBtn}
                disabled={isPending}
                onClick={() => setShowRoadTaxPopup(false)}
                aria-label="Dismiss"
              >
                ✕
              </button>
            </div>

            <div className={styles.roadTaxModalBody}>
              <div className={styles.roadTaxSummaryGrid}>
                <div className={styles.roadTaxSummaryCell}>
                  <span>Customer · Reg Type</span>
                  <strong>
                    {stage1.customer_name || 'Customer'} · {isTemporaryReg ? 'Temporary' : 'Permanent'}
                  </strong>
                </div>
                <div className={styles.roadTaxSummaryCell}>
                  <span>VAHAN App No.</span>
                  <strong style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
                    {vahanAppNo || '—'}
                  </strong>
                </div>
                <div className={styles.roadTaxSummaryCell}>
                  <span>Road Tax / Invoice Amount</span>
                  <strong>
                    {[
                      expectedRoadTaxDisplay ? `Road Tax ${expectedRoadTaxDisplay}` : '',
                      verifiedTotalDisplay ? `Inv ${verifiedTotalDisplay}` : verifiedExShowroomDisplay ? `Ex-Showroom ${verifiedExShowroomDisplay}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Verified on VAHAN'}
                  </strong>
                </div>
                <div className={styles.roadTaxSummaryCell}>
                  <span>Tally &amp; FASTag</span>
                  <strong>
                    {[
                      accountsRecord?.tally_voucher_no ? `Tally #${String(accountsRecord.tally_voucher_no)}` : '',
                      accountsRecord?.fastag_tag_id ? `FASTag ${String(accountsRecord.fastag_tag_id)}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Returned'}
                  </strong>
                </div>
              </div>

              <div className={styles.checklistRow}>
                <span className={styles.checkPillDone}>✓ VAHAN Docs Verified</span>
                <span className={styles.checkPillDone}>✓ Values &amp; Amount Verified</span>
              </div>
            </div>

            <div className={styles.roadTaxModalFooter}>
              <button
                type="button"
                className={styles.roadTaxDismissBtn}
                disabled={isPending}
                onClick={() => setShowRoadTaxPopup(false)}
              >
                Dismiss
              </button>
              <button
                type="button"
                className={styles.roadTaxSendBtn}
                disabled={isPending}
                onClick={handleConfirmSendRoadTax}
              >
                {isPending ? 'Sending...' : 'Send to Accounts ✓'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
