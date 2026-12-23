'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { bookingData } from '@/modules/bookings/fields';
import { saveBoExtraFormData } from '@/modules/back-office/actions';
import {
  EXTRA_FORM_DEFS,
  getDefaultExtraFormValues,
  resolveExtraFormOverlayText,
  type ExtraFormKey,
  type ExtraFormsDataMap,
  type ExtraFormValues,
} from '@/modules/back-office/extra-forms';
import type { Form20Data } from '@/modules/back-office/form20-types';
import {
  FORM20_PAGE_H,
  FORM20_PAGE_W,
  form20FieldPosStyle,
  type FieldOffset,
} from '@/modules/back-office/form20-layout';
import type { Json } from '@/lib/database.types';
import { bookingDocumentsEndpoint } from '@/lib/role-url';
import styles from './form20-inline-editor.module.css';

interface DragSession {
  pointerId: number;
  startX: number;
  startY: number;
  pageW: number;
  pageH: number;
  baseDx: number;
  baseDy: number;
  lastDx: number;
  lastDy: number;
}

function ExtraSheetField({
  id,
  x,
  y,
  w,
  offsets,
  isDragging,
  onDragStart,
  onDragEnd,
  onMove,
  children,
}: {
  id: string;
  x: number;
  y: number;
  w: number;
  offsets?: Record<string, FieldOffset>;
  isDragging: boolean;
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
  onMove: (id: string, next: FieldOffset | null, commit: boolean) => void;
  children: React.ReactNode;
}) {
  const dragRef = useRef<DragSession | null>(null);
  const offset = offsets?.[id];
  const posStyle = form20FieldPosStyle(x, y, w, offset);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    const pageEl = e.currentTarget.closest('[data-page]') as HTMLElement | null;
    if (!pageEl) return;
    const rect = pageEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    e.preventDefault();
    e.stopPropagation();
    const baseDx = offset?.dx ?? 0;
    const baseDy = offset?.dy ?? 0;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      pageW: rect.width,
      pageH: rect.height,
      baseDx,
      baseDy,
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

const INK_COLORS = [
  { label: 'Black ink', value: '#111827' },
  { label: 'Blue ink', value: '#0f3a96' },
  { label: 'Charcoal ink', value: '#374151' },
] as const;

const SIZE_STEPS = [0.84, 0.92, 1.0, 1.12, 1.24] as const;
const ZOOM_STEPS = [0.75, 0.9, 1.0, 1.15, 1.3] as const;
const BASE_SHEET_PX = 720;
const HANDWRITTEN_FONT = '"Kalam", "Bradley Hand", "Segoe Print", cursive';
const CLEAN_PRINT_FONT = '"Helvetica Neue", Arial, sans-serif';
const PRINT_STATE_EVENT = 'filesdigi-extra-form-printed';

function getPrintStorageKey(formKey: ExtraFormKey, bookingId: string) {
  return `filesdigi.${formKey}.printed.${bookingId}`;
}

function subscribePrintState(cb: () => void) {
  window.addEventListener('storage', cb);
  window.addEventListener(PRINT_STATE_EVENT, cb);
  return () => {
    window.removeEventListener('storage', cb);
    window.removeEventListener(PRINT_STATE_EVENT, cb);
  };
}

function markExtraFormPrinted(formKey: ExtraFormKey, bookingId: string) {
  try {
    window.localStorage.setItem(getPrintStorageKey(formKey, bookingId), '1');
    window.dispatchEvent(new Event(PRINT_STATE_EVENT));
  } catch {
    // Ignore storage quota errors
  }
}

function useExtraFormPrinted(formKey: ExtraFormKey, bookingId: string): boolean {
  return useSyncExternalStore(
    subscribePrintState,
    () => {
      try {
        return window.localStorage.getItem(getPrintStorageKey(formKey, bookingId)) === '1';
      } catch {
        return false;
      }
    },
    () => false,
  );
}

function resolveWritableFieldId(formKey: ExtraFormKey, overlayId: string): string {
  if (formKey === 'form21' && (overlayId === 'buyer_name_delivery' || overlayId === 'buyer_name_part4')) {
    return 'buyer_name';
  }
  return overlayId;
}

interface BoExtraFormEditorProps {
  formKey: ExtraFormKey;
  bookingId: string;
  revision: number;
  bookingDataRaw: Json;
  allocationRef?: string | null;
  branchName?: string | null;
  customerName?: string | null;
  savedForm20?: Partial<Form20Data> | null;
  savedFormsData?: ExtraFormsDataMap | null;
  signedDoc?: { id: string; version: number } | null;
  onBack: () => void;
  splitMode?: boolean;
  onSavedExtraForm?: (key: ExtraFormKey, saved: ExtraFormValues) => void;
}

export function BoExtraFormEditor({
  formKey,
  bookingId,
  revision,
  bookingDataRaw,
  allocationRef,
  branchName,
  customerName,
  savedForm20,
  savedFormsData,
  signedDoc,
  onBack,
  splitMode = false,
  onSavedExtraForm,
}: BoExtraFormEditorProps) {
  const router = useRouter();
  const def = EXTRA_FORM_DEFS[formKey];
  const parsedBooking = bookingData(bookingDataRaw);
  const savedForThisForm = savedFormsData?.[formKey];

  const [formValues, setFormValues] = useState<ExtraFormValues>(() =>
    getDefaultExtraFormValues(formKey, parsedBooking, allocationRef, branchName, savedForm20, savedFormsData)
  );
  const [prevSyncKey, setPrevSyncKey] = useState(() =>
    JSON.stringify([formKey, savedForThisForm ?? null, savedForm20 ?? null, bookingDataRaw, allocationRef ?? null, branchName ?? null])
  );
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    savedForThisForm ? 'saved' : 'idle'
  );
  const [saveError, setSaveError] = useState('');
  const [activeView, setActiveView] = useState<'form' | 'preview'>('form');
  const [inkColor, setInkColor] = useState<string>(INK_COLORS[0].value);
  const [sizeIdx, setSizeIdx] = useState<number>(2);
  const [zoomIdx, setZoomIdx] = useState<number>(2);
  const [fontMode, setFontMode] = useState<'handwritten' | 'print'>('handwritten');
  const [activePage, setActivePage] = useState<number>(1);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [isUploadingSigned, setIsUploadingSigned] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [stepPopup, setStepPopup] = useState<'need_print' | 'already_printed' | null>(null);

  const hasPrinted = useExtraFormPrinted(formKey, bookingId);
  const autoSaveTimerRef = useRef<number | null>(null);
  const cleanupTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const formContainerRef = useRef<HTMLDivElement | null>(null);
  const pageFrameRef = useRef<HTMLDivElement | null>(null);
  const latestFormDataRef = useRef(formValues);
  const pendingSaveRef = useRef(false);

  const currentSyncKey = JSON.stringify([
    formKey,
    savedForThisForm ?? null,
    savedForm20 ?? null,
    bookingDataRaw,
    allocationRef ?? null,
    branchName ?? null,
  ]);
  if (currentSyncKey !== prevSyncKey) {
    setPrevSyncKey(currentSyncKey);
    if (saveState !== 'saving') {
      const nextValues = getDefaultExtraFormValues(
        formKey,
        parsedBooking,
        allocationRef,
        branchName,
        savedForm20,
        savedFormsData
      );
      setFormValues(nextValues);
      setSaveState(savedForThisForm ? 'saved' : 'idle');
      setSaveError('');
      setActivePage(1);
    }
  }

  useEffect(() => {
    latestFormDataRef.current = formValues;
  }, [formValues]);

  useEffect(() => {
    const scrollPane = rootRef.current?.closest('[data-bo-scroll-pane="true"]');
    scrollPane?.scrollTo({ top: 0 });
  }, [activeView, activePage, formKey]);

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

  const persistFormData = async (snapshot: ExtraFormValues) => {
    pendingSaveRef.current = false;
    setSaveState('saving');
    setSaveError('');
    try {
      const res = await saveBoExtraFormData(bookingId, formKey, snapshot);
      if (res.success) {
        onSavedExtraForm?.(formKey, snapshot);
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

  const scheduleAutoSave = (nextSnapshot: ExtraFormValues) => {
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

  const updateField = (fieldId: string, value: string) => {
    const targetId = resolveWritableFieldId(formKey, fieldId);
    const next: ExtraFormValues = { ...formValues, [targetId]: value };
    setFormValues(next);
    scheduleAutoSave(next);
  };

  const handleMoveField = (id: string, nextOffset: FieldOffset | null, commit: boolean) => {
    setFormValues(prev => {
      const nextOffsets = { ...(prev.field_offsets || {}) };
      if (!nextOffset || (Math.abs(nextOffset.dx) < 0.25 && Math.abs(nextOffset.dy) < 0.25)) {
        delete nextOffsets[id];
      } else {
        nextOffsets[id] = nextOffset;
      }
      const next: ExtraFormValues = { ...prev, field_offsets: nextOffsets };
      latestFormDataRef.current = next;
      if (commit) {
        scheduleAutoSave(next);
      }
      return next;
    });
  };

  const handleResetAllPositions = () => {
    const next: ExtraFormValues = { ...formValues, field_offsets: {} };
    setFormValues(next);
    scheduleAutoSave(next);
  };

  const pageNumbers = Array.from({ length: def.pageCount }, (_, idx) => idx + 1);

  const executePrint = async () => {
    if (pendingSaveRef.current || saveState === 'idle') {
      if (autoSaveTimerRef.current) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      void persistFormData(latestFormDataRef.current);
    }
    markExtraFormPrinted(formKey, bookingId);
    document.body.setAttribute('data-printing-form20', 'true');

    try {
      await Promise.race([
        Promise.all(
          pageNumbers.map(
            num =>
              new Promise<void>(resolve => {
                const img = new window.Image();
                img.onload = () => {
                  if (typeof img.decode === 'function') {
                    img.decode().catch(() => undefined).finally(resolve);
                  } else {
                    resolve();
                  }
                };
                img.onerror = () => resolve();
                img.src = `/templates/${def.pageImagePrefix}-${num}.png`;
              })
          )
        ),
        new Promise<void>(resolve => window.setTimeout(resolve, 1200)),
      ]);
    } catch {
      // Proceed to print even if pre-decode check is skipped
    }

    const cleanup = () => {
      document.body.removeAttribute('data-printing-form20');
      if (cleanupTimerRef.current) {
        window.clearTimeout(cleanupTimerRef.current);
        cleanupTimerRef.current = null;
      }
    };

    window.addEventListener('afterprint', cleanup, { once: true });
    cleanupTimerRef.current = window.setTimeout(cleanup, 15000);

    window.requestAnimationFrame(() => {
      window.print();
    });
  };

  const handlePrintClick = () => {
    if (hasPrinted || signedDoc) {
      setStepPopup('already_printed');
      return;
    }
    void executePrint();
  };

  const handleUploadClick = () => {
    if (!hasPrinted && !signedDoc) {
      setStepPopup('need_print');
      return;
    }
    fileInputRef.current?.click();
  };

  const handleSwitchView = (nextView: 'form' | 'preview') => {
    setActiveView(nextView);
    if (nextView === 'preview' && saveState === 'idle' && !pendingSaveRef.current) {
      void persistFormData(latestFormDataRef.current);
    }
  };

  const handleFormEnterAdvance = (e: React.KeyboardEvent<HTMLDivElement>, scope: 'form' | 'preview') => {
    const target = e.target as HTMLElement | null;
    if (!target || target.tagName !== 'INPUT' || (target as HTMLInputElement).type === 'checkbox') return;
    if (e.key !== 'Enter') return;
    e.preventDefault();

    const container = scope === 'form' ? formContainerRef.current : pageFrameRef.current;
    if (!container) return;

    const allFields = Array.from(
      container.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        'input:not([type="checkbox"]), select, textarea'
      )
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
      const pageNum = Number(pageEl?.getAttribute('data-page'));
      if (pageNum >= 1 && pageNum <= def.pageCount) setActivePage(pageNum);
    }
    window.requestAnimationFrame(() => {
      nextEl.focus();
      nextEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    });
  };

  const shortcutHandlersRef = useRef({ handlePrint: executePrint, activeView, pageCount: def.pageCount });
  useEffect(() => {
    shortcutHandlersRef.current = { handlePrint: executePrint, activeView, pageCount: def.pageCount };
  });

  useEffect(() => {
    if (!stepPopup) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStepPopup(null);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [stepPopup]);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );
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
          setActivePage(p => Math.max(1, p - 1));
          return;
        }
        if ((e.altKey || !inEditable) && e.key === 'ArrowRight') {
          e.preventDefault();
          setActivePage(p => Math.min(shortcutHandlersRef.current.pageCount, p + 1));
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
    body.set('kind', formKey);
    body.set('file', file);
    try {
      const res = await fetch(bookingDocumentsEndpoint('bo'), { method: 'POST', body });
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

  const offsets = formValues.field_offsets;
  const hasCustomPositions = Boolean(offsets && Object.keys(offsets).length > 0);
  const zoom = ZOOM_STEPS[zoomIdx];
  const sheetPx = Math.round(BASE_SHEET_PX * zoom);
  const pageSizeStyle: React.CSSProperties = {
    maxWidth: `${sheetPx}px`,
    minWidth: zoom > 1 ? `${sheetPx}px` : undefined,
  };

  const dragBind = (id: string, x: number, y: number, w: number) => ({
    id,
    x,
    y,
    w,
    offsets,
    isDragging: draggingId === id,
    onDragStart: setDraggingId,
    onDragEnd: () => setDraggingId(null),
    onMove: handleMoveField,
  });

  return (
    <MotionConfig reducedMotion="user">
      <div ref={rootRef} className={styles.root} data-print-passthrough="true">
        {/* Sticky Header Bar */}
        <div className={styles.toolbar} data-no-print="true">
          <div className={`${styles.toolbarTopRow} ${splitMode ? styles.toolbarTopRowCompact : ''}`}>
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
                <h2>{def.code}</h2>
              </div>
            </div>

            <div className={styles.toolbarCenter}>
              <div className={styles.viewTabs} role="tablist" aria-label={`${def.code} view`}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeView === 'form'}
                  className={`${styles.viewTabBtn} ${activeView === 'form' ? styles.viewTabBtnActive : ''}`}
                  onClick={() => handleSwitchView('form')}
                >
                  {activeView === 'form' && (
                    <motion.span
                      layoutId={`extra-form-view-pill-${formKey}-${bookingId}`}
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
                  onClick={() => handleSwitchView('preview')}
                >
                  {activeView === 'preview' && (
                    <motion.span
                      layoutId={`extra-form-view-pill-${formKey}-${bookingId}`}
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
                    <span>Preview {def.code}</span>
                  </span>
                </button>
              </div>
            </div>

            <div className={styles.toolbarActions}>
              {saveState === 'error' && (
                <span className={`${styles.autoSaveBadge} ${styles.autoSaveError}`} aria-live="polite">
                  <span className={styles.autoSaveDot} aria-hidden="true" />
                  {saveError || 'Save failed'}
                </span>
              )}

              {uploadMsg && (
                <span
                  className={`${styles.autoSaveBadge} ${uploadMsg.type === 'ok' ? styles.autoSaveSaved : styles.autoSaveError}`}
                  aria-live="polite"
                >
                  {uploadMsg.text}
                </span>
              )}

              {signedDoc && (
                <DocumentPreviewModal
                  documentId={signedDoc.id}
                  label={`View Signed (v${signedDoc.version})`}
                  title={`${def.code} Signed Copy`}
                  subtitle={`Customer: ${customerName || 'Registered Owner'}`}
                />
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,image/jpeg,image/png"
                onChange={handleUploadSignedChange}
                hidden
              />

              <button
                type="button"
                className={`${styles.toolbarActionBtn} ${!hasPrinted && !signedDoc ? styles.actionGreen : styles.actionMuted}`}
                onClick={handlePrintClick}
                title={
                  hasPrinted || signedDoc
                    ? 'Already printed in A4 (click for options)'
                    : `Print ${def.code} in A4 (Ctrl/Cmd + P)`
                }
              >
                Print A4
              </button>

              <button
                type="button"
                className={`${styles.toolbarActionBtn} ${hasPrinted || signedDoc ? styles.actionGreen : styles.actionMuted}`}
                disabled={isUploadingSigned}
                onClick={handleUploadClick}
                title={
                  !hasPrinted && !signedDoc
                    ? `Print A4 first before uploading signed ${def.code}`
                    : signedDoc
                    ? `Upload a newer signed copy of ${def.code}`
                    : `Upload signed ${def.code} PDF or JPEG`
                }
              >
                {isUploadingSigned
                  ? 'Uploading...'
                  : signedDoc
                  ? 'Replace Signed'
                  : 'Upload Signed'}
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
                    <div className={styles.pageDotsBar} aria-label={`${def.code} Pages`}>
                      {pageNumbers.map(num => (
                        <button
                          key={num}
                          type="button"
                          className={`${styles.pageDotBtn} ${activePage === num ? styles.pageDotBtnActive : ''}`}
                          onClick={() => setActivePage(num)}
                          aria-current={activePage === num ? 'page' : undefined}
                        >
                          {activePage === num && (
                            <motion.span
                              layoutId={`extra-form-page-pill-${formKey}-${bookingId}`}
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

        <div className={styles.viewStage} data-print-passthrough="true">
          {/* Edit Details View */}
          {activeView === 'form' && (
            <motion.div
              ref={formContainerRef}
              key={`edit-${formKey}`}
              className={styles.structuredForm}
              data-no-print="true"
              onKeyDown={e => handleFormEnterAdvance(e, 'form')}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {def.sections.map((section, sectionIdx) => (
                <section key={section.title} className={styles.formSectionBlock} aria-label={section.title}>
                  <div className={styles.sectionTitleRow}>
                    <h3>{section.title}</h3>
                    {sectionIdx === 0 && !splitMode && (
                      <span className={styles.sectionHint}>{def.title} · Auto-mapped to A4 template</span>
                    )}
                  </div>

                  <div className={styles.fieldGrid}>
                    {section.fields.map(field => {
                      const rawVal = formValues[field.id];
                      const val = typeof rawVal === 'string' ? rawVal : '';
                      return (
                        <label
                          key={field.id}
                          className={`${styles.fieldLabel} ${field.span2 ? styles.fieldSpan2 : ''}`}
                        >
                          <span className={styles.fieldLabelText}>{field.label}</span>
                          <input
                            className={styles.textControl}
                            value={val}
                            onChange={e => updateField(field.id, e.target.value)}
                            placeholder={field.placeholder || ''}
                          />
                        </label>
                      );
                    })}
                  </div>
                </section>
              ))}
            </motion.div>
          )}

          {/* Live Mapped A4 Sheets Preview & Print */}
          <motion.div
            className={activeView === 'preview' ? styles.sheetsStage : styles.sheetsStageHidden}
            style={
              {
                '--f20-ink': inkColor,
                '--f20-scale': String(SIZE_STEPS[sizeIdx]),
                '--f20-font': fontMode === 'handwritten' ? HANDWRITTEN_FONT : CLEAN_PRINT_FONT,
              } as React.CSSProperties
            }
            data-print-passthrough="true"
            initial={false}
            animate={activeView === 'preview' ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className={styles.pagerRow} data-print-passthrough="true">
              {def.pageCount > 1 && (
                <button
                  type="button"
                  className={styles.pageArrowBtn}
                  disabled={activePage <= 1}
                  onClick={() => setActivePage(p => Math.max(1, p - 1))}
                  aria-label={`Previous ${def.code} page`}
                  title="Previous page"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                </button>
              )}

              <div
                ref={pageFrameRef}
                className={styles.pageFrame}
                onKeyDown={e => handleFormEnterAdvance(e, 'preview')}
                data-print-passthrough="true"
              >
                {pageNumbers.map(pageNum => {
                  const pageOverlays = def.overlays.filter(o => o.page === pageNum);
                  return (
                    <motion.div
                      key={`${formKey}-page-${pageNum}`}
                      className={`${styles.a4Page} ${activePage !== pageNum ? styles.a4PageHidden : ''}`}
                      data-page={String(pageNum)}
                      style={pageSizeStyle}
                      initial={false}
                      animate={
                        activePage === pageNum
                          ? { opacity: 1, y: 0, scale: 1 }
                          : { opacity: 0, y: 8, scale: 0.988 }
                      }
                      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                      inert={activePage !== pageNum ? true : undefined}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/templates/${def.pageImagePrefix}-${pageNum}.png`}
                        alt={`${def.code} Page ${pageNum}`}
                        className={styles.templateImg}
                      />

                      {pageOverlays.map(spec => {
                        const textVal = resolveExtraFormOverlayText(formKey, formValues, spec.id);
                        return (
                          <ExtraSheetField key={spec.id} {...dragBind(spec.id, spec.x, spec.y, spec.w)}>
                            <input
                              aria-label={spec.id.replace(/_/g, ' ')}
                              className={`${styles.sheetInput} ${spec.compact ? styles.sheetInputCompact : ''}`}
                              value={textVal}
                              onChange={e => updateField(spec.id, e.target.value)}
                            />
                          </ExtraSheetField>
                        );
                      })}
                    </motion.div>
                  );
                })}
              </div>

              {def.pageCount > 1 && (
                <button
                  type="button"
                  className={styles.pageArrowBtn}
                  disabled={activePage >= def.pageCount}
                  onClick={() => setActivePage(p => Math.min(def.pageCount, p + 1))}
                  aria-label={`Next ${def.code} page`}
                  title="Next page"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              )}
            </div>
          </motion.div>
        </div>

        <AnimatePresence>
          {stepPopup && (
            <motion.div
              className={styles.stepPopupBackdrop}
              data-no-print="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => setStepPopup(null)}
            >
              <motion.div
                className={styles.stepPopupCard}
                role="dialog"
                aria-modal="true"
                aria-labelledby={`step-popup-title-${formKey}-${bookingId}`}
                initial={{ opacity: 0, scale: 0.96, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 8 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                onClick={e => e.stopPropagation()}
              >
                <div
                  className={`${styles.stepPopupIcon} ${
                    stepPopup === 'already_printed' ? styles.stepPopupIconDone : styles.stepPopupIconInfo
                  }`}
                >
                  {stepPopup === 'already_printed' ? (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  ) : (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="6 9 6 2 18 2 18 9" />
                      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                      <rect x="6" y="14" width="12" height="8" />
                    </svg>
                  )}
                </div>

                <h3 id={`step-popup-title-${formKey}-${bookingId}`} className={styles.stepPopupTitle}>
                  {stepPopup === 'already_printed'
                    ? 'A4 Printout Already Taken'
                    : `Print ${def.code} in A4 First`}
                </h3>

                <p className={styles.stepPopupText}>
                  {stepPopup === 'already_printed'
                    ? signedDoc
                      ? `${def.code} printout was already taken and signed copy v${signedDoc.version} is uploaded. Need another printout?`
                      : `A4 printout has already been taken for ${def.code}. Next step is to collect signatures and click Upload Signed.`
                    : `Print ${def.code} in A4 and collect signatures before uploading the signed scan.`}
                </p>

                <div className={styles.stepPopupActions}>
                  {stepPopup === 'already_printed' ? (
                    <>
                      <button
                        type="button"
                        className={styles.stepPopupSecondary}
                        onClick={() => {
                          setStepPopup(null);
                          void executePrint();
                        }}
                      >
                        Print Again
                      </button>
                      <button
                        type="button"
                        className={styles.stepPopupPrimary}
                        onClick={() => setStepPopup(null)}
                      >
                        Got it
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={styles.stepPopupSecondary}
                        onClick={() => setStepPopup(null)}
                      >
                        Close
                      </button>
                      <button
                        type="button"
                        className={styles.stepPopupGreen}
                        onClick={() => {
                          setStepPopup(null);
                          void executePrint();
                        }}
                      >
                        Print A4 Now
                      </button>
                    </>
                  )}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
