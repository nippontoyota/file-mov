import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { bookingData } from '@/modules/bookings/fields';
import { cachedQuery, CACHE_TAGS } from '@/lib/cache-tags';
import type { SmQueueItem } from '@/components/sales-manager/sm-expandable-queue';
import { SmQueueWorkspace, type SmQueueTab } from '@/components/sales-manager/sm-queue-workspace';
import styles from './sales-manager.module.css';

export const metadata: Metadata = { title: 'Sales Manager' };

interface SearchParams {
  tab?: string;
  q?: string;
  as?: string;
}

export default async function SalesManagerPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const asParam = params.as || '';
  const session = await requireStaff(asParam || 'sm');
  const smMembership = session.memberships.find(m => ['SM', 'Admin'].includes(m.role));
  if (!smMembership) redirect('/workspace');

  const branchId = smMembership.branch_id;
  const rawTab = params.tab || 'awaiting_review';
  const activeTab: SmQueueTab =
    rawTab === 'allocated' ? 'allocated' : rawTab === 'all' ? 'all' : 'awaiting_review';

  const bookingsData = await cachedQuery(
    ['sales-manager-queue-v3', branchId, session.user.id, smMembership.role],
    [CACHE_TAGS.queues.salesManager],
    30,
    async () => {
      const bookingsRes = await session.client
        .from('bookings')
        .select(`
          id,
          customer_id,
          state,
          revision,
          updated_at,
          so_name,
          data,
          teams(name),
          sales_submissions(
            allocation_ref,
            allocated_at,
            tl_approved_at,
            received_at,
            proposed_discount,
            approved_discount,
            discount_items,
            sm_tkm_share,
            sm_nippon_share,
            discount_invoice_treatment,
            discount_invoice_deduction,
            discount_off_invoice,
            discount_verified_at,
            discount_verifier_name,
            discount_remarks,
            stock_block_ref,
            stock_blocked_at,
            stock_block_source,
            engine_no,
            tl_special_request,
            tl_special_request_notes,
            finance_type,
            outer_finance_bank,
            tl_confirmed_delivery_date,
            registration_stage1_data,
            registration_stage1_saved_at,
            registration_stage2_data,
            registration_stage2_saved_at,
            registration_edited_by_sm_name,
            registration_sent_to_tl_at,
            registration_tl_verified_at,
            registration_tl_verifier_name,
            registration_tl_comments,
            registration_sent_to_sm_at,
            registration_sent_to_sm_by_name
          ),
          booking_documents(
            id,
            kind,
            filename,
            status,
            version
          ),
          booking_payments(
            id,
            amount,
            payment_method,
            payment_type,
            reference_no,
            status,
            receipt_no,
            created_at,
            proof_document_id,
            receipt_document_id
          )
        `)
        .eq('branch_id', branchId)
        .is('deleted_at', null)
        .order('updated_at', { ascending: false });

      if (bookingsRes.error) throw new Error('Sales Manager queue unavailable');
      return bookingsRes.data || [];
    },
  );

  const allBookings = (bookingsData || []).map(b => {
    const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
    const payments = Array.isArray(b.booking_payments) ? b.booking_payments : [];
    const documents = Array.isArray(b.booking_documents) ? b.booking_documents : [];
    const data = bookingData(b.data);
    return {
      ...b,
      sub,
      payments,
      documents,
      data,
    };
  });

  const draftsOrCashierCount = allBookings.filter(
    b => b.state === 'draft' || b.state === 'cashier_review',
  ).length;
  const tlApprovedCount = allBookings.filter(b => Boolean(b.sub?.tl_approved_at)).length;
  const stockBlockedCount = allBookings.filter(
    b => Boolean(b.sub?.stock_blocked_at) || Boolean(b.sub?.allocation_ref),
  ).length;
  const paidBookings = allBookings.filter(b =>
    b.payments.some(
      p =>
        ['balance_payment', 'margin_money', 'loan_disbursement'].includes(p.payment_type) &&
        p.status === 'verified',
    ),
  );
  const totalVerifiedPaymentAmt = allBookings.reduce(
    (sum, b) =>
      sum +
      b.payments
        .filter(p => p.status === 'verified')
        .reduce((ps, p) => ps + (Number(p.amount) || 0), 0),
    0,
  );
  const registrationsReadyCount = allBookings.filter(
    b => b.state === 'sm_review' && Boolean(b.sub?.registration_sent_to_sm_at) && !b.sub?.discount_verified_at,
  ).length;
  const sentToBoCount = allBookings.filter(
    b => b.state === 'bo_review' || b.state === 'delivered' || b.state === 'archived',
  ).length;
  const totalFiles = allBookings.length;

  const queueItems: SmQueueItem[] = allBookings.map(b => ({
    id: b.id,
    customer_id: b.customer_id,
    state: b.state,
    revision: b.revision,
    updated_at: b.updated_at,
    so_name: b.so_name,
    team_name: (b.teams as { name?: string } | null)?.name || 'Branch Team',
    data: b.data,
    sub: b.sub || null,
    documents: b.documents,
    payments: b.payments,
  }));

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div>
          <h1>Sales Manager Desk</h1>
        </div>
      </div>

      {/* KPI Cards */}
      <div className={styles.metricsGrid}>
        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>Booked</span>
          <span className={styles.metricValue}>{totalFiles}</span>
          <span className={styles.metricSub}>
            {draftsOrCashierCount} in SO / Cashier intake
          </span>
        </div>

        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>TL Approved</span>
          <span className={styles.metricValue} style={{ color: '#0f766e' }}>
            {tlApprovedCount}
          </span>
          <span className={styles.metricSub}>
            {stockBlockedCount} VIN matched via Stock Block
          </span>
        </div>

        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>Payments &amp; DO</span>
          <span className={styles.metricValue} style={{ color: '#1d4ed8' }}>
            {paidBookings.length}
          </span>
          <span className={styles.metricSub}>
            ₹{Math.round(totalVerifiedPaymentAmt).toLocaleString('en-IN')} verified receipts
          </span>
        </div>

        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>Registrations Ready</span>
          <span className={styles.metricValue} style={{ color: registrationsReadyCount > 0 ? '#b06000' : '#137333' }}>
            {registrationsReadyCount}
          </span>
          <span className={styles.metricSub}>
            Awaiting Approve Discount · {sentToBoCount} sent to BO
          </span>
        </div>
      </div>

      <SmQueueWorkspace
        allItems={queueItems}
        initialTab={activeTab}
        initialQuery={params.q || ''}
        asParam={asParam}
      />
    </div>
  );
}
