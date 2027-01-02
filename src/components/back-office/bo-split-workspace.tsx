'use client';

import Link from 'next/link';
import { MotionConfig } from 'framer-motion';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { EXTRA_KYC_KIND_SET, kycKindLabel } from '@/modules/bookings/kyc';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import {
  RegistrationTypePill,
  extractRegistrationType,
} from '@/components/workspace/registration-type-pill';
import { FrozenPortalShell } from '@/components/workspace/frozen-file-banner';
import type { LedgerPaymentItem } from '@/components/ledger/ledger-types';
import { BoWorkbenchSplit } from './bo-workbench-split';
import type { Json } from '@/lib/database.types';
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
  initialTab?: 'stage1' | 'pdi' | 'vahan' | 'forms' | 'form20';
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
  const isGatePassFrozen = Boolean(
    deliveryRecord?.sm_gate_pass_approved_at || deliveryRecord?.gate_pass_no,
  );
  const frozenPassNo = String(
    deliveryRecord?.sm_gate_pass_no || deliveryRecord?.gate_pass_no || '',
  );

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={`${splitStyles.shell} ${splitStyles.shellFixed}`}
        data-print-passthrough="true"
      >
        <div className={splitStyles.workspaceRow} data-print-passthrough="true">
          <div className={splitStyles.mainColumn} data-print-passthrough="true">
            <div className={splitStyles.topWorkspaceBar} data-no-print="true">
              <div className={splitStyles.topWorkspaceLeft}>
                <div className={splitStyles.topTitleRow}>
                  <Link href="/back-office?as=bo" className={splitStyles.topBackLink} title="Back to Back Office Queue">
                    ← Queue
                  </Link>
                  <h1 className={splitStyles.topCustomerTitle}>{customerName || 'Customer Booking'}</h1>
                  <span className={splitStyles.topBookingMeta}>
                    Order ID: {bookingNumber || booking.id.slice(0, 8)} · {booking.branches?.name || 'Showroom'}
                  </span>
                  <RegistrationTypePill type={extractRegistrationType(booking.data)} showMissing />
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
                    <span className={splitStyles.topDossierKey}>KYC (4)</span>
                    {(() => {
                      const photoDoc = docs.find(d => d.kind === 'customer_photo' && d.status === 'ready');
                      return photoDoc ? (
                        <DocumentPreviewModal
                          documentId={String(photoDoc.id)}
                          label="Photo"
                          title="Customer Photograph"
                          subtitle={customerName || 'Customer'}
                        />
                      ) : (
                        <span className={splitStyles.topMissingBadge}>Photo Missing</span>
                      );
                    })()}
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
                    {(() => {
                      const dlDoc = docs.find(d => d.kind === 'driving_licence' && d.status === 'ready');
                      return dlDoc ? (
                        <DocumentPreviewModal
                          documentId={String(dlDoc.id)}
                          label="Driving Licence"
                          title="Driving Licence"
                          subtitle={customerName || 'Customer'}
                        />
                      ) : (
                        <span className={splitStyles.topMissingBadge}>DL Missing</span>
                      );
                    })()}
                    {Array.from(
                      docs
                        .filter(
                          d =>
                            d.status === 'ready' &&
                            String(d.kind) !== 'driving_licence' &&
                            EXTRA_KYC_KIND_SET.has(String(d.kind)),
                        )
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
            </div>

            {!isBOReady && (
              <div data-no-print="true" style={{ padding: '8px 14px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', marginTop: '10px', color: '#92400e', fontSize: '12.5px', flexShrink: 0 }}>
                <strong>Note:</strong> This booking file is currently in Sales review ({booking.state}). Back Office preparation and department dispatches will formalize once fully approved by Sales.
              </div>
            )}

            <div className={splitStyles.mainColumnBody} data-print-passthrough="true">
              <FrozenPortalShell
                frozen={isGatePassFrozen}
                bookingId={booking.id}
                passNo={frozenPassNo}
                approvedAt={deliveryRecord?.sm_gate_pass_approved_at ? String(deliveryRecord.sm_gate_pass_approved_at) : null}
                approvedBy={deliveryRecord?.sm_gate_pass_approved_by_name ? String(deliveryRecord.sm_gate_pass_approved_by_name) : null}
                canPreviewGatePass={false}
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
              />
              </FrozenPortalShell>
            </div>
          </div>
        </div>
      </div>
    </MotionConfig>
  );
}
