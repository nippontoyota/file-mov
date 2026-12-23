'use client';

import { useState, type ReactNode } from 'react';
import { bookingFields, type BookingData } from '@/modules/bookings/fields';
import { normalizeDiscountItems } from '@/modules/bookings/discounts';
import styles from './dossier.module.css';

function formatOptionLabel(key: string, value: string): string {
  const field = bookingFields.find(f => f.key === key);
  if (field && 'options' in field && field.options) {
    const match = field.options.find(([optVal]) => optVal === value);
    if (match) return match[1];
  }
  return value;
}

export function BookingSummaryCard({
  data,
  soName,
  branchTeamLabel,
  allocationRef,
  approvedDiscount,
  vehicleActionSlot,
  footerSlot,
}: {
  data: BookingData;
  soName?: string | null;
  branchTeamLabel?: string;
  allocationRef?: string | null;
  approvedDiscount?: string | number | null;
  vehicleActionSlot?: ReactNode;
  footerSlot?: ReactNode;
}) {
  const [showAll, setShowAll] = useState(false);

  const primaryAddress = [data.communication_address, data.pin ? `PIN ${data.pin}` : '']
    .filter(Boolean)
    .join(', ');

  const vehicleSummary = [data.model, data.suffix_1, data.colour_1].filter(Boolean).join(' · ');

  const populatedExtra = bookingFields.filter(f => {
    const v = data[f.key];
    return typeof v === 'string' && v.trim().length > 0;
  });

  const discountText =
    approvedDiscount && Number(approvedDiscount) > 0
      ? `Rs. ${Number(approvedDiscount).toLocaleString('en-IN')} (Approved)`
      : data.requested_discount && Number(data.requested_discount) > 0
      ? `Rs. ${Number(data.requested_discount).toLocaleString('en-IN')} (Requested)`
      : 'None';

  return (
    <section className={styles.summaryCard}>
      <div className={styles.summaryHead}>
        <h2>Booking Summary</h2>
        {populatedExtra.length > 0 && (
          <button
            type="button"
            className={styles.expandBtn}
            onClick={() => setShowAll(prev => !prev)}
          >
            {showAll ? 'Hide all fields' : `All fields (${populatedExtra.length})`}
          </button>
        )}
      </div>

      <div className={styles.summaryGrid}>
        <div className={styles.kvItem}>
          <span className={styles.kvLabel}>Customer</span>
          <div className={styles.kvValue}>{data.customer_name || '—'}</div>
          {primaryAddress && (
            <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>{primaryAddress}</div>
          )}
        </div>

        <div className={styles.kvItem}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span className={styles.kvLabel}>Vehicle &amp; VIN</span>
            {vehicleActionSlot}
          </div>
          <div className={styles.kvValue}>{vehicleSummary || '—'}</div>
          <div style={{ fontSize: '12px', color: allocationRef ? '#1d4ed8' : '#6b7280', fontFamily: allocationRef ? 'monospace' : 'inherit', fontWeight: allocationRef ? 700 : 400, marginTop: '2px' }}>
            {allocationRef ? `VIN: ${allocationRef}` : 'VIN pending allocation'}
          </div>
        </div>

        <div className={styles.kvItem}>
          <span className={styles.kvLabel}>Sales Team &amp; Date</span>
          <div className={styles.kvValue}>{soName || 'Sales Officer'}</div>
          <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>
            {[data.booking_date, data.tl_name ? `TL: ${data.tl_name}` : '', branchTeamLabel].filter(Boolean).join(' · ') || '—'}
          </div>
        </div>

        <div className={styles.kvItem}>
          <span className={styles.kvLabel}>Deal &amp; Registration</span>
          <div className={styles.kvValue}>{discountText}</div>
          {normalizeDiscountItems(data.discount_items).length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '4px' }}>
              {normalizeDiscountItems(data.discount_items).map(item => (
                <span
                  key={item.key}
                  style={{
                    fontSize: '11px',
                    padding: '1px 6px',
                    borderRadius: '4px',
                    background: '#f1f5f9',
                    color: '#334155',
                    border: '1px solid #e2e8f0',
                  }}
                >
                  {item.label}: Rs. {Math.round(item.amount).toLocaleString('en-IN')}
                </span>
              ))}
            </div>
          )}
          <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>
            {[
              data.registration_type ? formatOptionLabel('registration_type', data.registration_type) : '',
              data.gst_billing === 'yes' ? 'GST Billing' : '',
            ]
              .filter(Boolean)
              .join(' · ') || 'Standard registration'}
          </div>
        </div>
      </div>

      {showAll && populatedExtra.length > 0 && (
        <div className={styles.allFieldsGrid}>
          {populatedExtra.map(f => (
            <div key={f.key} className={styles.kvItem}>
              <span className={styles.kvLabel}>{f.label}</span>
              <div className={styles.kvValue}>
                {formatOptionLabel(f.key, data[f.key] || '')}
              </div>
            </div>
          ))}
        </div>
      )}

      {footerSlot}
    </section>
  );
}
