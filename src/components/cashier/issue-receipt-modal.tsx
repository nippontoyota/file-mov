'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { issueCashierReceipt } from '@/modules/cashier/actions';
import { InHouseSelect, type SelectOption } from '@/components/bookings/in-house-select';
import { SearchSelect } from '@/components/search-select';
import { toast } from '@/components/toast';
import styles from '@/app/(workspace)/cashier/cashier.module.css';

export interface CashierBookingOption {
  id: string;
  label: string;
  state: string;
}

const TYPE_OPTIONS: SelectOption[] = [
  { value: 'booking_advance', label: 'Booking Advance' },
  { value: 'balance_payment', label: 'Balance Payment' },
];

const MODE_OPTIONS: SelectOption[] = [
  { value: 'upi', label: 'UPI (GPay / PhonePe / QR)' },
  { value: 'card', label: 'Card (POS Terminal)' },
  { value: 'cheque', label: 'Cheque / DD' },
  { value: 'cash', label: 'Cash (Counter)' },
];

export function IssueReceiptModal({
  bookings,
  defaultBookingId = '',
  triggerLabel = '+ Issue Receipt',
  inline = false,
}: {
  bookings: CashierBookingOption[];
  defaultBookingId?: string;
  triggerLabel?: string;
  inline?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [selectedBookingId, setSelectedBookingId] = useState(defaultBookingId);
  const [paymentType, setPaymentType] = useState('booking_advance');
  const [method, setMethod] = useState('upi');
  const [amount, setAmount] = useState('25000');
  const [reference, setReference] = useState('');
  const [receiptFileName, setReceiptFileName] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [isPending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const selectedBooking = bookings.find((b) => b.id === selectedBookingId) || null;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  function handleBookingChange(nextId: string) {
    setSelectedBookingId(nextId);
    const matched = bookings.find((b) => b.id === nextId);
    if (matched) {
      setPaymentType(matched.state === 'allocated' || matched.state === 'sm_review' ? 'balance_payment' : 'booking_advance');
    }
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMsg('');
    if (!selectedBooking) {
      setErrorMsg('Select a booking Order ID from the list.');
      return;
    }
    const file = fileRef.current?.files?.[0];
    if (!file || file.size <= 0) {
      setErrorMsg('Upload the official Cashier Receipt (PDF, JPEG, or PNG).');
      return;
    }

    const fd = new FormData();
    fd.set('operation', operationId);
    fd.set('booking', selectedBooking.id);
    fd.set('payment_type', paymentType);
    fd.set('method', method);
    fd.set('amount', amount);
    fd.set('reference', reference.trim());
    fd.set('receipt_file', file);

    startTransition(async () => {
      const res = await issueCashierReceipt({}, fd);
      if (res.error) {
        setErrorMsg(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(res.success || 'Official receipt uploaded.');
      setOperationId(crypto.randomUUID());
      setSelectedBookingId('');
      setReference('');
      setReceiptFileName('');
      if (fileRef.current) fileRef.current.value = '';
      setOpen(false);
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setErrorMsg('');
          if (defaultBookingId) setSelectedBookingId(defaultBookingId);
          setOpen(true);
        }}
        className={inline ? styles.modalSubmitBtn : styles.issueBtn}
        style={inline ? { height: '32px', padding: '0 12px', fontSize: '12px' } : undefined}
      >
        {triggerLabel}
      </button>

      {open && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-labelledby="issue-receipt-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isPending) setOpen(false);
          }}
        >
          <div className={styles.modalCard}>
            <div className={styles.modalHead}>
              <div>
                <h2 id="issue-receipt-title">Issue Official Receipt</h2>
                <p>Verify payment directly against an Order ID and upload the Cashier receipt scan.</p>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setOpen(false)}
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <form onSubmit={handleSubmit} className={styles.modalForm}>
              <div className={styles.modalField}>
                <label className={styles.modalLabel}>
                  Order ID &amp; Customer <span className={styles.reqStar}>*</span>
                </label>
                <SearchSelect
                  name="booking_order_lookup"
                  label="Order ID & Customer"
                  value={selectedBookingId}
                  onChange={handleBookingChange}
                  options={bookings.map((b) => ({ value: b.id, label: b.label }))}
                  required
                />
              </div>

              <div className={styles.modalGrid2}>
                <div className={styles.modalField}>
                  <label className={styles.modalLabel}>
                    Payment Type <span className={styles.reqStar}>*</span>
                  </label>
                  <InHouseSelect
                    name="payment_type"
                    label="Payment Type"
                    value={paymentType}
                    onChange={setPaymentType}
                    options={TYPE_OPTIONS}
                    required
                  />
                </div>

                <div className={styles.modalField}>
                  <label className={styles.modalLabel}>
                    Payment Mode <span className={styles.reqStar}>*</span>
                  </label>
                  <InHouseSelect
                    name="method"
                    label="Payment Mode"
                    value={method}
                    onChange={setMethod}
                    options={MODE_OPTIONS}
                    required
                  />
                </div>

                <div className={styles.modalField}>
                  <label className={styles.modalLabel} htmlFor="issue-amount">
                    Amount (Rs.) <span className={styles.reqStar}>*</span>
                  </label>
                  <input
                    id="issue-amount"
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className={styles.modalInput}
                  />
                </div>

                <div className={styles.modalField}>
                  <label className={styles.modalLabel} htmlFor="issue-ref">
                    Reference / UTR / Cheque No
                  </label>
                  <input
                    id="issue-ref"
                    type="text"
                    maxLength={100}
                    placeholder="Optional"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    className={styles.modalInput}
                  />
                </div>
              </div>

              <div className={styles.modalField}>
                <label className={styles.modalLabel}>
                  Receipt File (PDF / JPEG / PNG) <span className={styles.reqStar}>*</span>
                </label>
                <input
                  ref={fileRef}
                  type="file"
                  aria-label="Official Receipt File"
                  accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0];
                    setReceiptFileName(f && f.size > 0 ? f.name : '');
                  }}
                  style={{ display: 'none' }}
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className={`${styles.modalFileBtn} ${receiptFileName ? styles.modalFileBtnReady : ''}`}
                >
                  {receiptFileName || '+ Upload Official Receipt (PDF / JPEG)'}
                </button>
              </div>

              {errorMsg && (
                <p role="alert" className={styles.modalError}>
                  {errorMsg}
                </p>
              )}

              <div className={styles.modalFooter}>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setOpen(false)}
                  className={styles.modalCancelBtn}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending || !selectedBooking || !receiptFileName}
                  className={styles.modalSubmitBtn}
                >
                  {isPending
                    ? 'Issuing Receipt...'
                    : selectedBooking?.state === 'cashier_review'
                    ? 'Issue & Return to SO'
                    : 'Issue & Verify Receipt'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
