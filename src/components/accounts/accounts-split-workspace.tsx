'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import {
  computeInvoiceAmounts,
  INVOICE_TREATMENT_META,
  normalizeInvoiceTreatment,
} from '@/modules/bookings/discounts';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { BoFileBundleViewer } from '@/components/back-office/bo-file-bundle-viewer';
import {
  AccountsWorkbench,
  type AccessoriesSummary,
  type AccountsRecordData,
  type DeliverySummary,
} from './accounts-workbench';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { LedgerFinanceEntry } from '@/components/ledger/ledger-types';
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
  payments?: Array<{
    id?: string;
    amount: number | string;
    payment_method?: string;
    payment_type?: string;
    reference_no?: string;
    receipt_no?: string | null;
    status?: string;
    created_at?: string;
    forwarded_to_accounts_at?: string | null;
    forwarded_by_name?: string | null;
    finance_batch_ref?: string | null;
  }>;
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
  financeLedger?: LedgerFinanceEntry | null;
  docs?: Array<{ id: string; kind?: string; filename?: string; status?: string; version?: number }>;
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
  payments,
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
  financeLedger,
  docs,
  asParam = '',
}: AccountsSplitWorkspaceProps) {
  const [splitOpen, setSplitOpen] = useState(false);

  const verifiedPays = (payments || []).filter(p => p.status === 'verified');
  const forwardedPays = verifiedPays.filter(p => Boolean(p.forwarded_to_accounts_at));
  const forwardedTotal = forwardedPays.reduce((s, p) => s + (Number(p.amount) || 0), 0);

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
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <h1 className={wbStyles.title}>{customerName || 'Customer Booking'}</h1>
                      <SpecialRequestBadge
                        active={Boolean(submission?.tl_special_request)}
                        notes={submission?.tl_special_request_notes}
                      />
                    </div>
                    <p className={wbStyles.subtitle}>
                      Order ID: <strong>{bookingNumber || booking.id.slice(0, 8)}</strong> · {booking.branches?.name || 'Showroom'}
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
                    <span className={wbStyles.dossierValue}>{modelName || '—'}</span>
                    {(suffixName || colourName) && (
                      <span className={wbStyles.dossierSub}>
                        {[suffixName, colourName].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </div>

                  <div className={wbStyles.dossierItem}>
                    <span className={wbStyles.dossierLabel}>Chassis / VIN &amp; CTDMS Invoice</span>
                    <span className={wbStyles.dossierValue} style={{ fontFamily: 'monospace', color: '#1e40af' }}>
                      {submission?.allocation_ref || '—'}
                    </span>
                    {submission?.ctdms_invoice_no && (
                      <span className={wbStyles.dossierSub} style={{ fontFamily: 'monospace' }}>
                        CTDMS Inv: {submission.ctdms_invoice_no}
                      </span>
                    )}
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

                  <div className={wbStyles.dossierItem}>
                    <span className={wbStyles.dossierLabel}>Finance Receipt Clearance</span>
                    {forwardedPays.length > 0 ? (
                      <>
                        <span className={wbStyles.dossierValue} style={{ color: '#047857' }}>
                          {forwardedPays.length} Forwarded · ₹{Math.round(forwardedTotal).toLocaleString('en-IN')}
                        </span>
                        <span className={wbStyles.dossierSub}>
                          {forwardedPays
                            .map(p => p.receipt_no || p.reference_no)
                            .filter(Boolean)
                            .slice(0, 2)
                            .join(', ')}
                          {forwardedPays.length === verifiedPays.length
                            ? ' (All verified cleared)'
                            : ` (${verifiedPays.length - forwardedPays.length} pending forward)`}
                        </span>
                      </>
                    ) : verifiedPays.length > 0 ? (
                      <>
                        <span className={wbStyles.dossierValue} style={{ color: '#b45309' }}>
                          Pending Finance Forward
                        </span>
                        <span className={wbStyles.dossierSub}>
                          {verifiedPays.length} Cashier-verified receipt(s) awaiting Finance Officer handoff
                        </span>
                      </>
                    ) : (
                      <span className={wbStyles.dossierSub}>No verified receipts yet</span>
                    )}
                  </div>
                  <div className={wbStyles.dossierItem}>
                    <span className={wbStyles.dossierLabel}>SM Discount &amp; Invoice Rule</span>
                    {submission?.discount_verified_at ? (() => {
                      const smTot = Number(submission.approved_discount || 0);
                      const treat = normalizeInvoiceTreatment(submission.discount_invoice_treatment);
                      const inv = computeInvoiceAmounts(
                        smTot,
                        treat,
                        submission.discount_invoice_deduction ?? undefined,
                      );
                      return (
                        <>
                          <span className={wbStyles.dossierValue} style={{ color: '#0f172a' }}>
                            On Invoice: -{`Rs. ${Math.round(inv.invoiceDeduction).toLocaleString('en-IN')}`}
                          </span>
                          <span className={wbStyles.dossierSub}>
                            {INVOICE_TREATMENT_META[treat].shortLabel}
                            {inv.offInvoice > 0 ? ` · Off-Inv Rs. ${Math.round(inv.offInvoice).toLocaleString('en-IN')}` : ''}
                            {' · '}TKM Rs. {Math.round(Number(submission.sm_tkm_share || 0)).toLocaleString('en-IN')} / Nippon Rs. {Math.round(Number(submission.sm_nippon_share ?? smTot)).toLocaleString('en-IN')}
                          </span>
                        </>
                      );
                    })() : (
                      <span className={wbStyles.dossierSub}>Pending SM verification</span>
                    )}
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
                submission={submission}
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
                    viewerRole="Accounts"
                    booking={booking}
                    advancePayment={advancePayment}
                    payments={payments}
                    submission={submission}
                    prep={prep}
                    insurancePolicy={policy}
                    accountsRecord={accounts}
                    accessoriesRecord={accessories}
                    deliveryRecord={delivery}
                    financeLedger={financeLedger}
                    docs={docs}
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
