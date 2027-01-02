import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BookingDocuments } from '@/components/bookings/documents';
import { ActionForm } from '@/components/action-form';
import { DeliveryScheduleModalButton } from '@/components/bookings/delivery-schedule-modal';
import { formatShortDeliveryDate, normalizeDeliveryYmd } from '@/modules/bookings/delivery-schedule';
import { recordIntimation, handoverToBO, returnToSO, recordBOPdi, recordBOVahanAndStatutory, dispatchBODepartment } from '@/modules/bookings/actions';
import { recordInsurancePolicy } from '@/modules/insurance/actions';
import {
  recordVehicleInvoice,
  recordFastagIssuance,
  acknowledgeFastagHandover,
  recordRoadTaxPayment,
  completeAccountsClearance,
} from '@/modules/accounts/actions';
import {
  recordAccessoriesWork,
  recordAccessoriesBill,
  signAccessoriesMargin,
  submitAccessoriesToBO,
  forwardAccessoriesToAccounts,
  recordRTORegistration,
} from '@/modules/accessories/actions';
import {
  recordFinancialClosure,
  issueGatePass,
  recordVehicleDelivery,
  returnFileToAccounts,
  recordFinalArchive,
} from '@/modules/delivery/actions';
import { requiredBookingFields } from '@/modules/bookings/documents';
import { EXTRA_KYC_KIND_SET, kycKindLabel } from '@/modules/bookings/kyc';
import { requireSales, bookingSuggestions } from '@/modules/bookings/session';
import { fetchBranchDiscountCatalog } from '@/modules/bookings/discount-catalog.server';
import { bookingData } from '@/modules/bookings/fields';
import { uuid } from '@/lib/errors';
import { DraftEditor, DealDiscountEditor } from '@/components/bookings/draft-editor';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { Icon } from '@/components/workspace/icon';
import { ObfDocumentSheet, ObfPreviewModal } from '@/components/bookings/obf-preview-modal';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { RegistrationTypePill } from '@/components/workspace/registration-type-pill';
import { FrozenFileBanner } from '@/components/workspace/frozen-file-banner';
import { CustomerFileLedgerModal } from '@/components/ledger/customer-file-ledger';
import { scopeLedgerProps, type LedgerViewerRole } from '@/components/ledger/ledger-types';
import { Form20EditorModal } from '@/components/back-office/form20-editor-modal';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { ExtraFormsDataMap } from '@/modules/back-office/extra-forms';
import { VersionHistoryModal } from '@/components/bookings/version-history-modal';
import { AdvancePaymentSection } from '@/components/bookings/advance-payment-section';
import { SendToTLConfirm } from '@/components/bookings/send-to-tl-confirm';
import { BookingSummaryCard } from '@/components/bookings/booking-summary-card';
import { ChangeVehicleModal } from '@/components/bookings/change-vehicle-modal';
import { HierarchicalPaymentTracker } from '@/components/bookings/hierarchical-payment-tracker';
import { RegistrationFlowModal } from '@/components/bookings/registration-flow-modal';
import { buildDefaultStage1, buildDefaultStage2, type RegistrationStage1Data, type RegistrationStage2Data } from '@/modules/bookings/registration';
import {
  FulfilmentTabs,
  type FulfilmentTabId,
  type OverviewSummaryCard,
  type TabDefinition,
} from '@/components/bookings/fulfilment-tabs';
import styles from '@/components/bookings/booking.module.css';
import dossier from '@/components/bookings/dossier.module.css';

interface AccessoryItem {
  name: string;
  part_no?: string;
  qty?: number;
  fitted?: boolean;
  remarks?: string;
}

export async function generateMetadata({ searchParams }: { searchParams?: Promise<{ as?: string }> }): Promise<Metadata> {
  const query = searchParams ? await searchParams : {};
  if (query.as) {
    return { title: query.as.toUpperCase() };
  }
  try {
    const session = await requireSales();
    const role = session.memberships[0]?.role || 'SO';
    return { title: role };
  } catch {
    return { title: 'SO' };
  }
}

export default async function Booking({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ as?: string; tab?: string; open?: string; stage?: string }>;
}) {
  const { id } = await params;
  const query = searchParams ? await searchParams : {};
  const asParam = query.as || '';
  const session = await requireSales(asParam);
  if (!uuid.test(id)) notFound();

  const [
    result,
    history,
    docs,
    submission,
    prepResult,
    insuranceResult,
    accountsResult,
    accessoriesResult,
    deliveryResult,
    payResult,
    returnAuditResult,
    vehicleChangesResult,
  ] = await Promise.all([
    session.client
      .from('bookings')
      .select('id,state,customer_id,data,branch_id,team_id,so_id,so_name,revision,updated_at,deleted_at,cashier_sent_at,cashier_returned_at,cashier_return_reason,branches(name),teams(name)')
      .eq('id', id)
      .maybeSingle(),
    session.client
      .from('booking_versions')
      .select('revision,actor_name,recorded_at,document_ids')
      .eq('booking_id', id)
      .order('revision', { ascending: false })
      .limit(20),
    session.client
      .from('booking_documents')
      .select('*')
      .eq('booking_id', id)
      .order('version', { ascending: false }),
    session.client.from('sales_submissions').select('*').eq('booking_id', id).maybeSingle(),
    session.client.from('bo_preparations').select('*').eq('booking_id', id).maybeSingle(),
    session.client.from('insurance_policies').select('*').eq('booking_id', id).maybeSingle(),
    session.client.from('accounts_records').select('*').eq('booking_id', id).maybeSingle(),
    session.client.from('accessories_records').select('*').eq('booking_id', id).maybeSingle(),
    session.client.from('delivery_records').select('*').eq('booking_id', id).maybeSingle(),
    session.client.from('booking_payments').select('*').eq('booking_id', id).order('created_at', { ascending: true }),
    session.client
      .from('audit_events')
      .select('reason,occurred_at')
      .eq('target_id', id)
      .eq('action', 'booking.returned_by_tl')
      .order('occurred_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    session.client
      .from('vehicle_change_requests')
      .select('*')
      .eq('booking_id', id)
      .order('created_at', { ascending: false })
      .limit(5),
  ]);

  if (result.error) throw new Error('Booking file unavailable');
  if (!result.data || result.data.deleted_at) notFound();
  if (history.error) throw new Error('Booking history unavailable');
  if (docs.error || submission.error) throw new Error('File documents unavailable');

  const b = result.data;
  const own = session.memberships.find(
    m => m.role === 'SO' && m.branch_id === b.branch_id && m.team_id === b.team_id && b.so_id === session.user.id,
  );
  const data = bookingData(b.data);
  const prep = prepResult.data;
  const insurancePolicy = insuranceResult.data;
  const accountsRecord = accountsResult.data;
  const accessoriesRecord = accessoriesResult.data;
  const deliveryRecord = deliveryResult.data;

  const ownerSubject = {
    name: data.registration_name?.trim() ? data.registration_name : data.customer_name || '',
    address: data.registration_address?.trim() ? data.registration_address : data.communication_address || '',
    pin: data.registration_pin?.trim() ? data.registration_pin : data.pin || '',
  };
  const ownerSnapshotMatches = (doc: NonNullable<typeof docs.data>[number] | null) => {
    if (!doc || !doc.owner_snapshot || typeof doc.owner_snapshot !== 'object') return false;
    const snap = doc.owner_snapshot as { name?: string; address?: string; pin?: string };
    return (
      (snap.name || '') === ownerSubject.name &&
      (snap.address || '') === ownerSubject.address &&
      (snap.pin || '') === ownerSubject.pin
    );
  };

  const aadhaarDoc = docs.data?.find(d => d.kind === 'aadhaar' && d.status === 'ready') ?? null;
  const panDoc = docs.data?.find(d => d.kind === 'pan' && d.status === 'ready') ?? null;
  const extraKycDocs = Array.from(
    (docs.data || [])
      .filter(d => d.status === 'ready' && EXTRA_KYC_KIND_SET.has(d.kind))
      .reduce((acc, doc) => {
        if (!acc.has(doc.kind)) acc.set(doc.kind, doc);
        return acc;
      }, new Map<string, NonNullable<typeof docs.data>[number]>())
      .values(),
  );
  const customerPhotoDoc = docs.data?.find(d => d.kind === 'customer_photo' && d.status === 'ready') ?? null;
  const dlDoc = docs.data?.find(d => d.kind === 'driving_licence' && d.status === 'ready') ?? null;
  const validDraftAadhaar = b.state === 'draft' ? ownerSnapshotMatches(aadhaarDoc) : Boolean(aadhaarDoc);
  const validDraftPan = b.state === 'draft' ? ownerSnapshotMatches(panDoc) : Boolean(panDoc);
  const vahanAckDoc = docs.data?.find(d => d.kind === 'vahan_ack' && d.status === 'ready');
  const form20Doc = docs.data?.find(d => d.kind === 'form20' && d.status === 'ready');
  const disclaimerDoc = docs.data?.find(d => d.kind === 'disclaimer' && d.status === 'ready');
  const policyDoc = docs.data?.find(d => d.kind === 'insurance_policy' && d.status === 'ready');
  const invoiceDoc = docs.data?.find(d => d.kind === 'vehicle_invoice' && d.status === 'ready');
  const roadTaxDoc = docs.data?.find(d => d.kind === 'road_tax_receipt' && d.status === 'ready');
  const accessoriesBillDoc = docs.data?.find(d => d.kind === 'accessories_bill' && d.status === 'ready');
  const rtoRcDoc = docs.data?.find(d => d.kind === 'rto_rc_copy' && d.status === 'ready');
  const tempCertDoc = docs.data?.find(d => d.kind === 'temp_registration_certificate' && d.status === 'ready');
  const gatePassDoc = docs.data?.find(d => d.kind === 'gate_pass' && d.status === 'ready');
  const deliveryDoc = docs.data?.find(d => d.kind === 'delivery_acknowledgment' && d.status === 'ready');

  const payments = payResult.data || [];
  const vehicleChanges = vehicleChangesResult.data || [];
  const pendingVehicleChange = vehicleChanges.find(v => v.status === 'pending') || null;
  const latestVehicleChange = vehicleChanges[0] || null;
  const advancePayment = payments.find(p => p.payment_type === 'booking_advance') || null;
  const loanPayments = payments.filter(p => p.payment_type === 'loan_disbursement');
  const verifiedLoanPayments = loanPayments.filter(
    p => p.status === 'verified' && Boolean(p.receipt_document_id),
  );
  const chunkPayments = payments.filter(p => p.payment_type === 'balance_payment' || p.payment_type === 'margin_money');
  const postAdvancePayments = [...verifiedLoanPayments, ...chunkPayments];
  const hasVerifiedPostAdvance = postAdvancePayments.some(
    p => p.status === 'verified' && Boolean(p.receipt_document_id),
  );
  const latestReturn =
    returnAuditResult.data ||
    (b.state === 'draft' &&
    submission.data &&
    !submission.data.tl_approved_at &&
    !submission.data.tl_checked_at &&
    submission.data.tl_correction_summary
      ? {
          reason: submission.data.tl_correction_summary,
          occurred_at: b.updated_at || submission.data.sent_at,
        }
      : null);

  const isTL = asParam === 'tl' || session.memberships.some(m => m.role === 'TL');
  const isSM = asParam === 'sm' || session.memberships.some(m => m.role === 'SM');
  const isBO = asParam === 'bo' || session.memberships.some(m => m.role === 'BO');
  const isInsurance = asParam === 'ins' || asParam === 'insurance' || session.memberships.some(m => m.role === 'Insurance');
  const isAccounts = asParam === 'acc' || asParam === 'accounts' || session.memberships.some(m => m.role === 'Accounts');
  const isCashier = asParam === 'cashier' || session.memberships.some(m => m.role === 'Cashier');
  const isAccessories = asParam === 'accessories' || asParam === 'accs' || asParam === 'ax' || session.memberships.some(m => m.role === 'Accessories');
  const isSecurity = asParam === 'security' || asParam === 'sec' || session.memberships.some(m => m.role === 'Security');
  const isFinance = asParam === 'fin' || session.memberships.some(m => m.role === 'Finance');
  const isAdmin = asParam === 'admin' || session.memberships.some(m => m.role === 'Admin');
  const isSO = Boolean(own) || session.memberships.some(m => m.role === 'SO' && m.branch_id === b.branch_id && m.team_id === b.team_id);
  const isSOView = asParam === 'so' || (!asParam && isSO && !isTL && !isSM && !isBO && !isAdmin);
  const isGatePassFrozen = Boolean(deliveryRecord?.sm_gate_pass_approved_at || deliveryRecord?.gate_pass_no);
  const frozenPassNo = deliveryRecord?.sm_gate_pass_no || deliveryRecord?.gate_pass_no || '';
  const canRecordPaymentChunks =
    !isGatePassFrozen &&
    Boolean(own || isSO || isSM || isAdmin) &&
    ['sm_review', 'allocated', 'bo_review'].includes(b.state);
  const canEditRegistration =
    !isGatePassFrozen &&
    Boolean(own || isTL || isAdmin) &&
    ['sm_review', 'allocated', 'bo_review'].includes(b.state);
  const registrationUnlocked = hasVerifiedPostAdvance;
  const registrationUnlockReason =
    'Locked: Unlocks once Cashier verifies Bank DO or at least one Part Payment with an Official Receipt.';
  const savedRegS1 = (submission.data?.registration_stage1_data as Partial<RegistrationStage1Data> | null) || null;
  const savedRegS2 = (submission.data?.registration_stage2_data as Partial<RegistrationStage2Data> | null) || null;
  const regStage1Defaults = buildDefaultStage1({
    bookingData: data,
    financeType: submission.data?.finance_type,
    outerFinanceBank: submission.data?.outer_finance_bank,
    tlConfirmedDeliveryDate: submission.data?.tl_confirmed_delivery_date,
    savedStage1: savedRegS1,
    customerPhotoDocId: customerPhotoDoc?.id || null,
    drivingLicenceDocId: dlDoc?.id || null,
    approvedDiscount: submission.data?.approved_discount,
    proposedDiscount: submission.data?.proposed_discount,
    submissionDiscountItems: submission.data?.discount_items,
    discountRemarks: submission.data?.discount_remarks,
  });
  const regStage2Defaults = buildDefaultStage2({
    bookingData: data,
    savedStage2: savedRegS2,
    savedStage1: savedRegS1,
    accountsRecord,
    insurancePremium: insurancePolicy?.premium_amount,
    approvedDiscount: submission.data?.approved_discount,
    proposedDiscount: submission.data?.proposed_discount,
    submissionDiscountItems: submission.data?.discount_items,
    discountRemarks: submission.data?.discount_remarks,
  });
  const verifiedRegPayments = payments
    .filter(p => p.status === 'verified' && Boolean(p.receipt_document_id))
    .map(p => ({
      id: p.id,
      receipt_no: p.receipt_no,
      payment_method: p.payment_method,
      amount: p.amount,
      created_at: p.created_at,
    }));

  const ledgerViewerRole: LedgerViewerRole =
    asParam === 'fin' ? 'Finance' :
    asParam === 'bo' ? 'BO' :
    asParam === 'tl' ? 'TL' :
    asParam === 'sm' ? 'SM' :
    asParam === 'ins' || asParam === 'insurance' ? 'Insurance' :
    asParam === 'acc' || asParam === 'accounts' ? 'Accounts' :
    asParam === 'cashier' ? 'Cashier' :
    asParam === 'accessories' || asParam === 'accs' || asParam === 'ax' ? 'Accessories' :
    asParam === 'security' || asParam === 'sec' ? 'Security' :
    asParam === 'so' ? 'SO' :
    asParam === 'admin' ? 'Admin' :
    isFinance ? 'Finance' :
    isAccounts ? 'Accounts' :
    isBO ? 'BO' :
    isInsurance ? 'Insurance' :
    isAccessories ? 'Accessories' :
    isSecurity ? 'Security' :
    isCashier ? 'Cashier' :
    isSM ? 'SM' :
    isTL ? 'TL' :
    isAdmin ? 'Admin' :
    'SO';

  const canFetchFinanceLedger = ledgerViewerRole === 'Finance' || ledgerViewerRole === 'Admin';
  const [financeLedgerResult, discountMatrices] = await Promise.all([
    canFetchFinanceLedger
      ? session.client.from('finance_ledger_entries').select('*').eq('booking_id', id).maybeSingle()
      : Promise.resolve({ data: null }),
    fetchBranchDiscountCatalog(session.client, b.branch_id),
  ]);

  const scopedLedgerProps = scopeLedgerProps({
    viewerRole: ledgerViewerRole,
    booking: b,
    advancePayment,
    payments,
    submission: submission.data,
    prep,
    insurancePolicy,
    accountsRecord,
    accessoriesRecord,
    deliveryRecord,
    financeLedger: financeLedgerResult.data,
    docs: docs.data || [],
    aadhaarDoc,
    panDoc,
    form20Doc: form20Doc ?? null,
    form21Doc: docs.data?.find(d => d.kind === 'form21' && d.status === 'ready') ?? null,
    form22Doc: docs.data?.find(d => d.kind === 'form22' && d.status === 'ready') ?? null,
    form34Doc: docs.data?.find(d => d.kind === 'form34' && d.status === 'ready') ?? null,
    insurancePolicyDoc: policyDoc ?? null,
    vehicleInvoiceDoc: invoiceDoc ?? null,
    roadTaxDoc: roadTaxDoc ?? null,
    savedForm20: (prep?.form20_data as Partial<Form20Data> | null | undefined) ?? null,
    savedFormsData: (prep?.forms_data as ExtraFormsDataMap | null | undefined) ?? null,
    branchName: b.branches?.name,
  });

  const editable = Boolean(own) && b.state === 'draft';
  const draftSuggestions = (editable || isSO || isSM || isTL || isAdmin)
    ? await bookingSuggestions(session.client, session.user.id)
    : {};
  const draftScopes = [{ id: own?.id || '', label: `${b.branches?.name} / ${b.teams?.name}` }];
  const canVerifySM = isSM && b.state === 'sm_review' && Boolean(submission.data?.tl_approved_at);

  const missing = Object.entries(requiredBookingFields)
    .filter(([key]) => !data[key as keyof typeof data]?.trim())
    .map(([, label]) => label);

  const hasVerifiedCashierReceipt = Boolean(
    advancePayment?.status === 'verified' && advancePayment?.receipt_document_id,
  );

  const allocationRef =
    submission.data?.allocation_ref ||
    (b.data && typeof b.data === 'object' && !Array.isArray(b.data)
      ? String((b.data as Record<string, unknown>).allocation_ref || '')
      : '');

  const hasTlSeal = Boolean(submission.data?.tl_approved_at);
  const hasSmSeal =
    Boolean(submission.data?.allocation_ref) ||
    Boolean(b.data && typeof b.data === 'object' && !Array.isArray(b.data) && (b.data as Record<string, unknown>).sm_signed_at);

  const asQuery = asParam ? `?as=${asParam}` : '';

  // Primary role workbench link so each staff member can jump straight to their focused desk
  const primaryWorkbench = (() => {
    if ((isBO || isAdmin) && (b.state === 'bo_review' || b.state === 'allocated')) {
      return { href: `/back-office/${id}${asQuery}`, label: 'Open BO Workbench →' };
    }
    if (isTL && b.state === 'tl_review') {
      return { href: `/team-leader/${id}${asQuery}`, label: 'Open TL Workbench →' };
    }
    if (isSM && b.state === 'sm_review') {
      return { href: `/sales-manager/${id}${asQuery}`, label: 'Open SM Workbench →' };
    }
    if (isInsurance && (prep?.insurance_dispatched_at || insurancePolicy)) {
      return { href: `/insurance/${id}${asQuery}`, label: 'Open Insurance Desk →' };
    }
    if (isAccounts && (prep?.accounts_dispatched_at || accountsRecord)) {
      return { href: `/accounts/${id}${asQuery}`, label: 'Open Accounts Desk →' };
    }
    if (isAccessories && (prep?.accessories_dispatched_at || accessoriesRecord)) {
      return { href: `/accessories/${id}${asQuery}`, label: 'Open Accessories Desk →' };
    }
    if (isSecurity && (deliveryRecord?.financial_closure_at || deliveryRecord)) {
      return { href: `/security/${id}${asQuery}`, label: 'Open Security Gate Desk →' };
    }
    if (isFinance) {
      return { href: `/finance/${id}${asQuery}`, label: 'Open Finance Desk →' };
    }
    return null;
  })();

  // Derived stage flags for pipeline indicator
  const isInsuranceDone = Boolean(prep?.insurance_completed_at || insurancePolicy?.status === 'issued');
  const isAccountsDone = Boolean(prep?.accounts_completed_at || accountsRecord?.status === 'cleared');
  const isAccessoriesDone = Boolean(
    prep?.accessories_completed_at ||
      accessoriesRecord?.status === 'forwarded_bo' ||
      accessoriesRecord?.status === 'completed',
  );
  const isDeliveredDone = Boolean(deliveryRecord?.delivered_at || deliveryRecord?.status === 'archived');

  const pipelineSteps = [
    {
      label: '1. Booking',
      state: b.state === 'draft' ? (hasVerifiedCashierReceipt ? 'Completed' : 'In Progress') : 'Submitted',
      done: b.state !== 'draft' || hasVerifiedCashierReceipt,
      current: b.state === 'draft' && !hasVerifiedCashierReceipt,
    },
    {
      label: '2. Cashier',
      state: hasVerifiedCashierReceipt
        ? 'Receipt Attached'
        : b.state === 'cashier_review'
        ? 'Verifying'
        : b.cashier_return_reason
        ? 'Returned'
        : 'Waiting',
      done: hasVerifiedCashierReceipt,
      current: b.state === 'cashier_review',
    },
    {
      label: '3. TL Check',
      state: submission.data?.tl_approved_at ? 'Verified' : b.state === 'tl_review' ? 'Pending Check' : 'Waiting',
      done: Boolean(submission.data?.tl_approved_at),
      current: b.state === 'tl_review',
    },
    {
      label: '4. SM & VIN',
      state:
        submission.data?.discount_verified_at && b.state === 'bo_review'
          ? 'Approved → BO'
          : allocationRef
          ? 'Allocated'
          : b.state === 'sm_review'
          ? 'Reviewing'
          : 'Waiting',
      done: (Boolean(allocationRef) || Boolean(submission.data?.discount_verified_at)) && b.state !== 'sm_review',
      current: b.state === 'sm_review' || b.state === 'allocated',
    },
    {
      label: '5. Back Office',
      state:
        prep?.pdi_status === 'passed' && prep?.vahan_app_no
          ? 'Staged'
          : b.state === 'bo_review'
          ? 'In Progress'
          : b.state === 'archived'
          ? 'Completed'
          : 'Waiting',
      done: (Boolean(prep?.pdi_status === 'passed' && prep?.vahan_app_no) && isInsuranceDone && isAccountsDone) || b.state === 'archived',
      current: b.state === 'bo_review' && !(isInsuranceDone && isAccountsDone),
    },
    {
      label: '6. Ins & Acc',
      state:
        isInsuranceDone && isAccountsDone
          ? 'Cleared'
          : prep?.insurance_dispatched_at || prep?.accounts_dispatched_at
          ? 'Processing'
          : 'Waiting',
      done: isInsuranceDone && isAccountsDone,
      current: Boolean(prep?.insurance_dispatched_at || prep?.accounts_dispatched_at) && !(isInsuranceDone && isAccountsDone),
    },
    {
      label: '7. Delivery',
      state:
        deliveryRecord?.status === 'archived'
          ? 'Archived'
          : deliveryRecord?.delivered_at
          ? 'Delivered'
          : deliveryRecord?.gate_pass_no
          ? 'Gate Pass Ready'
          : 'Waiting',
      done: deliveryRecord?.status === 'archived',
      current: Boolean(deliveryRecord?.financial_closure_at) && deliveryRecord?.status !== 'archived',
    },
  ];

  // Build Fulfilment Tabs for non-SO viewers in bo_review / archived
  const showFulfilmentTabs = !isSOView && (b.state === 'bo_review' || b.state === 'archived');

  const isCompletedDelivery =
    b.state === 'archived' ||
    Boolean(deliveryRecord?.delivered_at) ||
    deliveryRecord?.status === 'archived';
  const isExpectedDeliveryStage =
    Boolean(hasVerifiedCashierReceipt || !['draft', 'cashier_review'].includes(b.state)) &&
    !isCompletedDelivery &&
    Boolean(
      deliveryRecord?.financial_closure_at ||
        deliveryRecord?.gate_pass_no ||
        deliveryRecord?.sm_gate_pass_approved_at ||
        prep?.reg_completed_at ||
        prep?.rto_registration_no ||
        prep?.accounts_completed_at,
    );
  const isRegistrationStage =
    Boolean(hasVerifiedCashierReceipt || !['draft', 'cashier_review'].includes(b.state)) &&
    !isCompletedDelivery &&
    !isExpectedDeliveryStage &&
    (b.state === 'bo_review' ||
      Boolean(
        submission.data?.registration_stage1_saved_at ||
          submission.data?.registration_sent_to_tl_at ||
          submission.data?.registration_sent_to_sm_at ||
          prep?.bo_stage1_finalised_at,
      ));
  const isAllocationStage =
    Boolean(hasVerifiedCashierReceipt || !['draft', 'cashier_review'].includes(b.state)) &&
    !isCompletedDelivery &&
    !isExpectedDeliveryStage &&
    !isRegistrationStage &&
    (b.state === 'sm_review' ||
      b.state === 'allocated' ||
      Boolean(
        allocationRef ||
          submission.data?.stock_blocked_at ||
          submission.data?.tl_block_triggered_at ||
          submission.data?.stock_block_unlocked_at,
      ));

  const naturalSoStage: 'intake' | 'allocation' | 'registration' | 'delivery' =
    isCompletedDelivery || isExpectedDeliveryStage
      ? 'delivery'
      : isRegistrationStage
      ? 'registration'
      : isAllocationStage
      ? 'allocation'
      : 'intake';

  const stageRank: Record<'intake' | 'allocation' | 'registration' | 'delivery', number> = {
    intake: 1,
    allocation: 2,
    registration: 3,
    delivery: 4,
  };
  const requestedStageParam = (query.stage || '').toLowerCase();
  const parsedRequestedStage: 'intake' | 'allocation' | 'registration' | 'delivery' | null =
    requestedStageParam === 'total' || requestedStageParam === 'intake'
      ? 'intake'
      : requestedStageParam === 'allocation'
      ? 'allocation'
      : requestedStageParam === 'registration'
      ? 'registration'
      : requestedStageParam === 'delivery' || requestedStageParam === 'expected_delivery'
      ? 'delivery'
      : null;

  const soStage: 'intake' | 'allocation' | 'registration' | 'delivery' =
    parsedRequestedStage && stageRank[parsedRequestedStage] <= stageRank[naturalSoStage]
      ? parsedRequestedStage
      : naturalSoStage;

  const docsById = new Map((docs.data || []).map(d => [d.id, d]));
  const advanceReceiptDoc =
    advancePayment?.receipt_document_id
      ? docsById.get(advancePayment.receipt_document_id) ?? null
      : null;
  const advanceSlipDoc =
    advancePayment?.proof_document_id
      ? docsById.get(advancePayment.proof_document_id) ?? null
      : null;

  const backHrefForViewer = (() => {
    if (!isSOView) return `/bookings${asQuery}`;
    const qs = new URLSearchParams();
    if (asParam) qs.set('as', asParam);
    if (parsedRequestedStage) {
      qs.set(
        'stage',
        parsedRequestedStage === 'intake'
          ? 'total'
          : parsedRequestedStage === 'delivery'
          ? 'expected_delivery'
          : parsedRequestedStage,
      );
    }
    const str = qs.toString();
    return str ? `/bookings?${str}` : '/bookings';
  })();

  const backLabelForViewer = !isSOView
    ? '← Back to bookings'
    : soStage === 'intake' && parsedRequestedStage === 'intake'
    ? '← Back to Total Bookings'
    : soStage === 'allocation' && parsedRequestedStage === 'allocation'
    ? '← Back to Allocation'
    : soStage === 'registration' && parsedRequestedStage === 'registration'
    ? '← Back to Registration'
    : soStage === 'delivery' && parsedRequestedStage === 'delivery'
    ? '← Back to Waiting for Delivery'
    : '← Back to bookings';

  const verifiedTotalAmount = payments
    .filter(p => p.status === 'verified' && Boolean(p.receipt_document_id))
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);

  const showRegistrationModalForViewer =
    ['sm_review', 'allocated', 'bo_review'].includes(b.state) &&
    (!isSOView ||
      soStage === 'registration' ||
      (soStage === 'allocation' && registrationUnlocked) ||
      query.open === 'registration');

  const showDeliveryScheduleForViewer =
    !isGatePassFrozen &&
    ((isSO && Boolean(own)) || isTL || isSM || isAdmin) &&
    b.state !== 'archived' &&
    !deliveryRecord?.delivered_at &&
    (!isSOView || soStage !== 'intake');

  const scheduledDeliveryYmd = normalizeDeliveryYmd(
    savedRegS1?.delivery_date,
    submission.data?.tl_confirmed_delivery_date,
    data.likely_delivery_date,
  );
  const scheduledDeliveryTime =
    savedRegS1?.delivery_time ||
    submission.data?.tl_confirmed_delivery_time ||
    (b.data && typeof b.data === 'object' && !Array.isArray(b.data)
      ? String((b.data as Record<string, unknown>).delivery_time || '')
      : '');
  const scheduledDeliveryLabel = scheduledDeliveryYmd
    ? [formatShortDeliveryDate(scheduledDeliveryYmd), scheduledDeliveryTime].filter(Boolean).join(' · ')
    : 'Not scheduled';

  const soStagePill: { label: string; toneClass: string } = (() => {
    if (soStage === 'intake') {
      if (hasVerifiedCashierReceipt || !['draft', 'cashier_review'].includes(b.state)) {
        return { label: 'Advance Verified', toneClass: dossier.statusPillGreen };
      }
      if (b.cashier_return_reason) {
        return { label: 'Returned by Cashier', toneClass: dossier.statusPillAmber };
      }
      if (b.state === 'cashier_review') {
        return { label: 'With Cashier', toneClass: dossier.statusPillAmber };
      }
      return { label: 'Draft', toneClass: '' };
    }
    if (soStage === 'allocation') {
      if (b.state === 'sm_review') {
        return { label: 'With SM', toneClass: dossier.statusPillAmber };
      }
      return { label: 'Allocated', toneClass: dossier.statusPillBlue };
    }
    if (soStage === 'registration') {
      return { label: 'In Registration', toneClass: dossier.statusPillBlue };
    }
    if (b.state === 'archived' || deliveryRecord?.status === 'archived') {
      return { label: 'Archived', toneClass: dossier.statusPillGreen };
    }
    if (deliveryRecord?.delivered_at) {
      return { label: 'Delivered', toneClass: dossier.statusPillGreen };
    }
    if (deliveryRecord?.sm_gate_pass_approved_at || deliveryRecord?.gate_pass_no) {
      return { label: 'Gate Pass Ready', toneClass: dossier.statusPillGreen };
    }
    if (deliveryRecord?.financial_closure_at) {
      return { label: 'Cleared · Awaiting Gate Pass', toneClass: dossier.statusPillBlue };
    }
    if (b.state === 'bo_review') {
      return { label: 'In Registration', toneClass: dossier.statusPillBlue };
    }
    if (b.state === 'allocated') {
      return { label: 'Allocated', toneClass: dossier.statusPillBlue };
    }
    if (b.state === 'sm_review') {
      return { label: 'With SM', toneClass: dossier.statusPillAmber };
    }
    if (b.state === 'tl_review') {
      return { label: 'With TL', toneClass: dossier.statusPillAmber };
    }
    if (b.state === 'cashier_review') {
      return { label: 'With Cashier', toneClass: dossier.statusPillAmber };
    }
    return { label: 'Draft', toneClass: '' };
  })();

  const hasAll4InsuranceDocs = Boolean(customerPhotoDoc && aadhaarDoc && panDoc && dlDoc);
  const canDispatchInsurance =
    isBO &&
    (Boolean(prep?.bo_stage1_finalised_at) || (prep?.pdi_status === 'passed' && Boolean(prep?.vahan_app_no))) &&
    hasAll4InsuranceDocs &&
    !prep?.insurance_dispatched_at;
  const canDispatchAccounts = isBO && isInsuranceDone && !prep?.accounts_dispatched_at;
  const canDispatchAccessories = isBO && !prep?.accessories_dispatched_at;

  const requestedTab = query.tab as FulfilmentTabId | undefined;
  const defaultTab: FulfilmentTabId =
    requestedTab ||
    (isAccessories ? 'accessories' : isSecurity ? 'delivery' : isAccounts ? 'accounts' : isInsurance ? 'insurance' : 'overview');

  const overviewCards: OverviewSummaryCard[] = [];
  const tabs: TabDefinition[] = [];

  if (showFulfilmentTabs) {
    // 1. Back Office Tab
    const boReadyCount = [prep?.pdi_status === 'passed', Boolean(prep?.vahan_app_no), Boolean(prep?.rto_registration_no)].filter(Boolean).length;
    overviewCards.push({
      tabId: 'back_office',
      title: 'Back Office Prep & Dispatches',
      description: 'PDI inspection, VAHAN & Form 20 staging, department handoffs, and RTO registration.',
      statusLabel:
        prep?.rto_registration_no
          ? 'Registered'
          : prep?.pdi_status === 'passed' && prep?.vahan_app_no
          ? 'Staged'
          : 'In Progress',
      statusTone: prep?.rto_registration_no ? 'done' : 'active',
      meta: [
        prep?.pdi_status === 'passed' ? 'PDI Passed' : 'PDI Pending',
        prep?.vahan_app_no ? `VAHAN: ${prep.vahan_app_no}` : 'VAHAN Pending',
        prep?.rto_registration_no ? `Reg: ${prep.rto_registration_no}` : `${boReadyCount}/3 steps`,
      ].join(' · '),
      externalHref: isBO || isAdmin ? `/back-office/${id}${asQuery}` : undefined,
      externalLabel: isBO || isAdmin ? 'BO Workbench →' : undefined,
    });

    tabs.push({
      id: 'back_office',
      label: 'Back Office',
      dotTone: prep?.rto_registration_no ? 'done' : 'active',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700 }}>Vehicle Preparation &amp; Dispatches</h3>
              <p style={{ margin: '2px 0 0', fontSize: '13px', color: 'var(--muted)' }}>
                PDI inspection, VAHAN &amp; Form 20 signatures, department handoffs, and RTO number entry.
              </p>
            </div>
            {(isBO || isAdmin) && (
              <Link href={`/back-office/${id}${asQuery}`} className={dossier.primaryBenchBtn}>
                Open BO Workbench →
              </Link>
            )}
          </div>

          <div className={styles.boGrid} style={{ marginTop: 0 }}>
            {/* PDI Card */}
            <div className={styles.boCard}>
              <h3>
                <span>Pre-Delivery Inspection (PDI)</span>
                <span className={prep?.pdi_status === 'passed' ? styles.badgePassed : prep?.pdi_status ? styles.badgeRework : styles.badgePending}>
                  {prep?.pdi_status === 'passed' ? 'Passed' : prep?.pdi_status === 'rework' ? 'Rework' : prep?.pdi_status === 'failed' ? 'Failed' : 'Pending'}
                </span>
              </h3>
              <p style={{ fontSize: '13px', margin: '4px 0' }}>
                <strong>Inspector:</strong> {prep?.pdi_inspector_name || 'Not inspected yet'}
              </p>
              <p style={{ fontSize: '13px', margin: '4px 0', color: 'var(--muted)' }}>
                {prep?.pdi_notes || 'No inspection notes recorded.'}
              </p>
              {isBO && (
                <div style={{ marginTop: '12px' }}>
                  <ActionForm action={recordBOPdi} label="Save PDI Status">
                    <input type="hidden" name="operation" value={randomUUID()} />
                    <input type="hidden" name="booking" value={id} />
                    <input type="hidden" name="revision" value={b.revision} />
                    <label style={{ display: 'block', margin: '8px 0', fontSize: '13px', fontWeight: 550 }}>
                      Inspection Status
                      <select
                        name="pdi_status"
                        defaultValue={prep?.pdi_status === 'pending' ? 'passed' : prep?.pdi_status || 'passed'}
                        style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }}
                      >
                        <option value="passed">Passed (Fit for delivery)</option>
                        <option value="rework">Rework Required</option>
                        <option value="failed">Failed Inspection</option>
                      </select>
                    </label>
                    <label style={{ display: 'block', margin: '8px 0', fontSize: '13px', fontWeight: 550 }}>
                      Inspector Name &amp; Yard
                      <input
                        name="inspector"
                        defaultValue={prep?.pdi_inspector_name || ''}
                        placeholder="e.g. Saju K. (Kalamassery Yard)"
                        required
                        style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }}
                      />
                    </label>
                    <label style={{ display: 'block', margin: '8px 0', fontSize: '13px', fontWeight: 550 }}>
                      Notes
                      <input
                        name="notes"
                        defaultValue={prep?.pdi_notes || ''}
                        placeholder="e.g. Battery checked, toolkit verified"
                        style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }}
                      />
                    </label>
                  </ActionForm>
                </div>
              )}
            </div>

            {/* VAHAN & Signatures Card */}
            <div className={styles.boCard}>
              <h3>
                <span>VAHAN &amp; Statutory Signatures</span>
                <span className={prep?.vahan_app_no && prep?.form20_signed ? styles.badgePassed : styles.badgePending}>
                  {prep?.vahan_app_no && prep?.form20_signed ? 'Staged' : 'Action Required'}
                </span>
              </h3>
              <p style={{ fontSize: '13px', margin: '4px 0' }}>
                <strong>VAHAN App No:</strong> {prep?.vahan_app_no || 'Not entered'}
              </p>
              <p style={{ fontSize: '13px', margin: '4px 0' }}>
                <strong>Form 20:</strong> {prep?.form20_signed ? 'Signed' : 'Pending signature'} ·{' '}
                <strong>Disclaimer:</strong> {prep?.disclaimer_signed ? 'Signed' : 'Pending signature'}
              </p>

              {(isBO || isAdmin) && (
                <div style={{ margin: '10px 0' }}>
                  <Form20EditorModal
                    bookingId={id}
                    bookingDataRaw={b.data}
                    allocationRef={submission.data?.allocation_ref}
                    branchName={b.branches?.name}
                    savedForm20={
                      (prep?.form20_data as Partial<Form20Data> | null | undefined) ??
                      (b.data && typeof b.data === 'object' && !Array.isArray(b.data)
                        ? ((b.data as Record<string, unknown>).form20 as Partial<Form20Data> | undefined)
                        : null)
                    }
                  />
                </div>
              )}

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', margin: '8px 0' }}>
                {vahanAckDoc && (
                  <DocumentPreviewModal documentId={vahanAckDoc.id} label="VAHAN Ack" title="VAHAN Acknowledgement" subtitle={prep?.vahan_app_no || ''} />
                )}
                {form20Doc && (
                  <DocumentPreviewModal documentId={form20Doc.id} label="Form 20 Scan" title="Form 20" subtitle={data.registration_name || ''} />
                )}
                {disclaimerDoc && (
                  <DocumentPreviewModal documentId={disclaimerDoc.id} label="Disclaimer Scan" title="Customer Disclaimer" subtitle={data.customer_name || ''} />
                )}
              </div>

              {isBO && (
                <div style={{ marginTop: '10px' }}>
                  <ActionForm action={recordBOVahanAndStatutory} label="Save VAHAN & Signatures">
                    <input type="hidden" name="operation" value={randomUUID()} />
                    <input type="hidden" name="booking" value={id} />
                    <input type="hidden" name="revision" value={b.revision} />
                    <label style={{ display: 'block', margin: '8px 0', fontSize: '13px', fontWeight: 550 }}>
                      VAHAN Application Reference
                      <input
                        name="vahan_app_no"
                        defaultValue={prep?.vahan_app_no || ''}
                        placeholder="e.g. KL-07-2026-AP-00918"
                        style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }}
                      />
                    </label>
                    <div style={{ margin: '10px 0' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px', fontSize: '13px' }}>
                        <input type="checkbox" name="form20_signed" defaultChecked={prep?.form20_signed} />
                        Form 20 signed (paper original)
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
                        <input type="checkbox" name="disclaimer_signed" defaultChecked={prep?.disclaimer_signed} />
                        Customer disclaimer signed (paper original)
                      </label>
                    </div>
                    <label style={{ display: 'block', margin: '8px 0 6px', fontSize: '13px', fontWeight: 550 }}>
                      VAHAN Ack Slip (Optional PDF/JPEG)
                      <input
                        name="vahan_ack_file"
                        type="file"
                        accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg"
                        style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }}
                      />
                    </label>
                  </ActionForm>
                </div>
              )}
            </div>
          </div>

          {/* Departmental Dispatches */}
          <div>
            <h4 style={{ margin: '4px 0 10px', fontSize: '14px', fontWeight: 700 }}>Departmental Dispatches</h4>
            <div className={styles.dispatchGrid} style={{ marginTop: 0 }}>
              <div className={`${styles.dispatchCard} ${isInsuranceDone ? styles.dispatchCardCompleted : prep?.insurance_dispatched_at ? styles.dispatchCardWaiting : canDispatchInsurance ? '' : styles.dispatchCardLocked}`}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <h4 style={{ margin: 0 }}>Insurance</h4>
                    <span className={isInsuranceDone ? styles.badgePassed : prep?.insurance_dispatched_at ? styles.badgeBlue : canDispatchInsurance ? styles.badgePassed : styles.badgePending}>
                      {isInsuranceDone ? 'Policy Issued' : prep?.insurance_dispatched_at ? 'With Insurance' : canDispatchInsurance ? 'Ready' : 'Locked'}
                    </span>
                  </div>
                  <p>{insurancePolicy?.policy_number ? `Policy #${insurancePolicy.policy_number}` : prep?.insurance_dispatched_at ? 'Awaiting policy issuance' : hasAll4InsuranceDocs ? 'Requires Stage 1 finalisation' : 'Requires 4 KYC docs (Photo, Aadhaar, PAN, DL)'}</p>
                </div>
                {isBO && !prep?.insurance_dispatched_at && (
                  <ActionForm action={dispatchBODepartment} label="Dispatch to Insurance" disabled={!canDispatchInsurance} hideDisabledReasonText>
                    <input type="hidden" name="operation" value={randomUUID()} />
                    <input type="hidden" name="booking" value={id} />
                    <input type="hidden" name="revision" value={b.revision} />
                    <input type="hidden" name="target_dept" value="insurance" />
                  </ActionForm>
                )}
              </div>

              <div className={`${styles.dispatchCard} ${isAccountsDone ? styles.dispatchCardCompleted : prep?.accounts_dispatched_at ? styles.dispatchCardWaiting : canDispatchAccounts ? '' : styles.dispatchCardLocked}`}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <h4 style={{ margin: 0 }}>Accounts</h4>
                    <span className={isAccountsDone ? styles.badgePassed : prep?.accounts_dispatched_at ? styles.badgeBlue : canDispatchAccounts ? styles.badgePassed : styles.badgePending}>
                      {isAccountsDone ? 'Cleared' : prep?.accounts_dispatched_at ? 'With Accounts' : canDispatchAccounts ? 'Ready' : 'Locked'}
                    </span>
                  </div>
                  <p>{accountsRecord?.invoice_number ? `Invoice #${accountsRecord.invoice_number}` : prep?.accounts_dispatched_at ? 'Invoicing & road tax in progress' : 'Requires issued insurance policy'}</p>
                </div>
                {isBO && !prep?.accounts_dispatched_at && (
                  <ActionForm action={dispatchBODepartment} label="Dispatch to Accounts" disabled={!canDispatchAccounts} hideDisabledReasonText>
                    <input type="hidden" name="operation" value={randomUUID()} />
                    <input type="hidden" name="booking" value={id} />
                    <input type="hidden" name="revision" value={b.revision} />
                    <input type="hidden" name="target_dept" value="accounts" />
                  </ActionForm>
                )}
              </div>

              <div className={`${styles.dispatchCard} ${isAccessoriesDone ? styles.dispatchCardCompleted : prep?.accessories_dispatched_at ? styles.dispatchCardWaiting : canDispatchAccessories ? '' : styles.dispatchCardLocked}`}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <h4 style={{ margin: 0 }}>Accessories</h4>
                    <span className={isAccessoriesDone ? styles.badgePassed : prep?.accessories_dispatched_at ? styles.badgeBlue : canDispatchAccessories ? styles.badgePassed : styles.badgePending}>
                      {isAccessoriesDone ? 'Forwarded' : prep?.accessories_dispatched_at ? 'In Progress' : canDispatchAccessories ? 'Ready' : 'Locked'}
                    </span>
                  </div>
                  <p>{accessoriesRecord?.bill_number ? `Bill #${accessoriesRecord.bill_number}` : prep?.accessories_dispatched_at ? 'Fitment & billing underway' : 'Can run in parallel'}</p>
                </div>
                {!prep?.accessories_dispatched_at && (
                  <ActionForm action={dispatchBODepartment} label="Dispatch to Accessories" disabled={!canDispatchAccessories} hideDisabledReasonText>
                    <input type="hidden" name="operation" value={randomUUID()} />
                    <input type="hidden" name="booking" value={id} />
                    <input type="hidden" name="revision" value={b.revision} />
                    <input type="hidden" name="target_dept" value="accessories" />
                  </ActionForm>
                )}
              </div>
            </div>
          </div>

          {/* Official RTO Registration & HSRP */}
          <div className={styles.boCard}>
            <h3>
              <span>Official RTO Registration &amp; HSRP</span>
              <span
                className={
                  prep?.rto_registration_no || (data.registration_type === 'temporary' && accountsRecord?.road_tax_receipt_no)
                    ? styles.badgePassed
                    : accountsRecord?.road_tax_receipt_no
                    ? styles.badgePending
                    : styles.badgeRework
                }
              >
                {prep?.rto_registration_no
                  ? 'Registered'
                  : data.registration_type === 'temporary' && accountsRecord?.road_tax_receipt_no
                  ? 'Temp Reg · Completed'
                  : accountsRecord?.road_tax_receipt_no
                  ? 'Waiting Number Plate'
                  : 'Pending Road Tax'}
              </span>
            </h3>
            {data.registration_type === 'temporary' && (prep?.reg_completed_at || prep?.reg_completion_mode === 'temporary') ? (
              <div style={{ padding: '12px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '6px', color: '#166534', fontSize: '13.5px', fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                <span>
                  Temporary Registration Completed{prep?.rto_registration_no ? ` (${prep.rto_registration_no})` : ''}{accountsRecord?.road_tax_receipt_no ? ` · Road Tax #${accountsRecord.road_tax_receipt_no}` : ''}.
                </span>
                {tempCertDoc && (
                  <DocumentPreviewModal
                    documentId={tempCertDoc.id}
                    label="Temp Certificate"
                    title="Temporary Registration Certificate"
                    subtitle={data.registration_name || data.customer_name || ''}
                  />
                )}
              </div>
            ) : data.registration_type === 'temporary' && accountsRecord?.road_tax_receipt_no ? (
              <div style={{ padding: '12px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '6px', color: '#92400e', fontSize: '13.5px', fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                <span>
                  Road Tax Paid (#{accountsRecord.road_tax_receipt_no}) — Waiting for Back Office to upload Temporary Registration Certificate.
                </span>
                {(isBO || isAdmin) && (
                  <Link href={`/back-office/${id}`} style={{ color: '#92400e', textDecoration: 'underline', fontWeight: 700 }}>
                    Open Back Office Desk →
                  </Link>
                )}
              </div>
            ) : prep?.rto_registration_no ? (
              <div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '12px', background: 'white', padding: '12px', border: '1px solid var(--line)', borderRadius: '6px' }}>
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>Reg Number</div>
                    <div style={{ fontSize: '15px', fontWeight: 700, color: '#166534', fontFamily: 'monospace' }}>{prep.rto_registration_no}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>Date</div>
                    <div style={{ fontSize: '13.5px', fontWeight: 600 }}>{prep.rto_registration_date || 'N/A'}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>HSRP</div>
                    <div style={{ fontSize: '13.5px', fontWeight: 600 }}>{prep.hsrp_status || 'Pending'}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>RTO</div>
                    <div style={{ fontSize: '13.5px', fontWeight: 600 }}>{prep.rto_location || 'Ernakulam RTO'}</div>
                  </div>
                </div>
                {rtoRcDoc && (
                  <div style={{ marginTop: '10px' }}>
                    <DocumentPreviewModal documentId={rtoRcDoc.id} label="View RC Copy" title={`RC — ${prep.rto_registration_no}`} subtitle={data.registration_name || data.customer_name || ''} />
                  </div>
                )}
              </div>
            ) : accountsRecord?.road_tax_receipt_no && (isBO || isAdmin) ? (
              <ActionForm action={recordRTORegistration} label="Record Official RTO Registration">
                <input type="hidden" name="booking" value={id} />
                <input type="hidden" name="operation" value={randomUUID()} />
                <input type="hidden" name="revision" value={b.revision} />
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', fontSize: '13px' }}>
                  <label>
                    Permanent Reg Number
                    <input name="registration_no" type="text" required placeholder="e.g. KL-07-CS-4491" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} />
                  </label>
                  <label>
                    Registration Date
                    <input name="registration_date" type="date" required defaultValue={new Date().toISOString().split('T')[0]} style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} />
                  </label>
                  <label>
                    RTO Office
                    <input name="location" type="text" required defaultValue="Ernakulam RTO (KL-07)" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} />
                  </label>
                  <label>
                    HSRP Status
                    <select name="hsrp_status" defaultValue="fitted" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }}>
                      <option value="fitted">Plates Embossed &amp; Fitted</option>
                      <option value="received">Plates Received</option>
                      <option value="pending">Pending</option>
                    </select>
                  </label>
                  <label>
                    RC Status
                    <select name="rc_status" defaultValue="generated" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }}>
                      <option value="generated">Digital RC Generated</option>
                      <option value="dispatched">Dispatched by RTO Post</option>
                      <option value="received">Smart Card Received</option>
                    </select>
                  </label>
                </div>
              </ActionForm>
            ) : (
              <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
                Available after Accounts records the Kerala Road Tax receipt.
              </p>
            )}
          </div>
        </div>
      ),
    });

    // 2. Insurance Card & Tab (when dispatched or policy exists)
    overviewCards.push({
      tabId: 'insurance',
      title: 'Motor Insurance',
      description: 'Underwriting via Toyota Insurance Broker and policy issuance.',
      statusLabel: isInsuranceDone ? 'Policy Issued' : prep?.insurance_dispatched_at ? 'With Insurance' : 'Waiting on BO',
      statusTone: isInsuranceDone ? 'done' : prep?.insurance_dispatched_at ? 'active' : 'locked',
      meta: insurancePolicy?.policy_number
        ? `Policy #${insurancePolicy.policy_number}`
        : prep?.insurance_dispatched_at
        ? 'Awaiting policy upload'
        : 'Dispatches after PDI & VAHAN',
      externalHref: (isInsurance || isBO || isAdmin) && (prep?.insurance_dispatched_at || insurancePolicy) ? `/insurance/${id}${asQuery}` : undefined,
      externalLabel: isInsurance ? 'Insurance Desk →' : undefined,
    });

    if (prep?.insurance_dispatched_at || insurancePolicy) {
      tabs.push({
        id: 'insurance',
        label: 'Insurance',
        dotTone: isInsuranceDone ? 'done' : 'active',
        content: (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700 }}>Motor Insurance Policy</h3>
                <p style={{ margin: '2px 0 0', fontSize: '13px', color: 'var(--muted)' }}>
                  Required before Accounts can generate the commercial tax invoice.
                </p>
              </div>
              {(isInsurance || isAdmin) && (
                <Link href={`/insurance/${id}${asQuery}`} className={dossier.primaryBenchBtn}>
                  Open Insurance Desk →
                </Link>
              )}
            </div>

            {insurancePolicy?.status === 'issued' ? (
              <div style={{ padding: '16px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <div style={{ fontSize: '11px', fontWeight: 700, color: '#166534', textTransform: 'uppercase' }}>Policy Issued</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, color: '#14532d', marginTop: '2px' }}>
                    {insurancePolicy.company_name || 'Toyota Insurance Broker'} — #{insurancePolicy.policy_number}
                  </div>
                  <div style={{ fontSize: '12.5px', color: '#166534', marginTop: '3px' }}>
                    {insurancePolicy.idv_amount ? `IDV Rs. ${Number(insurancePolicy.idv_amount).toLocaleString('en-IN')}` : ''}
                    {insurancePolicy.premium_amount ? ` · Premium Rs. ${Number(insurancePolicy.premium_amount).toLocaleString('en-IN')}` : ''}
                  </div>
                </div>
                {policyDoc && (
                  <DocumentPreviewModal documentId={policyDoc.id} label="View Policy PDF" title={`Policy #${insurancePolicy.policy_number}`} subtitle={data.registration_name || data.customer_name || ''} />
                )}
              </div>
            ) : isInsurance ? (
              <div className={styles.boCard}>
                <ActionForm action={recordInsurancePolicy} label="Issue Policy & Return to BO">
                  <input type="hidden" name="operation" value={randomUUID()} />
                  <input type="hidden" name="booking" value={id} />
                  <input type="hidden" name="revision" value={b.revision} />
                  <input type="hidden" name="company_name" value="Toyota Insurance Broker" />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '12px' }}>
                    <label style={{ fontSize: '13px', fontWeight: 600 }}>
                      Policy / Cover Note No. *
                      <input name="policy_number" required placeholder="Enter issued policy or cover note number" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px 10px', borderRadius: '6px', border: '1px solid var(--line)' }} />
                    </label>
                    <label style={{ fontSize: '13px', fontWeight: 600 }}>
                      Policy Copy (PDF / JPEG)
                      <input name="policy_file" type="file" accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px 10px', borderRadius: '6px', border: '1px dashed var(--line)' }} />
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
                      <input type="checkbox" name="verify_attestation" value="confirmed" required />
                      <span>Verified customer, nominee, hypothecation, and chassis *</span>
                    </label>
                  </div>
                </ActionForm>
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
                Awaiting Insurance Desk to record the issued motor policy.
              </p>
            )}
          </div>
        ),
      });
    }

    // 3. Accounts Card & Tab
    overviewCards.push({
      tabId: 'accounts',
      title: 'Accounts & Road Tax',
      description: 'Commercial tax invoice, FASTag RFID issuance, Kerala road tax, and clearance.',
      statusLabel: isAccountsDone ? 'Cleared' : prep?.accounts_dispatched_at ? 'In Accounts' : 'Waiting on Insurance',
      statusTone: isAccountsDone ? 'done' : prep?.accounts_dispatched_at ? 'active' : 'locked',
      meta: accountsRecord?.invoice_number
        ? `Inv #${accountsRecord.invoice_number}${accountsRecord.road_tax_receipt_no ? ` · Tax #${accountsRecord.road_tax_receipt_no}` : ''}`
        : prep?.accounts_dispatched_at
        ? 'Pending invoice, FASTag, or tax'
        : 'Unlocks after Insurance policy',
      externalHref: (isAccounts || isAdmin) && (prep?.accounts_dispatched_at || accountsRecord) ? `/accounts/${id}${asQuery}` : undefined,
      externalLabel: isAccounts || isAdmin ? 'Accounts Desk →' : undefined,
    });

    if (prep?.accounts_dispatched_at || accountsRecord) {
      tabs.push({
        id: 'accounts',
        label: 'Accounts',
        dotTone: isAccountsDone ? 'done' : 'active',
        content: (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700 }}>Accounts Clearance</h3>
                <p style={{ margin: '2px 0 0', fontSize: '13px', color: 'var(--muted)' }}>
                  Commercial invoice, FASTag allocation, Kerala road tax, and financial closure.
                </p>
              </div>
              {(isAccounts || isAdmin) && (
                <Link href={`/accounts/${id}${asQuery}`} className={dossier.primaryBenchBtn}>
                  Open Accounts Desk →
                </Link>
              )}
            </div>

            {/* 1. Commercial Invoice */}
            <div className={styles.boCard}>
              <h3>
                <span>1. Commercial Tax Invoice</span>
                <span className={accountsRecord?.invoice_number ? styles.badgePassed : styles.badgePending}>
                  {accountsRecord?.invoice_number ? 'Invoiced' : isInsuranceDone ? 'Pending' : 'Locked (Insurance)'}
                </span>
              </h3>
              {accountsRecord?.invoice_number ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', fontSize: '13px' }}>
                  <span>
                    <strong>{accountsRecord.invoice_number}</strong> · Date: {accountsRecord.invoice_date} · Total: <strong>Rs. {Number(accountsRecord.total_invoice_amount || 0).toLocaleString('en-IN')}</strong>
                  </span>
                  {invoiceDoc && (
                    <DocumentPreviewModal documentId={invoiceDoc.id} label="View Invoice PDF" title={`Invoice ${accountsRecord.invoice_number}`} subtitle="" />
                  )}
                </div>
              ) : isInsuranceDone && isAccounts ? (
                <ActionForm action={recordVehicleInvoice} label="Record Commercial Vehicle Invoice">
                  <input type="hidden" name="booking" value={id} />
                  <input type="hidden" name="operation" value={randomUUID()} />
                  <input type="hidden" name="revision" value={b.revision} />
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', fontSize: '13px' }}>
                    <label>Tax Invoice No. <input name="invoice_number" type="text" required placeholder="e.g. INV-NT-2026-08492" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Invoice Date <input name="invoice_date" type="date" required defaultValue={new Date().toISOString().split('T')[0]} style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Ex-Showroom (Rs.) <input name="ex_showroom_amount" type="number" step="1" required defaultValue={String(savedRegS2?.ex_showroom || 1850000)} style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>TCS (Rs.) <input name="tcs_amount" type="number" step="1" defaultValue={String(savedRegS2?.tcs ?? 18500)} style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Total (Rs.) <input name="total_invoice_amount" type="number" step="1" required defaultValue={String((savedRegS2?.ex_showroom || 1850000) + (savedRegS2?.tcs ?? 18500))} style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                  </div>
                  <label style={{ display: 'block', margin: '10px 0 12px', fontSize: '13px' }}>
                    Invoice Copy (PDF / JPEG)
                    <input name="invoice_file" type="file" accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} />
                  </label>
                </ActionForm>
              ) : (
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
                  {isInsuranceDone ? 'Awaiting Accounts to record invoice.' : 'Requires issued motor insurance policy first.'}
                </p>
              )}
            </div>

            {/* 2. FASTag */}
            <div className={styles.boCard}>
              <h3>
                <span>2. FASTag RFID &amp; Counter Handover</span>
                <span className={accountsRecord?.fastag_handover_status === 'handed_over' ? styles.badgePassed : accountsRecord?.fastag_tag_id ? styles.badgeBlue : styles.badgePending}>
                  {accountsRecord?.fastag_handover_status === 'handed_over' ? 'Handed Over' : accountsRecord?.fastag_tag_id ? 'Tag Issued' : 'Pending'}
                </span>
              </h3>
              {accountsRecord?.fastag_tag_id ? (
                <div>
                  <p style={{ fontSize: '13px', margin: '0 0 8px' }}>
                    <strong>Tag:</strong> <span style={{ fontFamily: 'monospace' }}>{accountsRecord.fastag_tag_id}</span> · {accountsRecord.fastag_bank} · Handover: {accountsRecord.fastag_handover_status === 'handed_over' ? 'Completed' : 'Pending'}
                  </p>
                  {accountsRecord.fastag_handover_status === 'pending_handover' && (isCashier || isAccounts) && (
                    <ActionForm action={acknowledgeFastagHandover} label="Acknowledge FASTag Handover">
                      <input type="hidden" name="booking" value={id} />
                      <input type="hidden" name="operation" value={randomUUID()} />
                      <input type="hidden" name="revision" value={b.revision} />
                      <input name="notes" type="text" placeholder="Handover notes (optional)" style={{ display: 'block', width: '100%', marginBottom: '8px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} />
                    </ActionForm>
                  )}
                </div>
              ) : isAccounts ? (
                <ActionForm action={recordFastagIssuance} label="Issue FASTag RFID Tag">
                  <input type="hidden" name="booking" value={id} />
                  <input type="hidden" name="operation" value={randomUUID()} />
                  <input type="hidden" name="revision" value={b.revision} />
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', fontSize: '13px', marginBottom: '10px' }}>
                    <label>RFID Tag ID <input name="fastag_tag_id" type="text" required placeholder="e.g. 607417-TAG-882910" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Bank
                      <select name="fastag_bank" required defaultValue="ICICI Bank (NETC FASTag)" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }}>
                        <option value="ICICI Bank (NETC FASTag)">ICICI Bank (NETC FASTag)</option>
                        <option value="IDFC First Bank">IDFC First Bank</option>
                        <option value="State Bank of India">State Bank of India</option>
                        <option value="Kotak Mahindra Bank">Kotak Mahindra Bank</option>
                        <option value="HDFC Bank">HDFC Bank</option>
                      </select>
                    </label>
                    <label>Deposit (Rs.) <input name="fastag_security_deposit" type="number" step="1" defaultValue="200" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Wallet (Rs.) <input name="fastag_wallet_balance" type="number" step="1" defaultValue="300" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                  </div>
                </ActionForm>
              ) : (
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>Awaiting FASTag allocation.</p>
              )}
            </div>

            {/* 3. Kerala Road Tax */}
            <div className={styles.boCard}>
              <h3>
                <span>3. Kerala Road Tax</span>
                <span className={accountsRecord?.road_tax_receipt_no ? styles.badgePassed : styles.badgePending}>
                  {accountsRecord?.road_tax_receipt_no ? 'Tax Paid' : 'Pending'}
                </span>
              </h3>
              {accountsRecord?.road_tax_receipt_no ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', fontSize: '13px' }}>
                  <span>
                    <strong>Challan #{accountsRecord.road_tax_receipt_no}</strong> · Rs. {Number(accountsRecord.road_tax_amount || 0).toLocaleString('en-IN')} · Paid {accountsRecord.road_tax_paid_date}
                  </span>
                  {roadTaxDoc && (
                    <DocumentPreviewModal documentId={roadTaxDoc.id} label="View Challan PDF" title={`Road Tax ${accountsRecord.road_tax_receipt_no}`} subtitle="" />
                  )}
                </div>
              ) : isAccounts ? (
                <ActionForm action={recordRoadTaxPayment} label="Record Road Tax Payment">
                  <input type="hidden" name="booking" value={id} />
                  <input type="hidden" name="operation" value={randomUUID()} />
                  <input type="hidden" name="revision" value={b.revision} />
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', fontSize: '13px' }}>
                    <label>Challan / Receipt No. <input name="road_tax_receipt_no" type="text" required placeholder="e.g. KL-ETR-2026-98124" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Amount (Rs.) <input name="road_tax_amount" type="number" step="1" required defaultValue="277500" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Mode
                      <select name="road_tax_payment_mode" required defaultValue="e_treasury_netbanking" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }}>
                        <option value="e_treasury_netbanking">Kerala e-Treasury Net Banking</option>
                        <option value="vahan_challan">VAHAN e-Challan</option>
                        <option value="dd">Demand Draft</option>
                      </select>
                    </label>
                    <label>Date <input name="road_tax_paid_date" type="date" required defaultValue={new Date().toISOString().split('T')[0]} style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                  </div>
                  <label style={{ display: 'block', margin: '10px 0 12px', fontSize: '13px' }}>
                    Challan Copy (PDF / JPEG)
                    <input name="road_tax_file" type="file" accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} />
                  </label>
                </ActionForm>
              ) : (
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>Awaiting road tax payment.</p>
              )}
            </div>

            {/* 4. Clearance & Financial Closure */}
            <div className={styles.boCard}>
              <h3>
                <span>4. Clearance &amp; Release to Security</span>
                <span className={deliveryRecord?.financial_closure_at ? styles.badgePassed : isAccountsDone ? styles.badgeBlue : styles.badgePending}>
                  {deliveryRecord?.financial_closure_at ? 'Released to Security' : isAccountsDone ? 'Cleared (Ready for Release)' : 'Pending Prerequisites'}
                </span>
              </h3>
              {!isAccountsDone ? (
                accountsRecord?.invoice_number && accountsRecord?.fastag_tag_id && accountsRecord?.road_tax_receipt_no && isAccounts ? (
                  <ActionForm action={completeAccountsClearance} label="Complete Accounts Clearance">
                    <input type="hidden" name="booking" value={id} />
                    <input type="hidden" name="operation" value={randomUUID()} />
                    <input type="hidden" name="revision" value={b.revision} />
                  </ActionForm>
                ) : (
                  <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
                    Requires Commercial Invoice, FASTag, and Road Tax before clearance.
                  </p>
                )
              ) : deliveryRecord?.financial_closure_at ? (
                <p style={{ margin: 0, fontSize: '13px', color: '#166534' }}>
                  Financially closed on {new Date(deliveryRecord.financial_closure_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} and released to Security.
                </p>
              ) : isAccounts || isAdmin ? (
                <ActionForm action={recordFinancialClosure} label="Confirm Financial Closure & Release to Security">
                  <input type="hidden" name="booking" value={id} />
                  <input type="hidden" name="operation" value={randomUUID()} />
                  <input type="hidden" name="revision" value={b.revision} />
                  <input name="notes" type="text" placeholder="Reconciliation notes (optional)" style={{ display: 'block', width: '100%', marginBottom: '8px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} />
                </ActionForm>
              ) : (
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>Accounts cleared. Awaiting financial closure release to Security.</p>
              )}
            </div>
          </div>
        ),
      });
    }

    // 4. Accessories Card & Tab
    overviewCards.push({
      tabId: 'accessories',
      title: 'Accessories & Margin',
      description: 'Accessory fitment checklist, commercial billing, margin sign-off, and SO → BO → Accounts handover.',
      statusLabel: isAccessoriesDone
        ? 'Forwarded'
        : accessoriesRecord?.margin_signed
        ? 'Margin Signed'
        : accessoriesRecord?.bill_number
        ? 'Billed'
        : prep?.accessories_dispatched_at
        ? 'In Progress'
        : 'Not Dispatched',
      statusTone: isAccessoriesDone ? 'done' : prep?.accessories_dispatched_at ? 'active' : 'locked',
      meta: accessoriesRecord?.bill_number
        ? `Bill #${accessoriesRecord.bill_number} · Rs. ${Number(accessoriesRecord.total_bill_amount || 0).toLocaleString('en-IN')}`
        : prep?.accessories_dispatched_at
        ? 'Awaiting fitment & billing'
        : 'Dispatch from Back Office tab',
    });

    if (prep?.accessories_dispatched_at || accessoriesRecord) {
      tabs.push({
        id: 'accessories',
        label: 'Accessories',
        dotTone: isAccessoriesDone ? 'done' : 'active',
        content: (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700 }}>Accessories Fitment &amp; Billing</h3>
                <p style={{ margin: '2px 0 0', fontSize: '13px', color: 'var(--muted)' }}>
                  Stock checklist, commercial bill, margin sign-off, and handover to Accounts.
                </p>
              </div>
              <span className={isAccessoriesDone ? styles.badgePassed : styles.badgePending}>
                {isAccessoriesDone
                  ? 'Forwarded to Accounts'
                  : accessoriesRecord?.status === 'submitted_so'
                  ? 'With Back Office'
                  : accessoriesRecord?.margin_signed
                  ? 'Margin Signed'
                  : accessoriesRecord?.bill_number
                  ? 'Billed'
                  : 'In Progress'}
              </span>
            </div>

            {/* 1. Fitment & Checklist */}
            <div className={styles.boCard}>
              <h3>
                <span>1. Fitment &amp; Stock Checklist</span>
                <span className={accessoriesRecord?.stock_status === 'full_stock' ? styles.badgePassed : accessoriesRecord?.stock_status === 'partial_stock' ? styles.badgePending : styles.badgeRework}>
                  {accessoriesRecord?.stock_status === 'full_stock' ? 'Full Stock' : accessoriesRecord?.stock_status === 'partial_stock' ? 'Partial Stock' : 'Pending'}
                </span>
              </h3>
              {Array.isArray(accessoriesRecord?.items) && (accessoriesRecord.items as unknown as AccessoryItem[]).length > 0 ? (
                <div style={{ background: 'white', border: '1px solid var(--line)', borderRadius: '6px', overflow: 'hidden', marginTop: '8px' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', textAlign: 'left', borderBottom: '1px solid var(--line)' }}>
                        <th style={{ padding: '8px 12px' }}>Item</th>
                        <th style={{ padding: '8px 12px' }}>Part No.</th>
                        <th style={{ padding: '8px 12px' }}>Qty</th>
                        <th style={{ padding: '8px 12px' }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(accessoriesRecord.items as unknown as AccessoryItem[]).map((item, idx) => (
                        <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '8px 12px', fontWeight: 600 }}>{item.name}</td>
                          <td style={{ padding: '8px 12px', fontFamily: 'monospace' }}>{item.part_no || '-'}</td>
                          <td style={{ padding: '8px 12px' }}>{item.qty || 1}</td>
                          <td style={{ padding: '8px 12px', color: item.fitted ? '#166534' : '#b45309', fontWeight: 600 }}>
                            {item.fitted ? 'Fitted' : 'Pending'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--muted)' }}>No checklist recorded yet.</p>
              )}

              {(isAccessories || isAdmin) && (
                <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid #e5e7eb' }}>
                  <ActionForm action={recordAccessoriesWork} label="Save Checklist & Stock Status">
                    <input type="hidden" name="booking" value={id} />
                    <input type="hidden" name="operation" value={randomUUID()} />
                    <input type="hidden" name="revision" value={b.revision} />
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px', fontSize: '13px' }}>
                      <label>
                        Stock Status
                        <select name="stock_status" defaultValue={accessoriesRecord?.stock_status || 'full_stock'} style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }}>
                          <option value="full_stock">Full Stock (All fitted)</option>
                          <option value="partial_stock">Partial Stock (Available fitted)</option>
                        </select>
                      </label>
                      <label>
                        Items JSON
                        <input
                          name="items_json"
                          defaultValue={
                            accessoriesRecord?.items
                              ? JSON.stringify(accessoriesRecord.items)
                              : JSON.stringify([
                                  { name: 'Toyota Genuine 7D Floor Mats', part_no: 'PZ001-0K001', qty: 1, fitted: true },
                                  { name: 'Mud Flaps Set', part_no: 'PZ002-0K002', qty: 1, fitted: true },
                                ])
                          }
                          style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)', fontFamily: 'monospace' }}
                        />
                      </label>
                    </div>
                  </ActionForm>
                </div>
              )}
            </div>

            {/* 2. Commercial Bill & Margin */}
            <div className={styles.boCard}>
              <h3>
                <span>2. Commercial Bill &amp; Profit Margin</span>
                <span className={accessoriesRecord?.margin_signed ? styles.badgePassed : accessoriesRecord?.bill_number ? styles.badgeBlue : styles.badgePending}>
                  {accessoriesRecord?.margin_signed ? 'Margin Signed' : accessoriesRecord?.bill_number ? 'Awaiting Margin Sign-off' : 'Unbilled'}
                </span>
              </h3>
              {accessoriesRecord?.bill_number ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '12px', fontSize: '13px' }}>
                    <div><span className={dossier.kvLabel}>Bill No.</span><strong>{accessoriesRecord.bill_number}</strong></div>
                    <div><span className={dossier.kvLabel}>Total Billed</span><strong>Rs. {Number(accessoriesRecord.total_bill_amount || 0).toLocaleString('en-IN')}</strong></div>
                    <div><span className={dossier.kvLabel}>Dealer Cost</span><span>Rs. {Number(accessoriesRecord.cost_amount || 0).toLocaleString('en-IN')}</span></div>
                    <div><span className={dossier.kvLabel}>Profit / Margin</span><strong style={{ color: '#166534' }}>Rs. {Number(accessoriesRecord.profit_loss_amount || 0).toLocaleString('en-IN')} ({accessoriesRecord.margin_percentage || 0}%)</strong></div>
                  </div>
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                    {accessoriesBillDoc && (
                      <DocumentPreviewModal documentId={accessoriesBillDoc.id} label="View Bill PDF" title={`Accessories Bill — ${accessoriesRecord.bill_number}`} subtitle="" />
                    )}
                    {!accessoriesRecord.margin_signed && (isAccessories || isSM || isAdmin) && (
                      <ActionForm action={signAccessoriesMargin} label="Sign Off Profit Margin">
                        <input type="hidden" name="booking" value={id} />
                        <input type="hidden" name="operation" value={randomUUID()} />
                        <input type="hidden" name="revision" value={b.revision} />
                      </ActionForm>
                    )}
                  </div>
                </div>
              ) : (isAccessories || isAdmin) ? (
                <ActionForm action={recordAccessoriesBill} label="Record Accessory Bill">
                  <input type="hidden" name="booking" value={id} />
                  <input type="hidden" name="operation" value={randomUUID()} />
                  <input type="hidden" name="revision" value={b.revision} />
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px', fontSize: '13px' }}>
                    <label>Bill Number <input name="bill_number" type="text" required placeholder="e.g. ACC-INV-2026-10492" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Bill Date <input name="bill_date" type="date" required defaultValue={new Date().toISOString().split('T')[0]} style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Parts (Rs.) <input name="parts_amount" type="number" step="1" defaultValue="42000" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Labour (Rs.) <input name="labour_amount" type="number" step="1" defaultValue="3500" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Total (Rs.) <input name="total_amount" type="number" step="1" required defaultValue="45500" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Cost (Rs.) <input name="cost_amount" type="number" step="1" defaultValue="36000" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                  </div>
                  <label style={{ display: 'block', margin: '10px 0 12px', fontSize: '13px' }}>
                    Bill Copy (PDF / JPEG)
                    <input name="bill_file" type="file" accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} />
                  </label>
                </ActionForm>
              ) : (
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>Awaiting Accessories commercial bill.</p>
              )}
            </div>

            {/* 3. Direct Sync to Accounts & Finance */}
            <div className={styles.boCard}>
              <h3><span>3. Accounts &amp; Finance Sync</span></h3>
              {accessoriesRecord?.margin_signed ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <p style={{ margin: 0, fontSize: '13px', color: '#166534', fontWeight: 600 }}>
                    Margin signed off — accessory bill is synced directly to Accounts Final Closure &amp; Finance Month-End.
                  </p>
                  {((accessoriesRecord?.status === 'billed' && (isSO || isAdmin)) ||
                    (accessoriesRecord?.status === 'submitted_so' && (isBO || isAdmin))) && (
                    <details style={{ border: 'none', padding: 0 }}>
                      <summary style={{ fontSize: '12.5px', color: 'var(--muted)', cursor: 'pointer' }}>
                        Optional physical paper bill transit check
                      </summary>
                      <div style={{ marginTop: '8px' }}>
                        {accessoriesRecord.status === 'billed' && (isSO || isAdmin) ? (
                          <ActionForm action={submitAccessoriesToBO} label="Mark Physical Bill Collected (SO → BO)" secondary>
                            <input type="hidden" name="booking" value={id} />
                            <input type="hidden" name="operation" value={randomUUID()} />
                            <input type="hidden" name="revision" value={b.revision} />
                          </ActionForm>
                        ) : (
                          <ActionForm action={forwardAccessoriesToAccounts} label="Mark Physical Bill Delivered (BO → Accounts)" secondary>
                            <input type="hidden" name="booking" value={id} />
                            <input type="hidden" name="operation" value={randomUUID()} />
                            <input type="hidden" name="revision" value={b.revision} />
                          </ActionForm>
                        )}
                      </div>
                    </details>
                  )}
                </div>
              ) : (
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
                  Available once commercial accessory bill is recorded and margin is signed off.
                </p>
              )}
            </div>
          </div>
        ),
      });
    }

    // 5. Delivery & Archive Card & Tab
    if (deliveryRecord?.financial_closure_at || deliveryRecord) {
      overviewCards.push({
        tabId: 'delivery',
        title: 'Security Gate Pass, Delivery & Archive',
        description: 'Gate exit pass, customer vehicle handover, file return to Accounts, and archive.',
        statusLabel:
          deliveryRecord?.status === 'archived'
            ? 'Archived'
            : deliveryRecord?.delivered_at
            ? 'Delivered'
            : deliveryRecord?.gate_pass_no
            ? 'Gate Pass Ready'
            : 'Ready for Gate Pass',
        statusTone: deliveryRecord?.status === 'archived' || isDeliveredDone ? 'done' : 'active',
        meta: deliveryRecord?.sm_gate_pass_approved_at || deliveryRecord?.gate_pass_no
          ? `Gate Pass #${deliveryRecord.sm_gate_pass_no || deliveryRecord.gate_pass_no}${deliveryRecord.archive_location ? ` · ${deliveryRecord.archive_location}` : ''}`
          : 'Cleared by Accounts — awaiting SM 1-Page Gate Pass',
      });

      tabs.push({
        id: 'delivery',
        label: 'Delivery & Archive',
        dotTone: deliveryRecord?.status === 'archived' ? 'done' : 'active',
        content: (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* 1. Gate Pass */}
            <div className={styles.boCard}>
              <h3>
                <span>1. Showroom Gate Pass (1-Page Format)</span>
                <span className={deliveryRecord?.sm_gate_pass_approved_at || deliveryRecord?.gate_pass_no ? styles.badgePassed : styles.badgePending}>
                  {deliveryRecord?.sm_gate_pass_approved_at || deliveryRecord?.gate_pass_no ? 'Approved ✓' : 'Pending SM'}
                </span>
              </h3>
              {deliveryRecord?.sm_gate_pass_approved_at || deliveryRecord?.gate_pass_no ? (
                <div>
                  <p style={{ fontSize: '13px', margin: '0 0 10px' }}>
                    <strong>{deliveryRecord.sm_gate_pass_no || deliveryRecord.gate_pass_no}</strong>
                    {deliveryRecord.sm_gate_pass_approved_by_name ? ` · SM Approved: ${deliveryRecord.sm_gate_pass_approved_by_name}` : ''}
                    {deliveryRecord.gate_pass_issued_at ? ` · Gate Officer: ${deliveryRecord.security_officer_name || 'Main Gate'} · Odo: ${deliveryRecord.odometer_reading || 15} km` : ''}
                  </p>
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                    <Link href={`/bookings/${b.id}/print-gate-pass${asQuery}`} target="_blank" className={styles.secondaryAction}>
                      View / Print 1-Page Gate Pass
                    </Link>
                    {gatePassDoc && (
                      <DocumentPreviewModal documentId={gatePassDoc.id} label="View Scanned Pass" title={`Gate Pass ${deliveryRecord.gate_pass_no}`} subtitle="" />
                    )}
                  </div>
                </div>
              ) : isSecurity || isAdmin ? (
                <ActionForm action={issueGatePass} label="Issue Security Gate Pass">
                  <input type="hidden" name="booking" value={id} />
                  <input type="hidden" name="operation" value={randomUUID()} />
                  <input type="hidden" name="revision" value={b.revision} />
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', fontSize: '13px', marginBottom: '10px' }}>
                    <label>Gate Pass No. <input name="gate_pass_no" type="text" required placeholder="e.g. GP-NT-2026-1049" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Security Officer <input name="officer_name" type="text" required defaultValue="Babu K. (Gate Security)" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Odometer (km) <input name="odometer" type="number" step="1" defaultValue="18" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                  </div>
                  <label style={{ display: 'block', margin: '8px 0 10px', fontSize: '13px' }}>
                    Signed Gate Pass Copy (Optional)
                    <input name="gate_pass_file" type="file" accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} />
                  </label>
                </ActionForm>
              ) : (
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>Awaiting Security Officer gate pass issuance.</p>
              )}
            </div>

            {/* 2. Customer Handover */}
            <div className={styles.boCard}>
              <h3>
                <span>2. Vehicle Delivery Handover</span>
                <span className={deliveryRecord?.delivered_at ? styles.badgePassed : styles.badgePending}>
                  {deliveryRecord?.delivered_at ? 'Delivered' : 'Pending'}
                </span>
              </h3>
              {deliveryRecord?.delivered_at ? (
                <div>
                  <p style={{ fontSize: '13px', margin: 0 }}>
                    Delivered to <strong>{deliveryRecord.recipient_name}</strong> ({deliveryRecord.recipient_relationship || 'Self'}) on{' '}
                    {new Date(deliveryRecord.delivered_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                  </p>
                  {deliveryDoc && (
                    <div style={{ marginTop: '10px' }}>
                      <DocumentPreviewModal documentId={deliveryDoc.id} label="View Delivery Ack" title="Delivery Acknowledgment" subtitle="" />
                    </div>
                  )}
                </div>
              ) : deliveryRecord?.gate_pass_no && (isSO || isBO || isSecurity || isAdmin) ? (
                <ActionForm action={recordVehicleDelivery} label="Record Vehicle Delivery">
                  <input type="hidden" name="booking" value={id} />
                  <input type="hidden" name="operation" value={randomUUID()} />
                  <input type="hidden" name="revision" value={b.revision} />
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', fontSize: '13px', marginBottom: '10px' }}>
                    <label>Recipient Name <input name="recipient_name" type="text" required defaultValue={data.registration_name || data.customer_name || 'Customer'} style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} /></label>
                    <label>Relationship
                      <select name="relationship" defaultValue="Self" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }}>
                        <option value="Self">Self</option>
                        <option value="Spouse">Spouse</option>
                        <option value="Family Member">Family Member</option>
                        <option value="Authorized Representative">Authorized Representative</option>
                      </select>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '20px' }}>
                      <input type="checkbox" name="keys_handed_over" defaultChecked /> Keys &amp; Kit Handed Over
                    </label>
                  </div>
                  <input name="notes" type="text" defaultValue="Keys, manual, and FASTag verified." style={{ display: 'block', width: '100%', marginBottom: '10px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }} />
                </ActionForm>
              ) : (
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>Requires gate pass before vehicle handover.</p>
              )}
            </div>

            {/* 3. File Return & Archive */}
            <div className={styles.boCard}>
              <h3>
                <span>3. File Return &amp; Final Archive</span>
                <span className={deliveryRecord?.status === 'archived' ? styles.badgePassed : styles.badgePending}>
                  {deliveryRecord?.status === 'archived' ? 'Archived' : deliveryRecord?.security_file_returned_at ? 'Ready to Archive' : 'In Transit'}
                </span>
              </h3>
              {deliveryRecord?.status === 'archived' ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                  <p style={{ margin: 0, fontSize: '13px', color: '#166534' }}>
                    Archived at <strong>{deliveryRecord.archive_location}</strong>
                  </p>
                  <Link href={`/bookings/${b.id}/print-archive-label`} target="_blank" className={styles.secondaryAction}>
                    Print Archive Label (QR)
                  </Link>
                </div>
              ) : deliveryRecord?.security_file_returned_at && (isAccounts || isAdmin) ? (
                <ActionForm action={recordFinalArchive} label="Audit Originals & Archive File">
                  <input type="hidden" name="booking" value={id} />
                  <input type="hidden" name="operation" value={randomUUID()} />
                  <input type="hidden" name="revision" value={b.revision} />
                  <input
                    name="location"
                    type="text"
                    required
                    defaultValue={`Rack B4 / Shelf 3 / File-${b.id.slice(0, 6)}`}
                    style={{ display: 'block', width: '100%', marginBottom: '8px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)' }}
                  />
                  <input
                    type="hidden"
                    name="audit_json"
                    value={JSON.stringify({ obf_original: true, kyc_aadhaar_pan: true, insurance_policy_copy: true, commercial_tax_invoice: true, road_tax_challan: true, form20_signed: true, gate_pass_copy: true })}
                  />
                </ActionForm>
              ) : deliveryRecord?.delivered_at && (isSecurity || isAdmin) ? (
                <ActionForm action={returnFileToAccounts} label="Security: Return Physical File to Accounts">
                  <input type="hidden" name="booking" value={id} />
                  <input type="hidden" name="operation" value={randomUUID()} />
                  <input type="hidden" name="revision" value={b.revision} />
                </ActionForm>
              ) : (
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>Awaiting vehicle delivery and physical folder return.</p>
              )}
            </div>
          </div>
        ),
      });
    }
  }

  return (
    <>
      <div className={dossier.headerWrap}>
        <Link href={backHrefForViewer} className={dossier.backLink}>
          {backLabelForViewer}
        </Link>

        <div className={dossier.titleRow}>
          <div className={dossier.titleGroup}>
            <div className={dossier.titleLine}>
              <h1>{data.customer_name || 'Booking file'}</h1>
              <RegistrationTypePill type={data.registration_type} showMissing />
              <SpecialRequestBadge
                active={Boolean(submission.data?.tl_special_request)}
                notes={submission.data?.tl_special_request_notes}
              />
              {isSOView && !editable ? (
                <span className={`${dossier.statusPill} ${soStagePill.toneClass}`}>
                  {soStagePill.label}
                </span>
              ) : (
                <>
                  {hasTlSeal && (
                    <span
                      className={`${dossier.statusPill} ${dossier.statusPillGreen}`}
                      title={[
                        `Signed by ${submission.data?.tl_approver_name || 'Team Leader'}`,
                        submission.data?.tl_approved_at
                          ? new Date(submission.data.tl_approved_at).toLocaleString('en-IN', {
                              timeZone: 'Asia/Kolkata',
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })
                          : '',
                        submission.data?.tl_confirmed_delivery_date
                          ? `Delivery: ${submission.data.tl_confirmed_delivery_date}`
                          : '',
                        allocationRef ? `VIN: ${allocationRef}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    >
                      ✓ TL Verified{allocationRef ? ` · ${allocationRef}` : ''}
                    </span>
                  )}
                  {hasSmSeal && (
                    <span
                      className={`${dossier.statusPill} ${dossier.statusPillBlue}`}
                      title={[
                        `Signed by ${submission.data?.allocator_name || submission.data?.sm_approver_name || 'Sales Manager'}`,
                        submission.data?.allocated_at
                          ? new Date(submission.data.allocated_at).toLocaleString('en-IN', {
                              timeZone: 'Asia/Kolkata',
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    >
                      ✓ Sales Approved
                    </span>
                  )}
                </>
              )}
            </div>
            <div className={dossier.subtitle}>
              <span className={dossier.orderCode}>Order ID: {data.booking_number || 'Pending'}</span>
              {isSOView && !editable && soStage !== 'intake' && allocationRef ? (
                <span className={dossier.orderCode}>VIN: {allocationRef}</span>
              ) : null}
            </div>
          </div>

          <div className={dossier.headerActions}>
            {showRegistrationModalForViewer && (
              <RegistrationFlowModal
                key={`reg-top-${id}`}
                bookingId={id}
                revision={b.revision}
                orderNumber={data.booking_number || id.slice(0, 8)}
                customerLabel={data.customer_name || 'Customer'}
                canOpen
                canEdit={canEditRegistration}
                isManagerView={isSM}
                compactButtonOnly
                defaultOpen={query.open === 'registration'}
                unlocked={registrationUnlocked}
                unlockReason={registrationUnlockReason}
                stage1SavedAt={submission.data?.registration_stage1_saved_at}
                stage2SavedAt={submission.data?.registration_stage2_saved_at}
                editedBySmName={submission.data?.registration_edited_by_sm_name}
                sentToTlAt={submission.data?.registration_sent_to_tl_at}
                tlVerifiedAt={submission.data?.registration_tl_verified_at}
                tlVerifierName={submission.data?.registration_tl_verifier_name}
                tlComments={submission.data?.registration_tl_comments}
                sentToSmAt={submission.data?.registration_sent_to_sm_at}
                canSendToTl={Boolean((isSO && own) || isAdmin)}
                defaultStage1={regStage1Defaults}
                defaultStage2={regStage2Defaults}
                aadhaarDoc={aadhaarDoc ? { id: aadhaarDoc.id, filename: aadhaarDoc.filename, version: aadhaarDoc.version } : null}
                panDoc={panDoc ? { id: panDoc.id, filename: panDoc.filename, version: panDoc.version } : null}
                customerPhotoDoc={customerPhotoDoc ? { id: customerPhotoDoc.id, filename: customerPhotoDoc.filename, version: customerPhotoDoc.version } : null}
                dlDoc={dlDoc ? { id: dlDoc.id, filename: dlDoc.filename, version: dlDoc.version } : null}
                verifiedPayments={verifiedRegPayments}
                accessoriesBillB={Number(accessoriesRecord?.total_bill_amount || 0)}
                discountMatrices={discountMatrices}
                bankSuggestions={draftSuggestions.financier_name}
                branchSuggestions={draftSuggestions.financier_branch}
                asRole={asParam || (isSM ? 'sm' : 'so')}
              />
            )}
            {!editable && !(isSOView && soStage === 'intake') && (
              <HierarchicalPaymentTracker
                bookingId={id}
                financeType={submission.data?.finance_type}
                outerFinanceBank={submission.data?.outer_finance_bank}
                payments={payments}
                canRecordChunks={canRecordPaymentChunks && !(isSOView && soStage === 'delivery')}
              />
            )}
            {(ledgerViewerRole === 'Finance' || ledgerViewerRole === 'Accounts' || ledgerViewerRole === 'Admin') && (
              <CustomerFileLedgerModal label="Audit Ledger" {...scopedLedgerProps} />
            )}
            <ObfPreviewModal
              booking={b}
              advancePayment={advancePayment}
              submission={isSOView && soStage === 'intake' ? null : submission.data}
            />
            {showDeliveryScheduleForViewer && (
              <DeliveryScheduleModalButton
                bookingId={id}
                revision={b.revision}
                customerName={savedRegS1?.customer_name || data.customer_name || 'Customer'}
                orderNumber={data.booking_number || id.slice(0, 8)}
                modelLabel={[savedRegS1?.model || data.model, savedRegS1?.suffix || data.suffix_1].filter(Boolean).join(' ')}
                currentDate={savedRegS1?.delivery_date || submission.data?.tl_confirmed_delivery_date || data.likely_delivery_date || ''}
                currentTime={
                  savedRegS1?.delivery_time ||
                  submission.data?.tl_confirmed_delivery_time ||
                  ((b.data as Record<string, unknown>)?.delivery_time as string | undefined) ||
                  ''
                }
                asRole={asParam || (isSM ? 'sm' : isTL ? 'tl' : 'so')}
              />
            )}
            {!isSOView && <VersionHistoryModal history={history.data || []} currentRevision={b.revision} />}
            {primaryWorkbench && (
              <Link href={primaryWorkbench.href} className={dossier.primaryBenchBtn}>
                {primaryWorkbench.label}
              </Link>
            )}
          </div>
        </div>
      </div>

      {isGatePassFrozen && (
        <FrozenFileBanner
          bookingId={b.id}
          passNo={frozenPassNo}
          approvedAt={deliveryRecord?.sm_gate_pass_approved_at}
          approvedBy={deliveryRecord?.sm_gate_pass_approved_by_name}
          asParam={asParam || (isSOView ? 'so' : undefined)}
          canPreviewGatePass={Boolean(isSOView || isSM || isAccounts || isBO || isSecurity || isAdmin)}
        />
      )}

      {/* Compact Pipeline Strip (hidden for post-draft SO view to avoid UI noise) */}
      {!(isSOView && !editable) && (
        <div className={dossier.pipelineStrip} aria-label="Booking progress">
          {(() => {
            let lastProgressedIdx = -1;
            pipelineSteps.forEach((s, idx) => {
              if (s.done || s.current) lastProgressedIdx = idx;
            });
            return pipelineSteps.map((step, idx) => {
              const isSkipped =
                step.state === 'Returned' || (!step.done && !step.current && idx < lastProgressedIdx);
              const stateClass = step.done
                ? dossier.stepDone
                : isSkipped
                ? dossier.stepSkipped
                : step.current
                ? dossier.stepCurrent
                : dossier.stepPending;
              return (
                <div key={step.label} className={`${dossier.stepItem} ${stateClass}`}>
                  <span className={dossier.stepLabel}>{step.label}</span>
                  <span className={dossier.stepState}>{isSkipped && step.state === 'Waiting' ? 'Skipped' : step.state}</span>
                </div>
              );
            });
          })()}
        </div>
      )}

      {/* Cashier return or verified notices */}
      {b.state === 'draft' && b.cashier_return_reason && (
        <div style={{ padding: '14px 18px', background: '#fff1f2', border: '1px solid #fecdd3', borderRadius: '8px', marginBottom: '20px', color: '#991b1b' }}>
          <strong style={{ fontSize: '14px', display: 'block', marginBottom: '2px' }}>
            Returned by Cashier for correction
          </strong>
          <p style={{ margin: '0', fontSize: '13px' }}>
            &ldquo;{b.cashier_return_reason}&rdquo;
          </p>
        </div>
      )}

      {b.state === 'draft' && hasVerifiedCashierReceipt && !b.cashier_return_reason && (
        <div style={{ padding: '14px 18px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', marginBottom: '20px', color: '#166534' }}>
          <strong style={{ fontSize: '14px', display: 'block', marginBottom: '2px' }}>
            Cashier Verified &amp; Returned to SO — Official Receipt{advancePayment?.receipt_no ? ` #${advancePayment.receipt_no}` : ''} Attached
          </strong>
          <span style={{ fontSize: '13px' }}>
            Confirm KYC documents (Aadhaar &amp; PAN) below and trigger Send to TL.
          </span>
        </div>
      )}

      {/* Returned for correction notice */}
      {b.state === 'draft' && latestReturn && (
        <div style={{ padding: '14px 18px', background: '#fff1f2', border: '1px solid #fecdd3', borderRadius: '8px', marginBottom: '20px', color: '#991b1b' }}>
          <strong style={{ fontSize: '14px', display: 'block', marginBottom: '2px' }}>
            {latestReturn.reason?.startsWith('SM Discount Revision:')
              ? 'Returned by Sales Manager for revision'
              : 'Returned by Team Leader for correction'}
          </strong>
          <p style={{ margin: '0', fontSize: '13px' }}>
            &ldquo;{latestReturn.reason?.replace(/^SM Discount Revision:\s*/, '')}&rdquo;
          </p>
          <small style={{ color: 'var(--muted)', display: 'block', marginTop: '4px' }}>
            {new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(latestReturn.occurred_at))}
          </small>
        </div>
      )}

      {/* Vehicle Change Request Status Notice */}
      {pendingVehicleChange ? (
        <div style={{ padding: '14px 18px', background: '#fff5f5', border: '1px solid #fecdd3', borderRadius: '8px', marginBottom: '20px', color: '#9f1239', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div>
            <strong style={{ fontSize: '14px', display: 'block', marginBottom: '2px' }}>
              Vehicle Change Pending TL Approval — Current vehicle stays active until approved
            </strong>
            <span style={{ fontSize: '13px' }}>
              Requested: <strong>{[pendingVehicleChange.new_model, pendingVehicleChange.new_suffix, pendingVehicleChange.new_colour].filter(Boolean).join(' · ')}</strong>
              {pendingVehicleChange.reason ? ` (${pendingVehicleChange.reason})` : ''}
            </span>
          </div>
          <DocumentPreviewModal
            documentId={pendingVehicleChange.proof_document_id}
            label="Customer Letter"
            title="Customer Proof Letter for Vehicle Change"
            subtitle={`${pendingVehicleChange.prev_model} → ${pendingVehicleChange.new_model}`}
          />
        </div>
      ) : latestVehicleChange && latestVehicleChange.status === 'approved' ? (
        <div style={{ padding: '12px 18px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', marginBottom: '18px', color: '#166534', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '13px' }}>
            <strong>Vehicle Change Approved by TL ({latestVehicleChange.reviewed_by_name || 'TL'}):</strong>{' '}
            {[latestVehicleChange.prev_model, latestVehicleChange.prev_suffix, latestVehicleChange.prev_colour].filter(Boolean).join(' · ')} →{' '}
            <strong>{[latestVehicleChange.new_model, latestVehicleChange.new_suffix, latestVehicleChange.new_colour].filter(Boolean).join(' · ')}</strong>
          </span>
          <DocumentPreviewModal
            documentId={latestVehicleChange.proof_document_id}
            label="Proof Letter"
            title="Approved Customer Vehicle Change Letter"
          />
        </div>
      ) : latestVehicleChange && latestVehicleChange.status === 'rejected' ? (
        <div style={{ padding: '12px 18px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', marginBottom: '18px', color: '#92400e', fontSize: '13px' }}>
          <strong>Vehicle Change Request Rejected by TL:</strong> {latestVehicleChange.review_notes || 'Original vehicle retained.'}
        </div>
      ) : null}

      {/* Editable Draft View vs Clean Read-Only Dossier Summary */}
      {editable ? (
        <>
          <DraftEditor
            suggestions={draftSuggestions}
            key={`details-${b.revision}`}
            data={data}
            id={id}
            revision={b.revision}
            editable
            soName={b.so_name}
            scopes={draftScopes}
            canRequestVehicleChange={Boolean(own) && b.state !== 'archived'}
            hasPendingVehicleChange={Boolean(pendingVehicleChange)}
            discountMatrices={discountMatrices}
          />
          <BookingDocuments
            booking={id}
            revision={b.revision}
            documents={docs.data}
            editable
            owner={{
              name: data.registration_name?.trim() ? data.registration_name : data.customer_name || '',
              address: data.registration_address?.trim() ? data.registration_address : data.communication_address || '',
              pin: data.registration_pin?.trim() ? data.registration_pin : data.pin || '',
            }}
          />
          <DealDiscountEditor
            key={`deal-${b.revision}`}
            data={data}
            id={id}
            revision={b.revision}
            editable
            suggestions={draftSuggestions}
            scopes={draftScopes}
            discountMatrices={discountMatrices}
          />
          <AdvancePaymentSection
            bookingId={id}
            bookingNumber={data.booking_number}
            revision={b.revision}
            payment={advancePayment}
            isSentToCashier={Boolean(advancePayment)}
            editable
            bookingState={b.state}
            missingFields={missing}
          />
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '32px 0 24px', width: '100%' }}>
            {(() => {
              const hasAadhaar = validDraftAadhaar;
              const hasPan = validDraftPan;
              const missingAadhaar = !hasAadhaar;
              const missingPan = !hasPan;
              const missingDocs = missingAadhaar || missingPan;
              const noPayment = !advancePayment;
              const awaitingCashier = Boolean(
                advancePayment && (advancePayment.status !== 'verified' || !advancePayment.receipt_document_id),
              );
              const sendDisabled = missing.length > 0 || missingDocs || noPayment || awaitingCashier;

              const sendLabel =
                missing.length > 0
                  ? 'Complete Missed Details'
                  : noPayment
                  ? 'Send to Cashier for Receipt'
                  : awaitingCashier
                  ? 'Awaiting Cashier Receipt'
                  : missingAadhaar && missingPan
                  ? 'Attach Aadhaar & PAN'
                  : missingAadhaar
                  ? 'Attach Aadhaar'
                  : missingPan
                  ? 'Attach PAN'
                  : 'Send to TL';

              return (
                <SendToTLConfirm
                  bookingId={id}
                  revision={b.revision}
                  orderNumber={data.booking_number}
                  customerName={data.customer_name}
                  vehicleLabel={[data.model, data.suffix_1, data.colour_1].filter(Boolean).join(' ')}
                  vin={allocationRef || null}
                  receiptNo={advancePayment?.receipt_no}
                  advanceAmount={advancePayment?.amount}
                  disabled={sendDisabled}
                  disabledLabel={sendLabel}
                />
              );
            })()}
          </div>
        </>
      ) : isSOView && soStage === 'intake' ? (
        <>
          <div className={dossier.soStage1Split}>
            <section className={dossier.soStage1Panel} aria-label="Booking and customer details">
              <div className={dossier.soStage1PanelHead}>
                <h2>Booking &amp; Customer Details</h2>
                <span className={dossier.kvMuted} style={{ fontSize: '12px' }}>
                  {[
                    data.booking_date ? `Booked ${data.booking_date}` : '',
                    data.enquiry_number ? `Enq ${data.enquiry_number}` : '',
                    data.customer_code ? `CTDMS #${data.customer_code}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Intake record'}
                </span>
              </div>

              <div className={dossier.soStage1FieldGrid}>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Customer</span>
                  <div className={dossier.kvValue}>{data.customer_name || '—'}</div>
                  {data.contact_person && data.contact_person !== data.customer_name && (
                    <div className={dossier.soEssentialSub}>Contact: {data.contact_person}</div>
                  )}
                </div>

                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Mobile &amp; Email</span>
                  <div className={dossier.kvValue}>{data.mobile || '—'}</div>
                  {data.email && <div className={dossier.soEssentialSub}>{data.email}</div>}
                </div>

                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Communication Address</span>
                  <div className={dossier.kvValue}>
                    {[data.communication_address, data.pin ? `PIN ${data.pin}` : ''].filter(Boolean).join(', ') || '—'}
                  </div>
                </div>

                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Booked Vehicle</span>
                  <div className={dossier.kvValue}>
                    {[data.model, data.suffix_1, data.colour_1].filter(Boolean).join(' · ') || '—'}
                  </div>
                  {data.interior_colour && (
                    <div className={dossier.soEssentialSub}>Interior: {data.interior_colour}</div>
                  )}
                </div>

                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Registration &amp; Billing</span>
                  <div className={dossier.kvValue}>
                    {data.registration_type === 'temporary' ? 'Temporary' : 'Permanent'}
                    {data.gst_billing === 'yes' ? ' · GST Billing' : ''}
                  </div>
                  {data.registration_name && data.registration_name !== data.customer_name && (
                    <div className={dossier.soEssentialSub}>Reg Name: {data.registration_name}</div>
                  )}
                </div>

                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Purchase &amp; Sales Team</span>
                  <div className={dossier.kvValue}>
                    {data.purchase_mode === 'cash'
                      ? 'Cash'
                      : data.purchase_mode === 'own_finance'
                      ? 'Outer Finance'
                      : data.purchase_mode === 'in_house_finance'
                      ? 'In-House Finance'
                      : 'Finance Pending'}
                    {data.financier_name ? ` · ${data.financier_name}` : ''}
                  </div>
                  <div className={dossier.soEssentialSub}>
                    {[b.so_name || 'Sales Officer', data.tl_name ? `TL: ${data.tl_name}` : ''].filter(Boolean).join(' · ')}
                  </div>
                </div>
              </div>

              {data.special_request && (
                <div style={{ paddingTop: '8px', borderTop: '1px solid #f1f5f9', fontSize: '12.5px', color: '#92400e' }}>
                  <strong>Special Request:</strong> {data.special_request}
                </div>
              )}
            </section>

            <section className={dossier.soStage1Panel} aria-label="Cashier first payment">
              <div className={dossier.soStage1PanelHead}>
                <h2>First Payment (Advance)</h2>
                <span
                  className={`${dossier.statusPill} ${
                    hasVerifiedCashierReceipt || !['draft', 'cashier_review'].includes(b.state)
                      ? dossier.statusPillGreen
                      : dossier.statusPillAmber
                  }`}
                >
                  {hasVerifiedCashierReceipt || !['draft', 'cashier_review'].includes(b.state)
                    ? '✓ Cashier Verified'
                    : b.state === 'cashier_review'
                    ? 'With Cashier'
                    : 'Pending'}
                </span>
              </div>

              <div className={dossier.soStage1PayGrid}>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Advance Amount</span>
                  <div className={dossier.kvValue}>
                    {advancePayment
                      ? `Rs. ${Number(advancePayment.amount || 0).toLocaleString('en-IN')}`
                      : hasVerifiedCashierReceipt || !['draft', 'cashier_review'].includes(b.state)
                      ? 'Advance Verified'
                      : 'Pending'}
                  </div>
                </div>

                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Payment Mode</span>
                  <div className={dossier.kvValue}>
                    {advancePayment?.payment_method ? advancePayment.payment_method.toUpperCase() : '—'}
                  </div>
                </div>

                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Reference No.</span>
                  <div className={dossier.kvValue}>{advancePayment?.reference_no || '—'}</div>
                </div>

                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Receipt No.</span>
                  <div className={dossier.kvValue}>
                    {advancePayment?.receipt_no
                      ? `#${advancePayment.receipt_no}`
                      : advanceReceiptDoc
                      ? 'Attached'
                      : 'Pending'}
                  </div>
                </div>
              </div>

              {advancePayment?.verified_at && (
                <div className={dossier.soEssentialSub}>
                  Verified on{' '}
                  {new Intl.DateTimeFormat('en-IN', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                    timeZone: 'Asia/Kolkata',
                  }).format(new Date(advancePayment.verified_at))}
                </div>
              )}

              <div className={dossier.soStage1Actions}>
                {advanceReceiptDoc ? (
                  <DocumentPreviewModal
                    documentId={advanceReceiptDoc.id}
                    label="View Cashier Receipt"
                    title={`Official Advance Receipt${advancePayment?.receipt_no ? ` — #${advancePayment.receipt_no}` : ''}`}
                    subtitle={data.customer_name || ''}
                    className={dossier.soDocPillBtn}
                  />
                ) : null}
                {advanceSlipDoc ? (
                  <DocumentPreviewModal
                    documentId={advanceSlipDoc.id}
                    label="View Customer Slip"
                    title="Submitted Booking Advance Slip"
                    subtitle={data.customer_name || ''}
                    className={dossier.soDocPillBtn}
                  />
                ) : null}
                {!advanceReceiptDoc && !advanceSlipDoc && (
                  <span className={dossier.kvMuted} style={{ fontSize: '12.5px' }}>
                    No receipt file attached yet.
                  </span>
                )}
              </div>
            </section>
          </div>

          <section className={dossier.summaryCard} aria-label="Booking KYC documents">
            <div className={dossier.summaryHead}>
              <h2>KYC Documents</h2>
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  color: aadhaarDoc && panDoc ? '#166534' : '#9a5b08',
                }}
              >
                {aadhaarDoc && panDoc ? '✓ Aadhaar & PAN Verified' : 'KYC Incomplete'}
              </span>
            </div>

            <div className={dossier.flatDocGrid}>
              {[
                { label: 'Customer Photo', doc: customerPhotoDoc },
                { label: 'Aadhaar Card', doc: aadhaarDoc },
                { label: 'PAN Card', doc: panDoc },
                { label: 'Driving Licence', doc: dlDoc },
                ...extraKycDocs
                  .filter(doc => doc.kind !== 'driving_licence')
                  .map(doc => ({ label: kycKindLabel(doc.kind), doc })),
              ].map(({ label, doc }) =>
                doc ? (
                  <DocumentPreviewModal
                    key={`${label}-${doc.id}`}
                    documentId={doc.id}
                    label={`Preview ${label}`}
                    title={label}
                    subtitle={data.customer_name || ''}
                    className={dossier.kycDocCard}
                  >
                    <div className={dossier.kycDocCardContent}>
                      <div className={dossier.docRowTitle}>
                        <span
                          className={dossier.tabDot}
                          style={{ background: '#16a34a' }}
                          aria-hidden="true"
                        />
                        {label}
                      </div>
                      <div className={dossier.docRowMeta} title={doc.filename}>
                        {doc.filename}
                      </div>
                    </div>
                    <Icon name="eye" className={dossier.kycDocEye} />
                  </DocumentPreviewModal>
                ) : (
                  <div key={label} className={dossier.kycDocCardEmpty}>
                    <div className={dossier.docRowTitle}>
                      <span
                        className={dossier.tabDot}
                        style={{ background: '#d97706' }}
                        aria-hidden="true"
                      />
                      {label}
                    </div>
                    <div className={dossier.docRowMeta}>Not attached</div>
                  </div>
                ),
              )}
            </div>
          </section>

          <section className={dossier.soObfSection} aria-label="OBF Preview">
            <h2 className={dossier.soObfHeading}>OBF Preview</h2>
            <div className={dossier.soObfWrap}>
              <ObfDocumentSheet booking={b} advancePayment={advancePayment} submission={null} />
            </div>
          </section>
        </>
      ) : isSOView && soStage === 'allocation' ? (
        <div className={dossier.soStage1Split}>
          <section className={dossier.soStage1Panel} aria-label="Allocated vehicle and customer">
            <div className={dossier.soStage1PanelHead}>
              <h2>Allocated Customer &amp; Vehicle</h2>
              {!isGatePassFrozen && Boolean(own) && b.state !== 'archived' && (
                <ChangeVehicleModal
                  bookingId={id}
                  currentModel={data.model}
                  currentSuffix={data.suffix_1}
                  currentColour={data.colour_1}
                  currentInterior={data.interior_colour}
                  hasPendingRequest={Boolean(pendingVehicleChange)}
                  compactTrigger
                />
              )}
            </div>

            <div className={dossier.soStage1FieldGrid}>
              <div className={dossier.kvItem}>
                <span className={dossier.kvLabel}>Customer</span>
                <div className={dossier.kvValue}>{data.customer_name || '—'}</div>
                <div className={dossier.soEssentialSub}>{data.mobile || '—'}</div>
              </div>

              <div className={dossier.kvItem}>
                <span className={dossier.kvLabel}>Address</span>
                <div className={dossier.kvValue}>
                  {[data.communication_address, data.pin ? `PIN ${data.pin}` : ''].filter(Boolean).join(', ') || '—'}
                </div>
                {data.email && <div className={dossier.soEssentialSub}>{data.email}</div>}
              </div>

              <div className={dossier.kvItem}>
                <span className={dossier.kvLabel}>Booked Vehicle</span>
                <div className={dossier.kvValue}>
                  {[data.model, data.suffix_1, data.colour_1].filter(Boolean).join(' · ') || '—'}
                </div>
                {data.interior_colour && <div className={dossier.soEssentialSub}>Interior: {data.interior_colour}</div>}
              </div>

              <div className={dossier.kvItem}>
                <span className={dossier.kvLabel}>Allocated VIN</span>
                <div className={allocationRef ? dossier.soEssentialMono : dossier.kvValue}>
                  {allocationRef || 'Pending Stock Match'}
                </div>
                {submission.data?.stock_block_source && (
                  <div className={dossier.soEssentialSub}>
                    {submission.data.stock_block_source === 'stock_blocking_app' ? 'Stock Blocking App' : 'Manual Match'}
                  </div>
                )}
              </div>

              <div className={dossier.kvItem}>
                <span className={dossier.kvLabel}>Registration Preference</span>
                <div className={dossier.kvValue}>
                  {data.registration_type === 'temporary' ? 'Temporary' : 'Permanent'}
                </div>
                {submission.data?.tl_special_request && (
                  <div className={dossier.soEssentialSub} style={{ color: '#b45309' }}>
                    {submission.data.tl_special_request_notes || 'Special Request'}
                  </div>
                )}
              </div>

              <div className={dossier.kvItem}>
                <span className={dossier.kvLabel}>Delivery Schedule</span>
                <div className={dossier.kvValue}>{scheduledDeliveryLabel}</div>
                <div className={dossier.soEssentialSub}>
                  {submission.data?.finance_type === 'in_house'
                    ? 'In-House Finance'
                    : submission.data?.finance_type === 'outer'
                    ? `Outer Finance${submission.data?.outer_finance_bank ? ` · ${submission.data.outer_finance_bank}` : ''}`
                    : submission.data?.finance_type === 'cash'
                    ? 'Cash Purchase'
                    : 'Finance Mode Pending'}
                </div>
              </div>
            </div>
          </section>

          <section className={dossier.soStage1Panel} aria-label="Allocation payment status">
            <div className={dossier.soStage1PanelHead}>
              <h2>Allocation Payments &amp; Unlock</h2>
              <span className={`${dossier.statusPill} ${registrationUnlocked ? dossier.statusPillGreen : dossier.statusPillAmber}`}>
                {registrationUnlocked ? '✓ Registration Unlocked' : 'Awaiting DO / Part Payment'}
              </span>
            </div>

            <div className={dossier.soPayList}>
              {payments.map(p => {
                const pReceipt = p.receipt_document_id ? docsById.get(p.receipt_document_id) : null;
                const pSlip = p.proof_document_id ? docsById.get(p.proof_document_id) : null;
                const pLabel =
                  p.payment_type === 'booking_advance'
                    ? 'Booking Advance'
                    : p.payment_type === 'loan_disbursement'
                    ? 'Bank DO'
                    : p.payment_type === 'margin_money'
                    ? 'Margin Money'
                    : 'Part Payment';
                return (
                  <div key={p.id} className={dossier.soPayRow}>
                    <div>
                      <div className={dossier.soPayRowTitle}>
                        {pLabel} · Rs. {Number(p.amount || 0).toLocaleString('en-IN')}
                      </div>
                      <div className={dossier.soPayRowMeta}>
                        {[
                          p.payment_method ? p.payment_method.toUpperCase() : '',
                          p.reference_no || '',
                          p.status === 'verified'
                            ? `Verified${p.receipt_no ? ` · #${p.receipt_no}` : ''}`
                            : 'Awaiting Cashier',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                    {pReceipt ? (
                      <DocumentPreviewModal
                        documentId={pReceipt.id}
                        label="Receipt"
                        title={`${pLabel} Receipt`}
                        subtitle={data.customer_name || ''}
                        className={dossier.soDocPillBtn}
                      />
                    ) : pSlip ? (
                      <DocumentPreviewModal
                        documentId={pSlip.id}
                        label="Slip"
                        title={`${pLabel} Slip`}
                        subtitle={data.customer_name || ''}
                        className={dossier.soDocPillBtn}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className={dossier.soStage1Actions}>
              <span className={dossier.soEssentialSub} style={{ marginTop: 0 }}>
                Total Cashier-Verified: <strong>Rs. {verifiedTotalAmount.toLocaleString('en-IN')}</strong> ·{' '}
                {registrationUnlocked
                  ? 'Use Move to Registration → above to submit Stage 1 & 2.'
                  : 'Add Bank DO or Part Payment via Payments above to unlock Registration.'}
              </span>
            </div>
          </section>
        </div>
      ) : isSOView && soStage === 'registration' ? (
        <>
          <div className={dossier.soStage1Split}>
            <section className={dossier.soStage1Panel} aria-label="Registered owner and vehicle">
              <div className={dossier.soStage1PanelHead}>
                <h2>Registration Details</h2>
                {!isGatePassFrozen && Boolean(own) && b.state !== 'archived' && (
                  <ChangeVehicleModal
                    bookingId={id}
                    currentModel={data.model}
                    currentSuffix={data.suffix_1}
                    currentColour={data.colour_1}
                    currentInterior={data.interior_colour}
                    hasPendingRequest={Boolean(pendingVehicleChange)}
                    compactTrigger
                  />
                )}
              </div>

              <div className={dossier.soStage1FieldGrid}>
                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Registered Customer</span>
                  <div className={dossier.kvValue}>{savedRegS1?.customer_name || data.customer_name || '—'}</div>
                  {savedRegS1?.relation_designation && <div className={dossier.soEssentialSub}>{savedRegS1.relation_designation}</div>}
                </div>

                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Mobile &amp; PAN</span>
                  <div className={dossier.kvValue}>{savedRegS1?.mobile_aadhaar || data.mobile || '—'}</div>
                  {savedRegS1?.pan_no && <div className={dossier.soEssentialSub}>PAN: {savedRegS1.pan_no}</div>}
                </div>

                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>RTO &amp; Reg Type</span>
                  <div className={dossier.kvValue}>
                    {savedRegS1?.rto_name || (data.registration_type === 'temporary' ? 'Temporary Reg' : 'Permanent Reg')}
                  </div>
                  <div className={dossier.soEssentialSub}>
                    {data.registration_type === 'temporary' ? 'Temporary Registration' : 'Permanent Registration'}
                  </div>
                </div>

                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Vehicle &amp; VIN</span>
                  <div className={dossier.kvValue}>
                    {[savedRegS1?.model || data.model, savedRegS1?.suffix || data.suffix_1, savedRegS1?.colour || data.colour_1]
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </div>
                  <div className={allocationRef ? dossier.soEssentialMono : dossier.soEssentialSub}>
                    {allocationRef ? `VIN: ${allocationRef}` : 'VIN pending'}
                  </div>
                </div>

                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>CTDMS Inv &amp; VAHAN</span>
                  <div className={dossier.kvValue}>{submission.data?.ctdms_invoice_no || 'CTDMS Pending'}</div>
                  <div className={dossier.soEssentialSub}>
                    {prep?.vahan_app_no ? `VAHAN: ${prep.vahan_app_no}` : 'VAHAN pending BO entry'}
                  </div>
                </div>

                <div className={dossier.kvItem}>
                  <span className={dossier.kvLabel}>Scheduled Delivery</span>
                  <div className={dossier.kvValue}>{scheduledDeliveryLabel}</div>
                  {prep?.rto_registration_no && (
                    <div className={dossier.soEssentialMono}>Reg: {prep.rto_registration_no}</div>
                  )}
                </div>
              </div>
            </section>

            <section className={dossier.soStage1Panel} aria-label="Registration verification chain">
              <div className={dossier.soStage1PanelHead}>
                <h2>Stage 1 &amp; 2 Verification</h2>
                <span className={`${dossier.statusPill} ${prep?.bo_stage1_finalised_at ? dossier.statusPillGreen : dossier.statusPillBlue}`}>
                  {prep?.bo_stage1_finalised_at ? '✓ BO Finalised' : 'In Progress'}
                </span>
              </div>

              <div className={dossier.soCheckList}>
                <div className={dossier.soCheckRow}>
                  <span className={dossier.soCheckLabel}>
                    <span
                      className={dossier.tabDot}
                      style={{ background: submission.data?.registration_stage1_saved_at ? '#16a34a' : '#d97706' }}
                      aria-hidden="true"
                    />
                    Stage 1 &amp; 2 Entry (SO)
                  </span>
                  <span className={dossier.soCheckMeta}>
                    {submission.data?.registration_stage1_saved_at ? 'Saved ✓' : 'Open Edit Registration'}
                  </span>
                </div>

                <div className={dossier.soCheckRow}>
                  <span className={dossier.soCheckLabel}>
                    <span
                      className={dossier.tabDot}
                      style={{
                        background: submission.data?.registration_tl_verified_at
                          ? '#16a34a'
                          : submission.data?.registration_sent_to_tl_at
                          ? '#2563eb'
                          : '#94a3b8',
                      }}
                      aria-hidden="true"
                    />
                    TL Registration Check
                  </span>
                  <span className={dossier.soCheckMeta}>
                    {submission.data?.registration_tl_verified_at
                      ? 'Verified ✓'
                      : submission.data?.registration_sent_to_tl_at
                      ? 'With TL'
                      : 'Pending'}
                  </span>
                </div>

                <div className={dossier.soCheckRow}>
                  <span className={dossier.soCheckLabel}>
                    <span
                      className={dossier.tabDot}
                      style={{ background: prep?.bo_stage1_finalised_at || submission.data?.registration_sent_to_sm_at ? '#16a34a' : '#94a3b8' }}
                      aria-hidden="true"
                    />
                    SM Sign-Off
                  </span>
                  <span className={dossier.soCheckMeta}>
                    {prep?.bo_stage1_finalised_at || submission.data?.registration_sent_to_sm_at ? 'Sent / Approved ✓' : 'Pending'}
                  </span>
                </div>

                <div className={dossier.soCheckRow}>
                  <span className={dossier.soCheckLabel}>
                    <span
                      className={dossier.tabDot}
                      style={{ background: prep?.bo_stage1_finalised_at ? '#16a34a' : '#94a3b8' }}
                      aria-hidden="true"
                    />
                    BO Stage 1 Finalised
                  </span>
                  <span className={dossier.soCheckMeta}>
                    {prep?.bo_stage1_finalised_at
                      ? `Finalised${submission.data?.ctdms_invoice_no ? ` · ${submission.data.ctdms_invoice_no}` : ''}`
                      : 'Pending Back Office'}
                  </span>
                </div>
              </div>
            </section>
          </div>
        </>
      ) : isSOView ? (
        <div className={dossier.soStage1Split}>
          <section className={dossier.soStage1Panel} aria-label="Delivery and handover details">
            <div className={dossier.soStage1PanelHead}>
              <h2>Delivery &amp; Handover Details</h2>
              <span className={dossier.kvMuted} style={{ fontSize: '12px' }}>
                {deliveryRecord?.sm_gate_pass_no || deliveryRecord?.gate_pass_no
                  ? `Gate Pass #${deliveryRecord.sm_gate_pass_no || deliveryRecord.gate_pass_no}`
                  : 'Gate Pass Pending SM'}
              </span>
            </div>

            <div className={dossier.soStage1FieldGrid}>
              <div className={dossier.kvItem}>
                <span className={dossier.kvLabel}>Customer</span>
                <div className={dossier.kvValue}>{savedRegS1?.customer_name || data.customer_name || '—'}</div>
                <div className={dossier.soEssentialSub}>
                  {[data.mobile, [data.communication_address, data.pin ? `PIN ${data.pin}` : ''].filter(Boolean).join(', ')]
                    .filter(Boolean)
                    .join(' · ') || '—'}
                </div>
              </div>

              <div className={dossier.kvItem}>
                <span className={dossier.kvLabel}>Vehicle, VIN &amp; Reg</span>
                <div className={dossier.kvValue}>
                  {[data.model, data.suffix_1, data.colour_1].filter(Boolean).join(' · ') || '—'}
                </div>
                <div className={allocationRef ? dossier.soEssentialMono : dossier.soEssentialSub}>
                  {[allocationRef ? `VIN: ${allocationRef}` : '', prep?.rto_registration_no ? `Reg: ${prep.rto_registration_no}` : '']
                    .filter(Boolean)
                    .join(' · ') || 'VIN pending'}
                </div>
              </div>

              <div className={dossier.kvItem}>
                <span className={dossier.kvLabel}>Confirmed Delivery Slot</span>
                <div className={dossier.kvValue}>{scheduledDeliveryLabel}</div>
                <div className={dossier.soEssentialSub}>
                  {data.registration_type === 'temporary' ? 'Temporary Registration' : 'Permanent Registration'}
                </div>
              </div>
            </div>

            {submission.data?.tl_special_request && (
              <div style={{ paddingTop: '8px', borderTop: '1px solid #f1f5f9', fontSize: '12.5px', color: '#92400e' }}>
                <strong>Delivery Priority Note:</strong> {submission.data.tl_special_request_notes || 'Special Request'}
              </div>
            )}
          </section>

          <section className={dossier.soStage1Panel} aria-label="Handover clearance checklist">
            <div className={dossier.soStage1PanelHead}>
              <h2>Handover Clearance Checklist</h2>
              <span
                className={`${dossier.statusPill} ${
                  deliveryRecord?.sm_gate_pass_approved_at || deliveryRecord?.gate_pass_no
                    ? dossier.statusPillGreen
                    : dossier.statusPillBlue
                }`}
              >
                {deliveryRecord?.sm_gate_pass_approved_at || deliveryRecord?.gate_pass_no
                  ? '✓ Cleared for Gate Exit'
                  : 'Awaiting SM Gate Pass'}
              </span>
            </div>

            <div className={dossier.soCheckList}>
              <div className={dossier.soCheckRow}>
                <span className={dossier.soCheckLabel}>
                  <span
                    className={dossier.tabDot}
                    style={{ background: prep?.rto_registration_no || prep?.reg_completed_at ? '#16a34a' : '#d97706' }}
                    aria-hidden="true"
                  />
                  RTO Registration / Temp Cert
                </span>
                <span className={dossier.soCheckMeta}>
                  {prep?.rto_registration_no
                    ? prep.rto_registration_no
                    : prep?.reg_completed_at
                    ? 'Temp Cert Ready ✓'
                    : 'Pending BO Upload'}
                </span>
              </div>

              <div className={dossier.soCheckRow}>
                <span className={dossier.soCheckLabel}>
                  <span
                    className={dossier.tabDot}
                    style={{ background: isInsuranceDone ? '#16a34a' : '#d97706' }}
                    aria-hidden="true"
                  />
                  Motor Insurance
                </span>
                <span className={dossier.soCheckMeta}>
                  {insurancePolicy?.policy_number ? `#${insurancePolicy.policy_number}` : isInsuranceDone ? 'Issued ✓' : 'Pending'}
                  {policyDoc && (
                    <DocumentPreviewModal
                      documentId={policyDoc.id}
                      label="Policy"
                      title={`Policy${insurancePolicy?.policy_number ? ` #${insurancePolicy.policy_number}` : ''}`}
                      subtitle={data.customer_name || ''}
                    />
                  )}
                </span>
              </div>

              <div className={dossier.soCheckRow}>
                <span className={dossier.soCheckLabel}>
                  <span
                    className={dossier.tabDot}
                    style={{ background: isAccountsDone ? '#16a34a' : '#d97706' }}
                    aria-hidden="true"
                  />
                  Accounts &amp; Road Tax
                </span>
                <span className={dossier.soCheckMeta}>
                  {accountsRecord?.road_tax_receipt_no
                    ? `Tax #${accountsRecord.road_tax_receipt_no}`
                    : isAccountsDone
                    ? 'Cleared ✓'
                    : 'Pending'}
                  {roadTaxDoc && (
                    <DocumentPreviewModal
                      documentId={roadTaxDoc.id}
                      label="Challan"
                      title={`Road Tax${accountsRecord?.road_tax_receipt_no ? ` #${accountsRecord.road_tax_receipt_no}` : ''}`}
                      subtitle={data.customer_name || ''}
                    />
                  )}
                </span>
              </div>

              <div className={dossier.soCheckRow}>
                <span className={dossier.soCheckLabel}>
                  <span
                    className={dossier.tabDot}
                    style={{
                      background:
                        deliveryRecord?.financial_closure_at ||
                        (prep?.pdi_sent_to_accounts_at && prep?.accessories_sent_to_accounts_at)
                          ? '#16a34a'
                          : '#d97706',
                    }}
                    aria-hidden="true"
                  />
                  PDI &amp; Accessories Clearance
                </span>
                <span className={dossier.soCheckMeta}>
                  {deliveryRecord?.financial_closure_at
                    ? 'Cleared ✓'
                    : prep?.pdi_sent_to_accounts_at || prep?.accessories_sent_to_accounts_at
                    ? 'Accounts Closure Pending'
                    : 'Waiting PDI / Acc → Accounts'}
                </span>
              </div>
            </div>
          </section>
        </div>
      ) : (
        <>
          <BookingSummaryCard
            data={data}
            soName={b.so_name}
            branchTeamLabel={[b.branches?.name, b.teams?.name].filter(Boolean).join(' / ')}
            allocationRef={allocationRef || null}
            approvedDiscount={submission.data?.approved_discount}
            vehicleActionSlot={
              !isGatePassFrozen && Boolean(own) && b.state !== 'archived' ? (
                <ChangeVehicleModal
                  bookingId={id}
                  currentModel={data.model}
                  currentSuffix={data.suffix_1}
                  currentColour={data.colour_1}
                  currentInterior={data.interior_colour}
                  hasPendingRequest={Boolean(pendingVehicleChange)}
                  compactTrigger
                />
              ) : undefined
            }
            footerSlot={
              <div className={dossier.dossierSingleStrip}>
                <div className={dossier.compactCardHead}>
                  <h3>KYC Documents</h3>
                  <span
                    style={{
                      fontSize: '12px',
                      fontWeight: 600,
                      color: aadhaarDoc && panDoc ? '#166534' : '#9a5b08',
                    }}
                  >
                    {aadhaarDoc && panDoc ? 'Verified' : 'Incomplete'}
                  </span>
                </div>

                <div className={dossier.flatDocGrid}>
                  <div className={dossier.docRow}>
                    <div>
                      <div className={dossier.docRowTitle}>
                        <span
                          className={dossier.tabDot}
                          style={{ background: customerPhotoDoc ? '#16a34a' : '#d97706' }}
                          aria-hidden="true"
                        />
                        Customer Photo
                      </div>
                      <div className={dossier.docRowMeta} title={customerPhotoDoc?.filename || 'Not attached'}>
                        {customerPhotoDoc ? customerPhotoDoc.filename : 'Not attached'}
                      </div>
                    </div>
                    {customerPhotoDoc && (
                      <DocumentPreviewModal documentId={customerPhotoDoc.id} label="Preview" title="Customer Photo" subtitle={data.customer_name || ''} />
                    )}
                  </div>

                  <div className={dossier.docRow}>
                    <div>
                      <div className={dossier.docRowTitle}>
                        <span
                          className={dossier.tabDot}
                          style={{ background: aadhaarDoc ? '#16a34a' : '#d97706' }}
                          aria-hidden="true"
                        />
                        Aadhaar Card
                      </div>
                      <div className={dossier.docRowMeta} title={aadhaarDoc?.filename || 'Not attached'}>
                        {aadhaarDoc ? aadhaarDoc.filename : 'Not attached'}
                      </div>
                    </div>
                    {aadhaarDoc && (
                      <DocumentPreviewModal documentId={aadhaarDoc.id} label="Preview" title="Aadhaar Card" subtitle={data.customer_name || ''} />
                    )}
                  </div>

                  <div className={dossier.docRow}>
                    <div>
                      <div className={dossier.docRowTitle}>
                        <span
                          className={dossier.tabDot}
                          style={{ background: panDoc ? '#16a34a' : '#d97706' }}
                          aria-hidden="true"
                        />
                        PAN Card
                      </div>
                      <div className={dossier.docRowMeta} title={panDoc?.filename || 'Not attached'}>
                        {panDoc ? panDoc.filename : 'Not attached'}
                      </div>
                    </div>
                    {panDoc && (
                      <DocumentPreviewModal documentId={panDoc.id} label="Preview" title="PAN Card" subtitle={data.customer_name || ''} />
                    )}
                  </div>

                  <div className={dossier.docRow}>
                    <div>
                      <div className={dossier.docRowTitle}>
                        <span
                          className={dossier.tabDot}
                          style={{ background: dlDoc ? '#16a34a' : '#d97706' }}
                          aria-hidden="true"
                        />
                        Driving Licence
                      </div>
                      <div className={dossier.docRowMeta} title={dlDoc?.filename || 'Not attached'}>
                        {dlDoc ? dlDoc.filename : 'Not attached'}
                      </div>
                    </div>
                    {dlDoc && (
                      <DocumentPreviewModal documentId={dlDoc.id} label="Preview" title="Driving Licence" subtitle={data.customer_name || ''} />
                    )}
                  </div>

                  {extraKycDocs
                    .filter((doc) => doc.kind !== 'driving_licence')
                    .map((doc) => (
                    <div key={doc.id} className={dossier.docRow}>
                      <div>
                        <div className={dossier.docRowTitle}>
                          <span
                            className={dossier.tabDot}
                            style={{ background: '#16a34a' }}
                            aria-hidden="true"
                          />
                          {kycKindLabel(doc.kind)}
                        </div>
                        <div className={dossier.docRowMeta} title={doc.filename}>{doc.filename}</div>
                      </div>
                      <DocumentPreviewModal
                        documentId={doc.id}
                        label="Preview"
                        title={kycKindLabel(doc.kind)}
                        subtitle={data.customer_name || ''}
                      />
                    </div>
                  ))}
                </div>
              </div>
            }
          />
        </>
      )}

      {/* Stage 2: Team Leader Review */}
      {b.state === 'tl_review' && (!isSOView || isTL) && (
        <section className={dossier.summaryCard} style={{ display: 'flex', flexDirection: 'column', gap: '12px', alignItems: 'flex-start' }}>
          {isTL ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: '16px' }}>Team Leader Verification</h2>
                  <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--muted)' }}>
                    Counter-check Address, Aadhaar, and PAN before sending to Sales Manager.
                  </p>
                </div>
                <Link href={`/team-leader/${id}${asQuery}`} className={dossier.primaryBenchBtn}>
                  Open TL Counter-Check Workbench →
                </Link>
              </div>
              <details style={{ border: 'none', padding: 0 }}>
                <summary style={{ fontSize: '13px', color: '#9a3412', cursor: 'pointer' }}>
                  Return file to Sales Officer for corrections
                </summary>
                <div style={{ marginTop: '10px', padding: '14px', background: '#fff7ed', border: '1px solid #ffedd5', borderRadius: '8px', minWidth: '320px' }}>
                  <ActionForm action={returnToSO} label="Return File to SO" secondary>
                    <input type="hidden" name="operation" value={randomUUID()} />
                    <input type="hidden" name="booking" value={id} />
                    <input type="hidden" name="revision" value={b.revision} />
                    <label style={{ fontSize: '12px', fontWeight: 600, color: '#9a3412', display: 'block', marginBottom: '6px' }}>
                      Reason for return
                      <textarea
                        name="reason"
                        required
                        rows={3}
                        placeholder="Specify what needs correction..."
                        style={{ width: '100%', padding: '6px 8px', fontSize: '13px', borderRadius: '4px', border: '1px solid #fed7aa', background: 'white', marginTop: '4px' }}
                      />
                    </label>
                  </ActionForm>
                </div>
              </details>
            </>
          ) : (
            <p style={{ margin: 0, fontSize: '13.5px', color: 'var(--muted)' }}>
              File is currently with Team Leader for counter-check verification.
            </p>
          )}
        </section>
      )}

      {/* Stage 3: Sales Manager Review */}
      {b.state === 'sm_review' && (!isSOView || isSM) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <section className={dossier.summaryCard} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '16px' }}>Sales Manager — Discount &amp; Stock Match</h2>
              <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--muted)' }}>
                {submission.data?.discount_verified_at
                  ? 'Discount verified. Awaiting Stock Blocking VIN match for this Order ID.'
                  : 'Awaiting Sales Manager discount verification and Stock Blocking match.'}
              </p>
            </div>
            {canVerifySM && (
              <Link href={`/sales-manager/${id}${asQuery}`} className={dossier.primaryBenchBtn}>
                Open SM Workbench →
              </Link>
            )}
          </section>
        </div>
      )}

      {/* Stage 3B: Allocated — Customer Call & BO Handover (suppressed when SO is viewing Stage 1 Total Bookings) */}
      {b.state === 'allocated' && submission.data && !(isSOView && soStage !== 'allocation') && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div className={dossier.summaryCard}>
            <h2 style={{ margin: '0 0 10px', fontSize: '15px' }}>1. Customer Intimation Call</h2>
            {submission.data.customer_intimated_at ? (
              <p style={{ margin: 0, fontSize: '13px', color: '#334155' }}>
                <strong>Intimated:</strong> {new Date(submission.data.customer_intimated_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} — &ldquo;{submission.data.customer_intimation_notes}&rdquo;
              </p>
            ) : own || isSO || isSM || isAdmin ? (
              <ActionForm action={recordIntimation} label="Record Customer Intimation Call">
                <input type="hidden" name="operation" value={randomUUID()} />
                <input type="hidden" name="booking" value={id} />
                <input type="hidden" name="revision" value={b.revision} />
                <textarea
                  name="notes"
                  required
                  rows={2}
                  placeholder="Informed customer of VIN allocation and balance payment schedule..."
                  style={{ width: '100%', padding: '8px 10px', fontSize: '13px', borderRadius: '6px', border: '1px solid var(--line)', marginBottom: '8px' }}
                />
              </ActionForm>
            ) : (
              <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>Awaiting Sales Officer call notes.</p>
            )}
          </div>

          {isSM && (
            <div className={dossier.summaryCard} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '15px' }}>3. Hand Over to Back Office</h2>
                <p style={{ margin: '2px 0 0', fontSize: '13px', color: 'var(--muted)' }}>
                  {hasVerifiedPostAdvance
                    ? 'Payment or Bank DO verified with Cashier Receipt. Ready for Back Office preparation.'
                    : 'Requires Cashier verification and Official Receipt upload for Bank DO or part payment.'}
                </p>
              </div>
              <ActionForm
                action={handoverToBO}
                label="Hand Over to Back Office"
                disabled={!hasVerifiedPostAdvance}
                hideDisabledReasonText
              >
                <input type="hidden" name="operation" value={randomUUID()} />
                <input type="hidden" name="booking" value={id} />
                <input type="hidden" name="revision" value={b.revision} />
              </ActionForm>
            </div>
          )}
        </div>
      )}

      {/* Stage 4+: Clean Tabbed Fulfilment Workspace for non-SO; stage-tailored bar for SO */}
      {showFulfilmentTabs && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <FulfilmentTabs initialTab={defaultTab} overviewCards={overviewCards} tabs={tabs} />
        </div>
      )}

      {isSOView && !editable && soStage === 'allocation' && b.state === 'sm_review' && (
        <section className={dossier.soDeliveryBar} aria-label="Allocation status">
          <div>
            <div className={dossier.soDeptLabel}>Allocation &amp; Stock Blocking</div>
            <div className={dossier.kvValue} style={{ marginTop: '3px' }}>
              {submission.data?.discount_verified_at
                ? 'Discount approved — awaiting Stock Blocking VIN match for this Order ID.'
                : 'Awaiting Sales Manager discount verification and Stock Blocking VIN match.'}
            </div>
          </div>
        </section>
      )}

      {isSOView && !editable && (soStage === 'registration' || soStage === 'delivery') && (b.state === 'bo_review' || b.state === 'archived') && (
        <>
          {soStage === 'delivery' ? (
            <section className={dossier.soDeliveryBar} aria-label="Delivery status">
              <div>
                <div className={dossier.soDeptLabel}>Delivery Readiness</div>
                <div className={dossier.kvValue} style={{ marginTop: '3px' }}>
                  {deliveryRecord?.status === 'archived'
                    ? `Archived${deliveryRecord.archive_location ? ` · ${deliveryRecord.archive_location}` : ''}`
                    : deliveryRecord?.delivered_at
                    ? `Delivered to ${deliveryRecord.recipient_name || data.customer_name || 'Customer'}`
                    : deliveryRecord?.sm_gate_pass_approved_at || deliveryRecord?.gate_pass_no
                    ? `Gate Pass #${deliveryRecord.sm_gate_pass_no || deliveryRecord.gate_pass_no} Approved — Ready for Delivery`
                    : 'Accounts Cleared — Awaiting SM 1-Page Gate Pass'}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                {tempCertDoc && data.registration_type === 'temporary' && (
                  <DocumentPreviewModal
                    documentId={tempCertDoc.id}
                    label="Temp Certificate"
                    title="Temporary Registration Certificate"
                    subtitle={data.registration_name || data.customer_name || ''}
                  />
                )}
                {rtoRcDoc && (
                  <DocumentPreviewModal
                    documentId={rtoRcDoc.id}
                    label="RC Copy"
                    title={`RC — ${prep?.rto_registration_no || ''}`}
                    subtitle={data.registration_name || data.customer_name || ''}
                  />
                )}
                {(deliveryRecord?.sm_gate_pass_approved_at || deliveryRecord?.gate_pass_no) && (
                  <Link href={`/bookings/${b.id}/print-gate-pass${asQuery}`} target="_blank" className={styles.secondaryAction}>
                    1-Page Gate Pass
                  </Link>
                )}
                {deliveryDoc && (
                  <DocumentPreviewModal
                    documentId={deliveryDoc.id}
                    label="Delivery Ack"
                    title="Delivery Acknowledgment"
                    subtitle={data.customer_name || ''}
                  />
                )}
              </div>
            </section>
          ) : (
            <section aria-label="Department progress">
              <div className={dossier.soDeptGrid}>
                <div className={dossier.soDeptCard}>
                  <div className={dossier.soDeptCardHead}>
                    <span className={dossier.soDeptCardTitle}>Back Office &amp; VAHAN</span>
                    <span
                      className={dossier.tabDot}
                      style={{ background: prep?.rto_registration_no || prep?.reg_completed_at ? '#16a34a' : '#2563eb' }}
                      aria-hidden="true"
                    />
                  </div>
                  <div className={dossier.soDeptCardBody}>
                    <div>
                      <strong>
                        {prep?.rto_registration_no
                          ? `Reg: ${prep.rto_registration_no}`
                          : prep?.reg_completed_at
                          ? 'Temp Reg Completed'
                          : prep?.pdi_status === 'passed' && prep?.vahan_app_no
                          ? 'PDI & VAHAN Staged'
                          : 'BO In Progress'}
                      </strong>
                    </div>
                    <div className={dossier.soEssentialSub}>
                      {[
                        prep?.pdi_status === 'passed' ? 'PDI Passed' : 'PDI Pending',
                        prep?.vahan_app_no ? `VAHAN: ${prep.vahan_app_no}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                  {(tempCertDoc && data.registration_type === 'temporary') || rtoRcDoc ? (
                    <div className={dossier.soDeptCardFoot}>
                      {tempCertDoc && data.registration_type === 'temporary' && (
                        <DocumentPreviewModal
                          documentId={tempCertDoc.id}
                          label="Temp Cert"
                          title="Temporary Registration Certificate"
                          subtitle={data.registration_name || data.customer_name || ''}
                          className={dossier.soDocPillBtn}
                        />
                      )}
                      {rtoRcDoc && (
                        <DocumentPreviewModal
                          documentId={rtoRcDoc.id}
                          label="RC Copy"
                          title={`RC — ${prep?.rto_registration_no || ''}`}
                          subtitle={data.registration_name || data.customer_name || ''}
                          className={dossier.soDocPillBtn}
                        />
                      )}
                    </div>
                  ) : null}
                </div>

                <div className={dossier.soDeptCard}>
                  <div className={dossier.soDeptCardHead}>
                    <span className={dossier.soDeptCardTitle}>Motor Insurance</span>
                    <span
                      className={dossier.tabDot}
                      style={{ background: isInsuranceDone ? '#16a34a' : prep?.insurance_dispatched_at ? '#2563eb' : '#94a3b8' }}
                      aria-hidden="true"
                    />
                  </div>
                  <div className={dossier.soDeptCardBody}>
                    <div>
                      <strong>
                        {isInsuranceDone
                          ? insurancePolicy?.policy_number
                            ? `Policy #${insurancePolicy.policy_number}`
                            : 'Policy Issued'
                          : prep?.insurance_dispatched_at
                          ? 'With Insurance'
                          : 'Waiting on BO'}
                      </strong>
                    </div>
                    <div className={dossier.soEssentialSub}>
                      {insurancePolicy?.company_name
                        ? [
                            insurancePolicy.company_name,
                            insurancePolicy.premium_amount
                              ? `Rs. ${Number(insurancePolicy.premium_amount).toLocaleString('en-IN')}`
                              : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : prep?.insurance_dispatched_at
                        ? 'Awaiting policy upload'
                        : 'Dispatches after BO Stage 1'}
                    </div>
                  </div>
                  {policyDoc && (
                    <div className={dossier.soDeptCardFoot}>
                      <DocumentPreviewModal
                        documentId={policyDoc.id}
                        label="View Policy"
                        title={`Policy${insurancePolicy?.policy_number ? ` #${insurancePolicy.policy_number}` : ''}`}
                        subtitle={data.registration_name || data.customer_name || ''}
                        className={dossier.soDocPillBtn}
                      />
                    </div>
                  )}
                </div>

                <div className={dossier.soDeptCard}>
                  <div className={dossier.soDeptCardHead}>
                    <span className={dossier.soDeptCardTitle}>Accounts &amp; Tax</span>
                    <span
                      className={dossier.tabDot}
                      style={{ background: isAccountsDone ? '#16a34a' : prep?.accounts_dispatched_at ? '#2563eb' : '#94a3b8' }}
                      aria-hidden="true"
                    />
                  </div>
                  <div className={dossier.soDeptCardBody}>
                    <div>
                      <strong>
                        {isAccountsDone
                          ? 'Tax Cleared ✓'
                          : prep?.accounts_dispatched_at
                          ? 'In Accounts'
                          : 'Waiting on Insurance'}
                      </strong>
                    </div>
                    <div className={dossier.soEssentialSub}>
                      {[
                        accountsRecord?.invoice_number ? `Inv #${accountsRecord.invoice_number}` : '',
                        accountsRecord?.fastag_tag_id ? `FASTag: ${accountsRecord.fastag_tag_id}` : '',
                        accountsRecord?.road_tax_receipt_no ? `Tax #${accountsRecord.road_tax_receipt_no}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Invoice, FASTag & Road Tax'}
                    </div>
                  </div>
                  {(invoiceDoc || roadTaxDoc) && (
                    <div className={dossier.soDeptCardFoot}>
                      {invoiceDoc && (
                        <DocumentPreviewModal
                          documentId={invoiceDoc.id}
                          label="Invoice"
                          title={`Invoice${accountsRecord?.invoice_number ? ` #${accountsRecord.invoice_number}` : ''}`}
                          subtitle={data.customer_name || ''}
                          className={dossier.soDocPillBtn}
                        />
                      )}
                      {roadTaxDoc && (
                        <DocumentPreviewModal
                          documentId={roadTaxDoc.id}
                          label="Road Tax"
                          title={`Road Tax${accountsRecord?.road_tax_receipt_no ? ` #${accountsRecord.road_tax_receipt_no}` : ''}`}
                          subtitle={data.customer_name || ''}
                          className={dossier.soDocPillBtn}
                        />
                      )}
                    </div>
                  )}
                </div>

                <div className={dossier.soDeptCard}>
                  <div className={dossier.soDeptCardHead}>
                    <span className={dossier.soDeptCardTitle}>Accessories</span>
                    <span
                      className={dossier.tabDot}
                      style={{ background: isAccessoriesDone ? '#16a34a' : prep?.accessories_dispatched_at ? '#2563eb' : '#94a3b8' }}
                      aria-hidden="true"
                    />
                  </div>
                  <div className={dossier.soDeptCardBody}>
                    <div>
                      <strong>
                        {isAccessoriesDone
                          ? 'Forwarded ✓'
                          : accessoriesRecord?.margin_signed
                          ? 'Margin Signed'
                          : accessoriesRecord?.bill_number
                          ? `Bill #${accessoriesRecord.bill_number}`
                          : prep?.accessories_dispatched_at
                          ? 'In Progress'
                          : 'Not Dispatched'}
                      </strong>
                    </div>
                    <div className={dossier.soEssentialSub}>
                      {accessoriesRecord?.total_bill_amount
                        ? `Total Bill: Rs. ${Number(accessoriesRecord.total_bill_amount).toLocaleString('en-IN')}`
                        : prep?.accessories_dispatched_at
                        ? 'Fitment & billing underway'
                        : 'Awaiting BO dispatch'}
                    </div>
                  </div>
                  {(accessoriesBillDoc || (accessoriesRecord?.margin_signed && accessoriesRecord?.status === 'billed' && (own || isSO))) && (
                    <div className={dossier.soDeptCardFoot}>
                      {accessoriesBillDoc && (
                        <DocumentPreviewModal
                          documentId={accessoriesBillDoc.id}
                          label="View Bill"
                          title={`Accessories Bill #${accessoriesRecord?.bill_number || ''}`}
                          subtitle={data.customer_name || ''}
                          className={dossier.soDocPillBtn}
                        />
                      )}
                      {accessoriesRecord?.margin_signed && accessoriesRecord?.status === 'billed' && (own || isSO) && (
                        <ActionForm action={submitAccessoriesToBO} label="Collect Bill (SO → BO)" secondary>
                          <input type="hidden" name="booking" value={id} />
                          <input type="hidden" name="operation" value={randomUUID()} />
                          <input type="hidden" name="revision" value={b.revision} />
                        </ActionForm>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}
