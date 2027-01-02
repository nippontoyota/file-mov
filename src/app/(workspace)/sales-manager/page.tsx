import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { bookingData } from '@/modules/bookings/fields';
import { cachedQuery, CACHE_TAGS } from '@/lib/cache-tags';
import {
  formatDiscountSummary,
  normalizeDiscountItems,
  normalizeSchemeRules,
  type SmClaimProofStatus,
  type SmKittyLedgerEntryRow,
  type SmKittyMonthlyPoolRow,
  type SmMonthlyMatrixRow,
} from '@/modules/bookings/discounts';
import { getCurrentYearMonthIST } from '@/modules/team-leader/priority';
import type { SmQueueItem } from '@/components/sales-manager/sm-expandable-queue';
import type { SmClaimBookingSummary } from '@/components/sales-manager/sm-schemes-kitty-window';
import type {
  SmCompletedTempRegistrationItem,
  TempRegRecencyBucket,
} from '@/components/sales-manager/sm-temp-registrations-panel';
import type { SmGatePassItem } from '@/components/sales-manager/sm-gate-pass-panel';
import type { RegistrationStage1Data } from '@/modules/bookings/registration';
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
    rawTab === 'allocated'
      ? 'allocated'
      : rawTab === 'gate_pass'
      ? 'gate_pass'
      : rawTab === 'all'
      ? 'all'
      : rawTab === 'temp_registrations'
      ? 'temp_registrations'
      : rawTab === 'schemes_kitty'
      ? 'schemes_kitty'
      : 'awaiting_review';
  const currentMonthYm = getCurrentYearMonthIST();
  const isStrictSM = smMembership.role === 'SM';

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
            sm_authority_tier,
            sm_threshold_limit,
            sm_dealer_scheme_share,
            sm_kitty_delta,
            sm_subvention_share,
            sm_claim_proof_status,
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
          ),
          bo_preparations(
            accounts_completed_at,
            rto_completed_at,
            rto_registration_no,
            reg_completed_at,
            reg_completion_mode,
            vahan_app_no,
            pdi_sent_to_accounts_at,
            accessories_sent_to_accounts_at
          ),
          accounts_records(
            invoice_number,
            road_tax_receipt_no,
            road_tax_amount,
            road_tax_paid_date,
            road_tax_recorded_at
          ),
          accessories_records(
            bill_number,
            total_bill_amount
          ),
          insurance_policies(
            policy_number
          ),
          delivery_records(
            id,
            status,
            financial_closure_at,
            financial_closure_notes,
            sm_gate_pass_approved_at,
            sm_gate_pass_approved_by_name,
            sm_gate_pass_no,
            gate_pass_no
          )
        `)
        .eq('branch_id', branchId)
        .is('deleted_at', null)
        .order('updated_at', { ascending: false });

      if (bookingsRes.error) {
        console.error('[sales-manager/page] query error:', bookingsRes.error);
        throw new Error('Sales Manager queue unavailable');
      }
      return bookingsRes.data || [];
    },
  );

  const [matricesRes, poolsRes, ledgerRes] = await Promise.all([
    session.client
      .from('sm_monthly_scheme_matrices')
      .select('*')
      .eq('branch_id', branchId)
      .eq('active', true)
      .order('month_ym', { ascending: false })
      .order('model', { ascending: true }),
    session.client
      .from('sm_kitty_monthly_pools')
      .select('*')
      .eq('branch_id', branchId)
      .order('month_ym', { ascending: false }),
    session.client
      .from('sm_kitty_ledger_entries')
      .select('*')
      .eq('branch_id', branchId)
      .order('created_at', { ascending: false })
      .limit(300),
  ]);

  const matrices: SmMonthlyMatrixRow[] = (matricesRes.data || []).map((m) => ({
    id: m.id,
    branch_id: m.branch_id,
    month_ym: m.month_ym,
    model: m.model,
    suffix: m.suffix || '',
    so_limit: Number(m.so_limit || 0),
    tl_limit: Number(m.tl_limit || 0),
    sm_limit: Number(m.sm_limit || 0),
    management_budget: Number(m.management_budget || 0),
    kitty_allowance: Number(m.kitty_allowance || 0),
    scheme_rules: normalizeSchemeRules(m.scheme_rules),
    notes: m.notes,
    active: Boolean(m.active),
    updated_by_name: m.updated_by_name,
    updated_at: m.updated_at,
  }));

  const pools: SmKittyMonthlyPoolRow[] = (poolsRes.data || []).map((p) => ({
    branch_id: p.branch_id,
    month_ym: p.month_ym,
    opening_balance: Number(p.opening_balance || 0),
    carry_forward_enabled: Boolean(p.carry_forward_enabled),
    notes: p.notes,
    updated_by_name: p.updated_by_name,
  }));

  const ledgerEntries: SmKittyLedgerEntryRow[] = (ledgerRes.data || []).map((e) => ({
    id: e.id,
    month_ym: e.month_ym,
    booking_id: e.booking_id,
    order_number: e.order_number,
    customer_name: e.customer_name,
    model: e.model,
    suffix: e.suffix,
    entry_type: e.entry_type,
    amount: Number(e.amount || 0),
    threshold_limit: Number(e.threshold_limit || 0),
    approved_discount: Number(e.approved_discount || 0),
    tkm_share: Number(e.tkm_share || 0),
    dealer_scheme_share: Number(e.dealer_scheme_share || 0),
    subvention_share: Number(e.subvention_share || 0),
    notes: e.notes,
    actor_name: e.actor_name,
    created_at: e.created_at,
  }));

  const allBookings = (bookingsData || []).map(b => {
    const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
    const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
    const acc = Array.isArray(b.accounts_records) ? b.accounts_records[0] : b.accounts_records;
    const accessories = Array.isArray(b.accessories_records) ? b.accessories_records[0] : b.accessories_records;
    const policy = Array.isArray(b.insurance_policies) ? b.insurance_policies[0] : b.insurance_policies;
    const delivery = Array.isArray(b.delivery_records) ? b.delivery_records[0] : b.delivery_records;
    const payments = Array.isArray(b.booking_payments) ? b.booking_payments : [];
    const documents = Array.isArray(b.booking_documents) ? b.booking_documents : [];
    const data = bookingData(b.data);
    return {
      ...b,
      sub,
      prep,
      acc,
      accessories,
      policy,
      delivery,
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

  const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const nowDate = new Date();
  const todayIstYmd = istDateFormatter.format(nowDate);
  const yesterdayIstYmd = istDateFormatter.format(new Date(nowDate.getTime() - 24 * 60 * 60 * 1000));

  const tempRegistrations: SmCompletedTempRegistrationItem[] = allBookings
    .filter(b => {
      if (b.data.registration_type !== 'temporary') return false;
      return Boolean(b.prep?.reg_completed_at) || b.prep?.reg_completion_mode === 'temporary';
    })
    .map(b => {
      const completedAt =
        b.prep?.reg_completed_at ||
        b.acc?.road_tax_recorded_at ||
        b.prep?.rto_completed_at ||
        b.updated_at;
      const completedDate = new Date(completedAt);
      const ymdIst = istDateFormatter.format(completedDate);
      const bucket: TempRegRecencyBucket =
        ymdIst === yesterdayIstYmd
          ? 'yesterday'
          : ymdIst === todayIstYmd
          ? 'today'
          : 'earlier';
      const completedIstLabel = new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(completedDate);
      const s1 = (b.sub?.registration_stage1_data || null) as Partial<RegistrationStage1Data> | null;
      const roadTaxDoc = b.documents.find(d => d.kind === 'road_tax_receipt' && d.status === 'ready') || null;
      const tempCertDoc =
        b.documents.find(d => d.kind === 'temp_registration_certificate' && d.status === 'ready') || null;
      return {
        bookingId: b.id,
        orderId: b.data.booking_number || b.customer_id || b.id.slice(0, 8),
        customerName: s1?.customer_name || b.data.customer_name || 'Customer',
        soName: b.so_name || 'Sales Officer',
        teamName: (b.teams as { name?: string } | null)?.name || 'Branch Team',
        model: b.data.model || 'Toyota Vehicle',
        suffix: b.data.suffix_1 || '',
        colour: b.data.colour_1 || '',
        vin: b.sub?.allocation_ref || '',
        vahanAppNo: b.prep?.vahan_app_no || '',
        rtoName: s1?.rto_name || '',
        roadTaxReceiptNo: b.acc?.road_tax_receipt_no || '',
        roadTaxAmount: Number(b.acc?.road_tax_amount || 0),
        roadTaxPaidDate: b.acc?.road_tax_paid_date || '',
        completedAt,
        completedIstLabel,
        bucket,
        roadTaxDocId: roadTaxDoc?.id || null,
        tempCertDocId: tempCertDoc?.id || null,
      };
    })
    .sort((a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime());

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
    delivery: b.delivery || null,
    documents: b.documents,
    payments: b.payments,
  }));

  const gatePassItems: SmGatePassItem[] = allBookings
    .filter(b => Boolean(b.delivery?.financial_closure_at))
    .map(b => {
      const s1 = (b.sub?.registration_stage1_data || null) as Partial<RegistrationStage1Data> | null;
      return {
        bookingId: b.id,
        revision: b.revision,
        orderId: b.data.booking_number || b.customer_id || b.id.slice(0, 8),
        customerName: s1?.customer_name || b.data.customer_name || 'Customer',
        mobile: s1?.mobile_aadhaar || b.data.mobile || '',
        soName: b.so_name || 'Sales Officer',
        model: s1?.model || b.data.model || 'Toyota Vehicle',
        suffix: s1?.suffix || b.data.suffix_1 || '',
        colour: s1?.colour || b.data.colour_1 || '',
        vin: b.sub?.allocation_ref || '',
        registrationType: b.data.registration_type || null,
        regNo: b.prep?.rto_registration_no || '',
        regMode: b.prep?.reg_completion_mode || '',
        deliveryDate:
          s1?.delivery_date || b.sub?.tl_confirmed_delivery_date || b.data.likely_delivery_date || '',
        specialRequest: Boolean(b.sub?.tl_special_request),
        specialRequestNotes: b.sub?.tl_special_request_notes || null,
        invoiceNo: b.acc?.invoice_number || '',
        roadTaxReceiptNo: b.acc?.road_tax_receipt_no || '',
        accessoriesBillNo: b.accessories?.bill_number || '',
        accessoriesTotal: Number(b.accessories?.total_bill_amount || 0),
        insurancePolicyNo: b.policy?.policy_number || '',
        financialClosureAt: b.delivery?.financial_closure_at || '',
        financialClosureNotes: b.delivery?.financial_closure_notes || '',
        smGatePassApprovedAt: b.delivery?.sm_gate_pass_approved_at || '',
        smGatePassApprovedByName: b.delivery?.sm_gate_pass_approved_by_name || '',
        smGatePassNo: b.delivery?.sm_gate_pass_no || '',
        gatePassNo: b.delivery?.gate_pass_no || '',
      };
    });

  const claimBookings: SmClaimBookingSummary[] = allBookings
    .filter((b) => Boolean(b.sub?.discount_verified_at))
    .map((b) => {
      const items = normalizeDiscountItems(b.sub?.discount_items ?? b.data.discount_items, b.sub?.approved_discount);
      const ledgerMatch = ledgerEntries.find((e) => e.booking_id === b.id);
      const verifiedDate = b.sub?.discount_verified_at
        ? new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
          })
            .format(new Date(b.sub.discount_verified_at))
            .slice(0, 7)
        : currentMonthYm;
      return {
        booking_id: b.id,
        order_id: b.data.booking_number || b.customer_id || b.id.slice(0, 8),
        customer_name: b.data.customer_name || 'Customer',
        model: b.data.model || '',
        suffix: b.data.suffix_1 || '',
        approved_discount: Number(b.sub?.approved_discount || 0),
        tkm_share: Number(b.sub?.sm_tkm_share || 0),
        nippon_share: Number(b.sub?.sm_nippon_share || 0),
        dealer_scheme_share: Number(b.sub?.sm_dealer_scheme_share || 0),
        kitty_delta: Number(b.sub?.sm_kitty_delta || 0),
        subvention_share: Number(b.sub?.sm_subvention_share || 0),
        authority_tier: b.sub?.sm_authority_tier || null,
        claim_proof_status: (b.sub?.sm_claim_proof_status as SmClaimProofStatus) || 'not_required',
        month_ym: ledgerMatch?.month_ym || verifiedDate,
        schemes_summary: formatDiscountSummary(items),
      };
    });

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
        tempRegistrations={tempRegistrations}
        gatePassItems={gatePassItems}
        initialTab={activeTab}
        initialQuery={params.q || ''}
        asParam={asParam}
        branchId={branchId}
        currentMonthYm={currentMonthYm}
        canManageSchemes={isStrictSM}
        matrices={matrices}
        pools={pools}
        ledgerEntries={ledgerEntries}
        claimBookings={claimBookings}
      />
    </div>
  );
}
