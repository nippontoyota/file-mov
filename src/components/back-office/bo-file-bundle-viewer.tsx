'use client';

import { useEffect, useState } from 'react';
import { ObfDocumentSheet, type SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import { bookingData } from '@/modules/bookings/fields';
import { getDefaultForm20Data, type Form20Data } from '@/modules/back-office/form20-types';
import {
  FORM20_OVERLAY_SPECS,
  form20AreaPosStyle,
  form20FieldPosStyle,
} from '@/modules/back-office/form20-layout';
import type { Json } from '@/lib/database.types';
import styles from './bo-file-bundle-viewer.module.css';

interface PaymentSummary {
  amount: number | string;
  payment_method?: string;
  reference_no?: string;
  receipt_no?: string | null;
  status?: string;
  created_at?: string;
}

interface BookingSummary {
  id: string;
  customer_id?: string | null;
  so_name?: string | null;
  data: Json;
  branches?: { name: string } | null;
  teams?: { name: string } | null;
}

interface BoFileBundleViewerProps {
  booking: BookingSummary;
  advancePayment?: PaymentSummary | null;
  submission?: SubmissionInfo | null;
  aadhaarDoc?: { id: string } | null;
  panDoc?: { id: string } | null;
  form20Doc?: { id: string; version?: number } | null;
  insurancePolicyDoc?: { id: string; version?: number } | null;
  vehicleInvoiceDoc?: { id: string; version?: number } | null;
  roadTaxDoc?: { id: string; version?: number } | null;
  savedForm20?: Partial<Form20Data> | null;
  branchName?: string | null;
}

function InlineVaultDocSheet({
  documentId,
  title,
}: {
  documentId: string;
  title: string;
}) {
  const [docState, setDocState] = useState<{
    loading: boolean;
    error: string | null;
    objectUrl: string | null;
    isPdf: boolean;
  }>({
    loading: true,
    error: null,
    objectUrl: null,
    isPdf: false,
  });

  useEffect(() => {
    let active = true;
    let url: string | null = null;

    fetch(`/api/booking-documents/${documentId}`)
      .then(async res => {
        if (!res.ok) throw new Error('Unable to load document');
        const blob = await res.blob();
        if (!active) return;
        url = URL.createObjectURL(blob);
        setDocState({
          loading: false,
          error: null,
          objectUrl: url,
          isPdf: blob.type.includes('pdf'),
        });
      })
      .catch(err => {
        if (active) {
          setDocState({
            loading: false,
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
  }, [documentId]);

  return (
    <div className={styles.vaultSheet}>
      {docState.loading && (
        <div className={styles.vaultStatus}>Loading {title}...</div>
      )}
      {docState.error && (
        <div className={styles.vaultStatus}>{docState.error}</div>
      )}
      {!docState.loading && !docState.error && docState.objectUrl && (
        docState.isPdf ? (
          <iframe
            src={`${docState.objectUrl}#toolbar=0`}
            className={styles.vaultPdf}
            title={title}
          />
        ) : (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={docState.objectUrl}
            alt={title}
            className={styles.vaultImg}
          />
        )
      )}
    </div>
  );
}

function DummyBundlePage({
  pageNumber,
  label,
}: {
  pageNumber: number;
  label: string;
}) {
  return (
    <div className={styles.pageBlock}>
      <div className={styles.pageCaption}>
        <span>Page {pageNumber} · {label}</span>
      </div>
      <div className={styles.dummySheet}>
        <span className={styles.dummyBadge}>Page {pageNumber}</span>
        <p className={styles.dummyTitle}>{label}</p>
        <p className={styles.dummySub}>
          Placeholder sheet. Exact format and contents will be added here once shared.
        </p>
      </div>
    </div>
  );
}

export function BoFileBundleViewer({
  booking,
  advancePayment,
  submission,
  aadhaarDoc,
  panDoc,
  form20Doc,
  insurancePolicyDoc,
  vehicleInvoiceDoc,
  roadTaxDoc,
  savedForm20,
  branchName,
}: BoFileBundleViewerProps) {
  const hasSavedForm20 = Boolean(savedForm20 && Object.keys(savedForm20).length > 0);
  const resolvedForm20 = hasSavedForm20
    ? getDefaultForm20Data(
        bookingData(booking.data),
        submission?.allocation_ref,
        branchName ?? booking.branches?.name ?? null,
        savedForm20,
      )
    : null;

  return (
    <div className={styles.bundle}>
      {/* Page 1: Order Booking Form */}
      <div className={styles.pageBlock}>
        <div className={styles.pageCaption}>
          <span>Page 1 · Order Booking Form</span>
        </div>
        <ObfDocumentSheet
          booking={booking}
          advancePayment={advancePayment}
          submission={submission}
          compact
        />
      </div>

      {/* Page 2: Dummy Page */}
      <DummyBundlePage pageNumber={2} label="Dummy Page" />

      {/* Page 3: KYC - Aadhaar */}
      <div className={styles.pageBlock}>
        <div className={styles.pageCaption}>
          <span>Page 3 · KYC — Aadhaar Card</span>
        </div>
        {aadhaarDoc ? (
          <InlineVaultDocSheet key={aadhaarDoc.id} documentId={aadhaarDoc.id} title="Aadhaar Card" />
        ) : (
          <div className={styles.vaultSheet}>
            <div className={styles.vaultStatus}>Aadhaar document not uploaded yet</div>
          </div>
        )}
      </div>

      {/* Page 4: KYC - PAN */}
      <div className={styles.pageBlock}>
        <div className={styles.pageCaption}>
          <span>Page 4 · KYC — PAN Card</span>
        </div>
        {panDoc ? (
          <InlineVaultDocSheet key={panDoc.id} documentId={panDoc.id} title="PAN Card" />
        ) : (
          <div className={styles.vaultSheet}>
            <div className={styles.vaultStatus}>PAN document not uploaded yet</div>
          </div>
        )}
      </div>

      {/* Page 5: Second Dummy Page */}
      <DummyBundlePage pageNumber={5} label="Dummy Page" />

      {/* Form 20 (shown once Form 20 has been saved or signed scan uploaded) */}
      {resolvedForm20 && ([1, 2, 3, 4] as const).map(pageNum => {
        const pageFields = FORM20_OVERLAY_SPECS.filter(f => f.page === pageNum);
        const offsets = resolvedForm20.field_offsets;
        return (
          <div key={`bundle-form20-p${pageNum}`} className={styles.pageBlock}>
            <div className={styles.pageCaption}>
              <span>Page {5 + pageNum} · Form 20 (Page {pageNum} of 4)</span>
            </div>
            <div className={styles.form20Sheet}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/templates/form20-page-${pageNum}.png`}
                alt={`Form 20 Page ${pageNum}`}
                className={styles.form20TemplateImg}
              />
              {pageFields.map(field => {
                const text = field.getValue(resolvedForm20);
                if (!text) return null;
                const pos = field.mode === 'area'
                  ? form20AreaPosStyle(field.x, field.y, field.w, field.h ?? 36, offsets?.[field.id])
                  : form20FieldPosStyle(field.x, field.y, field.w, offsets?.[field.id]);
                return (
                  <div key={field.id} className={styles.form20Field} style={pos}>
                    <span
                      className={`${styles.form20Value} ${
                        field.mode === 'area'
                          ? styles.form20ValueArea
                          : field.compact
                          ? styles.form20ValueCompact
                          : ''
                      }`}
                    >
                      {text}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {form20Doc && (
        <div className={styles.pageBlock}>
          <div className={styles.pageCaption}>
            <span>Signed Form 20 Copy{form20Doc.version ? ` (v${form20Doc.version})` : ''}</span>
          </div>
          <InlineVaultDocSheet key={form20Doc.id} documentId={form20Doc.id} title="Signed Form 20" />
        </div>
      )}

      {insurancePolicyDoc && (
        <div className={styles.pageBlock}>
          <div className={styles.pageCaption}>
            <span>Motor Insurance Policy{insurancePolicyDoc.version ? ` (v${insurancePolicyDoc.version})` : ''}</span>
          </div>
          <InlineVaultDocSheet key={insurancePolicyDoc.id} documentId={insurancePolicyDoc.id} title="Insurance Policy Certificate" />
        </div>
      )}

      {vehicleInvoiceDoc && (
        <div className={styles.pageBlock}>
          <div className={styles.pageCaption}>
            <span>Commercial Vehicle Invoice{vehicleInvoiceDoc.version ? ` (v${vehicleInvoiceDoc.version})` : ''}</span>
          </div>
          <InlineVaultDocSheet key={vehicleInvoiceDoc.id} documentId={vehicleInvoiceDoc.id} title="Commercial Vehicle Tax Invoice" />
        </div>
      )}

      {roadTaxDoc && (
        <div className={styles.pageBlock}>
          <div className={styles.pageCaption}>
            <span>Kerala Road Tax Receipt{roadTaxDoc.version ? ` (v${roadTaxDoc.version})` : ''}</span>
          </div>
          <InlineVaultDocSheet key={roadTaxDoc.id} documentId={roadTaxDoc.id} title="Road Tax Receipt" />
        </div>
      )}
    </div>
  );
}
