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
    <section id="documents" style={{ marginTop: '28px' }}>
      <h2 style={{ fontSize: '18px', fontWeight: 700, margin: '0 0 12px', color: 'var(--ink)' }}>KYC Documents</h2>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '16px' }}>
        {(['aadhaar', 'pan'] as const).map((kind) => {
          const versions = documents.filter((d) => d.kind === kind);
          const current = versions.find((d) => d.status === 'ready');
          const valid = Boolean(current && matches(current));
          const isUploading = showUpload[kind] || !valid;

          return (
            <div
              key={kind}
              style={{
                border: '1px solid var(--line)',
                borderRadius: '8px',
                padding: '18px 20px',
                background: '#ffffff',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <strong style={{ fontSize: '15px', color: 'var(--ink)', fontWeight: 650 }}>
                  {kind === 'aadhaar' ? 'Aadhaar card' : 'PAN card'}
                </strong>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '4px',
                    fontSize: '11px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    background: valid ? '#ecfdf5' : '#fffbeb',
                    color: valid ? '#059669' : '#b45309',
                    border: valid ? '1px solid #a7f3d0' : '1px solid #fef3c7',
                  }}
                >
                  {valid ? `Attached · v${current?.version || 1}` : 'Required'}
                </span>
              </div>

              {valid && current && !showUpload[kind] ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a' }}>{current.filename}</div>
                    <small style={{ color: 'var(--muted)', fontSize: '12px' }}>Verified for {owner.name}</small>
                  </div>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <DocumentPreviewModal
                      documentId={current.id}
                      label="Preview"
                      title={`${kind === 'aadhaar' ? 'Aadhaar Card' : 'PAN Card'} (v${current.version})`}
                      subtitle={`Registered to: ${owner.name || 'Customer'}`}
                    />
                    {editable && (
                      <button
                        type="button"
                        onClick={() => setShowUpload((prev) => ({ ...prev, [kind]: true }))}
                        style={{
                          background: '#ffffff',
                          border: '1px solid var(--line)',
                          padding: '5px 12px',
                          borderRadius: '5px',
                          fontSize: '12px',
                          fontWeight: 600,
                          color: 'var(--ink)',
                          cursor: 'pointer',
                        }}
                      >
                        Replace
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                editable ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void upload(new FormData(e.currentTarget), kind);
                    }}
                    style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}
                  >
                    {!owner.name && (
                      <small style={{ color: '#b45309', fontSize: '12px' }}>
                        Save customer name in Booking Details above before uploading.
                      </small>
                    )}
                    <fieldset disabled={busy || !owner.name} style={{ border: 0, padding: 0, margin: 0 }}>
                      <input type="hidden" name="kind" value={kind} />
                      <input
                        name="file"
                        type="file"
                        accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg"
                        required
                        onChange={() => {
                          delete operations.current[kind];
                        }}
                        style={{ width: '100%', fontSize: '13px' }}
                      />
                      <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                        <button
                          type="submit"
                          disabled={busy}
                          style={{
                            padding: '6px 14px',
                            borderRadius: '5px',
                            background: '#da152b',
                            color: '#ffffff',
                            border: 0,
                            fontWeight: 650,
                            fontSize: '13px',
                            cursor: 'pointer',
                          }}
                        >
                          {busy ? 'Uploading...' : `Upload ${kind === 'aadhaar' ? 'Aadhaar' : 'PAN'}`}
                        </button>
                        {valid && (
                          <button
                            type="button"
                            onClick={() => setShowUpload((prev) => ({ ...prev, [kind]: false }))}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '5px',
                              background: '#ffffff',
                              color: 'var(--muted)',
                              border: '1px solid var(--line)',
                              fontSize: '13px',
                              cursor: 'pointer',
                            }}
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </fieldset>
                  </form>
                ) : (
                  <div style={{ fontSize: '13px', color: 'var(--muted)' }}>Not uploaded</div>
                )
              )}

              {versions.length > 1 && (
                <details style={{ fontSize: '12px', color: 'var(--muted)' }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Prior versions ({versions.length - 1})</summary>
                  <ul style={{ margin: '6px 0 0', padding: 0, listStyle: 'none' }}>
                    {versions.filter((d) => d.id !== current?.id).map((d) => (
                      <li key={d.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', borderTop: '1px solid #f1f5f9' }}>
                        <span>{d.filename} (v{d.version})</span>
                        <DocumentPreviewModal documentId={d.id} label="Preview" title={`${kind.toUpperCase()} v${d.version}`} subtitle={owner.name} />
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          );
        })}
      </div>

      {error && <p role="alert" style={{ color: '#dc2626', fontSize: '13px', marginTop: '10px' }}>{error}</p>}
      {success && <p role="status" style={{ color: '#16a34a', fontSize: '13px', marginTop: '10px' }}>{success}</p>}
    </section>
  );
}
