import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { WorkspaceShell } from '@/components/workspace/shell';
import { Icon } from '@/components/workspace/icon';
import { bookingData } from '@/modules/bookings/fields';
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
  const activeTab = params.tab || 'awaiting_allocation';
  const queryText = (params.q || '').trim().toLowerCase();
  const asQuery = asParam ? `&as=${asParam}` : '';
  const asQueryQuestion = asParam ? `?as=${asParam}` : '';

  // Query branch bookings that are relevant to Sales Manager
  const { data: bookingsData, error } = await session.client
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
        received_at
      ),
      booking_payments(
        amount,
        status,
        receipt_no,
        payment_type
      )
    `)
    .eq('branch_id', branchId)
    .is('deleted_at', null)
    .order('updated_at', { ascending: false });

  if (error) throw new Error('Sales Manager queue unavailable');

  const allBookings = (bookingsData || []).map(b => {
    const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
    const payments = Array.isArray(b.booking_payments) ? b.booking_payments : [];
    const advance = payments.find(p => p.payment_type === 'booking_advance');
    const data = bookingData(b.data);
    return {
      ...b,
      sub,
      advance,
      data,
    };
  });

  const awaitingAllocationCount = allBookings.filter(b => b.state === 'sm_review').length;
  const allocatedCount = allBookings.filter(b => b.state === 'allocated' || Boolean(b.sub?.allocation_ref)).length;
  const totalFiles = allBookings.length;

  let filtered = allBookings;
  if (activeTab === 'awaiting_allocation') {
    filtered = filtered.filter(b => b.state === 'sm_review');
  } else if (activeTab === 'allocated') {
    filtered = filtered.filter(b => b.state === 'allocated' || Boolean(b.sub?.allocation_ref));
  }

  if (queryText) {
    filtered = filtered.filter(b => {
      const matchName = (b.data?.customer_name || '').toLowerCase().includes(queryText);
      const matchBooking = (b.data?.booking_number || '').toLowerCase().includes(queryText);
      const matchCustomer = (b.customer_id || '').toLowerCase().includes(queryText);
      const matchChassis = (b.sub?.allocation_ref || '').toLowerCase().includes(queryText);
      const matchModel = (b.data?.model || '').toLowerCase().includes(queryText);
      return matchName || matchBooking || matchCustomer || matchChassis || matchModel;
    });
  }

  return (
    <WorkspaceShell {...session} page="sales-manager">
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1>Sales Manager Desk</h1>
          </div>
        </div>

        {/* Metrics Grid */}
        <div className={styles.metricsGrid}>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Awaiting Allocation</span>
            <span className={styles.metricValue} style={{ color: awaitingAllocationCount > 0 ? '#b06000' : 'var(--ink)' }}>
              {awaitingAllocationCount}
            </span>
            <span className={styles.metricSub}>TL-verified files waiting for VIN</span>
          </div>

          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Vehicle Allocated</span>
            <span className={styles.metricValue} style={{ color: '#137333' }}>
              {allocatedCount}
            </span>
            <span className={styles.metricSub}>Chassis assigned to customer</span>
          </div>

          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Total Branch Files</span>
            <span className={styles.metricValue}>{totalFiles}</span>
            <span className={styles.metricSub}>All active customer bookings</span>
          </div>
        </div>

        {/* Filter bar */}
        <div className={styles.filterBar}>
          <div className={styles.tabs}>
            <Link
              href={`/sales-manager?tab=awaiting_allocation${asQuery}`}
              className={`${styles.tabItem} ${activeTab === 'awaiting_allocation' ? styles.tabItemActive : ''}`}
            >
              Awaiting Allocation
              <span className={styles.tabBadge}>{awaitingAllocationCount}</span>
            </Link>
            <Link
              href={`/sales-manager?tab=allocated${asQuery}`}
              className={`${styles.tabItem} ${activeTab === 'allocated' ? styles.tabItemActive : ''}`}
            >
              Vehicle Allocated
              <span className={styles.tabBadge}>{allocatedCount}</span>
            </Link>
            <Link
              href={`/sales-manager?tab=all${asQuery}`}
              className={`${styles.tabItem} ${activeTab === 'all' ? styles.tabItemActive : ''}`}
            >
              All Files
              <span className={styles.tabBadge}>{totalFiles}</span>
            </Link>
          </div>

          <form method="GET" action="/sales-manager" className={styles.searchForm}>
            <input type="hidden" name="tab" value={activeTab} />
            {asParam && <input type="hidden" name="as" value={asParam} />}
            <input
              type="search"
              name="q"
              placeholder="Search customer, booking, model, chassis..."
              defaultValue={queryText}
              className={styles.searchInput}
            />
          </form>
        </div>

        {/* Files Table */}
        <div className={styles.tableCard}>
          {filtered.length === 0 ? (
            <div className={styles.emptyState}>
              <Icon name="car" />
              <p>No customer booking files found matching this filter.</p>
            </div>
          ) : (
            <table className={styles.queueTable}>
              <thead>
                <tr>
                  <th>Booking & Customer</th>
                  <th>Vehicle Requested</th>
                  <th>Sales Team & SO</th>
                  <th>Advance Payment</th>
                  <th>Allocation / Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(b => {
                  const isAwaitingAllocation = b.state === 'sm_review';
                  const isAllocated = b.state === 'allocated' || Boolean(b.sub?.allocation_ref);

                  return (
                    <tr key={b.id}>
                      <td>
                        <Link href={`/sales-manager/${b.id}${asQueryQuestion}`} className={styles.fileLink}>
                          {b.data?.booking_number || b.customer_id}
                        </Link>
                        <div style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '2px' }}>
                          {b.data?.customer_name || 'Customer'}
                        </div>
                      </td>

                      <td>
                        <div style={{ fontWeight: 650, fontSize: '13px' }}>
                          {b.data?.model || 'Model not entered'}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                          {[b.data?.suffix_1, b.data?.colour_1].filter(Boolean).join(' · ') || 'Standard spec'}
                        </div>
                      </td>

                      <td>
                        <div style={{ fontSize: '13px' }}>{b.so_name || 'Sales Officer'}</div>
                        <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                          {(b.teams as { name?: string } | null)?.name || 'Branch Team'}
                        </div>
                      </td>

                      <td>
                        {b.advance ? (
                          <div>
                            <span className={`${styles.badge} ${b.advance.status === 'verified' ? styles.badgeGreen : styles.badgeAmber}`}>
                              {b.advance.status === 'verified' ? 'Cashier Verified' : 'Pending Verification'}
                            </span>
                            <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                              ₹{Number(b.advance.amount || 0).toLocaleString('en-IN')}
                            </div>
                          </div>
                        ) : (
                          <span className={`${styles.badge} styles.badgeGray`}>
                            No Advance
                          </span>
                        )}
                      </td>

                      <td>
                        {isAllocated ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <img src="/images/verified.png" alt="Verified" style={{ width: '26px', height: '26px', objectFit: 'contain' }} />
                            <div>
                              <span className={`${styles.badge} ${styles.badgeGreen}`}>
                                Signed & Allocated
                              </span>
                              <div style={{ fontSize: '11px', fontFamily: 'monospace', color: '#1e40af', marginTop: '2px', fontWeight: 600 }}>
                                {b.sub?.allocation_ref}
                              </div>
                            </div>
                          </div>
                        ) : isAwaitingAllocation ? (
                          <span className={`${styles.badge} ${styles.badgeAmber}`}>
                            Ready for Allocation
                          </span>
                        ) : (
                          <span className={`${styles.badge} ${styles.badgeGray}`}>
                            {b.state === 'tl_review' ? 'With TL' : b.state === 'draft' ? 'Draft' : b.state}
                          </span>
                        )}
                      </td>

                      <td>
                        {isAwaitingAllocation ? (
                          <Link href={`/sales-manager/${b.id}${asQueryQuestion}`} className={styles.actionBtn}>
                            Sign & Allocate →
                          </Link>
                        ) : (
                          <Link href={`/sales-manager/${b.id}${asQueryQuestion}`} className={styles.secondaryActionBtn}>
                            Review File →
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </WorkspaceShell>
  );
}
