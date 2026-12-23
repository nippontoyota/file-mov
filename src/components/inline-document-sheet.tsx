'use client';

import { useEffect, useState } from 'react';
import styles from './inline-document-sheet.module.css';

interface InlineDocumentSheetProps {
  documentId?: string | null;
  localUrl?: string | null;
  localIsPdf?: boolean;
  title: string;
  height?: number;
  bare?: boolean;
}

export function InlineDocumentSheet({
  documentId,
  localUrl,
  localIsPdf = false,
  title,
  height = 540,
  bare = false,
}: InlineDocumentSheetProps) {
  const [fetched, setFetched] = useState<{
    forId: string | null;
    error: string | null;
    objectUrl: string | null;
    isPdf: boolean;
  }>({
    forId: null,
    error: null,
    objectUrl: null,
    isPdf: false,
  });

  useEffect(() => {
    if (localUrl || !documentId) return;

    let active = true;
    let url: string | null = null;

    fetch(`/api/booking-documents/${documentId}`)
      .then(async res => {
        if (!res.ok) throw new Error('Unable to load document');
        const blob = await res.blob();
        if (!active) return;
        url = URL.createObjectURL(blob);
        setFetched({
          forId: documentId,
          error: null,
          objectUrl: url,
          isPdf: blob.type.includes('pdf'),
        });
      })
      .catch(err => {
        if (active) {
          setFetched({
            forId: documentId,
            error: err instanceof Error ? err.message : 'Unable to load document',
            objectUrl: null,
            isPdf: false,
          });
        }
      });

    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [documentId, localUrl]);

  const activeUrl = localUrl || (fetched.forId === documentId ? fetched.objectUrl : null);
  const activeIsPdf = localUrl ? localIsPdf : fetched.isPdf;
  const activeError = localUrl ? null : (fetched.forId === documentId ? fetched.error : null);
  const isLoading = !localUrl && Boolean(documentId) && fetched.forId !== documentId;

  return (
    <div className={bare ? styles.sheetBare : styles.sheet}>
      {isLoading && <div className={styles.status}>Loading {title}...</div>}
      {!isLoading && activeError && <div className={styles.status}>{activeError}</div>}
      {!isLoading && !activeError && activeUrl && (
        activeIsPdf ? (
          <iframe
            src={`${activeUrl}#toolbar=0&view=FitH`}
            className={styles.pdf}
            style={{ height: `${height}px` }}
            title={title}
          />
        ) : (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={activeUrl}
            alt={title}
            className={styles.img}
            style={{ maxHeight: `${Math.max(height, 640)}px` }}
          />
        )
      )}
    </div>
  );
}
