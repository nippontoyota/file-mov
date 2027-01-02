'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  approveTLUnlockStockBlock,
  returnBookingTL,
  saveTlCounterCheck,
  sendRegistrationToSMAction,
  syncStockBlockFromTL,
  triggerVehicleBlockingTL,
  verifyRegistrationTLAction,
  verifyTLDetails,
  type TlAddressStatus,
  type TlDocStatus,
} from '@/modules/team-leader/actions';
import { ObfPreviewModal, type SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import { RegistrationFlowModal } from '@/components/bookings/registration-flow-modal';
import {
  buildDefaultStage1,
  buildDefaultStage2,
  getMissingRegistrationApprovalFields,
  type RegistrationStage1Data,
  type RegistrationStage2Data,
} from '@/modules/bookings/registration';
import { TlVehicleChangeModal, type PendingVehicleChangeItem } from '@/components/team-leader/tl-vehicle-change-modal';
import { DatePickerPopover } from '@/components/ui/date-picker-popover';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { DiscountItemsSummary } from '@/components/bookings/discount-breakdown-box';
import { EXTRA_KYC_KIND_SET, kycKindLabel } from '@/modules/bookings/kyc';
import { SearchSelect } from '@/components/search-select';
import {
  toyotaModels,
  modelSuffixes,
  modelColours,
} from '@/modules/bookings/options';
import { getDeliveryBlockingPriority } from '@/modules/team-leader/priority';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { RegistrationTypePill } from '@/components/workspace/registration-type-pill';
import { FrozenPortalShell } from '@/components/workspace/frozen-file-banner';
import { toast } from '@/components/toast';
import type { BookingData } from '@/modules/bookings/fields';
import type { Json } from '@/lib/database.types';
import { bookingDocumentsEndpoint } from '@/lib/role-url';
import styles from './tl-counter-check-workbench.module.css';

interface DocItem {
  id: string;
  kind: string;
  filename: string;
  status: string;
  version: number;
  mime_type: string;
}

interface PaymentItem {
  id: string;
  amount: number | string;
  payment_method: string;
  payment_type: string;
  reference_no: string;
  status: string;
  receipt_no?: string | null;
  created_at: string;
  proof_document_id?: string | null;
  receipt_document_id?: string | null;
}

type TlSubmissionInfo = SubmissionInfo & {
  received_at?: string | null;
  tl_details_verified_at?: string | null;
  tl_approved_at?: string | null;
  tl_approver_name?: string | null;
  tl_address_status?: string | null;
  tl_address_notes?: string | null;
  tl_aadhaar_status?: string | null;
  tl_pan_status?: string | null;
  tl_correction_summary?: string | null;
  tl_checked_at?: string | null;
  tl_confirmed_delivery_date?: string | null;
  tl_special_request?: boolean | null;
  tl_special_request_notes?: string | null;
  tl_second_choice_model?: string | null;
  tl_second_choice_suffix?: string | null;
  tl_second_choice_colour?: string | null;
  stock_block_unlocked_at?: string | null;
  tl_block_triggered_at?: string | null;
  tl_block_trigger_ref?: string | null;
  stock_blocked_at?: string | null;
  stock_block_ref?: string | null;
  engine_no?: string | null;
  finance_type?: string | null;
  outer_finance_bank?: string | null;
  registration_stage1_data?: Json | null;
  registration_stage1_saved_at?: string | null;
  registration_stage1_saved_by_name?: string | null;
  registration_stage2_data?: Json | null;
  registration_stage2_saved_at?: string | null;
  registration_stage2_saved_by_name?: string | null;
  registration_edited_by_sm_name?: string | null;
  registration_sent_to_tl_at?: string | null;
  registration_sent_to_tl_by_name?: string | null;
  registration_tl_verified_at?: string | null;
  registration_tl_verifier_name?: string | null;
  registration_tl_comments?: string | null;
  registration_sent_to_sm_at?: string | null;
  registration_sent_to_sm_by_name?: string | null;
};

interface TlCounterCheckWorkbenchProps {
  booking: {
    id: string;
    branch_id: string;
    customer_id?: string | null;
    state: string;
    revision: number;
    updated_at: string;
    data: Json;
    so_name?: string | null;
    branches?: { name: string } | null;
    teams?: { name: string } | null;
  };
  data: BookingData;
  sub?: TlSubmissionInfo | null;
  documents: DocItem[];
  payments: PaymentItem[];
  pendingVehicleChange?: PendingVehicleChangeItem | null;
  discountMatrices?: readonly import('@/modules/bookings/discounts').SmMonthlyMatrixRow[];
  delivery?: {
    sm_gate_pass_approved_at?: string | null;
    sm_gate_pass_approved_by_name?: string | null;
    sm_gate_pass_no?: string | null;
    gate_pass_no?: string | null;
  } | null;
  asParam?: string;
}

type ViewerTab = string;

export function TlCounterCheckWorkbench({
  booking,
  data,
  sub,
  documents,
  payments,
  pendingVehicleChange,
  discountMatrices,
  delivery = null,
  asParam,
}: TlCounterCheckWorkbenchProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const revisionRef = useRef(booking.revision);

  useEffect(() => {
    revisionRef.current = booking.revision;
  }, [booking.revision]);

  const aadhaarDoc = useMemo(
    () => documents.find((d) => d.kind === 'aadhaar' && d.status === 'ready') || null,
    [documents],
  );
  const panDoc = useMemo(
    () => documents.find((d) => d.kind === 'pan' && d.status === 'ready') || null,
    [documents],
  );
  const extraKycDocs = useMemo(
    () =>
      Array.from(
        documents
          .filter((d) => d.status === 'ready' && EXTRA_KYC_KIND_SET.has(d.kind))
          .reduce((acc, doc) => {
            if (!acc.has(doc.kind)) acc.set(doc.kind, doc);
            return acc;
          }, new Map<string, DocItem>())
          .values(),
      ),
    [documents],
  );
  const customerPhotoDoc = useMemo(
    () => documents.find((d) => d.kind === 'customer_photo' && d.status === 'ready') || null,
    [documents],
  );
  const dlDoc = useMemo(
    () => documents.find((d) => d.kind === 'driving_licence' && d.status === 'ready') || null,
    [documents],
  );
  const advancePayment = payments.find((p) => p.payment_type === 'booking_advance') || payments[0] || null;
  const paymentSlipDocId = advancePayment?.receipt_document_id || advancePayment?.proof_document_id || null;
  const verifiedRegPayments = useMemo(
    () =>
      payments.filter(
        (p) => p.status === 'verified' && Boolean(p.receipt_document_id),
      ),
    [payments],
  );

  const [regTlComments, setRegTlComments] = useState(sub?.registration_tl_comments || '');
  const [regTlVerified, setRegTlVerified] = useState(Boolean(sub?.registration_tl_verified_at));
  const [regSentToSm, setRegSentToSm] = useState(Boolean(sub?.registration_sent_to_sm_at));
  const [regModalOpen, setRegModalOpen] = useState(false);

  const isTlReview = booking.state === 'tl_review';
  const asQuery = asParam ? `?as=${asParam}` : '';

  // Collapsible section states: open only what currently needs TL action; collapse checked ✓ items
  const initTlSigned = Boolean(sub?.tl_approved_at);
  const initDetailsVerified = Boolean(sub?.tl_details_verified_at);
  const initHasVin = Boolean(sub?.allocation_ref);
  const initRegSentToTl = Boolean(sub?.registration_sent_to_tl_at);
  const initRegSentToSm = Boolean(sub?.registration_sent_to_sm_at);
  const initHasWrong =
    sub?.tl_address_status === 'wrong' ||
    sub?.tl_aadhaar_status === 'wrong' ||
    sub?.tl_pan_status === 'wrong';

  const [s1Open, setS1Open] = useState<boolean>(
    isTlReview && (!initDetailsVerified || initHasWrong) && !initTlSigned,
  );
  const [s2Open, setS2Open] = useState<boolean>(
    isTlReview && (!initDetailsVerified || initHasWrong) && !initTlSigned,
  );
  const [s3Open, setS3Open] = useState<boolean>(isTlReview && !initTlSigned);
  const [s4Open, setS4Open] = useState<boolean>(initTlSigned && !initHasVin);
  const [s5Open, setS5Open] = useState<boolean>(initRegSentToTl && !initRegSentToSm);

  // Editable customer & address fields
  const [customerName, setCustomerName] = useState(data.customer_name || '');
  const [mobileNo, setMobileNo] = useState(data.mobile || '');
  const [contactPerson, setContactPerson] = useState(data.contact_person || '');
  const [commAddress, setCommAddress] = useState(data.communication_address || '');
  const [commPin, setCommPin] = useState(data.pin || '');
  const [showRegSection, setShowRegSection] = useState(
    Boolean(data.registration_name || data.registration_address || data.registration_pin),
  );
  const [regName, setRegName] = useState(data.registration_name || '');
  const [regAddress, setRegAddress] = useState(data.registration_address || '');
  const [regPin, setRegPin] = useState(data.registration_pin || '');

  // Counter-check Right / Wrong verdicts (defaults to saved or verified on click)
  const [addressStatus, setAddressStatus] = useState<TlAddressStatus | null>(
    (sub?.tl_address_status as TlAddressStatus) || null,
  );
  const [addressNotes, setAddressNotes] = useState(sub?.tl_address_notes || '');
  const [aadhaarStatus, setAadhaarStatus] = useState<TlDocStatus | null>(
    (sub?.tl_aadhaar_status as TlDocStatus) || null,
  );
  const [panStatus, setPanStatus] = useState<TlDocStatus | null>(
    (sub?.tl_pan_status as TlDocStatus) || null,
  );
  const [correctionSummary, setCorrectionSummary] = useState(sub?.tl_correction_summary || '');

  // Step 1 Verified state -> Unlocks Steps 2-4 (Delivery Date, Special Request, 2nd Choice, Stock Block Unlock)
  const [detailsVerified, setDetailsVerified] = useState(Boolean(sub?.tl_details_verified_at));
  const [confirmedDeliveryDate, setConfirmedDeliveryDate] = useState(
    sub?.tl_confirmed_delivery_date || data.likely_delivery_date || '',
  );
  const [specialRequest, setSpecialRequest] = useState(Boolean(sub?.tl_special_request));
  const [specialRequestNotes, setSpecialRequestNotes] = useState(
    sub?.tl_special_request_notes || '',
  );
  const [secondModel, setSecondModel] = useState(
    sub?.tl_second_choice_model || data.model_2 || '',
  );
  const [secondSuffix, setSecondSuffix] = useState(
    sub?.tl_second_choice_suffix || data.suffix_2 || '',
  );
  const [secondColour, setSecondColour] = useState(
    sub?.tl_second_choice_colour || data.colour_2 || '',
  );
  const [tlSigned, setTlSigned] = useState(Boolean(sub?.tl_approved_at));
  const [blockTriggerRef, setBlockTriggerRef] = useState(sub?.tl_block_trigger_ref || '');
  const [vinInput, setVinInput] = useState(sub?.allocation_ref || '');
  const [engineInput, setEngineInput] = useState(sub?.engine_no || '');
  const [blockRefInput, setBlockRefInput] = useState(sub?.stock_block_ref || '');

  const [feedback, setFeedback] = useState<{ error?: string; success?: string } | null>(null);

  // Document Replacement states (1-click file pick -> immediate upload)
  const docReplaceRefs = useRef<Record<'aadhaar' | 'pan', HTMLInputElement | null>>({
    aadhaar: null,
    pan: null,
  });
  const [uploadingKind, setUploadingKind] = useState<'aadhaar' | 'pan' | null>(null);
  const [uploadErr, setUploadErr] = useState<Record<string, string>>({});

  // Return modal states
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [wrongCheckboxes, setWrongCheckboxes] = useState<string[]>([]);
  const [returnReason, setReturnReason] = useState('');

  // Left-pane embedded viewer state
  const [viewerTab, setViewerTab] = useState<ViewerTab>(
    aadhaarDoc ? 'aadhaar' : panDoc ? 'pan' : 'payment',
  );
  const activeExtraViewerDoc = extraKycDocs.find((d) => d.kind === viewerTab) || null;
  const activeViewerDocId =
    viewerTab === 'aadhaar'
      ? aadhaarDoc?.id || null
      : viewerTab === 'pan'
      ? panDoc?.id || null
      : activeExtraViewerDoc
      ? activeExtraViewerDoc.id
      : paymentSlipDocId;

  const [previewBlob, setPreviewBlob] = useState<{
    docId: string | null;
    url: string | null;
    isPdf: boolean;
    error: string | null;
  }>({
    docId: null,
    url: null,
    isPdf: true,
    error: null,
  });

  useEffect(() => {
    if (!activeViewerDocId) return;
    let active = true;
    let objectUrl: string | null = null;

    fetch(`/api/booking-documents/${activeViewerDocId}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Unable to load document from vault.');
        const blob = await res.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewBlob({
          docId: activeViewerDocId,
          url: objectUrl,
          isPdf: blob.type.includes('pdf'),
          error: null,
        });
      })
      .catch((err) => {
        if (active) {
          setPreviewBlob({
            docId: activeViewerDocId,
            url: null,
            isPdf: true,
            error: err instanceof Error ? err.message : 'Preview unavailable.',
          });
        }
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [activeViewerDocId]);

  const activePreviewUrl =
    activeViewerDocId && previewBlob.docId === activeViewerDocId ? previewBlob.url : null;
  const activePreviewError =
    activeViewerDocId && previewBlob.docId === activeViewerDocId ? previewBlob.error : null;
  const activePreviewLoading =
    Boolean(activeViewerDocId) && previewBlob.docId !== activeViewerDocId;

  const rawData =
    booking.data && typeof booking.data === 'object' && !Array.isArray(booking.data)
      ? (booking.data as Record<string, string>)
      : {};

  function buildEditedPayload(): Record<string, string> {
    const next: Record<string, string> = {
      ...rawData,
      customer_name: customerName,
      mobile: mobileNo,
      contact_person: contactPerson,
      communication_address: commAddress,
      pin: commPin,
    };
    if (showRegSection || rawData.registration_name || rawData.registration_address || rawData.registration_pin) {
      next.registration_name = regName;
      next.registration_address = regAddress;
      next.registration_pin = regPin;
    }
    return next;
  }

  function markFieldEdited(nextVal: string, origVal: string | undefined) {
    if (nextVal !== (origVal || '') && (addressStatus === 'right' || addressStatus === null)) {
      setAddressStatus('corrected');
    }
  }

  function handleVerifyDetailsStep() {
    setFeedback(null);
    const nextAddr: TlAddressStatus = addressStatus && addressStatus !== 'wrong' ? addressStatus : 'right';
    const nextAadhaar: TlDocStatus = aadhaarStatus && aadhaarStatus !== 'wrong' ? aadhaarStatus : 'right';
    const nextPan: TlDocStatus = panStatus && panStatus !== 'wrong' ? panStatus : 'right';
    setAddressStatus(nextAddr);
    setAadhaarStatus(nextAadhaar);
    setPanStatus(nextPan);

    startTransition(async () => {
      const res = await verifyTLDetails({
        bookingId: booking.id,
        revision: revisionRef.current,
        data: buildEditedPayload(),
        addressStatus: nextAddr,
        addressNotes,
        aadhaarStatus: nextAadhaar,
        panStatus: nextPan,
        correctionSummary,
        asRole: asParam || 'tl',
      });
      if (res.error) {
        setFeedback({ error: res.error });
        toast.error(res.error);
        return;
      }
      if (typeof res.revision === 'number') {
        revisionRef.current = Math.max(revisionRef.current, res.revision);
      }
      setDetailsVerified(true);
      setS1Open(false);
      setS2Open(false);
      setS3Open(true);
      setFeedback({ success: res.message || 'Customer details verified. Set post-call options below to unlock Stock Block.' });
      toast.success('Details verified — options unlocked');
      router.refresh();
    });
  }

  function handleApproveUnlockBlock() {
    setFeedback(null);
    startTransition(async () => {
      const res = await approveTLUnlockStockBlock({
        bookingId: booking.id,
        revision: revisionRef.current,
        deliveryDate: confirmedDeliveryDate || undefined,
        specialRequest,
        specialRequestNotes: specialRequest ? specialRequestNotes : undefined,
        secondModel: secondModel || undefined,
        secondSuffix: secondSuffix || undefined,
        secondColour: secondColour || undefined,
        asRole: asParam || 'tl',
      });
      if (res.error) {
        setFeedback({ error: res.error });
        toast.error(res.error);
        return;
      }
      if (typeof res.revision === 'number') {
        revisionRef.current = Math.max(revisionRef.current, res.revision);
      }
      setTlSigned(true);
      setS3Open(false);
      setS4Open(true);
      setFeedback({ success: res.message || 'Verified & Signed by TL — Order Completed. Vehicle Blocking unlocked.' });
      toast.success('Verified & Signed by TL — Order Completed');
      router.refresh();
    });
  }

  function handleTriggerStockBlock() {
    setFeedback(null);
    startTransition(async () => {
      const res = await triggerVehicleBlockingTL({
        bookingId: booking.id,
        asRole: asParam || 'tl',
      });
      if (res.error) {
        setFeedback({ error: res.error });
        toast.error(res.error);
        return;
      }
      if (res.triggerRef) setBlockTriggerRef(res.triggerRef);
      setFeedback({ success: res.message || 'Vehicle Blocking triggered in Stock Blocking Application.' });
      toast.success('Stock Blocking triggered');
      router.refresh();
    });
  }

  function handleSyncStockBlockReturn() {
    setFeedback(null);
    const cleanVin = vinInput.trim().toUpperCase();
    if (!cleanVin) {
      toast.error('Enter or generate a VIN / Chassis number from Stock Blocking.');
      return;
    }
    startTransition(async () => {
      const res = await syncStockBlockFromTL({
        branchId: booking.branch_id,
        bookingId: booking.id,
        orderId: data.booking_number || booking.id,
        vin: cleanVin,
        engineNo: engineInput.trim() || undefined,
        model: data.model || undefined,
        suffix: data.suffix_1 || undefined,
        colour: data.colour_1 || undefined,
        blockRef: blockRefInput.trim() || blockTriggerRef || undefined,
        asRole: asParam || 'tl',
      });
      if (res.error) {
        setFeedback({ error: res.error });
        toast.error(res.error);
        return;
      }
      setFeedback({ success: res.message || 'Blocked VIN synced back to portal.' });
      toast.success('Blocked VIN synced to Order');
      router.refresh();
    });
  }

  async function handleReplaceFile(kind: 'aadhaar' | 'pan', file: File | undefined) {
    if (!file) return;
    const lower = file.name.toLowerCase();
    const mime =
      file.type === 'application/pdf' || lower.endsWith('.pdf')
        ? 'application/pdf'
        : file.type === 'image/jpeg' || lower.endsWith('.jpg') || lower.endsWith('.jpeg')
        ? 'image/jpeg'
        : '';
    if (!mime) {
      setUploadErr((prev) => ({ ...prev, [kind]: 'Choose a PDF or JPEG file.' }));
      return;
    }
    const normalized = file.type === mime ? file : new File([file], file.name, { type: mime });
    const formData = new FormData();
    formData.set('file', normalized);
    setUploadingKind(kind);
    setUploadErr((prev) => ({ ...prev, [kind]: '' }));

    try {
      // Save any pending address edits first so document owner_snapshot matches the corrected address
      const preSave = await saveTlCounterCheck({
        bookingId: booking.id,
        revision: revisionRef.current,
        data: buildEditedPayload(),
        addressStatus: addressStatus || 'right',
        addressNotes,
        aadhaarStatus: kind === 'aadhaar' ? 'replaced' : aadhaarStatus || 'right',
        panStatus: kind === 'pan' ? 'replaced' : panStatus || 'right',
        correctionSummary,
        asRole: asParam || 'tl',
      });
      if (preSave.error) {
        setUploadErr((prev) => ({ ...prev, [kind]: preSave.error! }));
        return;
      }
      revisionRef.current = typeof preSave.revision === 'number'
        ? Math.max(revisionRef.current, preSave.revision)
        : revisionRef.current + 1;

      formData.set('booking', booking.id);
      formData.set('revision', String(revisionRef.current));
      formData.set('operation', crypto.randomUUID());
      formData.set('kind', kind);

      const response = await fetch(bookingDocumentsEndpoint(asParam || 'tl'), { method: 'POST', body: formData });
      const result = await response.json();
      if (!response.ok) {
        setUploadErr((prev) => ({ ...prev, [kind]: result.error || 'Upload failed.' }));
        return;
      }

      if (typeof result.revision === 'number') {
        revisionRef.current = Math.max(revisionRef.current, result.revision);
      }
      if (kind === 'aadhaar') setAadhaarStatus('replaced');
      if (kind === 'pan') setPanStatus('replaced');
      setViewerTab(kind);
      toast.success(`${kind === 'aadhaar' ? 'Aadhaar' : 'PAN'} document replaced & verified.`);
      router.refresh();
    } catch {
      setUploadErr((prev) => ({ ...prev, [kind]: 'Upload interrupted. Refresh and retry.' }));
    } finally {
      setUploadingKind(null);
    }
  }

  function openCorrectionBoxWithDefaults() {
    if (showReturnModal) {
      setShowReturnModal(false);
      return;
    }
    const defaults: string[] = [];
    if (addressStatus === 'wrong') defaults.push('Address / Customer Details Wrong');
    if (aadhaarStatus === 'wrong') defaults.push('Aadhaar Document Wrong / Unclear');
    if (panStatus === 'wrong') defaults.push('PAN Document Wrong / Unclear');
    setWrongCheckboxes(defaults);
    setShowReturnModal(true);
  }

  function handleConfirmReturn() {
    if (!returnReason.trim() && wrongCheckboxes.length === 0) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await returnBookingTL({
        bookingId: booking.id,
        revision: revisionRef.current,
        wrongItems: wrongCheckboxes,
        reason: returnReason.trim() || 'Corrections requested by Team Leader',
        asRole: asParam || 'tl',
      });
      if (res.error) {
        setFeedback({ error: res.error });
        setShowReturnModal(false);
        return;
      }
      setShowReturnModal(false);
      toast.success('Returned file to Sales Officer');
      router.push(`/team-leader${asQuery}`);
      router.refresh();
    });
  }

  const hasWrongFlag = addressStatus === 'wrong' || aadhaarStatus === 'wrong' || panStatus === 'wrong';
  const isTlSigned = tlSigned || Boolean(sub?.tl_approved_at);
  const effectiveVin = sub?.allocation_ref || '';
  const blockingPriority = getDeliveryBlockingPriority({
    deliveryDate: confirmedDeliveryDate || sub?.tl_confirmed_delivery_date || data.likely_delivery_date || '',
    hasAllocation: Boolean(effectiveVin),
  });

  const regSentToTl = Boolean(sub?.registration_sent_to_tl_at);
  const showRegReviewSection =
    ['sm_review', 'allocated', 'bo_review'].includes(booking.state) ||
    Boolean(sub?.registration_stage1_saved_at) ||
    regSentToTl;
  const savedS1 = (sub?.registration_stage1_data || null) as Partial<RegistrationStage1Data> | null;
  const savedS2 = (sub?.registration_stage2_data || null) as Partial<RegistrationStage2Data> | null;
  const defaultStage1 = useMemo(
    () =>
      buildDefaultStage1({
        bookingData: data,
        financeType: sub?.finance_type,
        outerFinanceBank: sub?.outer_finance_bank,
        tlConfirmedDeliveryDate: sub?.tl_confirmed_delivery_date,
        savedStage1: savedS1,
        customerPhotoDocId: customerPhotoDoc?.id,
        drivingLicenceDocId: dlDoc?.id,
        approvedDiscount: sub?.approved_discount,
        proposedDiscount: data.requested_discount,
        submissionDiscountItems: sub?.discount_items,
      }),
    [data, sub?.finance_type, sub?.outer_finance_bank, sub?.tl_confirmed_delivery_date, savedS1, customerPhotoDoc?.id, dlDoc?.id, sub?.approved_discount, sub?.discount_items],
  );
  const defaultStage2 = useMemo(
    () =>
      buildDefaultStage2({
        bookingData: data,
        savedStage2: savedS2,
        savedStage1: savedS1,
        proposedDiscount: data.requested_discount,
        submissionDiscountItems: sub?.discount_items,
      }),
    [data, savedS2, savedS1, sub?.discount_items],
  );
  const regUnlockedForEdit = Boolean(
    sub?.registration_stage1_saved_at ||
      verifiedRegPayments.some((p) =>
        ['balance_payment', 'margin_money', 'loan_disbursement'].includes(p.payment_type),
      ),
  );
  const missingRegApprovalFields = useMemo(
    () =>
      getMissingRegistrationApprovalFields({
        stage1: defaultStage1,
        stage2: defaultStage2,
        hasAadhaar: Boolean(aadhaarDoc),
        hasPan: Boolean(panDoc),
        hasCustomerPhoto: Boolean(customerPhotoDoc),
        hasDrivingLicence: Boolean(dlDoc),
      }),
    [defaultStage1, defaultStage2, aadhaarDoc, panDoc, customerPhotoDoc, dlDoc],
  );

  function handleVerifyRegistrationTL() {
    setFeedback(null);
    startTransition(async () => {
      const res = await verifyRegistrationTLAction({
        bookingId: booking.id,
        comments: regTlComments,
        asRole: asParam || 'tl',
      });
      if (res.error) {
        setFeedback({ error: res.error });
        toast.error(res.error);
        return;
      }
      setRegTlVerified(true);
      setFeedback({ success: res.message || 'Registration verified by Team Leader.' });
      toast.success(res.message || 'Registration verified by Team Leader.');
      router.refresh();
    });
  }

  function handleSendRegistrationToSM() {
    setFeedback(null);
    startTransition(async () => {
      const res = await sendRegistrationToSMAction({
        bookingId: booking.id,
        asRole: asParam || 'tl',
      });
      if (res.error) {
        setFeedback({ error: res.error });
        toast.error(res.error);
        return;
      }
      setRegSentToSm(true);
      setS5Open(false);
      setFeedback({ success: res.message || 'Verified registration sent to Sales Manager.' });
      toast.success(res.message || 'Verified registration sent to Sales Manager.');
      router.refresh();
    });
  }

  const isStep1Done = Boolean(
    detailsVerified || isTlSigned || addressStatus === 'right' || addressStatus === 'corrected',
  );
  const isStep2Done = Boolean(
    detailsVerified ||
      isTlSigned ||
      ((aadhaarStatus === 'right' || aadhaarStatus === 'replaced') &&
        (panStatus === 'right' || panStatus === 'replaced')),
  );
  const isStep3Done = Boolean(isTlSigned);
  const isStep4Done = Boolean(effectiveVin);
  const isStep5Done = Boolean(regSentToSm);
  const allSectionsOpen = s1Open && s2Open && s3Open && s4Open && (!showRegReviewSection || s5Open);

  function toggleAllSections() {
    const next = !allSectionsOpen;
    setS1Open(next);
    setS2Open(next);
    setS3Open(next);
    setS4Open(next);
    if (showRegReviewSection) setS5Open(next);
  }

  const tlSteps = [
    {
      num: '1',
      title: 'Verify Details / Return to SO',
      status: detailsVerified || isTlSigned ? 'done' : isTlReview ? 'active' : 'waiting',
      sub: detailsVerified || isTlSigned ? 'Verified' : hasWrongFlag ? 'Flagged' : 'Call & Check',
    },
    {
      num: '2',
      title: 'Delivery Date · Special Req · 2nd Choice',
      status: isTlSigned ? 'done' : detailsVerified && isTlReview ? 'active' : 'waiting',
      sub: isTlSigned ? 'Order Signed' : detailsVerified ? 'Confirm & Sign' : 'Locked',
    },
    {
      num: '3',
      title: 'Block Vehicle',
      status: effectiveVin ? 'done' : isTlSigned ? 'active' : 'waiting',
      sub: effectiveVin
        ? 'VIN Blocked'
        : isTlSigned
        ? blockingPriority.isUrgentMonth
          ? blockingPriority.label
          : 'Ready to Block'
        : 'Locked',
    },
  ] as const;

  return (
    <div className={styles.workbench}>
      {/* Top Bar */}
      <div className={styles.topBar}>
        <Link href={`/team-leader${asQuery}`} className={styles.backLink}>
          ← Back to Team Leader Desk
        </Link>
        <div className={styles.topBarActions}>
          {pendingVehicleChange && (
            <TlVehicleChangeModal requests={[pendingVehicleChange]} asParam={asParam || 'tl'} />
          )}
          <ObfPreviewModal booking={booking} advancePayment={advancePayment} submission={sub} />
        </div>
      </div>

      {/* Header */}
      <FrozenPortalShell
        frozen={Boolean(delivery?.sm_gate_pass_approved_at || delivery?.gate_pass_no)}
        bookingId={booking.id}
        passNo={delivery?.sm_gate_pass_no || delivery?.gate_pass_no}
        approvedAt={delivery?.sm_gate_pass_approved_at}
        approvedBy={delivery?.sm_gate_pass_approved_by_name}
        canPreviewGatePass={false}
      >
      {regSentToTl && !regSentToSm && (
        <div
          style={{
            marginBottom: '12px',
            padding: '10px 14px',
            borderRadius: '8px',
            border: '1px solid #99f6e4',
            background: '#f0fdfa',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ fontSize: '13px', color: '#115e59' }}>
            <strong>{regTlVerified ? 'Registration Verified by TL:' : 'Registration Submitted by SO:'}</strong>{' '}
            {regTlVerified
              ? 'Forward the verified registration package to Sales Manager for discount approval.'
              : 'Review & edit full Stage 1 & Stage 2 Registration details, add an optional comment, and verify.'}
          </div>
          <a
            href="#reg-verify"
            onClick={() => setS5Open(true)}
            style={{
              background: '#0f766e',
              color: '#ffffff',
              padding: '6px 12px',
              borderRadius: '6px',
              fontSize: '12px',
              fontWeight: 700,
              textDecoration: 'none',
            }}
          >
            Jump to Registration Review ↓
          </a>
        </div>
      )}
      <div className={styles.headerCard}>
        <div className={styles.headerTitleGroup}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h1>{customerName || 'Customer Booking File'}</h1>
            <RegistrationTypePill type={data.registration_type} showMissing />
            <SpecialRequestBadge
              active={specialRequest}
              notes={specialRequestNotes || sub?.tl_special_request_notes}
            />
          </div>
          <div className={styles.headerMeta}>
            <span>Order ID: #{data.booking_number || booking.id.slice(0, 8)}</span>
            <span className={styles.dot} />
            <span>{booking.branches?.name || 'Showroom'} · {booking.teams?.name || 'Sales Team'}</span>
            <span className={styles.dot} />
            <span>SO: {booking.so_name || 'Sales Officer'}</span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {effectiveVin ? (
            <span className={`${styles.statusBadge} ${styles.badgeGreen}`}>
              Verified by TL · VIN Blocked ({effectiveVin})
            </span>
          ) : isTlSigned ? (
            <span className={`${styles.statusBadge} ${styles.badgeGreen}`}>
              Verified by TL · Order Completed
            </span>
          ) : isTlReview ? (
            <span className={`${styles.statusBadge} ${hasWrongFlag ? styles.badgeRed : detailsVerified ? styles.badgeBlue : styles.badgeAmber}`}>
              {hasWrongFlag
                ? 'Flagged Wrong · Correct or Return'
                : detailsVerified
                ? 'Details Verified · Sign to Complete Order'
                : 'Awaiting Customer Call Verification'}
            </span>
          ) : (
            <span className={`${styles.statusBadge} ${styles.badgeBlue}`}>
              Stage: {booking.state.toUpperCase()}
            </span>
          )}
        </div>
      </div>

      {/* Solidified 3-Step TL Workflow Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: '10px',
          marginBottom: '16px',
        }}
      >
        {tlSteps.map((st) => {
          const isDone = st.status === 'done';
          const isActive = st.status === 'active';
          return (
            <div
              key={st.num}
              style={{
                padding: '10px 14px',
                borderRadius: '8px',
                border: isDone
                  ? '1px solid #a7f3d0'
                  : isActive
                  ? '1.5px solid #4338ca'
                  : '1px solid #e2e8f0',
                background: isDone ? '#ecfdf5' : isActive ? '#eef2ff' : '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
              }}
            >
              <div style={{ fontSize: '12.5px', fontWeight: 700, color: isDone ? '#065f46' : isActive ? '#312e81' : '#64748b' }}>
                {st.num}. {st.title}
              </div>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: '999px',
                  whiteSpace: 'nowrap',
                  background: isDone
                    ? '#bbf7d0'
                    : isActive && st.num === '3' && blockingPriority.isUrgentMonth
                    ? '#fee2e2'
                    : isActive
                    ? '#c7d2fe'
                    : '#f1f5f9',
                  color: isDone
                    ? '#166534'
                    : isActive && st.num === '3' && blockingPriority.isUrgentMonth
                    ? '#991b1b'
                    : isActive
                    ? '#3730a3'
                    : '#64748b',
                }}
              >
                {st.sub}
              </span>
            </div>
          );
        })}
      </div>

      {/* Main Split Grid */}

      {/* Split Screen */}
      <div className={styles.splitGrid}>
        {/* Left: Live Embedded KYC Viewer */}
        <div className={styles.viewerColumn}>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h2 className={styles.cardTitle}>Document Counter-Check Viewer</h2>
              <div className={styles.docTabStrip}>
                <button
                  type="button"
                  onClick={() => setViewerTab('aadhaar')}
                  className={`${styles.docTabBtn} ${viewerTab === 'aadhaar' ? styles.docTabBtnActive : ''}`}
                >
                  Aadhaar {aadhaarDoc ? `(v${aadhaarDoc.version})` : '(Missing)'}
                </button>
                <button
                  type="button"
                  onClick={() => setViewerTab('pan')}
                  className={`${styles.docTabBtn} ${viewerTab === 'pan' ? styles.docTabBtnActive : ''}`}
                >
                  PAN {panDoc ? `(v${panDoc.version})` : '(Missing)'}
                </button>
                {extraKycDocs.map((doc) => (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => setViewerTab(doc.kind)}
                    className={`${styles.docTabBtn} ${viewerTab === doc.kind ? styles.docTabBtnActive : ''}`}
                  >
                    {kycKindLabel(doc.kind)} (v{doc.version})
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setViewerTab('payment')}
                  className={`${styles.docTabBtn} ${viewerTab === 'payment' ? styles.docTabBtnActive : ''}`}
                >
                  Official Receipt
                </button>
              </div>
            </div>

            <div className={styles.viewerBox}>
              {activeViewerDocId && activePreviewUrl ? (
                <>
                  <div className={styles.viewerToolbar}>
                    <span>
                      {viewerTab === 'aadhaar'
                        ? aadhaarDoc?.filename
                        : viewerTab === 'pan'
                        ? panDoc?.filename
                        : activeExtraViewerDoc
                        ? activeExtraViewerDoc.filename
                        : advancePayment?.receipt_no
                        ? `Cashier Receipt #${advancePayment.receipt_no}`
                        : advancePayment?.receipt_document_id
                        ? 'Cashier Official Receipt'
                        : 'Counter Payment Proof'}
                    </span>
                    <a
                      href={`/api/booking-documents/${activeViewerDocId}`}
                      target="_blank"
                      rel="noreferrer"
                      className={styles.viewerLink}
                    >
                      Open in New Tab ↗
                    </a>
                  </div>
                  {previewBlob.isPdf ? (
                    regModalOpen || showReturnModal ? (
                      <div className={styles.viewerEmpty}>Preview paused while dialog is open...</div>
                    ) : (
                      <iframe
                        title="KYC Document Preview"
                        src={activePreviewUrl}
                        className={styles.viewerFrame}
                      />
                    )
                  ) : (
                    <div className={styles.viewerImgWrap}>
                      <img src={activePreviewUrl} alt="Document preview" className={styles.viewerImg} />
                    </div>
                  )}
                </>
              ) : activePreviewLoading ? (
                <div className={styles.viewerEmpty}>Loading document securely from vault...</div>
              ) : activePreviewError ? (
                <div className={styles.viewerEmpty} style={{ color: '#991b1b' }}>
                  {activePreviewError}
                </div>
              ) : (
                <div className={styles.viewerEmpty}>
                  No file attached for this tab. Replace or return to Sales Officer if required.
                </div>
              )}
            </div>

            {/* Compact commercial context bar */}
            <div style={{ marginTop: '12px', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', fontSize: '12px', color: 'var(--muted)' }}>
              <span>
                Vehicle: <strong style={{ color: 'var(--ink)' }}>{[data.model, data.suffix_1, data.colour_1].filter(Boolean).join(' · ') || '—'}</strong>
              </span>
              {data.mobile && (
                <span>
                  Mobile: <strong style={{ color: 'var(--ink)' }}>{data.mobile}</strong>
                </span>
              )}
              <span>
                Advance: <strong style={{ color: '#15803d' }}>
                  {advancePayment ? `₹${Number(advancePayment.amount).toLocaleString('en-IN')} (${advancePayment.status === 'verified' ? 'Verified' : 'Pending'})` : 'None'}
                </strong>
              </span>
            </div>
          </section>
        </div>

        {/* Right: Unified Flat Counter-Check, Options & Stock Blocking Sheet */}
        <div className={styles.editorColumn}>
          {feedback?.error && <div className={styles.bannerError}>{feedback.error}</div>}
          {feedback?.success && <div className={styles.bannerSuccess}>{feedback.success}</div>}

          <div className={styles.editorSheet}>
            <div className={styles.sheetToolbar}>
              <span className={styles.sheetToolbarTitle}>TL Verification &amp; Blocking</span>
              <button
                type="button"
                className={styles.sheetExpandBtn}
                onClick={toggleAllSections}
              >
                {allSectionsOpen ? 'Collapse All ▴' : 'Expand All ▾'}
              </button>
            </div>

            {/* 1. Customer & Address Counter-Check */}
            <section className={styles.sheetAccordionSection}>
              <div className={styles.sheetAccordionHeader}>
                <button
                  type="button"
                  className={styles.sheetAccordionToggle}
                  aria-expanded={s1Open}
                  onClick={() => setS1Open((v) => !v)}
                >
                  <span className={styles.sheetChevron} aria-hidden="true">{s1Open ? '▾' : '▸'}</span>
                  <h2 className={styles.cardTitle}>1. Customer &amp; Address Counter-Check</h2>
                  {isStep1Done && addressStatus !== 'wrong' && (
                    <span className={`${styles.statusBadge} ${styles.badgeGreen}`} style={{ padding: '2px 8px', fontSize: '10.5px' }}>
                      ✓ Checked
                    </span>
                  )}
                  {addressStatus === 'wrong' && (
                    <span className={`${styles.statusBadge} ${styles.badgeRed}`} style={{ padding: '2px 8px', fontSize: '10.5px' }}>
                      Flagged
                    </span>
                  )}
                </button>
                <div className={styles.sheetAccordionRight}>
                  <div className={styles.verdictRow}>
                    <button
                      type="button"
                      disabled={!isTlReview}
                      onClick={() => setAddressStatus('right')}
                      className={`${styles.verdictPill} ${addressStatus === 'right' ? styles.verdictPillRightActive : ''}`}
                    >
                      Right
                    </button>
                    <button
                      type="button"
                      disabled={!isTlReview}
                      onClick={() => setAddressStatus('corrected')}
                      className={`${styles.verdictPill} ${addressStatus === 'corrected' ? styles.verdictPillCorrectedActive : ''}`}
                    >
                      Corrected
                    </button>
                    <button
                      type="button"
                      disabled={!isTlReview}
                      onClick={() => {
                        setAddressStatus('wrong');
                        setS1Open(true);
                      }}
                      className={`${styles.verdictPill} ${addressStatus === 'wrong' ? styles.verdictPillWrongActive : ''}`}
                    >
                      Wrong
                    </button>
                  </div>
                </div>
              </div>

            {s1Open && (
            <div className={styles.sheetAccordionBody}>
            <div className={styles.fieldGrid}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="tl-customer-name">
                  Customer Name (as on KYC) *
                </label>
                <input
                  id="tl-customer-name"
                  disabled={!isTlReview}
                  value={customerName}
                  onChange={(e) => {
                    setCustomerName(e.target.value);
                    markFieldEdited(e.target.value, data.customer_name);
                  }}
                  className={styles.input}
                />
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="tl-mobile-no">
                  Customer Mobile No. (For Verification Call)
                </label>
                <input
                  id="tl-mobile-no"
                  disabled={!isTlReview}
                  value={mobileNo}
                  onChange={(e) => {
                    setMobileNo(e.target.value);
                    markFieldEdited(e.target.value, data.mobile);
                  }}
                  placeholder="10-digit mobile number"
                  className={styles.input}
                  maxLength={20}
                />
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="tl-contact-person">
                  Contact Person
                </label>
                <input
                  id="tl-contact-person"
                  disabled={!isTlReview}
                  value={contactPerson}
                  onChange={(e) => {
                    setContactPerson(e.target.value);
                    markFieldEdited(e.target.value, data.contact_person);
                  }}
                  className={styles.input}
                />
              </div>

              <div className={`${styles.field} ${styles.fieldFull}`}>
                <label className={styles.label} htmlFor="tl-comm-address">
                  Communication Address (Compare with Aadhaar on Left) *
                </label>
                <textarea
                  id="tl-comm-address"
                  disabled={!isTlReview}
                  value={commAddress}
                  onChange={(e) => {
                    setCommAddress(e.target.value);
                    markFieldEdited(e.target.value, data.communication_address);
                  }}
                  className={styles.textarea}
                />
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="tl-pin">
                  PIN Code *
                </label>
                <input
                  id="tl-pin"
                  disabled={!isTlReview}
                  value={commPin}
                  onChange={(e) => {
                    setCommPin(e.target.value);
                    markFieldEdited(e.target.value, data.pin);
                  }}
                  className={styles.input}
                  maxLength={12}
                />
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="tl-addr-notes">
                  Address Check Remarks
                </label>
                <input
                  id="tl-addr-notes"
                  disabled={!isTlReview}
                  value={addressNotes}
                  onChange={(e) => setAddressNotes(e.target.value)}
                  placeholder="e.g. PIN corrected per Aadhaar"
                  className={styles.input}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowRegSection(!showRegSection)}
              className={styles.regToggle}
            >
              {showRegSection ? 'Hide Registration Address' : 'Check / Correct Registration Address'}
            </button>

            {showRegSection && (
              <div className={styles.fieldGrid} style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px dashed #e2e8f0' }}>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="tl-reg-name">
                    Registered Owner Name
                  </label>
                  <input
                    id="tl-reg-name"
                    disabled={!isTlReview}
                    value={regName}
                    onChange={(e) => {
                      setRegName(e.target.value);
                      markFieldEdited(e.target.value, data.registration_name);
                    }}
                    className={styles.input}
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="tl-reg-pin">
                    Registration PIN
                  </label>
                  <input
                    id="tl-reg-pin"
                    disabled={!isTlReview}
                    value={regPin}
                    onChange={(e) => {
                      setRegPin(e.target.value);
                      markFieldEdited(e.target.value, data.registration_pin);
                    }}
                    className={styles.input}
                  />
                </div>
                <div className={`${styles.field} ${styles.fieldFull}`}>
                  <label className={styles.label} htmlFor="tl-reg-addr">
                    Registration Address
                  </label>
                  <textarea
                    id="tl-reg-addr"
                    disabled={!isTlReview}
                    value={regAddress}
                    onChange={(e) => {
                      setRegAddress(e.target.value);
                      markFieldEdited(e.target.value, data.registration_address);
                    }}
                    className={styles.textarea}
                  />
                </div>
              </div>
            )}
            </div>
            )}
            </section>

            {/* 2. KYC Documents Counter-Check & Corrections */}
            <section className={styles.sheetAccordionSection}>
              <div className={styles.sheetAccordionHeader}>
                <button
                  type="button"
                  className={styles.sheetAccordionToggle}
                  aria-expanded={s2Open}
                  onClick={() => setS2Open((v) => !v)}
                >
                  <span className={styles.sheetChevron} aria-hidden="true">{s2Open ? '▾' : '▸'}</span>
                  <h2 className={styles.cardTitle}>2. Documents Counter-Check &amp; Corrections</h2>
                  {isStep2Done && (
                    <span className={`${styles.statusBadge} ${styles.badgeGreen}`} style={{ padding: '2px 8px', fontSize: '10.5px' }}>
                      ✓ Docs Ready
                    </span>
                  )}
                </button>
              </div>

            {s2Open && (
            <div className={styles.sheetAccordionBody}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {(
                [
                  {
                    kind: 'aadhaar' as const,
                    title: 'Aadhaar Card',
                    doc: aadhaarDoc,
                    status: aadhaarStatus,
                    setStatus: setAadhaarStatus,
                    replaceLabel: 'Replace Aadhaar document',
                    missingLabel: 'Upload Aadhaar',
                  },
                  {
                    kind: 'pan' as const,
                    title: 'PAN Card',
                    doc: panDoc,
                    status: panStatus,
                    setStatus: setPanStatus,
                    replaceLabel: 'Replace PAN document',
                    missingLabel: 'Upload PAN',
                  },
                ]
              ).map((item) => {
                const isChecked = item.status === 'right' || item.status === 'replaced';
                return (
                  <div
                    key={item.kind}
                    className={`${styles.kycCheckCard} ${
                      item.status === 'wrong'
                        ? styles.kycCheckCardWrong
                        : isChecked
                        ? styles.kycCheckCardVerified
                        : ''
                    }`}
                  >
                    <div className={styles.kycTop}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isChecked}
                        aria-label={`Verify ${item.title}`}
                        disabled={!isTlReview || !item.doc}
                        onClick={() => item.setStatus(isChecked ? null : 'right')}
                        className={styles.kycTickBtn}
                      >
                        <span
                          className={`${styles.kycTickBox} ${isChecked ? styles.kycTickBoxChecked : ''}`}
                          aria-hidden="true"
                        >
                          {isChecked && (
                            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                              <path
                                d="M2.25 6.25L4.75 8.75L9.75 3.5"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          )}
                        </span>
                        <span style={{ minWidth: 0 }}>
                          <span style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: '13.5px', color: 'var(--ink)' }}>{item.title}</strong>
                            {item.status === 'replaced' && (
                              <span className={`${styles.statusBadge} ${styles.badgeBlue}`} style={{ fontSize: '10.5px', padding: '1px 7px' }}>
                                Replaced
                              </span>
                            )}
                          </span>
                          <span
                            style={{
                              display: 'block',
                              fontSize: '12px',
                              color: item.doc ? '#047857' : '#b45309',
                              marginTop: '1px',
                            }}
                          >
                            {item.doc ? `${item.doc.filename} · v${item.doc.version}` : 'Missing scan'}
                          </span>
                        </span>
                      </button>

                      {isTlReview && (
                        <>
                          <input
                            ref={(el) => {
                              docReplaceRefs.current[item.kind] = el;
                            }}
                            type="file"
                            aria-label={item.replaceLabel}
                            accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg"
                            style={{ display: 'none' }}
                            onChange={(e) => {
                              void handleReplaceFile(item.kind, e.currentTarget.files?.[0]);
                              e.currentTarget.value = '';
                            }}
                          />
                          <button
                            type="button"
                            disabled={uploadingKind !== null}
                            onClick={() => docReplaceRefs.current[item.kind]?.click()}
                            className={styles.smallGhostBtn}
                          >
                            {uploadingKind === item.kind ? 'Uploading...' : item.doc ? 'Replace File' : item.missingLabel}
                          </button>
                        </>
                      )}
                    </div>

                    {uploadErr[item.kind] && (
                      <div style={{ fontSize: '12px', color: '#991b1b' }}>{uploadErr[item.kind]}</div>
                    )}
                  </div>
                );
              })}
            </div>
            </div>
            )}
            </section>

            {/* 3. Role 1 Verification Action + Roles 2-4 Post-Call Options & Stock Block Unlock */}
            <section className={styles.sheetAccordionSection}>
              <div className={styles.sheetAccordionHeader}>
                <button
                  type="button"
                  className={styles.sheetAccordionToggle}
                  aria-expanded={s3Open}
                  onClick={() => setS3Open((v) => !v)}
                >
                  <span className={styles.sheetChevron} aria-hidden="true">{s3Open ? '▾' : '▸'}</span>
                  <h2 className={styles.cardTitle}>3. Verify Details &amp; Post-Call Confirmation</h2>
                </button>
                <div className={styles.sheetAccordionRight}>
                  {isStep3Done ? (
                    <span className={`${styles.statusBadge} ${styles.badgeGreen}`} style={{ padding: '3px 10px', fontSize: '11px' }}>
                      ✓ Order Signed
                    </span>
                  ) : detailsVerified ? (
                    <span className={`${styles.statusBadge} ${styles.badgeGreen}`} style={{ padding: '3px 10px', fontSize: '11px' }}>
                      ✓ Details Verified
                    </span>
                  ) : null}
                </div>
              </div>

            {s3Open && (
            <div className={styles.sheetAccordionBody}>
            {isTlReview && !isTlSigned ? (
              <div className={styles.actionStack}>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="tl-summary">
                    Customer Call / Verification Notes
                  </label>
                  <input
                    id="tl-summary"
                    value={correctionSummary}
                    onChange={(e) => setCorrectionSummary(e.target.value)}
                    placeholder="e.g. Called customer; confirmed Aadhaar/PAN & communication address"
                    className={styles.input}
                  />
                </div>

                {hasWrongFlag && (
                  <div className={styles.bannerError}>
                    One or more items are marked <strong>Wrong</strong>. Either correct/replace them directly above or return this file to the Sales Officer.
                  </div>
                )}

                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={isPending || hasWrongFlag || !aadhaarDoc || !panDoc}
                    onClick={handleVerifyDetailsStep}
                    style={{
                      flex: 1,
                      minHeight: '40px',
                      padding: '9px 16px',
                      borderRadius: '8px',
                      border: detailsVerified ? '1.5px solid #16a34a' : '1px solid #15803d',
                      background: detailsVerified ? '#ecfdf5' : '#15803d',
                      color: detailsVerified ? '#15803d' : '#ffffff',
                      fontSize: '13.5px',
                      fontWeight: 700,
                      cursor: isPending || hasWrongFlag || !aadhaarDoc || !panDoc ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {isPending ? 'Saving...' : detailsVerified ? 'Verified (Re-Save)' : 'Verify'}
                  </button>

                  <button
                    type="button"
                    disabled={isPending}
                    onClick={openCorrectionBoxWithDefaults}
                    aria-expanded={showReturnModal}
                    style={{
                      width: 'auto',
                      minWidth: '140px',
                      minHeight: '40px',
                      padding: '9px 16px',
                      borderRadius: '8px',
                      border: '1px solid #dc2626',
                      background: showReturnModal ? '#dc2626' : '#fef2f2',
                      color: showReturnModal ? '#ffffff' : '#b91c1c',
                      fontSize: '13.5px',
                      fontWeight: 700,
                      cursor: isPending ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {showReturnModal ? 'Close Correction' : 'Correction'}
                  </button>
                </div>

                {showReturnModal && (
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: '8px',
                      border: '1px solid #fecaca',
                      background: '#fff5f5',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      {[
                        'Address / Customer Details Wrong',
                        'Aadhaar Document Wrong / Unclear',
                        'PAN Document Wrong / Unclear',
                      ].map((item) => {
                        const checked = wrongCheckboxes.includes(item);
                        return (
                          <button
                            key={item}
                            type="button"
                            onClick={() =>
                              setWrongCheckboxes((prev) =>
                                checked ? prev.filter((x) => x !== item) : [...prev, item],
                              )
                            }
                            style={{
                              width: 'auto',
                              minHeight: '28px',
                              padding: '3px 10px',
                              borderRadius: '999px',
                              fontSize: '11.5px',
                              fontWeight: 650,
                              cursor: 'pointer',
                              border: checked ? '1px solid #dc2626' : '1px solid #fca5a5',
                              background: checked ? '#dc2626' : '#ffffff',
                              color: checked ? '#ffffff' : '#991b1b',
                            }}
                          >
                            {item}
                          </button>
                        );
                      })}
                    </div>

                    <textarea
                      id="tl-correction-comment"
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                      placeholder="Write correction note for Sales Officer (e.g. PIN mismatch or unclear Aadhaar scan)..."
                      className={styles.textarea}
                      style={{ background: '#ffffff' }}
                      rows={3}
                    />

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                      <button
                        type="button"
                        onClick={() => setShowReturnModal(false)}
                        className={styles.smallGhostBtn}
                        style={{ minHeight: '34px', padding: '5px 12px' }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isPending || (!returnReason.trim() && wrongCheckboxes.length === 0)}
                        onClick={handleConfirmReturn}
                        style={{
                          width: 'auto',
                          minHeight: '34px',
                          padding: '6px 14px',
                          borderRadius: '7px',
                          border: '1px solid #b91c1c',
                          background: isPending || (!returnReason.trim() && wrongCheckboxes.length === 0) ? '#fca5a5' : '#b91c1c',
                          color: '#ffffff',
                          fontSize: '12.5px',
                          fontWeight: 700,
                          cursor: isPending || (!returnReason.trim() && wrongCheckboxes.length === 0) ? 'not-allowed' : 'pointer',
                        }}
                      >
                        {isPending ? 'Sending back...' : 'Send Back to SO'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Roles 2-4: Unlocked once TL clicks Verify */}
                <div
                  className={styles.sheetSubBlock}
                  style={{ opacity: detailsVerified ? 1 : 0.68 }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '13.5px', color: '#0f172a' }}>
                      Post-Verification Call Options &amp; Stock Block Unlock
                    </strong>
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 700,
                        color: detailsVerified ? '#047857' : '#92400e',
                        background: detailsVerified ? '#ecfdf5' : '#fffbeb',
                        padding: '2px 8px',
                        borderRadius: '999px',
                        border: detailsVerified ? '1px solid #a7f3d0' : '1px solid #fde68a',
                      }}
                    >
                      {detailsVerified ? 'Unlocked' : 'Verify details above to unlock'}
                    </span>
                  </div>

                  <div className={styles.fieldGrid} style={{ alignItems: 'start' }}>
                    {/* Option 1: Likely Delivery Date (Calendar Date Picker) */}
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="tl-delivery-date">
                        Likely Delivery Date
                      </label>
                      <DatePickerPopover
                        id="tl-delivery-date"
                        label="Likely Delivery Date"
                        value={confirmedDeliveryDate}
                        onChange={setConfirmedDeliveryDate}
                        disabled={!detailsVerified || isPending}
                        placeholder="Pick confirmed delivery date"
                      />
                      {data.likely_delivery_date && (
                        <span style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                          SO Estimate: {data.likely_delivery_date}
                        </span>
                      )}
                    </div>

                    {/* Option 2: Special Request (Optional Yes / No) */}
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="tl-special-request">
                        Special Request
                      </label>
                      <InHouseSelect
                        id="tl-special-request"
                        name="tl_special_request"
                        label="Special Request"
                        compact
                        size="sm"
                        disabled={!detailsVerified || isPending}
                        value={specialRequest ? 'yes' : 'no'}
                        onChange={(val) => setSpecialRequest(val === 'yes')}
                        options={[
                          { value: 'no', label: 'No — Standard' },
                          { value: 'yes', label: 'Yes — Priority Request' },
                        ]}
                      />
                    </div>

                    {specialRequest && (
                      <div className={`${styles.field} ${styles.fieldFull}`}>
                        <label className={styles.label} htmlFor="tl-special-notes">
                          Special Request Note
                        </label>
                        <input
                          id="tl-special-notes"
                          disabled={!detailsVerified || isPending}
                          value={specialRequestNotes}
                          onChange={(e) => setSpecialRequestNotes(e.target.value)}
                          placeholder="e.g. Morning delivery slot / VIP handover"
                          className={styles.input}
                        />
                      </div>
                    )}
                  </div>

                  {/* Option 3: Second Vehicle Choice (Strict Model -> Suffix & Colour Cascade) */}
                  <div
                    style={{
                      paddingTop: '10px',
                      borderTop: '1px dashed #e2e8f0',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                      <span style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                        2nd Vehicle Choice <span style={{ fontWeight: 500, color: '#64748b' }}>(Optional)</span>
                      </span>
                      {(secondModel || secondSuffix || secondColour) && detailsVerified && !isPending && (
                        <button
                          type="button"
                          onClick={() => {
                            setSecondModel('');
                            setSecondSuffix('');
                            setSecondColour('');
                          }}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: '#64748b',
                            fontSize: '11.5px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            padding: '2px 6px',
                          }}
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    <div className={styles.field}>
                      <label className={styles.label}>Model</label>
                      <SearchSelect
                        name="tl_second_choice_model"
                        label="2nd Choice Model"
                        value={secondModel}
                        disabled={!detailsVerified || isPending}
                        placeholder={detailsVerified ? 'Search model (optional)' : 'Verify customer details first'}
                        onChange={(v) => {
                          setSecondModel(v);
                          const validSuffixes = v ? modelSuffixes[v] || [] : [];
                          const validColours = v ? modelColours[v] || [] : [];
                          if (!validSuffixes.includes(secondSuffix)) setSecondSuffix('');
                          if (!validColours.includes(secondColour)) setSecondColour('');
                        }}
                        options={toyotaModels.map((m) => ({ value: m, label: m }))}
                      />
                    </div>

                    <div className={styles.fieldGrid}>
                      <div className={styles.field}>
                        <label className={styles.label}>Suffix</label>
                        <SearchSelect
                          name="tl_second_choice_suffix"
                          label="2nd Choice Suffix"
                          value={secondSuffix}
                          disabled={!detailsVerified || isPending || !secondModel}
                          placeholder={secondModel ? 'Search suffix' : 'Select model first'}
                          onChange={setSecondSuffix}
                          options={(secondModel ? modelSuffixes[secondModel] || [] : []).map((s) => ({
                            value: s,
                            label: s,
                          }))}
                        />
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>Colour</label>
                        <SearchSelect
                          name="tl_second_choice_colour"
                          label="2nd Choice Colour"
                          value={secondColour}
                          disabled={!detailsVerified || isPending || !secondModel}
                          placeholder={secondModel ? 'Search colour' : 'Select model first'}
                          onChange={setSecondColour}
                          options={(secondModel ? modelColours[secondModel] || [] : []).map((c) => ({
                            value: c,
                            label: c,
                          }))}
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isPending || !detailsVerified || hasWrongFlag}
                    onClick={handleApproveUnlockBlock}
                    className={styles.primaryApproveBtn}
                  >
                    {isPending ? 'Signing Order...' : 'Verify & Sign Order (Order Completed) →'}
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ fontSize: '13px', color: 'var(--muted)', lineHeight: 1.5 }}>
                {isTlSigned ? (
                  <>
                    <strong style={{ color: '#047857' }}>Verified &amp; Signed by TL · Order Completed</strong>
                    {sub?.tl_approved_at
                      ? ` on ${new Date(sub.tl_approved_at).toLocaleString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}`
                      : ''}
                    {sub?.tl_approver_name ? ` (${sub.tl_approver_name})` : ''}.
                    <div className={styles.summaryChips}>
                      <span className={`${styles.statusBadge} ${styles.badgeGreen}`} style={{ fontSize: '11px', padding: '3px 9px' }}>
                        Delivery: {sub?.tl_confirmed_delivery_date || confirmedDeliveryDate || data.likely_delivery_date || 'SO Estimate'}
                      </span>
                      <span className={`${styles.statusBadge} ${(sub?.tl_special_request ?? specialRequest) ? styles.badgeBlue : styles.badgeGreen}`} style={{ fontSize: '11px', padding: '3px 9px' }}>
                        Special Req: {(sub?.tl_special_request ?? specialRequest) ? 'Yes' : 'No'}
                      </span>
                      {(sub?.tl_second_choice_model || secondModel || sub?.tl_second_choice_suffix || secondSuffix || sub?.tl_second_choice_colour || secondColour) && (
                        <span className={`${styles.statusBadge} ${styles.badgeBlue}`} style={{ fontSize: '11px', padding: '3px 9px' }}>
                          2nd Choice: {[sub?.tl_second_choice_model || secondModel, sub?.tl_second_choice_suffix || secondSuffix, sub?.tl_second_choice_colour || secondColour].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </div>
                  </>
                ) : (
                  <p style={{ margin: 0 }}>
                    File is in <strong>{booking.state.toUpperCase()}</strong> stage. Verification opens once the Sales Officer submits to TL.
                  </p>
                )}
              </div>
            )}
            </div>
            )}
            </section>

            {/* 4. Vehicle Blocking by TL <-> Stock Blocking Application Bridge */}
            <section className={styles.sheetAccordionSection}>
              <div className={styles.sheetAccordionHeader}>
                <button
                  type="button"
                  className={styles.sheetAccordionToggle}
                  aria-expanded={s4Open}
                  onClick={() => setS4Open((v) => !v)}
                >
                  <span className={styles.sheetChevron} aria-hidden="true">{s4Open ? '▾' : '▸'}</span>
                  <h2 className={styles.cardTitle}>4. Vehicle Blocking</h2>
                  {!effectiveVin && blockingPriority.isUrgentMonth && (
                    <span
                      className={`${styles.statusBadge} ${blockingPriority.tier === 'overdue' ? styles.badgeRed : styles.badgeAmber}`}
                      style={{ padding: '2px 8px', fontSize: '11px' }}
                    >
                      {blockingPriority.label}
                    </span>
                  )}
                </button>
                <div className={styles.sheetAccordionRight}>
                {isStep4Done ? (
                  <span className={`${styles.statusBadge} ${styles.badgeGreen}`} style={{ padding: '3px 10px', fontSize: '11px' }}>
                    ✓ VIN Blocked: {effectiveVin}
                  </span>
                ) : blockTriggerRef ? (
                  <span className={`${styles.statusBadge} ${styles.badgeBlue}`} style={{ padding: '3px 10px', fontSize: '11px' }}>
                    Triggered · {blockTriggerRef}
                  </span>
                ) : isTlSigned ? (
                  <span className={`${styles.statusBadge} ${styles.badgeAmber}`} style={{ padding: '3px 10px', fontSize: '11px' }}>
                    Ready to Block
                  </span>
                ) : (
                  <span className={`${styles.statusBadge}`} style={{ padding: '3px 10px', fontSize: '11px', background: '#f1f5f9', color: '#64748b' }}>
                    Locked until TL Signs
                  </span>
                )}
                </div>
              </div>

              {s4Open && (
              <div className={styles.sheetAccordionBody}>
              {!isTlSigned ? (
                <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>
                  Sign order above to unlock Stock Blocking.
                </p>
              ) : (
                <div className={styles.actionStack}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      flexWrap: 'wrap',
                      padding: '10px 12px',
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      borderRadius: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                      <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#64748b' }}>
                        Current Vehicle · Order {data.booking_number || booking.id.slice(0, 8)}
                      </span>
                      <strong style={{ fontSize: '13.5px', color: '#0f172a' }}>
                        {[data.model, data.suffix_1, data.colour_1].filter(Boolean).join(' · ') || 'No vehicle selected'}
                      </strong>
                    </div>

                    {!effectiveVin && (
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={handleTriggerStockBlock}
                        style={{
                          height: '36px',
                          padding: '0 14px',
                          borderRadius: '7px',
                          border: '1px solid #1d4ed8',
                          background: blockTriggerRef ? '#ffffff' : '#1d4ed8',
                          color: blockTriggerRef ? '#1d4ed8' : '#ffffff',
                          fontSize: '12.5px',
                          fontWeight: 700,
                          cursor: isPending ? 'not-allowed' : 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {isPending
                          ? 'Dispatching...'
                          : blockTriggerRef
                          ? 'Re-Dispatch →'
                          : 'Block Vehicle →'}
                      </button>
                    )}
                  </div>

                  {effectiveVin ? (
                    <div className={styles.bannerSuccess}>
                      Vehicle Blocked &amp; Synced from Stock Blocking: <strong>{effectiveVin}</strong>
                      {sub?.engine_no ? ` · Engine ${sub.engine_no}` : ''}
                      {sub?.stock_block_ref ? ` · Ref ${sub.stock_block_ref}` : ''}
                    </div>
                  ) : (
                    <div style={{ marginTop: '4px', paddingTop: '12px', borderTop: '1px dashed #cbd5e1' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '8px', flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: '12.5px', color: '#0f172a' }}>
                          Stock Blocking App Return (Sync Blocked VIN)
                        </strong>
                        <button
                          type="button"
                          onClick={() => {
                            const tag = String(Math.floor(1000 + Math.random() * 8999));
                            setVinInput(`MBJTLBLK2026${tag}`);
                            setEngineInput(`M20A-TL${tag}`);
                            setBlockRefInput(blockTriggerRef || `SB-BLK-${tag}`);
                          }}
                          className={styles.smallGhostBtn}
                        >
                          Simulate Stock Block VIN
                        </button>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr 1fr', gap: '8px', marginBottom: '10px' }}>
                        <input
                          value={vinInput}
                          onChange={(e) => setVinInput(e.target.value.toUpperCase())}
                          placeholder="Blocked VIN / Chassis *"
                          aria-label="Blocked VIN Chassis"
                          className={styles.input}
                          style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontWeight: 650 }}
                        />
                        <input
                          value={engineInput}
                          onChange={(e) => setEngineInput(e.target.value.toUpperCase())}
                          placeholder="Engine No (Optional)"
                          aria-label="Blocked Engine No"
                          className={styles.input}
                        />
                        <input
                          value={blockRefInput}
                          onChange={(e) => setBlockRefInput(e.target.value.toUpperCase())}
                          placeholder="Block Ref (Optional)"
                          aria-label="Stock Block Reference"
                          className={styles.input}
                        />
                      </div>

                      <button
                        type="button"
                        disabled={isPending || !vinInput.trim()}
                        onClick={handleSyncStockBlockReturn}
                        className={styles.saveBtn}
                      >
                        {isPending ? 'Syncing VIN...' : 'Apply Blocked VIN from Stock Blocking ←'}
                      </button>
                    </div>
                  )}
                </div>
              )}
              </div>
              )}
            </section>

            {/* 5. Registration Review (Full Details + Editable) & Send to SM */}
            {showRegReviewSection && (
              <section
                id="reg-verify"
                className={styles.sheetAccordionSection}
                style={{
                  borderColor: regTlVerified ? '#86efac' : regSentToTl ? '#5eead4' : undefined,
                  background: regTlVerified ? '#f0fdf4' : undefined,
                }}
              >
                <div className={styles.sheetAccordionHeader} style={{ background: 'transparent' }}>
                  <button
                    type="button"
                    className={styles.sheetAccordionToggle}
                    aria-expanded={s5Open}
                    onClick={() => setS5Open((v) => !v)}
                  >
                    <span className={styles.sheetChevron} aria-hidden="true">{s5Open ? '▾' : '▸'}</span>
                    <h2 className={styles.cardTitle}>5. Registration Review &amp; Send to SM</h2>
                  </button>
                  <div className={styles.sheetAccordionRight}>
                  {isStep5Done ? (
                    <span className={`${styles.statusBadge} ${styles.badgeGreen}`} style={{ padding: '3px 10px', fontSize: '11px' }}>
                      ✓ Sent to SM
                    </span>
                  ) : regTlVerified ? (
                    <span className={`${styles.statusBadge} ${styles.badgeGreen}`} style={{ padding: '3px 10px', fontSize: '11px' }}>
                      ✓ Verified by TL · Send to SM Unlocked
                    </span>
                  ) : regSentToTl ? (
                    <span className={`${styles.statusBadge} ${styles.badgeAmber}`} style={{ padding: '3px 10px', fontSize: '11px' }}>
                      SO Submitted · Verify Required
                    </span>
                  ) : (
                    <span className={`${styles.statusBadge}`} style={{ padding: '3px 10px', fontSize: '11px', background: '#f1f5f9', color: '#64748b' }}>
                      Awaiting SO Registration
                    </span>
                  )}
                  </div>
                </div>

                {s5Open && (
                <div className={styles.sheetAccordionBody}>
                {(regSentToTl || sub?.registration_stage1_saved_at) ? (
                  <div className={styles.actionStack}>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                        gap: '8px 12px',
                        padding: '10px 12px',
                        borderRadius: '8px',
                        border: '1px solid #e2e8f0',
                        background: '#ffffff',
                        fontSize: '12px',
                      }}
                    >
                      <div>
                        <span style={{ color: '#64748b', display: 'block', fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase' }}>
                          Registered Name &amp; RTO
                        </span>
                        <strong style={{ color: '#0f172a' }}>{defaultStage1.customer_name || '—'}</strong>
                        <div style={{ color: '#475569' }}>RTO: {defaultStage1.rto_name || '—'}</div>
                      </div>
                      <div>
                        <span style={{ color: '#64748b', display: 'block', fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase' }}>
                          PAN / Mobile / Email
                        </span>
                        <strong style={{ color: '#0f172a', fontFamily: 'monospace' }}>{defaultStage1.pan_no || '—'}</strong>
                        <div style={{ color: '#475569' }}>{defaultStage1.mobile_aadhaar || '—'} · {defaultStage1.email || '—'}</div>
                      </div>
                      <div>
                        <span style={{ color: '#64748b', display: 'block', fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase' }}>
                          Delivery &amp; Insurance
                        </span>
                        <strong style={{ color: '#0f172a' }}>
                          {defaultStage1.delivery_date || '—'} {defaultStage1.delivery_time || ''}
                        </strong>
                        <div style={{ color: '#475569' }}>
                          {defaultStage1.insurance_provider === 'nippon' ? 'Nippon' : 'Direct'} · {defaultStage1.insurance_usage === 'taxi' ? 'Taxi' : 'Private'}
                        </div>
                      </div>
                      <div>
                        <span style={{ color: '#64748b', display: 'block', fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase' }}>
                          Permanent Address
                        </span>
                        <span style={{ color: '#0f172a' }}>
                          {defaultStage1.permanent_address || '—'} {defaultStage1.permanent_pin ? `(${defaultStage1.permanent_pin})` : ''}
                        </span>
                      </div>
                      <div>
                        <span style={{ color: '#64748b', display: 'block', fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase' }}>
                          Finance &amp; Nominee
                        </span>
                        <span style={{ color: '#0f172a' }}>
                          {defaultStage1.finance_source === 'dlr_dsa' ? 'Dlr / DSA' : 'Customer'} · {defaultStage1.hypothecation || '—'}
                        </span>
                        <div style={{ color: '#475569' }}>
                          Nominee: {defaultStage1.nominee_name || '—'} ({defaultStage1.nominee_relation || '—'})
                        </div>
                      </div>
                      <div>
                        <span style={{ color: '#64748b', display: 'block', fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase' }}>
                          Stage 2 Ledger Totals
                        </span>
                        <strong style={{ color: '#0f172a' }}>
                          Total (A): ₹{Math.round(defaultStage2.total_a || 0).toLocaleString('en-IN')}
                        </strong>
                        <div style={{ color: '#475569' }}>
                          Ex-Sh: ₹{Math.round(defaultStage2.ex_showroom || 0).toLocaleString('en-IN')} · Disc: ₹{Math.round(defaultStage2.discounts_e || 0).toLocaleString('en-IN')}
                        </div>
                        <div style={{ marginTop: 4 }}>
                          <DiscountItemsSummary
                            items={defaultStage2.discount_items}
                            fallbackTotal={defaultStage2.discounts_e}
                          />
                        </div>
                      </div>
                    </div>

                    <RegistrationFlowModal
                      key={`tl-reg-${booking.id}-${booking.revision}`}
                      bookingId={booking.id}
                      revision={booking.revision}
                      orderNumber={data.booking_number || booking.id.slice(0, 8)}
                      customerLabel={customerName || 'Customer'}
                      canOpen
                      canEdit={['sm_review', 'allocated', 'bo_review'].includes(booking.state)}
                      isTlView
                      unlocked={regUnlockedForEdit}
                      unlockReason="Awaiting verified post-advance payment or DO before Registration opens."
                      stage1SavedAt={sub?.registration_stage1_saved_at}
                      stage2SavedAt={sub?.registration_stage2_saved_at}
                      editedBySmName={sub?.registration_edited_by_sm_name}
                      sentToTlAt={sub?.registration_sent_to_tl_at}
                      tlVerifiedAt={regTlVerified ? (sub?.registration_tl_verified_at || new Date().toISOString()) : null}
                      tlVerifierName={sub?.registration_tl_verifier_name}
                      tlComments={regTlComments}
                      sentToSmAt={regSentToSm ? (sub?.registration_sent_to_sm_at || new Date().toISOString()) : null}
                      defaultStage1={defaultStage1}
                      defaultStage2={defaultStage2}
                      aadhaarDoc={aadhaarDoc ? { id: aadhaarDoc.id, filename: aadhaarDoc.filename, version: aadhaarDoc.version } : null}
                      panDoc={panDoc ? { id: panDoc.id, filename: panDoc.filename, version: panDoc.version } : null}
                      customerPhotoDoc={customerPhotoDoc ? { id: customerPhotoDoc.id, filename: customerPhotoDoc.filename, version: customerPhotoDoc.version } : null}
                      dlDoc={dlDoc ? { id: dlDoc.id, filename: dlDoc.filename, version: dlDoc.version } : null}
                      verifiedPayments={verifiedRegPayments}
                      accessoriesBillB={0}
                      discountMatrices={discountMatrices}
                      asRole={asParam || 'tl'}
                      onOpenChange={setRegModalOpen}
                    />

                    {!regSentToSm && missingRegApprovalFields.length > 0 && (
                      <div
                        style={{
                          padding: '9px 12px',
                          borderRadius: '7px',
                          background: '#fffbeb',
                          border: '1px solid #fde68a',
                          color: '#92400e',
                          fontSize: '12px',
                          lineHeight: 1.45,
                        }}
                      >
                        <strong>All fields required before TL Approval:</strong>{' '}
                        {missingRegApprovalFields.join(', ')}
                      </div>
                    )}

                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="tl-reg-comment">
                        TL Registration Comment (Optional — visible to Sales Manager)
                      </label>
                      <textarea
                        id="tl-reg-comment"
                        rows={2}
                        disabled={regSentToSm || isPending}
                        value={regTlComments}
                        onChange={(e) => setRegTlComments(e.target.value)}
                        placeholder="Optional verification notes on RTO, address, nominee, TCS, or discount request..."
                        className={styles.textarea}
                      />
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      {!regSentToSm && (
                        <button
                          type="button"
                          disabled={isPending || !regSentToTl || missingRegApprovalFields.length > 0}
                          onClick={handleVerifyRegistrationTL}
                          className={regTlVerified ? styles.smallGhostBtn : styles.saveBtn}
                          style={regTlVerified ? undefined : { background: '#0f766e', borderColor: '#0f766e', color: '#ffffff' }}
                        >
                          {isPending ? 'Saving...' : regTlVerified ? 'Update Verification & Comment' : 'Verify Registration ✓'}
                        </button>
                      )}

                      {regTlVerified && !regSentToSm && (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={handleSendRegistrationToSM}
                          className={styles.saveBtn}
                          style={{ background: '#15803d', borderColor: '#15803d', color: '#ffffff' }}
                        >
                          {isPending ? 'Sending to SM...' : 'Send to SM →'}
                        </button>
                      )}
                    </div>

                    {regSentToSm && (
                      <div className={styles.bannerSuccess}>
                        Verified Registration forwarded to Sales Manager
                        {sub?.registration_sent_to_sm_by_name ? ` by ${sub.registration_sent_to_sm_by_name}` : ''}.
                      </div>
                    )}
                  </div>
                ) : (
                  <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>
                    Awaiting Sales Officer registration submission.
                  </p>
                )}
                </div>
                )}
              </section>
            )}
          </div>
        </div>
      </div>

      </FrozenPortalShell>
    </div>
  );
}
