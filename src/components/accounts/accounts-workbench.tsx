'use client';

import { useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { ActionForm } from '@/components/action-form';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { bookingData } from '@/modules/bookings/fields';
import {
  recordVehicleInvoice,
  recordFastagIssuance,
  recordRoadTaxPayment,
  completeAccountsClearance,
} from '@/modules/accounts/actions';
import { recordFinancialClosure, recordFinalArchive } from '@/modules/delivery/actions';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { Json } from '@/lib/database.types';
import type { SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import {
  computeInvoiceAmounts,
  INVOICE_TREATMENT_META,
  normalizeInvoiceTreatment,
} from '@/modules/bookings/discounts';
import styles from './accounts-workbench.module.css';

const FASTAG_BANK_PRESETS = [
  'ICICI Bank (NETC FASTag)',
  'HDFC Bank FASTag',
  'IDFC First Bank FASTag',
  'Kotak Mahindra Bank',
  'SBI FASTag',
];

const ARCHIVE_CHECK_ITEMS = [
  { key: 'obf_signed', label: 'Original Signed OBF' },
  { key: 'kyc_copies', label: 'Customer KYC Copies (Aadhaar & PAN)' },
  { key: 'insurance_copy', label: 'Motor Insurance Policy Copy' },
  { key: 'invoice_copy', label: 'Commercial Tax Invoice Copy' },
  { key: 'road_tax_challan', label: 'Kerala e-Treasury Road Tax Receipt' },
  { key: 'gate_pass_signed', label: 'Signed Security Gate Pass & Delivery Receipt' },
];

export interface AccountsRecordData {
  id: string;
  status: string;
  invoice_number?: string | null;
  invoice_date?: string | null;
  ex_showroom_amount?: number | string | null;
  tcs_amount?: number | string | null;
  total_invoice_amount?: number | string | null;
  invoice_document_id?: string | null;
  fastag_tag_id?: string | null;
  fastag_bank?: string | null;
  fastag_security_deposit?: number | string | null;
  fastag_wallet_balance?: number | string | null;
  road_tax_receipt_no?: string | null;
  road_tax_amount?: number | string | null;
  road_tax_payment_mode?: string | null;
  road_tax_paid_date?: string | null;
  road_tax_document_id?: string | null;
}

export interface AccessoriesSummary {
  id: string;
  status: string;
  bill_number?: string | null;
  total_bill_amount?: number | string | null;
  profit_loss_amount?: number | string | null;
  margin_signed?: boolean | null;
}

export interface DeliverySummary {
  id: string;
  status: string;
  financial_closure_at?: string | null;
  financial_closure_notes?: string | null;
  gate_pass_no?: string | null;
  delivered_at?: string | null;
  security_file_returned_at?: string | null;
  archived_at?: string | null;
  archive_location?: string | null;
}

interface AccountsWorkbenchProps {
  bookingId: string;
  bookingState: string;
  revision: number;
  bookingDataRaw: Json;
  allocationRef?: string | null;
  submission?: SubmissionInfo | null;
  prep: {
    accounts_dispatched_at?: string | null;
    accounts_completed_at?: string | null;
    form20_data?: Partial<Form20Data> | null;
  } | null;
  policy?: {
    status?: string | null;
    company_name?: string | null;
    policy_number?: string | null;
    policy_start_date?: string | null;
    policy_end_date?: string | null;
  } | null;
  accounts?: AccountsRecordData | null;
  accessories?: AccessoriesSummary | null;
  delivery?: DeliverySummary | null;
  advancePayment?: {
    amount: number | string;
    payment_method?: string;
    reference_no?: string;
    receipt_no?: string | null;
  } | null;
  invoiceDoc?: { id: string; version?: number } | null;
  roadTaxDoc?: { id: string; version?: number } | null;
  policyDoc?: { id: string; version?: number } | null;
  asParam?: string;
  splitMode?: boolean;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  if (!value.trim()) return null;

  return (
    <button
      type="button"
      className={`${styles.copyBtn} ${copied ? styles.copyBtnCopied : ''}`}
      onClick={() => {
        navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        });
      }}
      title={`Copy ${label}`}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

type StepKey = 'verify' | 'invoice' | 'fastag' | 'tax' | 'closure';

export function AccountsWorkbench({
  bookingId,
  bookingState,
  revision,
  bookingDataRaw,
  allocationRef,
  submission,
  prep,
  policy,
  accounts,
  accessories,
  delivery,
  advancePayment,
  invoiceDoc,
  roadTaxDoc,
  policyDoc,
  asParam = '',
  splitMode = false,
}: AccountsWorkbenchProps) {
  const parsed = bookingData(bookingDataRaw);
  const f20 = (prep?.form20_data ?? null) as Partial<Form20Data> | null;

  const hasInsurance = policy?.status === 'issued';
  const hasInvoice = Boolean(accounts?.invoice_number);
  const hasFastag = Boolean(accounts?.fastag_tag_id);
  const hasRoadTax = Boolean(accounts?.road_tax_receipt_no);
  const isCleared = Boolean(prep?.accounts_completed_at || accounts?.status === 'cleared');
  const isFinancialClosed = Boolean(delivery?.financial_closure_at);
  const isReturnedBySecurity = Boolean(delivery?.security_file_returned_at);
  const isArchived = Boolean(delivery?.archived_at || bookingState === 'archived');

  const [step, setStep] = useState<StepKey>(() => {
    if (isCleared && (isReturnedBySecurity || accessories?.status === 'forwarded_bo' || isFinancialClosed)) {
      return 'closure';
    }
    if (isCleared) return 'tax';
    if (hasRoadTax) return 'tax';
    if (hasFastag) return 'tax';
    if (hasInvoice) return 'fastag';
    return 'verify';
  });

  const [prevRevision, setPrevRevision] = useState(revision);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());

  if (revision !== prevRevision) {
    setPrevRevision(revision);
    setOperationId(crypto.randomUUID());
  }

  const [checks, setChecks] = useState({
    received: Boolean(prep?.accounts_dispatched_at || isCleared),
    customerVehicle: Boolean(hasInvoice || isCleared),
    insuranceVerified: Boolean(hasInsurance),
  });

  const [fastagBank, setFastagBank] = useState(
    () => accounts?.fastag_bank || 'ICICI Bank (NETC FASTag)'
  );
  const [exShowroomVal, setExShowroomVal] = useState(
    () => (accounts?.ex_showroom_amount ? String(accounts.ex_showroom_amount) : '')
  );
  const [tcsVal, setTcsVal] = useState(
    () => (accounts?.tcs_amount != null ? String(accounts.tcs_amount) : '0')
  );
  const [totalInvoiceVal, setTotalInvoiceVal] = useState(
    () => (accounts?.total_invoice_amount ? String(accounts.total_invoice_amount) : '')
  );

  const [archiveChecks, setArchiveChecks] = useState<Record<string, boolean>>({
    obf_signed: true,
    kyc_copies: true,
    insurance_copy: true,
    invoice_copy: true,
    road_tax_challan: true,
    gate_pass_signed: true,
  });

  const todayIso = new Date().toISOString().split('T')[0];
  const returnTo = `/accounts/${bookingId}?toast=clearance${asParam ? `&as=${encodeURIComponent(asParam)}` : ''}`;

  const chassisNo = f20?.chassis_no || allocationRef || '';
  const engineNo = f20?.engine_no || '';
  const fullName = f20?.full_name || parsed.customer_name || '';
  const mobile = f20?.mobile_number || parsed.contact_person || '';
  const panNumber = f20?.pan_number || '';
  const address = f20?.permanent_address || parsed.communication_address || '';
  const financier = f20?.agreement_type && f20.agreement_type !== 'none' ? (f20.financier_name || '') : '';

  const allStep1Verified = checks.received && checks.customerVehicle && checks.insuranceVerified;
  const readyForClearance = hasInvoice && hasFastag && hasRoadTax;
  const accessoriesMarginMissing = Boolean(accessories?.bill_number && !accessories?.margin_signed);

  const tabs: Array<{ key: StepKey; num: string; label: string; done: boolean }> = [
    { key: 'verify', num: '01', label: 'Verify', done: allStep1Verified },
    { key: 'invoice', num: '02', label: 'Invoice', done: hasInvoice },
    { key: 'fastag', num: '03', label: 'FASTag', done: hasFastag },
    { key: 'tax', num: '04', label: 'Road Tax & Clear', done: isCleared },
    { key: 'closure', num: '05', label: 'Closure & Archive', done: isArchived },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <div className={`${styles.wrap} ${splitMode ? styles.wrapSplit : ''}`}>
        {/* Top Segmented Stepper + Status */}
        <div className={styles.stepHeader}>
          <div className={styles.stepTabs} role="tablist" aria-label="Accounts Workflow Steps">
            {tabs.map(t => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={step === t.key}
                className={`${styles.stepTabBtn} ${step === t.key ? styles.stepTabBtnActive : ''}`}
                onClick={() => setStep(t.key)}
              >
                {step === t.key && (
                  <motion.span
                    layoutId={`acc-step-pill-${bookingId}`}
                    className={styles.stepTabPill}
                    transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.68 }}
                    aria-hidden="true"
                  />
                )}
                <span className={styles.stepTabLabel}>
                  <span className={`${styles.stepNum} ${t.done ? styles.stepNumDone : ''}`}>{t.num}</span>
                  <span>{t.label}</span>
                </span>
              </button>
            ))}
          </div>

          {isArchived ? (
            <span className={styles.statusBadgeIssued}>Archived</span>
          ) : isCleared ? (
            <span className={styles.statusBadgeIssued}>Accounts Cleared · Returned to BO</span>
          ) : (
            <span className={styles.statusBadgePending}>Pending Clearance</span>
          )}
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {/* STEP 01: Verify Customer, Vehicle & Insurance (D-16) */}
          {step === 'verify' && (
            <motion.div
              key="step-verify"
              className={styles.sectionStack}
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {/* Rule D-16 Insurance Status Banner */}
              {hasInsurance ? (
                <div className={styles.issuedSummaryBanner}>
                  <div className={styles.issuedSummaryText}>
                    <strong>Insurance Verified · Policy #{policy?.policy_number}</strong>
                    <small>{policy?.company_name} (Invoicing unlocked)</small>
                  </div>
                  {policyDoc && (
                    <DocumentPreviewModal
                      documentId={policyDoc.id}
                      label="View Policy"
                      title="Motor Insurance Policy Certificate"
                      subtitle={`Policy #${policy?.policy_number || ''}`}
                    />
                  )}
                </div>
              ) : (
                <div
                  style={{
                    padding: '12px 16px',
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    borderRadius: '10px',
                    color: '#991b1b',
                    fontSize: '13px',
                  }}
                >
                  <strong>Insurance Pending:</strong> Motor insurance policy must be issued before vehicle invoicing.
                </div>
              )}

              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Customer, Vehicle &amp; Payment Summary</h3>
                  {!splitMode && <span className={styles.cardHint}>Copy values for external billing, FASTag &amp; Kerala e-Treasury</span>}
                </div>

                <div className={styles.kvGrid}>
                  <div className={styles.kvBox}>
                    <div className={styles.kvTop}>
                      <span className={styles.kvLabel}>Customer Name</span>
                      <CopyButton value={fullName} label="Customer Name" />
                    </div>
                    <span className={styles.kvValue}>{fullName || 'Not entered'}</span>
                  </div>

                  <div className={styles.kvBox}>
                    <div className={styles.kvTop}>
                      <span className={styles.kvLabel}>Chassis / VIN</span>
                      <CopyButton value={chassisNo} label="Chassis No" />
                    </div>
                    <span className={`${styles.kvValue} ${styles.kvValueMono}`}>{chassisNo || 'Not entered'}</span>
                  </div>

                  <div className={styles.kvBox}>
                    <div className={styles.kvTop}>
                      <span className={styles.kvLabel}>Engine No.</span>
                      <CopyButton value={engineNo} label="Engine No" />
                    </div>
                    <span className={`${styles.kvValue} ${styles.kvValueMono}`}>{engineNo || 'Not entered'}</span>
                  </div>

                  <div className={styles.kvBox}>
                    <div className={styles.kvTop}>
                      <span className={styles.kvLabel}>PAN / Mobile</span>
                      <CopyButton value={panNumber || mobile} label="PAN / Mobile" />
                    </div>
                    <span className={styles.kvValue}>
                      {panNumber || 'No PAN'}{mobile ? ` · ${mobile}` : ''}
                    </span>
                  </div>

                  <div className={`${styles.kvBox} ${styles.kvSpan2}`}>
                    <div className={styles.kvTop}>
                      <span className={styles.kvLabel}>Billing Address</span>
                      <CopyButton value={address} label="Address" />
                    </div>
                    <span className={styles.kvValue}>{address || 'Not entered'}</span>
                  </div>

                  <div className={styles.kvBox}>
                    <div className={styles.kvTop}>
                      <span className={styles.kvLabel}>Finance / Hypothecation</span>
                      <CopyButton value={financier} label="Financier" />
                    </div>
                    <span className={styles.kvValue}>
                      {financier || (f20?.agreement_type === 'none' ? 'Direct / Cash' : 'Not entered')}
                    </span>
                  </div>

                  <div className={styles.kvBox}>
                    <span className={styles.kvLabel}>Booking Advance Paid</span>
                    <span className={styles.kvValue}>
                      {advancePayment
                        ? `Rs. ${Number(advancePayment.amount || 0).toLocaleString('en-IN')}${advancePayment.receipt_no ? ` · #${advancePayment.receipt_no}` : ''}`
                        : 'No advance payment recorded'}
                    </span>
                  </div>
                </div>
              </div>

              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Receipt &amp; Pre-Billing Verification</h3>
                </div>

                <div className={styles.checkList}>
                  <label className={`${styles.checkRow} ${checks.received ? styles.checkRowChecked : ''}`}>
                    <input
                      type="checkbox"
                      checked={checks.received}
                      onChange={e => setChecks(c => ({ ...c, received: e.target.checked }))}
                    />
                    <span>1. Received physical customer file from Back Office</span>
                  </label>

                  <label className={`${styles.checkRow} ${checks.customerVehicle ? styles.checkRowChecked : ''}`}>
                    <input
                      type="checkbox"
                      checked={checks.customerVehicle}
                      onChange={e => setChecks(c => ({ ...c, customerVehicle: e.target.checked }))}
                    />
                    <span>2. Verified finalized customer, chassis, and booking details</span>
                  </label>

                  <label className={`${styles.checkRow} ${checks.insuranceVerified ? styles.checkRowChecked : ''}`}>
                    <input
                      type="checkbox"
                      checked={checks.insuranceVerified}
                      onChange={e => setChecks(c => ({ ...c, insuranceVerified: e.target.checked }))}
                    />
                    <span>3. Confirmed issued motor insurance policy</span>
                  </label>
                </div>

                <div className={styles.nextStepRow}>
                  <button
                    type="button"
                    className={styles.primaryActionBtn}
                    onClick={() => setStep('invoice')}
                  >
                    Proceed to Vehicle Invoice →
                  </button>
                </div>
              </div>
            </motion.div>
          )}

          {/* STEP 02: Commercial Vehicle Tax Invoice */}
          {step === 'invoice' && (
            <motion.div
              key="step-invoice"
              className={styles.sectionStack}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {hasInvoice && (
                <div className={styles.issuedSummaryBanner}>
                  <div className={styles.issuedSummaryText}>
                    <strong>Invoice #{accounts?.invoice_number}</strong>
                    <small>
                      Ex-Showroom Rs. {Number(accounts?.ex_showroom_amount || 0).toLocaleString('en-IN')} · Total Rs.{' '}
                      {Number(accounts?.total_invoice_amount || 0).toLocaleString('en-IN')}
                    </small>
                  </div>
                  {invoiceDoc && (
                    <DocumentPreviewModal
                      documentId={invoiceDoc.id}
                      label={`View Invoice PDF${invoiceDoc.version ? ` (v${invoiceDoc.version})` : ''}`}
                      title="Commercial Vehicle Tax Invoice"
                      subtitle={`Invoice #${accounts?.invoice_number || ''}`}
                    />
                  )}
                </div>
              )}

              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Commercial Vehicle Invoice</h3>
                  {!splitMode && <span className={styles.cardHint}>Requires active Insurance policy</span>}
                </div>

                {submission?.discount_verified_at && (() => {
                  const smTot = Number(submission.approved_discount || 0);
                  const treat = normalizeInvoiceTreatment(submission.discount_invoice_treatment);
                  const inv = computeInvoiceAmounts(
                    smTot,
                    treat,
                    submission.discount_invoice_deduction ?? undefined,
                  );
                  return (
                    <div
                      style={{
                        marginBottom: '12px',
                        padding: '10px 12px',
                        borderRadius: '8px',
                        background: '#f8fafc',
                        border: '1px solid #cbd5e1',
                        fontSize: '12.5px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: '10px',
                        flexWrap: 'wrap',
                        color: '#0f172a',
                      }}
                    >
                      <span>
                        <strong>SM Discount Directive:</strong>{' '}
                        {INVOICE_TREATMENT_META[treat].label} — Deduct{' '}
                        <strong style={{ color: '#047857' }}>
                          Rs. {Math.round(inv.invoiceDeduction).toLocaleString('en-IN')}
                        </strong>{' '}
                        on Tax Invoice
                        {inv.offInvoice > 0
                          ? ` (Off-Invoice: Rs. ${Math.round(inv.offInvoice).toLocaleString('en-IN')})`
                          : ''}
                      </span>
                      <span style={{ color: '#475569' }}>
                        Approved Total: Rs. {Math.round(smTot).toLocaleString('en-IN')} (TKM Rs.{' '}
                        {Math.round(Number(submission.sm_tkm_share || 0)).toLocaleString('en-IN')} · Nippon Rs.{' '}
                        {Math.round(Number(submission.sm_nippon_share ?? smTot)).toLocaleString('en-IN')})
                      </span>
                    </div>
                  );
                })()}

                <div className={styles.formSubmitWrap}>
                  <ActionForm
                    action={recordVehicleInvoice}
                    label={hasInvoice ? 'Update Vehicle Invoice' : 'Save Vehicle Invoice'}
                    disabled={!hasInsurance}
                    disabledReason="Issue Insurance Policy before invoicing."
                  >
                    <input type="hidden" name="operation" value={operationId} />
                    <input type="hidden" name="booking" value={bookingId} />
                    <input type="hidden" name="revision" value={revision} />
                    <input type="hidden" name="return_to" value={returnTo} />

                    <div className={styles.formGrid}>
                      <label className={styles.fieldLabel}>
                        Commercial Invoice Number {submission?.ctdms_invoice_no ? `(CTDMS: ${submission.ctdms_invoice_no})` : ''}
                        <input
                          name="invoice_number"
                          required
                          defaultValue={accounts?.invoice_number || submission?.ctdms_invoice_no || ''}
                          placeholder="e.g. INV-NT-2026-00412"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Invoice Date
                        <input
                          name="invoice_date"
                          type="date"
                          required
                          defaultValue={accounts?.invoice_date || todayIso}
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Ex-Showroom Price (Rs.)
                        <input
                          name="ex_showroom_amount"
                          type="number"
                          min="1"
                          step="1"
                          required
                          value={exShowroomVal}
                          onChange={e => {
                            const ex = e.target.value;
                            setExShowroomVal(ex);
                            const exN = Number(ex) || 0;
                            const tcsN = Number(tcsVal) || 0;
                            if (exN > 0) setTotalInvoiceVal(String(exN + tcsN));
                          }}
                          placeholder="e.g. 1850000"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        TCS (Rs.)
                        <input
                          name="tcs_amount"
                          type="number"
                          min="0"
                          step="1"
                          value={tcsVal}
                          onChange={e => {
                            const tcs = e.target.value;
                            setTcsVal(tcs);
                            const exN = Number(exShowroomVal) || 0;
                            const tcsN = Number(tcs) || 0;
                            if (exN > 0) setTotalInvoiceVal(String(exN + tcsN));
                          }}
                          placeholder="e.g. 18500"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Total Invoice Amount (Rs.)
                        <input
                          name="total_invoice_amount"
                          type="number"
                          min="1"
                          step="1"
                          required
                          value={totalInvoiceVal}
                          onChange={e => setTotalInvoiceVal(e.target.value)}
                          placeholder="e.g. 1868500"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Upload Invoice PDF / JPEG
                        <input
                          name="invoice_file"
                          type="file"
                          accept=".pdf,image/jpeg"
                          className={styles.fileInputControl}
                        />
                      </label>
                    </div>
                  </ActionForm>
                </div>

                {hasInvoice && (
                  <div className={styles.nextStepRow}>
                    <button
                      type="button"
                      className={styles.primaryActionBtn}
                      onClick={() => setStep('fastag')}
                    >
                      Proceed to FASTag Issuance →
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* STEP 03: FASTag Issuance (No Cashier dependency) */}
          {step === 'fastag' && (
            <motion.div
              key="step-fastag"
              className={styles.sectionStack}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {hasFastag && (
                <div className={styles.issuedSummaryBanner}>
                  <div className={styles.issuedSummaryText}>
                    <strong>FASTag Issued · {accounts?.fastag_tag_id}</strong>
                    <small>
                      {accounts?.fastag_bank} · Deposit Rs. {Number(accounts?.fastag_security_deposit || 0)} · Wallet Rs.{' '}
                      {Number(accounts?.fastag_wallet_balance || 0)}
                    </small>
                  </div>
                </div>
              )}

              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>FASTag Issuance</h3>
                  {!splitMode && <span className={styles.cardHint}>Assign NETC RFID tag ID and issuing bank</span>}
                </div>

                <div className={styles.formSubmitWrap}>
                  <ActionForm
                    action={recordFastagIssuance}
                    label={hasFastag ? 'Update FASTag Issuance' : 'Save FASTag Issuance'}
                  >
                    <input type="hidden" name="operation" value={operationId} />
                    <input type="hidden" name="booking" value={bookingId} />
                    <input type="hidden" name="revision" value={revision} />
                    <input type="hidden" name="return_to" value={returnTo} />

                    <div className={styles.formGrid}>
                      <label className={`${styles.fieldLabel} ${styles.fieldSpan2}`}>
                        FASTag RFID Tag ID / Barcode
                        <input
                          name="fastag_tag_id"
                          required
                          defaultValue={accounts?.fastag_tag_id || ''}
                          placeholder="e.g. 607417-TAG-849201"
                          className={styles.inputControl}
                        />
                      </label>

                      <div className={`${styles.fieldLabel} ${styles.fieldSpan2}`}>
                        <span>Issuing Bank</span>
                        <div className={styles.insurerChips}>
                          {FASTAG_BANK_PRESETS.map(bank => (
                            <button
                              key={bank}
                              type="button"
                              className={`${styles.insurerChip} ${fastagBank === bank ? styles.insurerChipActive : ''}`}
                              onClick={() => setFastagBank(bank)}
                            >
                              {bank.replace(' (NETC FASTag)', '').replace(' FASTag', '')}
                            </button>
                          ))}
                        </div>
                        <input
                          name="fastag_bank"
                          required
                          value={fastagBank}
                          onChange={e => setFastagBank(e.target.value)}
                          placeholder="Enter issuing bank"
                          className={styles.inputControl}
                        />
                      </div>

                      <label className={styles.fieldLabel}>
                        Security Deposit (Rs.)
                        <input
                          name="fastag_security_deposit"
                          type="number"
                          min="0"
                          step="1"
                          defaultValue={accounts?.fastag_security_deposit != null ? Number(accounts.fastag_security_deposit) : 200}
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Initial Wallet Balance (Rs.)
                        <input
                          name="fastag_wallet_balance"
                          type="number"
                          min="0"
                          step="1"
                          defaultValue={accounts?.fastag_wallet_balance != null ? Number(accounts.fastag_wallet_balance) : 300}
                          className={styles.inputControl}
                        />
                      </label>
                    </div>
                  </ActionForm>
                </div>

                {hasFastag && (
                  <div className={styles.nextStepRow}>
                    <button
                      type="button"
                      className={styles.primaryActionBtn}
                      onClick={() => setStep('tax')}
                    >
                      Proceed to Road Tax &amp; Clearance →
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* STEP 04: Road Tax Payment & Complete Accounts Clearance to BO */}
          {step === 'tax' && (
            <motion.div
              key="step-tax"
              className={styles.sectionStack}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {hasRoadTax && (
                <div className={styles.issuedSummaryBanner}>
                  <div className={styles.issuedSummaryText}>
                    <strong>Road Tax Recorded · {accounts?.road_tax_receipt_no}</strong>
                    <small>
                      Rs. {Number(accounts?.road_tax_amount || 0).toLocaleString('en-IN')} ·{' '}
                      {accounts?.road_tax_paid_date || ''}
                    </small>
                  </div>
                  {roadTaxDoc && (
                    <DocumentPreviewModal
                      documentId={roadTaxDoc.id}
                      label={`View Challan PDF${roadTaxDoc.version ? ` (v${roadTaxDoc.version})` : ''}`}
                      title="Kerala e-Treasury Road Tax Receipt"
                      subtitle={`Receipt #${accounts?.road_tax_receipt_no || ''}`}
                    />
                  )}
                </div>
              )}

              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Kerala Road Tax Payment</h3>
                  {!splitMode && <span className={styles.cardHint}>Record e-Treasury / VAHAN challan before returning file to BO</span>}
                </div>

                <div className={styles.formSubmitWrap}>
                  <ActionForm
                    action={recordRoadTaxPayment}
                    label={hasRoadTax ? 'Update Road Tax Receipt' : 'Save Road Tax Payment'}
                  >
                    <input type="hidden" name="operation" value={operationId} />
                    <input type="hidden" name="booking" value={bookingId} />
                    <input type="hidden" name="revision" value={revision} />
                    <input type="hidden" name="return_to" value={returnTo} />

                    <div className={styles.formGrid}>
                      <label className={styles.fieldLabel}>
                        e-Treasury / Receipt Number
                        <input
                          name="road_tax_receipt_no"
                          required
                          defaultValue={accounts?.road_tax_receipt_no || ''}
                          placeholder="e.g. KL-ETR-2026-994120"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Road Tax Amount (Rs.)
                        <input
                          name="road_tax_amount"
                          type="number"
                          min="1"
                          step="1"
                          required
                          defaultValue={accounts?.road_tax_amount ? Number(accounts.road_tax_amount) : ''}
                          placeholder="e.g. 277500"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Payment Mode
                        <select
                          name="road_tax_payment_mode"
                          defaultValue={accounts?.road_tax_payment_mode || 'e_treasury_netbanking'}
                          className={styles.selectControl}
                        >
                          <option value="e_treasury_netbanking">e-Treasury Netbanking</option>
                          <option value="upi">UPI / QR</option>
                          <option value="rtgs_neft">RTGS / NEFT</option>
                          <option value="challan_cash">Bank Challan / Cash</option>
                        </select>
                      </label>

                      <label className={styles.fieldLabel}>
                        Payment Date
                        <input
                          name="road_tax_paid_date"
                          type="date"
                          required
                          defaultValue={accounts?.road_tax_paid_date || todayIso}
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={`${styles.fieldLabel} ${styles.fieldSpan2}`}>
                        Upload Road Tax Receipt (PDF / JPEG)
                        <input
                          name="road_tax_file"
                          type="file"
                          accept=".pdf,image/jpeg"
                          className={styles.fileInputControl}
                        />
                      </label>
                    </div>
                  </ActionForm>
                </div>
              </div>

              {/* Complete Clearance & Return to BO */}
              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Clear &amp; Return File to Back Office</h3>
                  <span className={styles.cardHint}>
                    {readyForClearance
                      ? 'Invoice, FASTag, and Road Tax recorded.'
                      : 'Complete Invoice, FASTag, and Road Tax before returning to BO.'}
                  </span>
                </div>

                {isCleared ? (
                  <div className={styles.issuedSummaryBanner}>
                    <div className={styles.issuedSummaryText}>
                      <strong>Accounts Clearance Completed</strong>
                      <small>File returned to Back Office for RTO registration.</small>
                    </div>
                  </div>
                ) : (
                  <div className={styles.formSubmitWrap}>
                    <ActionForm
                      action={completeAccountsClearance}
                      label="Complete Accounts Clearance & Return to BO"
                      disabled={!readyForClearance}
                      disabledReason="Save Commercial Invoice, FASTag Issuance, and Road Tax first."
                    >
                      <input type="hidden" name="operation" value={operationId} />
                      <input type="hidden" name="booking" value={bookingId} />
                      <input type="hidden" name="revision" value={revision} />
                      <input type="hidden" name="return_to" value={returnTo} />
                    </ActionForm>
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* STEP 05: Post-Delivery Accessories Financial Closure & Final Archive */}
          {step === 'closure' && (
            <motion.div
              key="step-closure"
              className={styles.sectionStack}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {/* Card A: Accessories Verification & Financial Closure */}
              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Accessories Verification &amp; Financial Closure</h3>
                  {!splitMode && <span className={styles.cardHint}>Verifies bills and routes file to Security for gate pass</span>}
                </div>

                {accessories && (
                  <div className={styles.kvGrid}>
                    <div className={styles.kvBox}>
                      <span className={styles.kvLabel}>Accessories Bill No.</span>
                      <span className={styles.kvValue}>{accessories.bill_number || 'No bill yet'}</span>
                    </div>
                    <div className={styles.kvBox}>
                      <span className={styles.kvLabel}>Bill Total / Margin</span>
                      <span className={styles.kvValue}>
                        Rs. {Number(accessories.total_bill_amount || 0).toLocaleString('en-IN')} ·{' '}
                        {accessories.margin_signed ? 'Margin Signed' : 'Margin Pending'}
                      </span>
                    </div>
                  </div>
                )}

                {isFinancialClosed ? (
                  <div className={styles.issuedSummaryBanner}>
                    <div className={styles.issuedSummaryText}>
                      <strong>Financial Closure Recorded</strong>
                      <small>{delivery?.financial_closure_notes || 'Cleared for Security gate pass release.'}</small>
                    </div>
                  </div>
                ) : (
                  <div className={styles.formSubmitWrap}>
                    <ActionForm
                      action={recordFinancialClosure}
                      label="Complete Financial Closure & Send to Security"
                      disabled={!isCleared || accessoriesMarginMissing}
                      disabledReason={
                        !isCleared
                          ? 'Complete Accounts clearance first.'
                          : 'Accessories profit/loss margin signature required first.'
                      }
                    >
                      <input type="hidden" name="operation" value={operationId} />
                      <input type="hidden" name="booking" value={bookingId} />
                      <input type="hidden" name="revision" value={revision} />
                      <label className={styles.fieldLabel} style={{ marginBottom: '10px' }}>
                        Closure Verification Notes
                        <input
                          name="notes"
                          placeholder="e.g. All vehicle & accessory bills settled"
                          className={styles.inputControl}
                        />
                      </label>
                    </ActionForm>
                  </div>
                )}
              </div>

              {/* Card B: Physical File Return from Security & Final Archive */}
              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Final Physical File Archive</h3>
                  {!splitMode && <span className={styles.cardHint}>Records physical originals audit and archive rack location after Security return</span>}
                </div>

                {isArchived ? (
                  <div className={styles.issuedSummaryBanner}>
                    <div className={styles.issuedSummaryText}>
                      <strong>Archived at {delivery?.archive_location || 'Accounts Storage'}</strong>
                      <small>Lifecycle completed and all physical originals audited.</small>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className={styles.checkList}>
                      {ARCHIVE_CHECK_ITEMS.map(item => (
                        <label
                          key={item.key}
                          className={`${styles.checkRow} ${archiveChecks[item.key] ? styles.checkRowChecked : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(archiveChecks[item.key])}
                            onChange={e => setArchiveChecks(c => ({ ...c, [item.key]: e.target.checked }))}
                          />
                          <span>{item.label}</span>
                        </label>
                      ))}
                    </div>

                    <div className={styles.formSubmitWrap}>
                      <ActionForm
                        action={recordFinalArchive}
                        label="Confirm Physical Return & Archive File"
                        disabled={!isReturnedBySecurity}
                        disabledReason="Awaiting physical file return from Security post-delivery."
                      >
                        <input type="hidden" name="operation" value={operationId} />
                        <input type="hidden" name="booking" value={bookingId} />
                        <input type="hidden" name="revision" value={revision} />
                        <input type="hidden" name="audit_json" value={JSON.stringify(archiveChecks)} />
                        <label className={styles.fieldLabel} style={{ marginBottom: '10px' }}>
                          Archive Rack / Box Location
                          <input
                            name="location"
                            required
                            placeholder="e.g. Rack B4 / Box 12 / 2026-DEC"
                            className={styles.inputControl}
                          />
                        </label>
                      </ActionForm>
                    </div>
                  </>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
