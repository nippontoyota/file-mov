'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Database } from '@/lib/database.types';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { toast } from '@/components/toast';
import { bookingDocumentsEndpoint } from '@/lib/role-url';
import {
  CORE_KYC_KINDS,
  EXTRA_KYC_TYPES,
  EXTRA_KYC_KIND_SET,
  kycKindLabel,
  type AnyKycKind,
  type ExtraKycKind,
} from '@/modules/bookings/kyc';
import styles from './documents.module.css';

type Document = Database['public']['Tables']['booking_documents']['Row'];

interface OptimisticDoc {
  id: string;
  filename: string;
  version: number;
  ownerKey: string;
}

const MAX_BYTES = 10 * 1024 * 1024;

function normalizeSupportedFile(file: File): File | null {
  const lower = file.name.toLowerCase();
  if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
    return file.type === 'application/pdf' ? file : new File([file], file.name, { type: 'application/pdf' });
  }
  if (file.type === 'image/jpeg' || lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
    return file.type === 'image/jpeg' ? file : new File([file], file.name, { type: 'image/jpeg' });
  }
  if (file.type === 'image/png' || lower.endsWith('.png')) {
    return file.type === 'image/png' ? file : new File([file], file.name, { type: 'image/png' });
  }
  return null;
}

export function BookingDocuments({
  booking,
  revision,
  documents,
  editable,
  owner,
}: {
  booking: string;
  revision: number;
  documents: Document[];
  editable: boolean;
  owner: { name: string; address: string; pin: string };
}) {
  const router = useRouter();
  const [busyByKind, setBusyByKind] = useState<Record<string, boolean>>({});
  const [errorByKind, setErrorByKind] = useState<Record<string, string>>({});
  const [optimisticByKind, setOptimisticByKind] = useState<Partial<Record<AnyKycKind, OptimisticDoc>>>({});
  const [failedFilesByKind, setFailedFilesByKind] = useState<Partial<Record<AnyKycKind, File>>>({});

  const [addedExtraKinds, setAddedExtraKinds] = useState<ExtraKycKind[]>(() => {
    const existing = new Set<ExtraKycKind>();
    for (const d of documents) {
      if (d.status === 'ready' && EXTRA_KYC_KIND_SET.has(d.kind)) {
        existing.add(d.kind as ExtraKycKind);
      }
    }
    return Array.from(existing);
  });
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const slotInputRefs = useRef<Partial<Record<AnyKycKind, HTMLInputElement | null>>>({});
  const operations = useRef<Partial<Record<AnyKycKind, string>>>({});
  const currentRevision = useRef(revision);
  const uploadQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingUploads = useRef(0);
  const batchSucceeded = useRef(false);

  function matches(d: Document) {
    const s = d.owner_snapshot as typeof owner;
    return s.name === owner.name && s.address === owner.address && s.pin === owner.pin;
  }

  const currentOwnerKey = `${owner.name}|${owner.address}|${owner.pin}`;

  useEffect(() => {
    currentRevision.current = Math.max(currentRevision.current, revision);
  }, [revision]);

  useEffect(() => {
    if (!addMenuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setAddMenuOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [addMenuOpen]);

  function slotState(kind: AnyKycKind) {
    const versions = documents.filter((d) => d.kind === kind);
    const current = versions.find((d) => d.status === 'ready');
    const serverValid = Boolean(current && matches(current));
    const opt = optimisticByKind[kind];
    const optValid = opt && opt.ownerKey === currentOwnerKey ? opt : undefined;
    const effective =
      optValid && (!serverValid || !current || optValid.version >= current.version)
        ? optValid
        : serverValid && current
        ? current
        : undefined;
    const valid = Boolean(effective);
    return { versions, current, effective, valid };
  }

  function enqueueUpload(rawFile: File, key: AnyKycKind, reuseOperation = false) {
    const label = kycKindLabel(key);
    const normalized = normalizeSupportedFile(rawFile);
    if (!normalized) {
      const msg = `${rawFile.name}: Choose a PDF, JPEG, or PNG file.`;
      setErrorByKind((prev) => ({ ...prev, [key]: msg }));
      toast.error(msg);
      return;
    }
    if (normalized.size === 0 || normalized.size > MAX_BYTES) {
      const msg = `${rawFile.name}: File must be between 1 byte and 10 MB.`;
      setErrorByKind((prev) => ({ ...prev, [key]: msg }));
      toast.error(msg);
      return;
    }

    if (!reuseOperation) {
      operations.current[key] = crypto.randomUUID();
    } else {
      operations.current[key] ||= crypto.randomUUID();
    }
    setFailedFilesByKind((prev) => ({ ...prev, [key]: normalized }));
    setBusyByKind((prev) => ({ ...prev, [key]: true }));
    setErrorByKind((prev) => ({ ...prev, [key]: '' }));
    pendingUploads.current += 1;

    const run = async () => {
      const form = new FormData();
      form.set('booking', booking);
      form.set('kind', key);
      form.set('file', normalized);
      form.set('revision', String(currentRevision.current));
      form.set('operation', operations.current[key]!);

      try {
        const response = await fetch(bookingDocumentsEndpoint(), { method: 'POST', body: form });
        const result = await response.json();
        if (!response.ok) {
          const msg = result.error || `${label} upload failed. Please retry.`;
          setErrorByKind((prev) => ({ ...prev, [key]: msg }));
          toast.error(msg);
          return;
        }
        delete operations.current[key];
        setFailedFilesByKind((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        if (typeof result.revision === 'number') {
          currentRevision.current = Math.max(currentRevision.current, result.revision);
        }
        if (result.document?.id) {
          setOptimisticByKind((prev) => ({
            ...prev,
            [key]: {
              id: String(result.document.id),
              filename: String(result.document.filename || normalized.name),
              version: Number(result.document.version || 1),
              ownerKey: currentOwnerKey,
            },
          }));
        }
        batchSucceeded.current = true;
        toast.success(`${label} attached.`);
      } catch {
        const msg = 'Connection interrupted. Retry to finish uploading.';
        setErrorByKind((prev) => ({ ...prev, [key]: msg }));
        toast.error(msg);
      } finally {
        pendingUploads.current -= 1;
        setBusyByKind((prev) => ({ ...prev, [key]: false }));
        if (pendingUploads.current === 0 && batchSucceeded.current) {
          batchSucceeded.current = false;
          router.refresh();
        }
      }
    };

    const next = uploadQueue.current.then(run, run);
    uploadQueue.current = next;
  }

  function handleSlotFileSelect(files: FileList | null, kind: AnyKycKind) {
    if (!files?.length || !owner.name || !editable) return;
    enqueueUpload(files[0], kind);
  }

  const serverReadyExtras = documents
    .filter((d) => d.status === 'ready' && EXTRA_KYC_KIND_SET.has(d.kind))
    .map((d) => d.kind as ExtraKycKind);

  const visibleExtras = Array.from(new Set<ExtraKycKind>([...addedExtraKinds, ...serverReadyExtras]));
  const visibleKinds: AnyKycKind[] = [...CORE_KYC_KINDS, ...visibleExtras];
  const availableExtras = EXTRA_KYC_TYPES.filter((t) => !visibleExtras.includes(t.key));

  const aadhaarValid = slotState('aadhaar').valid;
  const panValid = slotState('pan').valid;
  const readyCoreCount = Number(aadhaarValid) + Number(panValid);
  const readyTotalCount = visibleKinds.filter((k) => slotState(k).valid).length;

  return (
    <section id="documents" className={styles.section}>
      <div className={styles.headerRow}>
        <div className={styles.titleGroup}>
          <h2 className={styles.heading}>KYC Documents</h2>
          <span className={`${styles.countPill} ${readyCoreCount === 2 ? styles.countPillReady : ''}`}>
            {readyCoreCount === 2
              ? `${readyTotalCount} Ready`
              : `${readyCoreCount} of 2 Ready`}
          </span>
        </div>

        {editable && availableExtras.length > 0 && (
          <div className={styles.addMenuWrap} ref={addMenuRef}>
            <button
              type="button"
              className={styles.addKycBtn}
              aria-expanded={addMenuOpen}
              onClick={() => setAddMenuOpen((v) => !v)}
            >
              <span>+ Add KYC</span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
            {addMenuOpen && (
              <div className={styles.addMenu} role="menu" aria-label="Select KYC document type">
                {availableExtras.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    role="menuitem"
                    className={styles.addMenuItem}
                    onClick={() => {
                      setAddedExtraKinds((prev) => (prev.includes(opt.key) ? prev : [...prev, opt.key]));
                      setAddMenuOpen(false);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {editable && !owner.name && (
        <div className={styles.ownerNotice}>
          Save customer name in Booking Details above before uploading KYC documents.
        </div>
      )}

      <div className={styles.slotsRow}>
        {visibleKinds.map((kind) => {
          const { versions, effective, valid } = slotState(kind);
          const isBusy = Boolean(busyByKind[kind]);
          const cardError = errorByKind[kind];
          const label = kycKindLabel(kind);
          const isExtra = EXTRA_KYC_KIND_SET.has(kind);

          return (
            <div key={kind} className={styles.slotItem}>
              {editable && (
                <input
                  ref={(el) => {
                    slotInputRefs.current[kind] = el;
                  }}
                  type="file"
                  aria-label={`Select ${label} file`}
                  accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    handleSlotFileSelect(e.currentTarget.files, kind);
                    e.currentTarget.value = '';
                  }}
                />
              )}

              {valid && effective ? (
                <div className={styles.uploadedChip}>
                  <div className={styles.uploadedMeta}>
                    <span className={styles.statusDotReady} aria-hidden="true" />
                    <strong className={styles.slotLabel}>{label}</strong>
                    <span className={styles.fileName} title={effective.filename}>
                      {effective.filename}
                    </span>
                  </div>
                  <div className={styles.chipActions}>
                    <DocumentPreviewModal
                      documentId={effective.id}
                      label="Preview"
                      title={`${label} (v${effective.version})`}
                      subtitle={`Registered to: ${owner.name || 'Customer'}`}
                    />
                    {editable && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => slotInputRefs.current[kind]?.click()}
                        className={styles.changeBtn}
                      >
                        {isBusy ? 'Uploading...' : 'Change'}
                      </button>
                    )}
                  </div>
                </div>
              ) : editable ? (
                <div className={styles.pendingBtnGroup}>
                  <button
                    type="button"
                    disabled={isBusy || !owner.name}
                    onClick={() => slotInputRefs.current[kind]?.click()}
                    className={styles.uploadRedBtn}
                  >
                    {isBusy && <span className={styles.spinner} aria-hidden="true" />}
                    <span>{isBusy ? `Uploading ${label}...` : `Upload ${label}`}</span>
                  </button>
                  {isExtra && !valid && !versions.length && (
                    <button
                      type="button"
                      className={styles.removeSlotBtn}
                      title={`Remove ${label} slot`}
                      aria-label={`Remove ${label}`}
                      onClick={() =>
                        setAddedExtraKinds((prev) => prev.filter((x) => x !== kind))
                      }
                    >
                      ×
                    </button>
                  )}
                </div>
              ) : (
                <span className={styles.readOnlyMissing}>{label}: Not uploaded</span>
              )}

              {cardError && (
                <div className={styles.retryRow} role="alert">
                  <p className={styles.errorMsg}>{cardError}</p>
                  {editable && failedFilesByKind[kind] && (
                    <button
                      type="button"
                      disabled={isBusy}
                      className={styles.retryBtn}
                      onClick={() => {
                        const file = failedFilesByKind[kind];
                        if (file) enqueueUpload(file, kind, true);
                      }}
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
