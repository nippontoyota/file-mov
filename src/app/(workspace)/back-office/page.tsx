import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { Icon } from '@/components/workspace/icon';
import { QueueAutoSearch } from '@/components/workspace/queue-auto-search';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { bookingData } from '@/modules/bookings/fields';
import { cachedQuery, CACHE_TAGS } from '@/lib/cache-tags';
import styles from './back-office.module.css';

export const metadata: Metadata = { title: 'BO' };

interface SearchParams {
  tab?: string;
  q?: string;
  as?: string;
}

export default async function BackOfficePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const asParam = params.as || '';
  const session = await requireStaff(asParam || 'bo');
  const boMembership = session.memberships.find(m => ['BO', 'SM', 'Admin'].includes(m.role));
  if (!boMembership) redirect('/workspace');

  const branchId = boMembership.branch_id;
  const branchName = boMembership.branches?.name || 'Showroom';
  const activeTab = params.tab || 'all';
  const queryText = (params.q || '').trim().toLowerCase();

  const bookingsData = await cachedQuery(
    ['back-office-queue', branchId, session.user.id, boMembership.role],
    [CACHE_TAGS.queues.backOffice],
    30,
    async () => {
      const { data, error } = await session.client
        .from('bookings')
        .select(`
          id,
          customer_id,
          state,
          revision,
          updated_at,
          so_name,
          data,
          bo_preparations (
            bo_stage1_finalised_at,
            pdi_dispatched_at,
            pdi_status,
            pdi_inspector_name,
            pdi_notes,
            pdi_completed_at,
            form20_signed,
            insurance_dispatched_at,
            insurance_completed_at,
            accounts_dispatched_at,
            accounts_completed_at,
            accessories_dispatched_at,
            accessories_completed_at
          ),
          sales_submissions (
            allocation_ref,
            allocated_at,
            tl_special_request,
            tl_special_request_notes
          ),
          insurance_policies (
            insurance_channel,
            external_reason,
            policy_number
          ),
          booking_documents (
            id,
            kind,
            status
          )
        `)
        .eq('branch_id', branchId)
        .is('deleted_at', null)
        .in('state', ['bo_review', 'allocated'])
        .order('updated_at', { ascending: false });
      if (error) throw new Error('Back Office queue unavailable');
      return data || [];
    },
  );

  const allBookings = (bookingsData || []).map(b => {
    const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
    const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
    const docs = Array.isArray(b.booking_documents) ? b.booking_documents : [];
    const form20Signed = Boolean(
      prep?.form20_signed || docs.some(d => d.kind === 'form20' && d.status === 'ready')
    );
    const data = bookingData(b.data);
    return {
      ...b,
      prep,
      sub,
      form20Signed,
      data,
    };
  });

  const totalFiles = allBookings.length;
  const pdiPendingCount = allBookings.filter(
    b => !b.prep?.pdi_status || b.prep.pdi_status === 'pending' || b.prep.pdi_status === 'rework' || b.prep.pdi_status === 'failed'
  ).length;
  const form20PendingCount = allBookings.filter(b => !b.form20Signed).length;
  const readyDispatchCount = allBookings.filter(
    b =>
      b.prep?.pdi_status === 'passed' &&
      b.form20Signed &&
      (!b.prep?.insurance_dispatched_at || !b.prep?.accounts_dispatched_at || !b.prep?.accessories_dispatched_at)
  ).length;
  const fullyDispatchedCount = allBookings.filter(
    b => b.prep?.insurance_dispatched_at && b.prep?.accounts_dispatched_at && b.prep?.accessories_dispatched_at
  ).length;

  let filtered = allBookings;
  if (activeTab === 'pdi_pending') {
    filtered = filtered.filter(
      b => !b.prep?.pdi_status || b.prep.pdi_status === 'pending' || b.prep.pdi_status === 'rework' || b.prep.pdi_status === 'failed'
    );
  } else if (activeTab === 'form20_pending' || activeTab === 'vahan_pending') {
    filtered = filtered.filter(b => !b.form20Signed);
  } else if (activeTab === 'ready_dispatch') {
    filtered = filtered.filter(
      b =>
        b.prep?.pdi_status === 'passed' &&
        b.form20Signed &&
        (!b.prep?.insurance_dispatched_at || !b.prep?.accounts_dispatched_at || !b.prep?.accessories_dispatched_at)
    );
  } else if (activeTab === 'dispatched') {
    filtered = filtered.filter(
      b => b.prep?.insurance_dispatched_at && b.prep?.accounts_dispatched_at && b.prep?.accessories_dispatched_at
    );
  }

  if (queryText) {
    filtered = filtered.filter(b =>
      (b.customer_id && b.customer_id.toLowerCase().includes(queryText)) ||
      (b.data.customer_name && b.data.customer_name.toLowerCase().includes(queryText)) ||
      (b.sub?.allocation_ref && b.sub.allocation_ref.toLowerCase().includes(queryText)) ||
      (b.data.model && b.data.model.toLowerCase().includes(queryText)) ||
      (b.so_name && b.so_name.toLowerCase().includes(queryText))
    );
  }

  const buildTabHref = (tabKey?: string) => {
    const qs = new URLSearchParams();
    if (tabKey && tabKey !== 'all') qs.set('tab', tabKey);
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (asParam) qs.set('as', asParam);
    const str = qs.toString();
    return str ? `/back-office?${str}` : '/back-office';
  };

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div>
          <h1>Back Office</h1>
          <p className={styles.branchMeta}>{branchName}</p>
        </div>
      </div>

      <div className={styles.toolbarRow}>
        <div className={styles.filterBar}>
          <Link
            href={buildTabHref('all')}
            className={`${styles.filterTab} ${activeTab === 'all' ? styles.filterTabActive : ''}`}
          >
            All <span className={styles.tabBadge}>{totalFiles}</span>
          </Link>
          <Link
            href={buildTabHref('pdi_pending')}
            className={`${styles.filterTab} ${activeTab === 'pdi_pending' ? styles.filterTabActive : ''}`}
          >
            PDI Pending <span className={styles.tabBadge}>{pdiPendingCount}</span>
          </Link>
          <Link
            href={buildTabHref('form20_pending')}
            className={`${styles.filterTab} ${(activeTab === 'form20_pending' || activeTab === 'vahan_pending') ? styles.filterTabActive : ''}`}
          >
            Form 20 Pending <span className={styles.tabBadge}>{form20PendingCount}</span>
          </Link>
          <Link
            href={buildTabHref('ready_dispatch')}
            className={`${styles.filterTab} ${activeTab === 'ready_dispatch' ? styles.filterTabActive : ''}`}
          >
            Ready <span className={styles.tabBadge}>{readyDispatchCount}</span>
          </Link>
          <Link
            href={buildTabHref('dispatched')}
            className={`${styles.filterTab} ${activeTab === 'dispatched' ? styles.filterTabActive : ''}`}
          >
            Dispatched <span className={styles.tabBadge}>{fullyDispatchedCount}</span>
          </Link>
        </div>

        <QueueAutoSearch
          basePath="/back-office"
          initialQuery={params.q || ''}
          activeTab={activeTab}
          asParam={asParam}
          ariaLabel="Search Back Office queue"
          placeholder="Search customer, VIN, model..."
          wrapClassName={styles.searchWrap}
          inputClassName={styles.searchInput}
          clearClassName={styles.clearBtn}
        />
      </div>

      <div className={styles.list}>
        <div className={styles.listHeader}>
          <span>Sl. No.</span>
          <span>Customer</span>
          <span>Vehicle &amp; VIN</span>
          <span>PDI</span>
          <span>Form 20</span>
          <span>Departments</span>
        </div>

        {filtered.length === 0 ? (
          <div className={styles.empty}>
            <Icon name="folder" style={{ width: '28px', height: '28px', opacity: 0.45 }} />
            <h3>No booking files</h3>
            <p>{queryText ? 'No files match your search.' : 'Allocated files appear here for Back Office.'}</p>
          </div>
        ) : (
          filtered.map((b, index) => {
            const pdiStatus = b.prep?.pdi_status || 'pending';
            const openHref = `/back-office/${b.id}${asParam ? `?as=${encodeURIComponent(asParam)}` : ''}`;

            return (
              <Link key={b.id} href={openHref} className={styles.row}>
                <span className={styles.slCol}>{index + 1}</span>

                <div className={styles.customerCol}>
                  <strong>{b.data.customer_name || 'Customer'}</strong>
                  <small>Order {b.data.booking_number || '—'} · {b.so_name}</small>
                  {b.sub?.tl_special_request && (
                    <div style={{ marginTop: '4px' }}>
                      <SpecialRequestBadge active notes={b.sub.tl_special_request_notes} compact />
                    </div>
                  )}
                </div>

                <div className={styles.vehicleCol}>
                  <strong>
                    {b.data.model || 'Toyota Vehicle'}
                    {b.data.suffix_1 ? ` (${b.data.suffix_1})` : ''}
                    {b.data.colour_1 ? ` · ${b.data.colour_1}` : ''}
                  </strong>
                  <div className={styles.vehicleMeta}>
                    {b.sub?.allocation_ref ? (
                      <span className={styles.vinCode}>{b.sub.allocation_ref}</span>
                    ) : (
                      <span className={styles.vinPending}>VIN pending</span>
                    )}
                  </div>
                </div>

                <div>
                  {pdiStatus === 'passed' ? (
                    <span className={`${styles.statusIndicator} ${styles.statusPassedText}`}>
                      <span className={`${styles.statusDot} ${styles.dotPassed}`} aria-hidden="true" />
                      Passed
                    </span>
                  ) : pdiStatus === 'rework' ? (
                    <span className={`${styles.statusIndicator} ${styles.statusReworkText}`}>
                      <span className={`${styles.statusDot} ${styles.dotRework}`} aria-hidden="true" />
                      Rework
                    </span>
                  ) : pdiStatus === 'failed' ? (
                    <span className={`${styles.statusIndicator} ${styles.statusReworkText}`}>
                      <span className={`${styles.statusDot} ${styles.dotRework}`} aria-hidden="true" />
                      Failed
                    </span>
                  ) : (
                    <span className={`${styles.statusIndicator} ${styles.statusPendingText}`}>
                      <span className={`${styles.statusDot} ${styles.dotPending}`} aria-hidden="true" />
                      Pending
                    </span>
                  )}
                </div>

                <div>
                  {b.form20Signed ? (
                    <span className={`${styles.statusIndicator} ${styles.statusPassedText}`}>
                      <span className={`${styles.statusDot} ${styles.dotPassed}`} aria-hidden="true" />
                      Signed
                    </span>
                  ) : (
                    <span className={`${styles.statusIndicator} ${styles.statusPendingText}`}>
                      <span className={`${styles.statusDot} ${styles.dotPending}`} aria-hidden="true" />
                      Pending
                    </span>
                  )}
                </div>

                <div className={styles.deptChips}>
                  <span
                    className={`${styles.deptChip} ${
                      b.prep?.bo_stage1_finalised_at ? styles.deptChipDone : styles.deptChipWaiting
                    }`}
                  >
                    {b.prep?.bo_stage1_finalised_at ? 'Stage 1 · Finalised' : 'Stage 1 · Pending'}
                  </span>
                  <span
                    className={`${styles.deptChip} ${
                      b.prep?.pdi_status === 'passed'
                        ? styles.deptChipDone
                        : b.prep?.pdi_dispatched_at
                        ? styles.deptChipWaiting
                        : styles.deptChipIdle
                    }`}
                  >
                    PDI{b.prep?.pdi_status === 'passed' ? ' · Passed' : b.prep?.pdi_dispatched_at ? ' · Waiting' : ''}
                  </span>
                  <span
                    className={`${styles.deptChip} ${
                      b.prep?.insurance_completed_at
                        ? styles.deptChipDone
                        : b.prep?.insurance_dispatched_at
                        ? styles.deptChipWaiting
                        : styles.deptChipIdle
                    }`}
                  >
                    Insurance
                    {b.prep?.insurance_completed_at
                      ? ((Array.isArray(b.insurance_policies) ? b.insurance_policies[0] : b.insurance_policies)
                          ?.insurance_channel === 'external'
                          ? ' · External'
                          : ' · Issued')
                      : b.prep?.insurance_dispatched_at
                      ? ' · Waiting'
                      : ''}
                  </span>
                  <span
                    className={`${styles.deptChip} ${
                      b.prep?.accounts_completed_at
                        ? styles.deptChipDone
                        : b.prep?.accounts_dispatched_at
                        ? styles.deptChipWaiting
                        : styles.deptChipIdle
                    }`}
                  >
                    Accounts{b.prep?.accounts_completed_at ? ' · Cleared' : b.prep?.accounts_dispatched_at ? ' · Waiting' : ''}
                  </span>
                  <span
                    className={`${styles.deptChip} ${
                      b.prep?.accessories_completed_at
                        ? styles.deptChipDone
                        : b.prep?.accessories_dispatched_at
                        ? styles.deptChipWaiting
                        : styles.deptChipIdle
                    }`}
                  >
                    Accessories{b.prep?.accessories_completed_at ? ' · Done' : b.prep?.accessories_dispatched_at ? ' · Waiting' : ''}
                  </span>
                </div>
              </Link>
            );
          })
        )}
      </div>
    </div>
  );
}
