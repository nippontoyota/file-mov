'use client';

import { useState, useActionState, useEffect, useRef } from 'react';
import { toast } from '@/components/toast';
import { recordPayment } from '@/modules/cashier/actions';
import { sendToCashier } from '@/modules/bookings/actions';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { InHouseSelect, type SelectOption } from './in-house-select';
import styles from './booking.module.css';

const PAYMENT_OPTIONS: SelectOption[] = [
  { value: 'upi', label: 'UPI (GPay / PhonePe / QR)' },
  { value: 'card', label: 'Card (POS Terminal)' },
  { value: 'cheque', label: 'Cheque / Demand Draft' },
  { value: 'cash', label: 'Cash (Counter Deposit)' },
];

const AMOUNT_OPTIONS: SelectOption[] = [
  { value: '25000', label: '₹25,000' },
  { value: '50000', label: '₹50,000' },
  { value: '100000', label: '₹1,00,000' },
  { value: '500000', label: '₹5,00,000' },
];

interface PaymentRecord {
  id: string;
  booking_id: string;
  amount: number | string;
  payment_method: string;
  reference_no: string;
  proof_document_id?: string | null;
  receipt_document_id?: string | null;
  status: string;
  receipt_no?: string | null;
  created_at: string;
}

export function AdvancePaymentSection({
  bookingId,
  bookingNumber,
  revision,
  payment,
  editable,
  bookingState,
  missingFields = [],
}: {
  bookingId: string;
  bookingNumber?: string;
  revision?: number;
  payment: PaymentRecord | null;
  isSentToCashier?: boolean;
  editable: boolean;
  bookingState?: string;
  missingFields?: string[];
}) {
  const [isEditing, setIsEditing] = useState(!payment && editable);
  const [selectedMethod, setSelectedMethod] = useState(payment?.payment_method || 'upi');
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [counterOpId, setCounterOpId] = useState(() => crypto.randomUUID());
  const [selectedProofName, setSelectedProofName] = useState('');
  const proofInputRef = useRef<HTMLInputElement | null>(null);
  const [recordState, submitRecord, isRecording] = useActionState(recordPayment, {});
  const [counterState, submitCounterSend, isSendingCounter] = useActionState(sendToCashier, {});
  const [prevRecordState, setPrevRecordState] = useState(recordState);
  const [prevCounterState, setPrevCounterState] = useState(counterState);
  const isCash = selectedMethod === 'cash';
  const hasMissingDetails = missingFields.length > 0;
  const isWithCashier = bookingState === 'cashier_review';

  if (recordState !== prevRecordState) {
    setPrevRecordState(recordState);
    if (recordState.success) {
      setIsEditing(false);
      setOperationId(crypto.randomUUID());
      setSelectedProofName('');
    }
  }

  if (counterState !== prevCounterState) {
    setPrevCounterState(counterState);
    if (counterState.success) {
      setIsEditing(false);
      setCounterOpId(crypto.randomUUID());
    }
  }

  useEffect(() => {
    if (recordState.error) {
      toast.error(recordState.error);
    } else if (recordState.success) {
      toast.success(recordState.success);
    }
  }, [recordState]);

  useEffect(() => {
    if (counterState.error) {
      toast.error(counterState.error);
    } else if (counterState.success) {
      toast.success(counterState.success);
    }
  }, [counterState]);

  return (
    <section style={{ marginTop: '20px' }}>
      <h2 style={{ fontSize: '16px', fontWeight: 750, letterSpacing: '-0.015em', margin: '0 0 12px', color: '#0f766e' }}>Advance Payment</h2>

      {payment && !isEditing ? (
        <div style={{ border: '1px solid var(--line)', borderRadius: '8px', padding: '18px 20px', background: '#ffffff', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <strong style={{ fontSize: '22px', fontWeight: 700, color: 'var(--ink)' }}>
                  ₹{Number(payment.amount).toLocaleString('en-IN')}
                </strong>
                <span style={{ padding: '2px 8px', background: '#f1f3f5', borderRadius: '4px', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)' }}>
                  {payment.payment_method}
                </span>
              </div>
              <div style={{ color: 'var(--muted)', fontSize: '13px', marginTop: '4px' }}>
                {payment.reference_no ? (
                  <>
                    Reference: <strong>{payment.reference_no}</strong> ·{' '}
                  </>
                ) : null}
                Recorded {new Date(payment.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
              </div>
            </div>
            <div>
              <span
                style={{
                  padding: '4px 12px',
                  borderRadius: '20px',
                  fontSize: '12px',
                  fontWeight: 650,
                  background: payment.status === 'verified' ? '#ecfdf5' : '#fffbeb',
                  color: payment.status === 'verified' ? '#059669' : '#b45309',
                  border: payment.status === 'verified' ? '1px solid #a7f3d0' : '1px solid #fef3c7',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                {payment.status === 'verified'
                  ? payment.receipt_no
                    ? `Cashier Verified · Receipt #${payment.receipt_no}`
                    : 'Cashier Verified · Receipt Attached'
                  : isWithCashier
                  ? 'With Cashier · Awaiting Official Receipt'
                  : 'Payment Recorded · Not Yet Sent to Cashier'}
              </span>
            </div>
          </div>

          {(payment.receipt_document_id || payment.proof_document_id || (editable && payment.status !== 'verified')) && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '12px', borderTop: '1px solid #f1f5f9', flexWrap: 'wrap', gap: '10px' }}>
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                {payment.receipt_document_id && (
                  <DocumentPreviewModal
                    documentId={payment.receipt_document_id}
                    label="Official Receipt"
                    title={payment.receipt_no ? `Official Receipt #${payment.receipt_no}` : 'Official Receipt'}
                    subtitle={`Booking ${bookingNumber || ''} · ${payment.payment_method?.toUpperCase()} payment of ₹${Number(payment.amount).toLocaleString('en-IN')}`}
                  />
                )}
                {payment.proof_document_id && payment.proof_document_id !== payment.receipt_document_id && (
                  <DocumentPreviewModal
                    documentId={payment.proof_document_id}
                    label="Customer Slip"
                    title="Customer Booking Advance Payment Slip"
                    subtitle={`Booking ${bookingNumber || ''} · ${payment.payment_method?.toUpperCase()} payment of ₹${Number(payment.amount).toLocaleString('en-IN')}`}
                  />
                )}
              </div>

              {editable && payment.status !== 'verified' && !isWithCashier && typeof revision === 'number' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <form action={submitCounterSend} style={{ display: 'inline' }}>
                    <input type="hidden" name="operation" value={counterOpId} />
                    <input type="hidden" name="booking" value={bookingId} />
                    <input type="hidden" name="revision" value={revision} />
                    <button
                      type="submit"
                      disabled={isSendingCounter || hasMissingDetails}
                      style={{
                        padding: '6px 14px',
                        fontSize: '13px',
                        borderRadius: '6px',
                        background: hasMissingDetails ? '#f1f5f9' : '#da152b',
                        border: hasMissingDetails ? '1px solid #cbd5e1' : '1px solid #da152b',
                        color: hasMissingDetails ? '#64748b' : '#ffffff',
                        fontWeight: 650,
                        cursor: hasMissingDetails ? 'not-allowed' : 'pointer',
                      }}
                    >
                      {isSendingCounter ? 'Sending...' : 'Send to Cashier'}
                    </button>
                  </form>
                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    style={{
                      padding: '6px 14px',
                      fontSize: '13px',
                      borderRadius: '6px',
                      background: '#ffffff',
                      border: '1px solid var(--line)',
                      color: 'var(--ink)',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 20h9" />
                      <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                    </svg>
                    <span>Edit Details</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      ) : editable ? (
        <div style={{ border: '1px solid var(--line)', borderRadius: '8px', padding: '20px', background: '#ffffff' }}>
          {hasMissingDetails && (
            <div style={{ marginBottom: '14px', padding: '10px 12px', borderRadius: '6px', background: '#fff1f2', border: '1px solid #fecdd3', color: '#9f1239', fontSize: '12.5px', fontWeight: 600 }}>
              Complete &amp; save the missed Booking Details above ({missingFields.join(', ')}) before sending to Cashier.
            </div>
          )}
          <form action={submitRecord}>
            <input type="hidden" name="operation" value={operationId} />
            <input type="hidden" name="booking" value={bookingId} />

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '16px', marginBottom: '16px' }}>
              <div style={{ fontSize: '13px', fontWeight: 550, margin: 0 }}>
                <span>
                  Payment Mode <strong style={{ color: '#dc2626', fontWeight: 700 }} aria-hidden="true">*</strong>
                </span>
                <InHouseSelect
                  name="method"
                  label="Payment Mode"
                  value={selectedMethod}
                  onChange={setSelectedMethod}
                  options={PAYMENT_OPTIONS}
                  required
                />
              </div>

              <div style={{ fontSize: '13px', fontWeight: 550, margin: 0 }}>
                <span>
                  Advance Amount <strong style={{ color: '#dc2626', fontWeight: 700 }} aria-hidden="true">*</strong>
                </span>
                <InHouseSelect
                  name="amount"
                  label="Advance Amount"
                  defaultValue={payment ? String(payment.amount) : '25000'}
                  options={AMOUNT_OPTIONS}
                  required
                />
              </div>

              <label style={{ fontSize: '13px', fontWeight: 550, margin: 0 }}>
                <span>Reference / UTR / Cheque No</span>
                <input
                  name="reference"
                  defaultValue={payment?.reference_no || ''}
                  placeholder="Optional · e.g. UTR-982189 / CHQ-0021"
                  maxLength={100}
                  style={{ display: 'block', width: '100%', marginTop: '4px', padding: '9px 12px', borderRadius: '6px', border: '1px solid #d4dbe0', fontSize: '15px' }}
                />
              </label>

              <div style={{ fontSize: '13px', fontWeight: 550, margin: 0 }}>
                <span>
                  Proof / Screenshot{' '}
                  <span style={{ fontWeight: 500, color: '#64748b', fontSize: '12px' }}>
                    {isCash ? '(Optional for Cash)' : '(Optional here · Cashier can attach)'}
                  </span>
                </span>
                <input
                  ref={proofInputRef}
                  name="proof_file"
                  type="file"
                  aria-label="Proof or Screenshot"
                  accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    setSelectedProofName(file && file.size > 0 ? file.name : '');
                  }}
                  style={{ display: 'none' }}
                />
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
                  <button
                    type="button"
                    onClick={() => proofInputRef.current?.click()}
                    style={{
                      flex: 1,
                      minHeight: '42px',
                      padding: '8px 12px',
                      borderRadius: '6px',
                      border: selectedProofName ? '1px solid #86efac' : '1px dashed #cbd5e1',
                      background: selectedProofName ? '#f0fdf4' : '#f8fafc',
                      color: selectedProofName ? '#15803d' : '#334155',
                      fontSize: '13.5px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      textAlign: 'left',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {selectedProofName || '+ Choose payment slip (PDF / JPEG)'}
                  </button>
                  {selectedProofName && (
                    <button
                      type="button"
                      onClick={() => {
                        if (proofInputRef.current) proofInputRef.current.value = '';
                        setSelectedProofName('');
                      }}
                      style={{
                        minHeight: '42px',
                        padding: '0 12px',
                        borderRadius: '6px',
                        border: '1px solid var(--line)',
                        background: '#ffffff',
                        color: 'var(--muted)',
                        fontSize: '12.5px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginTop: '18px' }}>
              <button
                type="submit"
                name="action_type"
                value="send_to_cashier"
                disabled={isRecording || hasMissingDetails}
                style={{
                  background: hasMissingDetails ? '#f1f5f9' : '#da152b',
                  color: hasMissingDetails ? '#64748b' : '#ffffff',
                  border: hasMissingDetails ? '1px solid #cbd5e1' : '1px solid #da152b',
                  fontWeight: 650,
                  padding: '11px 20px',
                  borderRadius: '6px',
                  cursor: hasMissingDetails ? 'not-allowed' : 'pointer',
                }}
              >
                {isRecording ? 'Sending to Cashier...' : payment ? 'Update & Send to Cashier' : 'Save & Send to Cashier'}
              </button>

              {payment && (
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className={styles.secondaryAction}
                  style={{ padding: '11px 18px', cursor: 'pointer' }}
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          {!payment && typeof revision === 'number' && (
            <form action={submitCounterSend} style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
              <input type="hidden" name="operation" value={counterOpId} />
              <input type="hidden" name="booking" value={bookingId} />
              <input type="hidden" name="revision" value={revision} />
              <span style={{ fontSize: '12.5px', color: 'var(--muted)' }}>
                Customer paying directly at Cashier counter? Send file now so Cashier enters amount &amp; attaches receipt.
              </span>
              <button
                type="submit"
                disabled={isSendingCounter || hasMissingDetails}
                className={styles.secondaryAction}
                style={{ padding: '8px 16px', fontSize: '13px', cursor: hasMissingDetails ? 'not-allowed' : 'pointer' }}
              >
                {isSendingCounter ? 'Sending...' : 'Send to Cashier (Counter Payment)'}
              </button>
            </form>
          )}
        </div>
      ) : isWithCashier ? (
        <p style={{ color: 'var(--muted)', fontSize: '13.5px', margin: 0 }}>
          With Cashier — counter payment pending receipt.
        </p>
      ) : (
        <p style={{ color: 'var(--muted)', fontSize: '14px' }}>No advance payment recorded for this booking file.</p>
      )}
    </section>
  );
}
