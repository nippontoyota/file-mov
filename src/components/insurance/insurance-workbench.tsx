'use client';

import { useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { ActionForm } from '@/components/action-form';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { bookingData } from '@/modules/bookings/fields';
import { recordInsurancePolicy } from '@/modules/insurance/actions';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { Json } from '@/lib/database.types';
import styles from './insurance-workbench.module.css';

const INSURER_PRESETS = [
  'ICICI Lombard General Insurance',
  'Tata AIG General Insurance',
  'HDFC ERGO General Insurance',
  'Bajaj Allianz General Insurance',
  'The New India Assurance Co. Ltd',
];

const ADD_ON_OPTIONS = [
  { id: 'zero_dep', label: 'Zero Depreciation' },
  { id: 'engine_protect', label: 'Engine Protect' },
  { id: 'return_to_invoice', label: 'Return to Invoice' },
  { id: 'rsa', label: 'Roadside Assistance (RSA)' },
  { id: 'consumables', label: 'Consumables Cover' },
];

export interface InsurancePolicyRecord {
  id: string;
  status: string;
  company_name?: string | null;
  policy_number?: string | null;
  policy_type?: string | null;
  idv_amount?: number | string | null;
  premium_amount?: number | string | null;
  policy_start_date?: string | null;
  policy_end_date?: string | null;
  nominee_name?: string | null;
  nominee_relation?: string | null;
  nominee_age?: number | null;
  hypothecation_bank?: string | null;
  add_ons?: unknown;
  document_id?: string | null;
  tally_ref?: string | null;
  issued_at?: string | null;
}

interface InsuranceWorkbenchProps {
  bookingId: string;
  revision: number;
  bookingDataRaw: Json;
  allocationRef?: string | null;
  prep: {
    insurance_dispatched_at?: string | null;
    insurance_completed_at?: string | null;
    form20_data?: Partial<Form20Data> | null;
  } | null;
  policy?: InsurancePolicyRecord | null;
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

export function InsuranceWorkbench({
  bookingId,
  revision,
  bookingDataRaw,
  allocationRef,
  prep,
  policy,
  policyDoc,
  asParam = '',
  splitMode = false,
}: InsuranceWorkbenchProps) {
  const parsed = bookingData(bookingDataRaw);
  const f20 = (prep?.form20_data ?? null) as Partial<Form20Data> | null;
  const isIssued = policy?.status === 'issued';

  const [step, setStep] = useState<'verify' | 'policy'>(() => (isIssued ? 'policy' : 'verify'));
  const [prevRevision, setPrevRevision] = useState(revision);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());

  if (revision !== prevRevision) {
    setPrevRevision(revision);
    setOperationId(crypto.randomUUID());
  }

  // Step 1 verification checklist state (Steps 1, 5, 6 of diagram)
  const [checks, setChecks] = useState({
    received: Boolean(prep?.insurance_dispatched_at || isIssued),
    customerKyc: Boolean(isIssued),
    bankDetails: Boolean(isIssued),
    tibCrossCheck: Boolean(isIssued),
  });

  // Form defaults resolved from existing policy -> Form 20 -> booking OBF
  const chassisNo = f20?.chassis_no || allocationRef || '';
  const engineNo = f20?.engine_no || '';
  const fullName = f20?.full_name || parsed.customer_name || '';
  const guardian = f20?.son_wife_daughter_of || '';
  const age = f20?.age || '';
  const mobile = f20?.mobile_number || parsed.contact_person || '';
  const panNumber = f20?.pan_number || '';
  const permanentAddress = f20?.permanent_address || parsed.communication_address || '';
  const defaultNominee = policy?.nominee_name || f20?.nominee_name || '';
  const defaultNomineeRel = policy?.nominee_relation || f20?.nominee_relationship || '';
  const defaultBank = policy?.hypothecation_bank
    || (f20?.agreement_type && f20.agreement_type !== 'none' ? f20.financier_name : '')
    || '';

  const [companyName, setCompanyName] = useState(
    () => policy?.company_name || f20?.insurance_company || 'ICICI Lombard General Insurance'
  );

  const todayIso = new Date().toISOString().split('T')[0];
  const nextYearDate = new Date();
  nextYearDate.setFullYear(nextYearDate.getFullYear() + 1);
  nextYearDate.setDate(nextYearDate.getDate() - 1);
  const defaultEndIso = nextYearDate.toISOString().split('T')[0];

  const existingAddOns = Array.isArray(policy?.add_ons)
    ? policy.add_ons.map(item => String(item))
    : ['zero_dep', 'engine_protect'];

  const returnTo = `/insurance/${bookingId}?toast=policy_issued${asParam ? `&as=${encodeURIComponent(asParam)}` : ''}`;

  const allChecksVerified = checks.received && checks.customerKyc && checks.bankDetails && checks.tibCrossCheck;

  return (
    <MotionConfig reducedMotion="user">
      <div className={`${styles.wrap} ${splitMode ? styles.wrapSplit : ''}`}>
        {/* Top Segmented Step Switcher + Status */}
        <div className={styles.stepHeader}>
          <div className={styles.stepTabs} role="tablist" aria-label="Insurance Workflow Steps">
            <button
              type="button"
              role="tab"
              aria-selected={step === 'verify'}
              className={`${styles.stepTabBtn} ${step === 'verify' ? styles.stepTabBtnActive : ''}`}
              onClick={() => setStep('verify')}
            >
              {step === 'verify' && (
                <motion.span
                  layoutId={`ins-step-pill-${bookingId}`}
                  className={styles.stepTabPill}
                  transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.68 }}
                  aria-hidden="true"
                />
              )}
              <span className={styles.stepTabLabel}>
                <span className={`${styles.stepNum} ${allChecksVerified ? styles.stepNumDone : ''}`}>01</span>
                <span>Verify &amp; TIB Prep</span>
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={step === 'policy'}
              className={`${styles.stepTabBtn} ${step === 'policy' ? styles.stepTabBtnActive : ''}`}
              onClick={() => setStep('policy')}
            >
              {step === 'policy' && (
                <motion.span
                  layoutId={`ins-step-pill-${bookingId}`}
                  className={styles.stepTabPill}
                  transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.68 }}
                  aria-hidden="true"
                />
              )}
              <span className={styles.stepTabLabel}>
                <span className={`${styles.stepNum} ${isIssued ? styles.stepNumDone : ''}`}>02</span>
                <span>Policy &amp; Return to BO</span>
              </span>
            </button>
          </div>

          {isIssued ? (
            <span className={styles.statusBadgeIssued}>Policy Issued · Returned to BO</span>
          ) : (
            <span className={styles.statusBadgePending}>Awaiting Policy Issuance</span>
          )}
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {step === 'verify' ? (
            <motion.div
              key="step-verify"
              className={styles.sectionStack}
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {/* Vehicle & Chassis for Toyota Insurance Broker (Steps 2-3) */}
              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Toyota Insurance Broker — Vehicle Lookup</h3>
                  {!splitMode && <span className={styles.cardHint}>Copy chassis no. to fetch vehicle specs in TIB</span>}
                </div>

                <div className={styles.kvGrid}>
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
                    <span className={styles.kvLabel}>Model &amp; Variant</span>
                    <span className={styles.kvValue}>
                      {parsed.model || 'Toyota Vehicle'} {parsed.suffix_1 ? `(${parsed.suffix_1})` : ''}
                    </span>
                  </div>

                  <div className={styles.kvBox}>
                    <span className={styles.kvLabel}>Colour &amp; Fuel</span>
                    <span className={styles.kvValue}>
                      {f20?.colour || parsed.colour_1 || 'Standard'} · {f20?.fuel_used || 'As per spec'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Customer, Nominee & Bank Details (Steps 4-5) */}
              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Customer, Nominee &amp; Bank Details</h3>
                  {!splitMode && <span className={styles.cardHint}>Cross-check against Split View OBF, KYC &amp; Form 20</span>}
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
                      <span className={styles.kvLabel}>S/o, W/o, or D/o</span>
                      <CopyButton value={guardian} label="Guardian Name" />
                    </div>
                    <span className={styles.kvValue}>{guardian || 'Not entered'}</span>
                  </div>

                  <div className={styles.kvBox}>
                    <div className={styles.kvTop}>
                      <span className={styles.kvLabel}>Mobile</span>
                      <CopyButton value={mobile} label="Mobile" />
                    </div>
                    <span className={styles.kvValue}>{mobile || 'Not entered'}</span>
                  </div>

                  <div className={styles.kvBox}>
                    <div className={styles.kvTop}>
                      <span className={styles.kvLabel}>PAN / Age</span>
                      <CopyButton value={panNumber} label="PAN" />
                    </div>
                    <span className={styles.kvValue}>
                      {panNumber || 'Not entered'}{age ? ` · Age ${age}` : ''}
                    </span>
                  </div>

                  <div className={`${styles.kvBox} ${styles.kvSpan2}`}>
                    <div className={styles.kvTop}>
                      <span className={styles.kvLabel}>Address</span>
                      <CopyButton value={permanentAddress} label="Address" />
                    </div>
                    <span className={styles.kvValue}>{permanentAddress || 'Not entered'}</span>
                  </div>

                  <div className={styles.kvBox}>
                    <div className={styles.kvTop}>
                      <span className={styles.kvLabel}>Nominee</span>
                      <CopyButton value={defaultNominee} label="Nominee" />
                    </div>
                    <span className={styles.kvValue}>
                      {defaultNominee ? `${defaultNominee}${defaultNomineeRel ? ` (${defaultNomineeRel})` : ''}` : 'Not entered'}
                    </span>
                  </div>

                  <div className={styles.kvBox}>
                    <div className={styles.kvTop}>
                      <span className={styles.kvLabel}>Bank / Hypothecation</span>
                      <CopyButton value={defaultBank} label="Financier Bank" />
                    </div>
                    <span className={styles.kvValue}>
                      {defaultBank || (f20?.agreement_type === 'none' ? 'Cash / No Hypothecation' : 'Not entered')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Cross-check Verification Checklist (Steps 1, 5, 6) */}
              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Pre-Issuance Verification</h3>
                </div>

                <div className={styles.checkList}>
                  <label className={`${styles.checkRow} ${checks.received ? styles.checkRowChecked : ''}`}>
                    <input
                      type="checkbox"
                      checked={checks.received}
                      onChange={e => setChecks(c => ({ ...c, received: e.target.checked }))}
                    />
                    <span>1. Physical file received from Back Office</span>
                  </label>

                  <label className={`${styles.checkRow} ${checks.customerKyc ? styles.checkRowChecked : ''}`}>
                    <input
                      type="checkbox"
                      checked={checks.customerKyc}
                      onChange={e => setChecks(c => ({ ...c, customerKyc: e.target.checked }))}
                    />
                    <span>2. Verified customer &amp; nominee details against KYC documents</span>
                  </label>

                  <label className={`${styles.checkRow} ${checks.bankDetails ? styles.checkRowChecked : ''}`}>
                    <input
                      type="checkbox"
                      checked={checks.bankDetails}
                      onChange={e => setChecks(c => ({ ...c, bankDetails: e.target.checked }))}
                    />
                    <span>3. Verified loan / bank hypothecation endorsement</span>
                  </label>

                  <label className={`${styles.checkRow} ${checks.tibCrossCheck ? styles.checkRowChecked : ''}`}>
                    <input
                      type="checkbox"
                      checked={checks.tibCrossCheck}
                      onChange={e => setChecks(c => ({ ...c, tibCrossCheck: e.target.checked }))}
                    />
                    <span>4. Cross-checked chassis &amp; customer entry in Toyota Insurance Broker</span>
                  </label>
                </div>

                <div className={styles.nextStepRow}>
                  <button
                    type="button"
                    className={styles.primaryActionBtn}
                    onClick={() => setStep('policy')}
                  >
                    Proceed to Policy Entry →
                  </button>
                </div>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="step-policy"
              className={styles.sectionStack}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {isIssued && (
                <div className={styles.issuedSummaryBanner}>
                  <div className={styles.issuedSummaryText}>
                    <strong>Policy #{policy?.policy_number} · {policy?.company_name}</strong>
                    <small>
                      Issued &amp; returned to Back Office
                      {policy?.issued_at
                        ? ` on ${new Date(policy.issued_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}`
                        : ''}
                      {policy?.tally_ref ? ` · Tally Ref: ${policy.tally_ref}` : ''}
                    </small>
                  </div>

                  {policyDoc && (
                    <DocumentPreviewModal
                      documentId={policyDoc.id}
                      label={`View Policy PDF${policyDoc.version ? ` (v${policyDoc.version})` : ''}`}
                      title="Motor Insurance Policy Certificate"
                      subtitle={`Policy #${policy?.policy_number || ''}`}
                    />
                  )}
                </div>
              )}

              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3>Record Policy, Retain Copy &amp; Return to BO</h3>
                  {!splitMode && (
                    <span className={styles.cardHint}>Auto-syncs policy number &amp; dates to BO Form 20 and unlocks Accounts</span>
                  )}
                </div>

                <div className={styles.formSubmitWrap}>
                  <ActionForm
                    action={recordInsurancePolicy}
                    label={isIssued ? 'Update Policy & Sync to BO' : 'Issue Policy & Return File to BO'}
                  >
                    <input type="hidden" name="operation" value={operationId} />
                    <input type="hidden" name="booking" value={bookingId} />
                    <input type="hidden" name="revision" value={revision} />
                    <input type="hidden" name="return_to" value={returnTo} />

                    <div className={styles.formGrid}>
                      <div className={`${styles.fieldLabel} ${styles.fieldSpan2}`}>
                        <span>Insurance Company</span>
                        <div className={styles.insurerChips}>
                          {INSURER_PRESETS.map(preset => (
                            <button
                              key={preset}
                              type="button"
                              className={`${styles.insurerChip} ${companyName === preset ? styles.insurerChipActive : ''}`}
                              onClick={() => setCompanyName(preset)}
                            >
                              {preset.replace(' General Insurance', '').replace('The ', '').replace(' Co. Ltd', '')}
                            </button>
                          ))}
                        </div>
                        <input
                          name="company_name"
                          required
                          value={companyName}
                          onChange={e => setCompanyName(e.target.value)}
                          placeholder="Enter underwriter name"
                          className={styles.inputControl}
                        />
                      </div>

                      <label className={styles.fieldLabel}>
                        Policy / Cover Note No.
                        <input
                          name="policy_number"
                          required
                          defaultValue={policy?.policy_number || f20?.insurance_cert_cover_no || ''}
                          placeholder="e.g. 3001/2026/001842"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Policy Type
                        <select
                          name="policy_type"
                          defaultValue={policy?.policy_type || 'comprehensive_1_3'}
                          className={styles.selectControl}
                        >
                          <option value="comprehensive_1_3">Comprehensive (1 Yr OD + 3 Yr TP)</option>
                          <option value="comprehensive_1_1">Comprehensive (1 + 1 Year)</option>
                          <option value="standalone_tp">Standalone Third Party</option>
                          <option value="own_damage_only">Own Damage Only</option>
                        </select>
                      </label>

                      <label className={styles.fieldLabel}>
                        Insured Declared Value (IDV Rs.)
                        <input
                          name="idv_amount"
                          type="number"
                          min="1"
                          step="1"
                          required
                          defaultValue={policy?.idv_amount ? Number(policy.idv_amount) : 1850000}
                          placeholder="e.g. 1850000"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Gross Premium (Rs.)
                        <input
                          name="premium_amount"
                          type="number"
                          min="1"
                          step="1"
                          required
                          defaultValue={policy?.premium_amount ? Number(policy.premium_amount) : 45000}
                          placeholder="e.g. 45000"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Policy Valid From
                        <input
                          name="policy_start_date"
                          type="date"
                          required
                          defaultValue={policy?.policy_start_date || todayIso}
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Policy Valid To
                        <input
                          name="policy_end_date"
                          type="date"
                          defaultValue={policy?.policy_end_date || defaultEndIso}
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Nominee Name
                        <input
                          name="nominee_name"
                          defaultValue={defaultNominee}
                          placeholder="Nominee full name"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Nominee Relationship
                        <input
                          name="nominee_relation"
                          defaultValue={defaultNomineeRel}
                          placeholder="e.g. Spouse / Father"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Nominee Age
                        <input
                          name="nominee_age"
                          type="number"
                          min="1"
                          max="120"
                          defaultValue={policy?.nominee_age ?? ''}
                          placeholder="Optional"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Hypothecation Bank
                        <input
                          name="hypothecation_bank"
                          defaultValue={defaultBank}
                          placeholder="Leave blank if no loan"
                          className={styles.inputControl}
                        />
                      </label>

                      <div className={`${styles.fieldLabel} ${styles.fieldSpan2}`}>
                        <span>Policy Add-ons</span>
                        <div className={styles.addOnsGrid}>
                          {ADD_ON_OPTIONS.map(opt => (
                            <label key={opt.id} className={styles.addOnChip}>
                              <input
                                type="checkbox"
                                name="add_ons"
                                value={opt.id}
                                defaultChecked={existingAddOns.includes(opt.id)}
                              />
                              <span>{opt.label}</span>
                            </label>
                          ))}
                        </div>
                      </div>

                      <label className={styles.fieldLabel}>
                        Tally Entry Reference
                        <input
                          name="tally_ref"
                          defaultValue={policy?.tally_ref || ''}
                          placeholder="Optional Tally voucher / ref"
                          className={styles.inputControl}
                        />
                      </label>

                      <label className={styles.fieldLabel}>
                        Upload Policy Copy (PDF / JPEG)
                        <input
                          name="policy_file"
                          type="file"
                          accept=".pdf,image/jpeg"
                          className={styles.fileInputControl}
                        />
                      </label>
                    </div>
                  </ActionForm>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
