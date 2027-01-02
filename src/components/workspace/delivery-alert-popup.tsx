'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { formatShortDeliveryDate } from '@/modules/bookings/delivery-schedule';

interface DeliveryScheduleAlertItem {
  id: string;
  bookingId: string;
  orderNumber: string;
  customerName: string;
  vehicleLabel: string;
  vin?: string | null;
  previousDate?: string | null;
  newDate: string;
  deliveryTime?: string | null;
  changeReason?: string | null;
  isTomorrow: boolean;
  changedByName: string;
  createdAt: string;
  roleContext: string;
  deskHref: string;
}

export function DeliveryAlertPopup() {
  const pathname = usePathname();
  const router = useRouter();
  const [asParam, setAsParam] = useState('');

  const [alerts, setAlerts] = useState<DeliveryScheduleAlertItem[]>([]);
  const [ackPending, setAckPending] = useState(false);

  const fetchAlerts = useCallback(async () => {
    try {
      const currentAs =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('as') || ''
          : '';
      setAsParam(currentAs);
      const qs = currentAs ? `?as=${encodeURIComponent(currentAs)}` : '';
      const res = await fetch(`/api/delivery-alerts${qs}`, { cache: 'no-store' });
      if (!res.ok) return;
      const body = (await res.json()) as { alerts?: DeliveryScheduleAlertItem[] };
      if (Array.isArray(body.alerts)) {
        setAlerts(body.alerts);
      }
    } catch {
      // Non-blocking background poll
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void fetchAlerts();
    }, 0);
    const interval = window.setInterval(() => {
      void fetchAlerts();
    }, 25_000);
    const onFocus = () => {
      void fetchAlerts();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [fetchAlerts, pathname]);

  const activeAlert = alerts[0] || null;

  async function acknowledge(alert: DeliveryScheduleAlertItem, navigateTo?: string) {
    setAckPending(true);
    try {
      await fetch('/api/delivery-alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alertId: alert.id,
          asRole: asParam || alert.roleContext,
        }),
      });
      setAlerts(prev => prev.filter(a => a.id !== alert.id));
      if (navigateTo) {
        router.push(navigateTo);
        router.refresh();
      }
    } finally {
      setAckPending(false);
    }
  }

  return (
    <AnimatePresence>
      {activeAlert && (
        <motion.div
          key={`delivery-alert-backdrop-${activeAlert.id}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            zIndex: 9998,
          }}
        >
          <motion.div
            key={`delivery-alert-card-${activeAlert.id}`}
            role="alertdialog"
            aria-modal="true"
            aria-label="Delivery schedule change notification"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            style={{
              width: '100%',
              maxWidth: 460,
              background: '#ffffff',
              border: '1px solid #cbd5e1',
              boxShadow: '0 24px 54px rgba(15, 23, 42, 0.25)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '14px 18px',
                background: activeAlert.isTomorrow ? '#fffbeb' : '#eff6ff',
                borderBottom: '1px solid #e2e8f0',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span
                  style={{
                    padding: '3px 8px',
                    fontSize: 10.5,
                    fontWeight: 800,
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase',
                    background: activeAlert.isTomorrow ? '#b45309' : '#1d4ed8',
                    color: '#ffffff',
                  }}
                >
                  {activeAlert.isTomorrow ? "Tomorrow's Delivery" : 'Delivery Date Updated'}
                </span>
                <span style={{ fontSize: 11.5, fontWeight: 700, color: '#475569' }}>
                  {activeAlert.roleContext} Notice
                </span>
              </div>
              {alerts.length > 1 && (
                <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>
                  1 of {alerts.length}
                </span>
              )}
            </div>

            <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: '#0f172a' }}>
                  {activeAlert.customerName}
                </h3>
                <p style={{ margin: '3px 0 0', fontSize: 13, color: '#475569' }}>
                  Order <strong>{activeAlert.orderNumber}</strong> · {activeAlert.vehicleLabel}
                  {activeAlert.vin ? ` · VIN ${activeAlert.vin}` : ''}
                </p>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: activeAlert.previousDate ? '1fr auto 1fr' : '1fr',
                  alignItems: 'center',
                  gap: 10,
                  padding: '12px 14px',
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                }}
              >
                {activeAlert.previousDate && (
                  <>
                    <div>
                      <span style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                        Previous Date
                      </span>
                      <strong style={{ fontSize: 13.5, color: '#64748b', textDecoration: 'line-through' }}>
                        {formatShortDeliveryDate(activeAlert.previousDate)}
                      </strong>
                    </div>
                    <span style={{ fontSize: 16, fontWeight: 700, color: '#94a3b8' }}>→</span>
                  </>
                )}
                <div>
                  <span style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: '#047857', textTransform: 'uppercase' }}>
                    New Confirmed Delivery
                  </span>
                  <strong style={{ fontSize: 15, color: '#0f172a' }}>
                    {formatShortDeliveryDate(activeAlert.newDate)}
                    {activeAlert.deliveryTime ? ` · ${activeAlert.deliveryTime}` : ''}
                  </strong>
                </div>
              </div>

              <div style={{ fontSize: 12.5, color: '#475569', lineHeight: 1.45 }}>
                Updated by <strong>{activeAlert.changedByName}</strong> (SO)
                {activeAlert.changeReason ? ` — “${activeAlert.changeReason}”` : '.'}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 4 }}>
                <button
                  type="button"
                  disabled={ackPending}
                  onClick={() => void acknowledge(activeAlert)}
                  style={{
                    height: 36,
                    minHeight: 36,
                    padding: '0 14px',
                    margin: 0,
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#0f172a',
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Acknowledge
                </button>
                <button
                  type="button"
                  disabled={ackPending}
                  onClick={() => void acknowledge(activeAlert, activeAlert.deskHref)}
                  style={{
                    height: 36,
                    minHeight: 36,
                    padding: '0 16px',
                    margin: 0,
                    border: 0,
                    background: '#0f172a',
                    color: '#ffffff',
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Open File in Desk →
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
