'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { BoWorkbenchSplit } from './bo-workbench-split';
import { BoFileBundleViewer } from './bo-file-bundle-viewer';
import type { Form20Data } from '@/modules/back-office/form20-types';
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
  aadhaarDoc?: { id: string } | null;
  panDoc?: { id: string } | null;
  prep: Record<string, unknown> | null | undefined;
  docs: Array<Record<string, unknown>>;
  insurancePolicy?: Record<string, unknown> | null;
  accountsRecord?: Record<string, unknown> | null;
  accessoriesRecord?: Record<string, unknown> | null;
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
  aadhaarDoc,
  panDoc,
  prep,
  docs,
  insurancePolicy,
  accountsRecord,
  accessoriesRecord,
  initialTab,
}: BoSplitWorkspaceProps) {
  const [splitOpen, setSplitOpen] = useState(false);
  const initialServerForm20 = (prep?.form20_data as Partial<Form20Data> | null | undefined) ?? null;
  const [prevServerForm20, setPrevServerForm20] = useState(initialServerForm20);
  const [liveSavedForm20, setLiveSavedForm20] = useState<Partial<Form20Data> | null>(initialServerForm20);

  if (initialServerForm20 !== prevServerForm20) {
    setPrevServerForm20(initialServerForm20);
    setLiveSavedForm20(initialServerForm20);
  }

  const form20DocRaw = docs.find(d => d.kind === 'form20' && d.status === 'ready');
  const form20Doc = form20DocRaw
    ? {
        id: String(form20DocRaw.id),
        version: typeof form20DocRaw.version === 'number' ? form20DocRaw.version : undefined,
      }
    : null;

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
        className={`${splitStyles.shell} ${splitOpen ? splitStyles.shellSplit : ''}`}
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
                <Link href="/back-office" className={wbStyles.backLink} data-no-print="true">
                  ← Back to Back Office Queue
                </Link>

                <div className={wbStyles.header} data-no-print="true">
                  <div>
                    <h1 className={wbStyles.title}>{customerName || 'Customer Booking'}</h1>
                    <p className={wbStyles.subtitle}>
                      Customer ID: <strong>{booking.customer_id || 'Not entered'}</strong> · Booking: <strong>{bookingNumber || booking.id.slice(0, 8)}</strong> · {booking.branches?.name || 'Showroom'}
                    </p>
                  </div>

                  <div className={wbStyles.headerActions}>
                    <button
                      type="button"
                      className={splitStyles.splitBtn}
                      onClick={() => setSplitOpen(true)}
                      aria-pressed={false}
                      title="Open customer OBF file side by side"
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="4" width="18" height="16" rx="2" />
                        <line x1="12" y1="4" x2="12" y2="20" />
                      </svg>
                      <span>Split View</span>
                    </button>
                  </div>
                </div>

                <div className={wbStyles.dossierSummary} data-no-print="true">
                  <div className={wbStyles.dossierItem}>
                    <span className={wbStyles.dossierLabel}>Vehicle</span>
                    <span className={wbStyles.dossierValue}>{modelName || 'Toyota Model'}</span>
                    <span className={wbStyles.dossierSub}>
                      {suffixName || 'Std'} · {colourName || 'Std'}
                    </span>
                  </div>

                  <div className={wbStyles.dossierItem}>
                    <span className={wbStyles.dossierLabel}>Chassis / VIN</span>
                    <span className={wbStyles.dossierValue} style={{ fontFamily: 'monospace', color: '#1e40af' }}>
                      {submission?.allocation_ref || 'Awaiting Allocation'}
                    </span>
                  </div>

                  <div className={wbStyles.dossierItem}>
                    <span className={wbStyles.dossierLabel}>KYC Documents</span>
                    <div style={{ display: 'flex', gap: '10px', marginTop: '2px', flexWrap: 'wrap', alignItems: 'center' }}>
                      {aadhaarDoc ? (
                        <DocumentPreviewModal
                          documentId={aadhaarDoc.id}
                          label="Aadhaar"
                          title="Aadhaar Card"
                          subtitle={customerName || 'Customer'}
                        />
                      ) : (
                        <span style={{ color: '#b91c1c', fontSize: '13px', fontWeight: 550 }}>Aadhaar Missing</span>
                      )}
                      {panDoc ? (
                        <DocumentPreviewModal
                          documentId={panDoc.id}
                          label="PAN"
                          title="PAN Card"
                          subtitle={customerName || 'Customer'}
                        />
                      ) : (
                        <span style={{ color: '#b91c1c', fontSize: '13px', fontWeight: 550 }}>PAN Missing</span>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}

            {!isBOReady && !splitOpen && (
              <div data-no-print="true" style={{ padding: '14px 18px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', marginBottom: '20px', color: '#92400e', fontSize: '13px' }}>
                <strong>Note:</strong> This booking file is currently in Sales review ({booking.state}). Back Office preparation and department dispatches will formalize once fully approved by Sales.
              </div>
            )}

            <div
              className={splitOpen ? splitStyles.mainColumnBodySplit : undefined}
              data-print-passthrough="true"
            >
              <BoWorkbenchSplit
                bookingId={booking.id}
                revision={booking.revision}
                bookingDataRaw={booking.data}
                allocationRef={submission?.allocation_ref}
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
                    submission={submission}
                    aadhaarDoc={aadhaarDoc}
                    panDoc={panDoc}
                    form20Doc={form20Doc}
                    savedForm20={liveSavedForm20}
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
