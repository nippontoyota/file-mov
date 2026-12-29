import React from 'react';

export type RegistrationTypeKind = 'permanent' | 'temporary';

export function extractRegistrationType(data: unknown): RegistrationTypeKind | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const raw = String((data as Record<string, unknown>).registration_type || '')
    .trim()
    .toLowerCase();
  if (raw === 'temporary') return 'temporary';
  if (raw === 'permanent') return 'permanent';
  return null;
}

interface RegistrationTypePillProps {
  type?: string | null;
  compact?: boolean;
  showMissing?: boolean;
}

export function RegistrationTypePill({
  type,
  compact = false,
  showMissing = false,
}: RegistrationTypePillProps) {
  const normalized = String(type || '').trim().toLowerCase();
  const isTemporary = normalized === 'temporary';
  const isPermanent = normalized === 'permanent';

  if (!isTemporary && !isPermanent) {
    if (!showMissing) return null;
    return (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: compact ? '4px' : '5px',
          padding: compact ? '2px 7px' : '3px 10px',
          borderRadius: '999px',
          border: '1px solid #fca5a5',
          background: '#fef2f2',
          color: '#991b1b',
          fontSize: compact ? '10.5px' : '11.5px',
          fontWeight: 700,
          letterSpacing: '0.02em',
          lineHeight: 1.3,
          whiteSpace: 'nowrap',
        }}
      >
        Reg Type Missing
      </span>
    );
  }

  const label = isTemporary ? 'Temporary Reg' : 'Permanent Reg';

  return (
    <span
      title={
        isTemporary
          ? 'Temporary Registration — completes after Road Tax payment'
          : 'Permanent Registration — awaits RTO vehicle number plate allocation after Road Tax'
      }
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: compact ? '5px' : '6px',
        padding: compact ? '2px 8px' : '3px 10px',
        borderRadius: '999px',
        border: isTemporary ? '1.5px solid #f59e0b' : '1.5px solid #818cf8',
        background: isTemporary ? '#fef3c7' : '#eef2ff',
        color: isTemporary ? '#92400e' : '#3730a3',
        fontSize: compact ? '10.5px' : '11.5px',
        fontWeight: 750,
        letterSpacing: '0.02em',
        lineHeight: 1.35,
        whiteSpace: 'nowrap',
        boxShadow: isTemporary
          ? '0 1px 2px rgba(245, 158, 11, 0.16)'
          : '0 1px 2px rgba(99, 102, 241, 0.14)',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: compact ? '6px' : '7px',
          height: compact ? '6px' : '7px',
          borderRadius: '999px',
          background: isTemporary ? '#d97706' : '#4f46e5',
          flexShrink: 0,
        }}
      />
      <span>{label}</span>
    </span>
  );
}
