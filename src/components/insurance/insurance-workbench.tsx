'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { InlineDocumentSheet } from '@/components/inline-document-sheet';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { SearchSelect } from '@/components/search-select';
import { toast } from '@/components/toast';
import { bookingData } from '@/modules/bookings/fields';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import {
  KERALA_RTO_OPTIONS,
  join4AddressLines,
  normalizeKeralaRto,
  splitAddressInto4Lines,
  type RegistrationStage1Data,
} from '@/modules/bookings/registration';
import {
  defaultColourChoices,
  defaultSuffixChoices,
  modelColours,
  modelSuffixes,
  toyotaModels,
} from '@/modules/bookings/options';
import { recordInsurancePolicy, saveInsuranceReferenceAction } from '@/modules/insurance/actions';
import { recordExternalInsuranceAction } from '@/modules/insurance/external-actions';
import {
  EXTERNAL_INSURANCE_REASONS,
  INSURANCE_COMPANY_OPTIONS,
  INSURANCE_COVERAGE_OPTIONS,
  POLICY_TENURE_OPTIONS,
  getExternalReasonLabel,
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
  dlDoc?: { id: string } | null;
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
      {copied ? 'Copied!' : 'Copy'}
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
    policy
      ? isExternalRecorded
        ? 'external'
        : 'in_house'
      : s1?.insurance_provider === 'direct'
      ? 'external'
      : 'in_house',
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
  const [isSavingRef, startRefTransition] = useTransition();

  // Editable Auto-Mapped Customer, Address (4-Line), Vehicle & SO Insurance Preference State
  const permAddressInitRaw =
    s1?.permanent_address ||
    f20?.permanent_address ||
    parsed.registration_address ||
    parsed.communication_address ||
    '';
  const permPinInit = s1?.permanent_pin || parsed.registration_pin || parsed.pin || '';
  const permLinesInit = splitAddressInto4Lines(permAddressInitRaw, [
    s1?.perm_addr_1,
    s1?.perm_addr_2,
    s1?.perm_addr_3,
    s1?.perm_addr_4,
  ]);
  const tempSameInit = s1?.temporary_same_as_permanent ?? true;
  const tempAddressInitRaw = tempSameInit ? permAddressInitRaw : s1?.temporary_address || '';
  const tempLinesInit = tempSameInit
    ? permLinesInit
    : splitAddressInto4Lines(tempAddressInitRaw, [
        s1?.temp_addr_1,
        s1?.temp_addr_2,
        s1?.temp_addr_3,
        s1?.temp_addr_4,
      ]);

  const [refFields, setRefFields] = useState(() => ({
    customer_name: s1?.customer_name || f20?.full_name || parsed.registration_name || parsed.customer_name || '',
    relation_designation: s1?.relation_designation || f20?.son_wife_daughter_of || '',
    rto_name: normalizeKeralaRto(s1?.rto_name),
    perm_addr_1: permLinesInit[0],
    perm_addr_2: permLinesInit[1],
    perm_addr_3: permLinesInit[2],
    perm_addr_4: permLinesInit[3],
    permanent_pin: permPinInit,
    temporary_same_as_permanent: tempSameInit,
    temp_addr_1: tempLinesInit[0],
    temp_addr_2: tempLinesInit[1],
    temp_addr_3: tempLinesInit[2],
    temp_addr_4: tempLinesInit[3],
    temporary_pin: tempSameInit ? permPinInit : s1?.temporary_pin || '',
    model: s1?.model || parsed.model || '',
    suffix: s1?.suffix || parsed.suffix_1 || '',
    colour: s1?.colour || f20?.colour || parsed.colour_1 || '',
    mobile_aadhaar: s1?.mobile_aadhaar || parsed.mobile || f20?.mobile_number || parsed.contact_person || '',
    pan_no: s1?.pan_no || f20?.pan_number || '',
    email: s1?.email || parsed.email || '',
    aadhaar_no: s1?.aadhaar_no || '',
    driving_licence_no: s1?.driving_licence_no || '',
    insurance_provider: (s1?.insurance_provider === 'direct' ? 'direct' : 'nippon') as 'nippon' | 'direct',
    insurance_usage: (s1?.insurance_usage === 'taxi' ? 'taxi' : 'private') as 'private' | 'taxi',
    insurance_ncb: (s1?.insurance_ncb === 'yes' ? 'yes' : 'no') as 'yes' | 'no',
    insurance_ncb_pct: s1?.insurance_ncb_pct || '',
    insurance_special_request: s1?.insurance_special_request || '',
  }));
  const [refDirty, setRefDirty] = useState(false);

  function updateRef(patch: Partial<typeof refFields>) {
    setRefDirty(true);
    setRefFields((prev) => ({ ...prev, ...patch }));
  }

  function handleSaveRefEdits() {
    startRefTransition(async () => {
      const pJoined = join4AddressLines([
        refFields.perm_addr_1,
        refFields.perm_addr_2,
        refFields.perm_addr_3,
        refFields.perm_addr_4,
      ]);
      const tJoined = refFields.temporary_same_as_permanent
        ? pJoined
        : join4AddressLines([
            refFields.temp_addr_1,
            refFields.temp_addr_2,
            refFields.temp_addr_3,
            refFields.temp_addr_4,
          ]);
      const res = await saveInsuranceReferenceAction({
        bookingId,
        asRole: asParam || 'ins',
        payload: {
          ...refFields,
          permanent_address: pJoined,
          temporary_address: tJoined,
          temporary_pin: refFields.temporary_same_as_permanent
            ? refFields.permanent_pin
            : refFields.temporary_pin,
        },
      });
      if (!res.ok) {
        toast.error(res.error || 'Could not save reference edits.');
        return;
      }
      setRefDirty(false);
      toast.success(res.message || 'Reference fields saved.');
      router.refresh();
    });
  }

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
    if (!file || !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) {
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

  // Confirmed BO Stage 1 values + Live Editable Reference Data
  const chassisNo = allocationRef || f20?.chassis_no || '';
  const engineNo = submission?.engine_no || f20?.engine_no || '';
  const ctdmsInvoiceNo = submission?.ctdms_invoice_no || s1?.ctdms_invoice_no || '';

  const permJoined = join4AddressLines([
    refFields.perm_addr_1,
    refFields.perm_addr_2,
    refFields.perm_addr_3,
    refFields.perm_addr_4,
  ]);
  const fullPermAddress =
    permJoined && refFields.permanent_pin && !permJoined.includes(refFields.permanent_pin)
      ? `${permJoined}, PIN ${refFields.permanent_pin}`
      : permJoined;

  const effectiveTempLines: [string, string, string, string] = refFields.temporary_same_as_permanent
    ? [refFields.perm_addr_1, refFields.perm_addr_2, refFields.perm_addr_3, refFields.perm_addr_4]
    : [refFields.temp_addr_1, refFields.temp_addr_2, refFields.temp_addr_3, refFields.temp_addr_4];
  const effectiveTempPin = refFields.temporary_same_as_permanent
    ? refFields.permanent_pin
    : refFields.temporary_pin;
  const tempJoined = join4AddressLines(effectiveTempLines);
  const fullTempAddress =
    tempJoined && effectiveTempPin && !tempJoined.includes(effectiveTempPin)
      ? `${tempJoined}, PIN ${effectiveTempPin}`
      : tempJoined;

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

  const returnTo = `/insurance/${bookingId}?toast=policy_issued${asParam ? `&as=${encodeURIComponent(asParam)}` : ''}`;

  return (
    <div className={styles.wrap}>
      <div className={styles.statusRow}>
        {isExternalRecorded && isReturnedToBo ? (
          <span className={styles.statusBadgeExternal}>External Insurance Logged · Sent to BO</span>
        ) : isIssuedInHouse ? (
          <span className={styles.statusBadgeIssued}>
            In-House Policy Issued{policy?.policy_number ? ` · #${policy.policy_number}` : ''} · Sent to BO
          </span>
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

      {/* Auto-Mapped & Editable Customer, Address & Vehicle Reference Sheet with Fast Click -> Copied! */}
      <section className={styles.section} aria-label="BO Confirmed Stage 1 Registration and KYC Sheet">
        <div className={styles.sectionHeader}>
          <h3>Customer &amp; Vehicle Details</h3>
          {refDirty && (
            <button
              type="button"
              className={styles.saveRefBtn}
              disabled={isSavingRef}
              onClick={handleSaveRefEdits}
            >
              {isSavingRef ? 'Saving...' : 'Save Reference Edits ✓'}
            </button>
          )}
        </div>

        <div className={styles.refCard}>
          {/* Customer Name, Father / Designation, RTO */}
          <div className={styles.refGrid3}>
            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Customer Name</span>
              </div>
              <div className={styles.refFieldGroup}>
                <input
                  className={styles.refInnerInput}
                  value={refFields.customer_name}
                  onChange={(e) => updateRef({ customer_name: e.target.value })}
                  placeholder="Registered customer name"
                />
                <CopyButton value={refFields.customer_name} label="Customer Name" />
              </div>
            </div>

            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Father / S/o · D/o · W/o</span>
              </div>
              <div className={styles.refFieldGroup}>
                <input
                  className={styles.refInnerInput}
                  value={refFields.relation_designation}
                  onChange={(e) => updateRef({ relation_designation: e.target.value })}
                  placeholder="S/o, D/o, W/o or Designation"
                />
                <CopyButton value={refFields.relation_designation} label="Father / Designation" />
              </div>
            </div>

            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>RTO</span>
              </div>
              <div className={styles.refFieldGroup}>
                <div className={styles.refSelectSlot}>
                  <SearchSelect
                    name="ins_rto_name"
                    label="RTO"
                    flush
                    options={KERALA_RTO_OPTIONS.map((r) => ({ value: r, label: r }))}
                    value={refFields.rto_name}
                    allowCustom
                    placeholder="Search RTO (e.g. KL-41 Aluva)"
                    onChange={(nextRto) => updateRef({ rto_name: nextRto })}
                  />
                </div>
                <CopyButton value={refFields.rto_name} label="RTO" />
              </div>
            </div>
          </div>

          {/* 4-Line Permanent & Temporary Address with Same as Permanent Checkbox */}
          <div className={styles.refGrid2}>
            <div className={styles.addrSubCard}>
              <div className={styles.addrSubHead}>
                <span className={styles.addrSubTitle}>Permanent Address</span>
                <CopyButton value={fullPermAddress} label="Full Permanent Address" />
              </div>
              {([
                ['perm_addr_1', 'Address Line 1'],
                ['perm_addr_2', 'Address Line 2'],
                ['perm_addr_3', 'Address Line 3'],
                ['perm_addr_4', 'Address Line 4'],
              ] as const).map(([key, labelText]) => (
                <div key={key} className={styles.refFieldBox}>
                  <div className={styles.refFieldHead}>
                    <span className={styles.refFieldLabel}>{labelText}</span>
                  </div>
                  <div className={styles.refFieldGroup}>
                    <input
                      className={styles.refInnerInput}
                      value={refFields[key]}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        const tempKey = key.replace('perm_', 'temp_') as 'temp_addr_1' | 'temp_addr_2' | 'temp_addr_3' | 'temp_addr_4';
                        updateRef({
                          [key]: nextVal,
                          ...(refFields.temporary_same_as_permanent ? { [tempKey]: nextVal } : {}),
                        });
                      }}
                      placeholder={labelText}
                    />
                    <CopyButton value={refFields[key]} label={`Permanent ${labelText}`} />
                  </div>
                </div>
              ))}
              <div className={styles.refFieldBox}>
                <div className={styles.refFieldHead}>
                  <span className={styles.refFieldLabel}>Permanent PIN</span>
                </div>
                <div className={styles.refFieldGroup}>
                  <input
                    className={styles.refInnerInput}
                    maxLength={6}
                    value={refFields.permanent_pin}
                    onChange={(e) => {
                      const nextPin = e.target.value.replace(/\D/g, '').slice(0, 6);
                      updateRef({
                        permanent_pin: nextPin,
                        ...(refFields.temporary_same_as_permanent ? { temporary_pin: nextPin } : {}),
                      });
                    }}
                    placeholder="6-digit PIN"
                  />
                  <CopyButton value={refFields.permanent_pin} label="Permanent PIN" />
                </div>
              </div>
            </div>

            <div className={styles.addrSubCard}>
              <div className={styles.addrSubHead}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span className={styles.addrSubTitle}>Temporary Address</span>
                  <label className={styles.sameCheckLabel}>
                    <input
                      type="checkbox"
                      checked={refFields.temporary_same_as_permanent}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        updateRef({
                          temporary_same_as_permanent: checked,
                          ...(checked
                            ? {
                                temp_addr_1: refFields.perm_addr_1,
                                temp_addr_2: refFields.perm_addr_2,
                                temp_addr_3: refFields.perm_addr_3,
                                temp_addr_4: refFields.perm_addr_4,
                                temporary_pin: refFields.permanent_pin,
                              }
                            : {}),
                        });
                      }}
                    />
                    <span>Same as Permanent</span>
                  </label>
                </div>
                <CopyButton value={fullTempAddress} label="Full Temporary Address" />
              </div>
              {([
                ['temp_addr_1', 'perm_addr_1', 'Address Line 1'],
                ['temp_addr_2', 'perm_addr_2', 'Address Line 2'],
                ['temp_addr_3', 'perm_addr_3', 'Address Line 3'],
                ['temp_addr_4', 'perm_addr_4', 'Address Line 4'],
              ] as const).map(([key, permKey, labelText]) => {
                const lineVal = refFields.temporary_same_as_permanent ? refFields[permKey] : refFields[key];
                return (
                  <div key={key} className={styles.refFieldBox}>
                    <div className={styles.refFieldHead}>
                      <span className={styles.refFieldLabel}>{labelText}</span>
                    </div>
                    <div className={`${styles.refFieldGroup} ${refFields.temporary_same_as_permanent ? styles.refFieldGroupDisabled : ''}`}>
                      <input
                        className={styles.refInnerInput}
                        disabled={refFields.temporary_same_as_permanent}
                        value={lineVal}
                        onChange={(e) => updateRef({ [key]: e.target.value })}
                        placeholder={labelText}
                      />
                      <CopyButton value={lineVal} label={`Temporary ${labelText}`} />
                    </div>
                  </div>
                );
              })}
              <div className={styles.refFieldBox}>
                <div className={styles.refFieldHead}>
                  <span className={styles.refFieldLabel}>Temporary PIN</span>
                </div>
                <div className={`${styles.refFieldGroup} ${refFields.temporary_same_as_permanent ? styles.refFieldGroupDisabled : ''}`}>
                  <input
                    className={styles.refInnerInput}
                    maxLength={6}
                    disabled={refFields.temporary_same_as_permanent}
                    value={effectiveTempPin}
                    onChange={(e) => updateRef({ temporary_pin: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                    placeholder="6-digit PIN"
                  />
                  <CopyButton value={effectiveTempPin} label="Temporary PIN" />
                </div>
              </div>
            </div>
          </div>

          {/* Model, Suffix, Colour */}
          <div className={styles.refGrid3}>
            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Model</span>
              </div>
              <div className={styles.refFieldGroup}>
                <div className={styles.refSelectSlot}>
                  <SearchSelect
                    name="ins_model"
                    label="Model"
                    flush
                    options={toyotaModels.map((m) => ({ value: m, label: m }))}
                    value={refFields.model}
                    allowCustom
                    onChange={(next) => updateRef({ model: next })}
                  />
                </div>
                <CopyButton value={refFields.model} label="Model" />
              </div>
            </div>

            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Suffix</span>
              </div>
              <div className={styles.refFieldGroup}>
                <div className={styles.refSelectSlot}>
                  <SearchSelect
                    name="ins_suffix"
                    label="Suffix"
                    flush
                    options={(modelSuffixes[refFields.model] || defaultSuffixChoices).map((s) => ({
                      value: s,
                      label: s,
                    }))}
                    value={refFields.suffix}
                    allowCustom
                    onChange={(next) => updateRef({ suffix: next })}
                  />
                </div>
                <CopyButton value={refFields.suffix} label="Suffix" />
              </div>
            </div>

            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Colour</span>
              </div>
              <div className={styles.refFieldGroup}>
                <div className={styles.refSelectSlot}>
                  <SearchSelect
                    name="ins_colour"
                    label="Colour"
                    flush
                    options={(modelColours[refFields.model] || defaultColourChoices).map((c) => ({
                      value: c,
                      label: c,
                    }))}
                    value={refFields.colour}
                    allowCustom
                    onChange={(next) => updateRef({ colour: next })}
                  />
                </div>
                <CopyButton value={refFields.colour} label="Colour" />
              </div>
            </div>
          </div>

          {/* Mobile No. (Aadhaar Linked), PAN No., Email ID */}
          <div className={styles.refGrid3}>
            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Mobile No. (Aadhaar Linked)</span>
              </div>
              <div className={styles.refFieldGroup}>
                <input
                  className={styles.refInnerInput}
                  style={{ color: '#1d4ed8' }}
                  value={refFields.mobile_aadhaar}
                  onChange={(e) => updateRef({ mobile_aadhaar: e.target.value })}
                  placeholder="10-digit mobile"
                />
                <CopyButton value={refFields.mobile_aadhaar} label="Mobile Number" />
              </div>
            </div>

            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>PAN No.</span>
              </div>
              <div className={styles.refFieldGroup}>
                <input
                  className={`${styles.refInnerInput} ${styles.refInputMono}`}
                  value={refFields.pan_no}
                  onChange={(e) => updateRef({ pan_no: e.target.value.toUpperCase() })}
                  placeholder="PAN Number"
                />
                <CopyButton value={refFields.pan_no} label="PAN No" />
              </div>
            </div>

            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Email ID</span>
              </div>
              <div className={styles.refFieldGroup}>
                <input
                  type="email"
                  className={styles.refInnerInput}
                  value={refFields.email}
                  onChange={(e) => updateRef({ email: e.target.value })}
                  placeholder="Customer Email ID"
                />
                <CopyButton value={refFields.email} label="Email ID" />
              </div>
            </div>
          </div>

          {/* Chassis, Engine, Aadhaar & DL Numbers */}
          <div className={styles.refGrid3}>
            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>VIN / Chassis No.</span>
              </div>
              <div className={`${styles.refFieldGroup} ${styles.refFieldGroupReadonly}`}>
                <span className={`${styles.refReadonlyValue} ${styles.refInputMono}`}>{chassisNo || '—'}</span>
                <CopyButton value={chassisNo} label="Chassis No" />
              </div>
            </div>

            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Engine No.</span>
              </div>
              <div className={`${styles.refFieldGroup} ${styles.refFieldGroupReadonly}`}>
                <span className={`${styles.refReadonlyValue} ${styles.refInputMono}`}>{engineNo || '—'}</span>
                <CopyButton value={engineNo} label="Engine No" />
              </div>
            </div>

            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Aadhaar No. · DL No.</span>
              </div>
              <div className={styles.refGrid2} style={{ gap: 8 }}>
                <div className={styles.refFieldGroup}>
                  <input
                    className={`${styles.refInnerInput} ${styles.refInputMono}`}
                    value={refFields.aadhaar_no}
                    onChange={(e) => updateRef({ aadhaar_no: e.target.value })}
                    placeholder="Aadhaar No."
                  />
                  <CopyButton value={refFields.aadhaar_no} label="Aadhaar No" />
                </div>
                <div className={styles.refFieldGroup}>
                  <input
                    className={`${styles.refInnerInput} ${styles.refInputMono}`}
                    value={refFields.driving_licence_no}
                    onChange={(e) => updateRef({ driving_licence_no: e.target.value.toUpperCase() })}
                    placeholder="DL No."
                  />
                  <CopyButton value={refFields.driving_licence_no} label="DL No" />
                </div>
              </div>
            </div>
          </div>

          {/* SO Auto-Mapped Insurance Preferences (In-House / Private / Taxi / NCB) — Editable + Fast Copy */}
          <div className={styles.refGrid3}>
            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Insurance Type</span>
              </div>
              <div className={styles.pillToggleRow}>
                {([
                  ['nippon', 'Nippon'],
                  ['direct', 'Direct'],
                ] as const).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    className={`${styles.pillToggleBtn} ${
                      refFields.insurance_provider === val ? styles.pillToggleBtnActive : ''
                    }`}
                    onClick={() => {
                      updateRef({ insurance_provider: val });
                      if (!isLocked) {
                        setChannel(val === 'direct' ? 'external' : 'in_house');
                      }
                    }}
                  >
                    {lbl}
                  </button>
                ))}
                <CopyButton
                  value={refFields.insurance_provider === 'direct' ? 'Direct / External' : 'In-House (Nippon)'}
                  label="Insurance Type"
                />
              </div>
            </div>

            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Usage Category</span>
              </div>
              <div className={styles.pillToggleRow}>
                {([
                  ['private', 'Private'],
                  ['taxi', 'Taxi'],
                ] as const).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    className={`${styles.pillToggleBtn} ${
                      refFields.insurance_usage === val ? styles.pillToggleBtnActive : ''
                    }`}
                    onClick={() => updateRef({ insurance_usage: val })}
                  >
                    {lbl}
                  </button>
                ))}
                <CopyButton
                  value={refFields.insurance_usage === 'taxi' ? 'Taxi' : 'Private'}
                  label="Usage Category"
                />
              </div>
            </div>

            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>NCB Status</span>
              </div>
              <div className={styles.pillToggleRow}>
                {([
                  ['yes', 'Yes'],
                  ['no', 'No'],
                ] as const).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    className={`${styles.pillToggleBtn} ${
                      refFields.insurance_ncb === val ? styles.pillToggleBtnActive : ''
                    }`}
                    onClick={() => updateRef({ insurance_ncb: val })}
                  >
                    {lbl}
                  </button>
                ))}
                {refFields.insurance_ncb === 'yes' && (
                  <input
                    className={styles.refInput}
                    style={{ width: 78, flex: '0 0 78px' }}
                    value={refFields.insurance_ncb_pct}
                    onChange={(e) => updateRef({ insurance_ncb_pct: e.target.value })}
                    placeholder="NCB %"
                  />
                )}
                <CopyButton
                  value={
                    refFields.insurance_ncb === 'yes'
                      ? `NCB Yes${refFields.insurance_ncb_pct ? ` (${refFields.insurance_ncb_pct})` : ''}`
                      : 'No NCB'
                  }
                  label="NCB Status"
                />
              </div>
            </div>
          </div>

          {/* Finance / Hypothecation, Nominee & Special Notes */}
          <div className={styles.refGrid3}>
            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Finance / Hypothecation</span>
              </div>
              <div className={`${styles.refFieldGroup} ${styles.refFieldGroupReadonly}`}>
                <span className={styles.refReadonlyValue}>{financeLabel}</span>
                <CopyButton value={financierBank || financeLabel} label="Hypothecation" />
              </div>
            </div>

            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Nominee Details</span>
              </div>
              <div className={`${styles.refFieldGroup} ${styles.refFieldGroupReadonly}`}>
                <span className={styles.refReadonlyValue}>{nomineeDisplay || '—'}</span>
                <CopyButton value={nomineeDisplay || nomineeName} label="Nominee Details" />
              </div>
            </div>

            <div className={styles.refFieldBox}>
              <div className={styles.refFieldHead}>
                <span className={styles.refFieldLabel}>Insurance Special Request</span>
              </div>
              <div className={styles.refFieldGroup}>
                <input
                  className={styles.refInnerInput}
                  value={refFields.insurance_special_request}
                  onChange={(e) => updateRef({ insurance_special_request: e.target.value })}
                  placeholder="Zero Dep / RTI / Add-ons"
                />
                <CopyButton value={refFields.insurance_special_request} label="Special Request" />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Channel Decision First: In-House vs External Insurance */}
      <section className={styles.section} aria-label="Insurance Channel Selection">
        <div className={styles.sectionHeader}>
          <h3>Insurance Decision &amp; Policy Issuance</h3>
          {isLocked && <span className={styles.tieupLabel}>Click Update Policy to edit</span>}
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
                    <span>External Policy / Customer Undertaking Copy (Optional PDF, JPEG, or PNG)</span>
                    <input
                      name="external_policy_file"
                      type="file"
                      accept=".pdf,image/jpeg,image/png"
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
                  Official Policy Document (PDF / JPEG / PNG){' '}
                  <span className={styles.reqStar} aria-hidden="true">*</span>
                </span>
                <input
                  key={revision}
                  ref={fileInputRef}
                  id={`policy-file-${bookingId}`}
                  name="policy_file"
                  type="file"
                  accept=".pdf,image/jpeg,image/png"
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
                    <span>Upload Official Policy Copy (PDF, JPEG, or PNG) *</span>
                  </label>
                )}
              </div>

              <div className={styles.formGrid2}>
                <div className={styles.fieldLabel}>
                  <span>
                    Insurance Company <span className={styles.reqStar} aria-hidden="true">*</span>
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
                    Policy Tenure <span className={styles.reqStar} aria-hidden="true">*</span>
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
                    Coverage / Plan <span className={styles.reqStar} aria-hidden="true">*</span>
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
