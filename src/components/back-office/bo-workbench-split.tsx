'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { Form20EditorModal } from './form20-editor-modal';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { recordBOPdi, recordBOVahanAndStatutory, dispatchBODepartment, resetBODispatches, simulateInsurancePolicyIssue } from '@/modules/bookings/actions';
import { fillDemoAccounts } from '@/modules/accounts/actions';
import { fillDemoAccessories } from '@/modules/accessories/actions';
import { bookingData } from '@/modules/bookings/fields';
import { getDefaultForm20Data } from '@/modules/back-office/form20-types';
import { downloadForm20PDF } from '@/modules/back-office/form20-pdf';
import type { Json } from '@/lib/database.types';
import styles from './bo-workbench-split.module.css';

interface BoWorkbenchSplitProps {
  bookingId: string;
  revision: number;
  bookingDataRaw: Json;
  allocationRef?: string | null;
  branchName?: string | null;
  customerName?: string | null;
  prep: any;
  docs: any[];
  insurancePolicy?: any;
  accountsRecord?: any;
  accessoriesRecord?: any;
  initialTab?: TabKey;
}

type TabKey = 'form20' | 'pdi' | 'vahan' | 'dispatches';

export function BoWorkbenchSplit({
  bookingId,
  revision,
  bookingDataRaw,
  allocationRef,
  branchName,
  customerName,
  prep,
  docs,
  insurancePolicy,
  accountsRecord,
  accessoriesRecord,
  initialTab,
}: BoWorkbenchSplitProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<TabKey>(initialTab || 'form20');

  useEffect(() => {
    if (initialTab && initialTab !== activeTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [isUploadingForm20, setIsUploadingForm20] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploadSuccess, setUploadSuccess] = useState('');

  const vahanAckDoc = docs.find(d => d.kind === 'vahan_ack' && d.status === 'ready');
  const form20Doc = docs.find(d => d.kind === 'form20' && d.status === 'ready');
  const disclaimerDoc = docs.find(d => d.kind === 'disclaimer' && d.status === 'ready');

  const isForm20Done = Boolean(prep?.form20_signed || form20Doc);
  const isPdiDone = prep?.pdi_status === 'passed';
  const isVahanDone = Boolean(prep?.vahan_app_no);
  const isDisclaimerDone = Boolean(prep?.disclaimer_signed || disclaimerDoc);
  const isBOPrepComplete = isForm20Done && isPdiDone && isVahanDone && isDisclaimerDone;

  // Step 1: Insurance
  const isInsuranceDispatched = Boolean(prep?.insurance_dispatched_at);
  const isInsuranceCompleted = Boolean(prep?.insurance_completed_at || insurancePolicy?.status === 'issued');
  const canDispatchInsurance = isBOPrepComplete && !isInsuranceDispatched;

  // Step 2: Accounts (Strict rule: Insurance must precede invoicing D-16)
  const isAccountsDispatched = Boolean(prep?.accounts_dispatched_at);
  const isAccountsCompleted = Boolean(prep?.accounts_completed_at || accountsRecord?.status === 'cleared' || accountsRecord?.invoice_number);
  const canDispatchAccounts = isInsuranceCompleted && !isAccountsDispatched;

  // Step 3: Accessories (Sequential: Accounts must be dispatched)
  const isAccessoriesDispatched = Boolean(prep?.accessories_dispatched_at);
  const isAccessoriesCompleted = Boolean(
    prep?.accessories_completed_at ||
    accessoriesRecord?.status === 'forwarded_bo' ||
    accessoriesRecord?.status === 'submitted_so' ||
    accessoriesRecord?.status === 'billed' ||
    accessoriesRecord?.bill_number
  );
  const canDispatchAccessories = isAccountsDispatched && !isAccessoriesDispatched;

  const isDispatchesDone = Boolean(isInsuranceDispatched && isAccountsDispatched && isAccessoriesDispatched);
  const completedTaskCount = [isForm20Done, isPdiDone, isVahanDone, isDispatchesDone].filter(Boolean).length;

  const savedForm20 = (bookingDataRaw && typeof bookingDataRaw === 'object' && !Array.isArray(bookingDataRaw))
    ? (bookingDataRaw as Record<string, any>).form20
    : null;

  const handleDownloadPdf = async () => {
    setIsDownloadingPdf(true);
    try {
      const bData = bookingData(bookingDataRaw);
      const fData = getDefaultForm20Data(bData, allocationRef, branchName, savedForm20);
      const filename = `Form20_${fData.chassis_no || bData.booking_number || 'draft'}.pdf`;
      await downloadForm20PDF(fData, filename);
    } catch {
      alert('Failed to generate Form 20 PDF. Please check connection and retry.');
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const handleUploadForm20 = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    const fileInput = formEl.elements.namedItem('file') as HTMLInputElement | null;
    const file = fileInput?.files?.[0];
    if (!file) {
      setUploadError('Please choose a scanned Form 20 file (PDF or JPEG).');
      return;
    }
    setIsUploadingForm20(true);
    setUploadError('');
    setUploadSuccess('');

    const body = new FormData();
    body.set('booking', bookingId);
    body.set('revision', String(revision));
    body.set('operation', crypto.randomUUID());
    body.set('kind', 'form20');
    body.set('file', file);

    try {
      const res = await fetch('/api/booking-documents', { method: 'POST', body });
      const result = await res.json();
      if (!res.ok) {
        setUploadError(result.error || 'Upload failed. Please retry.');
        return;
      }
      setUploadSuccess('Signed Form 20 successfully uploaded and archived.');
      formEl.reset();
      router.refresh();
    } catch {
      setUploadError('Network error while uploading. Please retry.');
    } finally {
      setIsUploadingForm20(false);
    }
  };

  return (
    <div className={styles.splitLayout}>
      {/* Left Navigation: Formal Structured Task List */}
      <div className={styles.leftNav} role="tablist" aria-label="Back Office Workflow Stages">
        <div className={styles.leftNavHeader}>
          <div className={styles.leftNavTitleRow}>
            <span className={styles.leftNavTitle}>Workflow Tasks</span>
            <span className={styles.leftNavProgressText}>{completedTaskCount} of 4 Complete</span>
          </div>
          <div className={styles.progressTrack}>
            <div className={styles.progressBar} style={{ width: `${(completedTaskCount / 4) * 100}%` }} />
          </div>
        </div>

        {/* Task 1: Form 20 */}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'form20'}
          className={`${styles.navItem} ${activeTab === 'form20' ? styles.navItemActive : ''}`}
          onClick={() => setActiveTab('form20')}
        >
          <div className={styles.navItemLeft}>
            <span className={`${styles.stepIndex} ${isForm20Done ? styles.stepIndexDone : ''}`}>
              {isForm20Done ? '✓' : '01'}
            </span>
            <div className={styles.navItemText}>
              <span className={styles.navItemTitle}>Form 20 Application</span>
              <span className={styles.navItemSubtitle}>RTO Registration Prep</span>
            </div>
          </div>
          <span className={`${styles.navItemBadge} ${isForm20Done ? styles.navItemBadgeDone : styles.navItemBadgePending}`}>
            {isForm20Done ? 'Ready' : 'Pending'}
          </span>
        </button>

        {/* Task 2: PDI */}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pdi'}
          className={`${styles.navItem} ${activeTab === 'pdi' ? styles.navItemActive : ''}`}
          onClick={() => setActiveTab('pdi')}
        >
          <div className={styles.navItemLeft}>
            <span className={`${styles.stepIndex} ${isPdiDone ? styles.stepIndexDone : ''}`}>
              {isPdiDone ? '✓' : '02'}
            </span>
            <div className={styles.navItemText}>
              <span className={styles.navItemTitle}>PDI Inspection</span>
              <span className={styles.navItemSubtitle}>Stockyard Technical Check</span>
            </div>
          </div>
          <span className={`${styles.navItemBadge} ${isPdiDone ? styles.navItemBadgeDone : styles.navItemBadgePending}`}>
            {isPdiDone ? 'Passed' : 'Pending'}
          </span>
        </button>

        {/* Task 3: VAHAN & Statutory */}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'vahan'}
          className={`${styles.navItem} ${activeTab === 'vahan' ? styles.navItemActive : ''}`}
          onClick={() => setActiveTab('vahan')}
        >
          <div className={styles.navItemLeft}>
            <span className={`${styles.stepIndex} ${isVahanDone ? styles.stepIndexDone : ''}`}>
              {isVahanDone ? '✓' : '03'}
            </span>
            <div className={styles.navItemText}>
              <span className={styles.navItemTitle}>VAHAN & Declarations</span>
              <span className={styles.navItemSubtitle}>Application & Disclaimers</span>
            </div>
          </div>
          <span className={`${styles.navItemBadge} ${isVahanDone ? styles.navItemBadgeDone : styles.navItemBadgePending}`}>
            {isVahanDone ? 'Staged' : 'Action Req'}
          </span>
        </button>

        {/* Task 4: Dispatches */}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'dispatches'}
          className={`${styles.navItem} ${activeTab === 'dispatches' ? styles.navItemActive : ''}`}
          onClick={() => setActiveTab('dispatches')}
        >
          <div className={styles.navItemLeft}>
            <span className={`${styles.stepIndex} ${isDispatchesDone ? styles.stepIndexDone : ''}`}>
              {isDispatchesDone ? '✓' : '04'}
            </span>
            <div className={styles.navItemText}>
              <span className={styles.navItemTitle}>Department Dispatches</span>
              <span className={styles.navItemSubtitle}>Insurance, Accounts, Accs</span>
            </div>
          </div>
          <span className={`${styles.navItemBadge} ${isDispatchesDone ? styles.navItemBadgeDone : (isInsuranceDispatched || isAccountsDispatched || isAccessoriesDispatched) ? styles.badgeWaiting : styles.navItemBadgePending}`}>
            {isDispatchesDone ? 'Done' : (isInsuranceDispatched || isAccountsDispatched || isAccessoriesDispatched) ? 'In Dispatch' : canDispatchInsurance ? 'Ready' : 'Pending'}
          </span>
        </button>
      </div>

      {/* Right Content Area: Active Form Pane */}
      <div className={styles.rightPane}>
        {/* Pane 1: Form 20 */}
        {activeTab === 'form20' && (
          <div>
            <div className={styles.paneHeader}>
              <div>
                <h2>Form 20 — Application for Motor Vehicle Registration</h2>
                <p>Statutory vehicle technical specifications for Kerala MVD, dealer certification, and customer signature.</p>
              </div>
              <span className={isForm20Done ? styles.badgePassed : styles.badgePending}>
                {isForm20Done ? 'Signed & Ready' : 'Pending Signature'}
              </span>
            </div>

            <div className={styles.formSection}>
              {/* Step 1: Prepare and Download Official Form 20 PDF */}
              <div className={styles.cardSectionHighlight}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '14px' }}>
                  <div>
                    <div className={styles.cardSectionTitle}>
                      Step 1 · Official RTO Application Form
                    </div>
                    <h3 className={styles.cardSectionHeading}>
                      Statutory Motor Vehicle Registration Application
                    </h3>
                    <p className={styles.cardSectionText}>
                      Pre-filled with Chassis ({allocationRef || 'Allocated VIN'}), Engine, Owner, Kerala weight, and Dealer Stamp.
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={handleDownloadPdf}
                      disabled={isDownloadingPdf}
                      className={styles.primaryBtn}
                      title="Download official Form 20 PDF with stamped details for physical ink signature"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="7 10 12 15 17 10" />
                        <line x1="12" y1="15" x2="12" y2="3" />
                      </svg>
                      <span>{isDownloadingPdf ? 'Generating PDF...' : 'Download Form 20 PDF'}</span>
                    </button>
                    <Form20EditorModal
                      bookingId={bookingId}
                      bookingDataRaw={bookingDataRaw}
                      allocationRef={allocationRef}
                      branchName={branchName}
                      savedForm20={savedForm20}
                    />
                  </div>
                </div>
              </div>

              {/* Step 2: Physical Ink Signing Guidance */}
              <div className={styles.noticeBox}>
                <strong>Physical Ink Signing Required:</strong> Print the generated Form 20 PDF. Have the customer physically sign as Registered Owner on Page 3 and Page 4, and affix the physical dealership stamp.
              </div>

              {/* Step 3: Upload Scanned & Signed Form 20 Copy */}
              <div className={styles.cardSection}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                  <div>
                    <div className={styles.cardSectionTitle}>
                      Step 2 · Upload Signed Copy
                    </div>
                    <h3 className={styles.cardSectionHeading}>
                      {form20Doc ? 'Signed Form 20 Physical Scan Attached' : 'Upload Signed & Scanned Form 20'}
                    </h3>
                    <p className={styles.cardSectionText}>
                      {form20Doc ? `Version ${form20Doc.version} verified and archived in file.` : 'Scan or photograph the ink-signed Form 20 and upload (PDF or JPEG, max 10MB).'}
                    </p>
                  </div>
                  {form20Doc && (
                    <DocumentPreviewModal
                      documentId={form20Doc.id}
                      label="Preview Scanned Form 20"
                      title="Form 20 Scanned Copy"
                      subtitle={`Customer: ${customerName || 'Registered Owner'}`}
                    />
                  )}
                </div>

                {/* Upload Form */}
                <form onSubmit={handleUploadForm20} style={{ marginTop: '14px', paddingTop: form20Doc ? '12px' : '0', borderTop: form20Doc ? '1px solid var(--line)' : 'none' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <input
                      type="file"
                      name="file"
                      accept=".pdf,image/jpeg,image/png"
                      required
                      style={{ fontSize: '13px' }}
                    />
                    <button
                      type="submit"
                      disabled={isUploadingForm20}
                      className={styles.primaryBtn}
                    >
                      {isUploadingForm20 ? 'Uploading...' : form20Doc ? 'Upload Replacement Scan' : 'Upload Signed Form 20'}
                    </button>
                  </div>
                  {uploadError && (
                    <div style={{ color: '#b91c1c', fontSize: '12px', marginTop: '6px', fontWeight: 550 }}>{uploadError}</div>
                  )}
                  {uploadSuccess && (
                    <div style={{ color: '#166534', fontSize: '12px', marginTop: '6px', fontWeight: 550 }}>{uploadSuccess}</div>
                  )}
                </form>
              </div>

              {/* Status Checklist Confirmation */}
              <ActionForm action={recordBOVahanAndStatutory} label="Update Statutory Records">
                <input type="hidden" name="operation" value={crypto.randomUUID()} />
                <input type="hidden" name="booking" value={bookingId} />
                <input type="hidden" name="revision" value={revision} />
                <input type="hidden" name="vahan_app_no" value={prep?.vahan_app_no || ''} />
                <input type="hidden" name="disclaimer_signed" value={prep?.disclaimer_signed ? 'on' : 'off'} />
                <input type="hidden" name="return_to" value={`/back-office/${bookingId}?toast=form20_saved`} />

                <label className={styles.checkboxLabel}>
                  <input
                    type="checkbox"
                    name="form20_signed"
                    defaultChecked={Boolean(prep?.form20_signed || form20Doc)}
                  />
                  <span>Form 20 physically signed by customer and confirmed in folder</span>
                </label>
              </ActionForm>
            </div>
          </div>
        )}

        {/* Pane 2: PDI Inspection */}
        {activeTab === 'pdi' && (
          <div>
            <div className={styles.paneHeader}>
              <div>
                <h2>Pre-Delivery Inspection (PDI)</h2>
                <p>Stockyard technical checklist, odometer, toolkit, battery health, and fitment clearance.</p>
              </div>
              <span className={prep?.pdi_status === 'passed' ? styles.badgePassed : prep?.pdi_status === 'rework' || prep?.pdi_status === 'failed' ? styles.badgeRework : styles.badgePending}>
                {prep?.pdi_status === 'passed' ? 'Passed' : prep?.pdi_status === 'rework' ? 'Rework Required' : prep?.pdi_status === 'failed' ? 'Failed' : 'Pending Inspection'}
              </span>
            </div>

            <div className={styles.formSection}>
              {prep?.pdi_completed_at && (
                <div style={{ fontSize: '12px', color: 'var(--muted)', marginBottom: '14px' }}>
                  Last recorded: {new Date(prep.pdi_completed_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                </div>
              )}

              <ActionForm action={recordBOPdi} label="Save PDI Status">
                <input type="hidden" name="operation" value={crypto.randomUUID()} />
                <input type="hidden" name="booking" value={bookingId} />
                <input type="hidden" name="revision" value={revision} />
                <input type="hidden" name="return_to" value={`/back-office/${bookingId}?toast=pdi_saved`} />

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>
                    Inspection Outcome
                    <select
                      name="pdi_status"
                      defaultValue={prep?.pdi_status === 'pending' ? 'passed' : prep?.pdi_status || 'passed'}
                      className={styles.formSelect}
                    >
                      <option value="passed">Passed (Vehicle fit for delivery)</option>
                      <option value="rework">Rework Required</option>
                      <option value="failed">Failed Inspection</option>
                    </select>
                  </label>
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>
                    Inspector Name & Stockyard
                    <input
                      name="inspector"
                      defaultValue={prep?.pdi_inspector_name || ''}
                      placeholder="e.g. Saju K. (Kalamassery Stockyard)"
                      required
                      className={styles.formInput}
                    />
                  </label>
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>
                    Inspection Notes & Checklist
                    <input
                      name="notes"
                      defaultValue={prep?.pdi_notes || ''}
                      placeholder="e.g. Toolkit verified, battery healthy, odometer 12 km"
                      className={styles.formInput}
                    />
                  </label>
                </div>
              </ActionForm>
            </div>
          </div>
        )}

        {/* Pane 3: VAHAN & Statutory */}
        {activeTab === 'vahan' && (
          <div>
            <div className={styles.paneHeader}>
              <div>
                <h2>VAHAN Staging & Statutory Signatures</h2>
                <p>Kerala VAHAN application reference entry, disclaimer signatures, and statutory slips.</p>
              </div>
              <span className={isVahanDone ? styles.badgePassed : styles.badgePending}>
                {isVahanDone ? 'Staged' : 'Action Required'}
              </span>
            </div>

            <div className={styles.formSection}>
              {/* Attached Scans */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '20px' }}>
                {vahanAckDoc && (
                  <div style={{ padding: '8px 12px', background: 'white', border: '1px solid var(--line)', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '13px' }}>
                    <span style={{ color: '#166534', fontWeight: 600 }}>VAHAN Slip (v{vahanAckDoc.version})</span>
                    <DocumentPreviewModal documentId={vahanAckDoc.id} label="Preview" title="VAHAN Acknowledgement Receipt" subtitle={`App: ${prep?.vahan_app_no || ''}`} />
                  </div>
                )}
                {disclaimerDoc && (
                  <div style={{ padding: '8px 12px', background: 'white', border: '1px solid var(--line)', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '13px' }}>
                    <span style={{ color: '#166534', fontWeight: 600 }}>Disclaimer Scan (v{disclaimerDoc.version})</span>
                    <DocumentPreviewModal documentId={disclaimerDoc.id} label="Preview" title="Customer Disclaimer Copy" subtitle={`Customer: ${customerName || ''}`} />
                  </div>
                )}
              </div>

              <ActionForm action={recordBOVahanAndStatutory} label="Save VAHAN & Signatures">
                <input type="hidden" name="operation" value={crypto.randomUUID()} />
                <input type="hidden" name="booking" value={bookingId} />
                <input type="hidden" name="revision" value={revision} />
                <input type="hidden" name="return_to" value={`/back-office/${bookingId}?toast=vahan_saved`} />

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>
                    VAHAN Application Reference No
                    <input
                      name="vahan_app_no"
                      defaultValue={prep?.vahan_app_no || ''}
                      placeholder="e.g. KL-07-2026-AP-00918"
                      className={styles.formInput}
                    />
                  </label>
                </div>

                <div style={{ margin: '14px 0 20px' }}>
                  <label className={styles.checkboxLabel}>
                    <input type="checkbox" name="form20_signed" defaultChecked={Boolean(prep?.form20_signed)} />
                    <span>Customer Form 20 physically signed</span>
                  </label>
                  <label className={styles.checkboxLabel}>
                    <input type="checkbox" name="disclaimer_signed" defaultChecked={Boolean(prep?.disclaimer_signed)} />
                    <span>Customer disclaimer declaration signed</span>
                  </label>
                </div>
              </ActionForm>
            </div>
          </div>
        )}

        {/* Pane 4: Dispatches */}
        {activeTab === 'dispatches' && (
          <div>
            <div className={styles.paneHeader}>
              <div>
                <h2>Departmental Sequential Dispatches</h2>
                <p>Dispatch the booking file in sequence to Insurance, Accounts, and Accessories departments.</p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span className={isDispatchesDone ? styles.badgePassed : styles.badgePending}>
                  {isDispatchesDone ? 'Fully Dispatched' : 'Pending Dispatches'}
                </span>
                {(isInsuranceDispatched || isAccountsDispatched || isAccessoriesDispatched) && (
                  <ActionForm action={resetBODispatches} label="Reset Sequence">
                    <input type="hidden" name="booking" value={bookingId} />
                    <input type="hidden" name="return_to" value={`/back-office/${bookingId}?tab=dispatches`} />
                  </ActionForm>
                )}
              </div>
            </div>

            <div className={styles.dispatchesGrid}>
              {/* Card 1: Step 1 - Insurance */}
              <div
                className={`${styles.dispatchCard} ${
                  isInsuranceCompleted
                    ? styles.dispatchCardCompleted
                    : isInsuranceDispatched
                    ? styles.dispatchCardWaiting
                    : canDispatchInsurance
                    ? styles.dispatchCardReady
                    : styles.dispatchCardLocked
                }`}
              >
                <div>
                  <div className={styles.stepPill}>Step 1 of 3</div>
                  <div className={styles.dispatchCardTop}>
                    <span className={styles.dispatchCardTitle}>Insurance Desk</span>
                    <span
                      className={`${styles.badge} ${
                        isInsuranceCompleted
                          ? styles.badgePassed
                          : isInsuranceDispatched
                          ? styles.badgeWaiting
                          : canDispatchInsurance
                          ? styles.readyBadge
                          : styles.badgePending
                      }`}
                    >
                      {isInsuranceCompleted
                        ? 'Policy Issued'
                        : isInsuranceDispatched
                        ? 'Waiting for Insurance'
                        : canDispatchInsurance
                        ? 'Ready to Dispatch'
                        : 'Locked'}
                    </span>
                  </div>
                  <p className={styles.dispatchCardDesc}>
                    Underwrites motor policy, binds cover note, and issues official policy document.
                  </p>

                  {insurancePolicy?.policy_number && (
                    <div className={styles.completedDetails}>
                      Policy #{insurancePolicy.policy_number} issued by {insurancePolicy.company_name || 'Toyota Protect'}
                    </div>
                  )}

                  {!canDispatchInsurance && !isInsuranceDispatched && (
                    <div className={styles.lockedNotice}>
                      <span>Locked: Form 20, Disclaimer, VAHAN reference, and Passed PDI required.</span>
                    </div>
                  )}

                  {isInsuranceDispatched && !isInsuranceCompleted && (
                    <div className={styles.waitingBanner}>
                      <div className={styles.waitingBannerTitle}>
                        <span className={styles.statusDotActive} />
                        <span>Sent to Insurance Desk · Awaiting Underwriting</span>
                      </div>
                      <p className={styles.waitingBannerText}>
                        Dispatched {prep?.insurance_dispatched_at ? new Date(prep.insurance_dispatched_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'recently'}. Awaiting Insurance executive to bind cover note and issue the motor policy document.
                      </p>
                      <div className={styles.actionButtonGroup}>
                        <Link href="/insurance" className={styles.deskLinkBtn}>
                          Open Insurance Desk →
                        </Link>
                        <ActionForm action={simulateInsurancePolicyIssue} label="Simulate Policy Issue (Test)">
                          <input type="hidden" name="booking" value={bookingId} />
                          <input type="hidden" name="revision" value={revision} />
                          <input type="hidden" name="return_to" value={`/back-office/${bookingId}?tab=dispatches&toast=policy_issued`} />
                        </ActionForm>
                      </div>
                    </div>
                  )}
                </div>

                {canDispatchInsurance && (
                  <ActionForm action={dispatchBODepartment} label="Dispatch to Insurance">
                    <input type="hidden" name="operation" value={crypto.randomUUID()} />
                    <input type="hidden" name="booking" value={bookingId} />
                    <input type="hidden" name="revision" value={revision} />
                    <input type="hidden" name="target_dept" value="insurance" />
                    <input type="hidden" name="return_to" value={`/back-office/${bookingId}?tab=dispatches&toast=insurance_dispatched`} />
                  </ActionForm>
                )}
              </div>

              {/* Card 2: Step 2 - Accounts */}
              <div
                className={`${styles.dispatchCard} ${
                  isAccountsCompleted
                    ? styles.dispatchCardCompleted
                    : isAccountsDispatched
                    ? styles.dispatchCardWaiting
                    : canDispatchAccounts
                    ? styles.dispatchCardReady
                    : styles.dispatchCardLocked
                }`}
              >
                <div>
                  <div className={styles.stepPill}>Step 2 of 3</div>
                  <div className={styles.dispatchCardTop}>
                    <span className={styles.dispatchCardTitle}>Accounts Desk</span>
                    <span
                      className={`${styles.badge} ${
                        isAccountsCompleted
                          ? styles.badgePassed
                          : isAccountsDispatched
                          ? styles.badgeWaiting
                          : canDispatchAccounts
                          ? styles.readyBadge
                          : styles.badgePending
                      }`}
                    >
                      {isAccountsCompleted
                        ? 'Invoice Cleared'
                        : isAccountsDispatched
                        ? 'Waiting for Accounts'
                        : canDispatchAccounts
                        ? 'Ready to Dispatch'
                        : 'Locked'}
                    </span>
                  </div>
                  <p className={styles.dispatchCardDesc}>
                    Issues commercial tax invoice, road tax receipt, FASTag, and clearance (requires issued policy).
                  </p>

                  {accountsRecord?.invoice_number && (
                    <div className={styles.completedDetails}>
                      Invoice #{accountsRecord.invoice_number} · Cleared
                    </div>
                  )}

                  {!canDispatchAccounts && !isAccountsDispatched && (
                    <div className={styles.lockedNotice}>
                      <span>
                        {!isInsuranceDispatched
                          ? 'Locked: Complete Step 1 (Insurance) first.'
                          : 'Locked: Waiting for Insurance to issue policy (Rule D-16).'}
                      </span>
                    </div>
                  )}

                  {isAccountsDispatched && !isAccountsCompleted && (
                    <div className={styles.waitingBanner}>
                      <div className={styles.waitingBannerTitle}>
                        <span className={styles.statusDotActive} />
                        <span>Sent to Accounts Desk · Awaiting Invoice & Clearance</span>
                      </div>
                      <p className={styles.waitingBannerText}>
                        Dispatched {prep?.accounts_dispatched_at ? new Date(prep.accounts_dispatched_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'recently'}. Awaiting commercial tax invoice, road tax receipt, FASTag, and clearance.
                      </p>
                      <div className={styles.actionButtonGroup}>
                        <Link href="/accounts" className={styles.deskLinkBtn}>
                          Open Accounts Desk →
                        </Link>
                        <ActionForm action={fillDemoAccounts} label="Simulate Invoice & Clear (Test)">
                          <input type="hidden" name="booking" value={bookingId} />
                          <input type="hidden" name="revision" value={revision} />
                          <input type="hidden" name="return_to" value={`/back-office/${bookingId}?tab=dispatches&toast=accounts_cleared`} />
                        </ActionForm>
                      </div>
                    </div>
                  )}
                </div>

                {canDispatchAccounts && (
                  <ActionForm action={dispatchBODepartment} label="Dispatch to Accounts">
                    <input type="hidden" name="operation" value={crypto.randomUUID()} />
                    <input type="hidden" name="booking" value={bookingId} />
                    <input type="hidden" name="revision" value={revision} />
                    <input type="hidden" name="target_dept" value="accounts" />
                    <input type="hidden" name="return_to" value={`/back-office/${bookingId}?tab=dispatches&toast=accounts_dispatched`} />
                  </ActionForm>
                )}
              </div>

              {/* Card 3: Step 3 - Accessories */}
              <div
                className={`${styles.dispatchCard} ${
                  isAccessoriesCompleted
                    ? styles.dispatchCardCompleted
                    : isAccessoriesDispatched
                    ? styles.dispatchCardWaiting
                    : canDispatchAccessories
                    ? styles.dispatchCardReady
                    : styles.dispatchCardLocked
                }`}
              >
                <div>
                  <div className={styles.stepPill}>Step 3 of 3</div>
                  <div className={styles.dispatchCardTop}>
                    <span className={styles.dispatchCardTitle}>Accessories Desk</span>
                    <span
                      className={`${styles.badge} ${
                        isAccessoriesCompleted
                          ? styles.badgePassed
                          : isAccessoriesDispatched
                          ? styles.badgeWaiting
                          : canDispatchAccessories
                          ? styles.readyBadge
                          : styles.badgePending
                      }`}
                    >
                      {isAccessoriesCompleted
                        ? 'Forwarded to BO'
                        : isAccessoriesDispatched
                        ? 'Waiting for Accessories'
                        : canDispatchAccessories
                        ? 'Ready to Dispatch'
                        : 'Locked'}
                    </span>
                  </div>
                  <p className={styles.dispatchCardDesc}>
                    Fits optional parts & TGA items, bills accessories, and signs margin sheet.
                  </p>

                  {accessoriesRecord?.bill_number && (
                    <div className={styles.completedDetails}>
                      Bill #{accessoriesRecord.bill_number} · Billed & Forwarded
                    </div>
                  )}

                  {!canDispatchAccessories && !isAccessoriesDispatched && (
                    <div className={styles.lockedNotice}>
                      <span>Locked: Step 2 (Accounts) must be dispatched first.</span>
                    </div>
                  )}

                  {isAccessoriesDispatched && !isAccessoriesCompleted && (
                    <div className={styles.waitingBanner}>
                      <div className={styles.waitingBannerTitle}>
                        <span className={styles.statusDotActive} />
                        <span>Sent to Accessories Desk · Awaiting Fitment & Billing</span>
                      </div>
                      <p className={styles.waitingBannerText}>
                        Dispatched {prep?.accessories_dispatched_at ? new Date(prep.accessories_dispatched_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'recently'}. Awaiting accessories fitment, billing, and margin sheet sign-off.
                      </p>
                      <div className={styles.actionButtonGroup}>
                        <Link href="/accessories" className={styles.deskLinkBtn}>
                          Open Accessories Desk →
                        </Link>
                        <ActionForm action={fillDemoAccessories} label="Simulate Bill & Forward (Test)">
                          <input type="hidden" name="booking" value={bookingId} />
                          <input type="hidden" name="revision" value={revision} />
                          <input type="hidden" name="return_to" value={`/back-office/${bookingId}?tab=dispatches&toast=accessories_forwarded`} />
                        </ActionForm>
                      </div>
                    </div>
                  )}
                </div>

                {canDispatchAccessories && (
                  <ActionForm action={dispatchBODepartment} label="Dispatch to Accessories">
                    <input type="hidden" name="operation" value={crypto.randomUUID()} />
                    <input type="hidden" name="booking" value={bookingId} />
                    <input type="hidden" name="revision" value={revision} />
                    <input type="hidden" name="target_dept" value="accessories" />
                    <input type="hidden" name="return_to" value={`/back-office/${bookingId}?tab=dispatches&toast=accessories_dispatched`} />
                  </ActionForm>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
