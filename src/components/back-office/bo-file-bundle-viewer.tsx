'use client';

import { useState, useEffect } from 'react';
import { InlineDocumentSheet } from '@/components/inline-document-sheet';
import { ObfDocumentSheet, type SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import { CustomerFileLedger } from '@/components/ledger/customer-file-ledger';
import type {
  LedgerAccessoriesRecord,
  LedgerAccountsRecord,
  LedgerDeliveryRecord,
  LedgerDocItem,
  LedgerFinanceEntry,
  LedgerInsuranceRecord,
  LedgerPaymentItem,
  LedgerViewerRole,
} from '@/components/ledger/ledger-types';
import ledgerStyles from '@/components/ledger/customer-file-ledger.module.css';
import { bookingData } from '@/modules/bookings/fields';
import { getDefaultForm20Data, type Form20Data } from '@/modules/back-office/form20-types';
import {
  FORM20_OVERLAY_SPECS,
  form20AreaPosStyle,
  form20FieldPosStyle,
} from '@/modules/back-office/form20-layout';
import {
  EXTRA_FORM_DEFS,
  getDefaultExtraFormValues,
  resolveExtraFormOverlayText,
  type ExtraFormsDataMap,
} from '@/modules/back-office/extra-forms';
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
  viewerRole?: LedgerViewerRole;
  booking: BookingSummary;
  advancePayment?: PaymentSummary | null;
  payments?: LedgerPaymentItem[];
  submission?: SubmissionInfo | null;
  prep?: Record<string, unknown> | null;
  insurancePolicy?: LedgerInsuranceRecord | null;
  accountsRecord?: LedgerAccountsRecord | null;
  accessoriesRecord?: LedgerAccessoriesRecord | null;
  deliveryRecord?: LedgerDeliveryRecord | null;
  financeLedger?: LedgerFinanceEntry | null;
  docs?: LedgerDocItem[];
  aadhaarDoc?: { id: string } | null;
  panDoc?: { id: string } | null;
  form20Doc?: { id: string; version?: number } | null;
  form21Doc?: { id: string; version?: number } | null;
  form22Doc?: { id: string; version?: number } | null;
  form34Doc?: { id: string; version?: number } | null;
  insurancePolicyDoc?: { id: string; version?: number } | null;
  vehicleInvoiceDoc?: { id: string; version?: number } | null;
  roadTaxDoc?: { id: string; version?: number } | null;
  savedForm20?: Partial<Form20Data> | null;
  savedFormsData?: ExtraFormsDataMap | null;
  branchName?: string | null;
}

export function BoFileBundleViewer({
  viewerRole = 'BO',
  booking,
  advancePayment,
  payments,
  submission,
  prep,
  insurancePolicy,
  accountsRecord,
  accessoriesRecord,
  deliveryRecord,
  financeLedger,
  docs,
  aadhaarDoc,
  panDoc,
  form20Doc,
  form21Doc,
  form22Doc,
  form34Doc,
  insurancePolicyDoc,
  vehicleInvoiceDoc,
  roadTaxDoc,
  savedForm20,
  savedFormsData,
  branchName,
}: BoFileBundleViewerProps) {
  const allowLegacyLedger = viewerRole === 'Finance' || viewerRole === 'Accounts' || viewerRole === 'Admin';
  const [bundleMode, setBundleMode] = useState<'ledger' | 'flat'>('flat');
  const [fullSpreadOpen, setFullSpreadOpen] = useState(false);
  const showRtoForms = viewerRole !== 'Insurance';
  const showAccountDocs = ['BO', 'Accounts', 'Finance', 'Admin'].includes(viewerRole);

  useEffect(() => {
    if (!fullSpreadOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullSpreadOpen(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [fullSpreadOpen]);

  const parsedBooking = bookingData(booking.data);
  const resolvedBranchName = branchName ?? booking.branches?.name ?? null;
  const hasSavedForm20 = Boolean(savedForm20 && Object.keys(savedForm20).length > 0);
  const resolvedForm20 = hasSavedForm20
    ? getDefaultForm20Data(
        parsedBooking,
        submission?.allocation_ref,
        resolvedBranchName,
        savedForm20,
      )
    : null;

  const resolvedExtraForms = (['form21', 'form22', 'form34'] as const).flatMap(formKey => {
    const saved = savedFormsData?.[formKey];
    if (!saved || Object.keys(saved).length === 0) return [];
    return [{
      def: EXTRA_FORM_DEFS[formKey],
      values: getDefaultExtraFormValues(
        formKey,
        parsedBooking,
        submission?.allocation_ref,
        resolvedBranchName,
        savedForm20,
        savedFormsData,
      ),
    }];
  });

  return (
    <div className={styles.bundle}>
      {allowLegacyLedger && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
            paddingBottom: 6,
            borderBottom: '1px solid #e2e8f0',
          }}
        >
          <div className={ledgerStyles.viewTabs} role="tablist" aria-label="Bundle presentation">
            <button
              type="button"
              role="tab"
              aria-selected={bundleMode === 'flat'}
              className={`${ledgerStyles.viewTabBtn} ${bundleMode === 'flat' ? ledgerStyles.viewTabBtnActive : ''}`}
              onClick={() => setBundleMode('flat')}
            >
              Document Pack
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={bundleMode === 'ledger'}
              className={`${ledgerStyles.viewTabBtn} ${bundleMode === 'ledger' ? ledgerStyles.viewTabBtnActive : ''}`}
              onClick={() => setBundleMode('ledger')}
            >
              Legacy Folder View
            </button>
          </div>
        </div>
      )}

      {allowLegacyLedger && bundleMode === 'ledger' ? (
        <CustomerFileLedger
          viewerRole={viewerRole}
          booking={booking}
          advancePayment={advancePayment}
          payments={payments}
          submission={submission}
          prep={prep}
          insurancePolicy={insurancePolicy}
          accountsRecord={accountsRecord}
          accessoriesRecord={accessoriesRecord}
          deliveryRecord={deliveryRecord}
          financeLedger={financeLedger}
          docs={docs}
          aadhaarDoc={aadhaarDoc}
          panDoc={panDoc}
          form20Doc={form20Doc}
          form21Doc={form21Doc}
          form22Doc={form22Doc}
          form34Doc={form34Doc}
          insurancePolicyDoc={insurancePolicyDoc}
          vehicleInvoiceDoc={vehicleInvoiceDoc}
          roadTaxDoc={roadTaxDoc}
          savedForm20={savedForm20}
          savedFormsData={savedFormsData}
          branchName={branchName}
          compact
          onExpandBook={() => setFullSpreadOpen(true)}
        />
      ) : (
        <>
      {/* Order Booking Form */}
      <div className={styles.pageBlock}>
        <div className={styles.pageCaption}>
          <span>Order Booking Form (OBF)</span>
        </div>
        <ObfDocumentSheet
          booking={booking}
          advancePayment={advancePayment}
          submission={submission}
          compact
        />
      </div>

      {/* KYC - Aadhaar */}
      <div className={styles.pageBlock}>
        <div className={styles.pageCaption}>
          <span>KYC — Aadhaar Card</span>
        </div>
        {aadhaarDoc ? (
          <InlineDocumentSheet key={aadhaarDoc.id} documentId={aadhaarDoc.id} title="Aadhaar Card" />
        ) : (
          <div className={styles.vaultSheet}>
            <div className={styles.vaultStatus}>Aadhaar document not uploaded yet</div>
          </div>
        )}
      </div>

      {/* KYC - PAN */}
      <div className={styles.pageBlock}>
        <div className={styles.pageCaption}>
          <span>KYC — PAN Card</span>
        </div>
        {panDoc ? (
          <InlineDocumentSheet key={panDoc.id} documentId={panDoc.id} title="PAN Card" />
        ) : (
          <div className={styles.vaultSheet}>
            <div className={styles.vaultStatus}>PAN document not uploaded yet</div>
          </div>
        )}
      </div>

      {/* Form 20 (shown once Form 20 has been saved or signed scan uploaded) */}
      {showRtoForms && resolvedForm20 && ([1, 2, 3, 4] as const).map(pageNum => {
        const pageFields = FORM20_OVERLAY_SPECS.filter(f => f.page === pageNum);
        const offsets = resolvedForm20.field_offsets;
        return (
          <div key={`bundle-form20-p${pageNum}`} className={styles.pageBlock}>
            <div className={styles.pageCaption}>
              <span>Form 20 (Page {pageNum} of 4)</span>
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

      {showRtoForms && form20Doc && (
        <div className={styles.pageBlock}>
          <div className={styles.pageCaption}>
            <span>Signed Form 20 Copy{form20Doc.version ? ` (v${form20Doc.version})` : ''}</span>
          </div>
          <InlineDocumentSheet key={form20Doc.id} documentId={form20Doc.id} title="Signed Form 20" />
        </div>
      )}

      {/* Extra BO Forms (Form 21, Form 22, Form 34 saved drafts) */}
      {showRtoForms && resolvedExtraForms.map(({ def, values }) => {
        const pages = Array.from({ length: def.pageCount }, (_, i) => i + 1);
        const offsets = values.field_offsets;
        return pages.map(pageNum => {
          const pageOverlays = def.overlays.filter(o => o.page === pageNum);
          return (
            <div key={`bundle-${def.key}-p${pageNum}`} className={styles.pageBlock}>
              <div className={styles.pageCaption}>
                <span>{def.code}{def.pageCount > 1 ? ` (Page ${pageNum} of ${def.pageCount})` : ''}</span>
              </div>
              <div className={styles.form20Sheet}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/templates/${def.pageImagePrefix}-${pageNum}.png`}
                  alt={`${def.code} Page ${pageNum}`}
                  className={styles.form20TemplateImg}
                />
                {pageOverlays.map(spec => {
                  const text = resolveExtraFormOverlayText(def.key, values, spec.id);
                  if (!text) return null;
                  const pos = form20FieldPosStyle(spec.x, spec.y, spec.w, offsets?.[spec.id]);
                  return (
                    <div key={spec.id} className={styles.form20Field} style={pos}>
                      <span
                        className={`${styles.form20Value} ${
                          spec.compact ? styles.form20ValueCompact : ''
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
        });
      })}

      {showRtoForms && form21Doc && (
        <div className={styles.pageBlock}>
          <div className={styles.pageCaption}>
            <span>Signed Form 21 Copy{form21Doc.version ? ` (v${form21Doc.version})` : ''}</span>
          </div>
          <InlineDocumentSheet key={form21Doc.id} documentId={form21Doc.id} title="Signed Form 21" />
        </div>
      )}

      {showRtoForms && form22Doc && (
        <div className={styles.pageBlock}>
          <div className={styles.pageCaption}>
            <span>Signed Form 22 Copy{form22Doc.version ? ` (v${form22Doc.version})` : ''}</span>
          </div>
          <InlineDocumentSheet key={form22Doc.id} documentId={form22Doc.id} title="Signed Form 22" />
        </div>
      )}

      {showRtoForms && form34Doc && (
        <div className={styles.pageBlock}>
          <div className={styles.pageCaption}>
            <span>Signed Form 34 Copy{form34Doc.version ? ` (v${form34Doc.version})` : ''}</span>
          </div>
          <InlineDocumentSheet key={form34Doc.id} documentId={form34Doc.id} title="Signed Form 34" />
        </div>
      )}

      {insurancePolicyDoc && (
        <div className={styles.pageBlock}>
          <div className={styles.pageCaption}>
            <span>Motor Insurance Policy{insurancePolicyDoc.version ? ` (v${insurancePolicyDoc.version})` : ''}</span>
          </div>
          <InlineDocumentSheet key={insurancePolicyDoc.id} documentId={insurancePolicyDoc.id} title="Insurance Policy Certificate" />
        </div>
      )}

      {showAccountDocs && vehicleInvoiceDoc && (
        <div className={styles.pageBlock}>
          <div className={styles.pageCaption}>
            <span>Commercial Vehicle Invoice{vehicleInvoiceDoc.version ? ` (v${vehicleInvoiceDoc.version})` : ''}</span>
          </div>
          <InlineDocumentSheet key={vehicleInvoiceDoc.id} documentId={vehicleInvoiceDoc.id} title="Commercial Vehicle Tax Invoice" />
        </div>
      )}

      {showAccountDocs && roadTaxDoc && (
        <div className={styles.pageBlock}>
          <div className={styles.pageCaption}>
            <span>Kerala Road Tax Receipt{roadTaxDoc.version ? ` (v${roadTaxDoc.version})` : ''}</span>
          </div>
          <InlineDocumentSheet key={roadTaxDoc.id} documentId={roadTaxDoc.id} title="Road Tax Receipt" />
        </div>
      )}
        </>
      )}

      {allowLegacyLedger && fullSpreadOpen && (
        <div
          className={ledgerStyles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="Physical Customer File Ledger Full Spread"
          onClick={() => setFullSpreadOpen(false)}
        >
          <div className={ledgerStyles.modalSheet} onClick={e => e.stopPropagation()}>
            <div className={ledgerStyles.modalHeader}>
              <div className={ledgerStyles.modalTitleWrap}>
                <h2>Nippon Toyota — Physical Customer File Ledger</h2>
                <p>4-sided cardboard folder jacket (Front Cover, Ledger Spread, Bound Sets, Back Checklist)</p>
              </div>
              <button
                type="button"
                className={ledgerStyles.modalCloseBtn}
                onClick={() => setFullSpreadOpen(false)}
              >
                Close
              </button>
            </div>
            <div className={ledgerStyles.modalBody}>
              <CustomerFileLedger
                viewerRole={viewerRole}
                booking={booking}
                advancePayment={advancePayment}
                payments={payments}
                submission={submission}
                prep={prep}
                insurancePolicy={insurancePolicy}
                accountsRecord={accountsRecord}
                accessoriesRecord={accessoriesRecord}
                deliveryRecord={deliveryRecord}
                financeLedger={financeLedger}
                docs={docs}
                aadhaarDoc={aadhaarDoc}
                panDoc={panDoc}
                form20Doc={form20Doc}
                form21Doc={form21Doc}
                form22Doc={form22Doc}
                form34Doc={form34Doc}
                insurancePolicyDoc={insurancePolicyDoc}
                vehicleInvoiceDoc={vehicleInvoiceDoc}
                roadTaxDoc={roadTaxDoc}
                savedForm20={savedForm20}
                savedFormsData={savedFormsData}
                branchName={branchName}
                compact={false}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
