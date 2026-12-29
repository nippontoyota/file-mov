'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { toast } from '@/components/toast';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import type { RegistrationStage1Data } from '@/modules/bookings/registration';
import type { BookingData } from '@/modules/bookings/fields';
import styles from './bo-workbench-split.module.css';

interface DocRef {
  id: string;
  filename?: string | null;
  version?: number;
}

interface MandatoryInsuranceDocRow {
  key: 'customer_photo' | 'aadhaar' | 'pan' | 'driving_licence';
  label: string;
  doc: DocRef | null;
  canBoUpload: boolean;
}

function bookingDocumentsEndpoint(): string {
  if (typeof window === 'undefined') return '/api/booking-documents';
  const asParam = new URLSearchParams(window.location.search).get('as');
  return asParam ? `/api/booking-documents?as=${encodeURIComponent(asParam)}` : '/api/booking-documents';
}

export function BoInsuranceHandoffModal({
  bookingId,
  revision,
  bookingData: parsedBooking,
  stage1,
  allocationRef,
  submission,
  customerPhotoDoc,
  aadhaarDoc,
  panDoc,
  dlDoc,
  isDispatching,
  error,
  onCancel,
  onConfirm,
}: {
  bookingId: string;
  revision: number;
  bookingData: BookingData;
  stage1: RegistrationStage1Data;
  allocationRef?: string | null;
  submission?: SubmissionInfo | null;
  customerPhotoDoc: DocRef | null;
  aadhaarDoc: DocRef | null;
  panDoc: DocRef | null;
  dlDoc: DocRef | null;
  isDispatching: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: (effectiveRevision?: number) => void;
}) {
  const router = useRouter();
  const [localPhotoDoc, setLocalPhotoDoc] = useState<DocRef | null>(null);
  const [localDlDoc, setLocalDlDoc] = useState<DocRef | null>(null);
  const [uploadingKind, setUploadingKind] = useState<'customer_photo' | 'driving_licence' | null>(null);
  const [currentRevision, setCurrentRevision] = useState<number>(revision);

  const effectivePhotoDoc = localPhotoDoc || customerPhotoDoc;
  const effectiveDlDoc = localDlDoc || dlDoc;

  const docRows: MandatoryInsuranceDocRow[] = [
    {
      key: 'customer_photo',
      label: '1. Customer Photo',
      doc: effectivePhotoDoc,
      canBoUpload: true,
    },
    {
      key: 'aadhaar',
      label: '2. Aadhaar Card (KYC)',
      doc: aadhaarDoc,
      canBoUpload: false,
    },
    {
      key: 'pan',
      label: '3. PAN Card (KYC)',
      doc: panDoc,
      canBoUpload: false,
    },
    {
      key: 'driving_licence',
      label: '4. Driving Licence (DL)',
      doc: effectiveDlDoc,
      canBoUpload: true,
    },
  ];

  const [dataVerified, setDataVerified] = useState(true);
  const [checkedKeys, setCheckedKeys] = useState<Record<string, boolean>>(() => ({
    customer_photo: Boolean(effectivePhotoDoc?.id),
    aadhaar: Boolean(aadhaarDoc?.id),
    pan: Boolean(panDoc?.id),
    driving_licence: Boolean(effectiveDlDoc?.id),
  }));

  const toggleDoc = (key: string) => {
    setCheckedKeys(prev => ({ ...prev, [key]: !prev[key] }));
  };

  async function handleBoUpload(kind: 'customer_photo' | 'driving_licence', file: File | null) {
    if (!file || uploadingKind) return;
    const label = kind === 'customer_photo' ? 'Customer Photo' : 'Driving Licence';
    setUploadingKind(kind);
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
        toast.error(data.error || `Could not upload ${label} (PDF, JPEG, or PNG).`);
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
      if (kind === 'customer_photo') setLocalPhotoDoc(nextRef);
      else setLocalDlDoc(nextRef);
      setCheckedKeys(prev => ({ ...prev, [kind]: true }));
      toast.success(`${label} uploaded.`);
      router.refresh();
    } catch {
      toast.error(`Upload interrupted. Retry uploading ${label}.`);
    } finally {
      setUploadingKind(null);
    }
  }

  const missingDocs = docRows.filter(r => !r.doc?.id);
  const uncheckedDocs = docRows.filter(r => r.doc?.id && !checkedKeys[r.key]);
  const readyCheckedCount = docRows.filter(r => Boolean(r.doc?.id && checkedKeys[r.key])).length;
  const canConfirm = dataVerified && missingDocs.length === 0 && uncheckedDocs.length === 0;

  const dataPairs: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: 'Order ID', value: parsedBooking.booking_number || '—', mono: true },
    { label: 'Registered Customer', value: stage1.customer_name || parsedBooking.customer_name || '—' },
    {
      label: 'Vehicle',
      value:
        [stage1.model || parsedBooking.model, stage1.suffix || parsedBooking.suffix_1, stage1.colour || parsedBooking.colour_1]
          .filter(Boolean)
          .join(' · ') || '—',
    },
    { label: 'Chassis / VIN', value: allocationRef || '—', mono: true },
    { label: 'Engine No.', value: submission?.engine_no || '—', mono: true },
    { label: 'RTO & Reg. Type', value: `${stage1.rto_name || '—'} · ${parsedBooking.registration_type === 'temporary' ? 'Temporary' : 'Permanent'}` },
    { label: 'Mobile (Aadhaar)', value: stage1.mobile_aadhaar || parsedBooking.mobile || '—', mono: true },
    { label: 'PAN & DL No.', value: [stage1.pan_no, stage1.driving_licence_no].filter(Boolean).join(' · ') || '—', mono: true },
    {
      label: 'Insurance Preference',
      value: `${stage1.insurance_provider === 'direct' ? 'Direct' : 'Nippon'} · ${stage1.insurance_usage === 'taxi' ? 'Taxi' : 'Private'} · NCB ${stage1.insurance_ncb === 'yes' ? `Yes${stage1.insurance_ncb_pct ? ` (${stage1.insurance_ncb_pct}%)` : ''}` : 'No'}`,
    },
    {
      label: 'Finance / Hypothecation',
      value: stage1.hypothecation
        ? `${stage1.finance_source === 'dlr_dsa' ? 'Dlr / DSA' : 'Customer'} · ${stage1.hypothecation}`
        : 'Cash / Direct',
    },
  ];

  return (
    <div
      className={styles.modalBackdrop}
      data-no-print="true"
      onClick={() => {
        if (!isDispatching && !uploadingKind) onCancel();
      }}
    >
      <div
        className={`${styles.modalCard} ${styles.handoffModalCard}`}
        role="dialog"
        aria-modal="true"
        aria-label="Review 4 Mandatory KYC Documents Before Sending to Insurance"
        onClick={e => e.stopPropagation()}
      >
        <div className={styles.handoffModalHeader}>
          <div>
            <h3 className={styles.modalTitle} style={{ marginBottom: '2px' }}>
              Send to Insurance · 4 Mandatory KYC Docs
            </h3>
            <p style={{ margin: 0, fontSize: '12.5px', color: '#475569' }}>
              Verify details and confirm Customer Photo, Aadhaar, PAN, and Driving Licence before dispatching to Insurance.
            </p>
          </div>
          <button
            type="button"
            className={styles.modalCancelBtn}
            disabled={isDispatching || Boolean(uploadingKind)}
            onClick={onCancel}
            style={{ minHeight: '32px', padding: '4px 10px' }}
          >
            ✕
          </button>
        </div>

        <div className={styles.handoffModalBody}>
          <div className={styles.handoffSection}>
            <div className={styles.handoffSectionHead}>
              <span>1. Customer &amp; Vehicle Details</span>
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

          <div className={styles.handoffSection}>
            <div className={styles.handoffSectionHead}>
              <span>2. 4 Mandatory KYC Docs ({readyCheckedCount}/4 Ready &amp; Checked)</span>
              <span style={{ fontSize: '11.5px', color: '#475569', fontWeight: 600 }}>
                Photo, Aadhaar, PAN &amp; Driving Licence required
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
                      !hasFile ? styles.handoffDocRowMissing : ''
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
                            <span style={{ color: '#dc2626', marginLeft: '3px' }}>*</span>
                          </strong>
                          <span className={hasFile ? styles.handoffBadgeDone : styles.handoffBadgeMissing}>
                            {hasFile
                              ? `Ready${row.doc?.version ? ` v${row.doc.version}` : ''}`
                              : 'Missing · Mandatory'}
                          </span>
                        </div>
                        <span style={{ fontSize: '11.5px', color: '#64748b', overflowWrap: 'anywhere' }}>
                          {row.doc?.filename
                            ? row.doc.filename
                            : row.canBoUpload
                            ? 'Upload JPEG/PNG/PDF right here or in Stage 1'
                            : 'Must be uploaded in SO/TL KYC before dispatch'}
                        </span>
                      </div>
                    </label>

                    <div className={styles.handoffDocActions} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {row.doc?.id ? (
                        <DocumentPreviewModal
                          documentId={row.doc.id}
                          label="Preview"
                          title={row.label}
                          subtitle={stage1.customer_name || parsedBooking.customer_name || ''}
                        />
                      ) : null}
                      {row.canBoUpload && (row.key === 'customer_photo' || row.key === 'driving_licence') && (
                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            padding: '5px 10px',
                            borderRadius: '7px',
                            border: '1px solid #cbd5e1',
                            background: '#ffffff',
                            fontSize: '12px',
                            fontWeight: 650,
                            color: '#0f172a',
                            cursor: uploadingKind ? 'wait' : 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <input
                            type="file"
                            accept="application/pdf,image/jpeg,image/png"
                            disabled={Boolean(uploadingKind) || isDispatching}
                            style={{ display: 'none' }}
                            onChange={e => {
                              const file = e.target.files?.[0] || null;
                              e.target.value = '';
                              void handleBoUpload(row.key as 'customer_photo' | 'driving_licence', file);
                            }}
                          />
                          {uploadingKind === row.key
                            ? 'Uploading...'
                            : hasFile
                            ? 'Replace'
                            : 'Upload'}
                        </label>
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
              : missingDocs.length > 0
              ? `Missing mandatory doc(s): ${missingDocs.map(d => d.label).join(', ')}`
              : uncheckedDocs.length > 0
              ? `Check mandatory doc(s): ${uncheckedDocs.map(d => d.label).join(', ')}`
              : 'All 4 mandatory KYC docs verified · Ready to send to Insurance'}
          </div>

          <div className={styles.modalActions}>
            <button
              type="button"
              className={styles.modalCancelBtn}
              disabled={isDispatching || Boolean(uploadingKind)}
              onClick={onCancel}
            >
              Cancel
            </button>
            <button
              type="button"
              className={styles.modalConfirmBtn}
              disabled={isDispatching || Boolean(uploadingKind) || !canConfirm}
              onClick={() => onConfirm(Math.max(revision, currentRevision))}
            >
              {isDispatching ? 'Sending...' : 'Confirm & Send to Insurance ✓'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
