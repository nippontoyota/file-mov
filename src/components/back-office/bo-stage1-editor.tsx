'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { SearchSelect } from '@/components/search-select';
import { DatePickerPopover } from '@/components/ui/date-picker-popover';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { toast } from '@/components/toast';
import { boFinaliseStage1Action } from '@/modules/back-office/actions';
import {
  DELIVERY_TIME_SLOTS,
  KERALA_RTO_OPTIONS,
  type RegistrationStage1Data,
} from '@/modules/bookings/registration';
import {
  defaultColourChoices,
  defaultSuffixChoices,
  modelColours,
  modelSuffixes,
  toyotaModels,
} from '@/modules/bookings/options';
import styles from './bo-stage1-editor.module.css';

interface DocRef {
  id: string;
  filename?: string | null;
  version?: number;
}

function FieldCopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  if (!value.trim()) return null;

  return (
    <button
      type="button"
      className={`${styles.copyBtn} ${copied ? styles.copyBtnCopied : ''}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
      title={`Copy ${label}`}
      aria-label={`Copy ${label}`}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

export function BoStage1Editor({
  bookingId,
  revision,
  initialStage1,
  isFinalised,
  finalisedByName,
  finalisedAt,
  aadhaarDoc,
  panDoc,
  customerPhotoDoc,
  asRole = 'bo',
}: {
  bookingId: string;
  revision: number;
  initialStage1: RegistrationStage1Data;
  isFinalised: boolean;
  finalisedByName?: string | null;
  finalisedAt?: string | null;
  aadhaarDoc?: DocRef | null;
  panDoc?: DocRef | null;
  customerPhotoDoc?: DocRef | null;
  asRole?: string;
}) {
  const router = useRouter();
  const [s1, setS1] = useState<RegistrationStage1Data>({
    ...initialStage1,
    ctdms_invoice_no: initialStage1.ctdms_invoice_no || '',
  });
  const [isEditing, setIsEditing] = useState(!isFinalised);
  const [isPending, startTransition] = useTransition();

  const suffixOptions = (modelSuffixes[s1.model] || defaultSuffixChoices).map((v) => ({
    value: v,
    label: v,
  }));
  const colourOptions = (modelColours[s1.model] || defaultColourChoices).map((v) => ({
    value: v,
    label: v,
  }));

  function handleSaveFinalise(e: React.FormEvent) {
    e.preventDefault();
    if (!s1.customer_name.trim() || !s1.rto_name.trim() || !s1.permanent_address.trim() || !/^\d{6}$/.test(s1.permanent_pin.trim())) {
      toast.error('Registered Customer Name, RTO, Permanent Address, and 6-digit PIN are required.');
      return;
    }
    if (!s1.mobile_aadhaar.trim() || !s1.pan_no.trim()) {
      toast.error('Customer Mobile (Aadhaar) and PAN Number are required.');
      return;
    }
    if (!String(s1.ctdms_invoice_no || '').trim()) {
      toast.error('Enter the CTDMS Invoice No. before clicking Finalise & Save Stage 1.');
      return;
    }

    startTransition(async () => {
      const payload: RegistrationStage1Data = {
        ...s1,
        ctdms_invoice_no: String(s1.ctdms_invoice_no || '').trim().toUpperCase(),
        temporary_address: s1.temporary_same_as_permanent ? s1.permanent_address : s1.temporary_address,
        temporary_pin: s1.temporary_same_as_permanent ? s1.permanent_pin : s1.temporary_pin,
      };
      const res = await boFinaliseStage1Action({
        bookingId,
        revision,
        payload,
        asRole,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Stage 1 finalised and saved.');
      setIsEditing(false);
      router.refresh();
    });
  }

  const canEdit = isEditing;
  const effectiveTempAddr = s1.temporary_same_as_permanent ? s1.permanent_address : s1.temporary_address;
  const effectiveTempPin = s1.temporary_same_as_permanent ? s1.permanent_pin : s1.temporary_pin;

  return (
    <div className={styles.wrap}>
      {isFinalised ? (
        <div className={styles.finalisedBanner}>
          <div>
            <strong>Stage 1 Finalised</strong>
            {s1.ctdms_invoice_no ? ` · CTDMS Invoice: ${s1.ctdms_invoice_no}` : ''}
            {finalisedByName ? ` · by ${finalisedByName}` : ''}
            {finalisedAt
              ? ` on ${new Date(finalisedAt).toLocaleString('en-IN', {
                  timeZone: 'Asia/Kolkata',
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}`
              : ''}
            {' — PDI, Insurance, and Accessories unlocked.'}
          </div>
          <button
            type="button"
            className={styles.editToggleBtn}
            onClick={() => setIsEditing((v) => !v)}
          >
            {isEditing ? 'Cancel Editing' : 'Edit Stage 1'}
          </button>
        </div>
      ) : (
        <div className={styles.pendingBanner}>
          <span>
            Verify KYC scans and Registration Stage 1 fields (use <strong>Copy</strong> to paste into CTDMS/VAHAN), enter the{' '}
            <strong>CTDMS Invoice No.</strong> below, and click <strong>Finalise &amp; Save Stage 1</strong>.
          </span>
        </div>
      )}

      {/* KYC & Owner Scans for Serious Verification */}
      <div className={styles.kycDocBar}>
        <span className={styles.kycDocLabel}>KYC &amp; Registration Scans</span>
        <div className={styles.kycDocChips}>
          {aadhaarDoc ? (
            <DocumentPreviewModal
              documentId={aadhaarDoc.id}
              label={`Aadhaar${aadhaarDoc.version ? ` (v${aadhaarDoc.version})` : ''}`}
              title="Aadhaar Card"
              subtitle={s1.customer_name || 'Customer'}
            />
          ) : (
            <span className={styles.missingDocBadge}>Aadhaar Missing</span>
          )}
          {panDoc ? (
            <DocumentPreviewModal
              documentId={panDoc.id}
              label={`PAN${panDoc.version ? ` (v${panDoc.version})` : ''}`}
              title="PAN Card"
              subtitle={s1.customer_name || 'Customer'}
            />
          ) : (
            <span className={styles.missingDocBadge}>PAN Missing</span>
          )}
          {customerPhotoDoc ? (
            <DocumentPreviewModal
              documentId={customerPhotoDoc.id}
              label={`Customer Photo${customerPhotoDoc.version ? ` (v${customerPhotoDoc.version})` : ''}`}
              title="Customer Photograph"
              subtitle={s1.customer_name || 'Customer'}
            />
          ) : (
            <span className={styles.missingDocBadge}>Photo Missing</span>
          )}
        </div>
      </div>

      <form onSubmit={handleSaveFinalise} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className={styles.sectionCard}>
          <h3 className={styles.sectionTitle}>Customer &amp; RTO Registration</h3>
          <div className={styles.grid3}>
            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Registered Customer Name *</span>
                <FieldCopyButton value={s1.customer_name} label="Registered Customer Name" />
              </div>
              <input
                required
                className={styles.input}
                disabled={!canEdit}
                value={s1.customer_name}
                onChange={(e) => setS1({ ...s1, customer_name: e.target.value })}
              />
            </div>

            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>S/o - D/o - W/o - Designation</span>
                <FieldCopyButton value={s1.relation_designation} label="Relation or Designation" />
              </div>
              <input
                className={styles.input}
                disabled={!canEdit}
                value={s1.relation_designation}
                onChange={(e) => setS1({ ...s1, relation_designation: e.target.value })}
              />
            </div>

            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>RTO Name *</span>
                <FieldCopyButton value={s1.rto_name} label="RTO Name" />
              </div>
              <InHouseSelect
                name="bo_rto_name"
                label="RTO Name *"
                size="sm"
                disabled={!canEdit}
                value={s1.rto_name}
                onChange={(val) => setS1({ ...s1, rto_name: val })}
                options={KERALA_RTO_OPTIONS.map((r) => ({ value: r, label: r }))}
              />
            </div>
          </div>

          <div className={styles.grid2}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className={styles.fieldLabel}>
                <div className={styles.fieldHeadRow}>
                  <span>Permanent Address *</span>
                  <FieldCopyButton value={s1.permanent_address} label="Permanent Address" />
                </div>
                <textarea
                  required
                  className={styles.textarea}
                  disabled={!canEdit}
                  value={s1.permanent_address}
                  onChange={(e) => setS1({ ...s1, permanent_address: e.target.value })}
                />
              </div>
              <div className={styles.fieldLabel}>
                <div className={styles.fieldHeadRow}>
                  <span>Permanent PIN *</span>
                  <FieldCopyButton value={s1.permanent_pin} label="Permanent PIN" />
                </div>
                <input
                  required
                  maxLength={6}
                  className={styles.input}
                  disabled={!canEdit}
                  value={s1.permanent_pin}
                  onChange={(e) => setS1({ ...s1, permanent_pin: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                />
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 650, color: '#334155' }}>Temporary Address</span>
                  <FieldCopyButton value={effectiveTempAddr} label="Temporary Address" />
                </div>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={s1.temporary_same_as_permanent}
                    onChange={(e) => setS1({ ...s1, temporary_same_as_permanent: e.target.checked })}
                  />
                  Same as Permanent
                </label>
              </div>
              <textarea
                className={styles.textarea}
                aria-label="Temporary Address"
                disabled={!canEdit || s1.temporary_same_as_permanent}
                value={effectiveTempAddr}
                onChange={(e) => setS1({ ...s1, temporary_address: e.target.value })}
              />
              <div className={styles.fieldLabel}>
                <div className={styles.fieldHeadRow}>
                  <span>Temporary PIN</span>
                  <FieldCopyButton value={effectiveTempPin} label="Temporary PIN" />
                </div>
                <input
                  maxLength={6}
                  className={styles.input}
                  disabled={!canEdit || s1.temporary_same_as_permanent}
                  value={effectiveTempPin}
                  onChange={(e) => setS1({ ...s1, temporary_pin: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                />
              </div>
            </div>
          </div>
        </div>

        <div className={styles.sectionCard}>
          <h3 className={styles.sectionTitle}>Vehicle, Contact &amp; Statutory IDs</h3>
          <div className={styles.grid3}>
            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Car Model *</span>
                <FieldCopyButton value={s1.model} label="Car Model" />
              </div>
              {canEdit ? (
                <SearchSelect
                  name="bo_model"
                  label="Model"
                  allowCustom
                  value={s1.model}
                  onChange={(val) => setS1({ ...s1, model: val })}
                  options={toyotaModels.map((m) => ({ value: m, label: m }))}
                />
              ) : (
                <input className={styles.input} disabled value={s1.model} />
              )}
            </div>

            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Suffix *</span>
                <FieldCopyButton value={s1.suffix} label="Suffix" />
              </div>
              {canEdit ? (
                <SearchSelect
                  name="bo_suffix"
                  label="Suffix"
                  allowCustom
                  value={s1.suffix}
                  onChange={(val) => setS1({ ...s1, suffix: val })}
                  options={suffixOptions}
                />
              ) : (
                <input className={styles.input} disabled value={s1.suffix} />
              )}
            </div>

            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Colour *</span>
                <FieldCopyButton value={s1.colour} label="Colour" />
              </div>
              {canEdit ? (
                <SearchSelect
                  name="bo_colour"
                  label="Colour"
                  allowCustom
                  value={s1.colour}
                  onChange={(val) => setS1({ ...s1, colour: val })}
                  options={colourOptions}
                />
              ) : (
                <input className={styles.input} disabled value={s1.colour} />
              )}
            </div>
          </div>

          <div className={styles.grid3}>
            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Customer Mobile (Aadhaar) *</span>
                <FieldCopyButton value={s1.mobile_aadhaar} label="Customer Mobile" />
              </div>
              <input
                required
                className={styles.input}
                disabled={!canEdit}
                value={s1.mobile_aadhaar}
                onChange={(e) => setS1({ ...s1, mobile_aadhaar: e.target.value })}
              />
            </div>

            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Mobile (FASTag)</span>
                <FieldCopyButton value={s1.mobile_fastag} label="FASTag Mobile" />
              </div>
              <input
                className={styles.input}
                disabled={!canEdit}
                value={s1.mobile_fastag}
                onChange={(e) => setS1({ ...s1, mobile_fastag: e.target.value })}
              />
            </div>

            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>PAN Number *</span>
                <FieldCopyButton value={s1.pan_no} label="PAN Number" />
              </div>
              <input
                required
                className={`${styles.input} ${styles.monoInput}`}
                disabled={!canEdit}
                value={s1.pan_no}
                onChange={(e) => setS1({ ...s1, pan_no: e.target.value.toUpperCase() })}
              />
            </div>
          </div>

          <div className={styles.grid2}>
            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>E-mail</span>
                <FieldCopyButton value={s1.email} label="Email" />
              </div>
              <input
                type="email"
                className={styles.input}
                disabled={!canEdit}
                value={s1.email}
                onChange={(e) => setS1({ ...s1, email: e.target.value })}
              />
            </div>

            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Driving Licence No.</span>
                <FieldCopyButton value={s1.driving_licence_no} label="Driving Licence No." />
              </div>
              <input
                className={styles.input}
                disabled={!canEdit}
                value={s1.driving_licence_no}
                onChange={(e) => setS1({ ...s1, driving_licence_no: e.target.value })}
              />
            </div>
          </div>
        </div>

        <div className={styles.sectionCard}>
          <h3 className={styles.sectionTitle}>Finance, Insurance &amp; Delivery Schedule</h3>
          <div className={styles.grid2}>
            <div className={styles.fieldLabel}>
              <span>Finance Type</span>
              <div className={styles.pillToggleRow}>
                {([
                  ['dlr_dsa', 'Dlr / DSA'],
                  ['customer', 'Customer / Cash'],
                ] as const).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    disabled={!canEdit}
                    className={`${styles.pillOpt} ${s1.finance_source === val ? styles.pillOptActive : ''}`}
                    onClick={() => setS1({ ...s1, finance_source: val })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Hypothecation (with Branch)</span>
                <FieldCopyButton value={s1.hypothecation} label="Hypothecation" />
              </div>
              <input
                className={styles.input}
                disabled={!canEdit}
                value={s1.hypothecation}
                onChange={(e) => setS1({ ...s1, hypothecation: e.target.value })}
              />
            </div>
          </div>

          <div className={styles.grid3}>
            <div className={styles.fieldLabel}>
              <span>Insurance Provider</span>
              <div className={styles.pillToggleRow}>
                {([
                  ['nippon', 'Nippon'],
                  ['direct', 'Direct'],
                ] as const).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    disabled={!canEdit}
                    className={`${styles.pillOpt} ${s1.insurance_provider === val ? styles.pillOptActive : ''}`}
                    onClick={() => setS1({ ...s1, insurance_provider: val })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.fieldLabel}>
              <span>Usage Category</span>
              <div className={styles.pillToggleRow}>
                {([
                  ['private', 'Private'],
                  ['taxi', 'Taxi'],
                ] as const).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    disabled={!canEdit}
                    className={`${styles.pillOpt} ${s1.insurance_usage === val ? styles.pillOptActive : ''}`}
                    onClick={() => setS1({ ...s1, insurance_usage: val })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.fieldLabel}>
              <span>NCB Status</span>
              <div className={styles.pillToggleRow}>
                {([
                  ['yes', 'NCB Yes'],
                  ['no', 'NCB No'],
                ] as const).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    disabled={!canEdit}
                    className={`${styles.pillOpt} ${s1.insurance_ncb === val ? styles.pillOptActive : ''}`}
                    onClick={() => setS1({ ...s1, insurance_ncb: val })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className={styles.grid3}>
            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Nominee Name</span>
                <FieldCopyButton value={s1.nominee_name} label="Nominee Name" />
              </div>
              <input
                className={styles.input}
                disabled={!canEdit}
                value={s1.nominee_name}
                onChange={(e) => setS1({ ...s1, nominee_name: e.target.value })}
              />
            </div>

            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Nominee Age</span>
                <FieldCopyButton value={s1.nominee_age} label="Nominee Age" />
              </div>
              <input
                className={styles.input}
                disabled={!canEdit}
                value={s1.nominee_age}
                onChange={(e) => setS1({ ...s1, nominee_age: e.target.value })}
              />
            </div>

            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Nominee Relation</span>
                <FieldCopyButton value={s1.nominee_relation} label="Nominee Relation" />
              </div>
              <input
                className={styles.input}
                disabled={!canEdit}
                value={s1.nominee_relation}
                onChange={(e) => setS1({ ...s1, nominee_relation: e.target.value })}
              />
            </div>
          </div>

          <div className={styles.grid3}>
            <div className={styles.fieldLabel}>
              <span>Confirmed Delivery Date</span>
              <DatePickerPopover
                disabled={!canEdit}
                value={s1.delivery_date}
                onChange={(val) => setS1({ ...s1, delivery_date: val })}
              />
            </div>
            <div className={styles.fieldLabel}>
              <span>Delivery Time</span>
              <InHouseSelect
                name="bo_delivery_time"
                label="Delivery Time"
                size="sm"
                disabled={!canEdit}
                value={s1.delivery_time}
                onChange={(val) => setS1({ ...s1, delivery_time: val })}
                options={DELIVERY_TIME_SLOTS.map((t) => ({ value: t, label: t }))}
              />
            </div>
            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Discount Details</span>
                <FieldCopyButton value={s1.discount_details} label="Discount Details" />
              </div>
              <input
                className={styles.input}
                disabled={!canEdit}
                value={s1.discount_details}
                onChange={(e) => setS1({ ...s1, discount_details: e.target.value })}
              />
            </div>
          </div>
        </div>

        {/* CTDMS Invoice No. — Mandatory link entered before Finalise & Save */}
        <div className={styles.ctdmsCard}>
          <div className={styles.ctdmsHeader}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <strong style={{ fontSize: 13, color: '#0c4a6e' }}>CTDMS Invoice Linking</strong>
              <span className={styles.ctdmsBadge}>Required Before Finalise</span>
            </div>
            <FieldCopyButton value={s1.ctdms_invoice_no || ''} label="CTDMS Invoice No." />
          </div>
          <label className={styles.fieldLabel}>
            CTDMS Invoice No. *
            <input
              required
              className={`${styles.input} ${styles.monoInput}`}
              disabled={!canEdit}
              placeholder="Paste exact CTDMS Invoice No. (e.g. INV-KL07-26-004182)"
              value={s1.ctdms_invoice_no || ''}
              onChange={(e) => setS1({ ...s1, ctdms_invoice_no: e.target.value.toUpperCase() })}
            />
          </label>
        </div>

        {canEdit && (
          <div className={styles.footerActions}>
            <span style={{ fontSize: 12, color: '#64748b' }}>
              Links CTDMS Invoice No. and finalises Stage 1 across PDI, Insurance, and Accessories.
            </span>
            <button type="submit" disabled={isPending} className={styles.saveBtn}>
              {isPending
                ? 'Finalising Stage 1...'
                : isFinalised
                ? 'Save Updated Stage 1 ✓'
                : 'Finalise & Save Stage 1 ✓'}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
