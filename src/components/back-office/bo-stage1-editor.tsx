'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { SearchSelect } from '@/components/search-select';
import { DatePickerPopover } from '@/components/ui/date-picker-popover';
import { toast } from '@/components/toast';
import { boFinaliseStage1Action } from '@/modules/back-office/actions';
import { formatHypothecation, parseHypothecation, useBankBranchRegistry } from '@/lib/bank-branch-store';
import {
  DELIVERY_TIME_SLOTS,
  KERALA_RTO_OPTIONS,
  join4AddressLines,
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
  asRole = 'bo',
}: {
  bookingId: string;
  revision: number;
  initialStage1: RegistrationStage1Data;
  isFinalised: boolean;
  finalisedByName?: string | null;
  finalisedAt?: string | null;
  asRole?: string;
}) {
  const router = useRouter();
  const [s1, setS1] = useState<RegistrationStage1Data>({
    ...initialStage1,
    ctdms_invoice_no: initialStage1.ctdms_invoice_no || '',
  });
  const [isEditing, setIsEditing] = useState(!isFinalised);
  const [isPending, startTransition] = useTransition();

  const currentBankBranch = parseHypothecation(s1.hypothecation, s1.hypothecation_bank, s1.hypothecation_branch);
  const { bankOptions, branchOptions, rememberBank, rememberBranch } = useBankBranchRegistry({
    selectedBank: currentBankBranch.bank,
    includeCashOption: true,
  });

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
      if (currentBankBranch.bank) rememberBank(currentBankBranch.bank);
      if (currentBankBranch.branch) rememberBranch(currentBankBranch.bank, currentBankBranch.branch);
      const pLines = [
        s1.perm_addr_1 || '',
        s1.perm_addr_2 || '',
        s1.perm_addr_3 || '',
        s1.perm_addr_4 || '',
      ];
      const permJoined = join4AddressLines(pLines) || s1.permanent_address;
      const tLines = s1.temporary_same_as_permanent
        ? pLines
        : [s1.temp_addr_1 || '', s1.temp_addr_2 || '', s1.temp_addr_3 || '', s1.temp_addr_4 || ''];
      const tempJoined = s1.temporary_same_as_permanent
        ? permJoined
        : join4AddressLines(tLines) || s1.temporary_address;
      const payload: RegistrationStage1Data = {
        ...s1,
        perm_addr_1: pLines[0],
        perm_addr_2: pLines[1],
        perm_addr_3: pLines[2],
        perm_addr_4: pLines[3],
        permanent_address: permJoined,
        temp_addr_1: tLines[0],
        temp_addr_2: tLines[1],
        temp_addr_3: tLines[2],
        temp_addr_4: tLines[3],
        temporary_address: tempJoined,
        temporary_pin: s1.temporary_same_as_permanent ? s1.permanent_pin : s1.temporary_pin,
        hypothecation: formatHypothecation(currentBankBranch.bank, currentBankBranch.branch) || s1.hypothecation,
        hypothecation_bank: currentBankBranch.bank,
        hypothecation_branch: currentBankBranch.branch,
        ctdms_invoice_no: String(s1.ctdms_invoice_no || '').trim().toUpperCase(),
        mobile_fastag: s1.mobile_aadhaar,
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
            Verify registration fields below, enter the <strong>CTDMS Invoice No.</strong>, and click{' '}
            <strong>Finalise &amp; Save Stage 1</strong>.
          </span>
        </div>
      )}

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
              <SearchSelect
                name="bo_rto_name"
                label="RTO Name *"
                disabled={!canEdit}
                allowCustom
                required
                placeholder="Search RTO (e.g. KL-41 Aluva)"
                value={s1.rto_name}
                onChange={(val) => setS1({ ...s1, rto_name: val })}
                options={KERALA_RTO_OPTIONS.map((r) => ({ value: r, label: r }))}
              />
            </div>
          </div>

          <div className={styles.grid2}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontSize: 11.5, fontWeight: 650, color: '#334155' }}>Permanent Address *</span>
                <FieldCopyButton value={s1.permanent_address} label="Permanent Address" />
              </div>
              {([
                ['perm_addr_1', 'Line 1 *', true],
                ['perm_addr_2', 'Line 2 *', true],
                ['perm_addr_3', 'Line 3', false],
                ['perm_addr_4', 'Line 4', false],
              ] as const).map(([key, labelText, req], idx) => (
                <div key={key} className={styles.fieldLabel}>
                  <div className={styles.fieldHeadRow}>
                    <span>{labelText}</span>
                    <FieldCopyButton value={s1[key] || ''} label={`Permanent ${labelText}`} />
                  </div>
                  <input
                    required={req}
                    className={styles.input}
                    disabled={!canEdit}
                    value={s1[key] || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setS1((prev) => {
                        const lines = [
                          prev.perm_addr_1 || '',
                          prev.perm_addr_2 || '',
                          prev.perm_addr_3 || '',
                          prev.perm_addr_4 || '',
                        ];
                        lines[idx] = val;
                        const joined = join4AddressLines(lines);
                        return {
                          ...prev,
                          [key]: val,
                          permanent_address: joined,
                          ...(prev.temporary_same_as_permanent
                            ? {
                                temp_addr_1: lines[0],
                                temp_addr_2: lines[1],
                                temp_addr_3: lines[2],
                                temp_addr_4: lines[3],
                                temporary_address: joined,
                              }
                            : {}),
                        };
                      });
                    }}
                  />
                </div>
              ))}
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
                  onChange={(e) => {
                    const next = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setS1((prev) => ({
                      ...prev,
                      permanent_pin: next,
                      temporary_pin: prev.temporary_same_as_permanent ? next : prev.temporary_pin,
                    }));
                  }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11.5, fontWeight: 650, color: '#334155' }}>Temporary Address</span>
                  <label className={styles.checkboxRow}>
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={s1.temporary_same_as_permanent}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setS1((prev) => ({
                          ...prev,
                          temporary_same_as_permanent: checked,
                          temp_addr_1: checked ? (prev.perm_addr_1 || '') : prev.temp_addr_1,
                          temp_addr_2: checked ? (prev.perm_addr_2 || '') : prev.temp_addr_2,
                          temp_addr_3: checked ? (prev.perm_addr_3 || '') : prev.temp_addr_3,
                          temp_addr_4: checked ? (prev.perm_addr_4 || '') : prev.temp_addr_4,
                          temporary_address: checked ? prev.permanent_address : prev.temporary_address,
                          temporary_pin: checked ? prev.permanent_pin : prev.temporary_pin,
                        }));
                      }}
                    />
                    Same as Permanent
                  </label>
                </div>
                <FieldCopyButton value={effectiveTempAddr} label="Temporary Address" />
              </div>
              {([
                ['temp_addr_1', 'perm_addr_1', 'Line 1', false],
                ['temp_addr_2', 'perm_addr_2', 'Line 2', false],
                ['temp_addr_3', 'perm_addr_3', 'Line 3', false],
                ['temp_addr_4', 'perm_addr_4', 'Line 4', false],
              ] as const).map(([key, permKey, labelText], idx) => {
                const lineVal = s1.temporary_same_as_permanent ? (s1[permKey] || '') : (s1[key] || '');
                return (
                  <div key={key} className={styles.fieldLabel}>
                    <div className={styles.fieldHeadRow}>
                      <span>{labelText}</span>
                      <FieldCopyButton value={lineVal} label={`Temporary ${labelText}`} />
                    </div>
                    <input
                      className={styles.input}
                      aria-label={`Temporary Address ${labelText}`}
                      disabled={!canEdit || s1.temporary_same_as_permanent}
                      value={lineVal}
                      onChange={(e) => {
                        const val = e.target.value;
                        setS1((prev) => {
                          const lines = [
                            prev.temp_addr_1 || '',
                            prev.temp_addr_2 || '',
                            prev.temp_addr_3 || '',
                            prev.temp_addr_4 || '',
                          ];
                          lines[idx] = val;
                          return {
                            ...prev,
                            [key]: val,
                            temporary_address: join4AddressLines(lines),
                          };
                        });
                      }}
                    />
                  </div>
                );
              })}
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
          <h3 className={styles.sectionTitle}>Contact &amp; Statutory IDs</h3>
          <div className={styles.grid2}>
            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Phone Number (Aadhaar &amp; FASTag) *</span>
                <FieldCopyButton value={s1.mobile_aadhaar} label="Phone Number" />
              </div>
              <input
                required
                className={styles.input}
                disabled={!canEdit}
                value={s1.mobile_aadhaar}
                onChange={(e) =>
                  setS1({ ...s1, mobile_aadhaar: e.target.value, mobile_fastag: e.target.value })
                }
              />
            </div>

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
          </div>

          <div className={styles.grid3}>
            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Aadhaar Number</span>
                <FieldCopyButton value={s1.aadhaar_no} label="Aadhaar Number" />
              </div>
              <input
                maxLength={14}
                className={`${styles.input} ${styles.monoInput}`}
                disabled={!canEdit}
                placeholder="e.g. 1234 5678 9012"
                value={s1.aadhaar_no}
                onChange={(e) => setS1({ ...s1, aadhaar_no: e.target.value })}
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

            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Driving Licence No.</span>
                <FieldCopyButton value={s1.driving_licence_no} label="Driving Licence No." />
              </div>
              <input
                className={styles.input}
                disabled={!canEdit}
                value={s1.driving_licence_no}
                onChange={(e) => setS1({ ...s1, driving_licence_no: e.target.value.toUpperCase() })}
              />
            </div>
          </div>
        </div>

        <div className={styles.sectionCard}>
          <h3 className={styles.sectionTitle}>Finance &amp; Nominee Details</h3>
          <div className={styles.grid3}>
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
                <span>Bank / Financier</span>
                <FieldCopyButton value={currentBankBranch.bank} label="Bank" />
              </div>
              <SearchSelect
                name="bo_hypothecation_bank"
                label="Bank / Financier"
                options={bankOptions.map((v) => ({ value: v, label: v }))}
                value={currentBankBranch.bank}
                allowCustom
                disabled={!canEdit}
                placeholder="Select bank or CASH PURCHASE"
                onAddCustom={rememberBank}
                onChange={(nextBank) => {
                  const nextIsCash = nextBank.trim().toUpperCase() === 'CASH PURCHASE';
                  const nextBranch = nextIsCash ? '' : currentBankBranch.branch;
                  setS1({
                    ...s1,
                    hypothecation_bank: nextBank,
                    hypothecation_branch: nextBranch,
                    hypothecation: formatHypothecation(nextBank, nextBranch),
                  });
                }}
              />
            </div>
            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Branch</span>
                <FieldCopyButton value={currentBankBranch.branch} label="Branch" />
              </div>
              <SearchSelect
                name="bo_hypothecation_branch"
                label="Branch"
                options={branchOptions.map((v) => ({ value: v, label: v }))}
                value={currentBankBranch.bank.toUpperCase() === 'CASH PURCHASE' ? '' : currentBankBranch.branch}
                allowCustom
                disabled={!canEdit || currentBankBranch.bank.toUpperCase() === 'CASH PURCHASE'}
                placeholder={
                  currentBankBranch.bank.toUpperCase() === 'CASH PURCHASE'
                    ? 'Not required for Cash'
                    : 'Type branch or pick saved'
                }
                onAddCustom={(newBranch) => rememberBranch(currentBankBranch.bank, newBranch)}
                onChange={(nextBranch) => {
                  setS1({
                    ...s1,
                    hypothecation_bank: currentBankBranch.bank,
                    hypothecation_branch: nextBranch,
                    hypothecation: formatHypothecation(currentBankBranch.bank, nextBranch),
                  });
                }}
              />
            </div>
          </div>

          <div className={styles.grid3}>
            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Nominee Name</span>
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
              </div>
              <input
                className={styles.input}
                disabled={!canEdit}
                value={s1.nominee_relation}
                onChange={(e) => setS1({ ...s1, nominee_relation: e.target.value })}
              />
            </div>
          </div>
        </div>

        <div className={styles.sectionCard}>
          <h3 className={styles.sectionTitle}>Insurance</h3>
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
        </div>

        <div className={styles.vehicleHighlightCard}>
          <h3 className={styles.sectionTitle}>Vehicle Details</h3>
          <div className={styles.grid3}>
            <div className={styles.fieldLabel}>
              <div className={styles.fieldHeadRow}>
                <span>Car Model *</span>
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
        </div>

        <div className={styles.sectionCard}>
          <h3 className={styles.sectionTitle}>Likely Delivery Date &amp; Time (Optional)</h3>
          <div className={styles.grid2}>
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
          </div>
        </div>

        {/* CTDMS Invoice No. — Editable/Mandatory before Finalise */}
        {(!isFinalised || canEdit) && (
          <div className={styles.ctdmsCard}>
            <div className={styles.ctdmsHeader}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <strong style={{ fontSize: 13, color: '#0c4a6e' }}>CTDMS Invoice No. *</strong>
                {!isFinalised && <span className={styles.ctdmsBadge}>Required Before Finalise</span>}
              </div>
            </div>
            <label className={styles.fieldLabel}>
              <input
                required
                aria-label="CTDMS Invoice No."
                className={`${styles.input} ${styles.monoInput}`}
                disabled={!canEdit}
                placeholder="Paste exact CTDMS Invoice No. (e.g. INV-KL07-26-004182)"
                value={s1.ctdms_invoice_no || ''}
                onChange={(e) => setS1({ ...s1, ctdms_invoice_no: e.target.value.toUpperCase() })}
              />
            </label>
          </div>
        )}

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
