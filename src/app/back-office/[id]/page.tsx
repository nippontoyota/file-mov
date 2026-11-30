import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { WorkspaceShell } from '@/components/workspace/shell';
import { ObfPreviewModal } from '@/components/bookings/obf-preview-modal';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { BoWorkbenchSplit } from '@/components/back-office/bo-workbench-split';
import { bookingData } from '@/modules/bookings/fields';
import { uuid } from '@/lib/errors';
import styles from '../workbench.module.css';

export const metadata: Metadata = { title: 'BO' };

export default async function BackOfficeWorkbenchPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ tab?: string; toast?: string }>;
}) {
  const session = await requireStaff('bo');
  const boMembership = session.memberships.find(m => ['BO', 'SM', 'Admin'].includes(m.role));
  if (!boMembership) redirect('/workspace');

  const { id } = await params;
  if (!uuid.test(id)) notFound();

  const search = await searchParams;
  const initialTab = (search?.tab === 'form20' || search?.tab === 'pdi' || search?.tab === 'vahan' || search?.tab === 'dispatches')
    ? search.tab
    : undefined;

  const [bookingRes, docsRes, paymentsRes, insuranceRes, accountsRes, accessoriesRes] = await Promise.all([
    session.client
      .from('bookings')
      .select('id,customer_id,state,revision,updated_at,so_name,data,deleted_at,branches(name),teams(name),sales_submissions(allocation_ref,allocated_at,allocator_name,sm_approved_at,sm_approver_name),bo_preparations(*)')
      .eq('id', id)
      .maybeSingle(),
    session.client
      .from('booking_documents')
      .select('id,kind,filename,status,version')
      .eq('booking_id', id)
      .order('version', { ascending: false }),
    session.client
      .from('booking_payments')
      .select('id,amount,payment_method,payment_type,reference_no,status,receipt_no,created_at')
      .eq('booking_id', id)
      .order('created_at', { ascending: false }),
    session.client
      .from('insurance_policies')
      .select('id,status,policy_number,issued_at,company_name')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('accounts_records')
      .select('id,status,invoice_number,invoiced_at,fastag_tag_id,road_tax_receipt_no')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('accessories_records')
      .select('id,status,total_amount,issued_at')
      .eq('booking_id', id)
      .maybeSingle(),
  ]);

  if (bookingRes.error || !bookingRes.data || bookingRes.data.deleted_at) {
    notFound();
  }

  const b = bookingRes.data;
  const docs = docsRes.data || [];
  const payments = paymentsRes.data || [];

  const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
  const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
  const data = bookingData(b.data);

  const advancePayment = payments.find(p => p.payment_type === 'booking_advance');
  const balancePayment = payments.find(p => p.payment_type === 'balance_payment');

  const vahanAckDoc = docs.find(d => d.kind === 'vahan_ack' && d.status === 'ready');
  const form20Doc = docs.find(d => d.kind === 'form20' && d.status === 'ready');
  const disclaimerDoc = docs.find(d => d.kind === 'disclaimer' && d.status === 'ready');
  const aadhaarDoc = docs.find(d => d.kind === 'aadhaar' && d.status === 'ready');
  const panDoc = docs.find(d => d.kind === 'pan' && d.status === 'ready');

  const isBOReady = b.state === 'bo_review' || b.state === 'allocated';
  const isVahanStaged = Boolean(prep?.vahan_app_no && prep?.form20_signed);

  return (
    <WorkspaceShell {...session} page="back-office">
      <div className={styles.workbench}>
        <Link href="/back-office" className={styles.backLink}>
          ← Back to Back Office Queue
        </Link>

        {/* Workbench Header */}
        <div className={styles.header}>
          <div>
            <span className={styles.eyebrow}>Back Office Workbench / PDI & Statutory Preparation</span>
            <h1 className={styles.title}>{data.customer_name || 'Customer Booking'}</h1>
            <p className={styles.subtitle}>
              Customer ID: <strong>{b.customer_id || 'Not entered'}</strong> · Booking: <strong>{data.booking_number || b.id.slice(0, 8)}</strong> · {b.branches?.name || 'Showroom'}
            </p>
          </div>

          <div className={styles.headerActions}>
            <ObfPreviewModal booking={b} advancePayment={advancePayment} submission={sub} />
          </div>
        </div>

        {/* Master File Reference Strip */}
        <div className={styles.dossierSummary}>
          <div className={styles.dossierItem}>
            <span className={styles.dossierLabel}>Allocated Vehicle</span>
            <span className={styles.dossierValue}>{data.model || 'Toyota Model'}</span>
            <span className={styles.dossierSub}>
              Suffix: {data.suffix_1 || 'Std'} · Colour: {data.colour_1 || 'Std'}
            </span>
          </div>

          <div className={styles.dossierItem}>
            <span className={styles.dossierLabel}>Chassis / VIN Reference</span>
            <span className={styles.dossierValue} style={{ fontFamily: 'monospace', color: '#1e40af' }}>
              {sub?.allocation_ref || 'Awaiting Allocation'}
            </span>
            <span className={styles.dossierSub}>Stockyard matching unit</span>
          </div>

          {sub?.allocation_ref && (
            <div className={styles.dossierItem} style={{ borderLeft: '2.5px solid #22c55e', paddingLeft: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <img src="/images/verified.png" alt="Verified" style={{ width: '30px', height: '30px', objectFit: 'contain' }} />
                <div>
                  <span className={styles.dossierLabel} style={{ color: '#15803d', fontWeight: 700 }}>SM Dealer Sign-Off</span>
                  <span className={styles.dossierValue} style={{ fontSize: '12.5px', color: '#166534' }}>
                    Signed & Verified
                  </span>
                </div>
              </div>
              <span className={styles.dossierSub}>
                By {sub.allocator_name || sub.sm_approver_name || 'Sales Manager'}
              </span>
            </div>
          )}

          <div className={styles.dossierItem}>
            <span className={styles.dossierLabel}>KYC Documents</span>
            <div style={{ display: 'flex', gap: '8px', marginTop: '2px', flexWrap: 'wrap' }}>
              {aadhaarDoc ? (
                <DocumentPreviewModal
                  documentId={aadhaarDoc.id}
                  label="Aadhaar Attached"
                  title="Aadhaar Card"
                  subtitle={data.customer_name || 'Customer'}
                />
              ) : (
                <span style={{ color: '#b91c1c', fontSize: '12px' }}>Aadhaar Missing</span>
              )}
              {panDoc ? (
                <DocumentPreviewModal
                  documentId={panDoc.id}
                  label="PAN Attached"
                  title="PAN Card"
                  subtitle={data.customer_name || 'Customer'}
                />
              ) : (
                <span style={{ color: '#b91c1c', fontSize: '12px' }}>PAN Missing</span>
              )}
            </div>
          </div>

          <div className={styles.dossierItem}>
            <span className={styles.dossierLabel}>Commercial Clearances</span>
            <span className={styles.dossierValue} style={{ fontSize: '13px' }}>
              {advancePayment?.status === 'verified' ? (
                <span style={{ color: '#15803d' }}>Advance: #{advancePayment.receipt_no}</span>
              ) : (
                <span style={{ color: '#b45309' }}>Advance Pending</span>
              )}
            </span>
            <span className={styles.dossierSub}>
              {balancePayment?.status === 'verified' ? (
                <span style={{ color: '#15803d' }}>Balance: #{balancePayment.receipt_no}</span>
              ) : (
                <span style={{ color: '#b45309' }}>Balance Pending</span>
              )}
            </span>
          </div>
        </div>

        {!isBOReady && (
          <div style={{ padding: '14px 18px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', marginBottom: '20px', color: '#92400e', fontSize: '13px' }}>
            <strong>Note:</strong> This booking file is currently in Sales review ({b.state}). Back Office preparation and department dispatches will formalize once fully approved by Sales.
          </div>
        )}

        {/* Split-Layout Workbench matching the UI diagram */}
        <BoWorkbenchSplit
          bookingId={id}
          revision={b.revision}
          bookingDataRaw={b.data}
          allocationRef={sub?.allocation_ref}
          branchName={b.branches?.name}
          customerName={data.customer_name}
          prep={prep}
          docs={docs}
          insurancePolicy={insuranceRes.data}
          accountsRecord={accountsRes.data}
          accessoriesRecord={accessoriesRes.data}
          initialTab={initialTab}
        />
      </div>
    </WorkspaceShell>
  );
}
