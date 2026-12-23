'use client';

import { useEffect, useState } from 'react';
import { motion, MotionConfig } from 'framer-motion';
import {
  resolveLedgerScope,
  resolveLedgerViewModel,
  scopeLedgerProps,
  type CustomerFileLedgerProps,
} from './ledger-types';
import { LedgerSide1Cover, LedgerSide2InsideLeft } from './ledger-sides-1-2';
import { LedgerSide3InsideRight, LedgerSide4BackCover } from './ledger-sides-3-4';
import { LedgerDocSets } from './ledger-doc-sets';
import styles from './customer-file-ledger.module.css';

type BookPosition = 'side1' | 'spread' | 'side2' | 'side3' | 'sets' | 'side4';

export function CustomerFileLedger(props: CustomerFileLedgerProps) {
  const compact = Boolean(props.compact);
  const scope = resolveLedgerScope(props.viewerRole);
  const scopedProps = scopeLedgerProps(props);
  const vm = resolveLedgerViewModel(scopedProps);

  const tabs: Array<{ key: BookPosition; label: string }> = [];
  if (scope.showSide1) {
    tabs.push({ key: 'side1', label: compact ? '1 · Cover' : 'Side 1 · Front Cover' });
  }
  if (!compact && scope.showSide2 && scope.showSide3) {
    tabs.push({ key: 'spread', label: 'Inside Spread (Sides 2 & 3)' });
  } else {
    if (scope.showSide2) {
      const side2Label =
        scope.side2Mode === 'cashier_receipts'
          ? 'Receipts Ledger'
          : scope.side2Mode === 'accessories_only'
          ? 'Accessories Ledger'
          : compact
          ? '2 · Ledger'
          : 'Side 2 · Customer Ledger';
      tabs.push({ key: 'side2', label: side2Label });
    }
    if (scope.showSide3) {
      tabs.push({ key: 'side3', label: compact ? '3 · Calc & P&L' : 'Side 3 · Commercial P&L' });
    }
  }
  if (scope.showSets && scope.allowedSets.length > 0) {
    tabs.push({ key: 'sets', label: compact ? 'Bound Sets' : 'Bound Doc Sets' });
  }
  if (scope.showSide4) {
    tabs.push({ key: 'side4', label: compact ? '4 · Back' : 'Side 4 · Back Cover' });
  }

  const preferredInitial: BookPosition =
    !compact && scope.defaultPosition === 'spread' && (!scope.showSide2 || !scope.showSide3)
      ? scope.showSide2
        ? 'side2'
        : 'side1'
      : compact && scope.defaultPosition === 'spread'
      ? 'side1'
      : scope.defaultPosition;

  const initialPos = tabs.some(t => t.key === preferredInitial)
    ? preferredInitial
    : tabs[0]?.key || 'side1';

  const [position, setPosition] = useState<BookPosition>(initialPos);
  const activePos = tabs.some(t => t.key === position) ? position : initialPos;

  return (
    <MotionConfig reducedMotion="user">
      <div className={styles.root}>
        <div className={styles.bookToolbar}>
          <div className={styles.viewTabs} role="tablist" aria-label="Customer File Sides">
            {tabs.map(t => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={activePos === t.key}
                className={`${styles.viewTabBtn} ${activePos === t.key ? styles.viewTabBtnActive : ''}`}
                onClick={() => setPosition(t.key)}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className={styles.toolbarRight}>
            <span style={{ fontSize: 11, fontWeight: 600, color: '#64748b', padding: '0 6px' }}>
              {scope.role} Scope
            </span>
            {props.onExpandBook && (
              <button
                type="button"
                className={styles.expandBtn}
                onClick={props.onExpandBook}
                title="Open cardboard book in full view"
              >
                Full View ↗
              </button>
            )}
          </div>
        </div>

        <div className={`${styles.deskStage} ${compact ? styles.deskStageCompact : ''}`}>
          {activePos === 'side1' && scope.showSide1 && (
            <motion.div
              key="book-side1"
              className={styles.bookSingleWrap}
              initial={{ opacity: 0, rotateY: -10, scale: 0.99 }}
              animate={{ opacity: 1, rotateY: 0, scale: 1 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              style={{ transformOrigin: 'left center' }}
            >
              <LedgerSide1Cover props={scopedProps} vm={vm} />
            </motion.div>
          )}

          {activePos === 'spread' && scope.showSide2 && scope.showSide3 && (
            <motion.div
              key="book-spread"
              className={styles.bookSpreadWrap}
              initial={{ opacity: 0, rotateX: 2, scale: 0.99 }}
              animate={{ opacity: 1, rotateX: 0, scale: 1 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              <LedgerSide2InsideLeft props={scopedProps} vm={vm} scope={scope} inSpread />
              <div className={styles.spreadSpineGutter}>
                {scope.showSets && scope.allowedSets.length > 0 && (
                  <button
                    type="button"
                    className={styles.spineSetsHandleBtn}
                    onClick={() => setPosition('sets')}
                    title="Open document sets pinned inside the middle spine"
                  >
                    Doc Sets
                  </button>
                )}
              </div>
              <LedgerSide3InsideRight props={scopedProps} vm={vm} inSpread />
            </motion.div>
          )}

          {activePos === 'side2' && scope.showSide2 && (
            <motion.div
              key="book-side2"
              className={styles.bookSingleWrap}
              initial={{ opacity: 0, rotateY: 8 }}
              animate={{ opacity: 1, rotateY: 0 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              <LedgerSide2InsideLeft props={scopedProps} vm={vm} scope={scope} />
            </motion.div>
          )}

          {activePos === 'side3' && scope.showSide3 && (
            <motion.div
              key="book-side3"
              className={styles.bookSingleWrap}
              initial={{ opacity: 0, rotateY: 8 }}
              animate={{ opacity: 1, rotateY: 0 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              <LedgerSide3InsideRight props={scopedProps} vm={vm} />
            </motion.div>
          )}

          {activePos === 'sets' && scope.showSets && scope.allowedSets.length > 0 && (
            <motion.div
              key="book-sets"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              <LedgerDocSets props={scopedProps} vm={vm} scope={scope} />
            </motion.div>
          )}

          {activePos === 'side4' && scope.showSide4 && (
            <motion.div
              key="book-side4"
              className={styles.bookSingleWrap}
              initial={{ opacity: 0, rotateY: 10, scale: 0.99 }}
              animate={{ opacity: 1, rotateY: 0, scale: 1 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              style={{ transformOrigin: 'right center' }}
            >
              <LedgerSide4BackCover props={scopedProps} vm={vm} />
            </motion.div>
          )}
        </div>
      </div>
    </MotionConfig>
  );
}

export function CustomerFileLedgerModal({
  label = 'Customer File Ledger',
  ...ledgerProps
}: CustomerFileLedgerProps & { label?: string }) {
  const [open, setOpen] = useState(false);
  const scope = resolveLedgerScope(ledgerProps.viewerRole);

  useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [open]);

  return (
    <>
      <button type="button" className={styles.modalTriggerBtn} onClick={() => setOpen(true)}>
        {label}
      </button>

      {open && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="Physical Customer File Ledger"
          onClick={() => setOpen(false)}
        >
          <div className={styles.modalSheet} onClick={e => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div className={styles.modalTitleWrap}>
                <h2>Nippon Toyota — Customer File Ledger</h2>
                <p>{scope.label}</p>
              </div>
              <button type="button" className={styles.modalCloseBtn} onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
            <div className={styles.modalBody}>
              <CustomerFileLedger {...ledgerProps} compact={false} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
