'use client';

import { useState } from 'react';

interface VersionItem {
  revision: number;
  actor_name: string;
  recorded_at: string;
  document_ids: string[];
}

export function VersionHistoryModal({
  history,
  currentRevision,
}: {
  history: VersionItem[];
  currentRevision: number;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          padding: '6px 12px',
          borderRadius: '6px',
          background: '#ecfdf5',
          border: '1px solid #a7f3d0',
          color: '#065f46',
          fontSize: '12px',
          fontWeight: 700,
          cursor: 'pointer',
          transition: 'background 0.15s ease',
        }}
        title="View immutable save and audit version history"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#059669" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <polyline points="12 6 12 12 16 14" />
        </svg>
        <span>v{currentRevision} History</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            background: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(3px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              borderRadius: '12px',
              width: '100%',
              maxWidth: '560px',
              maxHeight: '85vh',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2)',
              border: '1px solid #cbd5e1',
              overflow: 'hidden',
            }}
          >
            {/* Modal Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: '1px solid var(--line)', background: '#f8fafc' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ display: 'inline-flex', padding: '6px', borderRadius: '6px', background: '#ecfdf5', color: '#059669' }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="10" />
                    <polyline points="12 6 12 12 16 14" />
                  </svg>
                </span>
                <div>
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#0f172a' }}>File Version & Save History</h3>
                  <small style={{ color: '#64748b' }}>Immutable revision log for this booking file</small>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  fontSize: '14px',
                  fontWeight: 700,
                  color: '#64748b',
                  cursor: 'pointer',
                  padding: '4px 8px',
                  borderRadius: '4px',
                }}
                aria-label="Close"
              >
                Close
              </button>
            </div>

            {/* List */}
            <div style={{ padding: '16px 20px', overflowY: 'auto', flex: 1 }}>
              <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {history.map((v) => (
                  <li
                    key={v.revision}
                    style={{
                      padding: '12px 14px',
                      borderRadius: '8px',
                      background: v.revision === currentRevision ? '#f0fdf4' : '#fafbfc',
                      border: v.revision === currentRevision ? '1px solid #86efac' : '1px solid #f1f5f9',
                      marginBottom: '10px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '12px',
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontWeight: 750, fontSize: '13px', color: '#0f172a' }}>
                          Version {v.revision}
                        </span>
                        {v.revision === currentRevision && (
                          <span style={{ fontSize: '10px', fontWeight: 700, background: '#dcfce7', color: '#15803d', padding: '1px 6px', borderRadius: '4px', textTransform: 'uppercase' }}>
                            Current
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '12px', color: '#475569', marginTop: '3px' }}>
                        Saved by: <strong>{v.actor_name}</strong> · {v.document_ids?.length || 0} attached document{v.document_ids?.length === 1 ? '' : 's'}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', fontSize: '12px', color: '#64748b', whiteSpace: 'nowrap' }}>
                      {new Intl.DateTimeFormat('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                        timeZone: 'Asia/Kolkata',
                      }).format(new Date(v.recorded_at))}
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            {/* Footer */}
            <div style={{ padding: '12px 20px', background: '#f8fafc', borderTop: '1px solid var(--line)', fontSize: '12px', color: '#64748b', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Showing latest {history.length} saves. Append-only history preserved.</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                style={{
                  padding: '5px 12px',
                  borderRadius: '6px',
                  background: '#ffffff',
                  border: '1px solid #cbd5e1',
                  color: '#334155',
                  fontWeight: 600,
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
