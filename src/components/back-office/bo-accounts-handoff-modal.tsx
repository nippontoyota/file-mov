'use client';

import { useState } from 'react';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import {
  computeInvoiceAmounts,
  INVOICE_TREATMENT_META,
  normalizeInvoiceTreatment,
} from '@/modules/bookings/discounts';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import type { RegistrationStage1Data, RegistrationStage2Data } from '@/modules/bookings/registration';
import type { BookingData } from '@/modules/bookings/fields';
import { EXTRA_KYC_KIND_SET, kycKindLabel } from '@/modules/bookings/kyc';
import {
  getCoverageTypeLabel,
  getExternalReasonLabel,
  getPolicyTenureLabel,
} from '@/modules/insurance/constants';
import styles from './bo-workbench-split.module.css';

interface DocRef {
  id: string;
  filename?: string | null;
  version?: number;
}

interface ChecklistDocRow {
  key: string;
  label: string;
  category: 'Mandatory' | 'Policy / VAHAN' | 'Forms' | 'KYC';
  mandatory: boolean;
  doc: DocRef | null;
  note?: string;
}

export function BoAccountsHandoffModal({
  bookingData: parsedBooking,
  stage1,
  allocationRef,
  submission,
  prep,
  insurancePolicy,
  docs,
  aadhaarDoc,
  panDoc,
  customerPhotoDoc,
  saleLetterDoc,
  disclaimerDoc,
  insurancePolicyDoc,
  vahanAckDoc,
  isDispatching,
  error,
  onCancel,
  onConfirm,
}: {
  bookingData: BookingData;
  stage1: RegistrationStage1Data;
  allocationRef?: string | null;
  submission?: SubmissionInfo | null;
  prep: Record<string, unknown> | null | undefined;
  insurancePolicy?: Record<string, unknown> | null;
  docs: Array<Record<string, unknown>>;
  aadhaarDoc: DocRef | null;
  panDoc: DocRef | null;
  customerPhotoDoc: DocRef | null;
  saleLetterDoc: DocRef | null;
  disclaimerDoc: DocRef | null;
  insurancePolicyDoc: DocRef | null;
  vahanAckDoc: DocRef | null;
  isDispatching: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const readyDoc = (kind: string): DocRef | null => {
    const raw = docs.find(d => d.kind === kind && d.status === 'ready');
    return raw
      ? {
          id: String(raw.id),
          filename: raw.filename ? String(raw.filename) : null,
          version: Number(raw.version),
        }
      : null;
  };

  const extraKycDocs = Array.from(
    docs
      .filter(d => d.status === 'ready' && EXTRA_KYC_KIND_SET.has(String(d.kind)))
      .reduce((acc, raw) => {
        const k = String(raw.kind);
        if (!acc.has(k)) {
          acc.set(k, {
            id: String(raw.id),
            filename: raw.filename ? String(raw.filename) : null,
            version: Number(raw.version),
          });
        }
        return acc;
      }, new Map<string, DocRef>())
      .entries(),
  );

  const form20Doc = readyDoc('form20');
  const form21Doc = readyDoc('form21');
  const form22Doc = readyDoc('form22');
  const form34Doc = readyDoc('form34');

  const docRows: ChecklistDocRow[] = [
    {
      key: 'aadhaar',
      label: 'Aadhaar Card',
      category: 'Mandatory',
      mandatory: true,
      doc: aadhaarDoc,
    },
    {
      key: 'pan',
      label: 'PAN Card',
      category: 'Mandatory',
      mandatory: true,
      doc: panDoc,
    },
    {
      key: 'sale_letter',
      label: 'Signed Sale Letter',
      category: 'Forms',
      mandatory: false,
      doc: saleLetterDoc,
      note: !saleLetterDoc?.id ? 'Optional (can be added in Accounts)' : undefined,
    },
    {
      key: 'disclaimer',
      label: 'Customer Disclaimer Document',
      category: 'Forms',
      mandatory: false,
      doc: disclaimerDoc,
      note: !disclaimerDoc?.id ? 'Optional (can be added in Accounts)' : undefined,
    },
    {
      key: 'insurance_policy',
      label: 'Motor Insurance Policy Copy',
      category: 'Policy / VAHAN',
      mandatory: false,
      doc: insurancePolicyDoc,
      note:
        insurancePolicy?.insurance_channel === 'external'
          ? `External (${getExternalReasonLabel(String(insurancePolicy?.external_reason || ''))})`
          : insurancePolicy?.policy_number
          ? `Policy #${String(insurancePolicy.policy_number)}`
          : undefined,
    },
    ...(vahanAckDoc
      ? [{
          key: 'vahan_ack',
          label: 'VAHAN Acknowledgement Slip',
          category: 'Policy / VAHAN' as const,
          mandatory: false,
          doc: vahanAckDoc,
          note: prep?.vahan_app_no ? `App #${String(prep.vahan_app_no)}` : undefined,
        }]
      : []),
    {
      key: 'form20',
      label: 'Form 20 (Application for Registration)',
      category: 'Forms',
      mandatory: false,
      doc: form20Doc,
      note: !form20Doc && prep?.form20_data ? 'Digital Form 20 data saved (unsigned scan)' : undefined,
    },
    ...(form21Doc
      ? [{ key: 'form21', label: 'Form 21 (Sale Certificate)', category: 'Forms' as const, mandatory: false, doc: form21Doc }]
      : []),
    ...(form22Doc
      ? [{ key: 'form22', label: 'Form 22 (Roadworthiness)', category: 'Forms' as const, mandatory: false, doc: form22Doc }]
      : []),
    ...(form34Doc
      ? [{ key: 'form34', label: 'Form 34 (HP Endorsement)', category: 'Forms' as const, mandatory: false, doc: form34Doc }]
      : []),
    ...(customerPhotoDoc
      ? [{ key: 'customer_photo', label: 'Customer Photograph', category: 'KYC' as const, mandatory: false, doc: customerPhotoDoc }]
      : []),
    ...extraKycDocs.map(([kind, doc]) => ({
      key: kind,
      label: kycKindLabel(kind),
      category: 'KYC' as const,
      mandatory: false,
      doc,
    })),
  ];

  const [dataVerified, setDataVerified] = useState(true);
  const [checkedKeys, setCheckedKeys] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const row of docRows) {
      initial[row.key] = Boolean(row.doc?.id);
    }
    return initial;
  });

  const toggleDoc = (key: string) => {
    setCheckedKeys(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const mandatoryRows = docRows.filter(r => r.mandatory);
  const missingMandatoryDocs = mandatoryRows.filter(r => !r.doc?.id);
  const uncheckedMandatoryDocs = mandatoryRows.filter(r => r.doc?.id && !checkedKeys[r.key]);
  const optionalCheckedCount = docRows.filter(r => !r.mandatory && Boolean(checkedKeys[r.key])).length;
  const mandatoryCheckedCount = mandatoryRows.filter(r => Boolean(r.doc?.id && checkedKeys[r.key])).length;

  const canConfirm =
    dataVerified &&
    missingMandatoryDocs.length === 0 &&
    uncheckedMandatoryDocs.length === 0;

  const s2 = (submission?.registration_stage2_data || null) as Partial<RegistrationStage2Data> | null;
  const smTot = Number(submission?.approved_discount || 0);
  const treat = normalizeInvoiceTreatment(submission?.discount_invoice_treatment);
  const invAmt = submission?.discount_verified_at
    ? computeInvoiceAmounts(smTot, treat, submission.discount_invoice_deduction ?? undefined)
    : null;

  const isExternalIns = insurancePolicy?.insurance_channel === 'external';
  const insSummary = isExternalIns
    ? `External (${getExternalReasonLabel(String(insurancePolicy?.external_reason || ''))})${insurancePolicy?.policy_number ? ` · #${String(insurancePolicy.policy_number)}` : ''}`
    : [
        insurancePolicy?.company_name ? String(insurancePolicy.company_name) : '',
        insurancePolicy?.policy_number ? `#${String(insurancePolicy.policy_number)}` : '',
        insurancePolicy?.policy_tenure_type ? getPolicyTenureLabel(String(insurancePolicy.policy_tenure_type)) : '',
        insurancePolicy?.coverage_type ? getCoverageTypeLabel(String(insurancePolicy.coverage_type)) : '',
      ]
        .filter(Boolean)
        .join(' · ') || 'Issued';

  const dataPairs: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: 'Order ID', value: parsedBooking.booking_number || '—', mono: true },
    { label: 'Registered Customer', value: stage1.customer_name || parsedBooking.customer_name || '—' },
    {
      label: 'Vehicle',
      value: [stage1.model || parsedBooking.model, stage1.suffix || parsedBooking.suffix_1, stage1.colour || parsedBooking.colour_1]
        .filter(Boolean)
        .join(' · ') || '—',
    },
    { label: 'Chassis / VIN', value: allocationRef || '—', mono: true },
    { label: 'Engine No.', value: submission?.engine_no || '—', mono: true },
    { label: 'VAHAN Application No.', value: prep?.vahan_app_no ? String(prep.vahan_app_no) : '—', mono: true },
    { label: 'CTDMS Invoice No.', value: submission?.ctdms_invoice_no || stage1.ctdms_invoice_no || '—', mono: true },
    {
      label: 'Registration Type & RTO',
      value: `${parsedBooking.registration_type === 'temporary' ? 'Temporary' : 'Permanent'}${stage1.rto_name ? ` · ${stage1.rto_name}` : ''}`,
    },
    {
      label: 'Mobile (Aadhaar / FASTag)',
      value: [stage1.mobile_aadhaar, stage1.mobile_fastag && stage1.mobile_fastag !== stage1.mobile_aadhaar ? `FASTag: ${stage1.mobile_fastag}` : '']
        .filter(Boolean)
        .join(' · ') || '—',
    },
    { label: 'PAN No.', value: stage1.pan_no || '—', mono: true },
    {
      label: 'Permanent Address',
      value: [stage1.permanent_address, stage1.permanent_pin ? `PIN ${stage1.permanent_pin}` : ''].filter(Boolean).join(', ') || '—',
    },
    {
      label: 'Finance / Hypothecation',
      value: stage1.hypothecation
        ? `${stage1.finance_source === 'dlr_dsa' ? 'Dlr / DSA' : 'Customer'} · ${stage1.hypothecation}`
        : 'Cash / Direct',
    },
    { label: 'Insurance', value: insSummary },
    ...(s2?.ex_showroom
      ? [
          {
            label: 'Stage 2 Ledger (Ex-Showroom / TCS)',
            value: `₹${Math.round(Number(s2.ex_showroom)).toLocaleString('en-IN')}${s2.tcs ? ` · TCS ₹${Math.round(Number(s2.tcs)).toLocaleString('en-IN')}` : ''}${s2.road_tax ? ` · Tax ₹${Math.round(Number(s2.road_tax)).toLocaleString('en-IN')}` : ''}`,
          },
        ]
      : []),
    ...(invAmt
      ? [
          {
            label: 'SM Approved Discount',
            value: `${INVOICE_TREATMENT_META[treat].shortLabel} · On-Inv -₹${Math.round(invAmt.invoiceDeduction).toLocaleString('en-IN')}`,
          },
        ]
      : []),
  ];

  return (
    <div
      className={styles.modalBackdrop}
      data-no-print="true"
      onClick={() => {
        if (!isDispatching) onCancel();
      }}
    >
      <div
        className={`${styles.modalCard} ${styles.handoffModalCard}`}
        role="dialog"
        aria-modal="true"
        aria-label="Review Data and Documents Before Sending to Accounts"
        onClick={e => e.stopPropagation()}
      >
        <div className={styles.handoffModalHeader}>
          <div>
            <h3 className={styles.modalTitle} style={{ marginBottom: '2px' }}>
              Review Bundle &amp; Send to Accounts
            </h3>
            <p style={{ margin: 0, fontSize: '12.5px', color: '#475569' }}>
              Verify the customer/vehicle details and preview attached documents before sending to Accounts.
            </p>
          </div>
          <button
            type="button"
            className={styles.modalCancelBtn}
            disabled={isDispatching}
            onClick={onCancel}
            style={{ minHeight: '32px', padding: '4px 10px' }}
          >
            ✕
          </button>
        </div>

        <div className={styles.handoffModalBody}>
          {/* 1. Data Summary Sent to Accounts */}
          <div className={styles.handoffSection}>
            <div className={styles.handoffSectionHead}>
              <span>1. Data Sent to Accounts</span>
              <label className={styles.handoffInlineCheck}>
                <input
                  type="checkbox"
                  checked={dataVerified}
                  onChange={e => setDataVerified(e.target.checked)}
                />
                <span>Details verified *</span>
              </label>
            </div>
            <div className={styles.handoffDataGrid}>
              {dataPairs.map(item => (
                <div key={item.label} className={styles.handoffDataCell}>
                  <span className={styles.handoffDataLabel}>{item.label}</span>
                  <span className={`${styles.handoffDataVal} ${item.mono ? styles.handoffDataMono : ''}`}>
                    {item.value}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* 2. Documents & Forms Checklist with Preview */}
          <div className={styles.handoffSection}>
            <div className={styles.handoffSectionHead}>
              <span>2. Documents &amp; Forms ({mandatoryCheckedCount}/{mandatoryRows.length} Mandatory Checked)</span>
              <span style={{ fontSize: '11.5px', color: '#475569', fontWeight: 600 }}>
                Aadhaar, PAN, Sale Letter &amp; Disclaimer are mandatory
              </span>
            </div>

            <div className={styles.handoffDocList}>
              {docRows.map(row => {
                const hasFile = Boolean(row.doc?.id);
                const checked = Boolean(checkedKeys[row.key]);
                return (
                  <div
                    key={row.key}
                    className={`${styles.handoffDocRow} ${
                      row.mandatory && !hasFile ? styles.handoffDocRowMissing : ''
                    } ${hasFile && checked ? styles.handoffDocRowChecked : ''}`}
                  >
                    <label className={styles.handoffDocCheckWrap}>
                      <input
                        type="checkbox"
                        disabled={!hasFile}
                        checked={checked}
                        onChange={() => toggleDoc(row.key)}
                      />
                      <div className={styles.handoffDocMeta}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '13px', color: '#0f172a' }}>
                            {row.label}
                            {row.mandatory && <span style={{ color: '#dc2626', marginLeft: '3px' }}>*</span>}
                          </strong>
                          <span
                            className={
                              row.mandatory
                                ? hasFile
                                  ? styles.handoffBadgeDone
                                  : styles.handoffBadgeMissing
                                : hasFile
                                ? styles.handoffBadgeOpt
                                : styles.handoffBadgeIdle
                            }
                          >
                            {hasFile
                              ? `Ready${row.doc?.version ? ` v${row.doc.version}` : ''}`
                              : row.mandatory
                              ? 'Missing · Mandatory'
                              : 'Not attached'}
                          </span>
                        </div>
                        {(row.doc?.filename || row.note) && (
                          <span style={{ fontSize: '11.5px', color: '#64748b', overflowWrap: 'anywhere' }}>
                            {[row.doc?.filename, row.note].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </div>
                    </label>

                    <div className={styles.handoffDocActions}>
                      {row.doc?.id && (
                        <DocumentPreviewModal
                          documentId={row.doc.id}
                          label="Preview"
                          title={row.label}
                          subtitle={stage1.customer_name || parsedBooking.customer_name || ''}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {error && (
            <div className={styles.modalError} role="alert" style={{ margin: 0 }}>
              {error}
            </div>
          )}
        </div>

        <div className={styles.handoffModalFooter}>
          <div style={{ fontSize: '12px', color: canConfirm ? '#047857' : '#b91c1c', fontWeight: 600 }}>
            {!dataVerified
              ? 'Tick "Details verified" to continue.'
              : missingMandatoryDocs.length > 0
              ? `Missing mandatory doc(s): ${missingMandatoryDocs.map(d => d.label).join(', ')}`
              : uncheckedMandatoryDocs.length > 0
              ? `Check mandatory doc(s): ${uncheckedMandatoryDocs.map(d => d.label).join(', ')}`
              : `Ready · ${mandatoryCheckedCount}/${mandatoryRows.length} mandatory + ${optionalCheckedCount} supporting checked`}
          </div>

          <div className={styles.modalActions}>
            <button
              type="button"
              className={styles.modalCancelBtn}
              disabled={isDispatching}
              onClick={onCancel}
            >
              Cancel
            </button>
            <button
              type="button"
              className={styles.railDispatchGreenBtn}
              style={{ width: 'auto', minHeight: '38px', padding: '8px 16px' }}
              disabled={isDispatching || !canConfirm}
              onClick={onConfirm}
            >
              {isDispatching ? 'Sending...' : 'Confirm & Send to Accounts ✓'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
