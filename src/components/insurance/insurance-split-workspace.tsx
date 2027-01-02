'use client';

import Link from 'next/link';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { EXTRA_KYC_KIND_SET, kycKindLabel } from '@/modules/bookings/kyc';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import {
  RegistrationTypePill,
  extractRegistrationType,
} from '@/components/workspace/registration-type-pill';
import { FrozenPortalShell } from '@/components/workspace/frozen-file-banner';
import { InsuranceWorkbench, type InsurancePolicyRecord } from './insurance-workbench';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { Json } from '@/lib/database.types';
import splitStyles from '@/components/back-office/bo-split-workspace.module.css';

interface PaymentSummary {
  amount: number | string;
  payment_method?: string;
  reference_no?: string;
  receipt_no?: string | null;
  status?: string;
  created_at?: string;
}

interface InsuranceSplitWorkspaceProps {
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
    id: string;
    amount: number | string;
    payment_method: string;
    payment_type: string;
    reference_no: string;
    status: string;
    receipt_no: string | null;
    created_at: string;
  }>;
  prep: {
    insurance_dispatched_at?: string | null;
    insurance_completed_at?: string | null;
    bo_stage1_finalised_at?: string | null;
    bo_stage1_finalised_by_name?: string | null;
    form20_data?: Partial<Form20Data> | null;
  } | null;
  policy?: InsurancePolicyRecord | null;
  delivery?: {
    sm_gate_pass_approved_at?: string | null;
    sm_gate_pass_approved_by_name?: string | null;
    sm_gate_pass_no?: string | null;
    gate_pass_no?: string | null;
  } | null;
  docs: Array<{ id: string; kind: string; filename: string; status: string; version: number }>;
  aadhaarDoc?: { id: string } | null;
  panDoc?: { id: string } | null;
  customerPhotoDoc?: { id: string } | null;
  dlDoc?: { id: string } | null;
  form20Doc?: { id: string; version?: number } | null;
  policyDoc?: { id: string; version?: number } | null;
  asParam?: string;
}

export function InsuranceSplitWorkspace({
  booking,
  customerName,
  bookingNumber,
  submission,
  prep,
  policy,
  delivery = null,
  docs,
  aadhaarDoc,
  panDoc,
  customerPhotoDoc,
  dlDoc,
  form20Doc,
  policyDoc,
  asParam = '',
}: InsuranceSplitWorkspaceProps) {
  const backQueueHref = asParam ? `/insurance?as=${encodeURIComponent(asParam)}` : '/insurance';
  const isGatePassFrozen = Boolean(delivery?.sm_gate_pass_approved_at || delivery?.gate_pass_no);
  const frozenPassNo = delivery?.sm_gate_pass_no || delivery?.gate_pass_no || '';

  return (
    <div style={{ maxWidth: 1080, margin: '0 auto', padding: '4px 12px 56px' }}>
      <div className={splitStyles.workspaceRow}>
        <div className={splitStyles.mainColumn}>
          <div className={splitStyles.topWorkspaceBar}>
            <div className={splitStyles.topWorkspaceLeft}>
              <div className={splitStyles.topTitleRow}>
                <Link href={backQueueHref} className={splitStyles.topBackLink}>
                  ← Queue
                </Link>
                <h1 className={splitStyles.topCustomerTitle}>{customerName || 'Customer Booking'}</h1>
                <span className={splitStyles.topBookingMeta}>
                  Order ID: {bookingNumber || booking.id.slice(0, 8)}
                </span>
                <RegistrationTypePill type={extractRegistrationType(booking.data)} showMissing />
                <SpecialRequestBadge
                  active={Boolean(submission?.tl_special_request)}
                  notes={submission?.tl_special_request_notes}
                />
              </div>

              <div className={splitStyles.topDossierRow}>
                <span className={splitStyles.topDossierChip}>
                  <span className={splitStyles.topDossierKey}>KYC (4)</span>
                  {customerPhotoDoc ? (
                    <DocumentPreviewModal
                      documentId={customerPhotoDoc.id}
                      label="Photo"
                      title="Customer Photo"
                      subtitle={customerName || 'Customer'}
                    />
                  ) : (
                    <span className={splitStyles.topMissingBadge}>Photo Missing</span>
                  )}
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
                  {dlDoc ? (
                    <DocumentPreviewModal
                      documentId={dlDoc.id}
                      label="Driving Licence"
                      title="Driving Licence"
                      subtitle={customerName || 'Customer'}
                    />
                  ) : (
                    <span className={splitStyles.topMissingBadge}>DL Missing</span>
                  )}
                  {Array.from(
                    docs
                      .filter(d => d.status === 'ready' && d.kind !== 'driving_licence' && EXTRA_KYC_KIND_SET.has(d.kind))
                      .reduce((acc, doc) => {
                        if (!acc.has(doc.kind)) acc.set(doc.kind, doc);
                        return acc;
                      }, new Map<string, (typeof docs)[number]>())
                      .values(),
                  ).map((doc) => (
                    <DocumentPreviewModal
                      key={doc.id}
                      documentId={doc.id}
                      label={kycKindLabel(doc.kind)}
                      title={kycKindLabel(doc.kind)}
                      subtitle={customerName || 'Customer'}
                    />
                  ))}
                  {form20Doc && (
                    <DocumentPreviewModal
                      documentId={form20Doc.id}
                      label="Form 20"
                      title="Form 20"
                      subtitle={customerName || 'Customer'}
                    />
                  )}
                </span>
              </div>
            </div>
          </div>

          <FrozenPortalShell
            frozen={isGatePassFrozen}
            bookingId={booking.id}
            passNo={frozenPassNo}
            approvedAt={delivery?.sm_gate_pass_approved_at}
            approvedBy={delivery?.sm_gate_pass_approved_by_name}
            canPreviewGatePass={false}
          >
          <InsuranceWorkbench
            bookingId={booking.id}
            revision={booking.revision}
            bookingDataRaw={booking.data}
            allocationRef={submission?.allocation_ref}
            submission={submission}
            prep={prep}
            policy={policy}
            policyDoc={policyDoc}
            aadhaarDoc={aadhaarDoc}
            panDoc={panDoc}
            customerPhotoDoc={customerPhotoDoc}
            dlDoc={dlDoc}
            form20Doc={form20Doc}
            asParam={asParam}
          />
          </FrozenPortalShell>
        </div>
      </div>
    </div>
  );
}
