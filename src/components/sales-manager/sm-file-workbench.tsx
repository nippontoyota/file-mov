'use client';

import { useState, useActionState } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence, type Variants } from 'framer-motion';
import { allocateVehicleSM } from '@/modules/bookings/actions';
import { ObfPreviewModal, type SubmissionInfo } from '@/components/bookings/obf-preview-modal';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import type { BookingData } from '@/modules/bookings/fields';
import styles from './sm-file-workbench.module.css';

interface BookingDoc {
  id: string;
  kind: string;
  filename: string;
  status: string;
  version: number;
}

interface PaymentRecord {
  id: string;
  amount: number | string;
  payment_method: string;
  payment_type: string;
  reference_no: string;
  status: string;
  receipt_no?: string | null;
  created_at: string;
  proof_document_id?: string | null;
}

interface SmFileWorkbenchProps {
  booking: {
    id: string;
    customer_id?: string | null;
    state: string;
    revision: number;
    updated_at: string;
    data: any;
    so_name?: string | null;
    branches?: { name: string } | null;
    teams?: { name: string } | null;
  };
  data: BookingData;
  sub?: (SubmissionInfo & { tl_approved_at?: string | null }) | null;
  documents: BookingDoc[];
  payments: PaymentRecord[];
  asParam?: string;
}

const containerVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.08,
      delayChildren: 0.04,
    },
  },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 14 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] },
  },
};

export function SmFileWorkbench({
  booking,
  data,
  sub,
  documents,
  payments,
  asParam,
}: SmFileWorkbenchProps) {
  const [allocationRef, setAllocationRef] = useState('');
  const [formState, formAction, isPending] = useActionState(allocateVehicleSM, {});

  const isAwaitingAllocation = booking.state === 'sm_review';
  const isAllocated = booking.state === 'allocated' || booking.state === 'bo_review' || Boolean(sub?.allocation_ref);
  const currentChassis = sub?.allocation_ref || (data as Record<string, unknown>).allocation_ref as string || '';

  const advancePayment = payments.find(p => p.payment_type === 'booking_advance') || payments[0] || null;
  const aadhaarDoc = documents.find(d => d.kind === 'aadhaar' && d.status === 'ready');
  const panDoc = documents.find(d => d.kind === 'pan' && d.status === 'ready');

  const asQuery = asParam ? `?as=${asParam}` : '';

  return (
    <motion.div
      className={styles.workbench}
      variants={containerVariants}
      initial="hidden"
      animate="visible"
    >
      {/* Top Navigation */}
      <motion.div className={styles.topBar} variants={itemVariants}>
        <Link href={`/sales-manager${asQuery}`} className={styles.backLink}>
          ← Back to Sales Manager Desk
        </Link>
        <div className={styles.topBarActions}>
          <ObfPreviewModal booking={booking} advancePayment={advancePayment} submission={sub} />
        </div>
      </motion.div>

      {/* Main Header Card */}
      <motion.div className={styles.headerCard} variants={itemVariants}>
        <div className={styles.headerTitleGroup}>
          <h1>{data.customer_name || 'Customer Booking File'}</h1>
          <div className={styles.headerMeta}>
            <span>Booking #{data.booking_number || booking.id.slice(0, 8)}</span>
            <span className={styles.dot} />
            <span>{booking.branches?.name || 'Showroom'}</span>
            <span className={styles.dot} />
            <span>SO: {booking.so_name || 'Sales Officer'}</span>
          </div>
        </div>

        <div>
          {isAllocated ? (
            <span className={`${styles.statusBadge} ${styles.badgeGreen}`}>
              Signed & Allocated
            </span>
          ) : isAwaitingAllocation ? (
            <span className={`${styles.statusBadge} ${styles.badgeAmber}`}>
              Ready for Allocation & Signature
            </span>
          ) : (
            <span className={`${styles.statusBadge} ${styles.badgeBlue}`}>
              Status: {booking.state.toUpperCase()}
            </span>
          )}
        </div>
      </motion.div>

      {/* 2-Column Responsive Layout */}
      <div className={styles.grid}>
        {/* Left Column: Commercials, KYC, and Payments */}
        <div className={styles.leftColumn}>
          {/* Vehicle & Commercial Specifications */}
          <motion.div className={styles.card} variants={itemVariants}>
            <div className={styles.cardHeader}>
              <h2 className={styles.cardTitle}>Vehicle Specification</h2>
              <span style={{ fontSize: '12px', color: 'var(--muted)', fontWeight: 600 }}>Commercial Terms</span>
            </div>

            <div className={styles.vehicleHighlight}>
              <div className={styles.vehicleModel}>{data.model || 'Model Not Specified'}</div>
              <div className={styles.vehicleSpecs}>
                {[data.suffix_1, data.colour_1, data.interior_colour].filter(Boolean).join(' · ') || 'Standard Specification'}
              </div>
            </div>

            <div className={styles.dataList}>
              <div className={styles.dataRow}>
                <span className={styles.dataLabel}>Contact Person:</span>
                <span className={styles.dataValue}>{data.contact_person || '—'}</span>
              </div>
              <div className={styles.dataRow}>
                <span className={styles.dataLabel}>Communication Address:</span>
                <span className={styles.dataValue}>
                  {[data.communication_address, data.pin ? `PIN: ${data.pin}` : ''].filter(Boolean).join(', ') || '—'}
                </span>
              </div>
              <div className={styles.dataRow}>
                <span className={styles.dataLabel}>Registration Details:</span>
                <span className={styles.dataValue}>
                  {data.registration_same === 'yes'
                    ? 'Same as Booking Customer'
                    : data.registration_name
                    ? `${data.registration_name} (${data.registration_address || ''})`
                    : 'Individual Registration'}
                </span>
              </div>
              <div className={styles.dataRow}>
                <span className={styles.dataLabel}>Sales Executive:</span>
                <span className={styles.dataValue}>{booking.so_name || '—'}</span>
              </div>
              {sub?.tl_approved_at && (
                <div className={styles.dataRow}>
                  <span className={styles.dataLabel}>TL Verification:</span>
                  <span className={styles.dataValue} style={{ color: '#047857' }}>
                    Verified on {new Date(sub.tl_approved_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' })}
                  </span>
                </div>
              )}
            </div>
          </motion.div>

          {/* Financial & Advance Verification */}
          <motion.div className={styles.card} variants={itemVariants}>
            <div className={styles.cardHeader}>
              <h2 className={styles.cardTitle}>Advance Payment</h2>
              {advancePayment?.status === 'verified' ? (
                <span className={`${styles.statusBadge} ${styles.badgeGreen}`} style={{ padding: '3px 10px', fontSize: '11px' }}>
                  Cashier Verified
                </span>
              ) : (
                <span className={`${styles.statusBadge} ${styles.badgeAmber}`} style={{ padding: '3px 10px', fontSize: '11px' }}>
                  Pending Verification
                </span>
              )}
            </div>

            {advancePayment ? (
              <div className={styles.dataList}>
                <div className={styles.dataRow}>
                  <span className={styles.dataLabel}>Advance Amount:</span>
                  <span className={styles.dataValue} style={{ fontSize: '18px', fontWeight: 750, color: '#065f46' }}>
                    ₹{Number(advancePayment.amount).toLocaleString('en-IN')}
                  </span>
                </div>
                <div className={styles.dataRow}>
                  <span className={styles.dataLabel}>Payment Mode:</span>
                  <span className={styles.dataValue} style={{ textTransform: 'uppercase' }}>
                    {advancePayment.payment_method}
                  </span>
                </div>
                <div className={styles.dataRow}>
                  <span className={styles.dataLabel}>Reference / UTR:</span>
                  <span className={styles.dataValue}>{advancePayment.reference_no}</span>
                </div>
                <div className={styles.dataRow}>
                  <span className={styles.dataLabel}>Dealership Receipt:</span>
                  <span className={styles.dataValue} style={{ fontWeight: 700, color: '#1e40af' }}>
                    {advancePayment.receipt_no || 'Receipt Pending'}
                  </span>
                </div>
                {advancePayment.proof_document_id && (
                  <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid #f1f5f9' }}>
                    <DocumentPreviewModal
                      documentId={advancePayment.proof_document_id}
                      label="View Counter Payment Slip"
                      title="Customer Advance Payment Slip"
                    />
                  </div>
                )}
              </div>
            ) : (
              <p style={{ color: 'var(--muted)', fontSize: '13px', margin: 0 }}>
                No advance payment record found for this booking.
              </p>
            )}
          </motion.div>

          {/* KYC Document Verification */}
          <motion.div className={styles.card} variants={itemVariants}>
            <div className={styles.cardHeader}>
              <h2 className={styles.cardTitle}>Mandatory KYC Documents</h2>
              <span style={{ fontSize: '12px', color: 'var(--muted)', fontWeight: 600 }}>Statutory Checklist</span>
            </div>

            <div className={styles.docsRow}>
              <div className={styles.docItem}>
                <div>
                  <div className={styles.docTitle}>Aadhaar Card</div>
                  <div style={{ fontSize: '11px', color: aadhaarDoc ? '#047857' : '#b45309', fontWeight: 600 }}>
                    {aadhaarDoc ? 'Attached & Verified' : 'Missing'}
                  </div>
                </div>
                {aadhaarDoc && (
                  <DocumentPreviewModal
                    documentId={aadhaarDoc.id}
                    label="Preview"
                    title="Aadhaar Card Preview"
                  />
                )}
              </div>

              <div className={styles.docItem}>
                <div>
                  <div className={styles.docTitle}>PAN Card</div>
                  <div style={{ fontSize: '11px', color: panDoc ? '#047857' : '#b45309', fontWeight: 600 }}>
                    {panDoc ? 'Attached & Verified' : 'Missing'}
                  </div>
                </div>
                {panDoc && (
                  <DocumentPreviewModal
                    documentId={panDoc.id}
                    label="Preview"
                    title="PAN Card Preview"
                  />
                )}
              </div>
            </div>
          </motion.div>
        </div>

        {/* Right Column: Vehicle Allocation & Dealer Authorization */}
        <div className={styles.rightColumn}>
          <motion.div
            className={`${styles.actionCard} ${isAllocated ? styles.actionCardAllocated : styles.actionCardReady}`}
            variants={itemVariants}
          >
            <div className={styles.cardHeader} style={{ marginBottom: '12px', paddingBottom: '10px' }}>
              <h2 className={styles.cardTitle}>
                {isAllocated ? 'Vehicle Allocated & Authorised' : 'Vehicle Allocation & Sign'}
              </h2>
            </div>

            {isAllocated ? (
              <div>
                <p style={{ fontSize: '13px', color: '#047857', margin: '0 0 12px', lineHeight: 1.4 }}>
                  Vehicle allocation has been completed. The Dealer Authorised Signatory seal has been stamped on the Order Booking Form.
                </p>

                <div className={styles.allocatedBadgeWrap}>
                  <img
                    src="/images/verified.png"
                    alt="Verified Signatory Stamp"
                    className={styles.verifiedStamp}
                  />
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#047857' }}>
                      Allocated Chassis / VIN
                    </div>
                    <div className={styles.allocatedVin}>
                      {currentChassis || sub?.allocation_ref || 'CHASSIS-ASSIGNED'}
                    </div>
                    {sub?.allocated_at && (
                      <div className={styles.allocatedMeta}>
                        Allocated {new Date(sub.allocated_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}
                        {sub.allocator_name ? ` by ${sub.allocator_name}` : ''}
                      </div>
                    )}
                  </div>
                </div>

                <div className={styles.handoverBox}>
                  <strong>Current Stage: Back Office Coordination</strong>
                  <p style={{ margin: '4px 0 0' }}>
                    This file is currently with the Back Office desk for Form 20 RTO preparation, PDI inspection, and insurance issuing.
                  </p>
                </div>
              </div>
            ) : isAwaitingAllocation ? (
              <div>
                <p style={{ fontSize: '13px', color: 'var(--muted)', margin: '0 0 16px', lineHeight: 1.4 }}>
                  Team Leader has reviewed and approved this file. Enter the allotted vehicle Chassis / VIN number from showroom inventory to authorize and hand over to Back Office.
                </p>

                <AnimatePresence>
                  {formState.error && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      style={{
                        padding: '10px 14px',
                        borderRadius: '6px',
                        background: '#fef2f2',
                        border: '1px solid #fecaca',
                        color: '#991b1b',
                        fontSize: '13px',
                        marginBottom: '14px',
                      }}
                    >
                      {formState.error}
                    </motion.div>
                  )}
                </AnimatePresence>

                <form action={formAction} className={styles.allocationForm}>
                  <input type="hidden" name="booking" value={booking.id} />
                  <input type="hidden" name="operation" value={crypto.randomUUID()} />
                  <input type="hidden" name="revision" value={booking.revision} />
                  <input type="hidden" name="return_to" value="sm_desk" />
                  <input type="hidden" name="as" value={asParam || 'sm'} />

                  <div className={styles.inputGroup}>
                    <label className={styles.inputLabel} htmlFor="allocation_ref">
                      Vehicle Chassis / VIN Number <span style={{ color: '#da152b' }}>*</span>
                    </label>
                    <input
                      id="allocation_ref"
                      name="allocation_ref"
                      required
                      placeholder="e.g. MBJ11AB40P000982"
                      value={allocationRef}
                      onChange={(e) => setAllocationRef(e.target.value.toUpperCase())}
                      className={styles.vinInput}
                      maxLength={50}
                    />
                    <span className={styles.inputHint}>
                      Enter the 17-character VIN or Chassis number from the yard allotment register.
                    </span>
                  </div>

                  <motion.button
                    type="submit"
                    disabled={isPending || !allocationRef.trim()}
                    className={styles.primaryButton}
                    whileHover={{ scale: allocationRef.trim() ? 1.01 : 1 }}
                    whileTap={{ scale: allocationRef.trim() ? 0.99 : 1 }}
                  >
                    {isPending ? 'Allocating & Signing...' : 'Sign & Allocate Vehicle →'}
                  </motion.button>
                </form>

                <p style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '14px', lineHeight: 1.4 }}>
                  Executing this action applies the official Dealer Authorised Signatory rubber stamp to the Order Booking Form and records your digital signature.
                </p>
              </div>
            ) : (
              <div style={{ color: 'var(--muted)', fontSize: '13px', padding: '12px 0' }}>
                <p>This booking file is currently in <strong>{booking.state.toUpperCase()}</strong> stage.</p>
                <p>Vehicle allocation is only available when the file is in <strong>SM_REVIEW</strong> stage following Team Leader verification.</p>
              </div>
            )}
          </motion.div>
        </div>
      </div>
    </motion.div>
  );
}
