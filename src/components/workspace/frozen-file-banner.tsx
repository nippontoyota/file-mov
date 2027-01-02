'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/workspace/icon';

interface FrozenFileBannerProps {
  bookingId: string;
  passNo?: string | null;
  approvedAt?: string | null;
  approvedBy?: string | null;
  asParam?: string;
  canPreviewGatePass?: boolean;
  subtitle?: string;
}

export function FrozenFileBanner({
  bookingId,
  passNo,
  approvedAt,
  approvedBy,
  asParam,
  canPreviewGatePass = true,
  subtitle,
}: FrozenFileBannerProps) {
  const asQuery = asParam ? `?as=${encodeURIComponent(asParam)}` : '';
  const gatePassHref = `/bookings/${bookingId}/print-gate-pass${asQuery}`;
  const formattedAt = approvedAt
    ? new Date(approvedAt).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : null;

  return (
    <div
      role="status"
      style={{
        background: '#f1f5f9',
        border: '1px solid #cbd5e1',
        borderLeft: '4px solid #334155',
        borderRadius: 10,
        padding: '13px 16px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 12,
        flexWrap: 'wrap',
        marginBottom: 14,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 220, flex: 1 }}>
        <span
          style={{
            width: 30,
            height: 30,
            borderRadius: 8,
            background: '#e2e8f0',
            color: '#334155',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            marginTop: 1,
          }}
        >
          <Icon name="lock" style={{ width: 15, height: 15 }} />
        </span>
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 750, color: '#0f172a' }}>
            Gate Pass Issued{passNo ? ` · ${passNo}` : ''} — Portal File Frozen
          </div>
          <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
            {subtitle ||
              `${approvedBy ? `Issued by ${approvedBy}` : 'Issued by Sales Manager'}${
                formattedAt ? ` on ${formattedAt}` : ''
              }. All portal edits are locked${
                canPreviewGatePass ? '; only 1-Page Gate Pass preview & printing are active.' : ' (read-only).'
              }`}
          </div>
        </div>
      </div>

      {canPreviewGatePass && (
        <Link
          href={gatePassHref}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '8px 14px',
            borderRadius: 8,
            fontSize: 12.5,
            fontWeight: 750,
            background: '#0f172a',
            color: '#ffffff',
            textDecoration: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          Preview &amp; Print 1-Page Gate Pass →
        </Link>
      )}
    </div>
  );
}

export function FrozenPortalShell({
  frozen,
  bookingId,
  passNo,
  approvedAt,
  approvedBy,
  asParam,
  canPreviewGatePass = false,
  subtitle,
  children,
}: FrozenFileBannerProps & {
  frozen: boolean;
  children: ReactNode;
}) {
  if (!frozen) return <>{children}</>;
  return (
    <>
      <FrozenFileBanner
        bookingId={bookingId}
        passNo={passNo}
        approvedAt={approvedAt}
        approvedBy={approvedBy}
        asParam={asParam}
        canPreviewGatePass={canPreviewGatePass}
        subtitle={subtitle}
      />
      <fieldset
        disabled
        style={{
          border: 'none',
          margin: 0,
          padding: 0,
          opacity: 0.54,
          filter: 'grayscale(0.48)',
          pointerEvents: 'none',
        }}
      >
        {children}
      </fieldset>
    </>
  );
}
