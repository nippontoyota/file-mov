'use client';

import { useState } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import { ActionForm } from '@/components/action-form';
import { Form20InlineEditor } from './form20-inline-editor';
import { recordBOPdi, dispatchBODepartment } from '@/modules/bookings/actions';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { Json } from '@/lib/database.types';
import styles from './bo-workbench-split.module.css';

interface BoWorkbenchSplitProps {
  bookingId: string;
  revision: number;
  bookingDataRaw: Json;
  allocationRef?: string | null;
  branchName?: string | null;
  customerName?: string | null;
  prep: Record<string, unknown> | null | undefined;
  docs: Array<Record<string, unknown>>;
  insurancePolicy?: Record<string, unknown> | null;
  accountsRecord?: Record<string, unknown> | null;
  accessoriesRecord?: Record<string, unknown> | null;
  initialTab?: TabKey | 'form20' | 'vahan' | 'dispatches';
  splitMode?: boolean;
  onSavedForm20?: (saved: Form20Data) => void;
}

type TabKey = 'pdi' | 'forms';
type FormTemplateKey = 'hub' | 'form20' | 'form34';

function normalizeTab(tab?: TabKey | 'form20' | 'vahan' | 'dispatches'): TabKey {
  if (tab === 'form20' || tab === 'forms') return 'forms';
  return 'pdi';
}

function AnimatedStepTick({ done, index }: { done: boolean; index: string }) {
  return (
    <span className={`${styles.stepIndex} ${done ? styles.stepIndexDone : ''}`}>
      <AnimatePresence mode="wait" initial={false}>
        {done ? (
          <motion.svg
            key="check"
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.6, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 460, damping: 24 }}
          >
            <motion.path
              d="M5 13l4 4L19 7"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1], delay: 0.05 }}
            />
          </motion.svg>
        ) : (
          <motion.span
            key="index"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ duration: 0.15 }}
          >
            {index}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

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
  splitMode = false,
  onSavedForm20,
}: BoWorkbenchSplitProps) {
  const [prevInitialTab, setPrevInitialTab] = useState(initialTab);
  const [prevRevision, setPrevRevision] = useState(revision);
  const [activeTab, setActiveTab] = useState<TabKey>(() => normalizeTab(initialTab));
  const [selectedForm, setSelectedForm] = useState<FormTemplateKey>(() => (initialTab === 'form20' ? 'form20' : 'hub'));
  const hasSavedPdiInitially = Boolean(prep?.pdi_completed_at || (prep?.pdi_status && prep.pdi_status !== 'pending'));
  const [isEditingPdi, setIsEditingPdi] = useState(!hasSavedPdiInitially);

  if (initialTab !== prevInitialTab) {
    setPrevInitialTab(initialTab);
    if (initialTab) {
      setActiveTab(normalizeTab(initialTab));
      if (initialTab === 'form20') {
        setSelectedForm('form20');
      }
    }
  }
  if (revision !== prevRevision) {
    setPrevRevision(revision);
    if (hasSavedPdiInitially) {
      setIsEditingPdi(false);
    }
  }

  const form20Doc = docs.find(d => d.kind === 'form20' && d.status === 'ready');

  const isForm20Done = Boolean(prep?.form20_signed || form20Doc);
  const isPdiDone = prep?.pdi_status === 'passed';
  const isPdiSaved = Boolean(prep?.pdi_completed_at || (prep?.pdi_status && prep.pdi_status !== 'pending'));
  const isBOPrepComplete = isForm20Done && isPdiDone;

  // Step 1: Insurance
  const isInsuranceDispatched = Boolean(prep?.insurance_dispatched_at);
  const isInsuranceCompleted = Boolean(prep?.insurance_completed_at || insurancePolicy?.status === 'issued');
  const canDispatchInsurance = isBOPrepComplete && !isInsuranceDispatched;

  // Step 2: Accounts (Strict rule: Insurance must precede invoicing D-16)
  const isAccountsDispatched = Boolean(prep?.accounts_dispatched_at);
  const isAccountsCompleted = Boolean(prep?.accounts_completed_at || accountsRecord?.status === 'cleared' || accountsRecord?.invoice_number);
  const canDispatchAccounts = isInsuranceCompleted && !isAccountsDispatched;

  // Step 3: Accessories (Parallel: can be dispatched whenever)
  const isAccessoriesDispatched = Boolean(prep?.accessories_dispatched_at);
  const isAccessoriesCompleted = Boolean(
    prep?.accessories_completed_at ||
    accessoriesRecord?.status === 'forwarded_bo' ||
    accessoriesRecord?.status === 'submitted_so' ||
    accessoriesRecord?.status === 'billed' ||
    accessoriesRecord?.bill_number
  );
  const resolvedTab: TabKey = activeTab === 'forms' && !isPdiDone ? 'pdi' : activeTab;
  const isFullWidthForm = resolvedTab === 'forms' && selectedForm === 'form20';

  const savedForm20 = (prep?.form20_data as Partial<Form20Data> | null | undefined)
    ?? ((bookingDataRaw && typeof bookingDataRaw === 'object' && !Array.isArray(bookingDataRaw))
      ? ((bookingDataRaw as Record<string, unknown>).form20 as Partial<Form20Data> | undefined)
      : null);

  return (
    <MotionConfig reducedMotion="user">
    <div className={`${styles.splitLayout} ${splitMode ? styles.splitLayoutCompact : ''}`} data-print-passthrough="true">
      {/* Left Navigation */}
      {!isFullWidthForm && (
        <div className={styles.leftNav} role="tablist" aria-label="Back Office Stages" data-no-print="true">
        {/* Step 1: PDI */}
        <button
          type="button"
          role="tab"
          aria-selected={resolvedTab === 'pdi'}
          className={`${styles.navItem} ${isPdiDone ? styles.navItemDone : ''} ${resolvedTab === 'pdi' ? styles.navItemActive : ''}`}
          onClick={() => setActiveTab('pdi')}
        >
          <div className={styles.navItemLeft}>
            <AnimatedStepTick done={isPdiDone} index="01" />
            <span className={styles.navItemTitle}>PDI Inspection</span>
          </div>
        </button>

        {/* Step 2: Forms (Locked until PDI is passed) */}
        <button
          type="button"
          role="tab"
          aria-selected={resolvedTab === 'forms'}
          aria-disabled={!isPdiDone}
          disabled={!isPdiDone}
          title={!isPdiDone ? 'Complete and pass PDI first' : 'Open Forms'}
          className={`${styles.navItem} ${!isPdiDone ? styles.navItemDisabled : ''} ${isForm20Done ? styles.navItemDone : ''} ${resolvedTab === 'forms' ? styles.navItemActive : ''}`}
          onClick={() => {
            if (!isPdiDone) return;
            setActiveTab('forms');
            setSelectedForm('hub');
          }}
        >
          <div className={styles.navItemLeft}>
            <AnimatedStepTick done={isForm20Done} index="02" />
            <span className={styles.navItemTitle}>Forms</span>
          </div>
        </button>
        </div>
      )}

      {/* Right Content Area */}
      <div className={styles.rightPane} data-print-passthrough="true">
        {/* Pane 1: PDI Inspection */}
        {resolvedTab === 'pdi' && (
          <div className={isPdiDone && !isEditingPdi ? styles.pdiPassedSurface : undefined}>
            <div className={styles.paneHeader}>
              <div>
                <h2>Pre-Delivery Inspection (PDI)</h2>
              </div>
              <span className={prep?.pdi_status === 'passed' ? styles.badgePassed : prep?.pdi_status === 'rework' || prep?.pdi_status === 'failed' ? styles.badgeRework : styles.badgePending}>
                {prep?.pdi_status === 'passed' ? 'Passed' : prep?.pdi_status === 'rework' ? 'Rework Required' : prep?.pdi_status === 'failed' ? 'Failed' : 'Pending'}
              </span>
            </div>

            <div className={styles.formSection}>
              {!isEditingPdi && isPdiSaved ? (
                <div>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>
                      Outcome
                      <input
                        type="text"
                        readOnly
                        disabled
                        value={prep?.pdi_status === 'passed' ? 'Passed' : prep?.pdi_status === 'rework' ? 'Rework Required' : prep?.pdi_status === 'failed' ? 'Failed' : 'Pending'}
                        className={`${styles.formInput} ${styles.pdiLockedInput}`}
                      />
                    </label>
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>
                      Inspector &amp; Stockyard
                      <input
                        type="text"
                        readOnly
                        disabled
                        value={String(prep?.pdi_inspector_name || '')}
                        className={`${styles.formInput} ${styles.pdiLockedInput}`}
                      />
                    </label>
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>
                      Notes
                      <input
                        type="text"
                        readOnly
                        disabled
                        value={String(prep?.pdi_notes || '—')}
                        className={`${styles.formInput} ${styles.pdiLockedInput}`}
                      />
                    </label>
                  </div>

                  <div style={{ marginTop: '20px' }}>
                    <button
                      type="button"
                      className={styles.greenEditBtn}
                      onClick={() => setIsEditingPdi(true)}
                    >
                      Edit
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <ActionForm action={recordBOPdi} label="Save PDI Status">
                    <input type="hidden" name="operation" value={crypto.randomUUID()} />
                    <input type="hidden" name="booking" value={bookingId} />
                    <input type="hidden" name="revision" value={revision} />
                    <input type="hidden" name="return_to" value={`/back-office/${bookingId}?tab=pdi&toast=pdi_saved`} />

                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>
                        Outcome
                        <select
                          name="pdi_status"
                          defaultValue={prep?.pdi_status === 'pending' ? 'passed' : String(prep?.pdi_status || 'passed')}
                          className={styles.formSelect}
                        >
                          <option value="passed">Passed</option>
                          <option value="rework">Rework Required</option>
                          <option value="failed">Failed</option>
                        </select>
                      </label>
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>
                        Inspector &amp; Stockyard
                        <input
                          name="inspector"
                          defaultValue={String(prep?.pdi_inspector_name || '')}
                          placeholder="e.g. Saju K. (Kalamassery Stockyard)"
                          required
                          className={styles.formInput}
                        />
                      </label>
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>
                        Notes
                        <input
                          name="notes"
                          defaultValue={String(prep?.pdi_notes || '')}
                          placeholder="e.g. Toolkit verified, battery healthy, odometer 12 km"
                          className={styles.formInput}
                        />
                      </label>
                    </div>
                  </ActionForm>
                  {isPdiSaved && (
                    <div style={{ marginTop: '12px' }}>
                      <button
                        type="button"
                        className={styles.formBackBtn}
                        onClick={() => setIsEditingPdi(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Pane 2: Forms Hub & Individual Form Views */}
        {resolvedTab === 'forms' && isPdiDone && (
          <div>
            {selectedForm === 'hub' && (
              <div>
                <div className={styles.paneHeader}>
                  <div>
                    <h2>Forms</h2>
                    <p>Choose a form to fill or upload.</p>
                  </div>
                </div>

                <div className={styles.formsGrid}>
                  {/* Form 20 Card */}
                  <div className={styles.formTemplateCard}>
                    <div>
                      <div className={styles.formTemplateTop}>
                        <span className={styles.formTemplateCode}>Form 20</span>
                        <span className={`${styles.navItemBadge} ${isForm20Done ? styles.navItemBadgeDone : styles.navItemBadgePending}`}>
                          {isForm20Done ? 'Ready' : 'Pending'}
                        </span>
                      </div>
                      <h3 className={styles.formTemplateTitle}>Motor Vehicle Registration</h3>
                      <p className={styles.formTemplateDesc}>
                        RTO Form 20 PDF, edit fields, and upload signed scan.
                      </p>
                    </div>
                    <div>
                      <button
                        type="button"
                        className={styles.primaryBtn}
                        onClick={() => setSelectedForm('form20')}
                      >
                        Open Form 20 →
                      </button>
                    </div>
                  </div>

                  {/* Form 34 Card */}
                  <div className={styles.formTemplateCard}>
                    <div>
                      <div className={styles.formTemplateTop}>
                        <span className={styles.formTemplateCode}>Form 34</span>
                        <span className={`${styles.navItemBadge} ${styles.navItemBadgePending}`}>
                          Empty
                        </span>
                      </div>
                      <h3 className={styles.formTemplateTitle}>Hire-Purchase / Hypothecation</h3>
                      <p className={styles.formTemplateDesc}>
                        Template not added yet.
                      </p>
                    </div>
                    <div>
                      <button
                        type="button"
                        className={styles.formBackBtn}
                        onClick={() => setSelectedForm('form34')}
                      >
                        Open Form 34 →
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {selectedForm === 'form20' && (
              <div data-print-passthrough="true">
                <Form20InlineEditor
                  bookingId={bookingId}
                  revision={revision}
                  bookingDataRaw={bookingDataRaw}
                  allocationRef={allocationRef}
                  branchName={branchName}
                  customerName={customerName}
                  savedForm20={savedForm20}
                  signedDoc={form20Doc ? { id: String(form20Doc.id), version: Number(form20Doc.version) } : null}
                  onBack={() => setSelectedForm('hub')}
                  splitMode={splitMode}
                  onSavedForm20={onSavedForm20}
                />
              </div>
            )}

            {selectedForm === 'form34' && (
              <div>
                <div className={styles.formBackRow}>
                  <button
                    type="button"
                    className={styles.formBackBtn}
                    onClick={() => setSelectedForm('hub')}
                  >
                    ← Back to Forms
                  </button>
                </div>

                <div className={styles.paneHeader}>
                  <div>
                    <h2>Form 34</h2>
                  </div>
                </div>

                <div className={styles.emptyFormState}>
                  <h3>Form 34</h3>
                  <p>Empty for now.</p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right Side Rail: Clean Department Buttons (hidden in Split View so form gets full 50%) */}
      {!splitMode && (
      <aside className={styles.rightActionsRail} aria-label="Departments" data-no-print="true">
        <div className={styles.railSection}>
          <h3 className={styles.railHeading}>Send to Departments</h3>

          <div className={styles.railButtonStack}>
            {/* Insurance */}
            {isInsuranceCompleted ? (
              <div className={styles.railDoneBadge}>
                <span>Insurance · Issued</span>
                {Boolean(insurancePolicy?.policy_number) && <small>Policy #{String(insurancePolicy?.policy_number)}</small>}
              </div>
            ) : isInsuranceDispatched ? (
              <Link href="/insurance" className={styles.railSentLink}>
                <span>Insurance · Waiting</span>
                <span>Open →</span>
              </Link>
            ) : (
              <div className={styles.railBtnWrap}>
                <ActionForm
                  action={dispatchBODepartment}
                  label="Insurance"
                  disabled={!canDispatchInsurance}
                  disabledReason="Complete PDI and upload signed Form 20 first."
                  hideDisabledReasonText
                >
                  <input type="hidden" name="operation" value={crypto.randomUUID()} />
                  <input type="hidden" name="booking" value={bookingId} />
                  <input type="hidden" name="revision" value={revision} />
                  <input type="hidden" name="target_dept" value="insurance" />
                  <input type="hidden" name="return_to" value={`/back-office/${bookingId}?toast=insurance_dispatched`} />
                </ActionForm>
              </div>
            )}

            {/* Accounts (greyed out until Insurance completes) */}
            {isAccountsCompleted ? (
              <div className={styles.railDoneBadge}>
                <span>Accounts · Cleared</span>
                {Boolean(accountsRecord?.invoice_number) && <small>Invoice #{String(accountsRecord?.invoice_number)}</small>}
              </div>
            ) : isAccountsDispatched ? (
              <Link href="/accounts" className={styles.railSentLink}>
                <span>Accounts · Waiting</span>
                <span>Open →</span>
              </Link>
            ) : (
              <div className={styles.railBtnWrap}>
                <ActionForm
                  action={dispatchBODepartment}
                  label="Accounts"
                  disabled={!canDispatchAccounts}
                  disabledReason="Insurance policy must be issued before Accounts."
                  hideDisabledReasonText
                >
                  <input type="hidden" name="operation" value={crypto.randomUUID()} />
                  <input type="hidden" name="booking" value={bookingId} />
                  <input type="hidden" name="revision" value={revision} />
                  <input type="hidden" name="target_dept" value="accounts" />
                  <input type="hidden" name="return_to" value={`/back-office/${bookingId}?toast=accounts_dispatched`} />
                </ActionForm>
              </div>
            )}

            {/* Accessories (parallel — unlocked anytime) */}
            {isAccessoriesCompleted ? (
              <div className={styles.railDoneBadge}>
                <span>Accessories · Done</span>
                {Boolean(accessoriesRecord?.bill_number) && <small>Bill #{String(accessoriesRecord?.bill_number)}</small>}
              </div>
            ) : isAccessoriesDispatched ? (
              <Link href="/accessories" className={styles.railSentLink}>
                <span>Accessories · Waiting</span>
                <span>Open →</span>
              </Link>
            ) : (
              <div className={styles.railBtnWrap}>
                <ActionForm action={dispatchBODepartment} label="Accessories">
                  <input type="hidden" name="operation" value={crypto.randomUUID()} />
                  <input type="hidden" name="booking" value={bookingId} />
                  <input type="hidden" name="revision" value={revision} />
                  <input type="hidden" name="target_dept" value="accessories" />
                  <input type="hidden" name="return_to" value={`/back-office/${bookingId}?toast=accessories_dispatched`} />
                </ActionForm>
              </div>
            )}
          </div>
        </div>
      </aside>
      )}
    </div>
    </MotionConfig>
  );
}
