import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { bookingData } from '@/modules/bookings/fields';
import { Icon } from '@/components/workspace/icon';
import { QueueAutoSearch } from '@/components/workspace/queue-auto-search';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { cachedQuery, CACHE_TAGS } from '@/lib/cache-tags';
import type { RegistrationStage1Data } from '@/modules/bookings/registration';
import {
  formatShortDeliveryDate,
  groupByDeliverySchedule,
  normalizeDeliveryYmd,
} from '@/modules/bookings/delivery-schedule';
import styles from '../back-office/back-office.module.css';

export const metadata: Metadata = { title: 'PDI' };

interface SearchParams {
  tab?: string;
  q?: string;
  as?: string;
}

const GRID_TEMPLATE = '64px minmax(190px, 1.3fr) minmax(190px, 1.2fr) minmax(160px, 1fr) 130px 140px';

export default async function PdiQueuePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const asParam = params.as || '';
  const session = await requireStaff(asParam || 'pdi');
  const pdiMembership = session.memberships.find(m => ['PDI', 'BO', 'Admin'].includes(m.role));
  if (!pdiMembership) redirect('/workspace');

  const branchId = pdiMembership.branch_id;
  const activeTab = params.tab || 'all';
  const queryText = (params.q || '').trim().toLowerCase();

  const bookingsData = await cachedQuery(
    ['pdi-queue', branchId, session.user.id, pdiMembership.role],
    [CACHE_TAGS.queues.pdi, CACHE_TAGS.queues.backOffice],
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
          bo_preparations!inner (
            bo_stage1_finalised_at,
            pdi_dispatched_at,
            pdi_status,
            pdi_inspector_name,
            pdi_sent_to_accounts_at
          ),
          sales_submissions (
            allocation_ref,
            engine_no,
            tl_confirmed_delivery_date,
            tl_special_request,
            tl_special_request_notes,
            registration_stage1_data
          )
        `)
        .eq('branch_id', branchId)
        .is('deleted_at', null)
        .not('bo_preparations.pdi_dispatched_at', 'is', null)
        .in('state', ['bo_review', 'allocated', 'delivered', 'archived'])
        .order('updated_at', { ascending: false });
      if (error) throw new Error('PDI queue unavailable');
      return data || [];
    },
  );

  const allDispatched = (bookingsData || []).map(b => {
    const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
    const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
    const data = bookingData(b.data);
    const s1 = (sub?.registration_stage1_data || null) as Partial<RegistrationStage1Data> | null;
    return {
      ...b,
      prep,
      sub,
      data,
      s1,
    };
  });

  const pendingCount = allDispatched.filter(b => !b.prep?.pdi_status || b.prep.pdi_status === 'pending').length;
  const reworkCount = allDispatched.filter(b => b.prep?.pdi_status === 'rework' || b.prep?.pdi_status === 'failed').length;
  const passedCount = allDispatched.filter(b => b.prep?.pdi_status === 'passed' && !b.prep?.pdi_sent_to_accounts_at).length;
  const sentCount = allDispatched.filter(b => Boolean(b.prep?.pdi_sent_to_accounts_at)).length;

  const tabFiltered = allDispatched.filter(b => {
    if (activeTab === 'pending') return !b.prep?.pdi_status || b.prep.pdi_status === 'pending';
    if (activeTab === 'rework') return b.prep?.pdi_status === 'rework' || b.prep?.pdi_status === 'failed';
    if (activeTab === 'passed') return b.prep?.pdi_status === 'passed' && !b.prep?.pdi_sent_to_accounts_at;
    if (activeTab === 'sent') return Boolean(b.prep?.pdi_sent_to_accounts_at);
    return true;
  });

  const filtered = tabFiltered.filter(b => {
    if (!queryText) return true;
    const customer = (b.s1?.customer_name || b.data.customer_name || '').toLowerCase();
    const order = (b.data.booking_number || '').toLowerCase();
    const vin = (b.sub?.allocation_ref || '').toLowerCase();
    const model = (b.s1?.model || b.data.model || '').toLowerCase();
    return customer.includes(queryText) || order.includes(queryText) || vin.includes(queryText) || model.includes(queryText);
  });

  const buildTabHref = (tabKey?: string) => {
    const qs = new URLSearchParams();
    if (tabKey && tabKey !== 'all') qs.set('tab', tabKey);
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (asParam) qs.set('as', asParam);
    const str = qs.toString();
    return str ? `/pdi?${str}` : '/pdi';
  };
  const asHref = asParam ? `?as=${encodeURIComponent(asParam)}` : '';

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div>
          <h1>PDI Inspection</h1>
        </div>
      </div>

      <div className={styles.toolbarRow}>
        <div className={styles.filterBar}>
          <Link href={buildTabHref('all')} className={`${styles.filterTab} ${activeTab === 'all' ? styles.filterTabActive : ''}`}>
            All <span className={styles.tabBadge}>{allDispatched.length}</span>
          </Link>
          <Link href={buildTabHref('pending')} className={`${styles.filterTab} ${activeTab === 'pending' ? styles.filterTabActive : ''}`}>
            Pending <span className={styles.tabBadge}>{pendingCount}</span>
          </Link>
          <Link href={buildTabHref('rework')} className={`${styles.filterTab} ${activeTab === 'rework' ? styles.filterTabActive : ''}`}>
            Rework / Failed <span className={styles.tabBadge}>{reworkCount}</span>
          </Link>
          <Link href={buildTabHref('passed')} className={`${styles.filterTab} ${activeTab === 'passed' ? styles.filterTabActive : ''}`}>
            Passed (Ready) <span className={styles.tabBadge}>{passedCount}</span>
          </Link>
          <Link href={buildTabHref('sent')} className={`${styles.filterTab} ${activeTab === 'sent' ? styles.filterTabActive : ''}`}>
            Sent to Accounts <span className={styles.tabBadge}>{sentCount}</span>
          </Link>
        </div>

        <QueueAutoSearch
          basePath="/pdi"
          placeholder="Search customer, Order ID, VIN, model..."
          initialQuery={params.q || ''}
          activeTab={activeTab}
          asParam={asParam}
          ariaLabel="Search PDI queue"
          wrapClassName={styles.searchWrap}
          inputClassName={styles.searchInput}
          clearClassName={styles.clearBtn}
        />
      </div>

      {(() => {
        const grouped = groupByDeliverySchedule(filtered, b =>
          normalizeDeliveryYmd(
            b.s1?.delivery_date,
            b.sub?.tl_confirmed_delivery_date,
            b.data.likely_delivery_date,
          ),
        );

        const renderRows = (rows: typeof filtered, emptyText: string) =>
          rows.length === 0 ? (
            <div className={styles.scheduleEmpty}>{emptyText}</div>
          ) : (
            <div className={styles.list}>
              <div className={styles.listHeader} style={{ gridTemplateColumns: GRID_TEMPLATE }}>
                <span style={{ textAlign: 'center' }}>Sl. No.</span>
                <span>Customer</span>
                <span>Vehicle &amp; Colour</span>
                <span>VIN &amp; Engine</span>
                <span>Delivery Date</span>
                <span>PDI Status</span>
              </div>
              {rows.map((b, idx) => {
                const pdiStatus = b.prep?.pdi_status || 'pending';
                const sentAccounts = Boolean(b.prep?.pdi_sent_to_accounts_at);
                const delYmd = normalizeDeliveryYmd(
                  b.s1?.delivery_date,
                  b.sub?.tl_confirmed_delivery_date,
                  b.data.likely_delivery_date,
                );
                return (
                  <Link
                    key={b.id}
                    href={`/pdi/${b.id}${asHref}`}
                    className={styles.row}
                    style={{ gridTemplateColumns: GRID_TEMPLATE }}
                  >
                    <span className={styles.slCol}>{idx + 1}</span>
                    <div className={styles.customerCol}>
                      <strong>{b.s1?.customer_name || b.data.customer_name || 'Customer'}</strong>
                      <small>Order {b.data.booking_number || b.id.slice(0, 8)}</small>
                      {b.sub?.tl_special_request && (
                        <div style={{ marginTop: 4 }}>
                          <SpecialRequestBadge active notes={b.sub.tl_special_request_notes} compact />
                        </div>
                      )}
                    </div>
                    <div className={styles.vehicleCol}>
                      <strong>
                        {b.s1?.model || b.data.model || '—'}
                        {(b.s1?.suffix || b.data.suffix_1) ? ` (${b.s1?.suffix || b.data.suffix_1})` : ''}
                      </strong>
                      <small style={{ color: '#475569' }}>{b.s1?.colour || b.data.colour_1 || '—'}</small>
                    </div>
                    <div className={styles.vehicleCol}>
                      <span className={styles.vinCode} style={{ display: 'block' }}>{b.sub?.allocation_ref || '—'}</span>
                      <small style={{ color: '#475569', display: 'block', marginTop: 2 }}>{b.sub?.engine_no || '—'}</small>
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#0f172a' }}>
                      {delYmd ? formatShortDeliveryDate(delYmd) : '—'}
                    </div>
                    <div>
                      <span
                        className={`${styles.statusIndicator} ${
                          sentAccounts || pdiStatus === 'passed'
                            ? styles.statusPassedText
                            : pdiStatus === 'rework' || pdiStatus === 'failed'
                            ? styles.statusReworkText
                            : styles.statusPendingText
                        }`}
                      >
                        <span
                          className={`${styles.statusDot} ${
                            sentAccounts || pdiStatus === 'passed'
                              ? styles.dotPassed
                              : pdiStatus === 'rework' || pdiStatus === 'failed'
                              ? styles.dotRework
                              : styles.dotPending
                          }`}
                          aria-hidden="true"
                        />
                        {sentAccounts
                          ? 'Sent to Accounts ✓'
                          : pdiStatus === 'passed'
                          ? 'Passed'
                          : pdiStatus === 'rework'
                          ? 'Rework'
                          : pdiStatus === 'failed'
                          ? 'Failed'
                          : 'Pending'}
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          );

        return filtered.length === 0 ? (
          <div className={styles.list}>
            <div className={styles.empty}>
              <Icon name="car" style={{ width: '28px', height: '28px', opacity: 0.45 }} />
              <h3>No vehicles in PDI queue</h3>
              <p>Vehicles appear here once Back Office finalises Stage 1 and dispatches them to PDI.</p>
            </div>
          </div>
        ) : (
          <div className={styles.scheduleStack}>
            <section className={styles.scheduleSection}>
              <div className={styles.scheduleHeader}>
                <div className={styles.scheduleTitleGroup}>
                  <h2 className={styles.scheduleTitle}>Tomorrow&apos;s Delivery</h2>
                  <span className={`${styles.scheduleWindowPill} ${styles.scheduleWindowTomorrow}`}>
                    {formatShortDeliveryDate(grouped.tomorrowYmd)}
                  </span>
                </div>
                <span className={styles.scheduleCount}>{grouped.tomorrow.length} vehicle(s)</span>
              </div>
              {renderRows(grouped.tomorrow, 'No PDI vehicles scheduled for tomorrow.')}
            </section>

            <section className={styles.scheduleSection}>
              <div className={styles.scheduleHeader}>
                <div className={styles.scheduleTitleGroup}>
                  <h2 className={styles.scheduleTitle}>Next Week&apos;s Delivery</h2>
                  <span className={`${styles.scheduleWindowPill} ${styles.scheduleWindowWeek}`}>
                    {formatShortDeliveryDate(grouped.weekStartYmd)} – {formatShortDeliveryDate(grouped.weekEndYmd)}
                  </span>
                </div>
                <span className={styles.scheduleCount}>{grouped.nextWeek.length} vehicle(s)</span>
              </div>
              {renderRows(grouped.nextWeek, 'No PDI vehicles scheduled for the next 7 days.')}
            </section>

            {grouped.other.length > 0 && (
              <section className={styles.scheduleSection}>
                <div className={styles.scheduleHeader}>
                  <div className={styles.scheduleTitleGroup}>
                    <h2 className={styles.scheduleTitle}>Today, Overdue &amp; Other Scheduled</h2>
                    <span className={styles.scheduleWindowPill}>Other Dates</span>
                  </div>
                  <span className={styles.scheduleCount}>{grouped.other.length} vehicle(s)</span>
                </div>
                {renderRows(grouped.other, '')}
              </section>
            )}
          </div>
        );
      })()}
    </div>
  );
}
