'use client';

import { useRef, useState, useTransition, type ChangeEvent } from 'react';
import { verifyPayment } from '@/modules/cashier/actions';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { toast } from '@/components/toast';

interface CashierVerifyFormProps {
  paymentId: string;
  bookingId: string;
  bookingState?: string;
  bookingRevision?: number;
  customerName?: string;
  amount: number;
  paymentMethod: string;
  paymentType?: string;
  referenceNo: string;
  proofDocumentId?: string | null;
}

export function CashierVerifyForm({
  paymentId,
  bookingState,
  customerName,
  amount,
  paymentMethod,
  paymentType,
  referenceNo,
  proofDocumentId,
}: CashierVerifyFormProps) {
  const [selectedFileName, setSelectedFileName] = useState('');
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [isPending, startTransition] = useTransition();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const hasValidReceiptScan = Boolean(selectedFileName);
  const isUnlocked = hasValidReceiptScan && !isPending;

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setSelectedFileName(file && file.size > 0 ? file.name : '');
  };

  const handleClearFile = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setSelectedFileName('');
  };

  const handleSubmit = (formData: FormData) => {
    if (!isUnlocked) return;
    startTransition(async () => {
      const res = await verifyPayment({}, formData);
      if (res?.error) {
        toast.error(res.error);
      } else if (res?.success) {
        setOperationId(crypto.randomUUID());
        setSelectedFileName('');
        toast.success(res.success);
      }
    });
  };

  return (
    <form
      action={handleSubmit}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: '8px',
        flexWrap: 'wrap',
      }}
    >
      <input type="hidden" name="operation" value={operationId} />
      <input type="hidden" name="payment_id" value={paymentId} />

      {proofDocumentId && (
        <DocumentPreviewModal
          documentId={proofDocumentId}
          label={paymentType === 'loan_disbursement' ? 'DO Copy' : 'SO Slip'}
          title={`${paymentType === 'loan_disbursement' ? 'Bank Delivery Order Copy' : 'Customer Slip (Reference)'} · ${customerName || 'Customer'}`}
          subtitle={`${paymentMethod.toUpperCase()} · ₹${Number(amount).toLocaleString('en-IN')}${
            referenceNo ? ` · Ref: ${referenceNo}` : ''
          }`}
        />
      )}

      <input
        ref={fileInputRef}
        type="file"
        name="proof_file"
        aria-label="Upload official Cashier Receipt (PDF, JPEG, or PNG)"
        required
        accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
        onChange={handleFileChange}
        style={{ display: 'none' }}
      />

      {!selectedFileName ? (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          style={{
            height: '34px',
            minHeight: '34px',
            padding: '0 12px',
            borderRadius: '8px',
            border: '1px dashed #d97706',
            background: '#fffbeb',
            color: '#92400e',
            fontSize: '12px',
            fontWeight: 600,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            whiteSpace: 'nowrap',
          }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
          <span>Attach Receipt</span>
        </button>
      ) : (
        <div
          style={{
            height: '34px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '0 8px 0 10px',
            borderRadius: '8px',
            border: '1px solid #bbf7d0',
            background: '#ecfdf5',
            color: '#15803d',
            fontSize: '12px',
            fontWeight: 600,
            maxWidth: '210px',
          }}
        >
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label={`Change receipt file ${selectedFileName}`}
            style={{
              border: 0,
              background: 'transparent',
              color: 'inherit',
              font: 'inherit',
              padding: 0,
              minHeight: 0,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              overflow: 'hidden',
            }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {selectedFileName}
            </span>
          </button>
          <button
            type="button"
            onClick={handleClearFile}
            aria-label="Remove selected receipt file"
            style={{
              border: 0,
              background: 'transparent',
              color: '#166534',
              cursor: 'pointer',
              padding: '0 2px',
              minHeight: 0,
              fontSize: '14px',
              lineHeight: 1,
              opacity: 0.7,
              flexShrink: 0,
            }}
          >
            ×
          </button>
        </div>
      )}

      <button
        type="submit"
        disabled={!isUnlocked}
        style={{
          height: '34px',
          minHeight: '34px',
          padding: '0 14px',
          borderRadius: '8px',
          background: isUnlocked ? '#15803d' : '#f1f5f9',
          color: isUnlocked ? '#ffffff' : '#94a3b8',
          border: isUnlocked ? '1px solid #15803d' : '1px solid #e2e8f0',
          boxShadow: isUnlocked ? '0 1px 2px rgba(21, 128, 61, 0.18)' : 'none',
          fontWeight: 650,
          fontSize: '12.5px',
          cursor: isUnlocked ? 'pointer' : 'not-allowed',
          whiteSpace: 'nowrap',
          transition: 'background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease',
        }}
      >
        {isPending
          ? 'Verifying...'
          : !hasValidReceiptScan
          ? 'Verify Receipt'
          : bookingState === 'cashier_review'
          ? 'Verify & Return to SO ✓'
          : 'Verify Receipt ✓'}
      </button>
    </form>
  );
}
