'use client';

import { useEffect, useState, useSyncExternalStore, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from '@/components/toast';
import { updateDeliveryScheduleAction } from '@/modules/bookings/delivery-schedule-actions';
import { addDaysToYmd, getIstYmd } from '@/modules/bookings/delivery-schedule';

const QUICK_TIMES = ['10:00 AM', '11:30 AM', '02:30 PM', '04:00 PM'] as const;

export function DeliveryScheduleModalButton({
  bookingId,
  revision,
  customerName,
  orderNumber,
  modelLabel,
  currentDate,
  currentTime,
  asRole = 'so',
  label = 'Change Delivery Date',
  buttonClassName,
  compact = false,
}: {
  bookingId: string;
  revision: number;
  customerName: string;
  orderNumber?: string;
  modelLabel?: string;
  currentDate?: string | null;
  currentTime?: string | null;
  asRole?: string;
  label?: string;
  buttonClassName?: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [deliveryDate, setDeliveryDate] = useState(() => (currentDate || '').slice(0, 10));
  const [deliveryTime, setDeliveryTime] = useState(() => (currentTime || '').trim() || '10:30 AM');
  const [reason, setReason] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isPending, startTransition] = useTransition();
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  const tomorrowYmd = addDaysToYmd(getIstYmd(), 1);
  const isTomorrow = deliveryDate.trim() === tomorrowYmd;

  function openModal() {
    setDeliveryDate((currentDate || '').slice(0, 10) || tomorrowYmd);
    setDeliveryTime((currentTime || '').trim() || '10:30 AM');
    setReason('');
    setErrorMsg('');
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isPending) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, isPending]);

  function handleConfirm(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    startTransition(async () => {
      const res = await updateDeliveryScheduleAction({
        bookingId,
        revision,
        deliveryDate,
        deliveryTime,
        reason,
        asRole,
      });
      if (res.error) {
        setErrorMsg(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Delivery date updated & departments notified.');
      setOpen(false);
      router.refresh();
    });
  }

  const defaultButtonStyle: React.CSSProperties = compact
    ? {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: 28,
        minHeight: 28,
        padding: '0 10px',
        margin: 0,
        borderRadius: 7,
        border: '1px solid #cbd5e1',
        background: '#ffffff',
        color: '#0f172a',
        fontSize: 11.5,
        fontWeight: 700,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      }
    : {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: 36,
        minHeight: 36,
        padding: '0 14px',
        margin: 0,
        borderRadius: 7,
        border: '1px solid #cbd5e1',
        background: '#ffffff',
        color: '#0f172a',
        fontSize: 13,
        fontWeight: 650,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      };

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className={buttonClassName}
        style={buttonClassName ? undefined : defaultButtonStyle}
      >
        {label}
      </button>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                key="delivery-schedule-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
                onClick={() => {
                  if (!isPending) setOpen(false);
                }}
                style={{
                  position: 'fixed',
                  inset: 0,
                  background: 'rgba(15, 23, 42, 0.48)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 16,
                  zIndex: 9999,
                }}
              >
                <motion.div
                  key="delivery-schedule-dialog"
                  role="dialog"
                  aria-modal="true"
                  aria-label={`Change delivery date for ${customerName}`}
                  initial={{ opacity: 0, scale: 0.97, y: 6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97, y: 4 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  onClick={e => e.stopPropagation()}
                  style={{
                    width: '100%',
                    maxWidth: 480,
                    background: '#ffffff',
                    border: '1px solid #cbd5e1',
                    boxShadow: '0 22px 48px rgba(15, 23, 42, 0.22)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      gap: 12,
                      padding: '16px 20px',
                      borderBottom: '1px solid #e2e8f0',
                      background: '#f2fbf7',
                    }}
                  >
                    <div>
                      <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#0f172a' }}>
                        Update Final Delivery Date
                      </h3>
                      <p style={{ margin: '3px 0 0', fontSize: 12.5, color: '#475569' }}>
                        {[customerName, orderNumber, modelLabel].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => setOpen(false)}
                      style={{
                        height: 30,
                        minHeight: 30,
                        padding: '0 10px',
                        margin: 0,
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        color: '#475569',
                        fontSize: 12,
                        fontWeight: 650,
                        cursor: 'pointer',
                      }}
                    >
                      Close
                    </button>
                  </div>

                  <form onSubmit={handleConfirm} style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 700, color: '#334155' }}>
                      <span>Confirmed Delivery Date *</span>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <input
                          type="date"
                          required
                          value={deliveryDate}
                          onChange={e => setDeliveryDate(e.target.value)}
                          style={{
                            flex: 1,
                            height: 38,
                            minHeight: 38,
                            margin: 0,
                            padding: '0 10px',
                            border: '1px solid #cbd5e1',
                            fontSize: 13.5,
                            color: '#0f172a',
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => setDeliveryDate(tomorrowYmd)}
                          style={{
                            height: 38,
                            minHeight: 38,
                            padding: '0 12px',
                            margin: 0,
                            border: isTomorrow ? '1px solid #047857' : '1px solid #cbd5e1',
                            background: isTomorrow ? '#ecfdf5' : '#f8fafc',
                            color: isTomorrow ? '#047857' : '#334155',
                            fontSize: 12,
                            fontWeight: 700,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          Tomorrow ({tomorrowYmd})
                        </button>
                      </div>
                    </label>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 700, color: '#334155' }}>
                      <span>Delivery Time *</span>
                      <input
                        type="text"
                        required
                        maxLength={32}
                        value={deliveryTime}
                        onChange={e => setDeliveryTime(e.target.value)}
                        placeholder="e.g. 10:30 AM"
                        style={{
                          height: 38,
                          minHeight: 38,
                          margin: 0,
                          padding: '0 10px',
                          border: '1px solid #cbd5e1',
                          fontSize: 13.5,
                          color: '#0f172a',
                        }}
                      />
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {QUICK_TIMES.map(t => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setDeliveryTime(t)}
                            style={{
                              height: 26,
                              minHeight: 26,
                              padding: '0 9px',
                              margin: 0,
                              border: deliveryTime === t ? '1px solid #0f172a' : '1px solid #e2e8f0',
                              background: deliveryTime === t ? '#0f172a' : '#f8fafc',
                              color: deliveryTime === t ? '#ffffff' : '#475569',
                              fontSize: 11.5,
                              fontWeight: 650,
                              cursor: 'pointer',
                            }}
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    </label>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 700, color: '#334155' }}>
                      <span>Customer Communication / Note (Optional)</span>
                      <input
                        type="text"
                        maxLength={300}
                        value={reason}
                        onChange={e => setReason(e.target.value)}
                        placeholder="e.g. Customer requested auspicious morning handover"
                        style={{
                          height: 38,
                          minHeight: 38,
                          margin: 0,
                          padding: '0 10px',
                          border: '1px solid #cbd5e1',
                          fontSize: 13,
                          color: '#0f172a',
                        }}
                      />
                    </label>

                    <div
                      style={{
                        padding: '10px 12px',
                        background: isTomorrow ? '#fffbeb' : '#f8fafc',
                        border: `1px solid ${isTomorrow ? '#fde68a' : '#e2e8f0'}`,
                        fontSize: 12,
                        color: isTomorrow ? '#92400e' : '#475569',
                        lineHeight: 1.45,
                      }}
                    >
                      {isTomorrow ? (
                        <>
                          <strong>Tomorrow&apos;s Delivery Alert:</strong> Confirming sends a live{' '}
                          <strong>popup notice to all department accounts</strong> AND dispatches a clean
                          DoubleTick WhatsApp alert with time &amp; vehicle details to{' '}
                          <strong>PDI &amp; Accessories teams</strong>.
                        </>
                      ) : (
                        <>
                          Confirming updates all desks and triggers a live{' '}
                          <strong>popup alert across all department accounts</strong>.
                        </>
                      )}
                    </div>

                    {errorMsg && (
                      <p role="alert" style={{ margin: 0, fontSize: 12.5, color: '#b91c1c', fontWeight: 650 }}>
                        {errorMsg}
                      </p>
                    )}

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 4 }}>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => setOpen(false)}
                        style={{
                          height: 38,
                          minHeight: 38,
                          padding: '0 14px',
                          margin: 0,
                          border: '1px solid #cbd5e1',
                          background: '#ffffff',
                          color: '#334155',
                          fontSize: 13,
                          fontWeight: 650,
                          cursor: 'pointer',
                        }}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isPending}
                        style={{
                          height: 38,
                          minHeight: 38,
                          padding: '0 18px',
                          margin: 0,
                          border: 0,
                          background: '#047857',
                          color: '#ffffff',
                          fontSize: 13,
                          fontWeight: 700,
                          cursor: isPending ? 'not-allowed' : 'pointer',
                        }}
                      >
                        {isPending ? 'Updating & Notifying…' : 'Confirm & Notify All →'}
                      </button>
                    </div>
                  </form>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
