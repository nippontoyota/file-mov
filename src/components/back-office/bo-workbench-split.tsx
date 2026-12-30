'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import { toast } from '@/components/toast';
import { Form20InlineEditor } from './form20-inline-editor';
import { BoExtraFormEditor } from './bo-extra-form-editor';
import { BoStage1Editor } from './bo-stage1-editor';
import { BoVahanApplicationPane } from './bo-vahan-application-pane';
import { BoAccountsHandoffModal } from './bo-accounts-handoff-modal';
import { BoInsuranceHandoffModal } from './bo-insurance-handoff-modal';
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
    confirmDesc: 'Hand over BO-finalised details and all 4 mandatory KYC documents (Customer Photo, Aadhaar, PAN, Driving Licence) to Insurance desk.',
  },
  accounts: {
    label: 'Accounts',
    confirmDesc: 'Send finalised details, KYC, Insurance Policy, VAHAN Application No., Sale Letter, and Customer Disclaimer to the Accounts desk for invoicing, road tax, and FASTag.',
  },
  accessories: {
    label: 'Accessories',
    confirmDesc: 'Hand over this file to the Accessories desk for preparation and billing.',
  },
};

type DeptModalState =
  | { dept: DeptKey; mode: 'confirm'; error?: string }
  | { dept: DeptKey; mode: 'blocked'; reason: string; actionStep?: 'stage1' | 'vahan' | 'form20' }
  | null;

type TabKey = 'stage1' | 'vahan' | 'forms';
type FormTemplateKey = 'hub' | BoFormKey;

function shouldAutoExpandStage1(tab?: TabKey | 'pdi' | 'form20' | 'vahan' | 'dispatches', stage1Finalised?: boolean): boolean {
  if (tab === 'stage1') return true;
  if (!stage1Finalised) return true;
  return false;
}

function shouldAutoExpandForms(tab?: TabKey | 'pdi' | 'form20' | 'vahan' | 'dispatches'): boolean {
  return tab === 'forms';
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
  const [stage1Open, setStage1Open] = useState<boolean>(() =>
    shouldAutoExpandStage1(initialTab, Boolean(prep?.bo_stage1_finalised_at)),
  );
  const [formsOpen, setFormsOpen] = useState<boolean>(() =>
    shouldAutoExpandForms(initialTab),
  );
  const [showCompletedRail, setShowCompletedRail] = useState(false);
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
  const dlDocRef = (() => {
    const raw = docs.find(d => d.kind === 'driving_licence' && d.status === 'ready');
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
    drivingLicenceDocId: dlDocRef?.id || null,
  });

  const formDocByKey = (key: BoFormKey) => {
    const raw = docs.find(d => d.kind === key && d.status === 'ready');
    return raw ? { id: String(raw.id), version: Number(raw.version) } : null;
  };
  const form20Doc = formDocByKey('form20');
  const form21Doc = formDocByKey('form21');
  const form22Doc = formDocByKey('form22');
  const form34Doc = formDocByKey('form34');
  const savedS2 = (submission?.registration_stage2_data ?? null) as Partial<{
    ex_showroom: number | string;
    road_tax: number | string;
    total_a: number | string;
  }> | null;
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
      if (initialTab === 'stage1') setStage1Open(true);
      if (initialTab === 'forms') setFormsOpen(true);
      if (initialTab === 'form20') {
        setSelectedForm('form20');
      }
    }
  }

  const isStage1Finalised = Boolean(prep?.bo_stage1_finalised_at);
  const isVahanAppSaved = Boolean(prep?.vahan_app_no && String(prep.vahan_app_no).trim());
  const isForm20Done = Boolean(prep?.form20_signed || form20Doc);
  const isPdiDispatched = Boolean(prep?.pdi_dispatched_at);
  const isPdiDone = prep?.pdi_status === 'passed';
  const canOpenForms = isStage1Finalised || isPdiDone;

  // Dispatch gates: unlocked once BO finalises Stage 1
  const canDispatchPdi = isStage1Finalised && !isPdiDispatched;

  // Insurance (unlocked after BO finalises Stage 1 AND all 4 KYC docs ready: Photo, Aadhaar, PAN, DL)
  const isInsuranceDispatched = Boolean(prep?.insurance_dispatched_at);
  const isInsuranceCompleted = Boolean(prep?.insurance_completed_at);
  const hasAll4InsuranceDocs = Boolean(
    photoDocRef?.id && aadhaarDocRef?.id && panDocRef?.id && dlDocRef?.id,
  );
  const canOpenInsuranceHandoff = (isStage1Finalised || isPdiDone) && !isInsuranceDispatched;
  const canDispatchInsurance = canOpenInsuranceHandoff && hasAll4InsuranceDocs;
  const canOpenVahanTab = isInsuranceCompleted || isVahanAppSaved;

  const insurancePolicyDocRef = (() => {
    const raw = docs.find(d => d.kind === 'insurance_policy' && d.status === 'ready');
    return raw ? { id: String(raw.id), filename: raw.filename ? String(raw.filename) : null, version: Number(raw.version) } : null;
  })();
  const vahanAckDocRef = (() => {
    const raw = docs.find(d => d.kind === 'vahan_ack' && d.status === 'ready');
    return raw ? { id: String(raw.id), filename: raw.filename ? String(raw.filename) : null, version: Number(raw.version) } : null;
  })();
  const saleLetterDocRef = (() => {
    const raw = docs.find(d => d.kind === 'sale_letter' && d.status === 'ready');
    return raw ? { id: String(raw.id), filename: raw.filename ? String(raw.filename) : null, version: Number(raw.version) } : null;
  })();
  const disclaimerDocRef = (() => {
    const raw = docs.find(d => d.kind === 'disclaimer' && d.status === 'ready');
    return raw ? { id: String(raw.id), filename: raw.filename ? String(raw.filename) : null, version: Number(raw.version) } : null;
  })();
  const vehicleInvoiceDocRef = (() => {
    const raw = docs.find(d => d.kind === 'vehicle_invoice' && d.status === 'ready');
    return raw ? { id: String(raw.id), filename: raw.filename ? String(raw.filename) : null, version: Number(raw.version) } : null;
  })();
  const fastagDocRef = (() => {
    const raw = docs.find(d => d.kind === 'fastag_document' && d.status === 'ready');
    return raw ? { id: String(raw.id), filename: raw.filename ? String(raw.filename) : null, version: Number(raw.version) } : null;
  })();
  const roadTaxDocRef = (() => {
    const raw = docs.find(d => d.kind === 'road_tax_receipt' && d.status === 'ready');
    return raw ? { id: String(raw.id), filename: raw.filename ? String(raw.filename) : null, version: Number(raw.version) } : null;
  })();
  const tempCertDocRef = (() => {
    const raw = docs.find(d => d.kind === 'temp_registration_certificate' && d.status === 'ready');
    return raw ? { id: String(raw.id), filename: raw.filename ? String(raw.filename) : null, version: Number(raw.version) } : null;
  })();
  const isVahanAndDocsComplete = Boolean(
    isInsuranceCompleted &&
      isVahanAppSaved &&
      aadhaarDocRef?.id &&
      panDocRef?.id,
  );

  // Accounts (Strict rule: Insurance -> VAHAN App No. -> Sale Letter & Disclaimer uploaded -> green Send to Accounts turns on)
  const isAccountsDispatched = Boolean(prep?.accounts_dispatched_at);
  const isAccountsReturned = Boolean(prep?.accounts_returned_at);
  const isRoadTaxDispatched = Boolean(prep?.road_tax_dispatched_at);
  const hasRoadTaxPaid = Boolean(accountsRecord?.road_tax_receipt_no);
  const registrationType: 'temporary' | 'permanent' =
    parsedBookingData.registration_type === 'temporary' ? 'temporary' : 'permanent';
  const permanentPlateNo = prep?.rto_registration_no ? String(prep.rto_registration_no) : '';
  const isTempRegDone =
    registrationType === 'temporary' &&
    (Boolean(prep?.reg_completed_at) || prep?.reg_completion_mode === 'temporary');
  const isPermRegDone = registrationType === 'permanent' && Boolean(permanentPlateNo);
  const isAccountsCompleted = Boolean(prep?.accounts_completed_at || accountsRecord?.status === 'cleared');
  const canDispatchAccounts = isVahanAndDocsComplete && !isAccountsDispatched;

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
  const isFullWidthForm = selectedForm !== 'hub';

  const boPriorityFocus: {
    kicker: string;
    title: string;
    tone: 'urgent' | 'done' | 'normal';
  } = (() => {
    if (isTempRegDone) {
      return {
        kicker: 'Registration Completed ✓',
        title: `Temporary Registration closed · Road Tax #${String(accountsRecord?.road_tax_receipt_no || 'Paid')}`,
        tone: 'done',
      };
    }
    if (isPermRegDone) {
      return {
        kicker: 'Registration Completed ✓',
        title: `Permanent Number Plate Allocated · ${permanentPlateNo}`,
        tone: 'done',
      };
    }
    if (hasRoadTaxPaid && registrationType === 'temporary' && !isTempRegDone) {
      return {
        kicker: 'Priority 1 · Action Needed',
        title: 'Road Tax Paid — Upload Temporary Registration Certificate',
        tone: 'urgent',
      };
    }
    if (hasRoadTaxPaid && registrationType === 'permanent') {
      return {
        kicker: 'Priority 1 · Action Needed',
        title: 'Road Tax Paid — Allocate Permanent Vehicle Number Plate',
        tone: 'urgent',
      };
    }
    if (isAccountsReturned && !(prep?.vahan_docs_verified_at || prep?.road_tax_dispatched_at)) {
      return {
        kicker: 'Priority 1 · Action Needed',
        title: 'Tally & FASTag returned — Verify VAHAN docs & amount to send Road Tax',
        tone: 'urgent',
      };
    }
    if (isRoadTaxDispatched) {
      return {
        kicker: 'Waiting on Accounts',
        title: 'VAHAN verified · Waiting for Accounts to pay Road Tax & upload receipt',
        tone: 'normal',
      };
    }
    if (isAccountsDispatched) {
      return {
        kicker: 'Waiting on Accounts',
        title: 'Sent to Accounts · Waiting for Tally Form & FASTag Receipt upload',
        tone: 'normal',
      };
    }
    if (canDispatchAccounts) {
      return {
        kicker: 'Priority · Ready to Send',
        title: 'VAHAN Application No. saved — click Send to Accounts ✓ on right rail',
        tone: 'done',
      };
    }
    if (isInsuranceCompleted) {
      return {
        kicker: 'Priority · Action Needed',
        title: 'Insurance returned — Save VAHAN Application No.',
        tone: 'urgent',
      };
    }
    if (isInsuranceDispatched) {
      return {
        kicker: 'Waiting on Insurance',
        title: 'Dispatched to Insurance · Waiting for policy / external details return',
        tone: 'normal',
      };
    }
    if (!isStage1Finalised) {
      return {
        kicker: 'Priority · Action Needed',
        title: 'Review & Finalise Stage 1 Registration owner & KYC details',
        tone: 'urgent',
      };
    }
    return {
      kicker: 'Priority · Dispatch',
      title: 'Stage 1 Finalised — Dispatch Insurance, PDI & Accessories on right rail',
      tone: 'normal',
    };
  })();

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
  }, [selectedForm]);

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

  const handleConfirmDispatch = (overrideRevision?: number) => {
    if (!deptModal || deptModal.mode !== 'confirm' || isDispatching) return;
    const targetDept = deptModal.dept;
    const opId = dispatchOpRef.current || crypto.randomUUID();
    dispatchOpRef.current = opId;

    startDispatchTransition(async () => {
      const form = new FormData();
      form.set('operation', opId);
      form.set('booking', bookingId);
      form.set('revision', String(overrideRevision ?? revision));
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

  const stage1SectionNode = (
    <section
      key="bo-sec-stage1"
      className={`${styles.wbAccordion} ${!isStage1Finalised ? styles.wbAccordionPriority : styles.wbAccordionDone}`}
    >
      <button
        type="button"
        className={styles.wbAccordionTrigger}
        aria-expanded={stage1Open}
        onClick={() => setStage1Open(v => !v)}
      >
        <div className={styles.wbAccordionLeft}>
          <div className={styles.wbAccordionTitleRow}>
            <span className={styles.wbAccordionTitle}>Stage 1 Registration &amp; Owner Finalisation</span>
            <span className={isStage1Finalised ? styles.badgePassed : styles.badgePending}>
              {isStage1Finalised ? 'Finalised ✓' : 'Action Needed'}
            </span>
          </div>
          {!stage1Open && (
            <span className={styles.wbAccordionSummary}>
              {[
                stage1Defaults.customer_name,
                submission?.ctdms_invoice_no ? `CTDMS ${submission.ctdms_invoice_no}` : '',
                stage1Defaults.rto_name ? `RTO ${stage1Defaults.rto_name}` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </div>
        <span style={{ fontSize: '12px', fontWeight: 700, color: '#64748b' }}>
          {stage1Open ? 'Hide ▴' : 'Expand / Edit ▾'}
        </span>
      </button>

      <AnimatePresence initial={false}>
        {stage1Open && (
          <motion.div
            key="stage1-body"
            initial={{ height: 0, opacity: 0, overflow: 'hidden' }}
            animate={{ height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } }}
            exit={{ height: 0, opacity: 0, overflow: 'hidden' }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className={styles.wbAccordionBody}>
              <BoStage1Editor
                key={`bo-s1-${bookingId}-${revision}`}
                bookingId={bookingId}
                revision={revision}
                initialStage1={stage1Defaults}
                isFinalised={isStage1Finalised}
                finalisedByName={prep?.bo_stage1_finalised_by_name ? String(prep.bo_stage1_finalised_by_name) : null}
                finalisedAt={prep?.bo_stage1_finalised_at ? String(prep.bo_stage1_finalised_at) : null}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );

  const formsSectionNode = canOpenForms ? (
    <section
      key="bo-sec-forms"
      className={`${styles.wbAccordion} ${isForm20Done ? styles.wbAccordionDone : ''}`}
    >
      <button
        type="button"
        className={styles.wbAccordionTrigger}
        aria-expanded={formsOpen}
        onClick={() => setFormsOpen(v => !v)}
      >
        <div className={styles.wbAccordionLeft}>
          <div className={styles.wbAccordionTitleRow}>
            <span className={styles.wbAccordionTitle}>Statutory Forms (Form 20 / 21 / 22 / 34)</span>
            <span className={isForm20Done ? styles.badgePassed : styles.badgePending}>
              {addedForms.length === 0 ? 'Add Forms' : isForm20Done ? `${addedForms.length} Added · Ready ✓` : `${addedForms.length} Added`}
            </span>
          </div>
          {!formsOpen && (
            <span className={styles.wbAccordionSummary}>
              {addedForms.length === 0
                ? 'Select statutory forms to prepare for this booking'
                : addedForms.map(k => getBoFormSpec(k).code).join(' · ')}
            </span>
          )}
        </div>
        <span style={{ fontSize: '12px', fontWeight: 700, color: '#64748b' }}>
          {formsOpen ? 'Hide ▴' : 'Open ▾'}
        </span>
      </button>

      <AnimatePresence initial={false}>
        {formsOpen && (
          <motion.div
            key="forms-body"
            initial={{ height: 0, opacity: 0, overflow: 'hidden' }}
            animate={{ height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } }}
            exit={{ height: 0, opacity: 0, overflow: 'hidden' }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className={styles.wbAccordionBody}>
              {addedForms.length === 0 ? (
                <div>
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
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '12px' }}>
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
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  ) : null;

  return (
    <MotionConfig reducedMotion="user">
    <div className={`${styles.splitLayout} ${splitMode ? styles.splitLayoutCompact : ''}`} data-print-passthrough="true">
      {/* Main Priority-Ordered Expandable Workspace (No Left Sidebar) */}
      <div
        ref={rightPaneRef}
        className={styles.rightPane}
        data-bo-scroll-pane="true"
        data-print-passthrough="true"
      >
        {isFullWidthForm ? (
          <>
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
          </>
        ) : (
          <>
            <div
              className={`${styles.priorityStrip} ${
                boPriorityFocus.tone === 'done'
                  ? styles.priorityStripDone
                  : boPriorityFocus.tone === 'urgent'
                  ? styles.priorityStripUrgent
                  : ''
              }`}
            >
              <div className={styles.priorityStripMeta}>
                <span className={styles.priorityStripKicker}>{boPriorityFocus.kicker}</span>
                <span className={styles.priorityStripTitle}>{boPriorityFocus.title}</span>
              </div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {!isStage1Finalised && !stage1Open && (
                  <button
                    type="button"
                    className={styles.priorityJumpBtn}
                    onClick={() => setStage1Open(true)}
                  >
                    Open Stage 1 →
                  </button>
                )}
              </div>
            </div>

            {!isStage1Finalised && stage1SectionNode}

            {canOpenVahanTab && (
              <BoVahanApplicationPane
                key={`bo-vahan-${bookingId}-${revision}-${String(prep?.vahan_app_no || '')}`}
                bookingId={bookingId}
                revision={revision}
                stage1={stage1Defaults}
                allocationRef={allocationRef}
                engineNo={submission?.engine_no}
                ctdmsInvoiceNo={submission?.ctdms_invoice_no}
                insuranceCompletedAt={prep?.insurance_completed_at ? String(prep.insurance_completed_at) : null}
                vahanAppNo={prep?.vahan_app_no ? String(prep.vahan_app_no) : null}
                vahanEnteredAt={prep?.vahan_entered_at ? String(prep.vahan_entered_at) : null}
                insurancePolicy={insurancePolicy}
                aadhaarDoc={aadhaarDocRef}
                panDoc={panDocRef}
                customerPhotoDoc={photoDocRef}
                insurancePolicyDoc={insurancePolicyDocRef}
                vahanAckDoc={vahanAckDocRef}
                saleLetterDoc={saleLetterDocRef}
                disclaimerDoc={disclaimerDocRef}
                vehicleInvoiceDoc={vehicleInvoiceDocRef}
                fastagDoc={fastagDocRef}
                roadTaxDoc={roadTaxDocRef}
                tempCertDoc={tempCertDocRef}
                form20Doc={form20Doc}
                form21Doc={form21Doc}
                form22Doc={form22Doc}
                form34Doc={form34Doc}
                stage2RoadTax={savedS2?.road_tax ?? null}
                stage2ExShowroom={savedS2?.ex_showroom ?? null}
                stage2TotalA={savedS2?.total_a ?? null}
                registrationType={registrationType}
                regCompletedAt={prep?.reg_completed_at ? String(prep.reg_completed_at) : null}
                regCompletionMode={prep?.reg_completion_mode ? String(prep.reg_completion_mode) : null}
                rtoRegistrationNo={permanentPlateNo || null}
                rtoRegistrationDate={prep?.rto_registration_date ? String(prep.rto_registration_date) : null}
                rtoLocation={prep?.rto_location ? String(prep.rto_location) : null}
                hsrpStatus={prep?.hsrp_status ? String(prep.hsrp_status) : null}
                rcStatus={prep?.rc_status ? String(prep.rc_status) : null}
                accountsDispatchedAt={prep?.accounts_dispatched_at ? String(prep.accounts_dispatched_at) : null}
                accountsReturnedAt={prep?.accounts_returned_at ? String(prep.accounts_returned_at) : null}
                vahanDocsVerifiedAt={prep?.vahan_docs_verified_at ? String(prep.vahan_docs_verified_at) : null}
                roadTaxDispatchedAt={prep?.road_tax_dispatched_at ? String(prep.road_tax_dispatched_at) : null}
                accountsRecord={accountsRecord}
              />
            )}

            <div style={{ marginTop: canOpenVahanTab ? '12px' : 0 }}>
              {isStage1Finalised && stage1SectionNode}
              {formsSectionNode}
            </div>
          </>
        )}
      </div>

      {/* Right Side Rail: Priority-ordered actions + expandable completed dept history */}
      {!splitMode && (
      <aside className={styles.rightActionsRail} aria-label="Departments" data-no-print="true">
        <div className={styles.railSection}>
          <h3 className={styles.railHeading}>Priority &amp; Departments</h3>

          <div className={styles.railButtonStack}>
            {/* 1. Accounts (Top priority whenever Accounts send unlocked, waiting return, or Road Tax pending) */}
            {!isAccountsCompleted && (
              isRoadTaxDispatched ? (
                <div className={styles.railSentBadge}>
                  <span>Accounts · Road Tax Sent</span>
                </div>
              ) : isAccountsReturned ? (
                <div className={styles.railDoneBadge}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <span>Accounts · Returned to BO</span>
                    <button
                      type="button"
                      onClick={() => rightPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
                      style={{
                        border: 0,
                        background: 'transparent',
                        padding: 0,
                        fontSize: '11.5px',
                        fontWeight: 700,
                        color: '#047857',
                        cursor: 'pointer',
                      }}
                    >
                      Verify →
                    </button>
                  </div>
                  <small>
                    {[
                      accountsRecord?.tally_voucher_no
                        ? `Tally #${String(accountsRecord.tally_voucher_no)}`
                        : accountsRecord?.invoice_number
                        ? `Inv #${String(accountsRecord.invoice_number)}`
                        : '',
                      accountsRecord?.fastag_tag_id ? `FASTag ${String(accountsRecord.fastag_tag_id)}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Tally & FASTag received'}
                  </small>
                </div>
              ) : isAccountsDispatched ? (
                <div className={styles.railSentBadge}>
                  <span>Accounts · Waiting Tally/FASTag</span>
                </div>
              ) : (
                <div className={styles.railBtnWrap}>
                  <button
                    type="button"
                    className={canDispatchAccounts ? styles.railDispatchGreenBtn : styles.railDispatchMutedBtn}
                    onClick={() => {
                      if (canDispatchAccounts) {
                        openConfirmModal('accounts');
                      } else if (!isInsuranceCompleted) {
                        setDeptModal({
                          dept: 'accounts',
                          mode: 'blocked',
                          reason: isInsuranceDispatched
                            ? 'Waiting for Insurance desk to finish and send the file back to Back Office.'
                            : 'Send to Insurance and wait for Insurance return to Back Office first.',
                        });
                      } else {
                        const missingParts = [
                          !isVahanAppSaved ? 'Save VAHAN Application No.' : null,
                          !aadhaarDocRef?.id ? 'Aadhaar Card missing' : null,
                          !panDocRef?.id ? 'PAN Card missing' : null,
                        ].filter(Boolean);
                        setDeptModal({
                          dept: 'accounts',
                          mode: 'blocked',
                          reason: `Complete these items before sending to Accounts: ${missingParts.join(', ')}.`,
                          actionStep: 'vahan',
                        });
                      }
                    }}
                  >
                    {canDispatchAccounts ? 'Send to Accounts ✓' : 'Send to Accounts'}
                  </button>
                </div>
              )
            )}

            {/* 2. Permanent Number Plate / Temporary Certificate Waiting CTA */}
            {hasRoadTaxPaid && !isTempRegDone && !isPermRegDone && (
              <button
                type="button"
                className={styles.railWaitingBtn}
                onClick={() => {
                  rightPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <span>{registrationType === 'temporary' ? 'Temp Certificate · Waiting' : 'Number Plate · Waiting'}</span>
                <span>{registrationType === 'temporary' ? 'Upload →' : 'Allocate →'}</span>
              </button>
            )}

            {/* 3. Pending / Active Dispatches: Insurance, PDI, Accessories */}
            {!isInsuranceCompleted && (
              isInsuranceDispatched ? (
                <div className={styles.railSentBadge}>
                  <span>
                    {insurancePolicy?.policy_number ? 'Insurance · Draft Saved' : 'Insurance · Waiting'}
                  </span>
                </div>
              ) : (
                <div className={styles.railBtnWrap}>
                  <button
                    type="button"
                    className={canDispatchInsurance ? styles.railDispatchBtn : styles.railDispatchMutedBtn}
                    onClick={() => {
                      if (canOpenInsuranceHandoff) {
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
                    {canDispatchInsurance ? 'Insurance (4 Docs ✓)' : 'Insurance'}
                  </button>
                  {!canOpenInsuranceHandoff ? (
                    <p>Finalise Stage 1 first.</p>
                  ) : !hasAll4InsuranceDocs ? (
                    <p>Missing 4 KYC docs (Photo, Aadhaar, PAN, DL).</p>
                  ) : null}
                </div>
              )
            )}

            {!isPdiDone && (
              isPdiDispatched ? (
                <div className={styles.railSentBadge}>
                  <span>
                    PDI · {prep?.pdi_status === 'rework' ? 'Rework' : prep?.pdi_status === 'failed' ? 'Failed' : 'Waiting'}
                  </span>
                </div>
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
                </div>
              )
            )}

            {!isAccessoriesCompleted && (
              isAccessoriesDispatched ? (
                <div className={styles.railSentBadge}>
                  <span>Accessories · Waiting</span>
                </div>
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
                </div>
              )
            )}

            {/* 4. Completed / Closed Dept History (Expandable) */}
            {(isPdiDone || isInsuranceCompleted || isAccessoriesCompleted || isAccountsCompleted || isTempRegDone || isPermRegDone) && (() => {
              const doneCount = [
                isPdiDone,
                isInsuranceCompleted,
                isAccessoriesCompleted,
                isAccountsCompleted,
                isTempRegDone || isPermRegDone,
              ].filter(Boolean).length;
              return (
                <>
                  <button
                    type="button"
                    className={styles.railCollapseBtn}
                    aria-expanded={showCompletedRail}
                    onClick={() => setShowCompletedRail(prev => !prev)}
                  >
                    <span>Completed Depts ({doneCount})</span>
                    <span>{showCompletedRail ? 'Hide ▴' : 'Show ▾'}</span>
                  </button>

                  <AnimatePresence initial={false}>
                    {showCompletedRail && (
                      <motion.div
                        key="rail-done"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                        style={{ overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: '8px' }}
                      >
                        {isTempRegDone && (
                          <div className={styles.railDoneBadge}>
                            <span>Registration · Completed (Temp)</span>
                            <small>Road Tax #{String(accountsRecord?.road_tax_receipt_no)} · Temp closed</small>
                          </div>
                        )}
                        {isPermRegDone && (
                          <div className={styles.railDoneBadge}>
                            <span>Plate · {permanentPlateNo}</span>
                            <small>Permanent Registration Completed</small>
                          </div>
                        )}
                        {isAccountsCompleted && (
                          <div className={styles.railDoneBadge}>
                            <span>Accounts · Cleared</span>
                            {Boolean(accountsRecord?.invoice_number) && <small>Invoice #{String(accountsRecord?.invoice_number)}</small>}
                          </div>
                        )}
                        {isInsuranceCompleted && (
                          <div className={styles.railDoneBadge}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                              <span>
                                {insurancePolicy?.insurance_channel === 'external'
                                  ? 'Insurance · External'
                                  : 'Insurance · Issued'}
                              </span>
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                                <button
                                  type="button"
                                  onClick={() => rightPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
                                  style={{
                                    border: 0,
                                    background: 'transparent',
                                    padding: 0,
                                    fontSize: '11.5px',
                                    fontWeight: 700,
                                    color: '#0f766e',
                                    cursor: 'pointer',
                                  }}
                                >
                                  VAHAN →
                                </button>
                              </div>
                            </div>
                            <small>
                              {insurancePolicy?.insurance_channel === 'external'
                                ? [
                                    getExternalReasonLabel(String(insurancePolicy?.external_reason || '')),
                                    insurancePolicy?.policy_number ? `#${String(insurancePolicy.policy_number)}` : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')
                                : [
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
                          </div>
                        )}
                        {isPdiDone && (
                          <div className={styles.railDoneBadge}>
                            <span>PDI · Passed</span>
                            {Boolean(prep?.pdi_inspector_name) && <small>{String(prep?.pdi_inspector_name)}</small>}
                          </div>
                        )}
                        {isAccessoriesCompleted && (
                          <div className={styles.railDoneBadge}>
                            <span>Accessories · Done</span>
                            {Boolean(accessoriesRecord?.bill_number) && <small>Bill #{String(accessoriesRecord?.bill_number)}</small>}
                          </div>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </>
              );
            })()}
          </div>
        </div>
      </aside>
      )}

      <AnimatePresence>
        {deptModal && (
          deptModal.dept === 'accounts' && deptModal.mode === 'confirm' ? (
            <BoAccountsHandoffModal
              bookingData={parsedBookingData}
              stage1={stage1Defaults}
              allocationRef={allocationRef}
              submission={submission}
              prep={prep}
              insurancePolicy={insurancePolicy}
              docs={docs}
              aadhaarDoc={aadhaarDocRef}
              panDoc={panDocRef}
              customerPhotoDoc={photoDocRef}
              saleLetterDoc={saleLetterDocRef}
              disclaimerDoc={disclaimerDocRef}
              insurancePolicyDoc={insurancePolicyDocRef}
              vahanAckDoc={vahanAckDocRef}
              isDispatching={isDispatching}
              error={deptModal.error}
              onCancel={() => setDeptModal(null)}
              onConfirm={() => handleConfirmDispatch()}
            />
          ) : deptModal.dept === 'insurance' && deptModal.mode === 'confirm' ? (
            <BoInsuranceHandoffModal
              bookingId={bookingId}
              revision={revision}
              bookingData={parsedBookingData}
              stage1={stage1Defaults}
              allocationRef={allocationRef}
              submission={submission}
              customerPhotoDoc={photoDocRef}
              aadhaarDoc={aadhaarDocRef}
              panDoc={panDocRef}
              dlDoc={dlDocRef}
              isDispatching={isDispatching}
              error={deptModal.error}
              onCancel={() => setDeptModal(null)}
              onConfirm={(rev) => handleConfirmDispatch(rev)}
            />
          ) : (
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
                      onClick={() => handleConfirmDispatch()}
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
                    {deptModal.actionStep === 'vahan' && (
                      <button
                        type="button"
                        className={styles.modalPrimaryBtn}
                        onClick={() => {
                          setDeptModal(null);
                          rightPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                      >
                        Go to VAHAN &amp; Docs
                      </button>
                    )}
                    {deptModal.actionStep === 'stage1' && (
                      <button
                        type="button"
                        className={styles.modalPrimaryBtn}
                        onClick={() => {
                          setDeptModal(null);
                          setStage1Open(true);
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
                          setFormsOpen(true);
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
          )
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
