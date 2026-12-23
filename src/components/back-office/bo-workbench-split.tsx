'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import { toast } from '@/components/toast';
import { Form20InlineEditor } from './form20-inline-editor';
import { BoExtraFormEditor } from './bo-extra-form-editor';
import { BoStage1Editor } from './bo-stage1-editor';
import { dispatchBODepartment } from '@/modules/bookings/actions';
import { saveBoAddedForms } from '@/modules/back-office/actions';
import {
  getCoverageTypeLabel,
  getExternalReasonLabel,
  getPolicyTenureLabel,
} from '@/modules/insurance/constants';
import { bookingData } from '@/modules/bookings/fields';
import {
  buildDefaultStage1,
  type RegistrationStage1Data,
} from '@/modules/bookings/registration';
import {
  BO_FORMS_CATALOG,
  getBoFormSpec,
  resolveAddedBoForms,
  type BoFormKey,
} from '@/modules/back-office/forms-catalog';
import {
  type ExtraFormKey,
  type ExtraFormsDataMap,
  type ExtraFormValues,
} from '@/modules/back-office/extra-forms';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { Json } from '@/lib/database.types';
import styles from './bo-workbench-split.module.css';

interface BoWorkbenchSplitProps {
  bookingId: string;
  revision: number;
  bookingDataRaw: Json;
  allocationRef?: string | null;
  submission?: SubmissionInfo | null;
  branchName?: string | null;
  customerName?: string | null;
  prep: Record<string, unknown> | null | undefined;
  docs: Array<Record<string, unknown>>;
  insurancePolicy?: Record<string, unknown> | null;
  accountsRecord?: Record<string, unknown> | null;
  accessoriesRecord?: Record<string, unknown> | null;
  initialTab?: TabKey | 'pdi' | 'form20' | 'vahan' | 'dispatches';
  splitMode?: boolean;
  onSavedForm20?: (saved: Form20Data) => void;
  onSavedExtraForm?: (key: ExtraFormKey, saved: ExtraFormValues) => void;
}

type DeptKey = 'pdi' | 'insurance' | 'accounts' | 'accessories';

const DEPT_META: Record<DeptKey, { label: string; confirmDesc: string }> = {
  pdi: {
    label: 'PDI',
    confirmDesc: 'Hand over BO-finalised vehicle details to the Stockyard PDI officer for inspection and delivery readiness.',
  },
  insurance: {
    label: 'Insurance',
    confirmDesc: 'Hand over BO-finalised vehicle & customer contact details to Insurance desk to issue the motor policy.',
  },
  accounts: {
    label: 'Accounts',
    confirmDesc: 'Hand over this file to the Accounts desk for invoicing, road tax, and FASTag.',
  },
  accessories: {
    label: 'Accessories',
    confirmDesc: 'Hand over this file to the Accessories desk for preparation and billing.',
  },
};

type DeptModalState =
  | { dept: DeptKey; mode: 'confirm'; error?: string }
  | { dept: DeptKey; mode: 'blocked'; reason: string; actionStep?: 'stage1' | 'form20' }
  | null;

type TabKey = 'stage1' | 'forms';
type FormTemplateKey = 'hub' | BoFormKey;

function normalizeTab(tab?: TabKey | 'pdi' | 'form20' | 'vahan' | 'dispatches'): TabKey {
  if (tab === 'form20' || tab === 'forms') return 'forms';
  return 'stage1';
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
  submission,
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
  onSavedExtraForm,
}: BoWorkbenchSplitProps) {
  const [prevInitialTab, setPrevInitialTab] = useState(initialTab);
  const [activeTab, setActiveTab] = useState<TabKey>(() => normalizeTab(initialTab));
  const [selectedForm, setSelectedForm] = useState<FormTemplateKey>(() => (initialTab === 'form20' ? 'form20' : 'hub'));
  const [deptModal, setDeptModal] = useState<DeptModalState>(null);
  const [isDispatching, startDispatchTransition] = useTransition();
  const [isSavingForms, startSaveFormsTransition] = useTransition();
  const [showAddFormsModal, setShowAddFormsModal] = useState(false);
  const dispatchOpRef = useRef<string | null>(null);
  const rightPaneRef = useRef<HTMLDivElement | null>(null);

  const parsedBookingData = bookingData(bookingDataRaw);
  const savedS1 = (submission?.registration_stage1_data || null) as Partial<RegistrationStage1Data> | null;
  const aadhaarDocRef = (() => {
    const raw = docs.find(d => d.kind === 'aadhaar' && d.status === 'ready');
    return raw ? { id: String(raw.id), filename: raw.filename ? String(raw.filename) : null, version: Number(raw.version) } : null;
  })();
  const panDocRef = (() => {
    const raw = docs.find(d => d.kind === 'pan' && d.status === 'ready');
    return raw ? { id: String(raw.id), filename: raw.filename ? String(raw.filename) : null, version: Number(raw.version) } : null;
  })();
  const photoDocRef = (() => {
    const raw = docs.find(d => d.kind === 'customer_photo' && d.status === 'ready');
    return raw ? { id: String(raw.id), filename: raw.filename ? String(raw.filename) : null, version: Number(raw.version) } : null;
  })();
  const stage1Defaults = buildDefaultStage1({
    bookingData: parsedBookingData,
    financeType: submission?.finance_type,
    outerFinanceBank: submission?.outer_finance_bank,
    tlConfirmedDeliveryDate: submission?.tl_confirmed_delivery_date,
    savedStage1: savedS1,
    ctdmsInvoiceNo: submission?.ctdms_invoice_no,
    customerPhotoDocId: photoDocRef?.id || null,
  });

  const formDocByKey = (key: BoFormKey) => {
    const raw = docs.find(d => d.kind === key && d.status === 'ready');
    return raw ? { id: String(raw.id), version: Number(raw.version) } : null;
  };
  const form20Doc = formDocByKey('form20');
  const savedFormsData = (prep?.forms_data as ExtraFormsDataMap | null | undefined) ?? null;

  const computedAddedForms = (() => {
    const base = resolveAddedBoForms(
      prep?.added_forms,
      Boolean(form20Doc || prep?.form20_signed || prep?.form20_data)
    );
    const withDocs = new Set<BoFormKey>(base);
    for (const item of BO_FORMS_CATALOG) {
      if (formDocByKey(item.key)) withDocs.add(item.key);
      if (item.key !== 'form20' && savedFormsData?.[item.key as ExtraFormKey]) {
        withDocs.add(item.key);
      }
    }
    return BO_FORMS_CATALOG.map(f => f.key).filter(k => withDocs.has(k));
  })();
  const addedFormsKey = computedAddedForms.join(',');
  const [prevAddedFormsKey, setPrevAddedFormsKey] = useState(addedFormsKey);
  const [addedForms, setAddedForms] = useState<BoFormKey[]>(computedAddedForms);
  const [draftSelectedForms, setDraftSelectedForms] = useState<BoFormKey[]>(computedAddedForms);

  if (addedFormsKey !== prevAddedFormsKey) {
    setPrevAddedFormsKey(addedFormsKey);
    setAddedForms(computedAddedForms);
    setDraftSelectedForms(computedAddedForms);
  }

  if (initialTab !== prevInitialTab) {
    setPrevInitialTab(initialTab);
    if (initialTab) {
      setActiveTab(normalizeTab(initialTab));
      if (initialTab === 'form20') {
        setSelectedForm('form20');
      }
    }
  }

  const isStage1Finalised = Boolean(prep?.bo_stage1_finalised_at);
  const isForm20Done = Boolean(prep?.form20_signed || form20Doc);
  const isPdiDispatched = Boolean(prep?.pdi_dispatched_at);
  const isPdiDone = prep?.pdi_status === 'passed';
  const canOpenForms = isStage1Finalised || isPdiDone;

  // Dispatch gates: unlocked once BO finalises Stage 1
  const canDispatchPdi = isStage1Finalised && !isPdiDispatched;

  // Insurance (unlocked after BO finalises Stage 1; strictly complete only when returned to BO)
  const isInsuranceDispatched = Boolean(prep?.insurance_dispatched_at);
  const isInsuranceCompleted = Boolean(prep?.insurance_completed_at);
  const canDispatchInsurance = (isStage1Finalised || isPdiDone) && !isInsuranceDispatched;

  // Accounts (Strict rule: Insurance must precede invoicing D-16)
  const isAccountsDispatched = Boolean(prep?.accounts_dispatched_at);
  const isAccountsCompleted = Boolean(prep?.accounts_completed_at || accountsRecord?.status === 'cleared' || accountsRecord?.invoice_number);
  const canDispatchAccounts = isInsuranceCompleted && !isAccountsDispatched;

  // Accessories (Parallel: unlocked after BO finalises Stage 1)
  const isAccessoriesDispatched = Boolean(prep?.accessories_dispatched_at);
  const isAccessoriesCompleted = Boolean(
    prep?.accessories_completed_at ||
    accessoriesRecord?.status === 'forwarded_bo' ||
    accessoriesRecord?.status === 'submitted_so' ||
    accessoriesRecord?.status === 'billed' ||
    accessoriesRecord?.bill_number
  );
  const canDispatchAccessories = (isStage1Finalised || isPdiDone) && !isAccessoriesDispatched;
  const resolvedTab: TabKey = activeTab === 'forms' && !canOpenForms ? 'stage1' : activeTab;
  const isFullWidthForm = resolvedTab === 'forms' && selectedForm !== 'hub';

  const toggleDraftForm = (key: BoFormKey) => {
    const isLockedSigned = Boolean(formDocByKey(key)) || (key === 'form20' && isForm20Done);
    if (isLockedSigned && draftSelectedForms.includes(key)) return;
    setDraftSelectedForms(prev =>
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    );
  };

  const commitAddedForms = (nextForms: BoFormKey[], openSingle = false) => {
    if (isSavingForms) return;
    const ordered = BO_FORMS_CATALOG.map(f => f.key).filter(k => nextForms.includes(k));
    startSaveFormsTransition(async () => {
      const res = await saveBoAddedForms(bookingId, ordered);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      const saved = res.addedForms || ordered;
      setAddedForms(saved);
      setDraftSelectedForms(saved);
      setShowAddFormsModal(false);
      if (openSingle && saved.length === 1) {
        setSelectedForm(saved[0]);
      } else {
        toast.success('Forms updated');
      }
    });
  };

  useEffect(() => {
    rightPaneRef.current?.scrollTo({ top: 0 });
  }, [resolvedTab, selectedForm]);

  useEffect(() => {
    if (!deptModal && !showAddFormsModal) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (deptModal && !isDispatching) setDeptModal(null);
      if (showAddFormsModal && !isSavingForms) setShowAddFormsModal(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [deptModal, isDispatching, showAddFormsModal, isSavingForms]);

  const openConfirmModal = (dept: DeptKey) => {
    dispatchOpRef.current = crypto.randomUUID();
    setDeptModal({ dept, mode: 'confirm' });
  };

  const handleConfirmDispatch = () => {
    if (!deptModal || deptModal.mode !== 'confirm' || isDispatching) return;
    const targetDept = deptModal.dept;
    const opId = dispatchOpRef.current || crypto.randomUUID();
    dispatchOpRef.current = opId;

    startDispatchTransition(async () => {
      const form = new FormData();
      form.set('operation', opId);
      form.set('booking', bookingId);
      form.set('revision', String(revision));
      form.set('target_dept', targetDept);
      form.set('return_to', `/back-office/${bookingId}?toast=${targetDept}_dispatched`);
      if (typeof window !== 'undefined') {
        const asParam = new URLSearchParams(window.location.search).get('as');
        if (asParam) {
          form.append('as', asParam);
          form.append('as_role', asParam);
        }
      }
      const res = await dispatchBODepartment({}, form);
      if (res?.error) {
        dispatchOpRef.current = crypto.randomUUID();
        setDeptModal({ dept: targetDept, mode: 'confirm', error: res.error });
        toast.error(res.error);
        return;
      }
      dispatchOpRef.current = null;
      setDeptModal(null);
      toast.success(res?.success || `Dispatched to ${DEPT_META[targetDept].label}.`);
    });
  };

  const savedForm20 = (prep?.form20_data as Partial<Form20Data> | null | undefined)
    ?? ((bookingDataRaw && typeof bookingDataRaw === 'object' && !Array.isArray(bookingDataRaw))
      ? ((bookingDataRaw as Record<string, unknown>).form20 as Partial<Form20Data> | undefined)
      : null);

  const renderAddFormsChecklist = (lockSigned: boolean) => (
    <div className={styles.addFormsList}>
      {BO_FORMS_CATALOG.map(spec => {
        const checked = draftSelectedForms.includes(spec.key);
        const isLockedSigned =
          lockSigned &&
          (Boolean(formDocByKey(spec.key)) || (spec.key === 'form20' && isForm20Done));
        return (
          <label
            key={spec.key}
            className={`${styles.addFormRow} ${checked ? styles.addFormRowChecked : ''}`}
          >
            <input
              type="checkbox"
              checked={checked}
              disabled={isLockedSigned}
              onChange={() => toggleDraftForm(spec.key)}
            />
            <div className={styles.addFormMeta}>
              <div className={styles.addFormTop}>
                <span className={styles.formTemplateCode}>{spec.code}</span>
                <span className={styles.addFormPages}>
                  {isLockedSigned
                    ? 'Signed · Added'
                    : `${spec.pageCount} ${spec.pageCount === 1 ? 'page' : 'pages'}`}
                </span>
              </div>
              <strong>{spec.title}</strong>
              <small>{spec.description}</small>
            </div>
          </label>
        );
      })}
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
    <div className={`${styles.splitLayout} ${splitMode ? styles.splitLayoutCompact : ''}`} data-print-passthrough="true">
      {/* Left Navigation */}
      {!isFullWidthForm && (
        <div className={styles.leftNav} role="tablist" aria-label="Back Office Stages" data-no-print="true">
        {/* Step 1: Finalise Stage 1 Details */}
        <button
          type="button"
          role="tab"
          aria-selected={resolvedTab === 'stage1'}
          className={`${styles.navItem} ${isStage1Finalised ? styles.navItemDone : ''} ${resolvedTab === 'stage1' ? styles.navItemActive : ''}`}
          onClick={() => setActiveTab('stage1')}
        >
          <div className={styles.navItemLeft}>
            <AnimatedStepTick done={isStage1Finalised} index="01" />
            <span className={styles.navItemTitle}>Finalise Stage 1</span>
          </div>
        </button>

        {/* Step 2: Forms (Unlocked after Stage 1 Finalised) */}
        <button
          type="button"
          role="tab"
          aria-selected={resolvedTab === 'forms'}
          aria-disabled={!canOpenForms}
          disabled={!canOpenForms}
          title={!canOpenForms ? 'Finalise Stage 1 first' : 'Open Forms'}
          className={`${styles.navItem} ${!canOpenForms ? styles.navItemDisabled : ''} ${isForm20Done ? styles.navItemDone : ''} ${resolvedTab === 'forms' ? styles.navItemActive : ''}`}
          onClick={() => {
            if (!canOpenForms) return;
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
      <div
        ref={rightPaneRef}
        className={styles.rightPane}
        data-bo-scroll-pane="true"
        data-print-passthrough="true"
      >
        {/* Pane 1: BO Stage 1 Review & Finalisation */}
        {resolvedTab === 'stage1' && (
          <div>
            <div className={styles.paneHeader}>
              <div>
                <h2>Stage 1 Registration &amp; Owner Finalisation</h2>
              </div>
              <span className={isStage1Finalised ? styles.badgePassed : styles.badgePending}>
                {isStage1Finalised ? 'Finalised' : 'Review Required'}
              </span>
            </div>

            <BoStage1Editor
              key={`bo-s1-${bookingId}-${revision}`}
              bookingId={bookingId}
              revision={revision}
              initialStage1={stage1Defaults}
              isFinalised={isStage1Finalised}
              finalisedByName={prep?.bo_stage1_finalised_by_name ? String(prep.bo_stage1_finalised_by_name) : null}
              finalisedAt={prep?.bo_stage1_finalised_at ? String(prep.bo_stage1_finalised_at) : null}
              aadhaarDoc={aadhaarDocRef}
              panDoc={panDocRef}
              customerPhotoDoc={photoDocRef}
            />
          </div>
        )}

        {/* Pane 2: Forms Hub & Individual Form Views */}
        {resolvedTab === 'forms' && canOpenForms && (
          <div>
            {selectedForm === 'hub' && (
              <div>
                {addedForms.length === 0 ? (
                  <div>
                    <div className={styles.paneHeader}>
                      <div>
                        <h2>What forms would you like to add?</h2>
                        <p>Select the forms needed for this booking file.</p>
                      </div>
                    </div>

                    {renderAddFormsChecklist(false)}

                    <div className={styles.addFormsFooter}>
                      <button
                        type="button"
                        className={styles.primaryBtn}
                        disabled={draftSelectedForms.length === 0 || isSavingForms}
                        onClick={() => commitAddedForms(draftSelectedForms, true)}
                      >
                        {isSavingForms
                          ? 'Adding...'
                          : draftSelectedForms.length === 1
                          ? `Add ${getBoFormSpec(draftSelectedForms[0]).code} & Open`
                          : `Add Selected Forms (${draftSelectedForms.length})`}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className={styles.paneHeader}>
                      <div>
                        <h2>Forms</h2>
                        <p>Added forms for this booking file.</p>
                      </div>
                      <button
                        type="button"
                        className={styles.addFormHeaderBtn}
                        onClick={() => {
                          setDraftSelectedForms(addedForms);
                          setShowAddFormsModal(true);
                        }}
                      >
                        + Add Form
                      </button>
                    </div>

                    <div className={styles.formsGrid}>
                      {addedForms.map(key => {
                        const spec = getBoFormSpec(key);
                        const signed = formDocByKey(key);
                        const isSavedDraft =
                          key === 'form20'
                            ? Boolean(savedForm20 && Object.keys(savedForm20).length > 0)
                            : Boolean(savedFormsData?.[key as ExtraFormKey]);
                        const isDone = key === 'form20' ? isForm20Done : Boolean(signed);
                        const statusLabel = signed
                          ? 'Signed'
                          : isDone
                          ? 'Ready'
                          : isSavedDraft
                          ? 'Saved'
                          : 'Pending';
                        const badgeClass = isDone
                          ? styles.navItemBadgeDone
                          : isSavedDraft
                          ? styles.navItemBadgeSaved
                          : styles.navItemBadgeAwaiting;

                        return (
                          <div key={spec.key} className={styles.formTemplateCard}>
                            <div>
                              <div className={styles.formTemplateTop}>
                                <span className={styles.formTemplateCode}>{spec.code}</span>
                                <span className={`${styles.navItemBadge} ${badgeClass}`}>
                                  {statusLabel}
                                </span>
                              </div>
                              <h3 className={styles.formTemplateTitle}>{spec.title}</h3>
                              <p className={styles.formTemplateDesc}>{spec.description}</p>
                            </div>
                            <div>
                              <button
                                type="button"
                                className={styles.formCardOpenBtn}
                                onClick={() => setSelectedForm(spec.key)}
                              >
                                Open {spec.code} →
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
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
                  signedDoc={form20Doc}
                  onBack={() => setSelectedForm('hub')}
                  splitMode={splitMode}
                  onSavedForm20={onSavedForm20}
                />
              </div>
            )}

            {(selectedForm === 'form21' || selectedForm === 'form22' || selectedForm === 'form34') && (
              <div data-print-passthrough="true">
                <BoExtraFormEditor
                  formKey={selectedForm}
                  bookingId={bookingId}
                  revision={revision}
                  bookingDataRaw={bookingDataRaw}
                  allocationRef={allocationRef}
                  branchName={branchName}
                  customerName={customerName}
                  savedForm20={savedForm20}
                  savedFormsData={savedFormsData}
                  signedDoc={formDocByKey(selectedForm)}
                  onBack={() => setSelectedForm('hub')}
                  splitMode={splitMode}
                  onSavedExtraForm={onSavedExtraForm}
                />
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
            {/* PDI (unlocked once Stage 1 is Finalised) */}
            {isPdiDone ? (
              <div className={styles.railDoneBadge}>
                <span>PDI · Passed</span>
                {Boolean(prep?.pdi_inspector_name) && <small>{String(prep?.pdi_inspector_name)}</small>}
              </div>
            ) : isPdiDispatched ? (
              <Link href={`/pdi/${bookingId}`} className={styles.railSentLink}>
                <span>
                  PDI · {prep?.pdi_status === 'rework' ? 'Rework' : prep?.pdi_status === 'failed' ? 'Failed' : 'Waiting'}
                </span>
                <span>Open →</span>
              </Link>
            ) : (
              <div className={styles.railBtnWrap}>
                <button
                  type="button"
                  className={canDispatchPdi ? styles.railDispatchBtn : styles.railDispatchMutedBtn}
                  onClick={() => {
                    if (canDispatchPdi) {
                      openConfirmModal('pdi');
                    } else {
                      setDeptModal({
                        dept: 'pdi',
                        mode: 'blocked',
                        reason: 'Finalise and save Stage 1 Registration details first before sending to PDI.',
                        actionStep: 'stage1',
                      });
                    }
                  }}
                >
                  PDI
                </button>
                {!canDispatchPdi && <p>Finalise Stage 1 first.</p>}
              </div>
            )}

            {/* Insurance (unlocked once Stage 1 is Finalised) */}
            {isInsuranceCompleted ? (
              <div className={styles.railDoneBadge}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  <span>
                    {insurancePolicy?.insurance_channel === 'external'
                      ? 'Insurance · External'
                      : 'Insurance · Issued'}
                  </span>
                  <Link
                    href={`/insurance/${bookingId}`}
                    style={{ fontSize: '11.5px', fontWeight: 700, color: '#047857', textDecoration: 'none' }}
                  >
                    View →
                  </Link>
                </div>
                {insurancePolicy?.insurance_channel === 'external' ? (
                  <small>
                    {getExternalReasonLabel(String(insurancePolicy?.external_reason || ''))}
                    {insurancePolicy?.policy_number ? ` · #${String(insurancePolicy.policy_number)}` : ''}
                  </small>
                ) : (
                  <small>
                    {[
                      insurancePolicy?.policy_number ? `Policy #${String(insurancePolicy.policy_number)}` : '',
                      insurancePolicy?.policy_tenure_type
                        ? getPolicyTenureLabel(String(insurancePolicy.policy_tenure_type))
                        : '',
                      insurancePolicy?.coverage_type
                        ? getCoverageTypeLabel(String(insurancePolicy.coverage_type))
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Returned to BO'}
                  </small>
                )}
              </div>
            ) : isInsuranceDispatched ? (
              <Link href={`/insurance/${bookingId}`} className={styles.railSentLink}>
                <span>
                  {insurancePolicy?.policy_number ? 'Insurance · Draft Saved' : 'Insurance · Waiting'}
                </span>
                <span>Open →</span>
              </Link>
            ) : (
              <div className={styles.railBtnWrap}>
                <button
                  type="button"
                  className={canDispatchInsurance ? styles.railDispatchBtn : styles.railDispatchMutedBtn}
                  onClick={() => {
                    if (canDispatchInsurance) {
                      openConfirmModal('insurance');
                    } else {
                      setDeptModal({
                        dept: 'insurance',
                        mode: 'blocked',
                        reason: 'Finalise and save Stage 1 Registration details first before sending to Insurance.',
                        actionStep: 'stage1',
                      });
                    }
                  }}
                >
                  Insurance
                </button>
                {!canDispatchInsurance && (
                  <p>Finalise Stage 1 first.</p>
                )}
              </div>
            )}

            {/* Accessories (unlocked once Stage 1 is Finalised) */}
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
                <button
                  type="button"
                  className={canDispatchAccessories ? styles.railDispatchBtn : styles.railDispatchMutedBtn}
                  onClick={() => {
                    if (canDispatchAccessories) {
                      openConfirmModal('accessories');
                    } else {
                      setDeptModal({
                        dept: 'accessories',
                        mode: 'blocked',
                        reason: 'Finalise and save Stage 1 Registration details first before sending to Accessories.',
                        actionStep: 'stage1',
                      });
                    }
                  }}
                >
                  Accessories
                </button>
                {!canDispatchAccessories && <p>Finalise Stage 1 first.</p>}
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
                <button
                  type="button"
                  className={canDispatchAccounts ? styles.railDispatchBtn : styles.railDispatchMutedBtn}
                  onClick={() => {
                    if (canDispatchAccounts) {
                      openConfirmModal('accounts');
                    } else {
                      setDeptModal({
                        dept: 'accounts',
                        mode: 'blocked',
                        reason: isInsuranceDispatched
                          ? 'Waiting for Insurance desk to finish and send the file back to Back Office. Accounts unlocks only after Insurance returns.'
                          : 'Dispatch to Insurance and wait for Insurance return to Back Office before dispatching to Accounts.',
                      });
                    }
                  }}
                >
                  Accounts
                </button>
                {!canDispatchAccounts && (
                  <p>
                    {isInsuranceDispatched
                      ? 'Waiting for Insurance return to BO.'
                      : 'Insurance must return to BO first.'}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </aside>
      )}

      <AnimatePresence>
        {deptModal && (
          <motion.div
            className={styles.modalBackdrop}
            data-no-print="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => {
              if (!isDispatching) setDeptModal(null);
            }}
          >
            <motion.div
              className={styles.modalCard}
              role="dialog"
              aria-modal="true"
              aria-labelledby={`dept-modal-title-${bookingId}`}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              onClick={e => e.stopPropagation()}
            >
              <div
                className={`${styles.modalIcon} ${
                  deptModal.mode === 'confirm' ? styles.modalIconReady : styles.modalIconBlocked
                }`}
              >
                {deptModal.mode === 'confirm' ? (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <line x1="22" y1="2" x2="11" y2="13" />
                    <polygon points="22 2 15 22 11 13 2 9 22 2" />
                  </svg>
                ) : (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="8" x2="12" y2="12" />
                    <line x1="12" y1="16" x2="12.01" y2="16" />
                  </svg>
                )}
              </div>

              <h3 id={`dept-modal-title-${bookingId}`} className={styles.modalTitle}>
                {deptModal.mode === 'confirm'
                  ? `Send to ${DEPT_META[deptModal.dept].label}?`
                  : `${DEPT_META[deptModal.dept].label} Not Ready Yet`}
              </h3>

              {(customerName || allocationRef) && (
                <div className={styles.modalMetaStrip}>
                  {customerName && <span>{customerName}</span>}
                  {customerName && allocationRef && <span aria-hidden="true">·</span>}
                  {allocationRef && <code>{allocationRef}</code>}
                </div>
              )}

              <p className={styles.modalDesc}>
                {deptModal.mode === 'confirm'
                  ? DEPT_META[deptModal.dept].confirmDesc
                  : deptModal.reason}
              </p>

              {deptModal.mode === 'confirm' && deptModal.error && (
                <div className={styles.modalError} role="alert">
                  {deptModal.error}
                </div>
              )}

              <div className={styles.modalActions}>
                {deptModal.mode === 'confirm' ? (
                  <>
                    <button
                      type="button"
                      className={styles.modalCancelBtn}
                      disabled={isDispatching}
                      onClick={() => setDeptModal(null)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className={styles.modalConfirmBtn}
                      disabled={isDispatching}
                      onClick={handleConfirmDispatch}
                    >
                      {isDispatching ? 'Sending...' : `Send to ${DEPT_META[deptModal.dept].label}`}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className={styles.modalCancelBtn}
                      onClick={() => setDeptModal(null)}
                    >
                      Close
                    </button>
                    {deptModal.actionStep === 'stage1' && (
                      <button
                        type="button"
                        className={styles.modalPrimaryBtn}
                        onClick={() => {
                          setDeptModal(null);
                          setActiveTab('stage1');
                        }}
                      >
                        Go to Stage 1
                      </button>
                    )}
                    {deptModal.actionStep === 'form20' && (
                      <button
                        type="button"
                        className={styles.modalPrimaryBtn}
                        onClick={() => {
                          setDeptModal(null);
                          setActiveTab('forms');
                          if (!addedForms.includes('form20')) {
                            commitAddedForms([...addedForms, 'form20'], false);
                          }
                          setSelectedForm('form20');
                        }}
                      >
                        Open Form 20
                      </button>
                    )}
                  </>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* "What forms would you like to add?" Modal */}
      <AnimatePresence>
        {showAddFormsModal && (
          <motion.div
            className={styles.modalBackdrop}
            data-no-print="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => {
              if (!isSavingForms) setShowAddFormsModal(false);
            }}
          >
            <motion.div
              className={`${styles.modalCard} ${styles.addFormsModalCard}`}
              role="dialog"
              aria-modal="true"
              aria-labelledby={`bo-add-forms-title-${bookingId}`}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              onClick={e => e.stopPropagation()}
            >
              <h3 id={`bo-add-forms-title-${bookingId}`} className={styles.modalTitle}>
                What forms would you like to add?
              </h3>
              <p className={styles.modalDesc}>
                Choose the statutory and dealership forms required for this file.
              </p>

              {renderAddFormsChecklist(true)}

              <div className={styles.modalActions} style={{ marginTop: '18px' }}>
                <button
                  type="button"
                  className={styles.modalCancelBtn}
                  disabled={isSavingForms}
                  onClick={() => setShowAddFormsModal(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.modalPrimaryBtn}
                  disabled={draftSelectedForms.length === 0 || isSavingForms}
                  onClick={() => commitAddedForms(draftSelectedForms, false)}
                >
                  {isSavingForms ? 'Saving...' : `Save Forms (${draftSelectedForms.length})`}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
    </MotionConfig>
  );
}
