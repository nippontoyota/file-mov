'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import type { Json } from '@/lib/database.types';
import { bookingData } from '@/modules/bookings/fields';
import { getDefaultForm20Data, type Form20Data } from '@/modules/back-office/form20-types';
import { saveForm20Data } from '@/modules/back-office/actions';
import {
  FORM20_PAGE_H,
  FORM20_PAGE_W,
  form20AreaPosStyle,
  form20FieldPosStyle,
  type FieldOffset,
} from '@/modules/back-office/form20-layout';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import styles from './form20-inline-editor.module.css';

interface SheetFieldProps {
  id: string;
  x: number;
  y: number;
  w: number;
  h?: number;
  mode?: 'bottom' | 'area';
  offsets?: Record<string, FieldOffset>;
  isDragging: boolean;
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
  onMove: (id: string, next: FieldOffset | null, commit: boolean) => void;
  children: React.ReactNode;
}

function SheetField({
  id,
  x,
  y,
  w,
  h = 40,
  mode = 'bottom',
  offsets,
  isDragging,
  onDragStart,
  onDragEnd,
  onMove,
  children,
}: SheetFieldProps) {
  const offset = offsets?.[id];
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseDx: number;
    baseDy: number;
    pageW: number;
    pageH: number;
    lastDx: number;
    lastDy: number;
  } | null>(null);

  const posStyle = mode === 'area'
    ? form20AreaPosStyle(x, y, w, h, offset)
    : form20FieldPosStyle(x, y, w, offset);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    const pageEl = e.currentTarget.closest('[data-page]') as HTMLElement | null;
    if (!pageEl) return;
    const rect = pageEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const baseDx = offset?.dx ?? 0;
    const baseDy = offset?.dy ?? 0;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseDx,
      baseDy,
      pageW: rect.width,
      pageH: rect.height,
      lastDx: baseDx,
      lastDy: baseDy,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    onDragStart(id);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const deltaX = ((e.clientX - d.startX) / d.pageW) * FORM20_PAGE_W;
    const deltaY = ((d.startY - e.clientY) / d.pageH) * FORM20_PAGE_H;
    const nextDx = Math.round((d.baseDx + deltaX) * 2) / 2;
    const nextDy = Math.round((d.baseDy + deltaY) * 2) / 2;
    d.lastDx = nextDx;
    d.lastDy = nextDy;
    onMove(id, { dx: nextDx, dy: nextDy }, false);
  };

  const finishDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    onDragEnd();
    onMove(id, { dx: d.lastDx, dy: d.lastDy }, true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? 4 : 1;
    const curDx = offset?.dx ?? 0;
    const curDy = offset?.dy ?? 0;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onMove(id, { dx: curDx - step, dy: curDy }, true);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onMove(id, { dx: curDx + step, dy: curDy }, true);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      onMove(id, { dx: curDx, dy: curDy + step }, true);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      onMove(id, { dx: curDx, dy: curDy - step }, true);
    }
  };

  return (
    <div
      className={`${styles.fieldBox} ${isDragging ? styles.fieldBoxDragging : ''}`}
      style={posStyle}
    >
      <button
        type="button"
        className={styles.dragGrip}
        title="Drag to adjust text position (double-click to reset)"
        aria-label={`Move ${id.replace(/_/g, ' ')}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onDoubleClick={() => onMove(id, null, true)}
        onKeyDown={handleKeyDown}
      >
        <svg width="10" height="12" viewBox="0 0 10 12" fill="currentColor" aria-hidden="true">
          <circle cx="3" cy="2" r="1.1" />
          <circle cx="7" cy="2" r="1.1" />
          <circle cx="3" cy="6" r="1.1" />
          <circle cx="7" cy="6" r="1.1" />
          <circle cx="3" cy="10" r="1.1" />
          <circle cx="7" cy="10" r="1.1" />
        </svg>
      </button>
      {children}
    </div>
  );
}

const OWNERSHIP_OPTIONS = [
  '9. INDIVIDUAL',
  '7. FIRM',
  '11. MULTIPLE OWNER',
  '6. EDUCATIONAL INSTITUTE',
  '8. GOVERNMENT UNDERTAKING',
  '14. STATE GOVERNMENT',
  '2. CENTRAL GOVERNMENT',
  '10. LOCAL AUTHORITY',
  '1. AUTONOMOUS BODY',
  '3. CHARITABLE TRUST',
  '4. DRIVING TRAINING SCHOOL',
  '5. DIVYANGJAN',
  '13. POLICE DEPARTMENT',
  '15. STATE TRANSPORT CORP',
  '12. OTHERS',
] as const;

const INK_COLORS = [
  { label: 'Black ink', value: '#111827' },
  { label: 'Blue ink', value: '#0f3a96' },
  { label: 'Charcoal ink', value: '#374151' },
] as const;

const SIZE_STEPS = [0.84, 0.92, 1.0, 1.12, 1.24] as const;
const ZOOM_STEPS = [0.75, 0.9, 1.0, 1.18, 1.35] as const;
const BASE_SHEET_PX = 620;
const HANDWRITTEN_FONT = '"Kalam", "Bradley Hand", "Segoe Print", cursive';
const CLEAN_PRINT_FONT = '"Helvetica Neue", Arial, sans-serif';

interface Form20InlineEditorProps {
  bookingId: string;
  revision: number;
  bookingDataRaw: Json;
  allocationRef?: string | null;
  branchName?: string | null;
  customerName?: string | null;
  savedForm20?: Partial<Form20Data> | null;
  signedDoc?: { id: string; version: number } | null;
  onBack: () => void;
  splitMode?: boolean;
  onSavedForm20?: (saved: Form20Data) => void;
}

export function Form20InlineEditor({
  bookingId,
  revision,
  bookingDataRaw,
  allocationRef,
  branchName,
  customerName,
  savedForm20,
  signedDoc,
  onBack,
  splitMode = false,
  onSavedForm20,
}: Form20InlineEditorProps) {
  const router = useRouter();
  const parsedBooking = bookingData(bookingDataRaw);

  const [formData, setFormData] = useState<Form20Data>(() =>
    getDefaultForm20Data(parsedBooking, allocationRef, branchName, savedForm20)
  );
  const [prevSyncKey, setPrevSyncKey] = useState(() => JSON.stringify([savedForm20 ?? null, bookingDataRaw, allocationRef ?? null, branchName ?? null]));
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>(savedForm20 ? 'saved' : 'idle');
  const [saveError, setSaveError] = useState<string>('');
  const [activeView, setActiveView] = useState<'form' | 'preview'>('form');
  const [inkColor, setInkColor] = useState<string>(INK_COLORS[0].value);
  const [sizeIdx, setSizeIdx] = useState<number>(2);
  const [zoomIdx, setZoomIdx] = useState<number>(2);
  const [fontMode, setFontMode] = useState<'handwritten' | 'print'>('handwritten');
  const [activePage, setActivePage] = useState<1 | 2 | 3 | 4>(1);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [isUploadingSigned, setIsUploadingSigned] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const cleanupTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const formContainerRef = useRef<HTMLDivElement | null>(null);
  const pageFrameRef = useRef<HTMLDivElement | null>(null);
  const latestFormDataRef = useRef(formData);
  const pendingSaveRef = useRef(false);

  const currentSyncKey = JSON.stringify([savedForm20 ?? null, bookingDataRaw, allocationRef ?? null, branchName ?? null]);
  if (currentSyncKey !== prevSyncKey) {
    setPrevSyncKey(currentSyncKey);
    if (saveState !== 'saving') {
      const nextData = getDefaultForm20Data(parsedBooking, allocationRef, branchName, savedForm20);
      setFormData(nextData);
      setSaveState(savedForm20 ? 'saved' : 'idle');
      setSaveError('');
    }
  }

  useEffect(() => {
    latestFormDataRef.current = formData;
  }, [formData]);

  useEffect(() => {
    const clearPrintFlag = () => {
      document.body.removeAttribute('data-printing-form20');
      if (cleanupTimerRef.current) {
        window.clearTimeout(cleanupTimerRef.current);
        cleanupTimerRef.current = null;
      }
    };
    window.addEventListener('afterprint', clearPrintFlag);
    return () => {
      window.removeEventListener('afterprint', clearPrintFlag);
      clearPrintFlag();
      if (autoSaveTimerRef.current) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, []);

  const persistFormData = async (snapshot: Form20Data) => {
    pendingSaveRef.current = false;
    setSaveState('saving');
    setSaveError('');
    try {
      const res = await saveForm20Data(bookingId, snapshot);
      if (res.success) {
        onSavedForm20?.(snapshot);
        if (!pendingSaveRef.current) {
          setSaveState('saved');
        }
      } else {
        setSaveState('error');
        setSaveError(res.error || 'Auto-save failed');
      }
    } catch {
      setSaveState('error');
      setSaveError('Auto-save failed');
    }
  };

  const scheduleAutoSave = (nextSnapshot: Form20Data) => {
    latestFormDataRef.current = nextSnapshot;
    pendingSaveRef.current = true;
    setSaveState('saving');
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void persistFormData(latestFormDataRef.current);
    }, 650);
  };

  const flushPendingSave = () => {
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (pendingSaveRef.current) {
      void persistFormData(latestFormDataRef.current);
    }
  };

  const updateField = <K extends keyof Form20Data>(field: K, value: Form20Data[K]) => {
    const next = { ...formData, [field]: value };
    setFormData(next);
    scheduleAutoSave(next);
  };

  const toggleCondition = (key: keyof Form20Data['vehicle_condition']) => {
    const next: Form20Data = {
      ...formData,
      vehicle_condition: {
        ...formData.vehicle_condition,
        [key]: !formData.vehicle_condition[key],
      },
    };
    setFormData(next);
    scheduleAutoSave(next);
  };

  const handleMoveField = (id: string, nextOffset: FieldOffset | null, commit: boolean) => {
    setFormData(prev => {
      const nextOffsets = { ...(prev.field_offsets || {}) };
      if (!nextOffset || (Math.abs(nextOffset.dx) < 0.25 && Math.abs(nextOffset.dy) < 0.25)) {
        delete nextOffsets[id];
      } else {
        nextOffsets[id] = nextOffset;
      }
      const next: Form20Data = { ...prev, field_offsets: nextOffsets };
      latestFormDataRef.current = next;
      if (commit) {
        scheduleAutoSave(next);
      }
      return next;
    });
  };

  const handleResetAllPositions = () => {
    const next: Form20Data = { ...formData, field_offsets: {} };
    setFormData(next);
    scheduleAutoSave(next);
  };

  const handlePrint = () => {
    flushPendingSave();
    document.body.setAttribute('data-printing-form20', 'true');
    window.print();
    cleanupTimerRef.current = window.setTimeout(() => {
      document.body.removeAttribute('data-printing-form20');
    }, 2000);
  };

  const handleFormEnterAdvance = (e: React.KeyboardEvent<HTMLDivElement>, scope: 'form' | 'preview') => {
    const target = e.target as HTMLElement | null;
    if (!target || target.tagName !== 'INPUT' || (target as HTMLInputElement).type === 'checkbox') return;
    if (e.key !== 'Enter') return;
    e.preventDefault();

    const container = scope === 'form' ? formContainerRef.current : pageFrameRef.current;
    if (!container) return;

    const allFields = Array.from(
      container.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input:not([type="checkbox"]), select, textarea')
    );
    const idx = allFields.indexOf(target as HTMLInputElement);
    if (idx < 0) return;

    const nextIdx = e.shiftKey
      ? (idx - 1 + allFields.length) % allFields.length
      : (idx + 1) % allFields.length;
    const nextEl = allFields[nextIdx];
    if (!nextEl) return;

    if (scope === 'preview') {
      const pageEl = nextEl.closest('[data-page]') as HTMLElement | null;
      const pageNum = Number(pageEl?.getAttribute('data-page')) as 1 | 2 | 3 | 4;
      if (pageNum >= 1 && pageNum <= 4) setActivePage(pageNum);
    }
    window.requestAnimationFrame(() => {
      nextEl.focus();
      nextEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    });
  };

  const shortcutHandlersRef = useRef({ handlePrint, activeView });
  useEffect(() => {
    shortcutHandlersRef.current = { handlePrint, activeView };
  });

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable));
      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        shortcutHandlersRef.current.handlePrint();
        return;
      }
      if (shortcutHandlersRef.current.activeView === 'preview') {
        if (mod && (e.key === '=' || e.key === '+')) {
          e.preventDefault();
          setZoomIdx(i => Math.min(ZOOM_STEPS.length - 1, i + 1));
          return;
        }
        if (mod && e.key === '-') {
          e.preventDefault();
          setZoomIdx(i => Math.max(0, i - 1));
          return;
        }
        if (mod && e.key === '0') {
          e.preventDefault();
          setZoomIdx(2);
          return;
        }
        if ((e.altKey || !inEditable) && e.key === 'ArrowLeft') {
          e.preventDefault();
          setActivePage(p => Math.max(1, p - 1) as 1 | 2 | 3 | 4);
          return;
        }
        if ((e.altKey || !inEditable) && e.key === 'ArrowRight') {
          e.preventDefault();
          setActivePage(p => Math.min(4, p + 1) as 1 | 2 | 3 | 4);
        }
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  const handleUploadSignedChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingSigned(true);
    setUploadMsg(null);
    const body = new FormData();
    body.set('booking', bookingId);
    body.set('revision', String(revision));
    body.set('operation', crypto.randomUUID());
    body.set('kind', 'form20');
    body.set('file', file);
    try {
      const res = await fetch('/api/booking-documents', { method: 'POST', body });
      const result = await res.json();
      if (!res.ok) {
        setUploadMsg({ type: 'err', text: result.error || 'Upload failed' });
        return;
      }
      setUploadMsg({ type: 'ok', text: 'Signed copy uploaded' });
      router.refresh();
    } catch {
      setUploadMsg({ type: 'err', text: 'Network error while uploading' });
    } finally {
      setIsUploadingSigned(false);
      e.target.value = '';
    }
  };

  const hasCustomPositions = Boolean(formData.field_offsets && Object.keys(formData.field_offsets).length > 0);
  const isSameAsPermanent =
    formData.temporary_address === formData.permanent_address && Boolean(formData.permanent_address);
  const zoom = ZOOM_STEPS[zoomIdx];
  const sheetPx = Math.round(BASE_SHEET_PX * zoom);
  const pageSizeStyle: React.CSSProperties = {
    maxWidth: `${sheetPx}px`,
    minWidth: zoom > 1 ? `${sheetPx}px` : undefined,
  };
  const dragBind = (id: string, x: number, y: number, w: number, h?: number, mode?: 'bottom' | 'area') => ({
    id,
    x,
    y,
    w,
    h,
    mode,
    offsets: formData.field_offsets,
    isDragging: draggingId === id,
    onDragStart: setDraggingId,
    onDragEnd: () => setDraggingId(null),
    onMove: handleMoveField,
  });

  return (
    <MotionConfig reducedMotion="user">
      <div className={styles.root}>
        {/* Sticky Header Bar */}
        <div className={styles.toolbar} data-no-print="true">
          <div className={styles.toolbarTopRow}>
            <div className={styles.toolbarLeft}>
              <button
                type="button"
                className={styles.backBtn}
                onClick={() => {
                  flushPendingSave();
                  onBack();
                }}
              >
                ← Back to Forms
              </button>
              <div className={styles.titleGroup}>
                <h2>Form 20</h2>
              </div>

              <div className={styles.viewTabs} role="tablist" aria-label="Form 20 view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeView === 'form'}
                  className={`${styles.viewTabBtn} ${activeView === 'form' ? styles.viewTabBtnActive : ''}`}
                  onClick={() => setActiveView('form')}
                >
                  {activeView === 'form' && (
                    <motion.span
                      layoutId={`form20-view-pill-${bookingId}`}
                      className={styles.viewTabPill}
                      transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.68 }}
                      aria-hidden="true"
                    />
                  )}
                  <span className={styles.viewTabLabel}>
                    <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 20h9" />
                      <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                    </svg>
                    <span>Edit Details</span>
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeView === 'preview'}
                  className={`${styles.viewTabBtn} ${activeView === 'preview' ? styles.viewTabBtnActive : ''}`}
                  onClick={() => setActiveView('preview')}
                >
                  {activeView === 'preview' && (
                    <motion.span
                      layoutId={`form20-view-pill-${bookingId}`}
                      className={styles.viewTabPill}
                      transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.68 }}
                      aria-hidden="true"
                    />
                  )}
                  <span className={styles.viewTabLabel}>
                    <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                      <line x1="16" y1="13" x2="8" y2="13" />
                      <line x1="16" y1="17" x2="8" y2="17" />
                    </svg>
                    <span>Preview Form 20</span>
                  </span>
                </button>
              </div>
            </div>

            <div className={styles.toolbarActions}>
              <span
                className={`${styles.autoSaveBadge} ${
                  saveState === 'saving'
                    ? styles.autoSaveSaving
                    : saveState === 'saved'
                    ? styles.autoSaveSaved
                    : saveState === 'error'
                    ? styles.autoSaveError
                    : ''
                }`}
                aria-live="polite"
              >
                <span className={styles.autoSaveDot} aria-hidden="true" />
                {saveState === 'saving'
                  ? 'Saving...'
                  : saveState === 'saved'
                  ? 'All changes saved'
                  : saveState === 'error'
                  ? saveError || 'Auto-save failed'
                  : 'Auto-save on'}
              </span>

              <button
                type="button"
                className={styles.printBtn}
                onClick={handlePrint}
                title="Print all 4 mapped Form 20 pages in A4 (Ctrl/Cmd + P)"
              >
                Print A4
              </button>
            </div>
          </div>

          {/* Preview-only Controls Strip */}
          <AnimatePresence initial={false}>
            {activeView === 'preview' && (
              <motion.div
                key="preview-subrow"
                initial={{ opacity: 0, height: 0, y: -4 }}
                animate={{ opacity: 1, height: 'auto', y: 0 }}
                exit={{ opacity: 0, height: 0, y: -4 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                style={{ overflow: 'hidden' }}
              >
                <div className={styles.previewSubRow}>
                  <div className={styles.subGroup}>
                    <div className={styles.pageDotsBar} aria-label="Form 20 Pages">
                      {([1, 2, 3, 4] as const).map(num => (
                        <button
                          key={num}
                          type="button"
                          className={`${styles.pageDotBtn} ${activePage === num ? styles.pageDotBtnActive : ''}`}
                          onClick={() => setActivePage(num)}
                          aria-current={activePage === num ? 'page' : undefined}
                        >
                          {activePage === num && (
                            <motion.span
                              layoutId={`form20-page-pill-${bookingId}`}
                              className={styles.pageDotPill}
                              transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.68 }}
                              aria-hidden="true"
                            />
                          )}
                          <span className={styles.pageDotLabel}>Page {num}</span>
                        </button>
                      ))}
                    </div>
                  </div>

            <div className={styles.subGroup}>
              <div className={styles.sizeStepper} role="group" aria-label="Sheet zoom">
                <button
                  type="button"
                  className={styles.stepBtn}
                  disabled={zoomIdx <= 0}
                  onClick={() => setZoomIdx(i => Math.max(0, i - 1))}
                  title="Zoom out"
                >
                  −
                </button>
                <button
                  type="button"
                  className={styles.zoomLabelBtn}
                  onClick={() => setZoomIdx(2)}
                  title="Reset zoom to 100%"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  className={styles.stepBtn}
                  disabled={zoomIdx >= ZOOM_STEPS.length - 1}
                  onClick={() => setZoomIdx(i => Math.min(ZOOM_STEPS.length - 1, i + 1))}
                  title="Zoom in"
                >
                  +
                </button>
              </div>

              <div className={styles.colorSwatches} role="group" aria-label="Ink colour">
                {INK_COLORS.map(c => (
                  <button
                    key={c.value}
                    type="button"
                    title={c.label}
                    aria-label={c.label}
                    aria-pressed={inkColor === c.value}
                    className={`${styles.swatchBtn} ${inkColor === c.value ? styles.swatchBtnActive : ''}`}
                    style={{ background: c.value }}
                    onClick={() => setInkColor(c.value)}
                  />
                ))}
              </div>

              <div className={styles.sizeStepper} role="group" aria-label="Writing size">
                <button
                  type="button"
                  className={styles.stepBtn}
                  disabled={sizeIdx <= 0}
                  onClick={() => setSizeIdx(i => Math.max(0, i - 1))}
                  title="Smaller text"
                >
                  A-
                </button>
                <button
                  type="button"
                  className={styles.stepBtn}
                  disabled={sizeIdx >= SIZE_STEPS.length - 1}
                  onClick={() => setSizeIdx(i => Math.min(SIZE_STEPS.length - 1, i + 1))}
                  title="Larger text"
                >
                  A+
                </button>
              </div>

              <button
                type="button"
                className={styles.fontToggle}
                onClick={() => setFontMode(m => (m === 'handwritten' ? 'print' : 'handwritten'))}
              >
                {fontMode === 'handwritten' ? 'Handwritten' : 'Typed'}
              </button>

              {hasCustomPositions && (
                <button
                  type="button"
                  className={styles.resetPosBtn}
                  onClick={handleResetAllPositions}
                >
                  Reset Positions
                </button>
              )}
                </div>
              </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

      <div className={styles.viewStage}>
      {/* Default View: Clean Structured Input Form */}
      <AnimatePresence initial={false} mode="popLayout">
      {activeView === 'form' && (
        <motion.div
          key="form-view"
          ref={formContainerRef}
          className={styles.structuredForm}
          onKeyDown={e => handleFormEnterAdvance(e, 'form')}
          data-no-print="true"
          initial={{ opacity: 0, x: -16 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -12 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          {/* 1. Owner & Nominee */}
          <section className={styles.formSectionBlock} aria-label="Owner and Nominee">
            <div className={styles.sectionTitleRow}>
              <h3>Owner &amp; Nominee</h3>
              {!splitMode && <span className={styles.sectionHint}>Auto-mapped to Pages 1 &amp; 2</span>}
            </div>

            <div className={styles.fieldGrid}>
              <label className={styles.fieldLabel}>
                Full Name (Registered Owner)
                <input
                  className={styles.textControl}
                  value={formData.full_name}
                  onChange={e => updateField('full_name', e.target.value)}
                  placeholder="Customer full name"
                />
              </label>

              <label className={styles.fieldLabel}>
                S/o, W/o, or D/o
                <input
                  className={`${styles.textControl} ${!formData.son_wife_daughter_of.trim() ? styles.textControlMissing : ''}`}
                  value={formData.son_wife_daughter_of}
                  onChange={e => updateField('son_wife_daughter_of', e.target.value)}
                  placeholder="Father / Husband / Guardian name"
                />
              </label>

              <label className={styles.fieldLabel}>
                Age
                <input
                  className={styles.textControl}
                  value={formData.age}
                  onChange={e => updateField('age', e.target.value)}
                  placeholder="e.g. 38"
                />
              </label>

              <label className={styles.fieldLabel}>
                Mobile Number
                <input
                  className={styles.textControl}
                  value={formData.mobile_number}
                  onChange={e => updateField('mobile_number', e.target.value)}
                  placeholder="10-digit mobile"
                />
              </label>

              <label className={styles.fieldLabel}>
                PAN Number
                <input
                  className={styles.textControl}
                  value={formData.pan_number}
                  onChange={e => updateField('pan_number', e.target.value.toUpperCase())}
                  placeholder="Optional (e.g. ABCDE1234F)"
                />
              </label>

              <label className={styles.fieldLabel}>
                Ownership Type
                <select
                  className={styles.selectControl}
                  value={formData.ownership_type}
                  onChange={e => updateField('ownership_type', e.target.value)}
                >
                  {OWNERSHIP_OPTIONS.map(opt => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </label>

              <label className={styles.fieldLabel}>
                Place of Birth
                <input
                  className={styles.textControl}
                  value={formData.place_of_birth}
                  onChange={e => updateField('place_of_birth', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Duration of Stay at Address
                <input
                  className={styles.textControl}
                  value={formData.duration_of_stay}
                  onChange={e => updateField('duration_of_stay', e.target.value)}
                  placeholder="e.g. 12 Years"
                />
              </label>

              <label className={`${styles.fieldLabel} ${styles.fieldSpan2}`}>
                Permanent Address
                <input
                  className={styles.textControl}
                  value={formData.permanent_address}
                  onChange={e => updateField('permanent_address', e.target.value)}
                  placeholder="House / Street / Locality / City / PIN"
                />
              </label>

              <div className={`${styles.fieldLabel} ${styles.fieldSpan2}`}>
                <span className={styles.labelHeaderRow}>
                  <label htmlFor={`f20-temp-addr-${bookingId}`}>Temporary Address</label>
                  <label className={styles.sameAddrToggle}>
                    <input
                      type="checkbox"
                      checked={isSameAsPermanent}
                      onChange={e =>
                        updateField('temporary_address', e.target.checked ? formData.permanent_address : '')
                      }
                    />
                    <span>Same as permanent</span>
                  </label>
                </span>
                <input
                  id={`f20-temp-addr-${bookingId}`}
                  className={styles.textControl}
                  value={formData.temporary_address}
                  onChange={e => updateField('temporary_address', e.target.value)}
                  placeholder="Leave blank or check 'Same as permanent'"
                />
              </div>

              <label className={styles.fieldLabel}>
                Nominee Name
                <input
                  className={`${styles.textControl} ${!formData.nominee_name.trim() ? styles.textControlMissing : ''}`}
                  value={formData.nominee_name}
                  onChange={e => updateField('nominee_name', e.target.value)}
                  placeholder="Full name of nominee"
                />
              </label>

              <label className={styles.fieldLabel}>
                Relationship with Nominee
                <input
                  className={`${styles.textControl} ${!formData.nominee_relationship.trim() ? styles.textControlMissing : ''}`}
                  value={formData.nominee_relationship}
                  onChange={e => updateField('nominee_relationship', e.target.value)}
                  placeholder="e.g. Spouse / Father / Daughter"
                />
              </label>

              <label className={styles.fieldLabel}>
                Licensing Authority (SRTO / RTO)
                <input
                  className={styles.textControl}
                  value={formData.licensing_authority}
                  onChange={e => updateField('licensing_authority', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Application Date
                <input
                  className={styles.textControl}
                  value={formData.application_date}
                  onChange={e => updateField('application_date', e.target.value)}
                />
              </label>
            </div>
          </section>

          {/* 2. Vehicle Details */}
          <section className={styles.formSectionBlock} aria-label="Vehicle Details">
            <div className={styles.sectionTitleRow}>
              <h3>Vehicle Details</h3>
              {!splitMode && <span className={styles.sectionHint}>Pre-filled from allocation &amp; Toyota specs</span>}
            </div>

            <div className={styles.fieldGrid}>
              <label className={styles.fieldLabel}>
                Chassis No.
                <input
                  className={styles.textControl}
                  style={{ fontFamily: 'monospace' }}
                  value={formData.chassis_no}
                  onChange={e => updateField('chassis_no', e.target.value.toUpperCase())}
                />
              </label>

              <label className={styles.fieldLabel}>
                Engine / Motor No.
                <input
                  className={styles.textControl}
                  style={{ fontFamily: 'monospace' }}
                  value={formData.engine_no}
                  onChange={e => updateField('engine_no', e.target.value.toUpperCase())}
                />
              </label>

              <label className={styles.fieldLabel}>
                Maker&apos;s Name
                <input
                  className={styles.textControl}
                  value={formData.maker_name}
                  onChange={e => updateField('maker_name', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Class of Vehicle
                <input
                  className={styles.textControl}
                  value={formData.class_of_vehicle}
                  onChange={e => updateField('class_of_vehicle', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Type of Body
                <input
                  className={styles.textControl}
                  value={formData.type_of_body}
                  onChange={e => updateField('type_of_body', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Type of Vehicle
                <input
                  className={styles.textControl}
                  value={formData.type_of_vehicle}
                  onChange={e => updateField('type_of_vehicle', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Month &amp; Year of Manufacture
                <input
                  className={styles.textControl}
                  value={formData.mfg_month_year}
                  onChange={e => updateField('mfg_month_year', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Colour
                <input
                  className={styles.textControl}
                  value={formData.colour}
                  onChange={e => updateField('colour', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Fuel Used
                <input
                  className={styles.textControl}
                  value={formData.fuel_used}
                  onChange={e => updateField('fuel_used', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Cubic Capacity
                <input
                  className={styles.textControl}
                  value={formData.cubic_capacity}
                  onChange={e => updateField('cubic_capacity', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Horse Power
                <input
                  className={styles.textControl}
                  value={formData.horse_power}
                  onChange={e => updateField('horse_power', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Number of Cylinders
                <input
                  className={styles.textControl}
                  value={formData.number_of_cylinders}
                  onChange={e => updateField('number_of_cylinders', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Seating Capacity
                <input
                  className={styles.textControl}
                  value={formData.seating_capacity}
                  onChange={e => updateField('seating_capacity', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Unladen Weight
                <input
                  className={styles.textControl}
                  value={formData.unladen_weight}
                  onChange={e => updateField('unladen_weight', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Maker&apos;s Classification / Wheelbase
                <input
                  className={styles.textControl}
                  value={formData.maker_classification_wheelbase}
                  onChange={e => updateField('maker_classification_wheelbase', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Previous Registration (if any)
                <input
                  className={styles.textControl}
                  value={formData.previous_registration}
                  onChange={e => updateField('previous_registration', e.target.value)}
                />
              </label>

              <div className={`${styles.fieldLabel} ${styles.fieldSpan2}`}>
                <span>Vehicle Condition</span>
                <div className={styles.conditionGroup}>
                  <label className={styles.checkOption}>
                    <input
                      type="checkbox"
                      checked={formData.vehicle_condition.is_new}
                      onChange={() => toggleCondition('is_new')}
                    />
                    <span>New Vehicle</span>
                  </label>
                  <label className={styles.checkOption}>
                    <input
                      type="checkbox"
                      checked={formData.vehicle_condition.is_ex_army}
                      onChange={() => toggleCondition('is_ex_army')}
                    />
                    <span>Ex-Army</span>
                  </label>
                  <label className={styles.checkOption}>
                    <input
                      type="checkbox"
                      checked={formData.vehicle_condition.is_imported}
                      onChange={() => toggleCondition('is_imported')}
                    />
                    <span>Imported</span>
                  </label>
                </div>
              </div>

              <label className={`${styles.fieldLabel} ${styles.fieldSpan2}`}>
                Dealer Name &amp; Address
                <textarea
                  className={styles.textareaControl}
                  value={formData.dealer_name_address}
                  onChange={e => updateField('dealer_name_address', e.target.value)}
                />
              </label>
            </div>
          </section>

          {/* 3. Insurance & Finance */}
          <section className={styles.formSectionBlock} aria-label="Insurance and Finance">
            <div className={styles.sectionTitleRow}>
              <h3>Insurance &amp; Finance</h3>
              {!splitMode && <span className={styles.sectionHint}>Auto-mapped to Pages 3 &amp; 4</span>}
            </div>

            <div className={styles.fieldGrid}>
              <label className={styles.fieldLabel}>
                Insurance Cert / Cover Note No.
                <input
                  className={styles.textControl}
                  value={formData.insurance_cert_cover_no}
                  onChange={e => updateField('insurance_cert_cover_no', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Insurance Company
                <input
                  className={styles.textControl}
                  value={formData.insurance_company}
                  onChange={e => updateField('insurance_company', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Insurance Issue Date
                <input
                  className={styles.textControl}
                  value={formData.insurance_date}
                  onChange={e => updateField('insurance_date', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Prescribed Fee (Rs.)
                <input
                  className={styles.textControl}
                  value={formData.prescribed_fee}
                  onChange={e => updateField('prescribed_fee', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Insurance Valid From
                <input
                  className={styles.textControl}
                  value={formData.insurance_valid_from}
                  onChange={e => updateField('insurance_valid_from', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Insurance Valid To
                <input
                  className={styles.textControl}
                  value={formData.insurance_valid_to}
                  onChange={e => updateField('insurance_valid_to', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Hypothecation / Hire-Purchase Agreement
                <select
                  className={styles.selectControl}
                  value={formData.agreement_type}
                  onChange={e => updateField('agreement_type', e.target.value as Form20Data['agreement_type'])}
                >
                  <option value="none">None (Direct / Cash)</option>
                  <option value="hypothecation">Subject to Hypothecation</option>
                  <option value="hire_purchase">Hire-Purchase / Lease Agreement</option>
                </select>
              </label>

              <label className={styles.fieldLabel}>
                Insurance Exempted
                <input
                  className={styles.textControl}
                  value={formData.insurance_exempted}
                  onChange={e => updateField('insurance_exempted', e.target.value)}
                />
              </label>

              {formData.agreement_type !== 'none' && (
                <>
                  <label className={styles.fieldLabel}>
                    Financier Name
                    <input
                      className={styles.textControl}
                      value={formData.financier_name}
                      onChange={e => updateField('financier_name', e.target.value)}
                      placeholder="e.g. State Bank of India"
                    />
                  </label>

                  <label className={styles.fieldLabel}>
                    Financier Branch / Address
                    <input
                      className={styles.textControl}
                      value={formData.financier_address}
                      onChange={e => updateField('financier_address', e.target.value)}
                    />
                  </label>
                </>
              )}
            </div>
          </section>

          {/* Optional Inspection & RTO Endorsement */}
          <details className={styles.optionalDetails}>
            <summary className={styles.optionalSummary}>
              Optional: Body Inspection, GVW &amp; RTO Endorsement (Pages 3–4)
            </summary>
            <div className={styles.fieldGrid} style={{ paddingTop: '14px' }}>
              <label className={styles.fieldLabel}>
                GVW Certified by Manufacturer
                <input
                  className={styles.textControl}
                  value={formData.gross_vehicle_weight_mfg}
                  onChange={e => updateField('gross_vehicle_weight_mfg', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                GVW To Be Registered
                <input
                  className={styles.textControl}
                  value={formData.gross_vehicle_weight_reg}
                  onChange={e => updateField('gross_vehicle_weight_reg', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Inspection Date
                <input
                  className={styles.textControl}
                  value={formData.inspecting_date}
                  onChange={e => updateField('inspecting_date', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Inspection Ref No.
                <input
                  className={styles.textControl}
                  value={formData.inspecting_ref_no}
                  onChange={e => updateField('inspecting_ref_no', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Inspecting Authority Name
                <input
                  className={styles.textControl}
                  value={formData.inspecting_authority_name}
                  onChange={e => updateField('inspecting_authority_name', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Inspecting Authority Designation
                <input
                  className={styles.textControl}
                  value={formData.inspecting_authority_desig}
                  onChange={e => updateField('inspecting_authority_desig', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                RTO Office Endorsement
                <input
                  className={styles.textControl}
                  value={formData.rto_office_endorsement}
                  onChange={e => updateField('rto_office_endorsement', e.target.value)}
                />
              </label>

              <label className={styles.fieldLabel}>
                Assigned Registration No.
                <input
                  className={styles.textControl}
                  value={formData.assigned_registration_no}
                  onChange={e => updateField('assigned_registration_no', e.target.value.toUpperCase())}
                  placeholder="KL-07-..."
                />
              </label>
            </div>
          </details>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Always mounted (hidden in Form tab, visible in Preview tab & A4 Print) */}
      <motion.div
        className={activeView === 'preview' ? styles.sheetsStage : styles.sheetsStageHidden}
        initial={false}
        animate={activeView === 'preview' ? { opacity: 1, x: 0 } : { opacity: 0, x: 16 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        inert={activeView !== 'preview' ? true : undefined}
        style={{
          ['--f20-ink' as string]: inkColor,
          ['--f20-scale' as string]: String(SIZE_STEPS[sizeIdx]),
          ['--f20-font' as string]: fontMode === 'handwritten' ? HANDWRITTEN_FONT : CLEAN_PRINT_FONT,
        }}
      >
        <div className={styles.pagerRow}>
          <button
            type="button"
            className={styles.pageArrowBtn}
            disabled={activePage <= 1}
            onClick={() => setActivePage(p => Math.max(1, p - 1) as 1 | 2 | 3 | 4)}
            aria-label="Previous Form 20 page"
            title="Previous page"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>

          <div ref={pageFrameRef} className={styles.pageFrame} onKeyDown={e => handleFormEnterAdvance(e, 'preview')}>
            {/* PAGE 1 */}
            <motion.div
              className={`${styles.a4Page} ${activePage !== 1 ? styles.a4PageHidden : ''}`}
              data-page="1"
              style={pageSizeStyle}
              initial={false}
              animate={activePage === 1 ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 8, scale: 0.988 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              inert={activePage !== 1 ? true : undefined}
            >
              <img src="/templates/form20-page-1.png" alt="Form 20 Page 1" className={styles.templateImg} />

              <SheetField {...dragBind('licensing_authority', 96, 571.7, 220)}>
                <input aria-label="Licensing Authority" className={styles.sheetInput} value={formData.licensing_authority} onChange={e => updateField('licensing_authority', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('full_name', 452, 555.2, 110)}>
                <input aria-label="Full Name of Registered Owner" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.full_name} onChange={e => updateField('full_name', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('son_wife_daughter_of', 234, 540.9, 215)}>
                <input aria-label="Son / Wife / Daughter of" className={styles.sheetInput} value={formData.son_wife_daughter_of} onChange={e => updateField('son_wife_daughter_of', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('age', 458, 508.0, 68)}>
                <input aria-label="Age" className={styles.sheetInput} value={formData.age} onChange={e => updateField('age', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('permanent_address', 222, 474.7, 240)}>
                <input aria-label="Permanent Address" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.permanent_address} onChange={e => updateField('permanent_address', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('temporary_address', 368, 355.8, 145)}>
                <input aria-label="Temporary Address" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.temporary_address} onChange={e => updateField('temporary_address', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('ownership_type', 455, 322.5, 96)}>
                <input aria-label="Ownership Type" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.ownership_type} onChange={e => updateField('ownership_type', e.target.value)} />
              </SheetField>
            </motion.div>

            {/* PAGE 2 */}
            <motion.div
              className={`${styles.a4Page} ${activePage !== 2 ? styles.a4PageHidden : ''}`}
              data-page="2"
              style={pageSizeStyle}
              initial={false}
              animate={activePage === 2 ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 8, scale: 0.988 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              inert={activePage !== 2 ? true : undefined}
            >
              <img src="/templates/form20-page-2.png" alt="Form 20 Page 2" className={styles.templateImg} />

              <SheetField {...dragBind('duration_of_stay', 456, 749.6, 96)}>
                <input aria-label="Duration of stay" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.duration_of_stay} onChange={e => updateField('duration_of_stay', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('mobile_number', 456, 733.4, 96)}>
                <input aria-label="Mobile number" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.mobile_number} onChange={e => updateField('mobile_number', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('pan_number', 456, 717.5, 96)}>
                <input aria-label="PAN number" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.pan_number} onChange={e => updateField('pan_number', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('place_of_birth', 456, 701.4, 96)}>
                <input aria-label="Place of birth" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.place_of_birth} onChange={e => updateField('place_of_birth', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('migration_year', 456, 685.2, 96)}>
                <input aria-label="Migration year" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.migration_year} onChange={e => updateField('migration_year', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('nominee_name', 456, 669.4, 96)}>
                <input aria-label="Nominee name" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.nominee_name} onChange={e => updateField('nominee_name', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('nominee_relationship', 456, 653.2, 96)}>
                <input aria-label="Nominee relationship" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.nominee_relationship} onChange={e => updateField('nominee_relationship', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('dealer_name_address', 456, 637.1, 108, 36, 'area')}>
                <textarea aria-label="Dealer Name and Address" className={styles.sheetTextarea} value={formData.dealer_name_address} onChange={e => updateField('dealer_name_address', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('ex_army_imported_proof', 456, 592.6, 96)}>
                <input aria-label="Ex-army or imported proof" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.ex_army_imported_proof} onChange={e => updateField('ex_army_imported_proof', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('class_of_vehicle', 456, 531.9, 96)}>
                <input aria-label="Class of vehicle" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.class_of_vehicle} onChange={e => updateField('class_of_vehicle', e.target.value)} />
              </SheetField>

              <SheetField {...dragBind('vc_new', 456, 499.6, 96)}>
                <button type="button" className={styles.conditionChip} onClick={() => toggleCondition('is_new')}>
                  {formData.vehicle_condition.is_new ? '[X] New Vehicle' : '[ ] New Vehicle'}
                </button>
              </SheetField>
              <SheetField {...dragBind('vc_army', 456, 483.7, 96)}>
                <button type="button" className={styles.conditionChip} onClick={() => toggleCondition('is_ex_army')}>
                  {formData.vehicle_condition.is_ex_army ? '[X] Ex-Army' : '—'}
                </button>
              </SheetField>
              <SheetField {...dragBind('vc_imported', 456, 467.6, 96)}>
                <button type="button" className={styles.conditionChip} onClick={() => toggleCondition('is_imported')}>
                  {formData.vehicle_condition.is_imported ? '[X] Imported' : '—'}
                </button>
              </SheetField>

              <SheetField {...dragBind('type_of_body', 456, 435.5, 108)}>
                <input aria-label="Type of body" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.type_of_body} onChange={e => updateField('type_of_body', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('type_of_vehicle', 456, 419.4, 108)}>
                <input aria-label="Type of vehicle" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.type_of_vehicle} onChange={e => updateField('type_of_vehicle', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('maker_name', 456, 403.2, 108)}>
                <input aria-label="Maker's name" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.maker_name} onChange={e => updateField('maker_name', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('mfg_month_year', 456, 387.4, 96)}>
                <input aria-label="Month and year of manufacture" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.mfg_month_year} onChange={e => updateField('mfg_month_year', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('number_of_cylinders', 456, 371.2, 96)}>
                <input aria-label="Number of cylinders" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.number_of_cylinders} onChange={e => updateField('number_of_cylinders', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('horse_power', 456, 355.1, 96)}>
                <input aria-label="Horse power" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.horse_power} onChange={e => updateField('horse_power', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('cubic_capacity', 456, 339.2, 96)}>
                <input aria-label="Cubic capacity" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.cubic_capacity} onChange={e => updateField('cubic_capacity', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('maker_classification_wheelbase', 456, 323.0, 108)}>
                <input aria-label="Maker classification / wheelbase" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.maker_classification_wheelbase} onChange={e => updateField('maker_classification_wheelbase', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('chassis_no', 456, 306.9, 108)}>
                <input aria-label="Chassis No" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.chassis_no} onChange={e => updateField('chassis_no', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('engine_no', 456, 291.0, 108)}>
                <input aria-label="Engine Number" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.engine_no} onChange={e => updateField('engine_no', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('seating_capacity', 456, 260.5, 96)}>
                <input aria-label="Seating capacity" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.seating_capacity} onChange={e => updateField('seating_capacity', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('standing_capacity', 456, 242.1, 96)}>
                <input aria-label="Standing capacity" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.standing_capacity} onChange={e => updateField('standing_capacity', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('sleeper_capacity', 456, 226.1, 96)}>
                <input aria-label="Sleeper capacity" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.sleeper_capacity} onChange={e => updateField('sleeper_capacity', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('fuel_used', 456, 209.8, 96)}>
                <input aria-label="Fuel used" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.fuel_used} onChange={e => updateField('fuel_used', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('unladen_weight', 456, 194.0, 96)}>
                <input aria-label="Unladen weight" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.unladen_weight} onChange={e => updateField('unladen_weight', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('previous_registration', 456, 177.8, 96)}>
                <input aria-label="Previous registration" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.previous_registration} onChange={e => updateField('previous_registration', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('colour', 456, 147.7, 108)}>
                <input aria-label="Colour" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.colour} onChange={e => updateField('colour', e.target.value)} />
              </SheetField>
            </motion.div>

            {/* PAGE 3 */}
            <motion.div
              className={`${styles.a4Page} ${activePage !== 3 ? styles.a4PageHidden : ''}`}
              data-page="3"
              style={pageSizeStyle}
              initial={false}
              animate={activePage === 3 ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 8, scale: 0.988 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              inert={activePage !== 3 ? true : undefined}
            >
              <img src="/templates/form20-page-3.png" alt="Form 20 Page 3" className={styles.templateImg} />

              <SheetField {...dragBind('gross_vehicle_weight_mfg', 272, 611.3, 54)}>
                <input aria-label="GVW Manufacturer" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.gross_vehicle_weight_mfg} onChange={e => updateField('gross_vehicle_weight_mfg', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('gross_vehicle_weight_reg', 214, 595.5, 96)}>
                <input aria-label="GVW Registered" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.gross_vehicle_weight_reg} onChange={e => updateField('gross_vehicle_weight_reg', e.target.value)} />
              </SheetField>

              <SheetField {...dragBind('insurance_cert_cover_no', 438, 261.8, 108)}>
                <input aria-label="Insurance Cover Note No" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.insurance_cert_cover_no} onChange={e => updateField('insurance_cert_cover_no', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('insurance_date', 442, 247.4, 44)}>
                <input aria-label="Insurance Date" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.insurance_date} onChange={e => updateField('insurance_date', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('insurance_company', 496, 247.4, 76)}>
                <input aria-label="Insurance Company" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.insurance_company} onChange={e => updateField('insurance_company', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('insurance_valid_from', 463, 218.8, 40)}>
                <input aria-label="Insurance Valid From" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.insurance_valid_from} onChange={e => updateField('insurance_valid_from', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('insurance_valid_to', 512, 218.8, 56)}>
                <input aria-label="Insurance Valid To" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.insurance_valid_to} onChange={e => updateField('insurance_valid_to', e.target.value)} />
              </SheetField>

              <SheetField {...dragBind('insurance_exempted', 270, 188.3, 110)}>
                <input aria-label="Insurance exemption" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.insurance_exempted} onChange={e => updateField('insurance_exempted', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('prescribed_fee', 280, 172.1, 100)}>
                <input aria-label="Prescribed Fee" className={styles.sheetInput} value={formData.prescribed_fee} onChange={e => updateField('prescribed_fee', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('application_date', 94, 156.2, 78)}>
                <input aria-label="Application Date" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.application_date} onChange={e => updateField('application_date', e.target.value)} />
              </SheetField>

              <SheetField {...dragBind('financier_name', 298, 77.2, 180)}>
                <input
                  aria-label="Hypothecation Financier"
                  className={`${styles.sheetInput} ${styles.sheetInputCompact}`}
                  value={formData.agreement_type === 'none' ? '' : formData.financier_name}
                  onChange={e => {
                    const val = e.target.value;
                    const next: Form20Data = {
                      ...formData,
                      financier_name: val,
                      agreement_type: val.trim() ? 'hypothecation' : 'none',
                    };
                    setFormData(next);
                    scheduleAutoSave(next);
                  }}
                />
              </SheetField>
            </motion.div>

            {/* PAGE 4 */}
            <motion.div
              className={`${styles.a4Page} ${activePage !== 4 ? styles.a4PageHidden : ''}`}
              data-page="4"
              style={pageSizeStyle}
              initial={false}
              animate={activePage === 4 ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 8, scale: 0.988 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              inert={activePage !== 4 ? true : undefined}
            >
              <img src="/templates/form20-page-4.png" alt="Form 20 Page 4" className={styles.templateImg} />

              <SheetField {...dragBind('inspecting_date', 95, 536.3, 88)}>
                <input aria-label="Inspection Date" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.inspecting_date} onChange={e => updateField('inspecting_date', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('inspecting_ref_no', 108, 505.8, 100)}>
                <input aria-label="Inspection Ref No" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.inspecting_ref_no} onChange={e => updateField('inspecting_ref_no', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('inspecting_authority_name', 364, 505.8, 140)}>
                <input aria-label="Inspecting Authority Name" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.inspecting_authority_name} onChange={e => updateField('inspecting_authority_name', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('inspecting_authority_desig', 392, 475.6, 120)}>
                <input aria-label="Inspecting Authority Designation" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.inspecting_authority_desig} onChange={e => updateField('inspecting_authority_desig', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('rto_office_endorsement', 392, 414.6, 120)}>
                <input aria-label="RTO Office Endorsement" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.rto_office_endorsement} onChange={e => updateField('rto_office_endorsement', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('assigned_registration_no', 482, 385.6, 82)}>
                <input aria-label="Assigned Registration Number" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.assigned_registration_no} onChange={e => updateField('assigned_registration_no', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('endorsement_date', 94, 343.2, 85)}>
                <input aria-label="Endorsement Date" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.endorsement_date} onChange={e => updateField('endorsement_date', e.target.value)} />
              </SheetField>
              <SheetField {...dragBind('financier_address', 156, 311.2, 220)}>
                <input aria-label="Financier Address" className={`${styles.sheetInput} ${styles.sheetInputCompact}`} value={formData.financier_address} onChange={e => updateField('financier_address', e.target.value)} />
              </SheetField>
            </motion.div>
          </div>

          <button
            type="button"
            className={styles.pageArrowBtn}
            disabled={activePage >= 4}
            onClick={() => setActivePage(p => Math.min(4, p + 1) as 1 | 2 | 3 | 4)}
            aria-label="Next Form 20 page"
            title="Next page"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>
      </motion.div>
      </div>

      {/* Big Upload Signed Copy action below Form 20 */}
      <div className={styles.bottomUploadBar} data-no-print="true">
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,image/jpeg,image/png"
          onChange={handleUploadSignedChange}
          hidden
        />

        {signedDoc ? (
          <div className={styles.signedAttached}>
            <DocumentPreviewModal
              documentId={signedDoc.id}
              label={`View Signed Form 20 (v${signedDoc.version})`}
              title="Form 20 Signed Copy"
              subtitle={`Customer: ${customerName || 'Registered Owner'}`}
            />
            <button
              type="button"
              className={styles.uploadSignedBtn}
              disabled={isUploadingSigned}
              onClick={() => fileInputRef.current?.click()}
            >
              {isUploadingSigned ? 'Uploading Signed Copy...' : 'Replace Signed Copy'}
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={styles.uploadSignedBtn}
            disabled={isUploadingSigned}
            onClick={() => fileInputRef.current?.click()}
          >
            {isUploadingSigned ? 'Uploading Signed Copy...' : 'Upload Signed Copy (PDF / JPEG)'}
          </button>
        )}

        {uploadMsg && (
          <span className={`${styles.autoSaveBadge} ${uploadMsg.type === 'ok' ? styles.autoSaveSaved : styles.autoSaveError}`}>
            {uploadMsg.text}
          </span>
        )}
      </div>
      </div>
    </MotionConfig>
  );
}
