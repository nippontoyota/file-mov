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

export default async function TeamLeaderPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const asParam = params.as || '';
  const session = await requireStaff(asParam || 'tl');
  const tlMembership = session.memberships.find((m) => ['TL', 'Admin'].includes(m.role));
  if (!tlMembership) redirect('/workspace');

  const activeTab = params.tab || 'all';
  const queryText = (params.q || '').trim().toLowerCase();
  const asQuery = asParam ? `&as=${asParam}` : '';
  const asQueryQuestion = asParam ? `?as=${asParam}` : '';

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
  const allBookings = (rows || []).map((b) => {
    const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
    const docs = Array.isArray(b.booking_documents) ? b.booking_documents : [];
    const payments = Array.isArray(b.booking_payments) ? b.booking_payments : [];
    const aadhaarReady = docs.some((d) => d.kind === 'aadhaar' && d.status === 'ready');
    const panReady = docs.some((d) => d.kind === 'pan' && d.status === 'ready');
    const advance = payments.find((p) => p.payment_type === 'booking_advance') || payments[0] || null;
    const data = bookingData(b.data);
    const effectiveDeliveryDate = sub?.tl_confirmed_delivery_date || data.likely_delivery_date || '';
    const priority = getDeliveryBlockingPriority(
      {
        deliveryDate: effectiveDeliveryDate,
        hasAllocation: Boolean(sub?.allocation_ref),
      },
      currentMonthKey,
    );
    return {
      ...b,
      sub,
      docs,
      payments,
      aadhaarReady,
      panReady,
      advance,
      data,
      priority,
      specialRequest: Boolean(sub?.tl_special_request),
      blockTriggered: Boolean(sub?.tl_block_triggered_at),
      updatedAt: b.updated_at,
    };
  });

  const latestBookings = allBookings
    .filter((b) => b.state === 'tl_review')
    .sort(compareBlockingPriority);

  const blockingQueue = allBookings
    .filter(
      (b) =>
        b.state !== 'draft' &&
        b.state !== 'cashier_review' &&
        b.state !== 'tl_review' &&
        Boolean(b.sub?.stock_block_unlocked_at || b.sub?.tl_approved_at) &&
        !b.sub?.allocation_ref,
    )
    .sort(compareBlockingPriority);

  const thisMonthBlockingCount = blockingQueue.filter((b) => b.priority.isUrgentMonth).length;
  const pendingCheckCount = latestBookings.length;
  const blockUnlockedCount = allBookings.filter(
    (b) => Boolean(b.sub?.stock_block_unlocked_at || b.sub?.tl_approved_at),
  ).length;
  const specialRequestCount = allBookings.filter(
    (b) => Boolean(b.sub?.tl_special_request),
  ).length;
  const pendingRegistrationReviews: PendingTlRegistrationItem[] = allBookings
    .filter((b) => Boolean(b.sub?.registration_sent_to_tl_at) && !b.sub?.registration_sent_to_sm_at)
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
      const stage1 = buildDefaultStage1({
        bookingData: b.data,
        financeType: b.sub?.finance_type,
        outerFinanceBank: b.sub?.outer_finance_bank,
        tlConfirmedDeliveryDate: b.sub?.tl_confirmed_delivery_date,
        savedStage1: savedS1,
        customerPhotoDocId: customerPhotoDoc?.id || null,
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
      };
    });
  const draftsCount = allBookings.filter((b) => b.state === 'draft' || b.state === 'cashier_review').length;
  const totalCount = allBookings.length;
  const approvalRate = totalCount > 0 ? Math.round((blockUnlockedCount / totalCount) * 100) : 0;

  let filtered = allBookings;
  if (activeTab === 'pending_check') {
    filtered = [...latestBookings];
  } else if (activeTab === 'blocking') {
    filtered = [...blockingQueue];
  } else if (activeTab === 'verified_sm') {
    filtered = allBookings
      .filter((b) => b.state !== 'draft' && b.state !== 'cashier_review' && b.state !== 'tl_review')
      .sort(compareBlockingPriority);
  } else if (activeTab === 'drafts') {
    filtered = allBookings.filter((b) => b.state === 'draft' || b.state === 'cashier_review');
  } else {
    filtered = [...allBookings].sort(compareBlockingPriority);
  }

  if (queryText) {
    filtered = filtered.filter((b) => {
      const name = (b.data?.customer_name || '').toLowerCase();
      const num = (b.data?.booking_number || '').toLowerCase();
      const cid = (b.customer_id || '').toLowerCase();
      const model = (b.data?.model || '').toLowerCase();
      const pin = (b.data?.pin || '').toLowerCase();
      const so = (b.so_name || '').toLowerCase();
      return (
        name.includes(queryText) ||
        num.includes(queryText) ||
        cid.includes(queryText) ||
        model.includes(queryText) ||
        pin.includes(queryText) ||
        so.includes(queryText)
      );
    });
  }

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
          <h1>Team Leader Desk</h1>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <TlRegistrationPopup requests={pendingRegistrationReviews} asParam={asParam || 'tl'} />
          <TlVehicleChangeModal requests={pendingVehicleChanges} asParam={asParam || 'tl'} />
          <TlExcelToolbar feedPath={feedPath} asParam={asParam} />
        </div>
      </div>

      {/* High-Level Flow Metrics */}
      <div className={styles.metricsGrid}>
        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>Pending TL Call</span>
          <span className={styles.metricValue} style={{ color: pendingCheckCount > 0 ? '#b45309' : 'var(--ink)' }}>
            {pendingCheckCount}
          </span>
          <span className={styles.metricSub}>Verify customer details or return to SO</span>
        </div>

        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>Priority Stock Blocking</span>
          <span className={styles.metricValue} style={{ color: thisMonthBlockingCount > 0 ? '#dc2626' : '#1d4ed8' }}>
            {blockingQueue.length}
          </span>
          <span className={styles.metricSub}>
            {thisMonthBlockingCount > 0
              ? `${thisMonthBlockingCount} due this month / overdue`
              : `${blockUnlockedCount} approved (${approvalRate}%)`}
          </span>
        </div>

        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>Special Requests</span>
          <span className={styles.metricValue} style={{ color: '#4338ca' }}>
            {specialRequestCount}
          </span>
          <span className={styles.metricSub}>Orders flagged with TL special handling</span>
        </div>

        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>All Team Bookings</span>
          <span className={styles.metricValue}>{totalCount}</span>
          <span className={styles.metricSub}>{draftsCount} still in SO / Cashier stage</span>
        </div>
      </div>

      {/* Dedicated Top Section 1: Latest Bookings awaiting TL Call & Verification */}
      {latestBookings.length > 0 && !queryText && (
        <section className={styles.latestSection} aria-label="Latest bookings awaiting TL call verification">
          <div className={styles.latestHead}>
            <div>
              <h2>1. Latest Bookings — Call &amp; Verify ({latestBookings.length})</h2>
            </div>
          </div>

          <div className={styles.tableCard} style={{ borderRadius: 0 }}>
            <table className={styles.queueTable}>
              <thead>
                <tr>
                  <th>Sl. No.</th>
                  <th>Order ID &amp; Customer</th>
                  <th>Vehicle (1st Choice)</th>
                  <th>Delivery Target</th>
                  <th>Advance Receipt</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {latestBookings.slice(0, 6).map((b, idx) => (
                  <tr key={`latest-${b.id}`} className={styles.clickableRow}>
                    <td className={styles.slCol}>{idx + 1}</td>
                    <td>
                      <Link href={`/team-leader/${b.id}${asQueryQuestion}`} className={styles.fileLink}>
                        {b.data?.booking_number || b.customer_id || b.id.slice(0, 8)}
                      </Link>
                      <div style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--ink)', marginTop: '2px' }}>
                        {b.data?.customer_name || 'Customer'}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
                        {b.data?.mobile ? `${b.data.mobile} · ` : ''}SO: {b.so_name || 'Sales Officer'}
                      </div>
                    </td>
                    <td>
                      <strong style={{ fontSize: '13px' }}>{b.data?.model || '—'}</strong>
                      <div style={{ fontSize: '11.5px', color: 'var(--muted)' }}>
                        {[b.data?.suffix_1, b.data?.colour_1].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </td>
                    <td>
                      <div style={{ fontSize: '12.5px', fontWeight: 600 }}>
                        {b.priority.deliveryDate ? fmtDate(b.priority.deliveryDate) : 'Not set by SO'}
                      </div>
                      {b.priority.isUrgentMonth && (
                        <span
                          className={`${styles.badge} ${b.priority.tier === 'overdue' ? styles.badgeRed : styles.badgeAmber}`}
                          style={{ marginTop: '4px', fontSize: '10px', padding: '2px 6px' }}
                        >
                          {b.priority.label}
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={`${styles.badge} ${b.advance?.status === 'verified' ? styles.badgeGreen : styles.badgeAmber}`}>
                        {b.advance?.receipt_no ? `#${b.advance.receipt_no}` : b.advance ? `₹${Number(b.advance.amount).toLocaleString('en-IN')}` : 'Pending'}
                      </span>
                    </td>
                    <td>
                      <Link href={`/team-leader/${b.id}${asQueryQuestion}`} className={styles.actionBtn}>
                        {b.sub?.tl_details_verified_at ? 'Set Options & Sign →' : 'Call & Verify →'}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Dedicated Top Section 2: Stock Blocking Priority Queue (This Month Delivery First) */}
      {blockingQueue.length > 0 && !queryText && (
        <section className={styles.prioritySection} aria-label="Stock blocking priority queue">
          <div className={styles.priorityHead}>
            <div>
              <h2>
                2. Stock Blocking Priority Queue — This Month First ({blockingQueue.length})
              </h2>
              <p>
                Signed TL orders awaiting Stock Blocking VIN. Overdue and current-month deliveries are ranked first.
              </p>
            </div>
            {thisMonthBlockingCount > 0 && (
              <span className={`${styles.badge} ${styles.badgeRed}`} style={{ fontSize: '11.5px', padding: '4px 10px' }}>
                {thisMonthBlockingCount} Due This Month / Overdue
              </span>
            )}
          </div>

          <div className={styles.tableCard} style={{ borderRadius: 0 }}>
            <table className={styles.queueTable}>
              <thead>
                <tr>
                  <th>Sl. No.</th>
                  <th>Priority</th>
                  <th>Order ID &amp; Customer</th>
                  <th>Choice 1 &amp; 2nd Choice</th>
                  <th>Confirmed Delivery</th>
                  <th>Block Action</th>
                </tr>
              </thead>
              <tbody>
                {blockingQueue.slice(0, 8).map((b, idx) => {
                  const secondModel = b.sub?.tl_second_choice_model || b.data?.model_2;
                  const secondSuffix = b.sub?.tl_second_choice_suffix || b.data?.suffix_2;
                  const secondColour = b.sub?.tl_second_choice_colour || b.data?.colour_2;
                  const hasSecondChoice = Boolean(secondModel || secondSuffix || secondColour);

                  return (
                    <tr key={`block-${b.id}`} className={styles.clickableRow}>
                      <td className={styles.slCol}>{idx + 1}</td>
                      <td>
                        <span
                          className={`${styles.badge} ${
                            b.priority.tier === 'overdue'
                              ? styles.badgeRed
                              : b.priority.tier === 'this_month'
                              ? styles.badgeAmber
                              : styles.badgeGray
                          }`}
                        >
                          {b.priority.tier === 'overdue'
                            ? 'Overdue'
                            : b.priority.tier === 'this_month'
                            ? 'This Month'
                            : b.priority.tier === 'upcoming'
                            ? 'Upcoming'
                            : 'No Date'}
                        </span>
                      </td>
                      <td>
                        <Link href={`/team-leader/${b.id}${asQueryQuestion}`} className={styles.fileLink}>
                          {b.data?.booking_number || b.customer_id || b.id.slice(0, 8)}
                        </Link>
                        <div style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--ink)', marginTop: '2px' }}>
                          {b.data?.customer_name || 'Customer'}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
                          SO: {b.so_name || 'Sales Officer'}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                          <RegistrationTypePill type={b.data?.registration_type} compact showMissing />
                          {b.specialRequest && (
                            <SpecialRequestBadge active notes={b.sub?.tl_special_request_notes} compact />
                          )}
                        </div>
                      </td>
                      <td>
                        <strong style={{ fontSize: '13px' }}>
                          {b.data?.model || '—'} {b.data?.suffix_1 ? `· ${b.data.suffix_1}` : ''}
                        </strong>
                        <div style={{ fontSize: '11.5px', color: 'var(--muted)' }}>{b.data?.colour_1 || '—'}</div>
                        {hasSecondChoice && (
                          <div style={{ fontSize: '11px', color: '#4338ca', marginTop: '2px', fontWeight: 600 }}>
                            2nd: {[secondModel, secondSuffix, secondColour].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: '12.5px', fontWeight: 700, color: b.priority.isUrgentMonth ? '#b91c1c' : '#15803d' }}>
                        {b.priority.deliveryDate ? fmtDate(b.priority.deliveryDate) : '—'}
                      </td>
                      <td>
                        <Link
                          href={`/team-leader/${b.id}${asQueryQuestion}`}
                          className={styles.actionBtn}
                          style={{ background: b.blockTriggered ? '#1d4ed8' : b.priority.isUrgentMonth ? '#b91c1c' : '#15803d' }}
                        >
                          {b.blockTriggered ? 'Sync VIN ←' : 'Block Vehicle →'}
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Filter Bar for All Bookings */}
      <div className={styles.filterBar}>
        <div className={styles.tabs}>
          <Link
            href={`/team-leader?tab=all${asQuery}`}
            className={`${styles.tabItem} ${activeTab === 'all' ? styles.tabItemActive : ''}`}
          >
            All Bookings
            <span className={styles.tabBadge}>{totalCount}</span>
          </Link>
          <Link
            href={`/team-leader?tab=pending_check${asQuery}`}
            className={`${styles.tabItem} ${activeTab === 'pending_check' ? styles.tabItemActive : ''}`}
          >
            Pending TL Call
            <span className={styles.tabBadge}>{pendingCheckCount}</span>
          </Link>
          <Link
            href={`/team-leader?tab=blocking${asQuery}`}
            className={`${styles.tabItem} ${activeTab === 'blocking' ? styles.tabItemActive : ''}`}
          >
            Stock Blocking
            <span className={styles.tabBadge}>{blockingQueue.length}</span>
          </Link>
          <Link
            href={`/team-leader?tab=verified_sm${asQuery}`}
            className={`${styles.tabItem} ${activeTab === 'verified_sm' ? styles.tabItemActive : ''}`}
          >
            Approved &amp; VIN
            <span className={styles.tabBadge}>{blockUnlockedCount}</span>
          </Link>
          <Link
            href={`/team-leader?tab=drafts${asQuery}`}
            className={`${styles.tabItem} ${activeTab === 'drafts' ? styles.tabItemActive : ''}`}
          >
            Drafts / With Cashier
            <span className={styles.tabBadge}>{draftsCount}</span>
          </Link>
        </div>

        <QueueAutoSearch
          basePath="/team-leader"
          initialQuery={queryText}
          activeTab={activeTab}
          asParam={asParam}
          placeholder="Search Order ID, customer, model, PIN, SO..."
          ariaLabel="Search Team Leader queue"
          wrapClassName={styles.searchWrap}
          inputClassName={styles.searchInput}
          clearClassName={styles.searchClear}
        />
      </div>

      {/* All Bookings Table */}
      <div className={styles.tableCard} style={{ borderRadius: 0 }}>
        {filtered.length === 0 ? (
          <div className={styles.emptyState}>
            <Icon name="folder" />
            <p>No team booking files found matching this filter.</p>
          </div>
        ) : (
          <table className={styles.queueTable}>
            <thead>
              <tr>
                <th>Sl. No.</th>
                <th>Order ID &amp; Customer</th>
                <th>Choice 1 &amp; 2nd Choice</th>
                <th>Likely Delivery Date</th>
                <th>Special Req.</th>
                <th>Stage / Block Status</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((b, idx) => {
                const isTlReview = b.state === 'tl_review';
                const hasUnlockedBlock = Boolean(b.sub?.stock_block_unlocked_at || b.sub?.tl_approved_at);
                const secondModel = b.sub?.tl_second_choice_model || b.data?.model_2;
                const secondSuffix = b.sub?.tl_second_choice_suffix || b.data?.suffix_2;
                const secondColour = b.sub?.tl_second_choice_colour || b.data?.colour_2;
                const hasSecondChoice = Boolean(secondModel || secondSuffix || secondColour);
                const tlDate = b.sub?.tl_confirmed_delivery_date || '';
                const soDate = b.data?.likely_delivery_date || '';

                return (
                  <tr key={b.id} className={styles.clickableRow}>
                    <td className={styles.slCol}>{idx + 1}</td>
                    <td>
                      <Link href={`/team-leader/${b.id}${asQueryQuestion}`} className={styles.fileLink}>
                        {b.data?.booking_number || b.customer_id || b.id.slice(0, 8)}
                      </Link>
                      <div style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--ink)', marginTop: '2px' }}>
                        {b.data?.customer_name || 'Customer'}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '1px' }}>
                        SO: {b.so_name || 'Sales Officer'}
                      </div>
                    </td>

                    <td>
                      <div style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--ink)' }}>
                        {b.data?.model || '—'} {b.data?.suffix_1 ? `· ${b.data.suffix_1}` : ''}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
                        {b.data?.colour_1 || '—'}
                      </div>
                      {hasSecondChoice && (
                        <div style={{ fontSize: '11px', color: '#4338ca', marginTop: '3px', fontWeight: 600 }}>
                          2nd: {[secondModel || b.data?.model, secondSuffix, secondColour].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </td>

                    <td>
                      {tlDate ? (
                        <div>
                          <strong style={{ fontSize: '12.5px', color: '#15803d' }}>{fmtDate(tlDate)}</strong>
                          {soDate && soDate !== tlDate && (
                            <div style={{ fontSize: '11px', color: 'var(--muted)' }}>SO: {fmtDate(soDate)}</div>
                          )}
                        </div>
                      ) : soDate ? (
                        <div>
                          <span style={{ fontSize: '12.5px', color: 'var(--ink)', fontWeight: 550 }}>{fmtDate(soDate)}</span>
                          <div style={{ fontSize: '11px', color: 'var(--muted)' }}>SO estimate</div>
                        </div>
                      ) : (
                        <span style={{ fontSize: '12px', color: 'var(--muted)' }}>—</span>
                      )}
                      {b.priority.isUrgentMonth && (
                        <span
                          className={`${styles.badge} ${b.priority.tier === 'overdue' ? styles.badgeRed : styles.badgeAmber}`}
                          style={{ marginTop: '4px', fontSize: '10px', padding: '2px 6px' }}
                        >
                          {b.priority.label}
                        </span>
                      )}
                    </td>

                    <td>
                      {b.sub?.tl_special_request ? (
                        <div>
                          <SpecialRequestBadge active notes={b.sub.tl_special_request_notes} compact />
                          {b.sub.tl_special_request_notes && (
                            <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '3px', maxWidth: '170px' }}>
                              {b.sub.tl_special_request_notes}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span style={{ fontSize: '12px', color: 'var(--muted)' }}>No</span>
                      )}
                    </td>

                    <td>
                      <Link href={`/team-leader/${b.id}${asQueryQuestion}`} style={{ textDecoration: 'none' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                          {b.sub?.allocation_ref ? (
                            <div>
                              <span className={`${styles.badge} ${styles.badgeGreen}`}>VIN Blocked</span>
                              <div style={{ fontSize: '11px', fontFamily: 'monospace', color: '#166534', marginTop: '3px', fontWeight: 600 }}>
                                {b.sub.allocation_ref}
                              </div>
                            </div>
                          ) : b.sub?.tl_block_triggered_at ? (
                            <div>
                              <span className={`${styles.badge} ${styles.badgeBlue}`}>Blocking Triggered</span>
                              <div style={{ fontSize: '11px', fontFamily: 'monospace', color: '#1d4ed8', marginTop: '3px', fontWeight: 600 }}>
                                {b.sub.tl_block_trigger_ref || 'In Stock Blocking'}
                              </div>
                            </div>
                          ) : hasUnlockedBlock ? (
                            <span className={`${styles.badge} ${styles.badgeGreen}`}>Verified by TL · Order Complete</span>
                          ) : isTlReview ? (
                            <span className={`${styles.badge} ${b.sub?.tl_details_verified_at ? styles.badgeBlue : styles.badgeAmber}`}>
                              {b.sub?.tl_details_verified_at ? 'Details Verified · Unlock Block' : 'Pending TL Call'}
                            </span>
                          ) : (
                            <span className={`${styles.badge} ${styles.badgeGray}`}>
                              {b.state === 'draft' ? 'SO Draft' : b.state === 'cashier_review' ? 'With Cashier' : b.state.toUpperCase()}
                            </span>
                          )}
                          {b.sub?.registration_sent_to_tl_at && !b.sub?.registration_sent_to_sm_at && (
                            <span className={`${styles.badge} ${b.sub?.registration_tl_verified_at ? styles.badgeGreen : styles.badgeAmber}`} style={{ fontSize: '10px', padding: '2px 7px' }}>
                              {b.sub?.registration_tl_verified_at ? 'Reg Verified · Send to SM' : 'Reg Verify Needed'}
                            </span>
                          )}
                          {b.sub?.registration_sent_to_sm_at && (
                            <span className={`${styles.badge} ${styles.badgeGreen}`} style={{ fontSize: '10px', padding: '2px 7px' }}>
                              Reg Sent to SM
                            </span>
                          )}
                        </div>
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
