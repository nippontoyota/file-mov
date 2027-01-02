'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { RegistrationTypePill } from '@/components/workspace/registration-type-pill';
import { approveSmGatePassAction } from '@/modules/delivery/actions';
import { formatShortDeliveryDate, normalizeDeliveryYmd } from '@/modules/bookings/delivery-schedule';
import { toast } from '@/components/toast';

export interface SmGatePassItem {
  bookingId: string;
  revision: number;
  orderId: string;
  customerName: string;
  mobile: string;
  soName: string;
  model: string;
  suffix: string;
  colour: string;
  vin: string;
  registrationType: string | null;
  regNo: string;
  regMode: string;
  deliveryDate: string;
  specialRequest: boolean;
  specialRequestNotes?: string | null;
  invoiceNo: string;
  roadTaxReceiptNo: string;
  accessoriesBillNo: string;
  accessoriesTotal: number;
  insurancePolicyNo: string;
  financialClosureAt: string;
  financialClosureNotes: string;
  smGatePassApprovedAt: string;
  smGatePassApprovedByName: string;
  smGatePassNo: string;
  gatePassNo: string;
}

export function SmGatePassPanel({
  items,
  asParam = 'sm',
}: {
  items: SmGatePassItem[];
  asParam?: string;
}) {
  const router = useRouter();
  const [issuingId, setIssuingId] = useState<string | null>(null);
  const [operations] = useState(() => new Map<string, string>());
  const getOp = (bookingId: string, rev: number) => {
    const key = `${bookingId}:${rev}`;
    let existing = operations.get(key);
    if (!existing) {
      existing = crypto.randomUUID();
      operations.set(key, existing);
    }
    return existing;
  };

  async function handleIssueGatePass(item: SmGatePassItem, onePageHref: string) {
    if (issuingId) return;
    setIssuingId(item.bookingId);
    try {
      const fd = new FormData();
      fd.set('operation', getOp(item.bookingId, item.revision));
      fd.set('booking', item.bookingId);
      fd.set('revision', String(item.revision));
      fd.set('as_role', asParam || 'sm');
      const res = await approveSmGatePassAction({}, fd);
      if (res.error) {
        toast.error(res.error);
        setIssuingId(null);
        return;
      }
      toast.success(res.success || 'Gate Pass issued! File frozen — opening 1-Page Gate Pass.');
      router.push(onePageHref);
      router.refresh();
    } catch {
      toast.error('Could not issue Gate Pass. Please refresh and try again.');
      setIssuingId(null);
    }
  }

  const pending = items.filter(i => !i.smGatePassApprovedAt && !i.gatePassNo);
  const approved = items.filter(i => Boolean(i.smGatePassApprovedAt || i.gatePassNo));
  const asQuery = asParam ? `?as=${encodeURIComponent(asParam)}` : '?as=sm';

  if (items.length === 0) {
    return (
      <div
        style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: 10,
          padding: '44px 24px',
          textAlign: 'center',
          color: '#64748b',
        }}
      >
        <h3 style={{ margin: '0 0 6px', fontSize: 15.5, color: '#0f172a' }}>
          No vehicles cleared by Accounts for Gate Pass yet
        </h3>
        <p style={{ margin: 0, fontSize: 13 }}>
          Once Registration, PDI, and Accessories are completed and Accounts approves final clearance, files appear here for 1-Page Gate Pass issuance.
        </p>
      </div>
    );
  }

  const renderGroup = (list: SmGatePassItem[], title: string, isPendingGroup: boolean) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px' }}>
        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 750, color: '#0f172a' }}>
          {title} ({list.length})
        </h3>
      </div>

      {list.map(item => {
        const delYmd = normalizeDeliveryYmd(item.deliveryDate);
        const passNo = item.smGatePassNo || item.gatePassNo;
        const onePageHref = `/bookings/${item.bookingId}/print-gate-pass${asQuery}`;
        const isIssuing = issuingId === item.bookingId;

        return (
          <div
            key={item.bookingId}
            style={{
              background: isPendingGroup ? '#ffffff' : '#f1f5f9',
              border: '1px solid #cbd5e1',
              borderRadius: 10,
              padding: '16px 18px',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              opacity: isPendingGroup ? 1 : 0.78,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 15.5, color: isPendingGroup ? '#0f172a' : '#334155' }}>
                    {item.customerName}
                  </strong>
                  <span style={{ fontSize: 12, fontFamily: 'monospace', fontWeight: 700, color: '#475569' }}>
                    {item.orderId}
                  </span>
                  <RegistrationTypePill type={item.registrationType} compact showMissing />
                  {item.specialRequest && (
                    <SpecialRequestBadge active notes={item.specialRequestNotes} compact />
                  )}
                </div>
                <div style={{ fontSize: 12.5, color: '#64748b', marginTop: 4 }}>
                  {item.model}
                  {item.suffix ? ` (${item.suffix})` : ''}
                  {item.colour ? ` · ${item.colour}` : ''}
                  {item.vin ? ` · VIN ${item.vin}` : ''}
                  {item.mobile ? ` · ${item.mobile}` : ''}
                  {item.soName ? ` · SO: ${item.soName}` : ''}
                  {delYmd ? ` · Delivery ${formatShortDeliveryDate(delYmd)}` : ''}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {isPendingGroup ? (
                  <>
                    <Link
                      href={onePageHref}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 12px',
                        borderRadius: 7,
                        fontSize: 12,
                        fontWeight: 700,
                        background: '#ffffff',
                        color: '#0f172a',
                        border: '1px solid #cbd5e1',
                        textDecoration: 'none',
                      }}
                    >
                      Preview Draft
                    </Link>
                    <button
                      type="button"
                      disabled={isIssuing}
                      onClick={() => void handleIssueGatePass(item, onePageHref)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 14px',
                        borderRadius: 7,
                        fontSize: 12.5,
                        fontWeight: 750,
                        background: '#0f172a',
                        color: '#ffffff',
                        border: '1px solid #0f172a',
                        cursor: isIssuing ? 'wait' : 'pointer',
                      }}
                    >
                      {isIssuing ? 'Issuing Gate Pass…' : 'Issue Gatepass →'}
                    </button>
                  </>
                ) : (
                  <>
                    <span
                      style={{
                        padding: '4px 10px',
                        borderRadius: 999,
                        fontSize: 11.5,
                        fontWeight: 700,
                        background: '#e2e8f0',
                        color: '#334155',
                        border: '1px solid #cbd5e1',
                      }}
                    >
                      Gate Pass Issued · {passNo} · Frozen
                    </span>
                    <Link
                      href={onePageHref}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 14px',
                        borderRadius: 7,
                        fontSize: 12.5,
                        fontWeight: 700,
                        background: '#0f172a',
                        color: '#ffffff',
                        textDecoration: 'none',
                      }}
                    >
                      Preview &amp; Print Gate Pass →
                    </Link>
                  </>
                )}
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                gap: 8,
                background: isPendingGroup ? '#f8fafc' : '#e2e8f0',
                border: '1px solid #cbd5e1',
                borderRadius: 8,
                padding: '9px 12px',
                fontSize: 12,
              }}
            >
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Registration</div>
                <div style={{ fontWeight: 700, color: '#0f172a' }}>
                  {item.regNo || (item.regMode === 'temporary' ? 'Temp Reg Done ✓' : 'Completed ✓')}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>CTDMS Invoice / Tax</div>
                <div style={{ fontWeight: 700, color: '#0f172a' }}>
                  {item.invoiceNo || 'Cleared'}{item.roadTaxReceiptNo ? ` · ${item.roadTaxReceiptNo}` : ''}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Insurance</div>
                <div style={{ fontWeight: 700, color: '#0f172a' }}>{item.insurancePolicyNo || 'Issued ✓'}</div>
              </div>
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Accessories &amp; PDI</div>
                <div style={{ fontWeight: 700, color: '#0f172a' }}>
                  {item.accessoriesBillNo
                    ? `${item.accessoriesBillNo} (₹${item.accessoriesTotal.toLocaleString('en-IN')})`
                    : 'NIL / Cleared ✓'}
                </div>
              </div>
            </div>

            {isPendingGroup ? (
              <div style={{ fontSize: 12, color: '#475569' }}>
                Accounts Final Clearance Approved{' '}
                {item.financialClosureAt
                  ? `on ${new Date(item.financialClosureAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}`
                  : ''}
                {item.financialClosureNotes ? ` · "${item.financialClosureNotes}"` : ''} · File freezes portal-wide once Gate Pass is issued.
              </div>
            ) : (
              <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
                Issued by {item.smGatePassApprovedByName || 'Sales Manager'} on{' '}
                {item.smGatePassApprovedAt
                  ? new Date(item.smGatePassApprovedAt).toLocaleString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })
                  : 'Approved'}{' '}
                · Portal file is read-only (Gate Pass preview &amp; print only).
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {pending.length > 0 && renderGroup(pending, 'Ready to Issue Gate Pass (Accounts Cleared)', true)}
      {approved.length > 0 && renderGroup(approved, 'Gate Pass Issued · Frozen (Preview & Print Only)', false)}
    </div>
  );
}
