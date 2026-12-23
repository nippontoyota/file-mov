import React from 'react';

interface SpecialRequestBadgeProps {
  active?: boolean | null;
  notes?: string | null;
  variant?: 'pill' | 'banner';
  compact?: boolean;
}

function StarBadgeIcon({ size = 12 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      style={{ flexShrink: 0, color: '#d97706' }}
    >
      <path d="M12 2l2.92 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l7.08-1.01L12 2z" />
    </svg>
  );
}

export function SpecialRequestBadge({
  active,
  notes,
  variant = 'pill',
  compact = false,
}: SpecialRequestBadgeProps) {
  if (!active) return null;
  const cleanNote = (notes || '').trim();

  if (variant === 'banner') {
    return (
      <div
        role="status"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
          padding: '10px 14px',
          borderRadius: '10px',
          border: '1.5px solid #f59e0b',
          background: 'linear-gradient(90deg, #fffbeb 0%, #fff1f2 100%)',
          color: '#7c2d12',
          boxShadow: '0 2px 6px rgba(245, 158, 11, 0.14)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', minWidth: 0 }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '3px 9px',
              borderRadius: '999px',
              background: '#f59e0b',
              color: '#ffffff',
              fontSize: '11px',
              fontWeight: 800,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
              whiteSpace: 'nowrap',
            }}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 2l2.92 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l7.08-1.01L12 2z" />
            </svg>
            Special Request
          </span>
          <span style={{ fontSize: '13px', fontWeight: 650, color: '#7c2d12' }}>
            {cleanNote || 'Flagged for priority handling across all departments'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <span
      title={cleanNote ? `Special Request: ${cleanNote}` : 'Priority Special Request'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        padding: compact ? '2px 7px' : '3px 9px',
        borderRadius: '999px',
        border: '1.5px solid #f59e0b',
        background: 'linear-gradient(135deg, #fffbeb 0%, #ffe4e6 100%)',
        color: '#9a3412',
        fontSize: compact ? '10.5px' : '11px',
        fontWeight: 800,
        letterSpacing: '0.03em',
        textTransform: 'uppercase',
        whiteSpace: 'nowrap',
        boxShadow: '0 1px 2px rgba(245, 158, 11, 0.16)',
      }}
    >
      <StarBadgeIcon size={compact ? 10 : 11} />
      <span>Special Request</span>
    </span>
  );
}
