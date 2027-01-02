'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { DatePickerPopover } from '@/components/ui/date-picker-popover';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { FrozenPortalShell } from '@/components/workspace/frozen-file-banner';
import { toast } from '@/components/toast';
import { recordPdiInspectionAction, sendPdiToAccountsAction } from '@/modules/pdi/actions';
import { bookingData } from '@/modules/bookings/fields';
import type { RegistrationStage1Data } from '@/modules/bookings/registration';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { Json } from '@/lib/database.types';
import styles from './pdi.module.css';

const PDI_OUTCOME_OPTIONS = [
  { value: 'passed', label: 'Passed (Fit for Delivery)' },
  { value: 'rework', label: 'Rework Required' },
  { value: 'failed', label: 'Failed Inspection' },
] as const;

export function PdiWorkbench({
  booking,
  submission,
  prep,
  delivery = null,
  asParam = 'pdi',
}: {
  booking: {
    id: string;
    revision: number;
    state: string;
    data: Json;
    branches?: { name: string } | null;
  };
  submission?: {
    allocation_ref?: string | null;
    engine_no?: string | null;
    tl_confirmed_delivery_date?: string | null;
    tl_special_request?: boolean | null;
    tl_special_request_notes?: string | null;
    registration_stage1_data?: Json | null;
  } | null;
  prep?: {
    bo_stage1_finalised_at?: string | null;
    bo_stage1_finalised_by_name?: string | null;
    pdi_dispatched_at?: string | null;
    pdi_status?: string | null;
    pdi_inspector_name?: string | null;
    pdi_notes?: string | null;
    pdi_completed_at?: string | null;
    pdi_sent_to_accounts_at?: string | null;
    pdi_sent_to_accounts_by_name?: string | null;
    form20_data?: Partial<Form20Data> | null;
  } | null;
  delivery?: {
    sm_gate_pass_approved_at?: string | null;
    sm_gate_pass_approved_by_name?: string | null;
    sm_gate_pass_no?: string | null;
    gate_pass_no?: string | null;
  } | null;
  asParam?: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [isSendingAccounts, startSendAccountsTransition] = useTransition();
  const data = bookingData(booking.data);
  const s1 = (submission?.registration_stage1_data || null) as Partial<RegistrationStage1Data> | null;
  const f20 = (prep?.form20_data || null) as Partial<Form20Data> | null;

  const customerName = s1?.customer_name || data.customer_name || '';
  const orderId = data.booking_number || booking.id.slice(0, 8);
  const vin = submission?.allocation_ref || f20?.chassis_no || '';
  const engineNo = submission?.engine_no || f20?.engine_no || '';
  const vinEngineDisplay =
    vin && engineNo ? `${vin} · Engine: ${engineNo}` : vin || engineNo || '—';
  const carModel = s1?.model || data.model || '';
  const suffix = s1?.suffix || data.suffix_1 || '';
  const colour = s1?.colour || data.colour_1 || '';
  const initialRawDeliveryDate =
    submission?.tl_confirmed_delivery_date || s1?.delivery_date || data.likely_delivery_date || '';
  const initialDateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(initialRawDeliveryDate.trim());
  const initialDeliveryDate = initialDateMatch ? initialDateMatch[1] : '';

  const initialSavedStatus =
    prep?.pdi_status === 'passed' ||
    prep?.pdi_status === 'rework' ||
    prep?.pdi_status === 'failed'
      ? prep.pdi_status
      : '';

  const initialSaved = Boolean(
    prep?.pdi_completed_at ||
      prep?.pdi_status === 'passed' ||
      prep?.pdi_status === 'rework' ||
      prep?.pdi_status === 'failed',
  );

  const [status, setStatus] = useState<'passed' | 'rework' | 'failed' | ''>(initialSavedStatus);
  const [deliveryDate, setDeliveryDate] = useState(initialDeliveryDate);
  const [inspector, setInspector] = useState(prep?.pdi_inspector_name || '');
  const [notes, setNotes] = useState(prep?.pdi_notes || '');

  const propInspector = prep?.pdi_inspector_name || '';
  const propNotes = prep?.pdi_notes || '';
  const serverPropKey = `${initialSaved}|${initialSavedStatus}|${initialDeliveryDate}|${propInspector}|${propNotes}`;
  const [savedOverride, setSavedOverride] = useState<{
    propKey: string;
    snapshot: {
      hasSaved: boolean;
      status: 'passed' | 'rework' | 'failed' | '';
      deliveryDate: string;
      inspector: string;
      notes: string;
    };
  } | null>(null);

  const savedSnapshot =
    savedOverride && savedOverride.propKey === serverPropKey
      ? savedOverride.snapshot
      : {
          hasSaved: initialSaved,
          status: initialSavedStatus,
          deliveryDate: initialDeliveryDate,
          inspector: propInspector,
          notes: propNotes,
        };

  const isDirty =
    status !== savedSnapshot.status ||
    deliveryDate !== savedSnapshot.deliveryDate ||
    inspector.trim() !== savedSnapshot.inspector.trim() ||
    notes.trim() !== savedSnapshot.notes.trim();

  const isSavedAndClean = savedSnapshot.hasSaved && !isDirty;

  const backHref = asParam ? `/pdi?as=${encodeURIComponent(asParam)}` : '/pdi';

  function handleSavePdi(e: React.FormEvent) {
    e.preventDefault();
    if (isSavedAndClean) return;
    if (!status) {
      toast.error('Select the PDI Inspection Outcome.');
      return;
    }
    if (!inspector.trim()) {
      toast.error('Enter Inspector Name & Stockyard.');
      return;
    }
    startTransition(async () => {
      const trimmedInspector = inspector.trim();
      const trimmedNotes = notes.trim();
      const res = await recordPdiInspectionAction({
        bookingId: booking.id,
        revision: booking.revision,
        status,
        inspector: trimmedInspector,
        notes: trimmedNotes,
        likelyDeliveryDate: deliveryDate,
        asRole: asParam || 'pdi',
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setSavedOverride({
        propKey: serverPropKey,
        snapshot: {
          hasSaved: true,
          status,
          deliveryDate,
          inspector: trimmedInspector,
          notes: trimmedNotes,
        },
      });
      toast.success(res.message || 'PDI inspection saved.');
      router.refresh();
    });
  }

  const effectiveStatus = isSavedAndClean ? savedSnapshot.status : prep?.pdi_status;
  const sentToAccountsAt = prep?.pdi_sent_to_accounts_at || null;
  const canSendToAccounts = prep?.pdi_status === 'passed' && isSavedAndClean && !sentToAccountsAt;

  function handleSendToAccounts() {
    startSendAccountsTransition(async () => {
      const res = await sendPdiToAccountsAction({
        bookingId: booking.id,
        revision: booking.revision,
        asRole: asParam || 'pdi',
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'PDI sent to Accounts for final clearance.');
      router.refresh();
    });
  }

  const pdiStatusLabel =
    sentToAccountsAt
      ? 'Sent to Accounts ✓'
      : effectiveStatus === 'passed'
      ? 'Passed'
      : effectiveStatus === 'rework'
      ? 'Rework Required'
      : effectiveStatus === 'failed'
      ? 'Failed'
      : 'Pending Inspection';

  const statusBadgeClass =
    effectiveStatus === 'passed'
      ? styles.badgePassed
      : effectiveStatus === 'rework' || effectiveStatus === 'failed'
      ? styles.badgeRework
      : styles.badgePending;

  const savedButtonLabel =
    savedSnapshot.status === 'passed'
      ? 'PDI Passed · Saved ✓'
      : savedSnapshot.status === 'rework'
      ? 'Rework Required · Saved ✓'
      : savedSnapshot.status === 'failed'
      ? 'Failed Inspection · Saved ✓'
      : 'PDI Inspection Saved ✓';

  const savedButtonClass =
    savedSnapshot.status === 'passed'
      ? styles.saveBtnSavedPassed
      : savedSnapshot.status === 'rework'
      ? styles.saveBtnSavedRework
      : styles.saveBtnSavedFailed;

  return (
    <div className={styles.pageWrap}>
      <div className={styles.topBar}>
        <Link href={backHref} className={styles.backLink}>
          ← Back to PDI Queue
        </Link>
        <span style={{ fontSize: 12, color: '#64748b' }}>
          {prep?.pdi_dispatched_at
            ? `Dispatched by BO · ${new Date(prep.pdi_dispatched_at).toLocaleDateString('en-IN')}`
            : 'PDI Workspace'}
        </span>
      </div>

      <FrozenPortalShell
        frozen={Boolean(delivery?.sm_gate_pass_approved_at || delivery?.gate_pass_no)}
        bookingId={booking.id}
        passNo={delivery?.sm_gate_pass_no || delivery?.gate_pass_no}
        approvedAt={delivery?.sm_gate_pass_approved_at}
        approvedBy={delivery?.sm_gate_pass_approved_by_name}
        canPreviewGatePass={false}
      >
      <div className={styles.sheetCard}>
        <div className={styles.sheetHeader}>
          <div className={styles.titleGroup}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1>{customerName || 'Customer'}</h1>
              <SpecialRequestBadge
                active={Boolean(submission?.tl_special_request)}
                notes={submission?.tl_special_request_notes}
              />
            </div>
            <div className={styles.metaText}>
              <span>
                Order ID: <strong>{orderId}</strong>
              </span>
            </div>
          </div>
          <span className={`${styles.statusBadge} ${statusBadgeClass}`}>{pdiStatusLabel}</span>
        </div>

        {/* Confirmed by Back Office: High-signal vehicle facts only */}
        <section className={styles.sectionBlock} aria-label="Confirmed Vehicle Summary">
          <div className={styles.sectionHeadingRow}>
            <h2 className={styles.sectionTitle}>Vehicle Details (Confirmed by Back Office)</h2>
            <span className={styles.boTag}>
              {prep?.bo_stage1_finalised_by_name
                ? `Confirmed · ${prep.bo_stage1_finalised_by_name}`
                : 'BO Stage 1 Confirmed'}
            </span>
          </div>

          <div className={styles.factGrid}>
            <div className={styles.factItem}>
              <span className={styles.kvLabel}>Customer Name</span>
              <span className={styles.kvValue}>{customerName || '—'}</span>
            </div>

            <div className={styles.factItem}>
              <span className={styles.kvLabel}>VIN / Chassis &amp; Engine No.</span>
              <span className={`${styles.kvValue} ${styles.monoCode}`}>{vinEngineDisplay}</span>
            </div>

            <div className={styles.factItem}>
              <span className={styles.kvLabel}>Car Model</span>
              <span className={styles.kvValue}>{carModel || '—'}</span>
            </div>

            <div className={styles.factItem}>
              <span className={styles.kvLabel}>Suffix</span>
              <span className={styles.kvValue}>{suffix || '—'}</span>
            </div>

            <div className={styles.factItem}>
              <span className={styles.kvLabel}>Colour</span>
              <span className={styles.kvValue}>{colour || '—'}</span>
            </div>

            <div className={styles.factItem}>
              <span className={styles.kvLabel}>Likely Delivery Date</span>
              <span className={styles.kvValue}>
                {(() => {
                  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((deliveryDate || '').trim());
                  if (!m) return '—';
                  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
                  return dt.toLocaleDateString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  });
                })()}
              </span>
            </div>
          </div>
        </section>

        {/* Inspection Outcome & Editable Delivery Date */}
        <section className={styles.sectionBlock} aria-label="PDI Inspection and Delivery Date">
          <div className={styles.sectionHeadingRow}>
            <h2 className={styles.sectionTitle}>Stockyard Inspection &amp; Delivery Date</h2>
          </div>

          <form onSubmit={handleSavePdi} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className={styles.formGrid2}>
              <div className={styles.fieldLabel}>
                <span>Inspection Outcome *</span>
                <InHouseSelect
                  name="pdi_status"
                  label="Inspection Outcome *"
                  placeholder="Select inspection outcome..."
                  options={[...PDI_OUTCOME_OPTIONS]}
                  value={status}
                  onChange={(val) =>
                    setStatus(
                      val === 'rework'
                        ? 'rework'
                        : val === 'failed'
                        ? 'failed'
                        : val === 'passed'
                        ? 'passed'
                        : '',
                    )
                  }
                  required
                />
              </div>

              <div className={styles.fieldLabel}>
                <span>Likely Delivery Date (Editable)</span>
                <DatePickerPopover
                  value={deliveryDate}
                  onChange={setDeliveryDate}
                />
              </div>

              <label className={styles.fieldLabel}>
                Inspector Name &amp; Stockyard *
                <input
                  required
                  className={styles.input}
                  value={inspector}
                  onChange={(e) => setInspector(e.target.value)}
                  placeholder="Enter inspector name & stockyard"
                />
              </label>

              <label className={styles.fieldLabel}>
                Inspection Notes
                <input
                  className={styles.input}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional inspection remarks"
                />
              </label>
            </div>

            <div className={styles.footerRow}>
              {isSavedAndClean ? (
                <span className={styles.savedHint}>
                  Synced to Back Office · Edit any field above to update
                </span>
              ) : (
                <span />
              )}
              <button
                type="submit"
                disabled={isPending || isSavedAndClean}
                className={
                  isSavedAndClean ? `${styles.saveBtn} ${savedButtonClass}` : styles.saveBtn
                }
              >
                {isPending
                  ? savedSnapshot.hasSaved
                    ? 'Updating PDI...'
                    : 'Saving PDI...'
                  : isSavedAndClean
                  ? savedButtonLabel
                  : savedSnapshot.hasSaved
                  ? 'Update PDI Inspection ✓'
                  : 'Save PDI Inspection ✓'}
              </button>
            </div>
          </form>
        </section>

        {/* Confirm & Send to Accounts for Clearance */}
        <section className={styles.sectionBlock} aria-label="Send PDI Clearance to Accounts">
          <div className={styles.sectionHeadingRow}>
            <h2 className={styles.sectionTitle}>Accounts Clearance Handoff</h2>
            <span
              className={`${styles.statusBadge} ${
                sentToAccountsAt
                  ? styles.badgePassed
                  : canSendToAccounts
                  ? styles.badgePending
                  : styles.badgeRework
              }`}
            >
              {sentToAccountsAt
                ? 'Sent to Accounts ✓'
                : canSendToAccounts
                ? 'Ready to Send'
                : 'Pass PDI First'}
            </span>
          </div>

          {sentToAccountsAt ? (
            <div
              style={{
                padding: '12px 16px',
                borderRadius: 8,
                background: '#ecfdf5',
                border: '1px solid #a7f3d0',
                color: '#065f46',
                fontSize: 13.5,
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <span>PDI confirmed complete and sent to Accounts for final delivery clearance.</span>
              <span style={{ fontSize: 12, fontWeight: 500, color: '#047857' }}>
                {prep?.pdi_sent_to_accounts_by_name ? `${prep.pdi_sent_to_accounts_by_name} · ` : ''}
                {new Date(sentToAccountsAt).toLocaleString('en-IN', {
                  timeZone: 'Asia/Kolkata',
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </span>
            </div>
          ) : (
            <div className={styles.footerRow}>
              <span className={styles.savedHint}>
                {prep?.pdi_status === 'passed' && !isSavedAndClean
                  ? 'Save your updated PDI changes above before confirming and sending to Accounts.'
                  : prep?.pdi_status === 'passed'
                  ? 'Vehicle passed PDI. Confirm completion to send to Accounts for clearance.'
                  : 'Save Inspection Outcome as Passed before sending to Accounts.'}
              </span>
              <button
                type="button"
                disabled={!canSendToAccounts || isSendingAccounts}
                onClick={handleSendToAccounts}
                className={styles.saveBtn}
                style={{ background: canSendToAccounts ? '#0f172a' : undefined }}
              >
                {isSendingAccounts ? 'Sending to Accounts...' : 'Confirm & Send to Accounts →'}
              </button>
            </div>
          )}
        </section>
      </div>
      </FrozenPortalShell>
    </div>
  );
}
