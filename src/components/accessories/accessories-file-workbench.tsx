'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { DatePickerPopover } from '@/components/ui/date-picker-popover';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { FrozenPortalShell } from '@/components/workspace/frozen-file-banner';
import {
  recordAccessoriesWork,
  recordAccessoriesBill,
  signAccessoriesMargin,
  sendAccessoriesToAccountsAction,
} from '@/modules/accessories/actions';
import { formatShortDeliveryDate, normalizeDeliveryYmd } from '@/modules/bookings/delivery-schedule';
import styles from '@/components/pdi/pdi.module.css';

export interface AccessoryChecklistItem {
  name: string;
  part_no?: string;
  qty?: number;
  fitted?: boolean;
}

interface AccessoriesFileWorkbenchProps {
  bookingId: string;
  revision: number;
  customerName: string;
  customerPhone?: string;
  orderId: string;
  carModel: string;
  suffix: string;
  colour: string;
  allocationRef?: string | null;
  engineNo?: string | null;
  specialRequest?: boolean;
  specialRequestNotes?: string | null;
  deliveryDate?: string | null;
  boFinalisedByName?: string | null;
  dispatchedAt?: string | null;
  sentToAccountsAt?: string | null;
  sentToAccountsByName?: string | null;
  asParam?: string;
  canEdit: boolean;
  canSignMargin: boolean;
  accessories: {
    id?: string;
    items?: unknown;
    stock_status?: string | null;
    bill_number?: string | null;
    bill_date?: string | null;
    parts_amount?: number | string | null;
    labour_amount?: number | string | null;
    total_bill_amount?: number | string | null;
    cost_amount?: number | string | null;
    profit_loss_amount?: number | string | null;
    margin_percentage?: number | string | null;
    margin_signed?: boolean | null;
    status?: string | null;
  } | null;
  delivery?: {
    sm_gate_pass_approved_at?: string | null;
    sm_gate_pass_approved_by_name?: string | null;
    sm_gate_pass_no?: string | null;
    gate_pass_no?: string | null;
  } | null;
  billDoc?: { id: string } | null;
}

const DEFAULT_ITEMS: AccessoryChecklistItem[] = [
  { name: 'Toyota Genuine 7D Floor Mats', part_no: 'PZ001-0K001', qty: 1, fitted: true },
  { name: 'Contoured Mud Flaps Set', part_no: 'PZ002-0K002', qty: 1, fitted: true },
  { name: 'Chrome Door Visor Set', part_no: 'PZ003-0K003', qty: 1, fitted: true },
];

function todayYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function AccessoriesFileWorkbench({
  bookingId,
  revision,
  customerName,
  customerPhone,
  orderId,
  carModel,
  suffix,
  colour,
  allocationRef,
  engineNo,
  specialRequest,
  specialRequestNotes,
  deliveryDate,
  boFinalisedByName,
  dispatchedAt,
  sentToAccountsAt,
  sentToAccountsByName,
  asParam,
  canEdit,
  canSignMargin,
  accessories,
  delivery = null,
  billDoc,
}: AccessoriesFileWorkbenchProps) {
  const initialItems =
    Array.isArray(accessories?.items) && accessories.items.length > 0
      ? (accessories.items as AccessoryChecklistItem[])
      : DEFAULT_ITEMS;

  const [items, setItems] = useState<AccessoryChecklistItem[]>(initialItems);
  const [newName, setNewName] = useState('');
  const [newPartNo, setNewPartNo] = useState('');
  const [billDate, setBillDate] = useState<string>(() => accessories?.bill_date || todayYmd());
  const [prevRevision, setPrevRevision] = useState(revision);
  const [opWork, setOpWork] = useState(() => crypto.randomUUID());
  const [opBill, setOpBill] = useState(() => crypto.randomUUID());
  const [opMargin, setOpMargin] = useState(() => crypto.randomUUID());
  const [opSendAccounts, setOpSendAccounts] = useState(() => crypto.randomUUID());
  const [opNoAccessories, setOpNoAccessories] = useState(() => crypto.randomUUID());

  if (revision !== prevRevision) {
    setPrevRevision(revision);
    setOpWork(crypto.randomUUID());
    setOpBill(crypto.randomUUID());
    setOpMargin(crypto.randomUUID());
    setOpSendAccounts(crypto.randomUUID());
    setOpNoAccessories(crypto.randomUUID());
  }

  const asQuery = asParam ? `?as=${encodeURIComponent(asParam)}` : '';
  const hasBill = Boolean(accessories?.bill_number);
  const marginSigned = Boolean(accessories?.margin_signed);
  const isSentToAccounts = Boolean(sentToAccountsAt || accessories?.status === 'forwarded_bo' || accessories?.status === 'completed');
  const deliveryYmd = normalizeDeliveryYmd(deliveryDate);

  const vinEngineDisplay =
    allocationRef && engineNo
      ? `${allocationRef} · Engine: ${engineNo}`
      : allocationRef || engineNo || '—';

  const statusLabel = isSentToAccounts
    ? 'Sent to Accounts ✓'
    : marginSigned
    ? 'Ready for Accounts'
    : hasBill
    ? 'Margin Sign-Off Required'
    : accessories?.stock_status === 'partial_stock'
    ? 'Partial Stock'
    : accessories?.stock_status === 'full_stock'
    ? 'Bill Pending'
    : 'Pending Fitment';

  const statusBadgeClass = isSentToAccounts || marginSigned
    ? styles.badgePassed
    : accessories?.stock_status === 'partial_stock'
    ? styles.badgeRework
    : styles.badgePending;

  function toggleFitted(idx: number) {
    setItems(prev => prev.map((it, i) => (i === idx ? { ...it, fitted: !it.fitted } : it)));
  }

  function removeItem(idx: number) {
    setItems(prev => prev.filter((_, i) => i !== idx));
  }

  function addItem() {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setItems(prev => [
      ...prev,
      { name: trimmed, part_no: newPartNo.trim() || '-', qty: 1, fitted: true },
    ]);
    setNewName('');
    setNewPartNo('');
  }

  return (
    <div className={styles.pageWrap}>
      <div className={styles.topBar}>
        <Link href={`/accessories${asQuery}`} className={styles.backLink}>
          ← Back to Accessories Queue
        </Link>
        <span style={{ fontSize: 12, color: '#64748b' }}>
          {dispatchedAt
            ? `Dispatched by BO · ${new Date(dispatchedAt).toLocaleDateString('en-IN')}`
            : 'Accessories Workspace'}
        </span>
      </div>

      <FrozenPortalShell
        frozen={Boolean(delivery?.sm_gate_pass_approved_at || delivery?.gate_pass_no)}
        bookingId={bookingId}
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
              <SpecialRequestBadge active={specialRequest} notes={specialRequestNotes} />
            </div>
            <div className={styles.metaText}>
              <span>
                Order ID: <strong>{orderId}</strong>
              </span>
            </div>
          </div>
          <span className={`${styles.statusBadge} ${statusBadgeClass}`}>{statusLabel}</span>
        </div>

        {/* Vehicle & Customer Details (Confirmed by Back Office) */}
        <section className={styles.sectionBlock} aria-label="Confirmed Vehicle and Customer Summary">
          <div className={styles.sectionHeadingRow}>
            <h2 className={styles.sectionTitle}>Vehicle &amp; Customer Details (Confirmed by Back Office)</h2>
            <span className={styles.boTag}>
              {boFinalisedByName ? `Confirmed · ${boFinalisedByName}` : 'BO Stage 1 Confirmed'}
            </span>
          </div>

          <div className={styles.factGrid}>
            <div className={styles.factItem}>
              <span className={styles.kvLabel}>Customer Name</span>
              <span className={styles.kvValue}>{customerName || '—'}</span>
            </div>

            <div className={styles.factItem}>
              <span className={styles.kvLabel}>Customer Mobile No.</span>
              <span className={styles.kvValue}>
                {customerPhone ? (
                  <a
                    href={`tel:${customerPhone.replace(/\s+/g, '')}`}
                    style={{ color: '#0f172a', textDecoration: 'none', fontVariantNumeric: 'tabular-nums' }}
                  >
                    {customerPhone}
                  </a>
                ) : (
                  '—'
                )}
              </span>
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
              <span className={styles.kvLabel}>Expected Delivery</span>
              <span className={styles.kvValue}>
                {deliveryYmd ? formatShortDeliveryDate(deliveryYmd) : '—'}
              </span>
            </div>
          </div>
        </section>

        {/* 1. Fitment & Stock Checklist */}
        <section className={styles.sectionBlock} aria-label="Fitment and Stock Checklist">
          <div className={styles.sectionHeadingRow}>
            <h2 className={styles.sectionTitle}>1. Fitment &amp; Stock Checklist</h2>
            <span
              className={`${styles.statusBadge} ${
                accessories?.stock_status === 'full_stock'
                  ? styles.badgePassed
                  : accessories?.stock_status === 'partial_stock'
                  ? styles.badgeRework
                  : styles.badgePending
              }`}
            >
              {accessories?.stock_status === 'full_stock'
                ? 'Full Stock'
                : accessories?.stock_status === 'partial_stock'
                ? 'Partial Stock'
                : 'Stock Pending'}
            </span>
          </div>

          <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: '#f8fafc', textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                  <th style={{ padding: '9px 12px', width: 44, fontSize: 11, color: '#64748b', textTransform: 'uppercase' }}>Fit</th>
                  <th style={{ padding: '9px 12px', fontSize: 11, color: '#64748b', textTransform: 'uppercase' }}>Accessory Item</th>
                  <th style={{ padding: '9px 12px', fontSize: 11, color: '#64748b', textTransform: 'uppercase' }}>Part No.</th>
                  <th style={{ padding: '9px 12px', width: 56, fontSize: 11, color: '#64748b', textTransform: 'uppercase' }}>Qty</th>
                  {canEdit && <th style={{ padding: '9px 12px', width: 72 }} />}
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => (
                  <tr key={`${item.name}-${idx}`} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '9px 12px' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(item.fitted)}
                        disabled={!canEdit}
                        onChange={() => toggleFitted(idx)}
                        style={{ width: 16, height: 16, minHeight: 16, margin: 0, cursor: canEdit ? 'pointer' : 'default' }}
                        aria-label={`Mark ${item.name} fitted`}
                      />
                    </td>
                    <td style={{ padding: '9px 12px', fontWeight: 600, color: '#0f172a' }}>{item.name}</td>
                    <td style={{ padding: '9px 12px', fontFamily: 'ui-monospace, monospace', color: '#475569', fontSize: 12.5 }}>
                      {item.part_no || '—'}
                    </td>
                    <td style={{ padding: '9px 12px', color: '#0f172a' }}>{item.qty || 1}</td>
                    {canEdit && (
                      <td style={{ padding: '9px 12px', textAlign: 'right' }}>
                        <button
                          type="button"
                          onClick={() => removeItem(idx)}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#dc2626',
                            fontSize: 12,
                            fontWeight: 600,
                            padding: '2px 4px',
                            minHeight: 0,
                            margin: 0,
                            cursor: 'pointer',
                          }}
                        >
                          Remove
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
                {items.length === 0 && (
                  <tr>
                    <td colSpan={canEdit ? 5 : 4} style={{ padding: 14, textAlign: 'center', color: '#64748b' }}>
                      No accessory items added yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {canEdit && (
            <>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  type="text"
                  className={styles.input}
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  placeholder="Add accessory item (e.g. Seat Covers)"
                  style={{ flex: '2 1 220px' }}
                />
                <input
                  type="text"
                  className={styles.input}
                  value={newPartNo}
                  onChange={e => setNewPartNo(e.target.value)}
                  placeholder="Part No. (optional)"
                  style={{ flex: '1 1 140px' }}
                />
                <button
                  type="button"
                  onClick={addItem}
                  className={styles.backLink}
                  style={{ height: 39, padding: '0 14px', minHeight: 39, margin: 0, cursor: 'pointer' }}
                >
                  + Add Item
                </button>
              </div>

              <ActionForm action={recordAccessoriesWork} label="Save Fitment & Stock Status">
                <input type="hidden" name="booking" value={bookingId} />
                <input type="hidden" name="operation" value={opWork} />
                <input type="hidden" name="revision" value={revision} />
                <input type="hidden" name="items_json" value={JSON.stringify(items)} />
                <div className={styles.formGrid2} style={{ marginBottom: 12 }}>
                  <div className={styles.fieldLabel}>
                    <span>Stock Availability</span>
                    <InHouseSelect
                      name="stock_status"
                      label="Stock Availability"
                      compact
                      defaultValue={accessories?.stock_status || 'full_stock'}
                      options={[
                        { value: 'full_stock', label: 'Full Stock (All requested fitted)' },
                        { value: 'partial_stock', label: 'Partial Stock (Available items fitted)' },
                      ]}
                    />
                  </div>
                </div>
              </ActionForm>
            </>
          )}
        </section>

        {/* 2. Commercial Accessory Tax Invoice */}
        <section className={styles.sectionBlock} aria-label="Commercial Accessory Bill">
          <div className={styles.sectionHeadingRow}>
            <h2 className={styles.sectionTitle}>2. Accessory Commercial Bill</h2>
            <span className={`${styles.statusBadge} ${hasBill ? styles.badgePassed : styles.badgePending}`}>
              {hasBill ? `Bill #${accessories?.bill_number}` : 'Unbilled'}
            </span>
          </div>

          {hasBill ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
              <div className={styles.factGrid} style={{ flex: 1 }}>
                <div className={styles.factItem}>
                  <span className={styles.kvLabel}>Bill Number</span>
                  <span className={`${styles.kvValue} ${styles.monoCode}`}>{accessories?.bill_number}</span>
                </div>
                <div className={styles.factItem}>
                  <span className={styles.kvLabel}>Bill Date</span>
                  <span className={styles.kvValue}>{accessories?.bill_date || '—'}</span>
                </div>
                <div className={styles.factItem}>
                  <span className={styles.kvLabel}>Parts / Labour</span>
                  <span className={styles.kvValue}>
                    ₹{Number(accessories?.parts_amount || 0).toLocaleString('en-IN')} / ₹
                    {Number(accessories?.labour_amount || 0).toLocaleString('en-IN')}
                  </span>
                </div>
                <div className={styles.factItem}>
                  <span className={styles.kvLabel}>Total Billed</span>
                  <span className={styles.kvValue} style={{ color: '#047857' }}>
                    ₹{Number(accessories?.total_bill_amount || 0).toLocaleString('en-IN')}
                  </span>
                </div>
              </div>
              {billDoc && (
                <DocumentPreviewModal
                  documentId={billDoc.id}
                  label="View Bill PDF"
                  title={`Accessories Bill — ${accessories?.bill_number}`}
                  subtitle={customerName}
                />
              )}
            </div>
          ) : canEdit ? (
            <ActionForm action={recordAccessoriesBill} label="Record Accessory Commercial Bill">
              <input type="hidden" name="booking" value={bookingId} />
              <input type="hidden" name="operation" value={opBill} />
              <input type="hidden" name="revision" value={revision} />
              <div className={styles.formGrid2} style={{ marginBottom: 14 }}>
                <label className={styles.fieldLabel}>
                  Bill Number *
                  <input
                    className={styles.input}
                    name="bill_number"
                    type="text"
                    required
                    placeholder="e.g. ACC-INV-2026-10492"
                  />
                </label>

                <div className={styles.fieldLabel}>
                  <span>Bill Date *</span>
                  <DatePickerPopover
                    name="bill_date"
                    label="Bill Date *"
                    value={billDate}
                    onChange={setBillDate}
                  />
                </div>

                <label className={styles.fieldLabel}>
                  Parts (Rs.)
                  <input className={styles.input} name="parts_amount" type="number" step="1" defaultValue="42000" />
                </label>

                <label className={styles.fieldLabel}>
                  Labour (Rs.)
                  <input className={styles.input} name="labour_amount" type="number" step="1" defaultValue="3500" />
                </label>

                <label className={styles.fieldLabel}>
                  Total Billed (Rs.) *
                  <input className={styles.input} name="total_amount" type="number" step="1" required defaultValue="45500" />
                </label>

                <label className={styles.fieldLabel}>
                  Dealer Cost (Rs.)
                  <input className={styles.input} name="cost_amount" type="number" step="1" defaultValue="36000" />
                </label>
              </div>

              <label className={styles.fieldLabel} style={{ marginBottom: 14 }}>
                Accessory Bill Copy (Optional PDF / JPEG)
                <input
                  className={styles.input}
                  name="bill_file"
                  type="file"
                  accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg"
                  style={{ padding: '6px 10px' }}
                />
              </label>
            </ActionForm>
          ) : (
            <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
              Awaiting Accessories team to record commercial bill.
            </p>
          )}
        </section>

        {/* 3. Profit / Loss & Margin Sign-Off */}
        <section className={styles.sectionBlock} aria-label="Profit Loss and Margin Sign-Off">
          <div className={styles.sectionHeadingRow}>
            <h2 className={styles.sectionTitle}>3. Profit / Loss &amp; Margin Sign-Off</h2>
            <span className={`${styles.statusBadge} ${marginSigned ? styles.badgePassed : styles.badgePending}`}>
              {marginSigned ? 'Signed & Synced' : hasBill ? 'Ready for Sign-Off' : 'Awaiting Bill'}
            </span>
          </div>

          <div className={styles.factGrid}>
            <div className={styles.factItem}>
              <span className={styles.kvLabel}>Dealer Cost</span>
              <span className={styles.kvValue}>₹{Number(accessories?.cost_amount || 0).toLocaleString('en-IN')}</span>
            </div>
            <div className={styles.factItem}>
              <span className={styles.kvLabel}>Billed Amount</span>
              <span className={styles.kvValue}>₹{Number(accessories?.total_bill_amount || 0).toLocaleString('en-IN')}</span>
            </div>
            <div className={styles.factItem}>
              <span className={styles.kvLabel}>Gross Profit</span>
              <span className={styles.kvValue} style={{ color: '#047857' }}>
                ₹{Number(accessories?.profit_loss_amount || 0).toLocaleString('en-IN')}
              </span>
            </div>
            <div className={styles.factItem}>
              <span className={styles.kvLabel}>Margin %</span>
              <span className={styles.kvValue} style={{ color: '#047857' }}>
                {accessories?.margin_percentage || 0}%
              </span>
            </div>
          </div>

          {marginSigned ? (
            <div
              style={{
                padding: '10px 14px',
                background: '#ecfdf5',
                border: '1px solid #a7f3d0',
                borderRadius: 8,
                fontSize: 13,
                color: '#047857',
                fontWeight: 600,
              }}
            >
              Margin signed off — synced to Accounts &amp; Finance.
            </div>
          ) : hasBill && canSignMargin ? (
            <ActionForm action={signAccessoriesMargin} label="Sign Off Profit Margin & Sync to Accounts">
              <input type="hidden" name="booking" value={bookingId} />
              <input type="hidden" name="operation" value={opMargin} />
              <input type="hidden" name="revision" value={revision} />
            </ActionForm>
          ) : (
            <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
              Record the commercial accessory bill above before signing off on profit margin.
            </p>
          )}
        </section>

        {/* 4. Confirm & Send to Accounts for Final Clearance */}
        <section className={styles.sectionBlock} aria-label="Confirm Accessories and Send to Accounts">
          <div className={styles.sectionHeadingRow}>
            <h2 className={styles.sectionTitle}>4. Confirm &amp; Send to Accounts for Clearance</h2>
            <span
              className={`${styles.statusBadge} ${
                isSentToAccounts ? styles.badgePassed : marginSigned ? styles.badgePending : styles.badgeRework
              }`}
            >
              {isSentToAccounts ? 'Sent to Accounts ✓' : marginSigned ? 'Ready to Send' : 'Complete Margin / NIL'}
            </span>
          </div>

          {isSentToAccounts ? (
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
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
              }}
            >
              <span>Accessories confirmed complete and forwarded to Accounts for final delivery clearance.</span>
              {sentToAccountsAt && (
                <span style={{ fontSize: 12, fontWeight: 500, color: '#047857' }}>
                  {sentToAccountsByName ? `${sentToAccountsByName} · ` : ''}
                  {new Date(sentToAccountsAt).toLocaleString('en-IN', {
                    timeZone: 'Asia/Kolkata',
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </span>
              )}
            </div>
          ) : canEdit ? (
            marginSigned ? (
              <div className={styles.footerRow}>
                <span className={styles.savedHint}>
                  Fitment, bill, and profit margin signed off. Send file to Accounts for delivery clearance.
                </span>
                <ActionForm action={sendAccessoriesToAccountsAction} label="Confirm & Send to Accounts →">
                  <input type="hidden" name="booking" value={bookingId} />
                  <input type="hidden" name="operation" value={opSendAccounts} />
                  <input type="hidden" name="revision" value={revision} />
                  <input type="hidden" name="as_role" value={asParam || 'accessories'} />
                  <input type="hidden" name="no_accessories" value="false" />
                </ActionForm>
              </div>
            ) : !hasBill ? (
              <div className={styles.footerRow}>
                <span className={styles.savedHint}>
                  Complete Section 2 &amp; 3 above, or confirm NIL if the customer took no accessories.
                </span>
                <ActionForm action={sendAccessoriesToAccountsAction} label="No Accessories (NIL) — Send to Accounts →">
                  <input type="hidden" name="booking" value={bookingId} />
                  <input type="hidden" name="operation" value={opNoAccessories} />
                  <input type="hidden" name="revision" value={revision} />
                  <input type="hidden" name="as_role" value={asParam || 'accessories'} />
                  <input type="hidden" name="no_accessories" value="true" />
                </ActionForm>
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
                Sign off the accessory profit margin in Section 3 before sending to Accounts.
              </p>
            )
          ) : (
            <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
              Awaiting Accessories team to confirm and forward to Accounts.
            </p>
          )}
        </section>
      </div>
      </FrozenPortalShell>
    </div>
  );
}
