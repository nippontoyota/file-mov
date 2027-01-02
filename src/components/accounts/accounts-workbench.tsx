'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { ActionForm } from '@/components/action-form';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { FrozenFileBanner } from '@/components/workspace/frozen-file-banner';
import { bookingData } from '@/modules/bookings/fields';
import {
  recordVehicleInvoice,
  recordFastagIssuance,
  recordRoadTaxPayment,
  returnAccountsTallyFastagToBo,
  completeAccountsClearance,
} from '@/modules/accounts/actions';
import { recordFinancialClosure, recordFinalArchive } from '@/modules/delivery/actions';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { RegistrationStage2Data } from '@/modules/bookings/registration';
import type { Json } from '@/lib/database.types';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import styles from './accounts-workbench.module.css';

const FASTAG_BANK_PRESETS = [
  'ICICI Bank (NETC FASTag)',
  'HDFC Bank FASTag',
  'IDFC First Bank FASTag',
  'Kotak Mahindra Bank',
  'SBI FASTag',
  'Axis Bank FASTag',
];

const ARCHIVE_CHECK_ITEMS = [
  { key: 'obf_signed', label: 'Original Signed OBF' },
  { key: 'kyc_copies', label: 'Customer KYC Copies (Aadhaar & PAN)' },
  { key: 'insurance_copy', label: 'Motor Insurance Policy Copy' },
  { key: 'invoice_copy', label: 'Commercial Tax Invoice Copy' },
  { key: 'road_tax_challan', label: 'Kerala e-Treasury Road Tax Receipt' },
  { key: 'gate_pass_signed', label: 'Signed Security Gate Pass & Delivery Receipt' },
];

export interface AccountsRecordData {
  id: string;
  status: string;
  invoice_number?: string | null;
  invoice_date?: string | null;
  ex_showroom_amount?: number | string | null;
  tcs_amount?: number | string | null;
  total_invoice_amount?: number | string | null;
  invoice_document_id?: string | null;
  tally_voucher_no?: string | null;
  tally_entry_date?: string | null;
  tally_narration?: string | null;
  fastag_tag_id?: string | null;
  fastag_bank?: string | null;
  fastag_security_deposit?: number | string | null;
  fastag_wallet_balance?: number | string | null;
  fastag_mobile?: string | null;
  fastag_portal_ref?: string | null;
  fastag_remarks?: string | null;
  fastag_document_id?: string | null;
  road_tax_receipt_no?: string | null;
  road_tax_amount?: number | string | null;
  road_tax_payment_mode?: string | null;
  road_tax_paid_date?: string | null;
  road_tax_document_id?: string | null;
}

export interface AccessoriesSummary {
  id: string;
  status: string;
  bill_number?: string | null;
  total_bill_amount?: number | string | null;
  profit_loss_amount?: number | string | null;
  margin_signed?: boolean | null;
}

export interface DeliverySummary {
  id: string;
  status: string;
  financial_closure_at?: string | null;
  financial_closure_notes?: string | null;
  sm_gate_pass_approved_at?: string | null;
  sm_gate_pass_approved_by_name?: string | null;
  sm_gate_pass_no?: string | null;
  sm_gate_pass_notes?: string | null;
  gate_pass_no?: string | null;
  delivered_at?: string | null;
  security_file_returned_at?: string | null;
  archived_at?: string | null;
  archive_location?: string | null;
}

interface AccountsWorkbenchProps {
  bookingId: string;
  bookingState: string;
  revision: number;
  bookingDataRaw: Json;
  allocationRef?: string | null;
  submission?: SubmissionInfo | null;
  prep: {
    accounts_dispatched_at?: string | null;
    accounts_returned_at?: string | null;
    vahan_docs_verified_at?: string | null;
    road_tax_dispatched_at?: string | null;
    accounts_completed_at?: string | null;
    pdi_dispatched_at?: string | null;
    pdi_status?: string | null;
    pdi_completed_at?: string | null;
    pdi_sent_to_accounts_at?: string | null;
    pdi_sent_to_accounts_by_name?: string | null;
    accessories_dispatched_at?: string | null;
    accessories_completed_at?: string | null;
    accessories_sent_to_accounts_at?: string | null;
    accessories_sent_to_accounts_by_name?: string | null;
    rto_completed_at?: string | null;
    rto_registration_no?: string | null;
    reg_completed_at?: string | null;
    reg_completion_mode?: string | null;
    vahan_app_no?: string | null;
    vahan_entered_at?: string | null;
    form20_data?: Partial<Form20Data> | null;
  } | null;
  policy?: {
    status?: string | null;
    company_name?: string | null;
    policy_number?: string | null;
    policy_start_date?: string | null;
    policy_end_date?: string | null;
    tally_ref?: string | null;
  } | null;
  accounts?: AccountsRecordData | null;
  accessories?: AccessoriesSummary | null;
  delivery?: DeliverySummary | null;
  advancePayment?: {
    amount: number | string;
    payment_method?: string;
    reference_no?: string;
    receipt_no?: string | null;
  } | null;
  invoiceDoc?: { id: string; version?: number; filename?: string } | null;
  fastagDoc?: { id: string; version?: number; filename?: string } | null;
  roadTaxDoc?: { id: string; version?: number; filename?: string } | null;
  policyDoc?: { id: string; version?: number } | null;
  saleLetterDoc?: { id: string; version?: number } | null;
  disclaimerDoc?: { id: string; version?: number } | null;
  vahanAckDoc?: { id: string; version?: number } | null;
  form20Doc?: { id: string; version?: number } | null;
  aadhaarDoc?: { id: string } | null;
  panDoc?: { id: string } | null;
  asParam?: string;
  splitMode?: boolean;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  if (!value.trim()) return null;

  return (
    <button
      type="button"
      className={`${styles.copyBtn} ${copied ? styles.copyBtnCopied : ''}`}
      onClick={() => {
        navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        });
      }}
      title={`Copy ${label}`}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function FileUploadButtonField({
  inputName,
  title,
  emptyHint,
  selectedFileName,
  onFileChange,
  existingDoc,
  previewLabel,
  previewTitle,
  previewSubtitle,
}: {
  inputName: string;
  title: string;
  emptyHint: string;
  selectedFileName: string;
  onFileChange: (fileName: string) => void;
  existingDoc?: { id: string; version?: number; filename?: string } | null;
  previewLabel: string;
  previewTitle: string;
  previewSubtitle: string;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const hasFile = Boolean(selectedFileName || existingDoc?.id);

  return (
    <div className={`${styles.uploadSlot} ${hasFile ? styles.uploadSlotDone : ''}`}>
      <input
        ref={inputRef}
        name={inputName}
        type="file"
        accept=".pdf,image/jpeg,.jpg,.jpeg"
        aria-label={title}
        style={{ display: 'none' }}
        onChange={e => {
          const f = e.target.files?.[0];
          onFileChange(f ? f.name : '');
        }}
      />
      <div className={styles.uploadSlotInfo}>
        <span className={styles.uploadSlotTitle}>{title}</span>
        <span className={styles.uploadSlotMeta}>
          {selectedFileName
            ? `Selected: ${selectedFileName} (ready to upload on save)`
            : existingDoc?.id
            ? `Uploaded: ${existingDoc.filename || 'Document'}${existingDoc.version ? ` · v${existingDoc.version}` : ''}`
            : emptyHint}
        </span>
      </div>
      <div className={styles.uploadSlotActions}>
        {existingDoc && (
          <DocumentPreviewModal
            documentId={existingDoc.id}
            label={previewLabel}
            title={previewTitle}
            subtitle={previewSubtitle}
          />
        )}
        <button
          type="button"
          className={`${styles.uploadBtn} ${hasFile ? styles.uploadBtnDone : ''}`}
          onClick={() => inputRef.current?.click()}
        >
          {selectedFileName
            ? 'Change File'
            : existingDoc?.id
            ? 'Replace (PDF / JPEG)'
            : 'Upload File (PDF / JPEG)'}
        </button>
      </div>
    </div>
  );
}

type Stage1StepKey = 'invoice' | 'fastag';
type PostBoStepKey = 'tax' | 'closure';

export function AccountsWorkbench({
  bookingId,
  bookingState,
  revision,
  bookingDataRaw,
  allocationRef,
  submission,
  prep,
  policy,
  accounts,
  accessories,
  delivery,
  invoiceDoc,
  fastagDoc,
  roadTaxDoc,
  asParam = '',
}: AccountsWorkbenchProps) {
  const parsed = bookingData(bookingDataRaw);
  const f20 = (prep?.form20_data ?? null) as Partial<Form20Data> | null;
  const s2 = (submission?.registration_stage2_data ?? null) as Partial<RegistrationStage2Data> | null;

  const hasInsurance = policy?.status === 'issued';
  const hasTallyNumber = Boolean(accounts?.tally_voucher_no?.trim());
  const hasTallyInvoice = Boolean(accounts?.invoice_number?.trim());
  const hasTallyForm = Boolean(invoiceDoc?.id);
  const hasTallyFlow = hasTallyNumber && hasTallyInvoice && hasTallyForm;

  const hasFastagCompany = Boolean(accounts?.fastag_bank?.trim());
  const hasFastagNo = Boolean(accounts?.fastag_tag_id?.trim());
  const hasFastagReceipt = Boolean(fastagDoc?.id);
  const hasFastagFlow = hasFastagCompany && hasFastagNo && hasFastagReceipt;

  const hasInvoice = Boolean(accounts?.invoice_number);
  const hasFastag = Boolean(accounts?.fastag_tag_id);
  const hasRoadTax = Boolean(accounts?.road_tax_receipt_no);
  const hasRoadTaxFlow = Boolean(hasRoadTax && roadTaxDoc?.id);
  const isReturnedToBo = Boolean(prep?.accounts_returned_at);
  const isRoadTaxUnlocked = Boolean(prep?.road_tax_dispatched_at || prep?.vahan_docs_verified_at || hasRoadTax);
  const readyToReturnToBo = hasTallyFlow && hasFastagFlow;
  const isCleared = Boolean(prep?.accounts_completed_at || accounts?.status === 'cleared');
  const isRegDone = Boolean(prep?.reg_completed_at || prep?.rto_completed_at);
  const isPdiReady = !prep?.pdi_dispatched_at || Boolean(prep?.pdi_sent_to_accounts_at);
  const isAccessoriesReady =
    !prep?.accessories_dispatched_at ||
    Boolean(prep?.accessories_sent_to_accounts_at || accessories?.status === 'forwarded_bo' || accessories?.status === 'completed');
  const isFinancialClosed = Boolean(delivery?.financial_closure_at);
  const isSmGatePassApproved = Boolean(delivery?.sm_gate_pass_approved_at || delivery?.gate_pass_no);
  const isReturnedBySecurity = Boolean(delivery?.security_file_returned_at);
  const isArchived = Boolean(delivery?.archived_at || bookingState === 'archived');
  const showPostBoStage = Boolean(
    isRoadTaxUnlocked || isCleared || isArchived || isReturnedBySecurity || isFinancialClosed
  );

  const [step, setStep] = useState<Stage1StepKey>(() => (hasTallyFlow ? 'fastag' : 'invoice'));
  const [postStep, setPostStep] = useState<PostBoStepKey>(() =>
    isCleared && (isRegDone || isReturnedBySecurity || isFinancialClosed)
      ? 'closure'
      : 'tax'
  );
  const [stage1Open, setStage1Open] = useState(() => !showPostBoStage);
  const [prevShowPostBo, setPrevShowPostBo] = useState(showPostBoStage);
  const postBoSectionRef = useRef<HTMLDivElement | null>(null);

  if (showPostBoStage && !prevShowPostBo) {
    setPrevShowPostBo(true);
    setStage1Open(false);
  } else if (!showPostBoStage && prevShowPostBo) {
    setPrevShowPostBo(false);
  }

  useEffect(() => {
    if (!showPostBoStage) return;
    const timer = window.setTimeout(() => {
      postBoSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 140);
    return () => window.clearTimeout(timer);
  }, [showPostBoStage]);

  const [prevRevision, setPrevRevision] = useState(revision);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [selectedInvoiceFile, setSelectedInvoiceFile] = useState('');
  const [selectedFastagFile, setSelectedFastagFile] = useState('');
  const [selectedRoadTaxFile, setSelectedRoadTaxFile] = useState('');
  const [refBarExpanded, setRefBarExpanded] = useState(false);
  const [tallyDetailsOpen, setTallyDetailsOpen] = useState(false);
  const [fastagDetailsOpen, setFastagDetailsOpen] = useState(false);

  if (revision !== prevRevision) {
    setPrevRevision(revision);
    setOperationId(crypto.randomUUID());
    setSelectedInvoiceFile('');
    setSelectedFastagFile('');
    setSelectedRoadTaxFile('');
  }

  const [fastagBank, setFastagBank] = useState(
    () => accounts?.fastag_bank || ''
  );
  const defaultExShowroom = accounts?.ex_showroom_amount
    ? Number(accounts.ex_showroom_amount)
    : s2?.ex_showroom && Number(s2.ex_showroom) > 0
    ? Number(s2.ex_showroom)
    : 0;
  const defaultTcs = accounts?.tcs_amount != null
    ? Number(accounts.tcs_amount)
    : s2?.tcs != null && Number(s2.tcs) >= 0
    ? Number(s2.tcs)
    : 0;
  const [exShowroomVal, setExShowroomVal] = useState(
    () => (defaultExShowroom > 0 ? String(defaultExShowroom) : '')
  );
  const [tcsVal, setTcsVal] = useState(() => String(defaultTcs));
  const [totalInvoiceVal, setTotalInvoiceVal] = useState(() => {
    if (accounts?.total_invoice_amount) return String(accounts.total_invoice_amount);
    if (defaultExShowroom > 0) return String(defaultExShowroom + defaultTcs);
    return '';
  });

  const [archiveChecks, setArchiveChecks] = useState<Record<string, boolean>>({
    obf_signed: true,
    kyc_copies: true,
    insurance_copy: true,
    invoice_copy: true,
    road_tax_challan: true,
    gate_pass_signed: true,
  });

  const todayIso = new Date().toISOString().split('T')[0];
  const returnTo = `/accounts/${bookingId}?toast=clearance${asParam ? `&as=${encodeURIComponent(asParam)}` : ''}`;

  const s1 = (submission?.registration_stage1_data ?? null) as Partial<{
    customer_name: string;
    mobile_aadhaar: string;
    mobile_fastag: string;
    rto_name: string;
    pan_no: string;
    permanent_address: string;
    permanent_pin: string;
    hypothecation: string;
  }> | null;
  const chassisNo = f20?.chassis_no || allocationRef || '';
  const engineNo = f20?.engine_no || submission?.engine_no || '';
  const fullName = s1?.customer_name || f20?.full_name || parsed.customer_name || '';
  const mobile = s1?.mobile_aadhaar || f20?.mobile_number || parsed.mobile || parsed.contact_person || '';
  const fastagMobileDefault = accounts?.fastag_mobile || s1?.mobile_fastag || mobile;
  const panNumber = s1?.pan_no || f20?.pan_number || '';
  const address =
    (s1?.permanent_address
      ? [s1.permanent_address, s1.permanent_pin ? `PIN ${s1.permanent_pin}` : ''].filter(Boolean).join(', ')
      : '') ||
    f20?.permanent_address ||
    parsed.communication_address ||
    '';
  const financier =
    s1?.hypothecation ||
    (f20?.agreement_type && f20.agreement_type !== 'none' ? (f20.financier_name || '') : '') ||
    submission?.outer_finance_bank ||
    '';

  const readyForClearance = hasInvoice && hasFastag && hasRoadTax;
  const accessoriesMarginMissing = Boolean(accessories?.bill_number && !accessories?.margin_signed);
  const readyForFinalClearance =
    isCleared && isRegDone && isPdiReady && isAccessoriesReady && !accessoriesMarginMissing;

  const stage1Tabs: Array<{ key: Stage1StepKey; num: string; label: string; done: boolean; toneClass: string }> = [
    { key: 'invoice', num: '01', label: 'Tally', done: hasTallyFlow, toneClass: styles.toneIndigo },
    { key: 'fastag', num: '02', label: 'FASTag', done: hasFastagFlow, toneClass: styles.toneTeal },
  ];

  const postBoTabs: Array<{ key: PostBoStepKey; num: string; label: string; done: boolean; toneClass: string }> = [
    { key: 'tax', num: '03', label: 'Road Tax', done: isCleared, toneClass: styles.toneAmber },
    { key: 'closure', num: '04', label: 'Final Clearance', done: isFinancialClosed, toneClass: styles.toneViolet },
  ];

  const renderToggleBar = <T extends string>(
    items: Array<{ key: T; num: string; label: string; done: boolean; toneClass: string }>,
    activeKey: T,
    onSelect: (k: T) => void,
    layoutPrefix: string,
    ariaLabel: string,
  ) => (
    <div className={styles.stepTabs} role="tablist" aria-label={ariaLabel}>
      {items.map(t => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={activeKey === t.key}
          className={`${styles.stepTabBtn} ${t.toneClass} ${activeKey === t.key ? styles.stepTabBtnActive : ''}`}
          onClick={() => onSelect(t.key)}
        >
          {activeKey === t.key && (
            <motion.span
              layoutId={`${layoutPrefix}-${bookingId}`}
              className={styles.stepTabPill}
              transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.68 }}
              aria-hidden="true"
            />
          )}
          <span className={styles.stepTabLabel}>
            <span className={`${styles.stepNum} ${t.done ? styles.stepNumDone : ''}`}>{t.num}</span>
            <span>{t.label}</span>
          </span>
        </button>
      ))}
    </div>
  );

  const primaryCopyRefs = [
    { label: 'Customer', value: fullName },
    { label: 'VIN', value: chassisNo },
    { label: 'VAHAN App', value: prep?.vahan_app_no || '' },
    { label: 'CTDMS Inv', value: submission?.ctdms_invoice_no || '' },
    { label: 'Policy', value: policy?.policy_number || '' },
  ].filter(item => Boolean(item.value && item.value.trim()));

  const extendedCopyRefs = [
    { label: 'Engine', value: engineNo },
    { label: 'FASTag Mob', value: fastagMobileDefault },
    { label: 'PAN', value: panNumber },
    { label: 'Financier', value: financier },
    { label: 'RTO', value: s1?.rto_name || '' },
    { label: 'Tally No.', value: accounts?.tally_voucher_no || '' },
    { label: 'Address', value: address },
  ].filter(item => Boolean(item.value && item.value.trim()));

  const returnChecklist = [
    { done: hasTallyNumber, text: '1. Tally No.' },
    { done: hasTallyInvoice, text: '2. Tally Inv' },
    { done: hasTallyForm, text: '3. Tally Form' },
    { done: hasFastagCompany, text: '4. FASTag Co.' },
    { done: hasFastagNo, text: '5. FASTag No.' },
    { done: hasFastagReceipt, text: '6. FASTag Slip' },
  ];

  const renderReturnToBoCard = () => (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', padding: '2px 0' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' }}>
        <h3 style={{ margin: 0, fontSize: '14.5px', fontWeight: 700, color: '#0f172a' }}>
          Send Tally Form &amp; FASTag Receipt Back to BO
        </h3>
        {isReturnedToBo && <span className={styles.cardHint}>Returned to Back Office</span>}
      </div>

      <div className={styles.refCopyChips} style={{ justifyContent: 'center' }}>
        {returnChecklist.map(item => (
          <span
            key={item.text}
            className={`${styles.stepNum} ${item.done ? styles.stepNumDone : ''}`}
            style={{ padding: '4px 10px', height: 'auto' }}
          >
            {item.done ? `✓ ${item.text}` : item.text}
          </span>
        ))}
      </div>

      {isReturnedToBo ? (
        <div className={styles.issuedSummaryBanner} style={{ width: '100%' }}>
          <div className={styles.issuedSummaryText}>
            <strong>Returned to Back Office ✓</strong>
            <small>
              {showPostBoStage
                ? 'BO VAHAN verification completed — proceed to Road Tax below.'
                : 'Tally form and FASTag slip sent to BO. Road Tax will appear below once BO completes VAHAN verification.'}
            </small>
          </div>
        </div>
      ) : (
        <div className={styles.formSubmitWrap} style={{ width: '100%' }}>
          <ActionForm
            action={returnAccountsTallyFastagToBo}
            label="Send Back to BO ✓"
            centerSubmit
            disabled={!readyToReturnToBo}
            disabledReason="Complete all 6 items above first."
          >
            <input type="hidden" name="operation" value={operationId} />
            <input type="hidden" name="booking" value={bookingId} />
            <input type="hidden" name="revision" value={revision} />
            <input type="hidden" name="as_role" value={asParam} />
          </ActionForm>
        </div>
      )}
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className={styles.wrap}>
        {isSmGatePassApproved && (
          <FrozenFileBanner
            bookingId={bookingId}
            passNo={delivery?.sm_gate_pass_no || delivery?.gate_pass_no}
            approvedAt={delivery?.sm_gate_pass_approved_at}
            approvedBy={delivery?.sm_gate_pass_approved_by_name}
            asParam={asParam || 'acc'}
            canPreviewGatePass
            subtitle="Gate Pass issued by Sales Manager. Accounts edits are frozen — only 1-Page Gate Pass preview and printing are active."
          />
        )}

        <fieldset
          disabled={isSmGatePassApproved}
          style={
            isSmGatePassApproved
              ? {
                  border: 'none',
                  margin: 0,
                  padding: 0,
                  opacity: 0.56,
                  filter: 'grayscale(0.45)',
                  pointerEvents: 'none',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '16px',
                }
              : {
                  border: 'none',
                  margin: 0,
                  padding: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '16px',
                }
          }
        >
        {/* Copy-Paste Reference Bar (shared across all stages) */}
        {(primaryCopyRefs.length > 0 || extendedCopyRefs.length > 0) && (
          <div className={styles.copyRefStrip}>
            <div className={styles.copyRefTop}>
              <div className={styles.refCopyChips}>
                {primaryCopyRefs.map(item => (
                  <span key={item.label} className={styles.refCopyChip}>
                    <span className={styles.refCopyChipLabel}>{item.label}:</span>
                    <span className={styles.refCopyChipVal}>{item.value}</span>
                    <CopyButton value={item.value} label={item.label} />
                  </span>
                ))}
              </div>
              {extendedCopyRefs.length > 0 && (
                <button
                  type="button"
                  className={styles.copyRefToggleBtn}
                  aria-expanded={refBarExpanded}
                  onClick={() => setRefBarExpanded(v => !v)}
                >
                  {refBarExpanded ? 'Hide Copy Refs ▲' : `All Copy Refs (${extendedCopyRefs.length}) ▼`}
                </button>
              )}
            </div>
            {refBarExpanded && extendedCopyRefs.length > 0 && (
              <div className={styles.refCopyChips}>
                {extendedCopyRefs.map(item => (
                  <span key={item.label} className={styles.refCopyChip}>
                    <span className={styles.refCopyChipLabel}>{item.label}:</span>
                    <span className={styles.refCopyChipVal}>{item.value}</span>
                    <CopyButton value={item.value} label={item.label} />
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Stage 1 Summary Bar when BO VAHAN Back-Flow is Complete */}
        {showPostBoStage && (
          <div className={styles.stageBar}>
            <div className={styles.stageBarMeta}>
              <strong>Stage 1 · Tally &amp; FASTag Completed ✓</strong>
              <small>
                {accounts?.tally_voucher_no ? `Tally #${accounts.tally_voucher_no}` : 'Tally saved'}
                {accounts?.invoice_number ? ` · Inv #${accounts.invoice_number}` : ''}
                {accounts?.fastag_tag_id ? ` · FASTag ${accounts.fastag_tag_id}` : ''}
              </small>
            </div>
            <button
              type="button"
              className={styles.copyRefToggleBtn}
              aria-expanded={stage1Open}
              onClick={() => setStage1Open(v => !v)}
            >
              {stage1Open ? 'Collapse Tally & FASTag ▲' : 'Edit / View Tally & FASTag ▼'}
            </button>
          </div>
        )}

        {stage1Open && (
          <>
            {renderReturnToBoCard()}

            {/* Stage 1 Segmented Stepper (Tally & FASTag) */}
            <div className={styles.stepHeader}>
              {renderToggleBar(stage1Tabs, step, setStep, 'acc-step-pill', 'Accounts Stage 1 Steps')}

              {!showPostBoStage && isReturnedToBo && (
                <span className={styles.statusBadgeIssued}>Tally &amp; FASTag Returned to BO · Awaiting VAHAN</span>
              )}
            </div>

            <AnimatePresence mode="wait" initial={false}>
          {/* STEP 01: Job 1 — Tally Entry & Commercial Vehicle Tax Invoice */}
          {step === 'invoice' && (
            <motion.div
              key="step-invoice"
              className={styles.sectionStack}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {!hasInsurance && (
                <div
                  style={{
                    padding: '10px 14px',
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    borderRadius: '10px',
                    color: '#991b1b',
                    fontSize: '13px',
                  }}
                >
                  <strong>Insurance Pending:</strong> Motor insurance policy must be issued before vehicle invoicing.
                </div>
              )}

              {hasInvoice && (
                <div className={styles.issuedSummaryBanner}>
                  <div className={styles.issuedSummaryText}>
                    <strong>
                      {accounts?.tally_voucher_no
                        ? `Tally #${accounts.tally_voucher_no} · Invoice #${accounts?.invoice_number}`
                        : `Invoice #${accounts?.invoice_number}`}
                    </strong>
                    <small>
                      Ex-Showroom Rs. {Number(accounts?.ex_showroom_amount || 0).toLocaleString('en-IN')} · Total Rs.{' '}
                      {Number(accounts?.total_invoice_amount || 0).toLocaleString('en-IN')}
                    </small>
                  </div>
                  {invoiceDoc && (
                    <DocumentPreviewModal
                      documentId={invoiceDoc.id}
                      label={`View Tally / Invoice${invoiceDoc.version ? ` (v${invoiceDoc.version})` : ''}`}
                      title="Tally Voucher / Commercial Tax Invoice"
                      subtitle={`Invoice #${accounts?.invoice_number || ''}`}
                    />
                  )}
                </div>
              )}

              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Job 1 · Tally &amp; Commercial Vehicle Invoice</h3>
                </div>

                <div className={styles.formSubmitWrap}>
                  <ActionForm
                    action={recordVehicleInvoice}
                    label="Save Tally & Invoice"
                    centerSubmit
                    hideInlineSuccess
                    hideSubmit={hasTallyFlow && !selectedInvoiceFile}
                    disabled={!hasInsurance}
                    disabledReason="Issue Insurance Policy before invoicing."
                  >
                    <input type="hidden" name="operation" value={operationId} />
                    <input type="hidden" name="booking" value={bookingId} />
                    <input type="hidden" name="revision" value={revision} />
                    <input type="hidden" name="return_to" value={returnTo} />
                    <input type="hidden" name="as_role" value={asParam} />

                    <div className={styles.formGrid}>
                      <label className={styles.fieldLabel}>
                        Tally Number *
                        <input
                          name="tally_voucher_no"
                          required
                          defaultValue={accounts?.tally_voucher_no || policy?.tally_ref || ''}
                          placeholder="e.g. TLY-SALES-2026-0412"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Tally Invoice No. *
                        <input
                          name="invoice_number"
                          required
                          defaultValue={accounts?.invoice_number || submission?.ctdms_invoice_no || ''}
                          placeholder="e.g. INV-NT-2026-00412"
                          className={styles.inputControl}
                        />
                      </label>

                      <FileUploadButtonField
                        inputName="invoice_file"
                        title="Tally Form (PDF or JPEG) *"
                        emptyHint="PDF or JPEG up to 10 MB"
                        selectedFileName={selectedInvoiceFile}
                        onFileChange={setSelectedInvoiceFile}
                        existingDoc={invoiceDoc}
                        previewLabel="Preview"
                        previewTitle="Tally Form / Commercial Tax Invoice"
                        previewSubtitle={`Tally #${accounts?.tally_voucher_no || ''} · Inv #${accounts?.invoice_number || fullName || ''}`}
                      />

                      <div className={styles.collapseToggleRow}>
                        <span className={styles.collapseToggleMeta}>
                          Invoice Amounts &amp; Dates (Auto-filled)
                          {totalInvoiceVal ? ` · Total Rs. ${Number(totalInvoiceVal).toLocaleString('en-IN')}` : ''}
                        </span>
                        <button
                          type="button"
                          className={styles.copyRefToggleBtn}
                          aria-expanded={tallyDetailsOpen}
                          onClick={() => setTallyDetailsOpen(v => !v)}
                        >
                          {tallyDetailsOpen ? 'Hide ▲' : 'Edit Dates / Amounts ▼'}
                        </button>
                      </div>

                      <div className={styles.subGrid} style={{ display: tallyDetailsOpen ? 'grid' : 'none' }}>
                        <label className={styles.fieldLabel}>
                          Tally Entry Date
                          <input
                            name="tally_entry_date"
                            type="date"
                            defaultValue={accounts?.tally_entry_date || accounts?.invoice_date || todayIso}
                            className={styles.inputControl}
                          />
                        </label>

                        <label className={styles.fieldLabel}>
                          Invoice Date
                          <input
                            name="invoice_date"
                            type="date"
                            defaultValue={accounts?.invoice_date || todayIso}
                            className={styles.inputControl}
                          />
                        </label>

                        <label className={styles.fieldLabel}>
                          Ex-Showroom Price (Rs.)
                          <input
                            name="ex_showroom_amount"
                            type="number"
                            min="1"
                            step="1"
                            value={exShowroomVal}
                            onChange={e => {
                              const ex = e.target.value;
                              setExShowroomVal(ex);
                              const exN = Number(ex) || 0;
                              const tcsN = Number(tcsVal) || 0;
                              if (exN > 0) setTotalInvoiceVal(String(exN + tcsN));
                            }}
                            placeholder="e.g. 1850000"
                            className={styles.inputControl}
                          />
                        </label>

                        <label className={styles.fieldLabel}>
                          TCS (Rs.)
                          <input
                            name="tcs_amount"
                            type="number"
                            min="0"
                            step="1"
                            value={tcsVal}
                            onChange={e => {
                              const tcs = e.target.value;
                              setTcsVal(tcs);
                              const exN = Number(exShowroomVal) || 0;
                              const tcsN = Number(tcs) || 0;
                              if (exN > 0) setTotalInvoiceVal(String(exN + tcsN));
                            }}
                            placeholder="e.g. 18500"
                            className={styles.inputControl}
                          />
                        </label>

                        <label className={styles.fieldLabel}>
                          Total Invoice Amount (Rs.)
                          <input
                            name="total_invoice_amount"
                            type="number"
                            min="1"
                            step="1"
                            value={totalInvoiceVal}
                            onChange={e => setTotalInvoiceVal(e.target.value)}
                            placeholder="e.g. 1868500"
                            className={styles.inputControl}
                          />
                        </label>

                        <label className={styles.fieldLabel}>
                          Tally Narration / Notes (Optional)
                          <input
                            name="tally_narration"
                            defaultValue={accounts?.tally_narration || ''}
                            placeholder="e.g. Vehicle sales voucher posted"
                            className={styles.inputControl}
                          />
                        </label>
                      </div>
                    </div>
                  </ActionForm>
                </div>

                {hasTallyFlow && (
                  <div className={styles.nextStepRow}>
                    <button
                      type="button"
                      className={styles.primaryActionBtn}
                      onClick={() => setStep('fastag')}
                    >
                      Proceed to FASTag Issuance →
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* STEP 03: Job 2 — FASTag Issuance (No Cashier dependency) */}
          {step === 'fastag' && (
            <motion.div
              key="step-fastag"
              className={styles.sectionStack}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {hasFastag && (
                <div className={styles.issuedSummaryBanner}>
                  <div className={styles.issuedSummaryText}>
                    <strong>FASTag Issued · {accounts?.fastag_tag_id}</strong>
                    <small>
                      {accounts?.fastag_bank}
                      {accounts?.fastag_mobile ? ` · Mob: ${accounts.fastag_mobile}` : ''} · Deposit Rs.{' '}
                      {Number(accounts?.fastag_security_deposit || 0)} · Wallet Rs.{' '}
                      {Number(accounts?.fastag_wallet_balance || 0)}
                    </small>
                  </div>
                  {fastagDoc && (
                    <DocumentPreviewModal
                      documentId={fastagDoc.id}
                      label={`View FASTag Slip${fastagDoc.version ? ` (v${fastagDoc.version})` : ''}`}
                      title="FASTag Issuance Slip / Receipt"
                      subtitle={`Tag ${accounts?.fastag_tag_id || ''}`}
                    />
                  )}
                </div>
              )}

              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Job 2 · FASTag Issuance</h3>
                  {s2?.fastag && Number(s2.fastag) > 0 && (
                    <span className={styles.cardHint}>
                      Ledger Fee: Rs. {Number(s2.fastag).toLocaleString('en-IN')}
                    </span>
                  )}
                </div>

                <div className={styles.formSubmitWrap}>
                  <ActionForm
                    action={recordFastagIssuance}
                    label="Save FASTag Issuance"
                    centerSubmit
                    hideInlineSuccess
                    hideSubmit={hasFastagFlow && !selectedFastagFile}
                  >
                    <input type="hidden" name="operation" value={operationId} />
                    <input type="hidden" name="booking" value={bookingId} />
                    <input type="hidden" name="revision" value={revision} />
                    <input type="hidden" name="return_to" value={returnTo} />
                    <input type="hidden" name="as_role" value={asParam} />

                    <div className={styles.formGrid}>
                      <div className={`${styles.fieldLabel} ${styles.fieldSpan2}`}>
                        <span>FASTag Company *</span>
                        <div className={styles.insurerChips}>
                          {FASTAG_BANK_PRESETS.map(bank => (
                            <button
                              key={bank}
                              type="button"
                              className={`${styles.insurerChip} ${fastagBank === bank ? styles.insurerChipActive : ''}`}
                              onClick={() => setFastagBank(bank)}
                            >
                              {bank.replace(' (NETC FASTag)', '').replace(' FASTag', '')}
                            </button>
                          ))}
                        </div>
                        <input
                          name="fastag_bank"
                          required
                          value={fastagBank}
                          onChange={e => setFastagBank(e.target.value)}
                          placeholder="Select company above or enter FASTag company name"
                          className={styles.inputControl}
                        />
                      </div>

                      <label className={`${styles.fieldLabel} ${styles.fieldSpan2}`}>
                        FASTag No. *
                        <input
                          name="fastag_tag_id"
                          required
                          defaultValue={accounts?.fastag_tag_id || ''}
                          placeholder="e.g. 607417-TAG-849201"
                          className={styles.inputControl}
                        />
                      </label>

                      <FileUploadButtonField
                        inputName="fastag_file"
                        title="FASTag Receipt (PDF or JPEG) *"
                        emptyHint="PDF or JPEG up to 10 MB"
                        selectedFileName={selectedFastagFile}
                        onFileChange={setSelectedFastagFile}
                        existingDoc={fastagDoc}
                        previewLabel="Preview"
                        previewTitle="FASTag Receipt"
                        previewSubtitle={`Tag ${accounts?.fastag_tag_id || fullName || ''}`}
                      />

                      <div className={styles.collapseToggleRow}>
                        <span className={styles.collapseToggleMeta}>
                          Optional FASTag Details (Mobile, Deposit Rs. 200, Wallet Rs. 300)
                        </span>
                        <button
                          type="button"
                          className={styles.copyRefToggleBtn}
                          aria-expanded={fastagDetailsOpen}
                          onClick={() => setFastagDetailsOpen(v => !v)}
                        >
                          {fastagDetailsOpen ? 'Hide ▲' : 'Edit Optional Details ▼'}
                        </button>
                      </div>

                      <div className={styles.subGrid} style={{ display: fastagDetailsOpen ? 'grid' : 'none' }}>
                        <label className={styles.fieldLabel}>
                          Linked Customer Mobile (Optional)
                          <input
                            name="fastag_mobile"
                            type="tel"
                            defaultValue={fastagMobileDefault}
                            placeholder="e.g. 9847013013"
                            className={styles.inputControl}
                          />
                        </label>

                        <label className={styles.fieldLabel}>
                          Security Deposit (Rs.)
                          <input
                            name="fastag_security_deposit"
                            type="number"
                            min="0"
                            step="1"
                            defaultValue={accounts?.fastag_security_deposit != null ? Number(accounts.fastag_security_deposit) : 200}
                            className={styles.inputControl}
                          />
                        </label>

                        <label className={styles.fieldLabel}>
                          Initial Wallet Balance (Rs.)
                          <input
                            name="fastag_wallet_balance"
                            type="number"
                            min="0"
                            step="1"
                            defaultValue={accounts?.fastag_wallet_balance != null ? Number(accounts.fastag_wallet_balance) : 300}
                            className={styles.inputControl}
                          />
                        </label>

                        <label className={styles.fieldLabel}>
                          Portal / Issuance Ref No. (Optional)
                          <input
                            name="fastag_portal_ref"
                            defaultValue={accounts?.fastag_portal_ref || ''}
                            placeholder="e.g. ICICI-FT-2609141"
                            className={styles.inputControl}
                          />
                        </label>

                        <label className={`${styles.fieldLabel} ${styles.fieldSpan2}`}>
                          FASTag Remarks (Optional)
                          <input
                            name="fastag_remarks"
                            defaultValue={accounts?.fastag_remarks || ''}
                            placeholder="e.g. KYC matched & windshield tag activated"
                            className={styles.inputControl}
                          />
                        </label>
                      </div>
                    </div>
                  </ActionForm>
                </div>

              </div>
            </motion.div>
          )}
            </AnimatePresence>
          </>
        )}

        {/* STAGE 2: Road Tax & Closure Toggle Set (Only after BO VAHAN Back-Flow completes; auto-scrolled here) */}
        {showPostBoStage && (
          <div ref={postBoSectionRef} className={styles.postBoSection}>
            <div className={styles.postBoLabelRow}>
              <span className={styles.postBoEyebrow}>Post-VAHAN Stage · Road Tax &amp; Registration</span>
              {isArchived ? (
                <span className={styles.statusBadgeIssued}>Archived</span>
              ) : isCleared ? (
                <span className={styles.statusBadgeIssued}>Accounts Cleared · Returned to BO</span>
              ) : (
                <span className={styles.statusBadgePending}>BO VAHAN Verified · Road Tax Due</span>
              )}
            </div>

            <div className={styles.stepHeader}>
              {renderToggleBar(postBoTabs, postStep, setPostStep, 'acc-post-pill', 'Road Tax and Registration Steps')}
            </div>

            <AnimatePresence mode="wait" initial={false}>
              {/* STEP 01: Road Tax Payment & Complete Accounts Clearance to BO */}
              {postStep === 'tax' && (
            <motion.div
              key="step-tax"
              className={styles.sectionStack}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {hasRoadTax && (
                <div className={styles.issuedSummaryBanner}>
                  <div className={styles.issuedSummaryText}>
                    <strong>Road Tax Recorded · {accounts?.road_tax_receipt_no}</strong>
                    <small>
                      Rs. {Number(accounts?.road_tax_amount || 0).toLocaleString('en-IN')} ·{' '}
                      {accounts?.road_tax_paid_date || ''}
                    </small>
                  </div>
                  {roadTaxDoc && (
                    <DocumentPreviewModal
                      documentId={roadTaxDoc.id}
                      label={`View Challan PDF${roadTaxDoc.version ? ` (v${roadTaxDoc.version})` : ''}`}
                      title="Kerala e-Treasury Road Tax Receipt"
                      subtitle={`Receipt #${accounts?.road_tax_receipt_no || ''}`}
                    />
                  )}
                </div>
              )}

              {!isRoadTaxUnlocked && (
                <div
                  style={{
                    padding: '12px 16px',
                    background: '#fffbeb',
                    border: '1px solid #fde68a',
                    borderRadius: '10px',
                    color: '#92400e',
                    fontSize: '13px',
                  }}
                >
                  <strong>Waiting on Back Office VAHAN Verification:</strong>{' '}
                  {isReturnedToBo
                    ? 'Tally & FASTag were returned to BO. Once BO checks the documents & values in the VAHAN portal and ticks the verification checkbox, Road Tax unlocks here.'
                    : 'Upload Tally & FASTag and send back to BO first. BO will then verify VAHAN details and trigger Road Tax.'}
                </div>
              )}

              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>VAHAN Road Tax Payment</h3>
                </div>

                <div className={styles.formSubmitWrap}>
                  <ActionForm
                    action={recordRoadTaxPayment}
                    label="Save Road Tax Reference & Receipt"
                    centerSubmit
                    hideInlineSuccess
                    hideSubmit={hasRoadTaxFlow && !selectedRoadTaxFile}
                    disabled={!isRoadTaxUnlocked}
                    disabledReason="Waiting for Back Office to tick the VAHAN verification checkbox."
                  >
                    <input type="hidden" name="operation" value={operationId} />
                    <input type="hidden" name="booking" value={bookingId} />
                    <input type="hidden" name="revision" value={revision} />
                    <input type="hidden" name="return_to" value={returnTo} />
                    <input type="hidden" name="as_role" value={asParam} />

                    <div className={styles.formGrid}>
                      <label className={styles.fieldLabel}>
                        VAHAN / e-Treasury Road Tax Reference ID *
                        <input
                          name="road_tax_receipt_no"
                          required
                          defaultValue={accounts?.road_tax_receipt_no || ''}
                          placeholder="e.g. KL-ETR-2026-994120"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Road Tax Amount (Rs.) *
                        <input
                          name="road_tax_amount"
                          type="number"
                          min="1"
                          step="1"
                          required
                          defaultValue={
                            accounts?.road_tax_amount
                              ? Number(accounts.road_tax_amount)
                              : s2?.road_tax && Number(s2.road_tax) > 0
                              ? Number(s2.road_tax)
                              : ''
                          }
                          placeholder="e.g. 277500"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Payment Mode
                        <select
                          name="road_tax_payment_mode"
                          defaultValue={accounts?.road_tax_payment_mode || 'e_treasury_netbanking'}
                          className={styles.selectControl}
                        >
                          <option value="e_treasury_netbanking">e-Treasury Netbanking</option>
                          <option value="vahan_challan">VAHAN e-Challan</option>
                          <option value="upi">UPI / QR</option>
                          <option value="rtgs_neft">RTGS / NEFT</option>
                          <option value="challan_cash">Bank Challan / Cash</option>
                          <option value="dd">Demand Draft (DD)</option>
                        </select>
                      </label>

                      <label className={styles.fieldLabel}>
                        Payment Date *
                        <input
                          name="road_tax_paid_date"
                          type="date"
                          required
                          defaultValue={accounts?.road_tax_paid_date || todayIso}
                          className={styles.inputControl}
                        />
                      </label>

                      <FileUploadButtonField
                        inputName="road_tax_file"
                        title="Road Tax Payment Receipt / Challan (PDF or JPEG) *"
                        emptyHint="PDF or JPEG up to 10 MB"
                        selectedFileName={selectedRoadTaxFile}
                        onFileChange={setSelectedRoadTaxFile}
                        existingDoc={roadTaxDoc}
                        previewLabel="Preview"
                        previewTitle="Kerala e-Treasury Road Tax Receipt"
                        previewSubtitle={`Ref #${accounts?.road_tax_receipt_no || fullName || ''}`}
                      />
                    </div>
                  </ActionForm>
                </div>
              </div>

              {/* Complete Clearance & Return to BO */}
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', padding: '4px 0', textAlign: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' }}>
                  <h3 style={{ margin: 0, fontSize: '14.5px', fontWeight: 700, color: '#0f172a' }}>
                    Clear &amp; Return File to Back Office
                  </h3>
                  <span className={styles.cardHint}>
                    {readyForClearance
                      ? 'Invoice, FASTag, and Road Tax recorded.'
                      : 'Complete Invoice, FASTag, and Road Tax before returning to BO.'}
                  </span>
                </div>

                {isCleared ? (
                  <div className={styles.issuedSummaryBanner} style={{ width: '100%', textAlign: 'left' }}>
                    <div className={styles.issuedSummaryText}>
                      <strong>Accounts Clearance Completed</strong>
                      <small>File returned to Back Office for RTO registration.</small>
                    </div>
                  </div>
                ) : (
                  <div className={styles.formSubmitWrap} style={{ width: '100%' }}>
                    <ActionForm
                      action={completeAccountsClearance}
                      label="Complete Accounts Clearance & Return to BO"
                      centerSubmit
                      disabled={!readyForClearance}
                      disabledReason="Save Commercial Invoice, FASTag Issuance, and Road Tax first."
                    >
                      <input type="hidden" name="operation" value={operationId} />
                      <input type="hidden" name="booking" value={bookingId} />
                      <input type="hidden" name="revision" value={revision} />
                      <input type="hidden" name="return_to" value={returnTo} />
                      <input type="hidden" name="as_role" value={asParam} />
                    </ActionForm>
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* STEP 02: Final Accounts Clearance (Post-Registration, PDI & Accessories) & Archive */}
          {postStep === 'closure' && (
            <motion.div
              key="step-closure"
              className={styles.sectionStack}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {/* Card A: Pre-Delivery Department Clearance & Accounts Approval */}
              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Final Accounts Clearance &amp; Delivery Approval</h3>
                </div>

                <div className={styles.kvGrid}>
                  <div className={styles.kvBox}>
                    <span className={styles.kvLabel}>1. Registration</span>
                    <span className={styles.kvValue} style={{ color: isRegDone ? '#047857' : '#b45309' }}>
                      {isRegDone
                        ? prep?.rto_registration_no
                          ? `Completed (${prep.rto_registration_no})`
                          : prep?.reg_completion_mode === 'temporary'
                          ? 'Temp Reg Completed ✓'
                          : 'Completed ✓'
                        : 'Pending BO Registration'}
                    </span>
                  </div>
                  <div className={styles.kvBox}>
                    <span className={styles.kvLabel}>2. PDI Clearance</span>
                    <span className={styles.kvValue} style={{ color: isPdiReady ? '#047857' : '#b45309' }}>
                      {prep?.pdi_sent_to_accounts_at
                        ? `Confirmed · ${prep.pdi_sent_to_accounts_by_name || 'PDI'} ✓`
                        : !prep?.pdi_dispatched_at && prep?.pdi_status === 'passed'
                        ? 'PDI Passed ✓'
                        : !prep?.pdi_dispatched_at
                        ? 'Not Dispatched'
                        : prep?.pdi_status === 'passed'
                        ? 'Passed · Awaiting PDI Send'
                        : `Waiting PDI (${prep?.pdi_status || 'pending'})`}
                    </span>
                  </div>
                  <div className={styles.kvBox}>
                    <span className={styles.kvLabel}>3. Accessories Clearance</span>
                    <span className={styles.kvValue} style={{ color: isAccessoriesReady && !accessoriesMarginMissing ? '#047857' : '#b45309' }}>
                      {!prep?.accessories_dispatched_at
                        ? 'Not Dispatched'
                        : isAccessoriesReady && !accessoriesMarginMissing
                        ? accessories?.bill_number
                          ? `Billed ₹${Number(accessories.total_bill_amount || 0).toLocaleString('en-IN')} · Sent ✓`
                          : 'NIL Confirmed · Sent ✓'
                        : 'Waiting Accessories Send'}
                    </span>
                  </div>
                  <div className={styles.kvBox}>
                    <span className={styles.kvLabel}>4. SM Gate Pass</span>
                    <span className={styles.kvValue} style={{ color: isSmGatePassApproved ? '#047857' : '#475569' }}>
                      {isSmGatePassApproved
                        ? `Approved · ${delivery?.sm_gate_pass_no || delivery?.gate_pass_no || 'Ready'}`
                        : isFinancialClosed
                        ? 'With SM for 1-Page Approval'
                        : 'Unlocks after Accounts Approval'}
                    </span>
                  </div>
                </div>

                {isFinancialClosed ? (
                  <div className={styles.issuedSummaryBanner}>
                    <div className={styles.issuedSummaryText}>
                      <strong>Accounts Final Clearance Approved ✓</strong>
                      <small>
                        {delivery?.financial_closure_notes
                          ? `${delivery.financial_closure_notes} · `
                          : ''}
                        Reflected in Sales Officer (Waiting for Delivery) &amp; Sales Manager (1-Page Gate Pass Approval).
                      </small>
                    </div>
                  </div>
                ) : (
                  <div className={styles.formSubmitWrap}>
                    <ActionForm
                      action={recordFinancialClosure}
                      label="Approve & Clear for Delivery →"
                      centerSubmit
                      disabled={!readyForFinalClearance}
                      disabledReason={
                        !isCleared
                          ? 'Save Invoice, FASTag & Road Tax first.'
                          : !isRegDone
                          ? 'Waiting for Back Office to complete Registration.'
                          : !isPdiReady
                          ? 'Waiting for PDI to confirm Passed & send to Accounts.'
                          : accessoriesMarginMissing
                          ? 'Accessories profit/loss margin signature required first.'
                          : 'Waiting for Accessories to confirm & send to Accounts.'
                      }
                    >
                      <input type="hidden" name="operation" value={operationId} />
                      <input type="hidden" name="booking" value={bookingId} />
                      <input type="hidden" name="revision" value={revision} />
                      <label className={styles.fieldLabel} style={{ marginBottom: '10px' }}>
                        Accounts Clearance Notes (Optional)
                        <input
                          name="notes"
                          placeholder="e.g. All vehicle, tax, PDI & accessory accounts verified & cleared"
                          className={styles.inputControl}
                        />
                      </label>
                    </ActionForm>
                  </div>
                )}
              </div>

              {/* Card B: Physical File Return from Security & Final Archive */}
              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Final Physical File Archive</h3>
                </div>

                {isArchived ? (
                  <div className={styles.issuedSummaryBanner}>
                    <div className={styles.issuedSummaryText}>
                      <strong>Archived at {delivery?.archive_location || 'Accounts Storage'}</strong>
                      <small>Lifecycle completed and all physical originals audited.</small>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className={styles.checkList}>
                      {ARCHIVE_CHECK_ITEMS.map(item => (
                        <label
                          key={item.key}
                          className={`${styles.checkRow} ${archiveChecks[item.key] ? styles.checkRowChecked : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(archiveChecks[item.key])}
                            onChange={e => setArchiveChecks(c => ({ ...c, [item.key]: e.target.checked }))}
                          />
                          <span>{item.label}</span>
                        </label>
                      ))}
                    </div>

                    <div className={styles.formSubmitWrap}>
                      <ActionForm
                        action={recordFinalArchive}
                        label="Confirm Physical Return & Archive File"
                        centerSubmit
                        disabled={!isReturnedBySecurity}
                        disabledReason="Awaiting physical file return from Security post-delivery."
                      >
                        <input type="hidden" name="operation" value={operationId} />
                        <input type="hidden" name="booking" value={bookingId} />
                        <input type="hidden" name="revision" value={revision} />
                        <input type="hidden" name="audit_json" value={JSON.stringify(archiveChecks)} />
                        <label className={styles.fieldLabel} style={{ marginBottom: '10px' }}>
                          Archive Rack / Box Location
                          <input
                            name="location"
                            required
                            placeholder="e.g. Rack B4 / Box 12 / 2026-DEC"
                            className={styles.inputControl}
                          />
                        </label>
                      </ActionForm>
                    </div>
                  </>
                )}
              </div>
            </motion.div>
          )}
            </AnimatePresence>
          </div>
        )}
        </fieldset>
      </div>
    </MotionConfig>
  );
}
