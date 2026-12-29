'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import styles from '@/app/(workspace)/sales-manager/sales-manager.module.css';

export type TempRegRecencyBucket = 'yesterday' | 'today' | 'earlier';

export interface SmCompletedTempRegistrationItem {
  bookingId: string;
  orderId: string;
  customerName: string;
  soName: string;
  teamName: string;
  model: string;
  suffix: string;
  colour: string;
  vin: string;
  vahanAppNo: string;
  rtoName: string;
  roadTaxReceiptNo: string;
  roadTaxAmount: number;
  roadTaxPaidDate: string;
  completedAt: string;
  completedIstLabel: string;
  bucket: TempRegRecencyBucket;
  roadTaxDocId: string | null;
  tempCertDocId?: string | null;
}

type BucketFilter = 'all' | TempRegRecencyBucket;

const BUCKET_META: Record<TempRegRecencyBucket, { title: string; badge: string; bg: string; fg: string; border: string }> = {
  yesterday: {
    title: 'Yesterday (Evening Updates)',
    badge: 'Yesterday',
    bg: '#ecfdf5',
    fg: '#047857',
    border: '#a7f3d0',
  },
  today: {
    title: 'Today',
    badge: 'Today',
    bg: '#eff6ff',
    fg: '#1d4ed8',
    border: '#bfdbfe',
  },
  earlier: {
    title: 'Earlier Completed',
    badge: 'Earlier',
    bg: '#f8fafc',
    fg: '#475569',
    border: '#cbd5e1',
  },
};

export function SmTempRegistrationsPanel({
  items,
  asParam = '',
}: {
  items: SmCompletedTempRegistrationItem[];
  asParam?: string;
}) {
  const [bucketFilter, setBucketFilter] = useState<BucketFilter>('all');

  const counts = useMemo(
    () => ({
      all: items.length,
      yesterday: items.filter(i => i.bucket === 'yesterday').length,
      today: items.filter(i => i.bucket === 'today').length,
      earlier: items.filter(i => i.bucket === 'earlier').length,
    }),
    [items],
  );

  const visibleItems = useMemo(
    () => (bucketFilter === 'all' ? items : items.filter(i => i.bucket === bucketFilter)),
    [items, bucketFilter],
  );

  const asQuery = asParam ? `?as=${encodeURIComponent(asParam)}` : '';

  return (
    <motion.div
      className={styles.tableCard}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
          padding: '14px 18px',
          borderBottom: '1px solid #e2e8f0',
          background: '#f8fafc',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: '14.5px', color: '#0f172a' }}>
            Completed Temporary Registrations
          </strong>
          <span
            style={{
              fontSize: '11.5px',
              fontWeight: 700,
              padding: '3px 9px',
              borderRadius: '999px',
              background: '#dcfce7',
              color: '#166534',
              border: '1px solid #86efac',
            }}
          >
            Temporary Only · Certificate Uploaded &amp; Tax Verified
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          {(
            [
              { key: 'all', label: 'All', count: counts.all },
              { key: 'yesterday', label: 'Yesterday', count: counts.yesterday },
              { key: 'today', label: 'Today', count: counts.today },
              { key: 'earlier', label: 'Earlier', count: counts.earlier },
            ] as const
          ).map(pill => {
            const active = bucketFilter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setBucketFilter(pill.key)}
                style={{
                  minHeight: '30px',
                  padding: '4px 10px',
                  borderRadius: '999px',
                  border: active ? '1px solid #0f766e' : '1px solid #cbd5e1',
                  background: active ? '#0f766e' : '#ffffff',
                  color: active ? '#ffffff' : '#334155',
                  fontSize: '12px',
                  fontWeight: 650,
                  cursor: 'pointer',
                }}
              >
                {pill.label} ({pill.count})
              </button>
            );
          })}
        </div>
      </div>

      {visibleItems.length === 0 ? (
        <div className={styles.emptyState}>
          <p>No completed temporary registrations for this period yet.</p>
        </div>
      ) : (
        <table className={styles.queueTable}>
          <thead>
            <tr>
              <th style={{ width: '58px' }}>Sl.</th>
              <th>Completed / Window</th>
              <th>Order ID &amp; Customer</th>
              <th>Vehicle &amp; VIN</th>
              <th>VAHAN &amp; Road Tax Ref</th>
              <th>Receipt &amp; File</th>
            </tr>
          </thead>
          <tbody>
            {visibleItems.map((item, idx) => {
              const bMeta = BUCKET_META[item.bucket];
              return (
                <tr key={item.bookingId}>
                  <td className={styles.slCol}>{idx + 1}</td>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: '999px',
                          background: bMeta.bg,
                          color: bMeta.fg,
                          border: `1px solid ${bMeta.border}`,
                        }}
                      >
                        {bMeta.badge}
                      </span>
                      <span style={{ fontSize: '12px', color: '#475569' }}>
                        {item.completedIstLabel}
                      </span>
                    </div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <strong style={{ fontSize: '13.5px', color: '#0f172a' }}>{item.customerName}</strong>
                      <span style={{ fontSize: '12px', color: '#475569' }}>
                        #{item.orderId} · SO: {item.soName}
                      </span>
                    </div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <strong style={{ fontSize: '13px', color: '#0f172a' }}>
                        {item.model}
                        {item.suffix ? ` · ${item.suffix}` : ''}
                      </strong>
                      <span style={{ fontSize: '12px', color: '#475569' }}>
                        {item.colour || '—'}
                        {item.vin ? ` · VIN ${item.vin}` : ''}
                      </span>
                    </div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '12.5px', fontWeight: 700, color: '#047857' }}>
                        Tax #{item.roadTaxReceiptNo || 'Recorded'}
                        {item.roadTaxAmount > 0 ? ` · ₹${Math.round(item.roadTaxAmount).toLocaleString('en-IN')}` : ''}
                      </span>
                      <span style={{ fontSize: '12px', color: '#475569' }}>
                        {item.vahanAppNo ? `VAHAN: ${item.vahanAppNo}` : 'Temp Reg'}
                        {item.rtoName ? ` · ${item.rtoName}` : ''}
                      </span>
                    </div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      {item.tempCertDocId && (
                        <DocumentPreviewModal
                          documentId={item.tempCertDocId}
                          label="Temp Certificate"
                          title="Temporary Registration Certificate"
                          subtitle={`${item.customerName} · ${item.orderId}`}
                        />
                      )}
                      {item.roadTaxDocId && (
                        <DocumentPreviewModal
                          documentId={item.roadTaxDocId}
                          label="Road Tax Slip"
                          title="Kerala e-Treasury Road Tax Receipt"
                          subtitle={`${item.customerName} · #${item.roadTaxReceiptNo}`}
                        />
                      )}
                      <Link
                        href={`/sales-manager/${item.bookingId}${asQuery}`}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          padding: '5px 10px',
                          borderRadius: '6px',
                          background: '#dc2626',
                          color: '#ffffff',
                          fontSize: '12px',
                          fontWeight: 700,
                          textDecoration: 'none',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        Full Workbench →
                      </Link>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </motion.div>
  );
}
