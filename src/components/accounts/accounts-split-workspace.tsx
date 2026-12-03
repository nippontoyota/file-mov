'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { BoFileBundleViewer } from '@/components/back-office/bo-file-bundle-viewer';
import {
  AccountsWorkbench,
  type AccessoriesSummary,
  type AccountsRecordData,
  type DeliverySummary,
} from './accounts-workbench';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { Json } from '@/lib/database.types';
import wbStyles from '@/app/(workspace)/back-office/workbench.module.css';
import splitStyles from '@/components/back-office/bo-split-workspace.module.css';

interface PaymentSummary {
  amount: number | string;
  payment_method?: string;
  reference_no?: string;
  receipt_no?: string | null;
  status?: string;
  created_at?: string;
}

interface AccountsSplitWorkspaceProps {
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
  submission?: SubmissionInfo | null;
  advancePayment?: PaymentSummary | null;
  aadhaarDoc?: { id: string } | null;
  panDoc?: { id: string } | null;
  form20Doc?: { id: string; version?: number } | null;
  policyDoc?: { id: string; version?: number } | null;
  invoiceDoc?: { id: string; version?: number } | null;
  roadTaxDoc?: { id: string; version?: number } | null;
  prep: {
    accounts_dispatched_at?: string | null;
    accounts_completed_at?: string | null;
    form20_data?: Partial<Form20Data> | null;
  } | null;
  policy?: {
    status?: string | null;
    company_name?: string | null;
    policy_number?: string | null;
    policy_start_date?: string | null;
    policy_end_date?: string | null;
  } | null;
  accounts?: AccountsRecordData | null;
  accessories?: AccessoriesSummary | null;
  delivery?: DeliverySummary | null;
  asParam?: string;
}

export function AccountsSplitWorkspace({
  booking,
  customerName,
  bookingNumber,
  modelName,
  suffixName,
  colourName,
  submission,
  advancePayment,
  aadhaarDoc,
  panDoc,
  form20Doc,
  policyDoc,
  invoiceDoc,
  roadTaxDoc,
  prep,
  policy,
  accounts,
  accessories,
  delivery,
  asParam = '',
}: AccountsSplitWorkspaceProps) {
  const [splitOpen, setSplitOpen] = useState(false);

  useEffect(() => {
    if (!splitOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSplitOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [splitOpen]);

  const backQueueHref = asParam ? `/accounts?as=${encodeURIComponent(asParam)}` : '/accounts';

  return (
    <MotionConfig reducedMotion="user">
      <div className={`${splitStyles.shell} ${splitOpen ? splitStyles.shellSplit : ''}`}>
        <div className={splitStyles.workspaceRow}>
          <div className={splitStyles.mainColumn}>
            {splitOpen ? (
              <div className={splitStyles.compactHeader}>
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
                <Link href={backQueueHref} className={wbStyles.backLink}>
                  ← Back to Accounts Queue
                </Link>

                <div className={wbStyles.header}>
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
                      title="Open customer file side by side"
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="4" width="18" height="16" rx="2" />
                        <line x1="12" y1="4" x2="12" y2="20" />
                      </svg>
                      <span>Split View</span>
                    </button>
                  </div>
                </div>

                <div className={wbStyles.dossierSummary}>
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
                    <span className={wbStyles.dossierLabel}>Documents</span>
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

            <div className={splitOpen ? splitStyles.mainColumnBodySplit : undefined}>
              <AccountsWorkbench
                bookingId={booking.id}
                bookingState={booking.state}
                revision={booking.revision}
                bookingDataRaw={booking.data}
                allocationRef={submission?.allocation_ref}
                prep={prep}
                policy={policy}
                accounts={accounts}
                accessories={accessories}
                delivery={delivery}
                advancePayment={advancePayment}
                invoiceDoc={invoiceDoc}
                roadTaxDoc={roadTaxDoc}
                policyDoc={policyDoc}
                asParam={asParam}
                splitMode={splitOpen}
              />
            </div>
          </div>

          <AnimatePresence initial={false}>
            {splitOpen && (
              <motion.aside
                key="acc-split-pane"
                className={splitStyles.splitPanel}
                aria-label="Customer Digital File Split Reference"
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
                    insurancePolicyDoc={policyDoc}
                    vehicleInvoiceDoc={invoiceDoc}
                    roadTaxDoc={roadTaxDoc}
                    savedForm20={prep?.form20_data ?? null}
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
