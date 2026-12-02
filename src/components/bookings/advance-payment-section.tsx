'use client';

import { useState, useActionState, useEffect } from 'react';
import { toast } from '@/components/toast';
import { recordPayment } from '@/modules/cashier/actions';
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
  status: string;
  receipt_no?: string | null;
  created_at: string;
}

export function AdvancePaymentSection({
  bookingId,
  bookingNumber,
  payment,
  isSentToCashier,
  editable,
}: {
  bookingId: string;
  bookingNumber?: string;
  payment: PaymentRecord | null;
  isSentToCashier?: boolean;
  editable: boolean;
}) {
  const [isEditing, setIsEditing] = useState(!payment);
  const [selectedMethod, setSelectedMethod] = useState(payment?.payment_method || 'upi');
  const [recordState, submitRecord, isRecording] = useActionState(recordPayment, {});
  const isCash = selectedMethod === 'cash';

  useEffect(() => {
    if (recordState.error) {
      toast.error(recordState.error);
    } else if (recordState.success) {
      toast.success(recordState.success);
      setIsEditing(false);
    }
  }, [recordState]);

  return (
    <section style={{ marginTop: '28px' }}>
      <h2 style={{ fontSize: '18px', fontWeight: 700, margin: '0 0 12px', color: 'var(--ink)' }}>Advance Payment</h2>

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
                Reference: <strong>{payment.reference_no}</strong> · Recorded {new Date(payment.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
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
                  ? `Cashier Verified · Receipt #${payment.receipt_no || ''}`
                  : 'Sent to Cashier · Awaiting Receipt Confirmation'}
              </span>
            </div>
          </div>

          {(payment.proof_document_id || (editable && payment.status !== 'verified')) && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '12px', borderTop: '1px solid #f1f5f9', flexWrap: 'wrap', gap: '10px' }}>
              {payment.proof_document_id ? (
                <DocumentPreviewModal
                  documentId={payment.proof_document_id}
                  label="Preview slip"
                  title="Customer Booking Advance Payment Slip"
                  subtitle={`Booking ${bookingNumber || ''} · ${payment.payment_method?.toUpperCase()} payment of ₹${Number(payment.amount).toLocaleString('en-IN')}`}
                />
              ) : <div />}

              {editable && payment.status !== 'verified' && (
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
                  }}
                >
                  Edit Details
                </button>
              )}
            </div>
          )}
        </div>
      ) : editable ? (
        <div style={{ border: '1px solid var(--line)', borderRadius: '8px', padding: '20px', background: '#ffffff' }}>
          <form action={submitRecord}>
            <input type="hidden" name="operation" value={crypto.randomUUID()} />
            <input type="hidden" name="booking" value={bookingId} />

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '16px', marginBottom: '16px' }}>
              <label style={{ fontSize: '13px', fontWeight: 550, margin: 0 }}>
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
              </label>

              <label style={{ fontSize: '13px', fontWeight: 550, margin: 0 }}>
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
              </label>

              <label style={{ fontSize: '13px', fontWeight: 550, margin: 0 }}>
                <span>
                  Reference / UTR / Cheque No <strong style={{ color: '#dc2626', fontWeight: 700 }} aria-hidden="true">*</strong>
                </span>
                <input
                  name="reference"
                  required
                  defaultValue={payment?.reference_no || ''}
                  placeholder="e.g. UTR-982189 / CHQ-0021"
                  maxLength={100}
                  style={{ display: 'block', width: '100%', marginTop: '4px', padding: '9px 12px', borderRadius: '6px', border: '1px solid #d4dbe0', fontSize: '15px' }}
                />
              </label>

              <label style={{ fontSize: '13px', fontWeight: 550, margin: 0 }}>
                <span>
                  Proof/Screenshot{' '}
                  {isCash && (
                    <span style={{ fontWeight: 500, color: '#64748b', fontSize: '12px' }}>
                      (Not required for Cash)
                    </span>
                  )}
                </span>
                <input
                  name="proof_file"
                  type="file"
                  accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg"
                  style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px 12px', borderRadius: '6px', border: '1px solid #d4dbe0', fontSize: '14px' }}
                />
              </label>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginTop: '18px' }}>
              <button
                type="submit"
                name="action_type"
                value="send_to_cashier"
                disabled={isRecording}
                style={{
                  background: '#da152b',
                  color: '#ffffff',
                  border: '1px solid #da152b',
                  fontWeight: 650,
                  padding: '11px 20px',
                  borderRadius: '6px',
                  cursor: 'pointer',
                }}
              >
                {isRecording ? 'Saving & Sending to Cashier...' : payment ? 'Update & Send to Cashier' : 'Save & Send to Cashier'}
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
        </div>
      ) : (
        <p style={{ color: 'var(--muted)', fontSize: '14px' }}>No advance payment recorded for this booking file.</p>
      )}
    </section>
  );
}
