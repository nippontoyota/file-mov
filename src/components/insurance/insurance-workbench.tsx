'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { InlineDocumentSheet } from '@/components/inline-document-sheet';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { toast } from '@/components/toast';
import { bookingData } from '@/modules/bookings/fields';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import type { RegistrationStage1Data } from '@/modules/bookings/registration';
import { recordInsurancePolicy } from '@/modules/insurance/actions';
import { recordExternalInsuranceAction } from '@/modules/insurance/external-actions';
import {
  EXTERNAL_INSURANCE_REASONS,
  FIXED_INSURANCE_COMPANY,
  INSURANCE_COMPANY_OPTIONS,
  INSURANCE_COVERAGE_OPTIONS,
  POLICY_TENURE_OPTIONS,
  getCoverageTypeLabel,
  getExternalReasonLabel,
  getPolicyTenureLabel,
} from '@/modules/insurance/constants';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { Json } from '@/lib/database.types';
import styles from './insurance-workbench.module.css';

export interface InsurancePolicyRecord {
  id: string;
  status: string;
  company_name?: string | null;
  policy_number?: string | null;
  idv_amount?: number | string | null;
  premium_amount?: number | string | null;
  document_id?: string | null;
  tally_ref?: string | null;
  issued_at?: string | null;
  insurance_channel?: string | null;
  external_reason?: string | null;
  external_notes?: string | null;
  policy_tenure_type?: string | null;
  coverage_type?: string | null;
  margin_amount?: number | string | null;
  pa_cover?: string | null;
}

interface InsuranceWorkbenchProps {
  bookingId: string;
  revision: number;
  bookingDataRaw: Json;
  allocationRef?: string | null;
  submission?: SubmissionInfo | null;
  prep: {
    insurance_dispatched_at?: string | null;
    insurance_completed_at?: string | null;
    bo_stage1_finalised_at?: string | null;
    bo_stage1_finalised_by_name?: string | null;
    form20_data?: Partial<Form20Data> | null;
  } | null;
  policy?: InsurancePolicyRecord | null;
  policyDoc?: { id: string; version?: number } | null;
  aadhaarDoc?: { id: string } | null;
  panDoc?: { id: string } | null;
  customerPhotoDoc?: { id: string } | null;
  form20Doc?: { id: string; version?: number } | null;
  asParam?: string;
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

export function InsuranceWorkbench({
  bookingId,
  revision,
  bookingDataRaw,
  allocationRef,
  submission,
  prep,
  policy,
  policyDoc,
  aadhaarDoc,
  panDoc,
  customerPhotoDoc,
  form20Doc,
  asParam = '',
}: InsuranceWorkbenchProps) {
  const router = useRouter();
  const parsed = bookingData(bookingDataRaw);
  const f20 = (prep?.form20_data ?? null) as Partial<Form20Data> | null;
  const s1 = (submission?.registration_stage1_data ?? null) as Partial<RegistrationStage1Data> | null;

  const isExternalRecorded = policy?.insurance_channel === 'external';
  const hasSavedPolicy = Boolean(
    !isExternalRecorded && policy?.policy_number?.trim(),
  );
  const isReturnedToBo = Boolean(prep?.insurance_completed_at);
  const isIssuedInHouse = Boolean(isReturnedToBo && !isExternalRecorded);

  const [prevRevision, setPrevRevision] = useState(revision);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [isEditing, setIsEditing] = useState<boolean>(!isReturnedToBo);
  const [channel, setChannel] = useState<'in_house' | 'external'>(
    isExternalRecorded ? 'external' : 'in_house',
  );

  // In-house form state (controlled so Send to BO only enables once all mandatory fields are filled)
  const [companyName, setCompanyName] = useState<string>(
    !isExternalRecorded &&
      policy?.company_name &&
      INSURANCE_COMPANY_OPTIONS.some(o => o.value === policy.company_name)
      ? policy.company_name
      : '',
  );
  const [policyTenure, setPolicyTenure] = useState<string>(
    !isExternalRecorded && policy?.policy_tenure_type ? policy.policy_tenure_type : '',
  );
  const [coverageType, setCoverageType] = useState<string>(
    !isExternalRecorded && policy?.coverage_type ? policy.coverage_type : '',
  );
  const [policyNumber, setPolicyNumber] = useState<string>(
    !isExternalRecorded ? policy?.policy_number || f20?.insurance_cert_cover_no || '' : '',
  );
  const [premiumAmount, setPremiumAmount] = useState<string>(
    !isExternalRecorded && policy?.premium_amount != null ? String(policy.premium_amount) : '',
  );
  const [marginAmount, setMarginAmount] = useState<string>(
    !isExternalRecorded && hasSavedPolicy && policy?.margin_amount != null
      ? String(policy.margin_amount)
      : '',
  );
  const [paCover, setPaCover] = useState<string>(
    !isExternalRecorded ? policy?.pa_cover || '' : '',
  );
  const [verifiedAttestation, setVerifiedAttestation] = useState<boolean>(hasSavedPolicy);

  // External form state
  const [externalReason, setExternalReason] = useState<string>(
    isExternalRecorded && policy?.external_reason ? policy.external_reason : '',
  );
  const [extCompanyName, setExtCompanyName] = useState<string>(
    isExternalRecorded && policy?.company_name !== 'External Insurance'
      ? policy?.company_name || ''
      : '',
  );
  const [extPolicyNumber, setExtPolicyNumber] = useState<string>(
    isExternalRecorded ? policy?.policy_number || '' : '',
  );
  const [extNotes, setExtNotes] = useState<string>(
    isExternalRecorded ? policy?.external_notes || '' : '',
  );

  const [localFilePreview, setLocalFilePreview] = useState<{
    forRevision: number;
    url: string;
    name: string;
    isPdf: boolean;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isSaving, startIssueTransition] = useTransition();
  const [isSavingExternal, startExternalTransition] = useTransition();

  if (revision !== prevRevision) {
    setPrevRevision(revision);
    setOperationId(crypto.randomUUID());
  }

  useEffect(() => {
    const currentUrl = localFilePreview?.url;
    return () => {
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [localFilePreview]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (localFilePreview?.url) {
      URL.revokeObjectURL(localFilePreview.url);
    }
    if (!file || !['application/pdf', 'image/jpeg'].includes(file.type)) {
      setLocalFilePreview(null);
      return;
    }
    setLocalFilePreview({
      forRevision: revision,
      url: URL.createObjectURL(file),
      name: file.name,
      isPdf: file.type === 'application/pdf',
    });
  }

  function clearLocalPreview() {
    if (localFilePreview?.url) {
      URL.revokeObjectURL(localFilePreview.url);
    }
    setLocalFilePreview(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  function resetEditsFromServer() {
    setChannel(isExternalRecorded ? 'external' : 'in_house');
    setCompanyName(
      !isExternalRecorded &&
        policy?.company_name &&
        INSURANCE_COMPANY_OPTIONS.some(o => o.value === policy.company_name)
        ? policy.company_name
        : '',
    );
    setPolicyTenure(!isExternalRecorded && policy?.policy_tenure_type ? policy.policy_tenure_type : '');
    setCoverageType(!isExternalRecorded && policy?.coverage_type ? policy.coverage_type : '');
    setPolicyNumber(!isExternalRecorded ? policy?.policy_number || f20?.insurance_cert_cover_no || '' : '');
    setPremiumAmount(
      !isExternalRecorded && policy?.premium_amount != null ? String(policy.premium_amount) : '',
    );
    setMarginAmount(
      !isExternalRecorded && hasSavedPolicy && policy?.margin_amount != null
        ? String(policy.margin_amount)
        : '',
    );
    setPaCover(!isExternalRecorded ? policy?.pa_cover || '' : '');
    setVerifiedAttestation(hasSavedPolicy);
    setExternalReason(isExternalRecorded && policy?.external_reason ? policy.external_reason : '');
    setExtCompanyName(
      isExternalRecorded && policy?.company_name !== 'External Insurance'
        ? policy?.company_name || ''
        : '',
    );
    setExtPolicyNumber(isExternalRecorded ? policy?.policy_number || '' : '');
    setExtNotes(isExternalRecorded ? policy?.external_notes || '' : '');
    clearLocalPreview();
    setIsEditing(false);
  }

  const activeLocalPreview = localFilePreview?.forRevision === revision ? localFilePreview : null;
  const hasInlineDoc = Boolean(activeLocalPreview || policyDoc?.id);

  const parsedPremium = Number(premiumAmount);
  const parsedMargin = Number(marginAmount);
  const allInHouseMandatoryFilled =
    hasInlineDoc &&
    Boolean(companyName) &&
    Boolean(policyTenure) &&
    Boolean(coverageType) &&
    Boolean(policyNumber.trim()) &&
    premiumAmount.trim() !== '' &&
    Number.isFinite(parsedPremium) &&
    parsedPremium > 0 &&
    marginAmount.trim() !== '' &&
    Number.isFinite(parsedMargin) &&
    parsedMargin >= 0 &&
    verifiedAttestation;

  const allExternalMandatoryFilled = Boolean(externalReason);
  const isLocked = isReturnedToBo && !isEditing;

  function handleSaveSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!allInHouseMandatoryFilled) {
      toast.error('Fill all mandatory fields and upload the policy document before sending to Back Office.');
      return;
    }
    const form = new FormData(event.currentTarget);
    if (typeof window !== 'undefined') {
      const qsAs = new URLSearchParams(window.location.search).get('as');
      if (qsAs) {
        if (!form.has('as')) form.append('as', qsAs);
        if (!form.has('as_role')) form.append('as_role', qsAs);
      }
    }
    startIssueTransition(async () => {
      const res = await recordInsurancePolicy({}, form);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      if (res.success) {
        toast.success(res.success);
        clearLocalPreview();
        setIsEditing(false);
        setOperationId(crypto.randomUUID());
        router.refresh();
      }
    });
  }

  function handleExternalSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!allExternalMandatoryFilled) {
      toast.error('Select the reason for External Insurance.');
      return;
    }
    const form = new FormData(event.currentTarget);
    startExternalTransition(async () => {
      const res = await recordExternalInsuranceAction({}, form);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      if (res.success) {
        toast.success(res.success);
        setIsEditing(false);
        setOperationId(crypto.randomUUID());
        router.refresh();
      }
    });
  }

  // Confirmed BO Stage 1 values (Read-Only Reference Sheet)
  const chassisNo = allocationRef || f20?.chassis_no || '';
  const engineNo = submission?.engine_no || f20?.engine_no || '';
  const ctdmsInvoiceNo = submission?.ctdms_invoice_no || s1?.ctdms_invoice_no || '';
  const modelName = s1?.model || parsed.model || '';
  const suffixName = s1?.suffix || parsed.suffix_1 || '';
  const modelText = [modelName, suffixName].filter(Boolean).join(' · ');
  const colourText = s1?.colour || f20?.colour || parsed.colour_1 || '';
  const deliveryDate =
    s1?.delivery_date || submission?.tl_confirmed_delivery_date || parsed.likely_delivery_date || '';
  const deliveryTime = s1?.delivery_time || '';
  const deliveryDisplay = [
    deliveryDate
      ? new Date(deliveryDate).toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })
      : '',
    deliveryTime,
  ]
    .filter(Boolean)
    .join(' · ');

  const fullName =
    s1?.customer_name || f20?.full_name || parsed.registration_name || parsed.customer_name || '';
  const guardian = s1?.relation_designation || f20?.son_wife_daughter_of || '';
  const mobileAadhaar =
    s1?.mobile_aadhaar || parsed.mobile || f20?.mobile_number || parsed.contact_person || '';
  const mobileFastag = s1?.mobile_fastag || '';
  const email = s1?.email || parsed.email || '';
  const panNumber = s1?.pan_no || f20?.pan_number || '';
  const dlNumber = s1?.driving_licence_no || '';
  const rtoName = s1?.rto_name || '';

  const permAddressRaw =
    s1?.permanent_address ||
    f20?.permanent_address ||
    parsed.registration_address ||
    parsed.communication_address ||
    '';
  const permPin = s1?.permanent_pin || parsed.registration_pin || parsed.pin || '';
  const fullPermAddress =
    permAddressRaw && permPin && !permAddressRaw.includes(permPin)
      ? `${permAddressRaw}, PIN ${permPin}`
      : permAddressRaw;

  const tempAddressRaw = s1?.temporary_same_as_permanent
    ? permAddressRaw
    : s1?.temporary_address || '';
  const tempPin = s1?.temporary_same_as_permanent ? permPin : s1?.temporary_pin || '';
  const fullTempAddress =
    tempAddressRaw && tempPin && !tempAddressRaw.includes(tempPin)
      ? `${tempAddressRaw}, PIN ${tempPin}`
      : tempAddressRaw;

  const nomineeName = s1?.nominee_name || f20?.nominee_name || '';
  const nomineeAge = s1?.nominee_age || '';
  const nomineeRel = s1?.nominee_relation || f20?.nominee_relationship || '';
  const nomineeDisplay = nomineeName
    ? `${nomineeName}${nomineeAge ? `, Age ${nomineeAge}` : ''}${nomineeRel ? ` (${nomineeRel})` : ''}`
    : '';

  const financierBank =
    s1?.hypothecation ||
    (f20?.agreement_type && f20.agreement_type !== 'none' ? f20.financier_name : '') ||
    '';
  const financeLabel =
    s1?.finance_source === 'customer'
      ? `Customer Direct / Cash${financierBank ? ` (${financierBank})` : ''}`
      : financierBank || 'Dealer / DSA Finance';

  const insurancePrefLabel = [
    s1?.insurance_provider === 'direct' ? 'Direct / External Pref' : 'Nippon Tie-up',
    s1?.insurance_usage === 'taxi' ? 'Taxi' : 'Private',
    s1?.insurance_ncb === 'yes' ? `NCB ${s1.insurance_ncb_pct || 'Yes'}` : 'No NCB',
  ].join(' · ');

  const returnTo = `/insurance/${bookingId}?toast=policy_issued${asParam ? `&as=${encodeURIComponent(asParam)}` : ''}`;

  return (
    <div className={styles.wrap}>
      <div className={styles.statusRow}>
        {isExternalRecorded && isReturnedToBo ? (
          <span className={styles.statusBadgeExternal}>External Insurance Logged · Sent to BO</span>
        ) : isIssuedInHouse ? (
          <span className={styles.statusBadgeIssued}>In-House Policy Issued · Sent to BO</span>
        ) : (
          <span className={styles.statusBadgePending}>Pending Insurance Decision</span>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {prep?.bo_stage1_finalised_at && (
            <span className={styles.boFinalisedTag}>
              Confirmed by BO{prep.bo_stage1_finalised_by_name ? ` (${prep.bo_stage1_finalised_by_name})` : ''}
            </span>
          )}
          {ctdmsInvoiceNo && (
            <span className={styles.ctdmsPill}>
              CTDMS: {ctdmsInvoiceNo}
              <CopyButton value={ctdmsInvoiceNo} label="CTDMS Invoice No" />
            </span>
          )}
        </div>
      </div>

      {isExternalRecorded && isReturnedToBo && (
        <div className={styles.externalSummaryBanner}>
          <div className={styles.issuedSummaryText}>
            <strong>External Insurance · {getExternalReasonLabel(policy?.external_reason)}</strong>
            <small>
              {[
                policy?.company_name && policy.company_name !== 'External Insurance'
                  ? policy.company_name
                  : '',
                policy?.policy_number ? `#${policy.policy_number}` : '',
                policy?.external_notes || '',
              ]
                .filter(Boolean)
                .join(' · ') || 'Logged for management reporting and cleared back to Back Office.'}
            </small>
          </div>
        </div>
      )}

      {isIssuedInHouse && hasSavedPolicy && (
        <div className={styles.issuedSummaryBanner}>
          <div className={styles.issuedSummaryText}>
            <strong>
              Policy #{policy?.policy_number} · {policy?.company_name || FIXED_INSURANCE_COMPANY}
            </strong>
            <small>
              {[
                getPolicyTenureLabel(policy?.policy_tenure_type),
                getCoverageTypeLabel(policy?.coverage_type),
                policy?.premium_amount != null
                  ? `Premium Rs. ${Number(policy.premium_amount).toLocaleString('en-IN')}`
                  : '',
                policy?.margin_amount != null
                  ? `Margin Rs. ${Number(policy.margin_amount).toLocaleString('en-IN')}`
                  : '',
                policy?.pa_cover ? `PA: ${policy.pa_cover}` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </div>
        </div>
      )}

      {/* Read-Only BO-Confirmed Stage 1 & KYC Reference Sheet */}
      <section className={styles.section} aria-label="BO Confirmed Stage 1 Registration and KYC Sheet">
        <div className={styles.sectionHeader}>
          <h3>BO-Confirmed Registration &amp; KYC Reference</h3>
          <span className={styles.tieupLabel}>{insurancePrefLabel}</span>
        </div>

        <div className={styles.kycStrip}>
          <span className={styles.kycStripLabel}>Verified Docs (BO)</span>
          <div className={styles.kycStripDocs}>
            {aadhaarDoc ? (
              <DocumentPreviewModal
                documentId={aadhaarDoc.id}
                label="Aadhaar"
                title="Aadhaar Card"
                subtitle={fullName || 'Customer'}
              />
            ) : (
              <span className={styles.kycMissingChip}>Aadhaar Missing</span>
            )}
            {panDoc ? (
              <DocumentPreviewModal
                documentId={panDoc.id}
                label="PAN"
                title="PAN Card"
                subtitle={fullName || 'Customer'}
              />
            ) : (
              <span className={styles.kycMissingChip}>PAN Missing</span>
            )}
            {customerPhotoDoc ? (
              <DocumentPreviewModal
                documentId={customerPhotoDoc.id}
                label="Photo"
                title="Customer Photo"
                subtitle={fullName || 'Customer'}
              />
            ) : (
              <span className={styles.kycMissingChip}>Photo Missing</span>
            )}
            {form20Doc && (
              <DocumentPreviewModal
                documentId={form20Doc.id}
                label="Form 20"
                title="Form 20"
                subtitle={fullName || 'Customer'}
              />
            )}
          </div>
        </div>

        <div className={styles.kvGrid}>
          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>Customer Name (Registered)</span>
              <CopyButton value={fullName} label="Customer Name" />
            </div>
            <span className={styles.kvValue}>{fullName || '—'}</span>
          </div>

          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>S/o · D/o · W/o · Designation</span>
              <CopyButton value={guardian} label="Guardian / Designation" />
            </div>
            <span className={styles.kvValue}>{guardian || '—'}</span>
          </div>

          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>Customer Mobile (Aadhaar)</span>
              <CopyButton value={mobileAadhaar} label="Mobile Number" />
            </div>
            <span className={styles.kvValue} style={{ color: '#1d4ed8', fontWeight: 700 }}>
              {mobileAadhaar || '—'}
            </span>
          </div>

          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>Mobile (FASTag) · E-mail</span>
              <CopyButton value={email || mobileFastag} label="Email / FASTag Mobile" />
            </div>
            <span className={styles.kvValue}>
              {[mobileFastag, email].filter(Boolean).join(' · ') || '—'}
            </span>
          </div>

          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>PAN No. · Driving Licence</span>
              <CopyButton value={panNumber} label="PAN Number" />
            </div>
            <span className={styles.kvValue}>
              {panNumber || '—'}{dlNumber ? ` · DL: ${dlNumber}` : ''}
            </span>
          </div>

          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>RTO &amp; Delivery Schedule</span>
              <CopyButton value={rtoName} label="RTO Name" />
            </div>
            <span className={styles.kvValue}>
              {[rtoName, deliveryDisplay].filter(Boolean).join(' · ') || '—'}
            </span>
          </div>

          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>VIN / Chassis No.</span>
              <CopyButton value={chassisNo} label="Chassis No" />
            </div>
            <span className={`${styles.kvValue} ${styles.kvValueMono}`}>{chassisNo || '—'}</span>
          </div>

          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>Engine No.</span>
              <CopyButton value={engineNo} label="Engine No" />
            </div>
            <span className={`${styles.kvValue} ${styles.kvValueMono}`}>{engineNo || '—'}</span>
          </div>

          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>Car Model · Suffix · Colour</span>
              <CopyButton value={[modelText, colourText].filter(Boolean).join(' · ')} label="Vehicle" />
            </div>
            <span className={styles.kvValue}>{modelText || '—'}</span>
            <span style={{ fontSize: '12px', color: '#475569' }}>Colour: {colourText || '—'}</span>
          </div>

          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>CTDMS Invoice No.</span>
              <CopyButton value={ctdmsInvoiceNo} label="CTDMS Invoice No" />
            </div>
            <span className={`${styles.kvValue} ${styles.kvValueMono}`}>
              {ctdmsInvoiceNo || '—'}
            </span>
          </div>

          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>Permanent Address</span>
              <CopyButton value={fullPermAddress} label="Permanent Address" />
            </div>
            <span className={styles.kvValue}>{fullPermAddress || '—'}</span>
          </div>

          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>Temporary Address</span>
              <CopyButton value={fullTempAddress} label="Temporary Address" />
            </div>
            <span className={styles.kvValue}>
              {fullTempAddress
                ? s1?.temporary_same_as_permanent
                  ? `${fullTempAddress} (Same as Permanent)`
                  : fullTempAddress
                : '—'}
            </span>
          </div>

          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>Finance / Hypothecation</span>
              <CopyButton value={financierBank || financeLabel} label="Hypothecation" />
            </div>
            <span className={styles.kvValue}>{financeLabel}</span>
          </div>

          <div className={styles.kvRow}>
            <div className={styles.kvTop}>
              <span className={styles.kvLabel}>Nominee Details</span>
              <CopyButton value={nomineeName} label="Nominee Name" />
            </div>
            <span className={styles.kvValue}>{nomineeDisplay || '—'}</span>
          </div>

          {s1?.insurance_special_request && (
            <div className={`${styles.kvRow} ${styles.kvSpan2}`}>
              <span className={styles.kvLabel}>Insurance Special Notes (Stage 1)</span>
              <span className={styles.kvValue}>{s1.insurance_special_request}</span>
            </div>
          )}
        </div>
      </section>

      {/* Channel Decision First: In-House vs External Insurance */}
      <section className={styles.section} aria-label="Insurance Channel Selection">
        <div className={styles.sectionHeader}>
          <h3>Insurance Decision &amp; Policy Issuance</h3>
          <span className={styles.tieupLabel}>
            {isLocked ? 'Click Update Policy to edit details' : 'Complete all mandatory fields to send to Back Office'}
          </span>
        </div>

        <div className={styles.channelSwitchGrid} role="tablist" aria-label="Insurance channel">
          <button
            type="button"
            role="tab"
            disabled={isLocked}
            aria-selected={channel === 'in_house'}
            onClick={() => setChannel('in_house')}
            className={`${styles.channelCard} ${
              channel === 'in_house' ? styles.channelCardActiveInHouse : ''
            }`}
          >
            <div className={styles.channelCardTop}>
              <span className={styles.channelCardTitle}>In-House Insurance (Dealer Tie-Up)</span>
              <span className={styles.channelRecommendedPill}>Tie-up</span>
            </div>
            <span className={styles.channelCardSub}>
              Issue policy on insurer portal, upload PDF/JPEG, and record tenure, plan, premium &amp; margin.
            </span>
          </button>

          <button
            type="button"
            role="tab"
            disabled={isLocked}
            aria-selected={channel === 'external'}
            onClick={() => setChannel('external')}
            className={`${styles.channelCard} ${
              channel === 'external' ? styles.channelCardActiveExternal : ''
            }`}
          >
            <div className={styles.channelCardTop}>
              <span className={styles.channelCardTitle}>External Insurance (Outside)</span>
              <span className={styles.channelReportPill}>Reporting</span>
            </div>
            <span className={styles.channelCardSub}>
              Customer taking outside policy — log reason for management reports &amp; return to BO.
            </span>
          </button>
        </div>

        {s1?.insurance_provider === 'direct' && !policy && (
          <div className={styles.directHintBanner}>
            Note from BO Stage 1: Customer indicated Direct / Outside insurance preference — verify and confirm channel below.
          </div>
        )}

        {channel === 'external' ? (
          <form onSubmit={handleExternalSubmit} className={styles.formSubmitWrap}>
            <input type="hidden" name="operation" value={operationId} />
            <input type="hidden" name="booking" value={bookingId} />
            <input type="hidden" name="revision" value={revision} />

            <div className={styles.formStack}>
              <div className={styles.formGrid2}>
                <div className={`${styles.fieldLabel} ${styles.formGridFull}`}>
                  <span>
                    Reason for External Insurance <span className={styles.reqStar} aria-hidden="true">*</span>
                  </span>
                  <InHouseSelect
                    id={`external-reason-${bookingId}`}
                    name="external_reason"
                    label="Reason for External Insurance"
                    placeholder="Select external insurance reason..."
                    options={EXTERNAL_INSURANCE_REASONS}
                    value={externalReason}
                    onChange={setExternalReason}
                    disabled={isLocked}
                    required
                  />
                </div>

                <label className={styles.fieldLabel}>
                  <span>External Insurer Name (Optional)</span>
                  <input
                    name="external_company_name"
                    value={extCompanyName}
                    onChange={e => setExtCompanyName(e.target.value)}
                    disabled={isLocked}
                    placeholder="Insurer name"
                    className={styles.inputControl}
                  />
                </label>

                <label className={styles.fieldLabel}>
                  <span>External Policy No. (Optional)</span>
                  <input
                    name="external_policy_number"
                    value={extPolicyNumber}
                    onChange={e => setExtPolicyNumber(e.target.value)}
                    disabled={isLocked}
                    placeholder="External policy number"
                    className={styles.inputControl}
                  />
                </label>

                <label className={`${styles.fieldLabel} ${styles.formGridFull}`}>
                  <span>Remarks / Reporting Note (Optional)</span>
                  <input
                    name="external_notes"
                    value={extNotes}
                    onChange={e => setExtNotes(e.target.value)}
                    disabled={isLocked}
                    placeholder="Optional reporting remark"
                    className={styles.inputControl}
                  />
                </label>

                {!isLocked && (
                  <div className={`${styles.fieldLabel} ${styles.formGridFull}`}>
                    <span>External Policy / Customer Undertaking Copy (Optional PDF or JPEG)</span>
                    <input
                      name="external_policy_file"
                      type="file"
                      accept=".pdf,image/jpeg"
                      className={styles.inputControl}
                    />
                  </div>
                )}
              </div>

              {isLocked ? (
                <div className={styles.singleActionWrap}>
                  <button
                    type="button"
                    className={styles.updatePolicyBtn}
                    onClick={() => setIsEditing(true)}
                  >
                    Update Policy
                  </button>
                </div>
              ) : isReturnedToBo ? (
                <div className={styles.editCancelRow}>
                  <button
                    type="button"
                    className={styles.editCancelBtn}
                    disabled={isSavingExternal}
                    onClick={resetEditsFromServer}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={styles.externalSubmitBtn}
                    disabled={isSavingExternal || !allExternalMandatoryFilled}
                  >
                    {isSavingExternal ? 'Saving...' : 'Save Updated External Policy ✓'}
                  </button>
                </div>
              ) : (
                <div className={styles.singleActionWrap}>
                  <button
                    type="submit"
                    className={styles.externalSubmitBtn}
                    disabled={isSavingExternal || !allExternalMandatoryFilled}
                  >
                    {isSavingExternal ? 'Sending...' : 'Send to Back Office ✓'}
                  </button>
                </div>
              )}
            </div>
          </form>
        ) : (
          <form onSubmit={handleSaveSubmit} className={styles.formSubmitWrap}>
            <input type="hidden" name="operation" value={operationId} />
            <input type="hidden" name="booking" value={bookingId} />
            <input type="hidden" name="revision" value={revision} />
            <input type="hidden" name="return_to" value={returnTo} />
            <input type="hidden" name="ui_strict" value="1" />
            <input type="hidden" name="has_existing_doc" value={policyDoc?.id ? '1' : '0'} />

            <div className={styles.formStack}>
              <div className={styles.fieldLabel}>
                <span>
                  Official Policy Document (PDF / JPEG){' '}
                  <span className={styles.reqStar} aria-hidden="true">*</span>
                </span>
                <input
                  key={revision}
                  ref={fileInputRef}
                  id={`policy-file-${bookingId}`}
                  name="policy_file"
                  type="file"
                  accept=".pdf,image/jpeg"
                  disabled={isLocked || isSaving}
                  onChange={handleFileChange}
                  className={styles.srFileInput}
                />

                {hasInlineDoc ? (
                  <div className={styles.docCard}>
                    <div className={styles.docCardHeader}>
                      <span className={styles.docCardTitle}>
                        {activeLocalPreview
                          ? `${activeLocalPreview.name} (ready to send)`
                          : `Attached Policy Copy${policyDoc?.version ? ` · v${policyDoc.version}` : ''}`}
                      </span>
                      <div className={styles.docCardActions}>
                        {!isLocked && (
                          <button
                            type="button"
                            className={styles.docCardBtn}
                            disabled={isSaving}
                            onClick={() => fileInputRef.current?.click()}
                          >
                            Replace
                          </button>
                        )}
                        {activeLocalPreview ? (
                          !isLocked && (
                            <button type="button" className={styles.docCardBtn} onClick={clearLocalPreview}>
                              Clear
                            </button>
                          )
                        ) : (
                          policyDoc && (
                            <DocumentPreviewModal
                              documentId={policyDoc.id}
                              label="Expand"
                              title="Motor Insurance Policy Certificate"
                              subtitle={`Policy #${policy?.policy_number || ''}`}
                            />
                          )
                        )}
                      </div>
                    </div>

                    <InlineDocumentSheet
                      key={activeLocalPreview ? activeLocalPreview.url : policyDoc?.id}
                      documentId={activeLocalPreview ? null : policyDoc?.id}
                      localUrl={activeLocalPreview?.url}
                      localIsPdf={activeLocalPreview?.isPdf}
                      title="Motor Insurance Policy Certificate"
                      height={440}
                      bare
                    />
                  </div>
                ) : (
                  <label htmlFor={`policy-file-${bookingId}`} className={styles.uploadDropCard}>
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                      <line x1="12" y1="18" x2="12" y2="12" />
                      <polyline points="9 15 12 12 15 15" />
                    </svg>
                    <span>Upload Official Policy Copy (PDF or JPEG) *</span>
                  </label>
                )}
              </div>

              <div className={styles.formGrid2}>
                <div className={styles.fieldLabel}>
                  <span>
                    Insurance Company Name <span className={styles.reqStar} aria-hidden="true">*</span>
                  </span>
                  <InHouseSelect
                    id={`company-name-${bookingId}`}
                    name="company_name"
                    label="Insurance Company Name"
                    placeholder="Select insurance company..."
                    options={INSURANCE_COMPANY_OPTIONS}
                    value={companyName}
                    onChange={setCompanyName}
                    disabled={isLocked || isSaving}
                    required
                  />
                </div>

                <div className={styles.fieldLabel}>
                  <span>
                    Policy Tenure Type <span className={styles.reqStar} aria-hidden="true">*</span>
                  </span>
                  <InHouseSelect
                    id={`policy-tenure-${bookingId}`}
                    name="policy_tenure_type"
                    label="Policy Tenure Type"
                    placeholder="Select policy tenure..."
                    options={POLICY_TENURE_OPTIONS}
                    value={policyTenure}
                    onChange={setPolicyTenure}
                    disabled={isLocked || isSaving}
                    required
                  />
                </div>

                <div className={styles.fieldLabel}>
                  <span>
                    Coverage / Plan Type <span className={styles.reqStar} aria-hidden="true">*</span>
                  </span>
                  <InHouseSelect
                    id={`coverage-type-${bookingId}`}
                    name="coverage_type"
                    label="Coverage Type"
                    placeholder="Select coverage / plan type..."
                    options={INSURANCE_COVERAGE_OPTIONS}
                    value={coverageType}
                    onChange={setCoverageType}
                    disabled={isLocked || isSaving}
                    required
                  />
                </div>

                <label className={styles.fieldLabel}>
                  <span>
                    Policy / Cover Note No. <span className={styles.reqStar} aria-hidden="true">*</span>
                  </span>
                  <input
                    name="policy_number"
                    required
                    disabled={isLocked || isSaving}
                    value={policyNumber}
                    onChange={e => setPolicyNumber(e.target.value)}
                    placeholder="Enter policy / cover note number"
                    className={styles.inputControl}
                  />
                </label>

                <label className={styles.fieldLabel}>
                  <span>
                    Premium Amount (Rs.) <span className={styles.reqStar} aria-hidden="true">*</span>
                  </span>
                  <input
                    name="premium_amount"
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    disabled={isLocked || isSaving}
                    value={premiumAmount}
                    onChange={e => setPremiumAmount(e.target.value)}
                    placeholder="Enter premium amount"
                    className={styles.inputControl}
                  />
                </label>

                <label className={styles.fieldLabel}>
                  <span>
                    Margin / Profit (Rs.) <span className={styles.reqStar} aria-hidden="true">*</span>
                  </span>
                  <input
                    name="margin_amount"
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    disabled={isLocked || isSaving}
                    value={marginAmount}
                    onChange={e => setMarginAmount(e.target.value)}
                    placeholder="Enter margin / profit amount"
                    className={styles.inputControl}
                  />
                  <span className={styles.fieldHint}>Syncs to Finance Side 3 Commission</span>
                </label>

                <label className={`${styles.fieldLabel} ${styles.formGridFull}`}>
                  <span>Personal Accident (PA) Cover (Optional)</span>
                  <input
                    name="pa_cover"
                    disabled={isLocked || isSaving}
                    value={paCover}
                    onChange={e => setPaCover(e.target.value)}
                    placeholder="Optional PA cover details"
                    className={styles.inputControl}
                  />
                </label>
              </div>

              <label className={styles.verifyCheck}>
                <input
                  type="checkbox"
                  name="verify_attestation"
                  value="confirmed"
                  required
                  disabled={isLocked || isSaving}
                  checked={verifiedAttestation}
                  onChange={e => setVerifiedAttestation(e.target.checked)}
                />
                <span>
                  Verified customer details, chassis/engine no., and nominee against BO Stage 1 sheet{' '}
                  <span className={styles.reqStar} aria-hidden="true">*</span>
                </span>
              </label>

              {isLocked ? (
                <div className={styles.singleActionWrap}>
                  <button
                    type="button"
                    className={styles.updatePolicyBtn}
                    onClick={() => setIsEditing(true)}
                  >
                    Update Policy
                  </button>
                </div>
              ) : isReturnedToBo ? (
                <div className={styles.editCancelRow}>
                  <button
                    type="button"
                    className={styles.editCancelBtn}
                    disabled={isSaving}
                    onClick={resetEditsFromServer}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={styles.sendBoBtn}
                    disabled={isSaving || !allInHouseMandatoryFilled}
                  >
                    {isSaving ? 'Updating...' : 'Save Updated Policy & Sync to BO ✓'}
                  </button>
                </div>
              ) : (
                <div className={styles.singleActionWrap}>
                  <button
                    type="submit"
                    className={styles.sendBoBtn}
                    disabled={isSaving || !allInHouseMandatoryFilled}
                    title={
                      allInHouseMandatoryFilled
                        ? 'Issue policy and send back to Back Office'
                        : 'Fill all mandatory fields and upload the policy document first'
                    }
                  >
                    {isSaving ? 'Sending to Back Office...' : 'Send to Back Office ✓'}
                  </button>
                </div>
              )}
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
