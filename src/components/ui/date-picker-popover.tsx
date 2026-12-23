'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

interface DatePickerPopoverProps {
  id?: string;
  label?: string;
  value: string; // YYYY-MM-DD
  onChange: (next: string) => void;
  disabled?: boolean;
  placeholder?: string;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

function parseYmd(ymd: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

function toYmd(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function DatePickerPopover({
  id,
  label,
  value,
  onChange,
  disabled = false,
  placeholder = 'Pick a date',
}: DatePickerPopoverProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const parsed = useMemo(() => parseYmd(value), [value]);
  const [open, setOpen] = useState(false);
  const [viewMonth, setViewMonth] = useState<Date>(() => parsed || new Date());

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const monthStart = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1);
  const startDay = monthStart.getDay();
  const daysInMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0).getDate();
  const cells: Array<number | null> = [];
  for (let i = 0; i < startDay; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const todayYmd = toYmd(new Date());
  const displayLabel = parsed
    ? parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : placeholder;

  return (
    <div ref={rootRef} style={{ position: 'relative', width: '100%' }}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-label={label || 'Likely Delivery Date'}
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          setViewMonth(parsed || new Date());
          setOpen((v) => !v);
        }}
        style={{
          width: '100%',
          height: '38px',
          minHeight: '38px',
          padding: '0 10px',
          borderRadius: '7px',
          border: '1.5px solid #cbd5e1',
          background: disabled ? '#f1f5f9' : '#ffffff',
          color: parsed ? '#0f172a' : '#64748b',
          fontSize: '13.5px',
          fontWeight: parsed ? 600 : 450,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          boxSizing: 'border-box',
          cursor: disabled ? 'not-allowed' : 'pointer',
          textAlign: 'left',
        }}
      >
        <span>{displayLabel}</span>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ color: '#64748b', flexShrink: 0 }}>
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      </button>

      {open && !disabled && (
        <div
          role="dialog"
          aria-label="Choose delivery date"
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            left: 0,
            zIndex: 60,
            width: '276px',
            background: '#ffffff',
            border: '1px solid #cbd5e1',
            borderRadius: '10px',
            boxShadow: '0 14px 36px rgba(15, 23, 42, 0.16)',
            padding: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1))}
              style={{ width: '28px', height: '28px', borderRadius: '6px', border: '1px solid #e2e8f0', background: '#ffffff', cursor: 'pointer', fontWeight: 700, color: '#334155', minHeight: 0, padding: 0 }}
            >
              ‹
            </button>
            <strong style={{ fontSize: '13px', color: '#0f172a' }}>
              {viewMonth.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
            </strong>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1))}
              style={{ width: '28px', height: '28px', borderRadius: '6px', border: '1px solid #e2e8f0', background: '#ffffff', cursor: 'pointer', fontWeight: 700, color: '#334155', minHeight: 0, padding: 0 }}
            >
              ›
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '2px', textAlign: 'center', marginBottom: '4px' }}>
            {WEEKDAYS.map((wd) => (
              <span key={wd} style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', padding: '4px 0' }}>
                {wd}
              </span>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '2px' }}>
            {cells.map((dayNum, idx) => {
              if (!dayNum) return <span key={`e-${idx}`} />;
              const cellDate = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), dayNum);
              const cellYmd = toYmd(cellDate);
              const isSelected = cellYmd === value;
              const isToday = cellYmd === todayYmd;

              return (
                <button
                  key={cellYmd}
                  type="button"
                  onClick={() => {
                    onChange(cellYmd);
                    setOpen(false);
                  }}
                  style={{
                    height: '32px',
                    minHeight: '32px',
                    padding: 0,
                    borderRadius: '6px',
                    border: isToday && !isSelected ? '1px solid #94a3b8' : '1px solid transparent',
                    background: isSelected ? '#0f172a' : 'transparent',
                    color: isSelected ? '#ffffff' : '#0f172a',
                    fontSize: '12.5px',
                    fontWeight: isSelected || isToday ? 700 : 500,
                    cursor: 'pointer',
                  }}
                >
                  {dayNum}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
