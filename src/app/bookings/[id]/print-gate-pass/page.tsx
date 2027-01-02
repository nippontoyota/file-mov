import React from 'react';
import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { QrCode } from '@/components/qr-code';
import { PrintButton } from '@/components/print-button';
import { ActionForm } from '@/components/action-form';
import { approveSmGatePassAction } from '@/modules/delivery/actions';
import type { RegistrationStage1Data } from '@/modules/bookings/registration';
import styles from '../gate-pass.module.css';

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ as?: string }>;
}

function fmtIstDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function fmtIstDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtFinType(raw?: string | null, bank?: string | null): string {
  const v = (raw || '').toLowerCase();
  const label =
    v === 'in_house'
      ? 'In-House Finance'
      : v === 'outer'
      ? 'Outer Finance'
      : v === 'cash'
      ? 'Cash Purchase'
      : raw || 'Standard';
  return bank ? `${label} (${bank})` : label;
}

export default async function PrintGatePassPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const search = searchParams ? await searchParams : {};
  const asParam = search.as || '';
  const { client, memberships } = await requireStaff(asParam || undefined);

  const [bookingRes, prepRes, delvRes, accRes, accessoriesRes, policyRes, subRes] = await Promise.all([
    client.from('bookings').select('*, branches(name)').eq('id', id).is('deleted_at', null).maybeSingle(),
    client.from('bo_preparations').select('*').eq('booking_id', id).maybeSingle(),
    client.from('delivery_records').select('*').eq('booking_id', id).maybeSingle(),
    client.from('accounts_records').select('*').eq('booking_id', id).maybeSingle(),
    client.from('accessories_records').select('*').eq('booking_id', id).maybeSingle(),
    client.from('insurance_policies').select('*').eq('booking_id', id).maybeSingle(),
    client
      .from('sales_submissions')
      .select('allocation_ref, engine_no, finance_type, outer_finance_bank, tl_confirmed_delivery_date, registration_stage1_data')
      .eq('booking_id', id)
      .maybeSingle(),
  ]);

  const delv = delvRes.data;
  if (
    !bookingRes.data ||
    bookingRes.data.deleted_at ||
    (!delv?.financial_closure_at && !delv?.sm_gate_pass_approved_at && !delv?.gate_pass_no)
  ) {
    notFound();
  }

  const b = bookingRes.data;
  const data = (b.data || {}) as Record<string, string>;
  const prep = prepRes.data;
  const acc = accRes.data;
  const accessories = accessoriesRes.data;
  const policy = policyRes.data;
  const sub = subRes.data;
  const s1 = (sub?.registration_stage1_data || null) as Partial<RegistrationStage1Data> | null;

  const isSmOrAdmin = memberships.some(m => ['SM', 'Admin'].includes(m.role));
  const passRef = delv.sm_gate_pass_no || delv.gate_pass_no || '';
  const isSmApproved = Boolean(delv.sm_gate_pass_approved_at || delv.gate_pass_no);

  const backHref =
    asParam === 'sm'
      ? '/sales-manager?tab=gate_pass&as=sm'
      : asParam === 'acc'
      ? `/accounts/${b.id}?as=acc`
      : asParam === 'bo'
      ? `/back-office/${b.id}?as=bo`
      : asParam === 'so'
      ? `/bookings/${b.id}?as=so&stage=delivery`
      : asParam
      ? `/bookings/${b.id}?as=${encodeURIComponent(asParam)}`
      : `/bookings/${b.id}`;

  const verifyPath = `/verify/gate-pass/${b.id}`;
  const orderId = data.booking_number || b.id.slice(0, 8).toUpperCase();
  const customerName = s1?.customer_name || data.customer_name || 'Customer';
  const mobile = s1?.mobile_aadhaar || data.mobile || '—';
  const rtoName = s1?.rto_name || data.rto_name || '—';
  const modelName = s1?.model || data.model || '—';
  const suffixName = s1?.suffix || data.suffix_1 || '';
  const colourName = s1?.colour || data.colour_1 || '—';
  const vinNo = sub?.allocation_ref || 'Allocated';
  const engineNo = sub?.engine_no || '—';
  const regMode = prep?.reg_completion_mode || data.registration_type || '';
  const regDisplay =
    prep?.rto_registration_no ||
    (regMode === 'temporary' ? 'Temporary Registration Issued' : 'Registration Completed');

  const deliveryDate =
    data.likely_delivery_date ||
    s1?.delivery_date ||
    sub?.tl_confirmed_delivery_date ||
    '';
  const deliveryTime = data.delivery_time || '';

  return (
    <main className={styles.container}>
      <div className={styles.actionToolbar}>
        <Link href={backHref} className={styles.backLink}>
          ← Back
        </Link>
        <div className={styles.toolbarRight}>
          <span className={isSmApproved ? styles.frozenStamp : styles.pendingStamp}>
            {isSmApproved
              ? `Gate Pass Issued · ${passRef} · Portal File Frozen`
              : 'Accounts Cleared · Ready to Issue Gatepass'}
          </span>
          <PrintButton label="Print / Save 1-Page Gate Pass" className={styles.printButton} />
        </div>
      </div>

      {isSmOrAdmin && !isSmApproved && (
        <div className={styles.approvalPanel}>
          <div>
            <strong style={{ fontSize: 14, color: '#0f172a' }}>
              Issue Official 1-Page Vehicle Gate Pass
            </strong>
            <p style={{ margin: '3px 0 0', fontSize: 12.5, color: '#475569' }}>
              Confirm details below and click <strong>Issue Gatepass</strong>. Issuing the Gate Pass permanently freezes all portal edits for this booking; SM and Accounts retain Gate Pass preview &amp; print access only.
            </p>
          </div>
          <ActionForm action={approveSmGatePassAction} label="Issue Gatepass">
            <input type="hidden" name="operation" value={randomUUID()} />
            <input type="hidden" name="booking" value={b.id} />
            <input type="hidden" name="revision" value={b.revision} />
            <input type="hidden" name="as_role" value={asParam || 'sm'} />
            <div className={styles.approvalInputs}>
              <label className={styles.approvalField}>
                Gate Pass Serial (Optional — auto-generated if blank)
                <input
                  name="gate_pass_no"
                  type="text"
                  placeholder={`GP-${orderId.replace(/[^A-Z0-9]/gi, '')}`}
                />
              </label>
              <label className={styles.approvalField}>
                SM Clearance Remarks (Optional)
                <input
                  name="notes"
                  type="text"
                  placeholder="e.g. All clearances verified for customer delivery"
                />
              </label>
            </div>
          </ActionForm>
        </div>
      )}

      <div className={styles.sheet}>
        <div className={styles.topBar}>
          <div className={styles.brandCol}>
            <span className={styles.brandEyebrow}>Nippon Motor Corporation Pvt. Ltd. · Nippon Toyota</span>
            <h1 className={styles.brandTitle}>Vehicle Delivery Gate Pass</h1>
            <p className={styles.brandSub}>
              {b.branches?.name || 'Authorized Dealership'} · Order ID: {orderId} · 1-Page Showroom Exit Authorization
            </p>
          </div>
          <div className={styles.passMetaCol}>
            <div className={styles.passSerialBox}>
              <div className={styles.passSerialLabel}>Gate Pass No.</div>
              <div className={styles.passSerialValue}>
                {passRef || 'DRAFT PREVIEW'}
              </div>
              <div className={styles.passSerialDate}>
                {isSmApproved
                  ? `Issued ${fmtIstDateTime(delv.sm_gate_pass_approved_at || delv.gate_pass_issued_at)}`
                  : 'Pending SM Issue'}
              </div>
            </div>
            <div className={styles.qrCard}>
              <QrCode value={verifyPath} size={74} />
              <div className={styles.qrCaption}>Scan Verify</div>
            </div>
          </div>
        </div>

        <div className={styles.bodyPad}>
          <div className={styles.kpiStrip}>
            <div className={styles.kpiCell}>
              <div className={styles.kpiLabel}>Chassis / VIN No.</div>
              <div className={styles.kpiValue} style={{ fontFamily: 'var(--font-geist-mono), monospace' }}>
                {vinNo}
              </div>
            </div>
            <div className={styles.kpiCell}>
              <div className={styles.kpiLabel}>Engine No.</div>
              <div className={styles.kpiValue} style={{ fontFamily: 'var(--font-geist-mono), monospace' }}>
                {engineNo}
              </div>
            </div>
            <div className={styles.kpiCell}>
              <div className={styles.kpiLabel}>Registration No.</div>
              <div className={styles.kpiValue}>{regDisplay}</div>
            </div>
            <div className={styles.kpiCell}>
              <div className={styles.kpiLabel}>Delivery Date</div>
              <div className={styles.kpiValue}>
                {deliveryDate ? `${deliveryDate}${deliveryTime ? ` · ${deliveryTime}` : ''}` : 'As Scheduled'}
              </div>
            </div>
          </div>

          <div className={styles.section}>
            <div className={styles.sectionTitle}>1. Customer, Vehicle &amp; Booking Particulars</div>
            <div className={styles.detailGrid2}>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Registered Customer</span>
                <span className={styles.detailValue}>{customerName}</span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Contact Mobile / Cust ID</span>
                <span className={styles.detailValue}>
                  {mobile}{b.customer_id ? ` · ${b.customer_id}` : ''}
                </span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Model &amp; Grade</span>
                <span className={styles.detailValue}>{modelName}{suffixName ? ` ${suffixName}` : ''}</span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Exterior Colour</span>
                <span className={styles.detailValue}>{colourName}</span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Finance / Hypothecation</span>
                <span className={styles.detailValue}>
                  {fmtFinType(sub?.finance_type, sub?.outer_finance_bank || s1?.hypothecation || s1?.hypothecation_bank)}
                </span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>RTO &amp; Registration Type</span>
                <span className={styles.detailValue}>
                  {rtoName} ({regMode === 'temporary' ? 'Temporary' : 'Permanent'})
                </span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Sales Consultant (SO)</span>
                <span className={styles.detailValue}>{b.so_name || 'Sales Officer'}</span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Authorized Recipient</span>
                <span className={styles.detailValue}>{delv.recipient_name || customerName}</span>
              </div>
            </div>
          </div>

          <div className={styles.section}>
            <div className={styles.sectionTitle}>2. Departmental Clearances Verified Prior to Release</div>
            <div className={styles.clearanceGrid}>
              <div className={styles.clearanceBox}>
                <div className={styles.clearanceDept}>
                  <span>Back Office &amp; VAHAN</span>
                  <span className={styles.clearanceTick}>✓</span>
                </div>
                <div className={styles.clearanceValue}>{prep?.vahan_app_no || regDisplay}</div>
                <div className={styles.clearanceSub}>Stage 1 &amp; Statutory Forms Verified</div>
              </div>
              <div className={styles.clearanceBox}>
                <div className={styles.clearanceDept}>
                  <span>Motor Insurance</span>
                  <span className={styles.clearanceTick}>✓</span>
                </div>
                <div className={styles.clearanceValue}>
                  {policy?.policy_number || (policy?.insurance_channel === 'external' ? 'External Policy Logged' : 'Policy Issued')}
                </div>
                <div className={styles.clearanceSub}>
                  {policy?.company_name || 'Cover Verified Prior to Invoicing'}
                </div>
              </div>
              <div className={styles.clearanceBox}>
                <div className={styles.clearanceDept}>
                  <span>Accounts &amp; Road Tax</span>
                  <span className={styles.clearanceTick}>✓</span>
                </div>
                <div className={styles.clearanceValue}>{acc?.invoice_number || 'CTDMS Invoiced'}</div>
                <div className={styles.clearanceSub}>
                  Tax: {acc?.road_tax_receipt_no || 'Paid'} · FASTag: {acc?.fastag_tag_id || 'Issued'}
                </div>
              </div>
              <div className={styles.clearanceBox}>
                <div className={styles.clearanceDept}>
                  <span>Pre-Delivery Inspection</span>
                  <span className={styles.clearanceTick}>✓</span>
                </div>
                <div className={styles.clearanceValue}>
                  {prep?.pdi_sent_to_accounts_at
                    ? 'PDI Passed & Cleared'
                    : prep?.pdi_status === 'passed'
                    ? 'PDI Passed ✓'
                    : prep?.pdi_status || 'Inspected'}
                </div>
                <div className={styles.clearanceSub}>
                  {prep?.pdi_sent_to_accounts_by_name ? `Cleared by ${prep.pdi_sent_to_accounts_by_name}` : 'Quality Checked'}
                </div>
              </div>
              <div className={styles.clearanceBox}>
                <div className={styles.clearanceDept}>
                  <span>Accessories (TGA)</span>
                  <span className={styles.clearanceTick}>✓</span>
                </div>
                <div className={styles.clearanceValue}>
                  {accessories?.bill_number
                    ? `${accessories.bill_number} · ₹${Number(accessories.total_bill_amount || 0).toLocaleString('en-IN')}`
                    : 'NIL / Cleared'}
                </div>
                <div className={styles.clearanceSub}>Accounts Margin &amp; Fitment Settled</div>
              </div>
              <div className={styles.clearanceBox}>
                <div className={styles.clearanceDept}>
                  <span>Accounts Final Closure</span>
                  <span className={styles.clearanceTick}>✓</span>
                </div>
                <div className={styles.clearanceValue}>Cleared on {fmtIstDate(delv.financial_closure_at)}</div>
                <div className={styles.clearanceSub}>All Receivables &amp; Docs Reconciled</div>
              </div>
            </div>
          </div>

          <div className={styles.section}>
            <div className={styles.sectionTitle}>3. Showroom Exit Inspection &amp; Handover Kit</div>
            <table className={styles.checklistTable}>
              <thead>
                <tr>
                  <th>Exit Checkpoint</th>
                  <th>Requirement / Item Specification</th>
                  <th>Clearance Status</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Keys, Literature &amp; Accessories</td>
                  <td>2 Smart/Transponder Keys, Owner Manual, Warranty Book, Tool Kit, Warning Triangle, Spare Wheel</td>
                  <td>Checked at Handover</td>
                </tr>
                <tr>
                  <td>Chassis / VIN &amp; Gate Odometer</td>
                  <td>Security verifies physical VIN etching &amp; original documents before barrier release</td>
                  <td>{delv.odometer_reading ? `${delv.odometer_reading} km recorded` : 'To verify at Gate'}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className={styles.authBanner}>
            <div className={styles.authBannerLeft}>
              {isSmApproved
                ? `Digitally Authorised by ${delv.sm_gate_pass_approved_by_name || 'Sales Manager'} · ${fmtIstDateTime(delv.sm_gate_pass_approved_at)}`
                : 'Awaiting Sales Manager Digital Gate Pass Authorisation'}
              {delv.sm_gate_pass_notes ? ` — "${delv.sm_gate_pass_notes}"` : ''}
            </div>
            <div className={styles.authBannerRight}>
              {isSmApproved ? `GATE PASS #${passRef} · FILE FROZEN` : 'PREVIEW ONLY'}
            </div>
          </div>

          <div className={styles.signatures}>
            <div className={styles.signatureBox}>
              <div className={styles.signatureSlot}>
                {isSmApproved ? `✓ ${delv.sm_gate_pass_approved_by_name || 'SM Approved'}` : ''}
              </div>
              <div className={styles.signatureLine}>Sales Manager</div>
              <div className={styles.signatureMeta}>Final Release Authority</div>
            </div>
            <div className={styles.signatureBox}>
              <div className={styles.signatureSlot}>{b.so_name || ''}</div>
              <div className={styles.signatureLine}>Sales Consultant</div>
              <div className={styles.signatureMeta}>Customer Handover Lead</div>
            </div>
            <div className={styles.signatureBox}>
              <div className={styles.signatureSlot} />
              <div className={styles.signatureLine}>Customer / Recipient</div>
              <div className={styles.signatureMeta}>Vehicle &amp; Keys Received</div>
            </div>
            <div className={styles.signatureBox}>
              <div className={styles.signatureSlot}>{delv.security_officer_name || ''}</div>
              <div className={styles.signatureLine}>Security Gate Officer</div>
              <div className={styles.signatureMeta}>Exit Time &amp; Barrier Stamp</div>
            </div>
          </div>

          <div className={styles.footerNote}>
            <span>Nippon Toyota Fulfilment System · Electronic Verification: {verifyPath}</span>
            <span>Revision #{b.revision} · Retain signed Gate Pass at Security Desk</span>
          </div>
        </div>
      </div>
    </main>
  );
}
