import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { bookingData } from '@/modules/bookings/fields';
import { Icon } from '@/components/workspace/icon';
import { QueueAutoSearch } from '@/components/workspace/queue-auto-search';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { RegistrationTypePill } from '@/components/workspace/registration-type-pill';
import { TlExcelToolbar } from '@/components/team-leader/tl-excel-toolbar';
import { TlVehicleChangeModal, type PendingVehicleChangeItem } from '@/components/team-leader/tl-vehicle-change-modal';
import { TlRegistrationPopup, type PendingTlRegistrationItem } from '@/components/team-leader/tl-registration-popup';
import {
  buildDefaultStage1,
  buildDefaultStage2,
  type RegistrationStage1Data,
  type RegistrationStage2Data,
} from '@/modules/bookings/registration';
import { createExcelFeedToken } from '@/lib/excel-feed-token';
import {
  compareBlockingPriority,
  getCurrentYearMonthIST,
  getDeliveryBlockingPriority,
} from '@/modules/team-leader/priority';
import styles from './team-leader.module.css';

export const metadata: Metadata = { title: 'Team Leader Desk' };

interface SearchParams {
  tab?: string;
  q?: string;
  as?: string;
}

type TlBucket = 'reg_review' | 'tl_call' | 'blocking' | 'vin_ready' | 'drafts';

function formatStateLabel(state: string): string {
  if (state === 'sm_review') return 'SM Review';
  if (state === 'allocated') return 'Allocated';
  if (state === 'bo_review') return 'Back Office';
  if (state === 'delivered') return 'Delivered';
  if (state === 'archived') return 'Archived';
  return state.toUpperCase();
}

export default async function TeamLeaderPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const asParam = params.as || '';
  const session = await requireStaff(asParam || 'tl');
  const tlMembership = session.memberships.find((m) => ['TL', 'Admin'].includes(m.role));
  if (!tlMembership) redirect('/workspace');

  const activeTab = params.tab || 'all';
  const queryText = (params.q || '').trim().toLowerCase();

  const scopedTeamId = tlMembership.role === 'TL' && tlMembership.team_id ? tlMembership.team_id : null;
  const feedToken = createExcelFeedToken(tlMembership.branch_id, scopedTeamId || 'all');
  const feedPath = feedToken
    ? `/api/exports/tl-pipeline?branch=${encodeURIComponent(tlMembership.branch_id)}&team=${encodeURIComponent(scopedTeamId || 'all')}&token=${encodeURIComponent(feedToken)}&format=csv`
    : '/api/exports/tl-pipeline?format=csv';

  let query = session.client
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
        tl_details_verified_at,
        tl_approved_at,
        tl_approver_name,
        tl_address_status,
        tl_aadhaar_status,
        tl_pan_status,
        tl_checked_at,
        tl_confirmed_delivery_date,
        tl_special_request,
        tl_special_request_notes,
        tl_second_choice_model,
        tl_second_choice_suffix,
        tl_second_choice_colour,
        stock_block_unlocked_at,
        tl_block_triggered_at,
        tl_block_trigger_ref,
        allocation_ref,
        finance_type,
        outer_finance_bank,
        discount_items,
        proposed_discount,
        approved_discount,
        discount_remarks,
        registration_stage1_data,
        registration_stage1_saved_at,
        registration_stage2_data,
        registration_stage2_saved_at,
        registration_sent_to_tl_at,
        registration_tl_verified_at,
        registration_tl_comments,
        registration_sent_to_sm_at
      ),
      booking_documents(
        id,
        kind,
        filename,
        status,
        version
      ),
      booking_payments(
        amount,
        status,
        payment_type,
        receipt_no,
        receipt_document_id
      )
    `)
    .eq('branch_id', tlMembership.branch_id)
    .is('deleted_at', null)
    .order('updated_at', { ascending: false });

  if (scopedTeamId) {
    query = query.eq('team_id', scopedTeamId);
  }

  const { data: rows, error } = await query;
  if (error) throw new Error('Team Leader queue unavailable');

  let vcQuery = session.client
    .from('vehicle_change_requests')
    .select(
      'id,booking_id,requested_by_name,prev_model,prev_suffix,prev_colour,prev_interior,new_model,new_suffix,new_colour,new_interior,reason,proof_document_id,created_at,bookings(customer_id,data,deleted_at)',
    )
    .eq('branch_id', tlMembership.branch_id)
    .eq('status', 'pending')
    .order('created_at', { ascending: false });

  if (scopedTeamId) {
    vcQuery = vcQuery.eq('team_id', scopedTeamId);
  }

  const { data: vcRows } = await vcQuery;
  const pendingVehicleChanges: PendingVehicleChangeItem[] = (vcRows || [])
    .filter((r) => {
      const bk = Array.isArray(r.bookings) ? r.bookings[0] : r.bookings;
      return Boolean(bk && !bk.deleted_at);
    })
    .map((r) => {
      const bk = (Array.isArray(r.bookings) ? r.bookings[0] : r.bookings) as { customer_id?: string | null; data?: unknown };
      const bd = bookingData(bk?.data as never);
      return {
        id: r.id,
        booking_id: r.booking_id,
        order_id: bd.booking_number || bk?.customer_id || r.booking_id.slice(0, 8),
        customer_name: bd.customer_name || 'Customer',
        requested_by_name: r.requested_by_name,
        prev_model: r.prev_model,
        prev_suffix: r.prev_suffix,
        prev_colour: r.prev_colour,
        prev_interior: r.prev_interior,
        new_model: r.new_model,
        new_suffix: r.new_suffix,
        new_colour: r.new_colour,
        new_interior: r.new_interior,
        reason: r.reason,
        proof_document_id: r.proof_document_id,
        created_at: r.created_at,
      };
    });

  const currentMonthKey = getCurrentYearMonthIST();
  const asQueryQuestion = asParam ? `?as=${encodeURIComponent(asParam)}` : '';

  const allBookings = (rows || []).map((b) => {
    const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
    const docs = Array.isArray(b.booking_documents) ? b.booking_documents : [];
    const payments = Array.isArray(b.booking_payments) ? b.booking_payments : [];
    const advance = payments.find((p) => p.payment_type === 'booking_advance') || payments[0] || null;
    const data = bookingData(b.data);
    const effectiveDeliveryDate = sub?.tl_confirmed_delivery_date || data.likely_delivery_date || '';
    const deliveryPriority = getDeliveryBlockingPriority(
      {
        deliveryDate: effectiveDeliveryDate,
        hasAllocation: Boolean(sub?.allocation_ref),
      },
      currentMonthKey,
    );

    const blockTriggered = Boolean(sub?.tl_block_triggered_at);
    const hasPendingReg = Boolean(sub?.registration_sent_to_tl_at && !sub?.registration_sent_to_sm_at);
    const hasBlockingPending =
      b.state !== 'draft' &&
      b.state !== 'cashier_review' &&
      b.state !== 'tl_review' &&
      Boolean(sub?.stock_block_unlocked_at || sub?.tl_approved_at) &&
      !sub?.allocation_ref;

    const tlPriority: {
      rank: number;
      bucket: TlBucket;
      tone: 'urgent' | 'action' | 'waiting' | 'done' | 'idle';
      label: string;
      sub: string;
      needsAction: boolean;
    } = (() => {
      if (hasPendingReg && !sub?.registration_tl_verified_at) {
        return {
          rank: 1,
          bucket: 'reg_review',
          tone: 'urgent',
          label: 'Verify Registration',
          sub: 'Stage 1 & 2 ready for TL check',
          needsAction: true,
        };
      }
      if (hasPendingReg && sub?.registration_tl_verified_at) {
        return {
          rank: 2,
          bucket: 'reg_review',
          tone: 'action',
          label: 'Send Reg to SM',
          sub: 'TL verified · forward to SM',
          needsAction: true,
        };
      }
      if (b.state === 'tl_review' && !sub?.tl_details_verified_at) {
        return {
          rank: 3,
          bucket: 'tl_call',
          tone: deliveryPriority.isUrgentMonth ? 'urgent' : 'waiting',
          label: 'Call & Verify Details',
          sub: deliveryPriority.isUrgentMonth ? deliveryPriority.label : 'Verify customer & KYC',
          needsAction: true,
        };
      }
      if (b.state === 'tl_review' && sub?.tl_details_verified_at) {
        return {
          rank: 4,
          bucket: 'tl_call',
          tone: 'action',
          label: 'Unlock Stock Block',
          sub: 'Set delivery date & sign',
          needsAction: true,
        };
      }
      if (hasBlockingPending) {
        return {
          rank: 5,
          bucket: 'blocking',
          tone: deliveryPriority.isUrgentMonth ? 'urgent' : blockTriggered ? 'action' : 'waiting',
          label: blockTriggered ? 'Sync Blocked VIN' : 'Block Vehicle',
          sub: blockTriggered
            ? sub?.tl_block_trigger_ref || 'Triggered in Stock Blocking'
            : deliveryPriority.isUrgentMonth
            ? deliveryPriority.label
            : 'Signed · awaiting VIN',
          needsAction: true,
        };
      }
      if (b.state === 'draft' || b.state === 'cashier_review') {
        return {
          rank: 7,
          bucket: 'drafts',
          tone: 'idle',
          label: b.state === 'cashier_review' ? 'With Cashier' : 'SO Draft',
          sub: advance?.receipt_no ? `Advance #${advance.receipt_no}` : 'Awaiting SO submission',
          needsAction: false,
        };
      }
      return {
        rank: 6,
        bucket: 'vin_ready',
        tone: 'done',
        label: sub?.registration_sent_to_sm_at ? 'Reg Sent to SM' : sub?.allocation_ref ? 'VIN Blocked' : 'TL Completed',
        sub: formatStateLabel(b.state),
        needsAction: false,
      };
    })();

    return {
      ...b,
      sub,
      docs,
      payments,
      advance,
      data,
      priority: deliveryPriority,
      tlPriority,
      specialRequest: Boolean(sub?.tl_special_request),
      blockTriggered,
      hasPendingReg,
      hasBlockingPending,
    };
  });

  const sortedAll = [...allBookings].sort((a, b) => {
    if (a.tlPriority.rank !== b.tlPriority.rank) {
      return a.tlPriority.rank - b.tlPriority.rank;
    }
    return compareBlockingPriority(a, b);
  });

  const pendingRegistrationReviews: PendingTlRegistrationItem[] = sortedAll
    .filter((b) => b.hasPendingReg)
    .map((b) => {
      const savedS1 = (b.sub?.registration_stage1_data || null) as Partial<RegistrationStage1Data> | null;
      const savedS2 = (b.sub?.registration_stage2_data || null) as Partial<RegistrationStage2Data> | null;
      const pickReadyDoc = (kind: string) => {
        const ready = b.docs
          .filter((d) => d.kind === kind && d.status === 'ready')
          .sort((a, c) => (c.version || 0) - (a.version || 0))[0];
        return ready ? { id: ready.id, filename: ready.filename, version: ready.version } : null;
      };
      const aadhaarDoc = pickReadyDoc('aadhaar');
      const panDoc = pickReadyDoc('pan');
      const customerPhotoDoc = pickReadyDoc('customer_photo');
      const dlDoc = pickReadyDoc('driving_licence');
      const stage1 = buildDefaultStage1({
        bookingData: b.data,
        financeType: b.sub?.finance_type,
        outerFinanceBank: b.sub?.outer_finance_bank,
        tlConfirmedDeliveryDate: b.sub?.tl_confirmed_delivery_date,
        savedStage1: savedS1,
        customerPhotoDocId: customerPhotoDoc?.id || null,
        drivingLicenceDocId: dlDoc?.id || null,
        approvedDiscount: b.sub?.approved_discount,
        proposedDiscount: b.sub?.proposed_discount,
        submissionDiscountItems: b.sub?.discount_items,
        discountRemarks: b.sub?.discount_remarks,
      });
      const stage2 = buildDefaultStage2({
        bookingData: b.data,
        savedStage2: savedS2,
        savedStage1: savedS1,
        approvedDiscount: b.sub?.approved_discount,
        proposedDiscount: b.sub?.proposed_discount,
        submissionDiscountItems: b.sub?.discount_items,
        discountRemarks: b.sub?.discount_remarks,
      });
      const totalPaymentsD = b.payments
        .filter((p) => p.status === 'verified' && Boolean(p.receipt_document_id))
        .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      return {
        booking_id: b.id,
        order_id: b.data?.booking_number || b.customer_id || b.id.slice(0, 8),
        customer_name: stage1.customer_name || b.data?.customer_name || 'Customer',
        so_name: b.so_name || 'Sales Officer',
        model: stage1.model || b.data?.model || '',
        suffix: stage1.suffix || b.data?.suffix_1 || '',
        colour: stage1.colour || b.data?.colour_1 || '',
        rto_name: stage1.rto_name || '',
        delivery_date: stage1.delivery_date || b.sub?.tl_confirmed_delivery_date || '',
        delivery_time: stage1.delivery_time || '',
        total_a: Number(stage2.total_a || 0),
        discounts_e: Number(stage2.discounts_e || b.data?.requested_discount || 0),
        total_payments_d: totalPaymentsD,
        sent_at: String(b.sub?.registration_sent_to_tl_at || ''),
        tl_verified: Boolean(b.sub?.registration_tl_verified_at),
        tl_comments: String(b.sub?.registration_tl_comments || ''),
        special_request: Boolean(b.sub?.tl_special_request),
        stage1,
        stage2,
        aadhaarDoc,
        panDoc,
        customerPhotoDoc,
        dlDoc,
      };
    });

  const needsTlCount = sortedAll.filter((b) => b.tlPriority.needsAction).length;
  const tlCallCount = sortedAll.filter((b) => b.state === 'tl_review').length;
  const blockingCount = sortedAll.filter((b) => b.hasBlockingPending).length;
  const regReviewCount = pendingRegistrationReviews.length;
  const vinReadyCount = sortedAll.filter((b) => b.tlPriority.bucket === 'vin_ready').length;
  const draftsCount = sortedAll.filter((b) => b.tlPriority.bucket === 'drafts').length;
  const totalCount = sortedAll.length;

  let filtered = sortedAll;
  if (activeTab === 'needs_tl') {
    filtered = sortedAll.filter((b) => b.tlPriority.needsAction);
  } else if (activeTab === 'pending_check' || activeTab === 'tl_call') {
    filtered = sortedAll.filter((b) => b.state === 'tl_review');
  } else if (activeTab === 'blocking') {
    filtered = sortedAll.filter((b) => b.hasBlockingPending);
  } else if (activeTab === 'reg_review') {
    filtered = sortedAll.filter((b) => b.hasPendingReg);
  } else if (activeTab === 'verified_sm' || activeTab === 'vin_ready') {
    filtered = sortedAll.filter((b) => b.tlPriority.bucket === 'vin_ready');
  } else if (activeTab === 'drafts') {
    filtered = sortedAll.filter((b) => b.tlPriority.bucket === 'drafts');
  }

  if (queryText) {
    filtered = filtered.filter((b) => {
      const name = (b.data?.customer_name || '').toLowerCase();
      const num = (b.data?.booking_number || '').toLowerCase();
      const cid = (b.customer_id || '').toLowerCase();
      const model = (b.data?.model || '').toLowerCase();
      const pin = (b.data?.pin || '').toLowerCase();
      const so = (b.so_name || '').toLowerCase();
      const vin = (b.sub?.allocation_ref || '').toLowerCase();
      return (
        name.includes(queryText) ||
        num.includes(queryText) ||
        cid.includes(queryText) ||
        model.includes(queryText) ||
        pin.includes(queryText) ||
        so.includes(queryText) ||
        vin.includes(queryText)
      );
    });
  }

  const buildTabHref = (tabKey?: string) => {
    const qs = new URLSearchParams();
    if (tabKey && tabKey !== 'all') qs.set('tab', tabKey);
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (asParam) qs.set('as', asParam);
    const str = qs.toString();
    return str ? `/team-leader?${str}` : '/team-leader';
  };

  const fmtDate = (d?: string | null) => {
    if (!d) return '';
    const dt = new Date(`${d}T00:00:00`);
    if (Number.isNaN(dt.getTime())) return d;
    return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  };

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div>
          <h1>Team Leader</h1>
        </div>
        <div className={styles.headerActions}>
          <TlRegistrationPopup requests={pendingRegistrationReviews} asParam={asParam || 'tl'} />
          <TlVehicleChangeModal requests={pendingVehicleChanges} asParam={asParam || 'tl'} />
          <TlExcelToolbar feedPath={feedPath} asParam={asParam} />
        </div>
      </div>

      <div className={styles.toolbarRow}>
        <div className={styles.filterBar}>
          <Link
            href={buildTabHref('all')}
            className={`${styles.filterTab} ${activeTab === 'all' ? styles.filterTabActive : ''}`}
          >
            All <span className={styles.tabBadge}>{totalCount}</span>
          </Link>
          <Link
            href={buildTabHref('needs_tl')}
            className={`${styles.filterTab} ${activeTab === 'needs_tl' ? styles.filterTabActive : ''}`}
          >
            Needs TL <span className={styles.tabBadge}>{needsTlCount}</span>
          </Link>
          <Link
            href={buildTabHref('tl_call')}
            className={`${styles.filterTab} ${activeTab === 'tl_call' || activeTab === 'pending_check' ? styles.filterTabActive : ''}`}
          >
            TL Call <span className={styles.tabBadge}>{tlCallCount}</span>
          </Link>
          <Link
            href={buildTabHref('blocking')}
            className={`${styles.filterTab} ${activeTab === 'blocking' ? styles.filterTabActive : ''}`}
          >
            Stock Block <span className={styles.tabBadge}>{blockingCount}</span>
          </Link>
          {regReviewCount > 0 && (
            <Link
              href={buildTabHref('reg_review')}
              className={`${styles.filterTab} ${activeTab === 'reg_review' ? styles.filterTabActive : ''}`}
            >
              Reg Verify <span className={styles.tabBadge}>{regReviewCount}</span>
            </Link>
          )}
          <Link
            href={buildTabHref('vin_ready')}
            className={`${styles.filterTab} ${activeTab === 'vin_ready' || activeTab === 'verified_sm' ? styles.filterTabActive : ''}`}
          >
            VIN &amp; SM <span className={styles.tabBadge}>{vinReadyCount}</span>
          </Link>
          <Link
            href={buildTabHref('drafts')}
            className={`${styles.filterTab} ${activeTab === 'drafts' ? styles.filterTabActive : ''}`}
          >
            Drafts <span className={styles.tabBadge}>{draftsCount}</span>
          </Link>
        </div>

        <QueueAutoSearch
          basePath="/team-leader"
          initialQuery={params.q || ''}
          activeTab={activeTab}
          asParam={asParam}
          placeholder="Search customer, Order ID, VIN, SO..."
          ariaLabel="Search Team Leader queue"
          wrapClassName={styles.searchWrap}
          inputClassName={styles.searchInput}
          clearClassName={styles.searchClear}
        />
      </div>

      <div className={styles.list}>
        <div className={styles.listHeader}>
          <span>Sl.</span>
          <span>Customer &amp; Order</span>
          <span>Vehicle &amp; VIN</span>
          <span>Delivery &amp; Advance</span>
          <span>Priority Action</span>
        </div>

        {filtered.length === 0 ? (
          <div className={styles.emptyState}>
            <Icon name="folder" style={{ width: '28px', height: '28px', opacity: 0.45 }} />
            <h3>No team bookings</h3>
            <p>{queryText ? 'No files match your search.' : 'Files in this stage appear here automatically.'}</p>
          </div>
        ) : (
          filtered.map((b, index) => {
            const secondModel = b.sub?.tl_second_choice_model || b.data?.model_2;
            const secondSuffix = b.sub?.tl_second_choice_suffix || b.data?.suffix_2;
            const secondColour = b.sub?.tl_second_choice_colour || b.data?.colour_2;
            const hasSecondChoice = Boolean(secondModel || secondSuffix || secondColour);
            const tlDate = b.sub?.tl_confirmed_delivery_date || '';
            const soDate = b.data?.likely_delivery_date || '';
            const displayDate = tlDate || soDate;

            const dotClass =
              b.tlPriority.tone === 'urgent'
                ? styles.dotUrgent
                : b.tlPriority.tone === 'action'
                ? styles.dotAction
                : b.tlPriority.tone === 'waiting'
                ? styles.dotWaiting
                : b.tlPriority.tone === 'done'
                ? styles.dotDone
                : styles.dotIdle;
            const textClass =
              b.tlPriority.tone === 'urgent'
                ? styles.textUrgent
                : b.tlPriority.tone === 'action'
                ? styles.textAction
                : b.tlPriority.tone === 'waiting'
                ? styles.textWaiting
                : b.tlPriority.tone === 'done'
                ? styles.textDone
                : styles.textIdle;

            return (
              <Link
                key={b.id}
                href={`/team-leader/${b.id}${asQueryQuestion}`}
                className={styles.row}
              >
                <span className={styles.slCol}>{index + 1}</span>

                <div className={styles.customerCol}>
                  <strong>{b.data?.customer_name || 'Customer'}</strong>
                  <small>
                    Order {b.data?.booking_number || b.customer_id || b.id.slice(0, 8)} · {b.so_name || 'Sales Officer'}
                  </small>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                    <RegistrationTypePill type={b.data?.registration_type} compact showMissing />
                    {b.specialRequest && (
                      <SpecialRequestBadge active notes={b.sub?.tl_special_request_notes} compact />
                    )}
                  </div>
                </div>

                <div className={styles.vehicleCol}>
                  <strong>
                    {b.data?.model || '—'}
                    {b.data?.suffix_1 ? ` · ${b.data.suffix_1}` : ''}
                  </strong>
                  <span className={styles.vehicleSub}>{b.data?.colour_1 || '—'}</span>
                  {hasSecondChoice && (
                    <span className={styles.secondChoice}>
                      2nd: {[secondModel || b.data?.model, secondSuffix, secondColour].filter(Boolean).join(' · ')}
                    </span>
                  )}
                  {b.sub?.allocation_ref && (
                    <span className={styles.vinCode}>{b.sub.allocation_ref}</span>
                  )}
                </div>

                <div className={styles.deliveryCol}>
                  <span
                    className={`${styles.deliveryDate} ${
                      b.priority.isUrgentMonth ? styles.deliveryDateUrgent : ''
                    }`}
                  >
                    {displayDate ? fmtDate(displayDate) : 'No date'}
                  </span>
                  {b.priority.isUrgentMonth && (
                    <span className={styles.urgentPill}>{b.priority.label}</span>
                  )}
                  {b.advance && (
                    <span
                      className={`${styles.advancePill} ${
                        b.advance.status === 'verified' ? styles.advanceVerified : ''
                      }`}
                    >
                      {b.advance.receipt_no
                        ? `#${b.advance.receipt_no}`
                        : `₹${Number(b.advance.amount).toLocaleString('en-IN')}`}
                    </span>
                  )}
                </div>

                <div className={styles.priorityCol}>
                  <span className={`${styles.statusIndicator} ${textClass}`}>
                    <span className={`${styles.statusDot} ${dotClass}`} aria-hidden="true" />
                    {b.tlPriority.label}
                  </span>
                  <span className={styles.subMeta}>{b.tlPriority.sub}</span>
                </div>
              </Link>
            );
          })
        )}
      </div>
    </div>
  );
}
