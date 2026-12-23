'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import {
  issueGatePass,
  recordVehicleDelivery,
  returnFileToAccounts,
} from '@/modules/delivery/actions';
import styles from '@/components/bookings/booking.module.css';
import dossier from '@/components/bookings/dossier.module.css';

interface SecurityFileWorkbenchProps {
  bookingId: string;
  revision: number;
  customerName: string;
  registeredName: string;
  orderId: string;
  branchName: string;
  modelLine: string;
  allocationRef?: string | null;
  specialRequest?: boolean;
  specialRequestNotes?: string | null;
  rtoRegistrationNo?: string | null;
  hsrpStatus?: string | null;
  asParam?: string;
  canSecurityAct: boolean;
  canDeliverAct: boolean;
  delivery: {
    status?: string | null;
    financial_closure_at?: string | null;
    gate_pass_no?: string | null;
    gate_pass_issued_at?: string | null;
    security_officer_name?: string | null;
    odometer_reading?: number | null;
    delivered_at?: string | null;
    recipient_name?: string | null;
    recipient_relationship?: string | null;
    keys_handed_over?: boolean | null;
    delivery_notes?: string | null;
    security_file_returned_at?: string | null;
    archived_at?: string | null;
    archive_location?: string | null;
  } | null;
  gatePassDoc?: { id: string } | null;
  deliveryDoc?: { id: string } | null;
}

export function SecurityFileWorkbench({
  bookingId,
  revision,
  customerName,
  registeredName,
  orderId,
  branchName,
  modelLine,
  allocationRef,
  specialRequest,
  specialRequestNotes,
  rtoRegistrationNo,
  hsrpStatus,
  asParam,
  canSecurityAct,
  canDeliverAct,
  delivery,
  gatePassDoc,
  deliveryDoc,
}: SecurityFileWorkbenchProps) {
  const [opGatePass] = useState(() => crypto.randomUUID());
  const [opDelivery] = useState(() => crypto.randomUUID());
  const [opReturn] = useState(() => crypto.randomUUID());

  const asQuery = asParam ? `?as=${asParam}` : '';
  const isCleared = Boolean(delivery?.financial_closure_at);
  const hasPass = Boolean(delivery?.gate_pass_no);
  const isDelivered = Boolean(delivery?.delivered_at);
  const isReturned = Boolean(delivery?.security_file_returned_at);
  const isArchived = delivery?.status === 'archived';

  const statusLabel = isArchived
    ? 'Archived'
    : isReturned
    ? 'Folder Returned to Accounts'
    : isDelivered
    ? 'Delivered to Customer'
    : hasPass
    ? 'Gate Pass Issued'
    : isCleared
    ? 'Cleared for Gate Release'
    : 'Awaiting Accounts Clearance';

  const statusClass =
    isArchived || isReturned || isDelivered
      ? `${dossier.statusPill} ${dossier.statusPillGreen}`
      : hasPass || isCleared
      ? `${dossier.statusPill} ${dossier.statusPillBlue}`
      : `${dossier.statusPill} ${dossier.statusPillAmber}`;

  return (
    <>
      <div className={dossier.headerWrap}>
        <Link href={`/security${asQuery}`} className={dossier.backLink}>
          ← Back to Security Queue
        </Link>

        <div className={dossier.titleRow}>
          <div className={dossier.titleGroup}>
            <div className={dossier.titleLine}>
              <h1>{customerName}</h1>
              <span className={statusClass}>{statusLabel}</span>
              <SpecialRequestBadge active={specialRequest} notes={specialRequestNotes} />
            </div>
            <div className={dossier.subtitle}>
              <span className={dossier.orderCode}>Order ID: {orderId}</span>
              <span>{branchName}</span>
              {modelLine && <span>· {modelLine}</span>}
              {allocationRef && <span className={dossier.orderCode}>VIN: {allocationRef}</span>}
            </div>
          </div>
        </div>
      </div>

      {/* Vehicle & Clearance Summary (No financial figures) */}
      <section className={dossier.summaryCard}>
        <div className={dossier.summaryGrid}>
          <div className={dossier.kvItem}>
            <span className={dossier.kvLabel}>Vehicle</span>
            <div className={dossier.kvValue}>{modelLine || '—'}</div>
          </div>
          <div className={dossier.kvItem}>
            <span className={dossier.kvLabel}>Chassis / VIN</span>
            <div className={dossier.kvValue} style={{ fontFamily: 'monospace' }}>
              {allocationRef || 'Pending'}
            </div>
          </div>
          <div className={dossier.kvItem}>
            <span className={dossier.kvLabel}>Registration &amp; HSRP</span>
            <div className={dossier.kvValue}>
              {rtoRegistrationNo ? `${rtoRegistrationNo} (${hsrpStatus || 'fitted'})` : 'Temporary / Pending RTO'}
            </div>
          </div>
          <div className={dossier.kvItem}>
            <span className={dossier.kvLabel}>Accounts Release</span>
            <div className={dossier.kvValue} style={{ color: isCleared ? '#15803d' : '#b45309' }}>
              {isCleared
                ? `Cleared ${new Date(delivery!.financial_closure_at!).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}`
                : 'Not cleared yet'}
            </div>
          </div>
        </div>
      </section>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {/* 1. Gate Pass */}
        <section className={dossier.summaryCard}>
          <div className={dossier.summaryHead}>
            <h2>1. Showroom Security Gate Pass</h2>
            <span className={hasPass ? styles.badgePassed : styles.badgePending}>
              {hasPass ? delivery?.gate_pass_no : 'Pass Pending'}
            </span>
          </div>

          {hasPass ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div className={dossier.summaryGrid} style={{ flex: 1 }}>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Gate Pass No.</span>
                  <div className={dossier.kvValue} style={{ fontFamily: 'monospace' }}>{delivery?.gate_pass_no}</div>
                </div>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Issued At</span>
                  <div className={dossier.kvValue}>
                    {delivery?.gate_pass_issued_at
                      ? new Date(delivery.gate_pass_issued_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
                      : '—'}
                  </div>
                </div>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Security Officer</span>
                  <div className={dossier.kvValue}>{delivery?.security_officer_name || 'Main Gate'}</div>
                </div>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Odometer</span>
                  <div className={dossier.kvValue}>{delivery?.odometer_reading || 15} km</div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <Link href={`/bookings/${bookingId}/print-gate-pass`} target="_blank" className={styles.secondaryAction}>
                  Print Gate Pass (QR)
                </Link>
                {gatePassDoc && (
                  <DocumentPreviewModal
                    documentId={gatePassDoc.id}
                    label="View Scan"
                    title={`Gate Pass — ${delivery?.gate_pass_no}`}
                    subtitle={customerName}
                  />
                )}
              </div>
            </div>
          ) : !isCleared ? (
            <p style={{ margin: 0, fontSize: '13px', color: '#b45309' }}>
              Gate pass unlocks once Accounts confirms Final Financial Closure.
            </p>
          ) : canSecurityAct ? (
            <ActionForm action={issueGatePass} label="Issue Security Gate Pass">
              <input type="hidden" name="booking" value={bookingId} />
              <input type="hidden" name="operation" value={opGatePass} />
              <input type="hidden" name="revision" value={revision} />
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', fontSize: '13px' }}>
                <label>
                  Gate Pass Number *
                  <input name="gate_pass_no" type="text" required placeholder="e.g. GP-NT-2026-1049" />
                </label>
                <label>
                  Security Officer *
                  <input name="officer_name" type="text" required defaultValue="Babu K. (Gate Security)" />
                </label>
                <label>
                  Odometer (km)
                  <input name="odometer" type="number" step="1" defaultValue="18" />
                </label>
              </div>
              <label style={{ display: 'block', margin: '10px 0 12px', fontSize: '13px' }}>
                Signed Physical Gate Pass Copy (Optional PDF / JPEG)
                <input name="gate_pass_file" type="file" accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg" />
              </label>
            </ActionForm>
          ) : (
            <p style={{ margin: 0, fontSize: '13px', color: '#6b7280' }}>Awaiting Security Officer to issue gate pass.</p>
          )}
        </section>

        {/* 2. Customer Delivery Handover */}
        <section className={dossier.summaryCard}>
          <div className={dossier.summaryHead}>
            <h2>2. Customer Vehicle Delivery Handover</h2>
            <span className={isDelivered ? styles.badgePassed : styles.badgePending}>
              {isDelivered ? 'Delivered' : 'Awaiting Handover'}
            </span>
          </div>

          {isDelivered ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div className={dossier.summaryGrid} style={{ flex: 1 }}>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Recipient</span>
                  <div className={dossier.kvValue}>
                    {delivery?.recipient_name} ({delivery?.recipient_relationship || 'Self'})
                  </div>
                </div>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Handover Time</span>
                  <div className={dossier.kvValue}>
                    {delivery?.delivered_at
                      ? new Date(delivery.delivered_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
                      : '—'}
                  </div>
                </div>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Keys &amp; Delivery Kit</span>
                  <div className={dossier.kvValue}>
                    {delivery?.keys_handed_over ? 'Handed Over' : 'Pending'}
                  </div>
                </div>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Remarks</span>
                  <div className={dossier.kvValue}>{delivery?.delivery_notes || '—'}</div>
                </div>
              </div>
              {deliveryDoc && (
                <DocumentPreviewModal
                  documentId={deliveryDoc.id}
                  label="View Delivery Ack"
                  title="Delivery Acknowledgment"
                  subtitle={customerName}
                />
              )}
            </div>
          ) : hasPass && canDeliverAct ? (
            <ActionForm action={recordVehicleDelivery} label="Confirm Vehicle Delivery Handover">
              <input type="hidden" name="booking" value={bookingId} />
              <input type="hidden" name="operation" value={opDelivery} />
              <input type="hidden" name="revision" value={revision} />
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', fontSize: '13px', marginBottom: '10px' }}>
                <label>
                  Recipient Name *
                  <input name="recipient_name" type="text" required defaultValue={registeredName || customerName} />
                </label>
                <label>
                  Relationship
                  <select name="relationship" defaultValue="Self">
                    <option value="Self">Self (Registered Owner)</option>
                    <option value="Spouse">Spouse</option>
                    <option value="Family Member">Family Member</option>
                    <option value="Authorized Representative">Authorized Representative</option>
                  </select>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '24px' }}>
                  <input
                    type="checkbox"
                    name="keys_handed_over"
                    defaultChecked
                    style={{ width: 16, height: 16, minHeight: 16, margin: 0 }}
                  />
                  <span>Keys, Manual &amp; FASTag Handed Over</span>
                </label>
              </div>
              <label style={{ fontSize: '13px' }}>
                Handover Notes
                <input name="notes" type="text" defaultValue="Vehicle delivered cleanly; keys, manual, and FASTag verified." />
              </label>
            </ActionForm>
          ) : (
            <p style={{ margin: 0, fontSize: '13px', color: '#6b7280' }}>
              Issue the gate pass above before confirming customer vehicle handover.
            </p>
          )}
        </section>

        {/* 3. Physical Folder Return to Accounts */}
        <section className={dossier.summaryCard}>
          <div className={dossier.summaryHead}>
            <h2>3. Physical Folder Return to Accounts</h2>
            <span className={isArchived || isReturned ? styles.badgePassed : styles.badgePending}>
              {isArchived ? 'Archived' : isReturned ? 'Returned' : 'With Security'}
            </span>
          </div>

          {isArchived ? (
            <p style={{ margin: 0, fontSize: '13px', color: '#166534', fontWeight: 600 }}>
              Physical file audited and archived at {delivery?.archive_location || 'Record Room'}.
            </p>
          ) : isReturned ? (
            <p style={{ margin: 0, fontSize: '13px', color: '#166534', fontWeight: 600 }}>
              Returned to Accounts on{' '}
              {new Date(delivery!.security_file_returned_at!).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} for final archiving.
            </p>
          ) : isDelivered && canSecurityAct ? (
            <ActionForm action={returnFileToAccounts} label="Return Physical File to Accounts">
              <input type="hidden" name="booking" value={bookingId} />
              <input type="hidden" name="operation" value={opReturn} />
              <input type="hidden" name="revision" value={revision} />
            </ActionForm>
          ) : (
            <p style={{ margin: 0, fontSize: '13px', color: '#6b7280' }}>
              Available once vehicle delivery handover is completed.
            </p>
          )}
        </section>
      </div>
    </>
  );
}
