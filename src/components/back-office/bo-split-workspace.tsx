'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { EXTRA_KYC_KIND_SET, kycKindLabel } from '@/modules/bookings/kyc';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import type { LedgerPaymentItem } from '@/components/ledger/ledger-types';
import { BoWorkbenchSplit } from './bo-workbench-split';
import { BoFileBundleViewer } from './bo-file-bundle-viewer';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { ExtraFormsDataMap } from '@/modules/back-office/extra-forms';
import type { Json } from '@/lib/database.types';
import wbStyles from '@/app/(workspace)/back-office/workbench.module.css';
import splitStyles from './bo-split-workspace.module.css';

interface PaymentSummary {
  amount: number | string;
  payment_method?: string;
  reference_no?: string;
  receipt_no?: string | null;
  status?: string;
  created_at?: string;
}

interface BoSplitWorkspaceProps {
  booking: {
    id: string;
    customer_id?: string | null;
    state: string;
    revision: number;
    so_name?: string | null;
    data: Json;
    branches?: { name: string } | null;
    teams?: { name: string } | null;
  };
  customerName?: string | null;
  bookingNumber?: string | null;
  modelName?: string | null;
  suffixName?: string | null;
  colourName?: string | null;
  isBOReady: boolean;
  submission?: SubmissionInfo | null;
  advancePayment?: PaymentSummary | null;
  payments?: LedgerPaymentItem[];
  aadhaarDoc?: { id: string } | null;
  panDoc?: { id: string } | null;
  prep: Record<string, unknown> | null | undefined;
  docs: Array<Record<string, unknown>>;
  insurancePolicy?: Record<string, unknown> | null;
  accountsRecord?: Record<string, unknown> | null;
  accessoriesRecord?: Record<string, unknown> | null;
  deliveryRecord?: Record<string, unknown> | null;
  initialTab?: 'pdi' | 'forms' | 'form20';
}

export function BoSplitWorkspace({
  booking,
  customerName,
  bookingNumber,
  modelName,
  suffixName,
  colourName,
  isBOReady,
  submission,
  advancePayment,
  payments,
  aadhaarDoc,
  panDoc,
  prep,
  docs,
  insurancePolicy,
  accountsRecord,
  accessoriesRecord,
  deliveryRecord,
  initialTab,
}: BoSplitWorkspaceProps) {
  const [splitOpen, setSplitOpen] = useState(false);
  const initialServerForm20 = (prep?.form20_data as Partial<Form20Data> | null | undefined) ?? null;
  const [prevServerForm20, setPrevServerForm20] = useState(initialServerForm20);
  const [liveSavedForm20, setLiveSavedForm20] = useState<Partial<Form20Data> | null>(initialServerForm20);
  const initialServerFormsData = (prep?.forms_data as ExtraFormsDataMap | null | undefined) ?? null;
  const [prevServerFormsData, setPrevServerFormsData] = useState(initialServerFormsData);
  const [liveSavedFormsData, setLiveSavedFormsData] = useState<ExtraFormsDataMap | null>(initialServerFormsData);

  if (initialServerForm20 !== prevServerForm20) {
    setPrevServerForm20(initialServerForm20);
    setLiveSavedForm20(initialServerForm20);
  }
  if (initialServerFormsData !== prevServerFormsData) {
    setPrevServerFormsData(initialServerFormsData);
    setLiveSavedFormsData(initialServerFormsData);
  }

  const docByKind = (kind: string) => {
    const raw = docs.find(d => d.kind === kind && d.status === 'ready');
    return raw
      ? {
          id: String(raw.id),
          version: typeof raw.version === 'number' ? raw.version : undefined,
        }
      : null;
  };
  const form20Doc = docByKind('form20');
  const form21Doc = docByKind('form21');
  const form22Doc = docByKind('form22');
  const form34Doc = docByKind('form34');

  useEffect(() => {
    if (!splitOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSplitOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [splitOpen]);

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={`${splitStyles.shell} ${splitStyles.shellFixed} ${splitOpen ? splitStyles.shellSplit : ''}`}
        data-print-passthrough="true"
      >
        <div className={splitStyles.workspaceRow} data-print-passthrough="true">
          {/* Left Main Back Office Workbench */}
          <div className={splitStyles.mainColumn} data-print-passthrough="true">
            {splitOpen ? (
              <div className={splitStyles.compactHeader} data-no-print="true">
                <div className={splitStyles.compactTitleRow}>
                  <h1>{customerName || 'Customer Booking'}</h1>
                  {submission?.allocation_ref && (
                    <span className={splitStyles.compactMeta}>{submission.allocation_ref}</span>
                  )}
                </div>

                <button
                  type="button"
                  className={`${splitStyles.splitBtn} ${splitStyles.splitBtnActive}`}
                  onClick={() => setSplitOpen(false)}
                  aria-pressed={true}
                  title="Close side-by-side split view (Esc)"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3" y="4" width="18" height="16" rx="2" />
                    <line x1="12" y1="4" x2="12" y2="20" />
                  </svg>
                  <span>Close Split View</span>
                </button>
              </div>
            ) : (
              <>
                <div className={splitStyles.topWorkspaceBar} data-no-print="true">
                  <div className={splitStyles.topWorkspaceLeft}>
                    <div className={splitStyles.topTitleRow}>
                      <Link href="/back-office" className={splitStyles.topBackLink} title="Back to Back Office Queue">
                        ← Queue
                      </Link>
                      <h1 className={splitStyles.topCustomerTitle}>{customerName || 'Customer Booking'}</h1>
                      <span className={splitStyles.topBookingMeta}>
                        Order ID: {bookingNumber || booking.id.slice(0, 8)} · {booking.branches?.name || 'Showroom'}
                      </span>
                      <SpecialRequestBadge
                        active={Boolean(submission?.tl_special_request)}
                        notes={submission?.tl_special_request_notes}
                      />
                    </div>

                    <div className={splitStyles.topDossierRow}>
                      <span className={splitStyles.topDossierChip}>
                        <span className={splitStyles.topDossierKey}>Vehicle</span>
                        <strong>{modelName || '—'}</strong>
                        {(suffixName || colourName) && (
                          <span className={splitStyles.topDossierMuted}>
                            ({[suffixName, colourName].filter(Boolean).join(' · ')})
                          </span>
                        )}
                      </span>

                      <span className={splitStyles.topDossierDivider} aria-hidden="true" />

                      <span className={splitStyles.topDossierChip}>
                        <span className={splitStyles.topDossierKey}>Chassis / VIN</span>
                        <code className={splitStyles.topVinCode}>
                          {submission?.allocation_ref || '—'}
                        </code>
                      </span>

                      {submission?.ctdms_invoice_no && (
                        <>
                          <span className={splitStyles.topDossierDivider} aria-hidden="true" />
                          <span className={splitStyles.topDossierChip}>
                            <span className={splitStyles.topDossierKey}>CTDMS Inv</span>
                            <code className={splitStyles.topVinCode}>{submission.ctdms_invoice_no}</code>
                          </span>
                        </>
                      )}

                      <span className={splitStyles.topDossierDivider} aria-hidden="true" />

                      <span className={splitStyles.topDossierChip}>
                        <span className={splitStyles.topDossierKey}>KYC</span>
                        {aadhaarDoc ? (
                          <DocumentPreviewModal
                            documentId={aadhaarDoc.id}
                            label="Aadhaar"
                            title="Aadhaar Card"
                            subtitle={customerName || 'Customer'}
                          />
                        ) : (
                          <span className={splitStyles.topMissingBadge}>Aadhaar Missing</span>
                        )}
                        {panDoc ? (
                          <DocumentPreviewModal
                            documentId={panDoc.id}
                            label="PAN"
                            title="PAN Card"
                            subtitle={customerName || 'Customer'}
                          />
                        ) : (
                          <span className={splitStyles.topMissingBadge}>PAN Missing</span>
                        )}
                        {Array.from(
                          docs
                            .filter(d => d.status === 'ready' && EXTRA_KYC_KIND_SET.has(String(d.kind)))
                            .reduce((acc, doc) => {
                              const k = String(doc.kind);
                              if (!acc.has(k)) acc.set(k, doc);
                              return acc;
                            }, new Map<string, Record<string, unknown>>())
                            .values(),
                        ).map((doc) => (
                          <DocumentPreviewModal
                            key={String(doc.id)}
                            documentId={String(doc.id)}
                            label={kycKindLabel(String(doc.kind))}
                            title={kycKindLabel(String(doc.kind))}
                            subtitle={customerName || 'Customer'}
                          />
                        ))}
                      </span>
                    </div>
                  </div>

                  <div className={wbStyles.headerActions}>
                    <button
                      type="button"
                      className={splitStyles.splitBtn}
                      onClick={() => setSplitOpen(true)}
                      aria-pressed={false}
                      title="Open customer document pack side by side"
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="4" width="18" height="16" rx="2" />
                        <line x1="12" y1="4" x2="12" y2="20" />
                      </svg>
                      <span>Split View</span>
                    </button>
                  </div>
                </div>
              </>
            )}

            {!isBOReady && !splitOpen && (
              <div data-no-print="true" style={{ padding: '8px 14px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', marginTop: '10px', color: '#92400e', fontSize: '12.5px', flexShrink: 0 }}>
                <strong>Note:</strong> This booking file is currently in Sales review ({booking.state}). Back Office preparation and department dispatches will formalize once fully approved by Sales.
              </div>
            )}

            <div
              className={splitOpen ? splitStyles.mainColumnBodySplit : splitStyles.mainColumnBody}
              data-print-passthrough="true"
            >
              <BoWorkbenchSplit
                bookingId={booking.id}
                revision={booking.revision}
                bookingDataRaw={booking.data}
                allocationRef={submission?.allocation_ref}
                submission={submission}
                branchName={booking.branches?.name}
                customerName={customerName}
                prep={prep}
                docs={docs}
                insurancePolicy={insurancePolicy}
                accountsRecord={accountsRecord}
                accessoriesRecord={accessoriesRecord}
                initialTab={initialTab}
                splitMode={splitOpen}
                onSavedForm20={setLiveSavedForm20}
                onSavedExtraForm={(key, saved) =>
                  setLiveSavedFormsData(prev => ({ ...(prev || {}), [key]: saved }))
                }
              />
            </div>
          </div>

          {/* Right Split View Drawer: Multi-Page Customer File Bundle */}
          <AnimatePresence initial={false}>
            {splitOpen && (
              <motion.aside
                key="obf-split-pane"
                className={splitStyles.splitPanel}
                aria-label="Customer Digital File Split Reference"
                data-no-print="true"
                initial={{ opacity: 0, width: 0, x: 24 }}
                animate={{ opacity: 1, width: 'calc(50% - 10px)', x: 0 }}
                exit={{ opacity: 0, width: 0, x: 24 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className={splitStyles.splitPanelBody}>
                  <BoFileBundleViewer
                    booking={booking}
                    advancePayment={advancePayment}
                    payments={payments}
                    submission={submission}
                    prep={prep}
                    insurancePolicy={insurancePolicy}
                    accountsRecord={accountsRecord}
                    accessoriesRecord={accessoriesRecord}
                    deliveryRecord={deliveryRecord}
                    docs={docs.map(d => ({
                      id: String(d.id),
                      kind: d.kind ? String(d.kind) : undefined,
                      filename: d.filename ? String(d.filename) : undefined,
                      status: d.status ? String(d.status) : undefined,
                      version: typeof d.version === 'number' ? d.version : undefined,
                    }))}
                    aadhaarDoc={aadhaarDoc}
                    panDoc={panDoc}
                    form20Doc={form20Doc}
                    form21Doc={form21Doc}
                    form22Doc={form22Doc}
                    form34Doc={form34Doc}
                    savedForm20={liveSavedForm20}
                    savedFormsData={liveSavedFormsData}
                    branchName={booking.branches?.name}
                  />
                </div>
              </motion.aside>
            )}
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}
