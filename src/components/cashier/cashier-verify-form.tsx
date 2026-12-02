'use client';

import { useState, useTransition, ChangeEvent } from 'react';
import { verifyPayment } from '@/modules/cashier/actions';
import { DocumentPreviewModal } from '@/components/document-preview-modal';
import { Icon } from '@/components/workspace/icon';
import { toast } from '@/components/toast';

interface CashierVerifyFormProps {
  paymentId: string;
  bookingId: string;
  customerName?: string;
  amount: number;
  paymentMethod: string;
  referenceNo: string;
  hasProof: boolean;
  proofDocumentId?: string | null;
  defaultReceiptNo: string;
}

export function CashierVerifyForm({
  paymentId,
  customerName,
  amount,
  paymentMethod,
  referenceNo,
  hasProof,
  proofDocumentId,
  defaultReceiptNo,
}: CashierVerifyFormProps) {
  const [receiptNo, setReceiptNo] = useState(defaultReceiptNo);
  const [fileSelected, setFileSelected] = useState(false);
  const [isPending, startTransition] = useTransition();

  const isCash = paymentMethod.toLowerCase() === 'cash';
  const hasValidProof = Boolean(isCash || hasProof || fileSelected);
  const hasValidReceipt = Boolean(receiptNo.trim().length >= 3);
  const isUnlocked = hasValidProof && hasValidReceipt && !isPending;

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    setFileSelected(Boolean(files && files.length > 0 && files[0].size > 0));
  };

  const handleSubmit = (formData: FormData) => {
    if (!isUnlocked) return;
    startTransition(async () => {
      const res = await verifyPayment({}, formData);
      if (res?.error) {
        toast.error(res.error);
      } else if (res?.success) {
        toast.success(res.success);
      }
    });
  };

  return (
    <form action={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <input type="hidden" name="operation" value={crypto.randomUUID()} />
      <input type="hidden" name="payment_id" value={paymentId} />

      {/* Proof Slip Status / Attachment */}
      {hasProof && proofDocumentId ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#059669', background: '#ecfdf5', padding: '2px 8px', borderRadius: '4px', border: '1px solid #a7f3d0', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <Icon name="document" /> Slip Pre-attached
          </span>
          <DocumentPreviewModal
            documentId={proofDocumentId}
            label="Preview Slip"
            title={`Payment Slip · ${customerName || 'Customer'}`}
            subtitle={`${paymentMethod.toUpperCase()} · ₹${Number(amount).toLocaleString('en-IN')} · Ref: ${referenceNo}`}
          />
        </div>
      ) : (
        <div style={{ background: isCash ? '#f8fafc' : '#fffbeb', border: isCash ? '1px solid #e2e8f0' : '1px solid #fef3c7', borderRadius: '6px', padding: '8px 10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: isCash ? '#475569' : '#b45309', background: isCash ? '#e2e8f0' : '#fef3c7', padding: '2px 6px', borderRadius: '4px' }}>
              {isCash ? 'Proof Optional (Cash)' : 'Proof Mandatory'}
            </span>
            <span style={{ fontSize: '12px', color: isCash ? '#475569' : '#92400e' }}>
              {isCash ? 'No proof required for cash payment' : 'Attach counter slip or screenshot'}
            </span>
          </div>
          <input
            type="file"
            name="proof_file"
            required={!hasProof && !isCash}
            accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg"
            onChange={handleFileChange}
            style={{ fontSize: '12px', width: '100%' }}
          />
        </div>
      )}

      {/* Receipt Number Input (Pre-filled by default) */}
      <div>
        <label style={{ fontSize: '11px', fontWeight: 650, color: 'var(--muted)', display: 'block', marginBottom: '3px', textTransform: 'uppercase' }}>
          Dealership Receipt No
        </label>
        <input
          name="receipt_no"
          required
          value={receiptNo}
          onChange={(e) => setReceiptNo(e.target.value)}
          placeholder="Receipt No (e.g. RCP-2026-001)"
          maxLength={50}
          style={{
            width: '100%',
            padding: '7px 10px',
            borderRadius: '5px',
            border: '1px solid var(--line)',
            fontSize: '13px',
            fontWeight: 600,
            background: '#ffffff',
            boxSizing: 'border-box',
          }}
        />
      </div>

      {/* Action Button: Locked until proof & receipt are present, then vibrant green */}
      <button
        type="submit"
        disabled={!isUnlocked}
        style={{
          background: isUnlocked ? '#059669' : '#f1f5f9',
          color: isUnlocked ? '#ffffff' : '#94a3b8',
          border: isUnlocked ? '1px solid #059669' : '1px solid #cbd5e1',
          borderRadius: '6px',
          padding: '8px 14px',
          fontWeight: 650,
          fontSize: '13px',
          cursor: isUnlocked ? 'pointer' : 'not-allowed',
          transition: 'all 0.15s ease-in-out',
          textAlign: 'center',
          boxShadow: isUnlocked ? '0 1px 3px rgba(5,150,105,0.25)' : 'none',
        }}
      >
        {isPending
          ? 'Verifying...'
          : !hasValidProof
          ? 'Proof Required to Verify'
          : !hasValidReceipt
          ? 'Enter Receipt No to Verify'
          : 'Verify Payment'}
      </button>
    </form>
  );
}
