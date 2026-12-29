import React from 'react';
import styles from './special-request-badge.module.css';

interface SpecialRequestBadgeProps {
  active?: boolean | null;
  notes?: string | null;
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
  compact = false,
}: SpecialRequestBadgeProps) {
  if (!active) return null;
  const cleanNote = (notes || '').trim();

  return (
    <span
      title={cleanNote ? `Special Request: ${cleanNote}` : 'Special Request'}
      className={`${styles.pill} ${compact ? styles.pillCompact : ''}`}
    >
      <StarBadgeIcon size={compact ? 10 : 11} />
      <span>Special Request</span>
    </span>
  );
}
