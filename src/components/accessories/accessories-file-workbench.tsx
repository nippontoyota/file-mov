'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import {
  recordAccessoriesWork,
  recordAccessoriesBill,
  signAccessoriesMargin,
} from '@/modules/accessories/actions';
import styles from '@/components/bookings/booking.module.css';
import dossier from '@/components/bookings/dossier.module.css';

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
  orderId: string;
  branchName: string;
  modelLine: string;
  allocationRef?: string | null;
  specialRequest?: boolean;
  specialRequestNotes?: string | null;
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
  billDoc?: { id: string } | null;
}

const DEFAULT_ITEMS: AccessoryChecklistItem[] = [
  { name: 'Toyota Genuine 7D Floor Mats', part_no: 'PZ001-0K001', qty: 1, fitted: true },
  { name: 'Contoured Mud Flaps Set', part_no: 'PZ002-0K002', qty: 1, fitted: true },
  { name: 'Chrome Door Visor Set', part_no: 'PZ003-0K003', qty: 1, fitted: true },
];

export function AccessoriesFileWorkbench({
  bookingId,
  revision,
  customerName,
  orderId,
  branchName,
  modelLine,
  allocationRef,
  specialRequest,
  specialRequestNotes,
  asParam,
  canEdit,
  canSignMargin,
  accessories,
  billDoc,
}: AccessoriesFileWorkbenchProps) {
  const initialItems =
    Array.isArray(accessories?.items) && accessories.items.length > 0
      ? (accessories.items as AccessoryChecklistItem[])
      : DEFAULT_ITEMS;

  const [items, setItems] = useState<AccessoryChecklistItem[]>(initialItems);
  const [newName, setNewName] = useState('');
  const [newPartNo, setNewPartNo] = useState('');
  const [opWork] = useState(() => crypto.randomUUID());
  const [opBill] = useState(() => crypto.randomUUID());
  const [opMargin] = useState(() => crypto.randomUUID());

  const asQuery = asParam ? `?as=${asParam}` : '';
  const hasBill = Boolean(accessories?.bill_number);
  const marginSigned = Boolean(accessories?.margin_signed);

  const statusLabel = marginSigned
    ? 'Synced to Accounts & Finance'
    : hasBill
    ? 'Margin Sign-Off Required'
    : accessories?.stock_status === 'partial_stock'
    ? 'Partial Stock Fitted'
    : accessories?.stock_status === 'full_stock'
    ? 'Full Stock Fitted'
    : 'Fitment Pending';

  const statusClass = marginSigned
    ? `${dossier.statusPill} ${dossier.statusPillGreen}`
    : hasBill
    ? `${dossier.statusPill} ${dossier.statusPillBlue}`
    : `${dossier.statusPill} ${dossier.statusPillAmber}`;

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
    <>
      <div className={dossier.headerWrap}>
        <Link href={`/accessories${asQuery}`} className={dossier.backLink}>
          ← Back to Accessories Queue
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

      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {/* 1. Fitment & Stock Checklist */}
        <section className={dossier.summaryCard}>
          <div className={dossier.summaryHead}>
            <h2>1. Fitment &amp; Stock Checklist</h2>
            <span
              className={
                accessories?.stock_status === 'full_stock'
                  ? styles.badgePassed
                  : accessories?.stock_status === 'partial_stock'
                  ? styles.badgePending
                  : styles.badgeRework
              }
            >
              {accessories?.stock_status === 'full_stock'
                ? 'Full Stock'
                : accessories?.stock_status === 'partial_stock'
                ? 'Partial Stock'
                : 'Pending'}
            </span>
          </div>

          <div style={{ border: '1px solid #e5e7eb', borderRadius: '8px', overflow: 'hidden', marginBottom: '14px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ background: '#f8fafc', textAlign: 'left', borderBottom: '1px solid #e5e7eb' }}>
                  <th style={{ padding: '8px 12px', width: '48px' }}>Fit</th>
                  <th style={{ padding: '8px 12px' }}>Accessory Item</th>
                  <th style={{ padding: '8px 12px' }}>Part No.</th>
                  <th style={{ padding: '8px 12px', width: '64px' }}>Qty</th>
                  {canEdit && <th style={{ padding: '8px 12px', width: '76px' }} />}
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => (
                  <tr key={`${item.name}-${idx}`} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '8px 12px' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(item.fitted)}
                        disabled={!canEdit}
                        onChange={() => toggleFitted(idx)}
                        style={{ width: 16, height: 16, minHeight: 16, margin: 0 }}
                        aria-label={`Mark ${item.name} fitted`}
                      />
                    </td>
                    <td style={{ padding: '8px 12px', fontWeight: 600 }}>{item.name}</td>
                    <td style={{ padding: '8px 12px', fontFamily: 'monospace', color: '#475569' }}>
                      {item.part_no || '—'}
                    </td>
                    <td style={{ padding: '8px 12px' }}>{item.qty || 1}</td>
                    {canEdit && (
                      <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                        <button
                          type="button"
                          onClick={() => removeItem(idx)}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#dc2626',
                            fontSize: '12px',
                            fontWeight: 600,
                            padding: '2px 4px',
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
                    <td colSpan={canEdit ? 5 : 4} style={{ padding: '14px', textAlign: 'center', color: '#6b7280' }}>
                      No accessory items added yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {canEdit && (
            <>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}>
                <input
                  type="text"
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  placeholder="Add accessory item (e.g. Seat Covers)"
                  style={{ flex: '2 1 220px', minHeight: 38, padding: '6px 10px', marginTop: 0 }}
                />
                <input
                  type="text"
                  value={newPartNo}
                  onChange={e => setNewPartNo(e.target.value)}
                  placeholder="Part No. (optional)"
                  style={{ flex: '1 1 140px', minHeight: 38, padding: '6px 10px', marginTop: 0 }}
                />
                <button
                  type="button"
                  onClick={addItem}
                  className={styles.secondaryAction}
                  style={{ padding: '8px 14px', minHeight: 38 }}
                >
                  + Add Item
                </button>
              </div>

              <ActionForm action={recordAccessoriesWork} label="Save Fitment & Stock Status">
                <input type="hidden" name="booking" value={bookingId} />
                <input type="hidden" name="operation" value={opWork} />
                <input type="hidden" name="revision" value={revision} />
                <input type="hidden" name="items_json" value={JSON.stringify(items)} />
                <div style={{ maxWidth: '360px', marginBottom: '14px' }}>
                  <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>
                    Stock Availability
                  </div>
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
              </ActionForm>
            </>
          )}
        </section>

        {/* 2. Commercial Accessory Tax Invoice */}
        <section className={dossier.summaryCard}>
          <div className={dossier.summaryHead}>
            <h2>2. Accessory Commercial Bill</h2>
            <span className={hasBill ? styles.badgePassed : styles.badgePending}>
              {hasBill ? `Bill #${accessories?.bill_number}` : 'Unbilled'}
            </span>
          </div>

          {hasBill ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div className={dossier.summaryGrid} style={{ flex: 1 }}>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Bill Number</span>
                  <div className={dossier.kvValue} style={{ fontFamily: 'monospace' }}>{accessories?.bill_number}</div>
                </div>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Bill Date</span>
                  <div className={dossier.kvValue}>{accessories?.bill_date || '—'}</div>
                </div>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Parts / Labour</span>
                  <div className={dossier.kvValue}>
                    Rs. {Number(accessories?.parts_amount || 0).toLocaleString('en-IN')} / Rs.{' '}
                    {Number(accessories?.labour_amount || 0).toLocaleString('en-IN')}
                  </div>
                </div>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Total Billed</span>
                  <div className={dossier.kvValue} style={{ color: '#15803d' }}>
                    Rs. {Number(accessories?.total_bill_amount || 0).toLocaleString('en-IN')}
                  </div>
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
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px', fontSize: '13px' }}>
                <label>
                  Bill Number *
                  <input name="bill_number" type="text" required placeholder="e.g. ACC-INV-2026-10492" />
                </label>
                <label>
                  Bill Date *
                  <input name="bill_date" type="date" required defaultValue={new Date().toISOString().split('T')[0]} />
                </label>
                <label>
                  Parts (Rs.)
                  <input name="parts_amount" type="number" step="1" defaultValue="42000" />
                </label>
                <label>
                  Labour (Rs.)
                  <input name="labour_amount" type="number" step="1" defaultValue="3500" />
                </label>
                <label>
                  Total Billed (Rs.) *
                  <input name="total_amount" type="number" step="1" required defaultValue="45500" />
                </label>
                <label>
                  Dealer Cost (Rs.)
                  <input name="cost_amount" type="number" step="1" defaultValue="36000" />
                </label>
              </div>
              <label style={{ display: 'block', margin: '10px 0 12px', fontSize: '13px' }}>
                Accessory Bill Copy (Optional PDF / JPEG)
                <input name="bill_file" type="file" accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg" />
              </label>
            </ActionForm>
          ) : (
            <p style={{ margin: 0, fontSize: '13px', color: '#6b7280' }}>
              Awaiting Accessories team to record commercial bill.
            </p>
          )}
        </section>

        {/* 3. Profit / Loss & Margin Sign-Off */}
        <section className={dossier.summaryCard}>
          <div className={dossier.summaryHead}>
            <h2>3. Profit / Loss &amp; Margin Sign-Off</h2>
            <span className={marginSigned ? styles.badgePassed : styles.badgePending}>
              {marginSigned ? 'Signed & Synced' : hasBill ? 'Ready for Sign-Off' : 'Awaiting Bill'}
            </span>
          </div>

          <div className={dossier.summaryGrid} style={{ marginBottom: '14px' }}>
            <div className={dossier.kvItem}>
              <span className={dossier.kvLabel}>Dealer Cost</span>
              <div className={dossier.kvValue}>Rs. {Number(accessories?.cost_amount || 0).toLocaleString('en-IN')}</div>
            </div>
            <div className={dossier.kvItem}>
              <span className={dossier.kvLabel}>Billed Amount</span>
              <div className={dossier.kvValue}>Rs. {Number(accessories?.total_bill_amount || 0).toLocaleString('en-IN')}</div>
            </div>
            <div className={dossier.kvItem}>
              <span className={dossier.kvLabel}>Gross Profit</span>
              <div className={dossier.kvValue} style={{ color: '#15803d' }}>
                Rs. {Number(accessories?.profit_loss_amount || 0).toLocaleString('en-IN')}
              </div>
            </div>
            <div className={dossier.kvItem}>
              <span className={dossier.kvLabel}>Margin %</span>
              <div className={dossier.kvValue} style={{ color: '#15803d' }}>
                {accessories?.margin_percentage || 0}%
              </div>
            </div>
          </div>

          {marginSigned ? (
            <div style={{ padding: '12px 14px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', fontSize: '13px', color: '#166534', fontWeight: 600 }}>
              Margin signed off — billed accessories are synced directly to Accounts Final Closure &amp; Finance Month-End.
            </div>
          ) : hasBill && canSignMargin ? (
            <ActionForm action={signAccessoriesMargin} label="Sign Off Profit Margin & Sync to Accounts">
              <input type="hidden" name="booking" value={bookingId} />
              <input type="hidden" name="operation" value={opMargin} />
              <input type="hidden" name="revision" value={revision} />
            </ActionForm>
          ) : (
            <p style={{ margin: 0, fontSize: '13px', color: '#6b7280' }}>
              Record the commercial accessory bill above before signing off on profit margin.
            </p>
          )}
        </section>
      </div>
    </>
  );
}
