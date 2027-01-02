'use client';

import Link from 'next/link';
import { MotionConfig } from 'framer-motion';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import {
  computeInvoiceAmounts,
  INVOICE_TREATMENT_META,
  normalizeInvoiceTreatment,
} from '@/modules/bookings/discounts';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import {
  RegistrationTypePill,
  extractRegistrationType,
} from '@/components/workspace/registration-type-pill';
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
  saleLetterDoc?: { id: string; version?: number } | null;
  disclaimerDoc?: { id: string; version?: number } | null;
  vahanAckDoc?: { id: string; version?: number } | null;
  invoiceDoc?: { id: string; version?: number; filename?: string } | null;
  fastagDoc?: { id: string; version?: number; filename?: string } | null;
  roadTaxDoc?: { id: string; version?: number; filename?: string } | null;
  prep: {
    accounts_dispatched_at?: string | null;
    accounts_returned_at?: string | null;
    vahan_docs_verified_at?: string | null;
    road_tax_dispatched_at?: string | null;
    accounts_completed_at?: string | null;
    pdi_dispatched_at?: string | null;
    pdi_status?: string | null;
    pdi_completed_at?: string | null;
    pdi_sent_to_accounts_at?: string | null;
    pdi_sent_to_accounts_by_name?: string | null;
    accessories_dispatched_at?: string | null;
    accessories_completed_at?: string | null;
    accessories_sent_to_accounts_at?: string | null;
    accessories_sent_to_accounts_by_name?: string | null;
    rto_completed_at?: string | null;
    rto_registration_no?: string | null;
    reg_completed_at?: string | null;
    reg_completion_mode?: string | null;
    vahan_app_no?: string | null;
    vahan_entered_at?: string | null;
    form20_data?: Partial<Form20Data> | null;
  } | null;
  policy?: {
    status?: string | null;
    company_name?: string | null;
    policy_number?: string | null;
    policy_start_date?: string | null;
    policy_end_date?: string | null;
    tally_ref?: string | null;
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
  saleLetterDoc,
  disclaimerDoc,
  vahanAckDoc,
  invoiceDoc,
  fastagDoc,
  roadTaxDoc,
  prep,
  policy,
  accounts,
  accessories,
  delivery,
  asParam = '',
}: AccountsSplitWorkspaceProps) {
  const verifiedPays = (payments || []).filter(p => p.status === 'verified');
  const forwardedPays = verifiedPays.filter(p => Boolean(p.forwarded_to_accounts_at));
  const forwardedTotal = forwardedPays.reduce((s, p) => s + (Number(p.amount) || 0), 0);

  const backQueueHref = asParam ? `/accounts?as=${encodeURIComponent(asParam)}` : '/accounts';

  const renderDocPill = (
    doc: { id: string; version?: number } | null | undefined,
    label: string,
    title: string,
    withDownload = false,
  ) => {
    if (!doc) return null;
    return (
      <span key={doc.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
        <DocumentPreviewModal
          documentId={doc.id}
          label={label}
          title={title}
          subtitle={customerName || 'Customer'}
        />
        {withDownload && (
          <a
            href={`/api/booking-documents/${doc.id}`}
            download
            title={`Download ${title}`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '22px',
              height: '22px',
              borderRadius: '5px',
              border: '1px solid #cbd5e1',
              background: '#f8fafc',
              color: '#334155',
              fontSize: '11px',
              fontWeight: 700,
              textDecoration: 'none',
            }}
          >
            ↓
          </a>
        )}
      </span>
    );
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className={splitStyles.shell}>
        <div className={splitStyles.workspaceRow}>
          <div className={splitStyles.mainColumn}>
            <Link href={backQueueHref} className={wbStyles.backLink}>
              ← Back to Accounts Queue
            </Link>

            <div className={wbStyles.header}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <h1 className={wbStyles.title}>{customerName || 'Customer Booking'}</h1>
                  <RegistrationTypePill type={extractRegistrationType(booking.data)} showMissing />
                  <SpecialRequestBadge
                    active={Boolean(submission?.tl_special_request)}
                    notes={submission?.tl_special_request_notes}
                  />
                </div>
                <p className={wbStyles.subtitle}>
                  Order ID: <strong>{bookingNumber || booking.id.slice(0, 8)}</strong>
                </p>
              </div>
            </div>

            <div className={wbStyles.dossierSummary}>
              <div className={wbStyles.dossierItem}>
                <span className={wbStyles.dossierLabel}>Vehicle &amp; VIN</span>
                <span className={wbStyles.dossierValue}>{modelName || '—'}</span>
                <span className={wbStyles.dossierSub}>
                  {[suffixName, colourName, submission?.allocation_ref ? `VIN ${submission.allocation_ref}` : '']
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>

              <div className={wbStyles.dossierItem}>
                <span className={wbStyles.dossierLabel}>BO &amp; CTDMS Refs</span>
                <span className={wbStyles.dossierValue} style={{ fontFamily: 'monospace', color: '#1e40af' }}>
                  {submission?.ctdms_invoice_no ? `CTDMS: ${submission.ctdms_invoice_no}` : 'CTDMS Pending'}
                </span>
                {prep?.vahan_app_no && (
                  <span className={wbStyles.dossierSub} style={{ fontFamily: 'monospace' }}>
                    VAHAN: {prep.vahan_app_no}
                  </span>
                )}
              </div>

              <div className={wbStyles.dossierItem}>
                <span className={wbStyles.dossierLabel}>Finance Receipts</span>
                {forwardedPays.length > 0 ? (
                  <>
                    <span className={wbStyles.dossierValue} style={{ color: '#047857' }}>
                      {forwardedPays.length} Forwarded · ₹{Math.round(forwardedTotal).toLocaleString('en-IN')}
                    </span>
                    <span className={wbStyles.dossierSub}>
                      {forwardedPays.length === verifiedPays.length
                        ? 'All verified cleared'
                        : `${verifiedPays.length - forwardedPays.length} pending forward`}
                    </span>
                  </>
                ) : verifiedPays.length > 0 ? (
                  <span className={wbStyles.dossierValue} style={{ color: '#b45309' }}>
                    {verifiedPays.length} Pending Forward
                  </span>
                ) : (
                  <span className={wbStyles.dossierSub}>No verified receipts yet</span>
                )}
              </div>

              <div className={wbStyles.dossierItem}>
                <span className={wbStyles.dossierLabel}>SM Discount Rule</span>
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
                        {' · '}TKM Rs. {Math.round(Number(submission.sm_tkm_share || 0)).toLocaleString('en-IN')} / Nippon Rs. {Math.round(Number(submission.sm_nippon_share ?? smTot)).toLocaleString('en-IN')}
                      </span>
                    </>
                  );
                })() : (
                  <span className={wbStyles.dossierSub}>Pending SM verification</span>
                )}
              </div>

              <div className={wbStyles.dossierItem}>
                <span className={wbStyles.dossierLabel}>Documents</span>
                <div style={{ display: 'flex', gap: '8px', marginTop: '2px', flexWrap: 'wrap', alignItems: 'center' }}>
                  {renderDocPill(aadhaarDoc, 'Aadhaar', 'Aadhaar Card')}
                  {renderDocPill(panDoc, 'PAN', 'PAN Card')}
                  {renderDocPill(policyDoc, 'Policy', 'Motor Insurance Policy Certificate')}
                  {renderDocPill(saleLetterDoc, 'Sale Letter', 'Signed Sale Letter', true)}
                  {renderDocPill(disclaimerDoc, 'Disclaimer', 'Customer Disclaimer Document', true)}
                  {renderDocPill(vahanAckDoc, 'VAHAN Ack', 'VAHAN Acknowledgement Slip')}
                  {renderDocPill(form20Doc, 'Form 20', 'Form 20')}
                </div>
              </div>
            </div>

            <div>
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
                fastagDoc={fastagDoc}
                roadTaxDoc={roadTaxDoc}
                policyDoc={policyDoc}
                saleLetterDoc={saleLetterDoc}
                disclaimerDoc={disclaimerDoc}
                vahanAckDoc={vahanAckDoc}
                form20Doc={form20Doc}
                aadhaarDoc={aadhaarDoc}
                panDoc={panDoc}
                asParam={asParam}
              />
            </div>
          </div>
        </div>
      </div>
    </MotionConfig>
  );
}
