import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { WorkspaceShell } from '@/components/workspace/shell';
import { ActionForm } from '@/components/action-form';
import { ObfPreviewModal } from '@/components/bookings/obf-preview-modal';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { bookingData } from '@/modules/bookings/fields';
import { uuid } from '@/lib/errors';
import { recordBOPdi, recordBOVahanAndStatutory, dispatchBODepartment, fillDemoBOPrep } from '@/modules/bookings/actions';
import styles from '../workbench.module.css';

export const metadata: Metadata = { title: 'BO' };

export default async function BackOfficeWorkbenchPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireStaff('bo');
  const boMembership = session.memberships.find(m => ['BO', 'SM', 'Admin'].includes(m.role));
  if (!boMembership) redirect('/workspace');

  const { id } = await params;
  if (!uuid.test(id)) notFound();

  const [bookingRes, docsRes, paymentsRes] = await Promise.all([
    session.client
      .from('bookings')
      .select('id,customer_id,state,revision,updated_at,so_name,data,deleted_at,branches(name),teams(name),sales_submissions(allocation_ref,allocated_at),bo_preparations(*)')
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
            <ObfPreviewModal booking={b} advancePayment={advancePayment} />
            <Link
              href={`/bookings/${id}`}
              target="_blank"
              className={styles.secondaryBtn}
              title="Open the full master sales dossier in a new tab"
            >
              <span>View Master Dossier</span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                <polyline points="15 3 21 3 21 9" />
                <line x1="10" y1="14" x2="21" y2="3" />
              </svg>
            </Link>
            <ActionForm action={fillDemoBOPrep} label="Quick Demo Fill" secondary>
              <input type="hidden" name="booking" value={id} />
              <input type="hidden" name="revision" value={b.revision} />
              <input type="hidden" name="return_to" value={`/back-office/${id}?toast=saved`} />
            </ActionForm>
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

        {/* Task 1: Pre-Delivery Inspection (PDI) & Task 2: VAHAN Staging */}
        <div className={styles.taskGrid} style={{ marginBottom: '24px' }}>
          {/* Card 1: PDI Inspection */}
          <div className={styles.taskCard}>
            <div>
              <div className={styles.taskCardTop}>
                <span className={styles.taskTitle}>1. Pre-Delivery Inspection (PDI)</span>
                <span className={prep?.pdi_status === 'passed' ? styles.badgePassed : prep?.pdi_status === 'rework' ? styles.badgeRework : prep?.pdi_status === 'failed' ? styles.badgeRework : styles.badgePending}>
                  {prep?.pdi_status === 'passed' ? 'Passed' : prep?.pdi_status === 'rework' ? 'Rework' : prep?.pdi_status === 'failed' ? 'Failed' : 'Pending'}
                </span>
              </div>
              <div className={styles.taskDetail}>
                <strong>Inspector:</strong> {prep?.pdi_inspector_name || 'Not inspected yet'}
              </div>
              <div className={styles.taskDetail}>
                <strong>Inspection Notes:</strong> {prep?.pdi_notes || 'No inspection notes entered.'}
              </div>
              {prep?.pdi_completed_at && (
                <small style={{ color: 'var(--muted)', display: 'block', marginBottom: '12px' }}>
                  Completed {new Date(prep.pdi_completed_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                </small>
              )}
            </div>

            <div style={{ marginTop: '16px', paddingTop: '14px', borderTop: '1px solid var(--line)' }}>
              <ActionForm action={recordBOPdi} label="Save PDI Status">
                <input type="hidden" name="operation" value={randomUUID()} />
                <input type="hidden" name="booking" value={id} />
                <input type="hidden" name="revision" value={b.revision} />
                <input type="hidden" name="return_to" value={`/back-office/${id}?toast=pdi_saved`} />
                <label style={{ display: 'block', margin: '6px 0', fontSize: '12px', fontWeight: 600 }}>
                  Inspection Outcome
                  <select
                    name="pdi_status"
                    defaultValue={prep?.pdi_status === 'pending' ? 'passed' : prep?.pdi_status || 'passed'}
                    style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)', background: 'white' }}
                  >
                    <option value="passed">Passed (Vehicle fit for delivery)</option>
                    <option value="rework">Rework Required</option>
                    <option value="failed">Failed Inspection</option>
                  </select>
                </label>
                <label style={{ display: 'block', margin: '6px 0', fontSize: '12px', fontWeight: 600 }}>
                  Inspector Name & Stockyard
                  <input
                    name="inspector"
                    defaultValue={prep?.pdi_inspector_name || ''}
                    placeholder="e.g. Saju K. (Kalamassery Stockyard)"
                    required
                    style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)', background: 'white' }}
                  />
                </label>
                <label style={{ display: 'block', margin: '6px 0 10px', fontSize: '12px', fontWeight: 600 }}>
                  Inspection Notes & Checklist
                  <input
                    name="notes"
                    defaultValue={prep?.pdi_notes || ''}
                    placeholder="e.g. Toolkit verified, battery healthy, odometer 12 km"
                    style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)', background: 'white' }}
                  />
                </label>
              </ActionForm>
            </div>
          </div>

          {/* Card 2: VAHAN & Statutory Signatures */}
          <div className={styles.taskCard}>
            <div>
              <div className={styles.taskCardTop}>
                <span className={styles.taskTitle}>2. VAHAN Staging & Signatures</span>
                <span className={isVahanStaged ? styles.badgePassed : styles.badgePending}>
                  {isVahanStaged ? 'Staged' : 'Action Required'}
                </span>
              </div>
              <div className={styles.taskDetail}>
                <strong>VAHAN App Reference:</strong> {prep?.vahan_app_no || 'Not entered yet'}
              </div>
              <div className={styles.taskDetail}>
                <strong>Form 20 (RTO Form):</strong> {prep?.form20_signed ? 'Signed by customer' : 'Pending signature'}
              </div>
              <div className={styles.taskDetail}>
                <strong>Customer Disclaimer:</strong> {prep?.disclaimer_signed ? 'Signed by customer' : 'Pending signature'}
              </div>

              {/* Uploaded Scans */}
              <div style={{ margin: '10px 0', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {vahanAckDoc && (
                  <div style={{ padding: '6px 10px', background: 'white', border: '1px solid var(--line)', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12px' }}>
                    <span style={{ color: '#166534', fontWeight: 600 }}>VAHAN Slip (v{vahanAckDoc.version})</span>
                    <DocumentPreviewModal documentId={vahanAckDoc.id} label="Preview" title="VAHAN Acknowledgement Receipt" subtitle={`App: ${prep?.vahan_app_no || ''}`} />
                  </div>
                )}
                {form20Doc && (
                  <div style={{ padding: '6px 10px', background: 'white', border: '1px solid var(--line)', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12px' }}>
                    <span style={{ color: '#166534', fontWeight: 600 }}>Form 20 Scan (v{form20Doc.version})</span>
                    <DocumentPreviewModal documentId={form20Doc.id} label="Preview" title="Form 20 Scanned Copy" subtitle={`Registered to: ${data.registration_name || ''}`} />
                  </div>
                )}
                {disclaimerDoc && (
                  <div style={{ padding: '6px 10px', background: 'white', border: '1px solid var(--line)', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12px' }}>
                    <span style={{ color: '#166534', fontWeight: 600 }}>Disclaimer Scan (v{disclaimerDoc.version})</span>
                    <DocumentPreviewModal documentId={disclaimerDoc.id} label="Preview" title="Customer Disclaimer Copy" subtitle={`Customer: ${data.customer_name || ''}`} />
                  </div>
                )}
              </div>
            </div>

            <div style={{ marginTop: '16px', paddingTop: '14px', borderTop: '1px solid var(--line)' }}>
              <ActionForm action={recordBOVahanAndStatutory} label="Save VAHAN & Signatures">
                <input type="hidden" name="operation" value={randomUUID()} />
                <input type="hidden" name="booking" value={id} />
                <input type="hidden" name="revision" value={b.revision} />
                <input type="hidden" name="return_to" value={`/back-office/${id}?toast=vahan_saved`} />
                <label style={{ display: 'block', margin: '6px 0', fontSize: '12px', fontWeight: 600 }}>
                  VAHAN Application Reference No
                  <input
                    name="vahan_app_no"
                    defaultValue={prep?.vahan_app_no || ''}
                    placeholder="e.g. KL-07-2026-AP-00918"
                    style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)', background: 'white' }}
                  />
                </label>
                <div style={{ margin: '8px 0' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600 }}>
                    <input type="checkbox" name="form20_signed" defaultChecked={prep?.form20_signed} />
                    <span>Customer Form 20 physically signed</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px', fontSize: '12px', fontWeight: 600 }}>
                    <input type="checkbox" name="disclaimer_signed" defaultChecked={prep?.disclaimer_signed} />
                    <span>Customer disclaimer declaration signed</span>
                  </label>
                </div>
              </ActionForm>
            </div>
          </div>
        </div>

        {/* Task 3: Departmental Dispatch Block */}
        <div className={styles.sectionBlock}>
          <div className={styles.sectionHeader}>
            <div>
              <h2>3. Departmental Parallel Dispatches</h2>
              <p>Once PDI is verified and VAHAN registration forms are ready, dispatch the file to downstream departments.</p>
            </div>
            {prep?.insurance_dispatched_at && prep?.accounts_dispatched_at && prep?.accessories_dispatched_at ? (
              <span className={styles.badgePassed}>Fully Dispatched</span>
            ) : (
              <span className={styles.badgePending}>Pending Dispatches</span>
            )}
          </div>

          <div className={styles.dispatchGrid}>
            {/* Card 1: Insurance Dispatch */}
            <div className={styles.dispatchCard}>
              <div>
                <div className={styles.dispatchHeader}>
                  <span className={styles.dispatchTitle}>Insurance Desk</span>
                  <span className={prep?.insurance_dispatched_at ? styles.badgePassed : styles.badgePending}>
                    {prep?.insurance_dispatched_at ? 'Dispatched' : 'Pending'}
                  </span>
                </div>
                <p className={styles.dispatchDesc}>
                  Underwrites motor policy, binds cover note, and issues policy document.
                </p>
                {prep?.insurance_dispatched_at && (
                  <small style={{ color: 'var(--muted)', display: 'block', marginBottom: '12px' }}>
                    Dispatched {new Date(prep.insurance_dispatched_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                  </small>
                )}
              </div>

              {!prep?.insurance_dispatched_at && (
                <ActionForm action={dispatchBODepartment} label="Dispatch to Insurance">
                  <input type="hidden" name="operation" value={randomUUID()} />
                  <input type="hidden" name="booking" value={id} />
                  <input type="hidden" name="revision" value={b.revision} />
                  <input type="hidden" name="target_dept" value="insurance" />
                  <input type="hidden" name="return_to" value={`/back-office/${id}?toast=insurance_dispatched`} />
                </ActionForm>
              )}
            </div>

            {/* Card 2: Accounts Dispatch */}
            <div className={styles.dispatchCard}>
              <div>
                <div className={styles.dispatchHeader}>
                  <span className={styles.dispatchTitle}>Accounts Desk</span>
                  <span className={prep?.accounts_dispatched_at ? styles.badgePassed : styles.badgePending}>
                    {prep?.accounts_dispatched_at ? 'Dispatched' : 'Pending'}
                  </span>
                </div>
                <p className={styles.dispatchDesc}>
                  Issues commercial tax invoice, road tax receipt, FASTag, and delivery clearance.
                </p>
                {prep?.accounts_dispatched_at && (
                  <small style={{ color: 'var(--muted)', display: 'block', marginBottom: '12px' }}>
                    Dispatched {new Date(prep.accounts_dispatched_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                  </small>
                )}
              </div>

              {!prep?.accounts_dispatched_at && (
                <ActionForm action={dispatchBODepartment} label="Dispatch to Accounts">
                  <input type="hidden" name="operation" value={randomUUID()} />
                  <input type="hidden" name="booking" value={id} />
                  <input type="hidden" name="revision" value={b.revision} />
                  <input type="hidden" name="target_dept" value="accounts" />
                  <input type="hidden" name="return_to" value={`/back-office/${id}?toast=accounts_dispatched`} />
                </ActionForm>
              )}
            </div>

            {/* Card 3: Accessories Dispatch */}
            <div className={styles.dispatchCard}>
              <div>
                <div className={styles.dispatchHeader}>
                  <span className={styles.dispatchTitle}>Accessories Desk</span>
                  <span className={prep?.accessories_dispatched_at ? styles.badgePassed : styles.badgePending}>
                    {prep?.accessories_dispatched_at ? 'Dispatched' : 'Pending'}
                  </span>
                </div>
                <p className={styles.dispatchDesc}>
                  Fits optional parts & TGA items, bills accessories, and signs margin sheet.
                </p>
                {prep?.accessories_dispatched_at && (
                  <small style={{ color: 'var(--muted)', display: 'block', marginBottom: '12px' }}>
                    Dispatched {new Date(prep.accessories_dispatched_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                  </small>
                )}
              </div>

              {!prep?.accessories_dispatched_at && (
                <ActionForm action={dispatchBODepartment} label="Dispatch to Accessories">
                  <input type="hidden" name="operation" value={randomUUID()} />
                  <input type="hidden" name="booking" value={id} />
                  <input type="hidden" name="revision" value={b.revision} />
                  <input type="hidden" name="target_dept" value="accessories" />
                  <input type="hidden" name="return_to" value={`/back-office/${id}?toast=accessories_dispatched`} />
                </ActionForm>
              )}
            </div>
          </div>
        </div>
      </div>
    </WorkspaceShell>
  );
}
