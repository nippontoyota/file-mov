'use client';

import { useState, useMemo } from 'react';
import { InHouseSelect } from './in-house-select';
import {
  TOP_DISCOUNT_TYPES,
  EXTRA_DISCOUNT_TYPES,
  ALL_DISCOUNT_TYPES,
  normalizeDiscountItems,
  serializeDiscountItems,
  sumDiscountItems,
  type DiscountCatalogEntry,
  type DiscountLineItem,
} from '@/modules/bookings/discounts';
import styles from './discount-breakdown-box.module.css';

function toPositiveRounded(raw: string): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100) / 100;
}

export function DiscountBreakdownBox({
  value,
  defaultValue,
  legacyTotal,
  onChange,
  editable = true,
  compact = false,
  title = 'Discount Box (Scheme Breakdown)',
  itemsInputName,
  totalInputName,
  topCatalog,
  extraCatalog,
  thresholdHints,
}: {
  value?: DiscountLineItem[];
  defaultValue?: unknown;
  legacyTotal?: unknown;
  onChange?: (items: DiscountLineItem[], total: number) => void;
  editable?: boolean;
  compact?: boolean;
  title?: string;
  itemsInputName?: string;
  totalInputName?: string;
  topCatalog?: readonly DiscountCatalogEntry[];
  extraCatalog?: readonly DiscountCatalogEntry[];
  thresholdHints?: { soLimit?: number; tlLimit?: number; matrixLabel?: string } | null;
}) {
  const [internalItems, setInternalItems] = useState<DiscountLineItem[]>(() =>
    normalizeDiscountItems(value ?? defaultValue, legacyTotal),
  );

  const activeItems = value !== undefined ? value : internalItems;

  const effectiveTopTypes = useMemo(
    () => (topCatalog && topCatalog.length > 0 ? topCatalog : TOP_DISCOUNT_TYPES),
    [topCatalog],
  );
  const effectiveExtraTypes = useMemo(
    () => (extraCatalog && extraCatalog.length > 0 ? extraCatalog : EXTRA_DISCOUNT_TYPES),
    [extraCatalog],
  );
  const allActiveCatalog = useMemo(
    () => [...effectiveTopTypes, ...effectiveExtraTypes, ...ALL_DISCOUNT_TYPES],
    [effectiveTopTypes, effectiveExtraTypes],
  );

  const [showAddPicker, setShowAddPicker] = useState(false);
  const [pendingExtraKey, setPendingExtraKey] = useState<string>(effectiveExtraTypes[0]?.key || '');
  const [pendingExtraAmt, setPendingExtraAmt] = useState<string>('');

  const topKeys = useMemo(() => new Set(effectiveTopTypes.map((t) => t.key)), [effectiveTopTypes]);

  const itemMap = useMemo(() => {
    const map = new Map<string, DiscountLineItem>();
    for (const item of activeItems) {
      map.set(item.key, item);
    }
    return map;
  }, [activeItems]);

  const extraItems = useMemo(
    () => activeItems.filter((item) => !topKeys.has(item.key)),
    [activeItems, topKeys],
  );

  const availableExtraTypes = useMemo(
    () => effectiveExtraTypes.filter((t) => !itemMap.has(t.key)),
    [effectiveExtraTypes, itemMap],
  );

  const catalogByKey = useMemo(() => {
    const map = new Map<string, DiscountCatalogEntry>();
    for (const c of allActiveCatalog) {
      if (!map.has(c.key)) map.set(c.key, c);
    }
    return map;
  }, [allActiveCatalog]);

  const totalDiscount = useMemo(() => sumDiscountItems(activeItems), [activeItems]);

  function commitItems(next: DiscountLineItem[]) {
    if (value === undefined) {
      setInternalItems(next);
    }
    onChange?.(next, sumDiscountItems(next));
  }

  function handleAmountChange(key: string, label: string, rawVal: string) {
    const amount = toPositiveRounded(rawVal);
    const exists = activeItems.some((item) => item.key === key);
    let next: DiscountLineItem[];
    if (amount <= 0 && topKeys.has(key)) {
      next = activeItems.filter((item) => item.key !== key);
    } else if (exists) {
      next = activeItems.map((item) => (item.key === key ? { ...item, label, amount } : item));
    } else if (amount > 0) {
      next = [...activeItems, { key, label, amount }];
    } else {
      next = activeItems;
    }
    commitItems(next);
  }

  function handleRemoveExtra(key: string) {
    commitItems(activeItems.filter((item) => item.key !== key));
  }

  function handleOpenAddPicker() {
    const firstAvail = availableExtraTypes[0]?.key || '';
    setPendingExtraKey(firstAvail);
    setPendingExtraAmt('');
    setShowAddPicker(true);
  }

  function handleConfirmAddExtra() {
    const targetKey = pendingExtraKey || availableExtraTypes[0]?.key;
    if (!targetKey) return;
    const entry = catalogByKey.get(targetKey);
    if (!entry) return;
    const amount = toPositiveRounded(pendingExtraAmt);
    const next = [
      ...activeItems.filter((item) => item.key !== entry.key),
      { key: entry.key, label: entry.label, amount: amount > 0 ? amount : 0 },
    ];
    if (value === undefined) {
      setInternalItems(next);
    }
    onChange?.(next, sumDiscountItems(next));
    setShowAddPicker(false);
    setPendingExtraAmt('');
  }

  // Keep rows whose input is currently being typed (>0 or already in extraItems if just added)
  const displayedExtraItems = extraItems;

  return (
    <div className={`${styles.boxWrap} ${compact ? styles.boxWrapCompact : ''}`}>
      {itemsInputName && (
        <input
          type="hidden"
          name={itemsInputName}
          value={serializeDiscountItems(activeItems)}
        />
      )}
      {totalInputName && (
        <input
          type="hidden"
          name={totalInputName}
          value={totalDiscount > 0 ? String(totalDiscount) : ''}
        />
      )}

      <div className={styles.boxHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span className={styles.boxTitle}>{title}</span>
          {thresholdHints && (Number(thresholdHints.soLimit) > 0 || Number(thresholdHints.tlLimit) > 0) && (
            <span className={styles.thresholdHintPill}>
              {thresholdHints.matrixLabel ? `${thresholdHints.matrixLabel}: ` : ''}
              SO ≤ ₹{Math.round(thresholdHints.soLimit || 0).toLocaleString('en-IN')} · TL ≤ ₹{Math.round(thresholdHints.tlLimit || 0).toLocaleString('en-IN')}
            </span>
          )}
        </div>
        <span className={styles.totalPill}>
          Total Discount: Rs. {Math.round(totalDiscount).toLocaleString('en-IN')}
        </span>
      </div>

      {/* Configured SM top slots + selected additional schemes in one uniform numbered grid */}
      <div className={styles.topGrid}>
        {effectiveTopTypes.map((entry, idx) => {
          const current = itemMap.get(entry.key)?.amount || 0;
          const slNo = idx + 1;
          const exceedsCap = Boolean(entry.maxAmount && current > entry.maxAmount);
          return (
            <div key={entry.key} className={styles.fieldItem}>
              <div className={styles.itemLabelRow}>
                <span className={styles.itemLabelGroup}>
                  <span className={styles.slNum}>{slNo}.</span>
                  <span className={styles.itemLabel}>{entry.label}</span>
                </span>
                {entry.maxAmount ? (
                  <span className={`${styles.capHint} ${exceedsCap ? styles.capHintWarn : ''}`}>
                    {exceedsCap ? `Over Cap ₹${entry.maxAmount.toLocaleString('en-IN')}` : `Cap ₹${entry.maxAmount.toLocaleString('en-IN')}`}
                  </span>
                ) : null}
              </div>
              <div className={`${styles.amountInputWrap} ${current > 0 ? styles.amountInputWrapActive : ''}`}>
                <span className={styles.currencyPrefix}>Rs.</span>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  aria-label={`${slNo}. ${entry.label} discount amount`}
                  className={styles.amountInput}
                  disabled={!editable}
                  readOnly={!editable}
                  placeholder="0"
                  value={current > 0 ? String(current) : ''}
                  onChange={(e) => handleAmountChange(entry.key, entry.label, e.target.value.replace(/[^\d]/g, ''))}
                />
              </div>
              {(entry.requiresProof || entry.autoApplyAllUnits || entry.description) && (
                <div className={styles.schemeMetaRow}>
                  {entry.requiresProof && (
                    <span className={styles.metaProof}>Proof: {entry.proofLabel || 'Required'}</span>
                  )}
                  {entry.autoApplyAllUnits && (
                    <span className={styles.metaAll}>All Cars</span>
                  )}
                  {entry.description && (
                    <span className={styles.metaDesc} title={entry.description}>{entry.description}</span>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {displayedExtraItems.map((item, idx) => {
          const slNo = effectiveTopTypes.length + idx + 1;
          const meta = catalogByKey.get(item.key);
          const exceedsCap = Boolean(meta?.maxAmount && item.amount > meta.maxAmount);
          return (
            <div key={item.key} className={styles.fieldItem}>
              <div className={styles.itemLabelRow}>
                <span className={styles.itemLabelGroup}>
                  <span className={styles.slNum}>{slNo}.</span>
                  <span className={styles.itemLabel}>{item.label}</span>
                </span>
                {editable && (
                  <button
                    type="button"
                    className={styles.removeInlineBtn}
                    onClick={() => handleRemoveExtra(item.key)}
                    title={`Remove ${item.label}`}
                    aria-label={`Remove ${item.label}`}
                  >
                    Remove ×
                  </button>
                )}
              </div>
              <div className={`${styles.amountInputWrap} ${item.amount > 0 ? styles.amountInputWrapActive : ''}`}>
                <span className={styles.currencyPrefix}>Rs.</span>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  aria-label={`${slNo}. ${item.label} discount amount`}
                  className={styles.amountInput}
                  disabled={!editable}
                  readOnly={!editable}
                  placeholder="0"
                  value={item.amount > 0 ? String(item.amount) : ''}
                  onChange={(e) => handleAmountChange(item.key, item.label, e.target.value.replace(/[^\d]/g, ''))}
                />
              </div>
              {(meta?.maxAmount || meta?.requiresProof || meta?.description) && (
                <div className={styles.schemeMetaRow}>
                  {meta?.maxAmount ? (
                    <span className={`${styles.capHint} ${exceedsCap ? styles.capHintWarn : ''}`}>
                      Cap ₹{meta.maxAmount.toLocaleString('en-IN')}
                    </span>
                  ) : null}
                  {meta?.requiresProof && (
                    <span className={styles.metaProof}>Proof: {meta.proofLabel || 'Required'}</span>
                  )}
                  {meta?.description && (
                    <span className={styles.metaDesc} title={meta.description}>{meta.description}</span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* + Add Discount dropdown bar */}
      {editable && availableExtraTypes.length > 0 && (
        showAddPicker ? (
          <div className={styles.addPickerBar}>
            <InHouseSelect
              name="extra_discount_scheme"
              label="Select Discount Type"
              size="sm"
              compact
              options={availableExtraTypes.map((t) => ({ value: t.key, label: t.label }))}
              value={pendingExtraKey}
              onChange={(val) => setPendingExtraKey(val)}
            />
            <div className={styles.amountInputWrap}>
              <span className={styles.currencyPrefix}>Rs.</span>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                aria-label="Extra discount amount"
                className={styles.amountInput}
                placeholder="Amount"
                value={pendingExtraAmt}
                onChange={(e) => setPendingExtraAmt(e.target.value.replace(/[^\d]/g, ''))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleConfirmAddExtra();
                  }
                }}
              />
            </div>
            <button
              type="button"
              className={styles.confirmAddBtn}
              onClick={handleConfirmAddExtra}
            >
              Add Scheme
            </button>
            <button
              type="button"
              className={styles.cancelAddBtn}
              onClick={() => setShowAddPicker(false)}
            >
              Cancel
            </button>
          </div>
        ) : (
          <div className={styles.addTriggerRow}>
            <button
              type="button"
              className={styles.addBtn}
              onClick={handleOpenAddPicker}
            >
              + Add Discount
            </button>
            {!compact && (
              <span style={{ fontSize: '11px', color: '#64748b' }}>
                Select additional schemes (Loyalty, Corporate, MSS/MSO, Rural, etc.)
              </span>
            )}
          </div>
        )
      )}
    </div>
  );
}

export function DiscountItemsSummary({
  items,
  fallbackTotal,
}: {
  items: unknown;
  fallbackTotal?: unknown;
}) {
  const list = normalizeDiscountItems(items, fallbackTotal);
  if (list.length === 0) {
    return (
      <span style={{ fontSize: '12px', color: '#64748b' }}>
        No discount schemes recorded (Nil)
      </span>
    );
  }
  return (
    <div className={styles.summaryPills}>
      {list.map((item, idx) => (
        <span key={item.key} className={styles.summaryPill}>
          <span className={styles.slNum}>{idx + 1}.</span>
          <span>{item.label}:</span>
          <span className={styles.summaryPillStrong}>
            Rs. {Math.round(item.amount).toLocaleString('en-IN')}
          </span>
        </span>
      ))}
    </div>
  );
}
