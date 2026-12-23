'use client';

import { useEffect, useState, useTransition } from 'react';
import { sendToTL } from '@/modules/bookings/actions';
import { toast } from '@/components/toast';

interface SendToTLConfirmProps {
  bookingId: string;
  revision: number;
  orderNumber?: string;
  customerName?: string;
  vehicleLabel?: string;
  vin?: string | null;
  receiptNo?: string | null;
  advanceAmount?: number | string | null;
  disabled: boolean;
  disabledLabel: string;
}

export function SendToTLConfirm({
  bookingId,
  revision,
  orderNumber,
  customerName,
  vehicleLabel,
  vin,
  receiptNo,
  advanceAmount,
  disabled,
  disabledLabel,
}: SendToTLConfirmProps) {
  const [open, setOpen] = useState(false);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isPending) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, isPending]);

  function handleConfirm() {
    const fd = new FormData();
    fd.set('operation', operationId);
    fd.set('booking', bookingId);
    fd.set('revision', String(revision));

    startTransition(async () => {
      const res = await sendToTL({}, fd);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setOperationId(crypto.randomUUID());
      setOpen(false);
      toast.success(res.success || 'Sent to Team Leader for counter-check.');
    });
  }

  return (
    <>
      <button
        type="button"
        disabled={disabled || isPending}
        onClick={() => setOpen(true)}
        style={{
          padding: '12px 26px',
          borderRadius: '8px',
          fontSize: '14px',
          fontWeight: 650,
          border: disabled ? '1px solid #cbd5e1' : '1px solid #15803d',
          background: disabled ? '#f1f5f9' : '#15803d',
          color: disabled ? '#64748b' : '#ffffff',
          cursor: disabled ? 'not-allowed' : 'pointer',
          minWidth: '220px',
          transition: 'background-color 0.15s ease',
        }}
      >
        {isPending ? 'Sending to TL...' : disabled ? disabledLabel : 'Send to TL'}
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-tl-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isPending) setOpen(false);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1200,
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '460px',
              background: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: '10px',
              boxShadow: '0 20px 50px rgba(15, 23, 42, 0.2)',
              overflow: 'hidden',
            }}
          >
            <div style={{ padding: '18px 20px', borderBottom: '1px solid #e2e8f0' }}>
              <h3 id="confirm-tl-title" style={{ margin: 0, fontSize: '16px', fontWeight: 750, color: '#0f172a' }}>
                Confirm Send to Team Leader
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: '#64748b' }}>
                TL will counter-check KYC documents, customer details, and communication address before forwarding to SM.
              </p>
            </div>

            <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                <span style={{ color: '#64748b' }}>Order ID</span>
                <strong style={{ color: '#0f172a', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
                  {orderNumber || '—'}
                </strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                <span style={{ color: '#64748b' }}>Customer</span>
                <strong style={{ color: '#0f172a' }}>{customerName || '—'}</strong>
              </div>
              {vehicleLabel && (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ color: '#64748b' }}>Vehicle</span>
                  <strong style={{ color: '#0f172a' }}>{vehicleLabel}</strong>
                </div>
              )}
              {vin && (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ color: '#64748b' }}>Stock Block VIN</span>
                  <strong style={{ color: '#1d4ed8', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
                    {vin}
                  </strong>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                <span style={{ color: '#64748b' }}>KYC Documents</span>
                <strong style={{ color: '#15803d' }}>Aadhaar &amp; PAN Attached</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                <span style={{ color: '#64748b' }}>Cashier Official Receipt</span>
                <strong style={{ color: '#15803d' }}>
                  #{receiptNo || 'Verified'}
                  {advanceAmount ? ` · ₹${Number(advanceAmount).toLocaleString('en-IN')}` : ''}
                </strong>
              </div>
            </div>

            <div
              style={{
                padding: '14px 20px',
                borderTop: '1px solid #e2e8f0',
                background: '#f8fafc',
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '10px',
              }}
            >
              <button
                type="button"
                disabled={isPending}
                onClick={() => setOpen(false)}
                style={{
                  padding: '9px 16px',
                  borderRadius: '7px',
                  border: '1px solid #cbd5e1',
                  background: '#ffffff',
                  color: '#334155',
                  fontWeight: 600,
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={handleConfirm}
                style={{
                  padding: '9px 18px',
                  borderRadius: '7px',
                  border: '1px solid #15803d',
                  background: '#15803d',
                  color: '#ffffff',
                  fontWeight: 650,
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                {isPending ? 'Sending...' : 'Confirm & Send to TL'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
