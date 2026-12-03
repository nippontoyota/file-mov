'use client';

import React, { createContext, useContext, useEffect, useState, useRef } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import type { ToastItem, ToastType } from './toast.types';
import { toastManager, toast } from './toast-manager';
import { SuccessIcon, ErrorIcon, InfoIcon, WarningIcon, CloseIcon } from './toast-icons';
import { UrlToastListener } from './url-toast-listener';
import styles from './toast.module.css';

interface ToastContextValue {
  toasts: ToastItem[];
  dismiss: (id: string) => void;
  show: (type: ToastType, message: string, title?: string, duration?: number) => string;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      toasts: [],
      dismiss: toast.dismiss,
      show: (type: ToastType, message: string, title?: string, duration?: number) =>
        toastManager.show(type, message, title, duration),
      success: toast.success,
      error: toast.error,
      info: toast.info,
      warning: toast.warning,
    };
  }
  return {
    ...ctx,
    success: toast.success,
    error: toast.error,
    info: toast.info,
    warning: toast.warning,
  };
}

function ToastItemCard({ item, onDismiss }: { item: ToastItem; onDismiss: (id: string) => void }) {
  const [isPaused, setIsPaused] = useState(false);
  const remainingTimeRef = useRef(item.duration || 3600);
  const startTimeRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (isPaused) {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (startTimeRef.current > 0) {
        remainingTimeRef.current -= Date.now() - startTimeRef.current;
      }
    } else {
      startTimeRef.current = Date.now();
      timerRef.current = setTimeout(() => {
        onDismiss(item.id);
      }, Math.max(400, remainingTimeRef.current));
    }

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [isPaused, item.id, onDismiss]);

  const iconClass =
    item.type === 'success'
      ? styles.iconSuccess
      : item.type === 'error'
      ? styles.iconError
      : item.type === 'warning'
      ? styles.iconWarning
      : styles.iconInfo;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 14, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.96 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className={`${styles.toast} ${item.type === 'error' ? styles.toastError : ''}`}
      role={item.type === 'error' ? 'alert' : 'status'}
      aria-live="polite"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
    >
      <div className={`${styles.iconWrapper} ${iconClass}`}>
        {item.type === 'success' && <SuccessIcon />}
        {item.type === 'error' && <ErrorIcon />}
        {item.type === 'warning' && <WarningIcon />}
        {item.type === 'info' && <InfoIcon />}
      </div>

      <div className={styles.body}>
        {item.title ? (
          <>
            <div className={styles.title}>{item.title}</div>
            {item.message && <div className={styles.message}>{item.message}</div>}
          </>
        ) : (
          <div className={styles.messageOnly}>{item.message}</div>
        )}
      </div>

      <button
        type="button"
        className={styles.closeButton}
        onClick={() => onDismiss(item.id)}
        aria-label="Dismiss notification"
      >
        <CloseIcon />
      </button>
    </motion.div>
  );
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    return toastManager.subscribe(setToasts);
  }, []);

  const dismiss = (id: string) => {
    toastManager.dismiss(id);
  };

  const show = (type: ToastType, message: string, title?: string, duration?: number) => {
    return toastManager.show(type, message, title, duration);
  };

  return (
    <ToastContext.Provider value={{ toasts, dismiss, show }}>
      <MotionConfig reducedMotion="user">
        {children}
        <UrlToastListener />
        <div className={styles.container} aria-label="Notifications" role="region">
          <AnimatePresence initial={false} mode="popLayout">
            {toasts.map(item => (
              <ToastItemCard key={item.id} item={item} onDismiss={dismiss} />
            ))}
          </AnimatePresence>
        </div>
      </MotionConfig>
    </ToastContext.Provider>
  );
}
