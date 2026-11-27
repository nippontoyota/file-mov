'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Database } from '@/lib/database.types';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import styles from './booking.module.css';

type Document = Database['public']['Tables']['booking_documents']['Row'];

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showUpload, setShowUpload] = useState<Record<string, boolean>>({});
  const operations = useRef<Record<string, string>>({});

  async function upload(form: FormData, key: string) {
    setBusy(true);
    setError('');
    setSuccess('');
    form.set('booking', booking);
    form.set('revision', String(revision));
    operations.current[key] ||= crypto.randomUUID();
    form.set('operation', operations.current[key]);

    try {
      const response = await fetch('/api/booking-documents', { method: 'POST', body: form });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error || 'Upload failed. Please retry.');
        return;
      }
      delete operations.current[key];
      setSuccess('Document attached and saved to the booking file.');
      setShowUpload((prev) => ({ ...prev, [key]: false }));
      router.refresh();
    } catch {
      setError('Connection interrupted. Refresh to check the upload, then retry if needed.');
    } finally {
      setBusy(false);
    }
  }

  function matches(d: Document) {
    const s = d.owner_snapshot as typeof owner;
    return s.name === owner.name && s.address === owner.address && s.pin === owner.pin;
  }

  return (
    <section id="documents" className={styles.documents}>
      <h2>Registered-owner documents</h2>
      <p>Attach the registered owner’s Aadhaar and PAN copies. Both are required before sending to TL. PDF or JPEG, up to 10 MB each.</p>
      {editable && (
        <p className={styles.note}>
          Save any booking or registration changes before uploading. Registered owner: <strong>{owner.name || 'not entered yet'}</strong>.
        </p>
      )}

      <div className={styles.documentGrid}>
        {(['aadhaar', 'pan'] as const).map((kind) => {
          const versions = documents.filter((d) => d.kind === kind);
          const current = versions.find((d) => d.status === 'ready');
          const valid = Boolean(current && matches(current));
          const isUploading = showUpload[kind] || !valid;

          return (
            <section key={kind} className={styles.documentCard}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                <h3 style={{ margin: 0, fontSize: '16px' }}>{kind === 'aadhaar' ? 'Aadhaar card' : 'PAN card'}</h3>
                <span
                  style={{
                    padding: '3px 8px',
                    borderRadius: '4px',
                    fontSize: '11px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    background: valid ? '#e6f4ea' : '#fef7e0',
                    color: valid ? '#137333' : '#b06000',
                  }}
                >
                  {valid ? 'Saved & Attached' : 'Required'}
                </span>
              </div>

              {valid && current ? (
                <div style={{ padding: '12px 14px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', marginBottom: '12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <div>
                      <strong style={{ fontSize: '13px', color: '#0f172a' }}>{current.filename}</strong>
                      <small style={{ display: 'block', color: '#64748b' }}>Version {current.version} · Verified for {owner.name}</small>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <DocumentPreviewModal
                        documentId={current.id}
                        label="Preview"
                        title={`${kind === 'aadhaar' ? 'Aadhaar Card' : 'PAN Card'} (v${current.version})`}
                        subtitle={`Registered to: ${owner.name || 'Customer'}`}
                      />
                      {editable && !isUploading && (
                        <button
                          type="button"
                          onClick={() => setShowUpload((prev) => ({ ...prev, [kind]: true }))}
                          style={{
                            background: '#ffffff',
                            border: '1px solid #cbd5e1',
                            padding: '4px 10px',
                            borderRadius: '5px',
                            fontSize: '12px',
                            fontWeight: 600,
                            color: '#475569',
                            cursor: 'pointer',
                          }}
                        >
                          Replace / Edit
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <p style={{ color: '#b45309', fontSize: '13px', margin: '4px 0 12px' }}>
                  {current ? 'Registered owner details changed. Attach an updated copy.' : 'Document copy not uploaded yet.'}
                </p>
              )}

              {editable && isUploading && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void upload(new FormData(e.currentTarget), kind);
                  }}
                  style={{ marginTop: '8px', padding: '12px', background: '#ffffff', border: '1px dashed #cbd5e1', borderRadius: '8px' }}
                >
                  <fieldset disabled={busy || !owner.name} style={{ border: 0, padding: 0, margin: 0 }}>
                    <input type="hidden" name="kind" value={kind} />
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--ink)' }}>
                      {valid ? 'Upload replacement document' : 'Choose document file'}
                      <input
                        name="file"
                        type="file"
                        accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg"
                        required
                        onChange={() => {
                          delete operations.current[kind];
                        }}
                        style={{ display: 'block', width: '100%', marginTop: '4px', fontSize: '13px' }}
                      />
                    </label>
                    <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
                      <button type="submit" disabled={busy} style={{ padding: '6px 14px', borderRadius: '6px', background: 'var(--red)', color: 'white', border: 0, fontWeight: 600, fontSize: '13px', cursor: 'pointer' }}>
                        {busy ? 'Uploading...' : `Upload ${kind === 'aadhaar' ? 'Aadhaar' : 'PAN'}`}
                      </button>
                      {valid && (
                        <button
                          type="button"
                          onClick={() => setShowUpload((prev) => ({ ...prev, [kind]: false }))}
                          style={{ padding: '6px 12px', borderRadius: '6px', background: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1', fontWeight: 600, fontSize: '13px', cursor: 'pointer' }}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </fieldset>
                </form>
              )}

              {versions.length > 1 && (
                <details style={{ marginTop: '10px', fontSize: '12px', color: 'var(--muted)' }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Prior uploaded versions ({versions.length - 1})</summary>
                  <ul style={{ margin: '8px 0 0', padding: 0, listStyle: 'none' }}>
                    {versions.filter((d) => d.id !== current?.id).map((d) => (
                      <li key={d.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderTop: '1px solid #f1f5f9' }}>
                        <span>{d.filename} (v{d.version})</span>
                        <DocumentPreviewModal documentId={d.id} label="Preview" title={`${kind.toUpperCase()} v${d.version}`} subtitle={owner.name} />
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          );
        })}
      </div>

      {error && <p role="alert" style={{ color: '#dc2626', fontSize: '13px', marginTop: '10px' }}>{error}</p>}
      {success && <p role="status" style={{ color: '#16a34a', fontSize: '13px', marginTop: '10px' }}>{success}</p>}
      <p className={styles.note}>Document versions stay with this file. Uploading a copy does not record verification, a signature or receipt of the physical original.</p>
    </section>
  );
}
