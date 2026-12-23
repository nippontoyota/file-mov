'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { decideVehicleChange } from '@/modules/team-leader/actions';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { toast } from '@/components/toast';

export interface PendingVehicleChangeItem {
  id: string;
  booking_id: string;
  order_id: string;
  customer_name: string;
  requested_by_name: string;
  prev_model: string;
  prev_suffix: string;
  prev_colour: string;
  prev_interior?: string;
  new_model: string;
  new_suffix: string;
  new_colour: string;
  new_interior?: string;
  reason?: string;
  proof_document_id: string;
  created_at: string;
}

export function TlVehicleChangeModal({
  requests,
  asParam = 'tl',
  autoOpen = true,
}: {
  requests: PendingVehicleChangeItem[];
  asParam?: string;
  autoOpen?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(autoOpen && requests.length > 0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [notes, setNotes] = useState('');
  const [isPending, startTransition] = useTransition();

  if (!requests.length) return null;

  const current = requests[Math.min(activeIndex, requests.length - 1)] || requests[0];
  const asQuery = asParam ? `?as=${encodeURIComponent(asParam)}` : '';

  function handleDecision(decision: 'approved' | 'rejected') {
    startTransition(async () => {
      const res = await decideVehicleChange({
        requestId: current.id,
        bookingId: current.booking_id,
        decision,
        notes,
        asRole: asParam,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || `Vehicle change ${decision}.`);
      setNotes('');
      if (requests.length <= 1) {
        setOpen(false);
      } else {
        setActiveIndex(0);
      }
      router.refresh();
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        style={{
          height: '36px',
          padding: '0 14px',
          borderRadius: '7px',
          border: '1px solid #da152b',
          background: '#fff5f5',
          color: '#b91c1c',
          fontSize: '12.5px',
          fontWeight: 700,
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '7px',
        }}
      >
        <span style={{ width: '8px', height: '8px', borderRadius: '999px', background: '#da152b', display: 'inline-block' }} />
        <span>
          {requests.length} Vehicle Change Request{requests.length === 1 ? '' : 's'} · Review
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tl-vc-popup-title"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1300,
            background: 'rgba(15, 23, 42, 0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '560px',
              background: '#ffffff',
              border: '1px solid #fecdd3',
              borderRadius: '12px',
              boxShadow: '0 24px 60px rgba(15, 23, 42, 0.25)',
              overflow: 'hidden',
            }}
          >
            <div style={{ padding: '16px 20px', background: '#fff5f5', borderBottom: '1px solid #fecdd3', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
              <div>
                <div style={{ fontSize: '11px', fontWeight: 750, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#be123c' }}>
                  SO Initiated Vehicle Change {requests.length > 1 ? `(${activeIndex + 1} of ${requests.length})` : ''}
                </div>
                <h3 id="tl-vc-popup-title" style={{ margin: '3px 0 0', fontSize: '16px', fontWeight: 750, color: '#0f172a' }}>
                  {current.requested_by_name} initiated a vehicle change for Order {current.order_id}
                </h3>
                <p style={{ margin: '3px 0 0', fontSize: '12.5px', color: '#475569' }}>
                  Customer: <strong>{current.customer_name}</strong> · New vehicle applies only after your approval.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                disabled={isPending}
                onClick={() => setOpen(false)}
                style={{ border: 0, background: 'transparent', fontSize: '20px', color: '#64748b', cursor: 'pointer', padding: '0 4px', minHeight: 0 }}
              >
                ×
              </button>
            </div>

            <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div style={{ padding: '10px 12px', borderRadius: '8px', background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                    Current Vehicle
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#0f172a', marginTop: '4px' }}>
                    {current.prev_model || '—'}
                  </div>
                  <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>
                    {[current.prev_suffix, current.prev_colour, current.prev_interior].filter(Boolean).join(' · ') || '—'}
                  </div>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: '8px', background: '#f0fdf4', border: '1px solid #86efac' }}>
                  <div style={{ fontSize: '11px', fontWeight: 700, color: '#15803d', textTransform: 'uppercase' }}>
                    Requested New Vehicle
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#065f46', marginTop: '4px' }}>
                    {current.new_model}
                  </div>
                  <div style={{ fontSize: '12px', color: '#047857', marginTop: '2px' }}>
                    {[current.new_suffix, current.new_colour, current.new_interior].filter(Boolean).join(' · ')}
                  </div>
                </div>
              </div>

              {current.reason && (
                <div style={{ fontSize: '12.5px', color: '#334155', background: '#f8fafc', padding: '8px 12px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                  <strong>Note from SO:</strong> {current.reason}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', gap: '10px', flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#0f172a' }}>Customer Authorization Letter</div>
                  <div style={{ fontSize: '11.5px', color: '#64748b' }}>Mandatory proof attached by {current.requested_by_name}</div>
                </div>
                <DocumentPreviewModal
                  documentId={current.proof_document_id}
                  label="Preview Customer Letter"
                  title={`Vehicle Change Letter · Order ${current.order_id}`}
                  subtitle={`${current.prev_model} → ${current.new_model} (${current.new_suffix})`}
                />
              </div>

              <div>
                <label htmlFor="tl-vc-notes" style={{ display: 'block', fontSize: '12px', fontWeight: 650, color: '#334155', marginBottom: '4px' }}>
                  TL Approval / Rejection Note (Optional)
                </label>
                <input
                  id="tl-vc-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Approved per signed customer letter on file"
                  maxLength={300}
                  style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                />
              </div>
            </div>

            <div style={{ padding: '14px 20px', borderTop: '1px solid #e2e8f0', background: '#f8fafc', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <Link
                href={`/team-leader/${current.booking_id}${asQuery}`}
                onClick={() => setOpen(false)}
                style={{ fontSize: '12.5px', fontWeight: 650, color: '#1d4ed8', textDecoration: 'none' }}
              >
                Open File →
              </Link>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setOpen(false)}
                  style={{ padding: '8px 14px', borderRadius: '7px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#475569', fontSize: '12.5px', fontWeight: 600, cursor: 'pointer' }}
                >
                  Later
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => handleDecision('rejected')}
                  style={{ padding: '8px 14px', borderRadius: '7px', border: '1px solid #fca5a5', background: '#ffffff', color: '#b91c1c', fontSize: '12.5px', fontWeight: 650, cursor: 'pointer' }}
                >
                  Reject
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => handleDecision('approved')}
                  style={{ padding: '8px 16px', borderRadius: '7px', border: '1px solid #15803d', background: '#15803d', color: '#ffffff', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}
                >
                  {isPending ? 'Saving...' : 'Approve & Add New Vehicle'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
