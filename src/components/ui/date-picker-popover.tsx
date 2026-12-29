'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './date-picker-popover.module.css';

interface DatePickerPopoverProps {
  id?: string;
  name?: string;
  label?: string;
  value: string; // YYYY-MM-DD (or ISO prefix)
  onChange: (next: string) => void;
  disabled?: boolean;
  missing?: boolean;
  placeholder?: string;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
const POPOVER_WIDTH = 280;
const ESTIMATED_POPOVER_HEIGHT = 316;
const VIEWPORT_GAP = 8;

function parseYmd(ymd: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((ymd || '').trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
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
  name,
  label,
  value,
  onChange,
  disabled = false,
  missing = false,
  placeholder = 'Pick a date',
}: DatePickerPopoverProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const parsed = useMemo(() => parseYmd(value), [value]);
  const normalizedValue = parsed ? toYmd(parsed) : '';

  const [open, setOpen] = useState(false);
  const [viewMonth, setViewMonth] = useState<Date>(() => parsed || new Date());
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const rect = trigger.getBoundingClientRect();
    const popHeight = popoverRef.current?.offsetHeight || ESTIMATED_POPOVER_HEIGHT;
    const popWidth = popoverRef.current?.offsetWidth || POPOVER_WIDTH;

    const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_GAP;
    const spaceAbove = rect.top - VIEWPORT_GAP;

    let top: number;
    if (spaceBelow >= popHeight || spaceBelow >= spaceAbove) {
      top = Math.min(rect.bottom + 6, window.innerHeight - popHeight - VIEWPORT_GAP);
    } else {
      top = Math.max(VIEWPORT_GAP, rect.top - popHeight - 6);
    }
    top = Math.max(VIEWPORT_GAP, top);

    const maxLeft = Math.max(VIEWPORT_GAP, window.innerWidth - popWidth - VIEWPORT_GAP);
    const left = Math.min(Math.max(VIEWPORT_GAP, rect.left), maxLeft);

    setCoords({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, viewMonth, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onViewportChange = () => updatePosition();

    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, updatePosition]);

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

  const triggerClassName = [
    styles.trigger,
    !parsed ? styles.triggerPlaceholder : '',
    open ? styles.triggerOpen : '',
    missing ? styles.triggerMissing : '',
    disabled ? styles.triggerDisabled : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={styles.root}>
      {name && <input type="hidden" name={name} value={normalizedValue} />}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={label || 'Select date'}
        aria-expanded={open}
        className={triggerClassName}
        onClick={() => {
          if (disabled) return;
          setViewMonth(parsed || new Date());
          setOpen((v) => !v);
        }}
      >
        <span>{displayLabel}</span>
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          style={{ color: '#64748b', flexShrink: 0 }}
        >
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      </button>

      {open &&
        !disabled &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={label ? `Choose ${label}` : 'Choose date'}
            className={styles.popover}
            style={{
              top: coords ? `${coords.top}px` : '-9999px',
              left: coords ? `${coords.left}px` : '-9999px',
              visibility: coords ? 'visible' : 'hidden',
            }}
          >
            <div className={styles.header}>
              <button
                type="button"
                aria-label="Previous month"
                className={styles.navBtn}
                onClick={() =>
                  setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1))
                }
              >
                ‹
              </button>
              <strong className={styles.monthLabel}>
                {viewMonth.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
              </strong>
              <button
                type="button"
                aria-label="Next month"
                className={styles.navBtn}
                onClick={() =>
                  setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1))
                }
              >
                ›
              </button>
            </div>

            <div className={styles.weekdaysGrid}>
              {WEEKDAYS.map((wd) => (
                <span key={wd} className={styles.weekdayCell}>
                  {wd}
                </span>
              ))}
            </div>

            <div className={styles.daysGrid}>
              {cells.map((dayNum, idx) => {
                if (!dayNum) return <span key={`e-${idx}`} />;
                const cellDate = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), dayNum);
                const cellYmd = toYmd(cellDate);
                const isSelected = cellYmd === normalizedValue;
                const isToday = cellYmd === todayYmd;

                const dayClassName = [
                  styles.dayBtn,
                  isToday && !isSelected ? styles.dayToday : '',
                  isSelected ? styles.daySelected : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <button
                    key={cellYmd}
                    type="button"
                    className={dayClassName}
                    onClick={() => {
                      onChange(cellYmd);
                      setOpen(false);
                    }}
                  >
                    {dayNum}
                  </button>
                );
              })}
            </div>

            <div className={styles.footer}>
              <button
                type="button"
                className={`${styles.footerLink} ${styles.footerToday}`}
                onClick={() => {
                  onChange(todayYmd);
                  setOpen(false);
                }}
              >
                Today
              </button>
              {normalizedValue && (
                <button
                  type="button"
                  className={`${styles.footerLink} ${styles.footerClear}`}
                  onClick={() => {
                    onChange('');
                    setOpen(false);
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
