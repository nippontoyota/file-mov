'use client';

import { useState, useSyncExternalStore, useTransition } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { toast } from '@/components/toast';
import {
  getMissingRegistrationApprovalFields,
  type RegistrationStage1Data,
  type RegistrationStage2Data,
} from '@/modules/bookings/registration';
import {
  sendRegistrationToSMAction,
  verifyRegistrationTLAction,
} from '@/modules/team-leader/actions';

export interface TlPopupDocRef {
  id: string;
  filename: string;
  version: number;
}

export interface PendingTlRegistrationItem {
  booking_id: string;
  order_id: string;
  customer_name: string;
  so_name: string;
  model: string;
  suffix: string;
  colour: string;
  rto_name: string;
  delivery_date: string;
  delivery_time: string;
  total_a: number;
  discounts_e: number;
  total_payments_d: number;
  sent_at: string;
  tl_verified: boolean;
  tl_comments: string;
  special_request: boolean;
  stage1: RegistrationStage1Data;
  stage2: RegistrationStage2Data;
  aadhaarDoc: TlPopupDocRef | null;
  panDoc: TlPopupDocRef | null;
  customerPhotoDoc: TlPopupDocRef | null;
  dlDoc?: TlPopupDocRef | null;
}

function inr(v: number): string {
  return `₹${Math.round(v || 0).toLocaleString('en-IN')}`;
}

export function TlRegistrationPopup({
  requests,
  asParam = 'tl',
  autoOpen = true,
}: {
  requests: PendingTlRegistrationItem[];
  asParam?: string;
  autoOpen?: boolean;
}) {
  const router = useRouter();
  const isClient = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [isPending, startTransition] = useTransition();
  const [overrides, setOverrides] = useState<Record<string, { tl_verified: boolean; tl_comments: string }>>({});
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [open, setOpen] = useState(autoOpen && requests.length > 0);
  const [expandedId, setExpandedId] = useState<string | null>(requests[0]?.booking_id || null);
  const [commentsById, setCommentsById] = useState<Record<string, string>>({});
  const [busyBookingId, setBusyBookingId] = useState<string | null>(null);

  const items = requests
    .filter((r) => !removedIds.includes(r.booking_id))
    .map((r) => (overrides[r.booking_id] ? { ...r, ...overrides[r.booking_id] } : r));

  if (!items.length) return null;

  const asQuery = asParam ? `?as=${encodeURIComponent(asParam)}` : '';

  function handleVerify(item: PendingTlRegistrationItem) {
    if (isPending) return;
    const comment = (commentsById[item.booking_id] ?? item.tl_comments ?? '').trim();
    setBusyBookingId(item.booking_id);
    startTransition(async () => {
      const res = await verifyRegistrationTLAction({
        bookingId: item.booking_id,
        comments: comment || undefined,
        asRole: asParam || 'tl',
      });
      setBusyBookingId(null);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setOverrides((prev) => ({
        ...prev,
        [item.booking_id]: { tl_verified: true, tl_comments: comment },
      }));
      toast.success(res.message || 'Verified. Send to SM is now unlocked.');
      router.refresh();
    });
  }

  function handleSendToSm(item: PendingTlRegistrationItem) {
    if (isPending) return;
    setBusyBookingId(item.booking_id);
    startTransition(async () => {
      const res = await sendRegistrationToSMAction({
        bookingId: item.booking_id,
        asRole: asParam || 'tl',
      });
      setBusyBookingId(null);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      const nextRemoved = [...removedIds, item.booking_id];
      const remaining = items.filter((row) => row.booking_id !== item.booking_id);
      setRemovedIds(nextRemoved);
      if (remaining.length > 0) {
        setExpandedId(remaining[0].booking_id);
      } else {
        setExpandedId(null);
        setOpen(false);
      }
      toast.success(res.message || 'Verified registration sent to Sales Manager.');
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
          borderRadius: '8px',
          border: '1px solid #0f766e',
          background: '#f0fdfa',
          color: '#0f766e',
          fontSize: '12.5px',
          fontWeight: 700,
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '8px',
        }}
      >
        <span
          style={{
            width: '8px',
            height: '8px',
            borderRadius: '999px',
            background: '#0f766e',
            display: 'inline-block',
          }}
        />
        <span>
          {items.length} Waiting Verification
        </span>
      </button>

      {isClient &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                key="tl-reg-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                role="dialog"
                aria-modal="true"
                aria-label="Registrations Waiting for Team Leader Verification"
                onClick={() => setOpen(false)}
                style={{
                  position: 'fixed',
                  inset: 0,
                  background: 'rgba(15, 23, 42, 0.56)',
                  backdropFilter: 'blur(3px)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '18px',
                  zIndex: 1090,
                }}
              >
                <motion.div
                  key="tl-reg-panel"
                  initial={{ opacity: 0, y: 14, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.98 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    width: '100%',
                    maxWidth: '840px',
                    maxHeight: '88vh',
                    display: 'flex',
                    flexDirection: 'column',
                    background: '#ffffff',
                    borderRadius: '14px',
                    border: '1px solid #cbd5e1',
                    boxShadow: '0 24px 60px rgba(15, 23, 42, 0.28)',
                    overflow: 'hidden',
                  }}
                >
                  {/* Modal Header */}
                  <div
                    style={{
                      padding: '14px 20px',
                      background: '#f8fafc',
                      borderBottom: '1px solid #e2e8f0',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '12px',
                    }}
                  >
                    <div>
                      <div
                        style={{
                          fontSize: '11px',
                          fontWeight: 800,
                          color: '#0f766e',
                          textTransform: 'uppercase',
                          letterSpacing: '0.05em',
                        }}
                      >
                        Team Leader Registration Queue · {items.length} Waiting
                      </div>
                      <h2
                        style={{
                          margin: '2px 0 0',
                          fontSize: '16px',
                          fontWeight: 700,
                          color: '#0f172a',
                        }}
                      >
                        Click an order below to verify details &amp; unlock Send to SM
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      style={{
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        borderRadius: '7px',
                        padding: '6px 12px',
                        fontSize: '12.5px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        color: '#475569',
                      }}
                    >
                      Close
                    </button>
                  </div>

                  {/* Expandable List */}
                  <div
                    style={{
                      padding: '14px 18px',
                      overflowY: 'auto',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                      background: '#f1f5f9',
                    }}
                  >
                    {items.map((item, idx) => {
                      const isExpanded = expandedId === item.booking_id;
                      const isBusy = isPending && busyBookingId === item.booking_id;
                      const missing = getMissingRegistrationApprovalFields({
                        stage1: item.stage1,
                        stage2: item.stage2,
                        hasAadhaar: Boolean(item.aadhaarDoc),
                        hasPan: Boolean(item.panDoc),
                        hasCustomerPhoto: Boolean(item.customerPhotoDoc),
                        hasDrivingLicence: Boolean(item.dlDoc),
                      });

                      return (
                        <motion.div
                          key={item.booking_id}
                          layout="position"
                          style={{
                            background: '#ffffff',
                            border: isExpanded ? '1px solid #0f766e' : '1px solid #e2e8f0',
                            borderRadius: '10px',
                            overflow: 'hidden',
                            boxShadow: isExpanded
                              ? '0 8px 22px rgba(15, 118, 110, 0.1)'
                              : '0 1px 2px rgba(15, 23, 42, 0.04)',
                          }}
                        >
                          {/* Clickable Summary Row */}
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedId((prev) =>
                                prev === item.booking_id ? null : item.booking_id,
                              )
                            }
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              padding: '12px 14px',
                              border: 0,
                              background: isExpanded ? '#f0fdfa' : '#ffffff',
                              cursor: 'pointer',
                              display: 'grid',
                              gridTemplateColumns: '32px minmax(170px, 1.4fr) minmax(170px, 1.4fr) auto',
                              alignItems: 'center',
                              gap: '12px',
                            }}
                          >
                            <span
                              style={{
                                width: '26px',
                                height: '26px',
                                borderRadius: '999px',
                                background: item.tl_verified ? '#dcfce7' : '#e2e8f0',
                                color: item.tl_verified ? '#166534' : '#334155',
                                fontSize: '12px',
                                fontWeight: 700,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              {idx + 1}
                            </span>

                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                <strong style={{ fontSize: '13.5px', color: '#0f172a' }}>
                                  #{item.order_id}
                                </strong>
                                <span style={{ fontSize: '13px', fontWeight: 600, color: '#1e293b' }}>
                                  {item.customer_name}
                                </span>
                                {item.special_request && (
                                  <span
                                    style={{
                                      fontSize: '10px',
                                      fontWeight: 800,
                                      padding: '2px 6px',
                                      borderRadius: '999px',
                                      background: '#eef2ff',
                                      color: '#4338ca',
                                      border: '1px solid #c7d2fe',
                                    }}
                                  >
                                    Special Req
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                                SO: {item.so_name} · RTO: {item.rto_name || '—'}
                              </div>
                            </div>

                            <div>
                              <div style={{ fontSize: '12.5px', fontWeight: 600, color: '#0f172a' }}>
                                {[item.model, item.suffix, item.colour].filter(Boolean).join(' · ') || '—'}
                              </div>
                              <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '2px' }}>
                                Total (A): <strong>{inr(item.total_a)}</strong> · Disc:{' '}
                                <strong>{inr(item.discounts_e)}</strong> · Del:{' '}
                                {item.delivery_date || '—'}
                              </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <span
                                style={{
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  padding: '3px 9px',
                                  borderRadius: '999px',
                                  background: item.tl_verified ? '#dcfce7' : '#fef3c7',
                                  color: item.tl_verified ? '#166534' : '#b45309',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {item.tl_verified ? 'Verified · Send to SM' : 'Waiting Verify'}
                              </span>
                              <motion.span
                                animate={{ rotate: isExpanded ? 180 : 0 }}
                                transition={{ duration: 0.2 }}
                                style={{
                                  fontSize: '12px',
                                  color: '#475569',
                                  display: 'inline-block',
                                }}
                              >
                                ▼
                              </motion.span>
                            </div>
                          </button>

                          {/* Expandable Details + Comment + Verify / Send to SM */}
                          <AnimatePresence initial={false}>
                            {isExpanded && (
                              <motion.div
                                key="expanded-body"
                                initial={{ height: 0, opacity: 0 }}
                                animate={{ height: 'auto', opacity: 1 }}
                                exit={{ height: 0, opacity: 0 }}
                                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                                style={{ overflow: 'hidden', borderTop: '1px solid #e2e8f0' }}
                              >
                                <div
                                  style={{
                                    padding: '14px 16px',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '12px',
                                    background: '#ffffff',
                                  }}
                                >
                                  {/* Row 1: KYC Docs + Customer Identity */}
                                  <div
                                    style={{
                                      display: 'grid',
                                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                                      gap: '12px',
                                      padding: '11px 12px',
                                      background: '#f8fafc',
                                      border: '1px solid #e2e8f0',
                                      borderRadius: '8px',
                                      fontSize: '12px',
                                      lineHeight: 1.5,
                                    }}
                                  >
                                    <div>
                                      <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>
                                        1. Registration &amp; Customer Identity
                                      </div>
                                      <div>
                                        <strong>{item.stage1.customer_name || item.customer_name}</strong>
                                        {item.stage1.relation_designation
                                          ? ` (${item.stage1.relation_designation})`
                                          : ''}
                                      </div>
                                      <div style={{ color: '#475569' }}>
                                        Phone (Aadhaar &amp; FASTag): {item.stage1.mobile_aadhaar || '—'}
                                      </div>
                                      <div style={{ color: '#475569' }}>
                                        Email: {item.stage1.email || '—'} · Aadhaar: <strong>{item.stage1.aadhaar_no || '—'}</strong> · PAN: <strong>{item.stage1.pan_no || '—'}</strong>
                                      </div>
                                      <div style={{ color: '#475569' }}>
                                        Perm Addr: {item.stage1.permanent_address || '—'} ({item.stage1.permanent_pin || '—'})
                                      </div>
                                      <div style={{ color: '#475569' }}>
                                        DL No: {item.stage1.driving_licence_no || '—'} · Nominee: {item.stage1.nominee_name || '—'} ({item.stage1.nominee_relation || '—'}, Age {item.stage1.nominee_age || '—'})
                                      </div>
                                    </div>

                                    <div>
                                      <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>
                                        2. Costs, Discounts &amp; Finance/Insurance
                                      </div>
                                      <div>
                                        Ex-Showroom: <strong>{inr(item.stage2.ex_showroom)}</strong> · TCS:{' '}
                                        <strong>{inr(item.stage2.tcs)}</strong>
                                      </div>
                                      <div style={{ color: '#475569' }}>
                                        Ins: {inr(item.stage2.insurance)} · Road Tax: {inr(item.stage2.road_tax)} · RTO Fees: {inr(item.stage2.rto_fees)} · FASTag: {inr(item.stage2.fastag)}
                                      </div>
                                      <div style={{ color: '#0f172a', marginTop: '2px' }}>
                                        Total (A): <strong>{inr(item.total_a)}</strong> · Verified Paid (D):{' '}
                                        <strong>{inr(item.total_payments_d)}</strong>
                                      </div>
                                      <div style={{ color: '#0f766e', fontWeight: 600 }}>
                                        Discounts (E): {inr(item.discounts_e)} — {item.stage1.discount_details || 'Nil'}
                                      </div>
                                      <div style={{ color: '#475569' }}>
                                        Hypo: {item.stage1.hypothecation || '—'} · Ins: {item.stage1.insurance_provider.toUpperCase()} ({item.stage1.insurance_usage}, NCB: {item.stage1.insurance_ncb.toUpperCase()})
                                      </div>
                                      <div style={{ color: '#475569' }}>
                                        Enquiry: {item.stage2.source_of_enquiry || '—'} · Vehicles: {item.stage2.no_of_vehicle || '—'} · {item.stage2.taxi_pvt || 'Private'}
                                      </div>
                                    </div>
                                  </div>

                                  {/* KYC Quick Previews (Photo → Aadhaar → PAN → DL) */}
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                    <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#475569' }}>
                                      Mandatory KYC:
                                    </span>
                                    {item.customerPhotoDoc ? (
                                      <DocumentPreviewModal documentId={item.customerPhotoDoc.id} label="Customer Photo ✓" title="Customer Photo" />
                                    ) : (
                                      <span style={{ fontSize: '11px', color: '#dc2626', fontWeight: 700 }}>Photo Missing</span>
                                    )}
                                    {item.aadhaarDoc ? (
                                      <DocumentPreviewModal documentId={item.aadhaarDoc.id} label="Aadhaar ✓" title="Aadhaar Card" />
                                    ) : (
                                      <span style={{ fontSize: '11px', color: '#dc2626', fontWeight: 700 }}>Aadhaar Missing</span>
                                    )}
                                    {item.panDoc ? (
                                      <DocumentPreviewModal documentId={item.panDoc.id} label="PAN ✓" title="PAN Card" />
                                    ) : (
                                      <span style={{ fontSize: '11px', color: '#dc2626', fontWeight: 700 }}>PAN Missing</span>
                                    )}
                                    {item.dlDoc ? (
                                      <DocumentPreviewModal documentId={item.dlDoc.id} label="Driving Licence ✓" title="Driving Licence" />
                                    ) : (
                                      <span style={{ fontSize: '11px', color: '#dc2626', fontWeight: 700 }}>DL Missing</span>
                                    )}
                                  </div>

                                  {missing.length > 0 && (
                                    <div
                                      style={{
                                        padding: '8px 10px',
                                        borderRadius: '6px',
                                        background: '#fffbeb',
                                        border: '1px solid #fde68a',
                                        color: '#92400e',
                                        fontSize: '11.5px',
                                      }}
                                    >
                                      <strong>Incomplete fields:</strong> {missing.join(', ')}
                                    </div>
                                  )}

                                  {/* Optional TL Comment + Action Footer */}
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                    <label style={{ fontSize: '11.5px', fontWeight: 600, color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                      <span>TL Verification Comment (Optional)</span>
                                      <textarea
                                        rows={2}
                                        disabled={isBusy}
                                        value={commentsById[item.booking_id] ?? item.tl_comments ?? ''}
                                        onChange={(e) =>
                                          setCommentsById((prev) => ({
                                            ...prev,
                                            [item.booking_id]: e.target.value,
                                          }))
                                        }
                                        placeholder="Optional notes on RTO, costs, discounts, or delivery..."
                                        style={{
                                          width: '100%',
                                          padding: '7px 10px',
                                          fontSize: '12.5px',
                                          borderRadius: '7px',
                                          border: '1px solid #cbd5e1',
                                          resize: 'vertical',
                                          fontFamily: 'inherit',
                                        }}
                                      />
                                    </label>

                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                      <Link
                                        href={`/team-leader/${item.booking_id}${asQuery}#reg-verify`}
                                        onClick={() => setOpen(false)}
                                        style={{
                                          fontSize: '12px',
                                          fontWeight: 600,
                                          color: '#0f766e',
                                          textDecoration: 'none',
                                        }}
                                      >
                                        Open Full File Workbench →
                                      </Link>

                                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                        <button
                                          type="button"
                                          disabled={isBusy || missing.length > 0}
                                          onClick={() => handleVerify(item)}
                                          style={{
                                            border: item.tl_verified ? '1px solid #cbd5e1' : '1px solid #0f766e',
                                            background: item.tl_verified ? '#ffffff' : '#0f766e',
                                            color: item.tl_verified ? '#0f172a' : '#ffffff',
                                            borderRadius: '7px',
                                            padding: '7px 14px',
                                            fontSize: '12.5px',
                                            fontWeight: 700,
                                            cursor: isBusy || missing.length > 0 ? 'not-allowed' : 'pointer',
                                            opacity: isBusy || missing.length > 0 ? 0.55 : 1,
                                          }}
                                        >
                                          {isBusy && !item.tl_verified
                                            ? 'Verifying...'
                                            : item.tl_verified
                                            ? 'Update Comment'
                                            : 'Verify Registration ✓'}
                                        </button>

                                        {item.tl_verified && (
                                          <button
                                            type="button"
                                            disabled={isBusy || missing.length > 0}
                                            onClick={() => handleSendToSm(item)}
                                            style={{
                                              border: '1px solid #15803d',
                                              background: '#15803d',
                                              color: '#ffffff',
                                              borderRadius: '7px',
                                              padding: '7px 14px',
                                              fontSize: '12.5px',
                                              fontWeight: 700,
                                              cursor: isBusy || missing.length > 0 ? 'not-allowed' : 'pointer',
                                              opacity: isBusy || missing.length > 0 ? 0.55 : 1,
                                            }}
                                          >
                                            {isBusy ? 'Sending...' : 'Send to SM →'}
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </motion.div>
                      );
                    })}
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
