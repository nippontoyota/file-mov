'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { rematchStockBlockEvent, syncStockBlockByOrder } from '@/modules/sales-manager/actions';
import styles from './stock-block-sync-panel.module.css';

export interface StockBlockEventRow {
  id: string;
  order_id: string;
  vin_chassis: string | null;
  engine_no: string | null;
  block_ref: string | null;
  event_type: string;
  match_status: string;
  booking_id: string | null;
  blocked_by_external: string | null;
  created_at: string;
  resolved_at: string | null;
  model: string | null;
  suffix: string | null;
  colour: string | null;
}

export interface BranchBookingOption {
  id: string;
  bookingNumber: string;
  customerName: string;
  model: string;
  suffix: string;
  colour: string;
  state: string;
  hasStockBlock: boolean;
}

interface StockBlockSyncPanelProps {
  branchId: string;
  events: StockBlockEventRow[];
  bookings: BranchBookingOption[];
  asParam?: string;
}

export function StockBlockSyncPanel({
  branchId,
  events,
  bookings,
  asParam,
}: StockBlockSyncPanelProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const awaitingStockBookings = bookings.filter((b) => !b.hasStockBlock && b.bookingNumber);

  const [orderId, setOrderId] = useState(awaitingStockBookings[0]?.bookingNumber || '');
  const [vin, setVin] = useState('MBJ11AB40P0009821');
  const [engineNo, setEngineNo] = useState('M20A-E009821');
  const [blockRef, setBlockRef] = useState('SB-2026-0142');
  const [eventType, setEventType] = useState<'blocked' | 'reallotted' | 'released'>('blocked');
  const [model, setModel] = useState('');
  const [suffix, setSuffix] = useState('');
  const [colour, setColour] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'warn' | 'error'; text: string } | null>(null);

  const [relinkSelections, setRelinkSelections] = useState<Record<string, string>>({});

  const asQueryQuestion = asParam ? `?as=${asParam}` : '';
  const matchedCount = events.filter((e) => e.match_status === 'matched').length;
  const unmatchedCount = events.filter(
    (e) => e.match_status === 'unmatched_order_id' || e.match_status === 'ambiguous_order_id',
  ).length;

  function applyBookingPreset(b: BranchBookingOption) {
    setOrderId(b.bookingNumber);
    setModel(b.model || '');
    setSuffix(b.suffix || '');
    setColour(b.colour || '');
    setFeedback(null);
  }

  function handleSync(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);

    startTransition(async () => {
      const res = await syncStockBlockByOrder({
        branchId,
        orderId: orderId.trim(),
        vin: vin.trim().toUpperCase(),
        engineNo: engineNo.trim().toUpperCase() || undefined,
        blockRef: blockRef.trim().toUpperCase() || undefined,
        model: model.trim() || undefined,
        suffix: suffix.trim() || undefined,
        colour: colour.trim() || undefined,
        eventType,
        asRole: asParam || 'sm',
      });

      if (res.error) {
        setFeedback({ kind: 'error', text: res.error });
        return;
      }

      if (res.matchStatus === 'unmatched_order_id' || res.matchStatus === 'ambiguous_order_id') {
        setFeedback({
          kind: 'warn',
          text: res.message || `Order ID "${orderId.trim()}" logged as unmatched. Link it below.`,
        });
      } else {
        setFeedback({
          kind: 'success',
          text: res.message || `Stock block synced for Order ID ${orderId.trim()}.`,
        });
      }
      router.refresh();
    });
  }

  function handleRelink(eventId: string) {
    const selectedBookingId = relinkSelections[eventId];
    if (!selectedBookingId) return;
    setFeedback(null);

    startTransition(async () => {
      const res = await rematchStockBlockEvent({
        eventId,
        bookingId: selectedBookingId,
        asRole: asParam || 'sm',
      });

      if (res.error) {
        setFeedback({ kind: 'error', text: res.error });
        return;
      }

      setFeedback({ kind: 'success', text: res.message || 'Unmatched event linked to booking.' });
      router.refresh();
    });
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.endpointBanner}>
        <div className={styles.endpointMeta}>
          <span className={styles.endpointTag}>Webhook Ready</span>
          <code className={styles.endpointCode}>POST /api/integrations/stock-block</code>
          <span className={styles.endpointMatchRule}>
            Matches branch booking on Order ID = Booking No. ({matchedCount} matched, {unmatchedCount} unmatched)
          </span>
        </div>
      </div>

      <div className={styles.grid}>
        {/* Simulator / Manual Order-ID Sync */}
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <div>
              <h2 className={styles.cardTitle}>Sync / Simulate Stock Block Event</h2>
              <p className={styles.cardSub}>
                Pushes a Stock Blocking payload by Order ID into the dealership workflow
              </p>
            </div>
          </div>

          <form onSubmit={handleSync} className={styles.form}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="sb-order-id">
                Order ID (Booking Number) *
              </label>
              <input
                id="sb-order-id"
                required
                value={orderId}
                onChange={(e) => setOrderId(e.target.value)}
                placeholder="e.g. ORD261001244"
                className={`${styles.input} ${styles.monoInput}`}
              />
              {awaitingStockBookings.length > 0 && (
                <div className={styles.quickFillWrap}>
                  {awaitingStockBookings.slice(0, 5).map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      className={styles.quickFillBtn}
                      onClick={() => applyBookingPreset(b)}
                    >
                      {b.bookingNumber} · {b.customerName}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className={styles.row2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="sb-event-type">
                  Event Type
                </label>
                <select
                  id="sb-event-type"
                  value={eventType}
                  onChange={(e) => setEventType(e.target.value as 'blocked' | 'reallotted' | 'released')}
                  className={styles.select}
                >
                  <option value="blocked">Vehicle Blocked</option>
                  <option value="reallotted">Re-allotted VIN</option>
                  <option value="released">Block Released</option>
                </select>
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="sb-block-ref">
                  Stock Block Ref
                </label>
                <input
                  id="sb-block-ref"
                  value={blockRef}
                  onChange={(e) => setBlockRef(e.target.value)}
                  placeholder="SB-2026-0142"
                  className={`${styles.input} ${styles.monoInput}`}
                />
              </div>
            </div>

            <div className={styles.row2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="sb-vin">
                  VIN / Chassis No. {eventType !== 'released' ? '*' : ''}
                </label>
                <input
                  id="sb-vin"
                  required={eventType !== 'released'}
                  value={vin}
                  onChange={(e) => setVin(e.target.value.toUpperCase())}
                  placeholder="MBJ11AB40P0009821"
                  className={`${styles.input} ${styles.monoInput}`}
                />
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="sb-engine">
                  Engine No.
                </label>
                <input
                  id="sb-engine"
                  value={engineNo}
                  onChange={(e) => setEngineNo(e.target.value.toUpperCase())}
                  placeholder="M20A-E009821"
                  className={`${styles.input} ${styles.monoInput}`}
                />
              </div>
            </div>

            <div className={styles.row2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="sb-model">
                  Model / Variant (Optional)
                </label>
                <input
                  id="sb-model"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Hycross ZX(7S)"
                  className={styles.input}
                />
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="sb-colour">
                  Colour (Optional)
                </label>
                <input
                  id="sb-colour"
                  value={colour}
                  onChange={(e) => setColour(e.target.value)}
                  placeholder="Attitude Black"
                  className={styles.input}
                />
              </div>
            </div>

            {feedback && (
              <div
                className={
                  feedback.kind === 'error'
                    ? styles.alertError
                    : feedback.kind === 'warn'
                    ? styles.alertWarn
                    : styles.alertSuccess
                }
              >
                {feedback.text}
              </div>
            )}

            <button type="submit" disabled={isPending} className={styles.submitBtn}>
              {isPending ? 'Syncing Stock Block...' : 'Sync Stock Block by Order ID →'}
            </button>
          </form>
        </section>

        {/* Events Audit & Unmatched Re-linker */}
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <div>
              <h2 className={styles.cardTitle}>Incoming Stock Blocking Feed</h2>
              <p className={styles.cardSub}>
                Auto-matched vehicles update customer files immediately; unmatched Order IDs can be linked here
              </p>
            </div>
          </div>

          {events.length === 0 ? (
            <div className={styles.empty}>
              No stock blocking events received for this branch yet. Send a test event on the left to verify Order ID matching.
            </div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Order ID</th>
                    <th>VIN / Engine</th>
                    <th>Type / Source</th>
                    <th>Status</th>
                    <th>Linked File</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((ev) => {
                    const matchedBooking = ev.booking_id
                      ? bookings.find((b) => b.id === ev.booking_id)
                      : null;
                    const needsLink =
                      ev.match_status === 'unmatched_order_id' || ev.match_status === 'ambiguous_order_id';

                    return (
                      <tr key={ev.id}>
                        <td>
                          <div className={styles.mono}>{ev.order_id}</div>
                          {ev.block_ref && (
                            <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                              Ref: {ev.block_ref}
                            </div>
                          )}
                          <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                            {new Date(ev.created_at).toLocaleString('en-IN', {
                              timeZone: 'Asia/Kolkata',
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </div>
                        </td>

                        <td>
                          <div className={styles.mono} style={{ color: '#1e3a8a' }}>
                            {ev.vin_chassis || '—'}
                          </div>
                          {ev.engine_no && (
                            <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                              Eng: {ev.engine_no}
                            </div>
                          )}
                        </td>

                        <td>
                          <div style={{ fontWeight: 600, textTransform: 'capitalize' }}>{ev.event_type}</div>
                          <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                            {ev.blocked_by_external || 'Stock Blocking App'}
                          </div>
                        </td>

                        <td>
                          <span
                            className={`${styles.badge} ${
                              ev.match_status === 'matched'
                                ? styles.badgeGreen
                                : ev.match_status === 'released'
                                ? styles.badgeGray
                                : ev.match_status === 'ambiguous_order_id'
                                ? styles.badgeRed
                                : styles.badgeAmber
                            }`}
                          >
                            {ev.match_status === 'matched'
                              ? 'Matched'
                              : ev.match_status === 'unmatched_order_id'
                              ? 'Unmatched Order ID'
                              : ev.match_status === 'ambiguous_order_id'
                              ? 'Duplicate Order ID'
                              : 'Released'}
                          </span>
                        </td>

                        <td>
                          {ev.match_status === 'matched' && ev.booking_id ? (
                            <div>
                              <Link
                                href={`/sales-manager/${ev.booking_id}${asQueryQuestion}`}
                                style={{ fontWeight: 650, color: '#047857', textDecoration: 'none' }}
                              >
                                {matchedBooking?.customerName || 'Open File'} →
                              </Link>
                              {matchedBooking && (
                                <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                                  {matchedBooking.model || 'Vehicle'} · {matchedBooking.state.toUpperCase()}
                                </div>
                              )}
                            </div>
                          ) : needsLink ? (
                            <div className={styles.relinkBox}>
                              <select
                                className={styles.relinkSelect}
                                value={relinkSelections[ev.id] || ''}
                                onChange={(e) =>
                                  setRelinkSelections((prev) => ({ ...prev, [ev.id]: e.target.value }))
                                }
                              >
                                <option value="">Select booking to link...</option>
                                {bookings.map((b) => (
                                  <option key={b.id} value={b.id}>
                                    {b.bookingNumber || b.id.slice(0, 8)} · {b.customerName}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={isPending || !relinkSelections[ev.id]}
                                onClick={() => handleRelink(ev.id)}
                                className={styles.relinkBtn}
                              >
                                Link
                              </button>
                            </div>
                          ) : (
                            <span style={{ color: 'var(--muted)', fontSize: '12px' }}>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
