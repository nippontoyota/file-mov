import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { Icon } from '@/components/workspace/icon';
import { QueueAutoSearch } from '@/components/workspace/queue-auto-search';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { bookingData } from '@/modules/bookings/fields';
import { cachedQuery, CACHE_TAGS } from '@/lib/cache-tags';
import type { RegistrationStage1Data } from '@/modules/bookings/registration';
import {
  formatShortDeliveryDate,
  groupByDeliverySchedule,
  normalizeDeliveryYmd,
} from '@/modules/bookings/delivery-schedule';
import styles from '../back-office/back-office.module.css';

export const metadata: Metadata = { title: 'Accessories' };

interface SearchParams {
  tab?: string;
  q?: string;
  as?: string;
}


export default async function AccessoriesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const asParam = params.as || '';
  const session = await requireStaff(asParam || 'accessories');
  const accessoriesMembership = session.memberships.find(m =>
    ['Accessories', 'BO', 'SO', 'TL', 'SM', 'Accounts', 'Cashier', 'Admin'].includes(m.role),
  );
  if (!accessoriesMembership) redirect('/workspace');

  const branchId = accessoriesMembership.branch_id;
  const activeTab = params.tab || 'all';
  const queryText = (params.q || '').trim().toLowerCase();

  const bookingsData = await cachedQuery(
    ['accessories-queue', branchId, session.user.id, accessoriesMembership.role],
    [CACHE_TAGS.queues.accessories, CACHE_TAGS.queues.backOffice],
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
            accessories_dispatched_at,
            accessories_completed_at,
            accessories_sent_to_accounts_at
          ),
          sales_submissions (
            allocation_ref,
            engine_no,
            allocated_at,
            tl_confirmed_delivery_date,
            tl_special_request,
            tl_special_request_notes,
            registration_stage1_data
          ),
          accessories_records (
            id,
            items,
            stock_status,
            bill_number,
            bill_date,
            parts_amount,
            labour_amount,
            total_bill_amount,
            cost_amount,
            profit_loss_amount,
            margin_percentage,
            margin_signed,
            payment_status,
            status,
            so_collected_at,
            bo_forwarded_at,
            updated_at
          )
        `)
        .eq('branch_id', branchId)
        .is('deleted_at', null)
        .in('state', ['bo_review', 'allocated', 'delivered', 'archived'])
        .order('updated_at', { ascending: false });
      if (error) throw new Error('Accessories queue unavailable');
      return data || [];
    },
  );

  const allDispatched = (bookingsData || [])
    .map(b => {
      const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
      const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
      const acc = Array.isArray(b.accessories_records) ? b.accessories_records[0] : b.accessories_records;
      const data = bookingData(b.data);
      const s1 = (sub?.registration_stage1_data || null) as Partial<RegistrationStage1Data> | null;
      return {
        ...b,
        prep,
        sub,
        acc,
        data,
        s1,
      };
    })
    .filter(b => Boolean(b.prep?.accessories_dispatched_at || b.acc));

  const isCompleted = (b: (typeof allDispatched)[number]) =>
    Boolean(b.acc?.margin_signed || b.acc?.bo_forwarded_at || b.acc?.status === 'forwarded_bo' || b.acc?.status === 'completed');

  const isFitmentPending = (b: (typeof allDispatched)[number]) =>
    !isCompleted(b) && (!b.acc || !b.acc.stock_status || b.acc.stock_status === 'pending' || b.acc.stock_status === 'partial_stock');

  const isBillOrMarginPending = (b: (typeof allDispatched)[number]) =>
    !isCompleted(b) && !isFitmentPending(b);

  const fitmentPendingCount = allDispatched.filter(isFitmentPending).length;
  const billMarginCount = allDispatched.filter(isBillOrMarginPending).length;
  const completedCount = allDispatched.filter(isCompleted).length;

  const tabFiltered = allDispatched.filter(b => {
    if (activeTab === 'fitting_pending') return isFitmentPending(b);
    if (activeTab === 'bill_margin') return isBillOrMarginPending(b);
    if (activeTab === 'completed') return isCompleted(b);
    return true;
  });

  const filtered = tabFiltered.filter(b => {
    if (!queryText) return true;
    const customer = (b.s1?.customer_name || b.data.customer_name || '').toLowerCase();
    const phone = (b.s1?.mobile_aadhaar || b.data.mobile || b.s1?.mobile_fastag || '').toLowerCase();
    const order = (b.data.booking_number || '').toLowerCase();
    const vin = (b.sub?.allocation_ref || '').toLowerCase();
    const model = (b.s1?.model || b.data.model || '').toLowerCase();
    const bill = (b.acc?.bill_number || '').toLowerCase();
    return (
      customer.includes(queryText) ||
      phone.includes(queryText) ||
      order.includes(queryText) ||
      vin.includes(queryText) ||
      model.includes(queryText) ||
      bill.includes(queryText)
    );
  });

  const buildTabHref = (tabKey?: string) => {
    const qs = new URLSearchParams();
    if (tabKey && tabKey !== 'all') qs.set('tab', tabKey);
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (asParam) qs.set('as', asParam);
    const str = qs.toString();
    return str ? `/accessories?${str}` : '/accessories';
  };
  const asHref = asParam ? `?as=${encodeURIComponent(asParam)}` : '';

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div>
          <h1>Accessories</h1>
        </div>
      </div>

      <div className={styles.toolbarRow}>
        <div className={styles.filterBar}>
          <Link href={buildTabHref('all')} className={`${styles.filterTab} ${activeTab === 'all' ? styles.filterTabActive : ''}`}>
            All <span className={styles.tabBadge}>{allDispatched.length}</span>
          </Link>
          <Link href={buildTabHref('fitting_pending')} className={`${styles.filterTab} ${activeTab === 'fitting_pending' ? styles.filterTabActive : ''}`}>
            Fitment Pending <span className={styles.tabBadge}>{fitmentPendingCount}</span>
          </Link>
          <Link href={buildTabHref('bill_margin')} className={`${styles.filterTab} ${activeTab === 'bill_margin' ? styles.filterTabActive : ''}`}>
            Bill &amp; Margin <span className={styles.tabBadge}>{billMarginCount}</span>
          </Link>
          <Link href={buildTabHref('completed')} className={`${styles.filterTab} ${activeTab === 'completed' ? styles.filterTabActive : ''}`}>
            Completed <span className={styles.tabBadge}>{completedCount}</span>
          </Link>
        </div>

        <QueueAutoSearch
          basePath="/accessories"
          placeholder="Search customer, phone, Order ID, VIN..."
          initialQuery={params.q || ''}
          activeTab={activeTab}
          asParam={asParam}
          ariaLabel="Search Accessories queue"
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
        const ACC_GRID = '64px minmax(180px, 1.25fr) minmax(170px, 1.1fr) minmax(150px, 0.95fr) 110px minmax(135px, 0.95fr) 150px';

        const renderRows = (rows: typeof filtered, emptyText: string) =>
          rows.length === 0 ? (
            <div className={styles.scheduleEmpty}>{emptyText}</div>
          ) : (
            <div className={styles.list}>
              <div className={styles.listHeader} style={{ gridTemplateColumns: ACC_GRID }}>
                <span style={{ textAlign: 'center' }}>Sl. No.</span>
                <span>Customer &amp; Phone</span>
                <span>Vehicle &amp; Colour</span>
                <span>VIN &amp; Engine</span>
                <span>Delivery Date</span>
                <span>Commercial Bill</span>
                <span>Status</span>
              </div>

              {rows.map((b, idx) => {
                const customerName = b.s1?.customer_name || b.data.customer_name || 'Customer';
                const customerPhone = b.s1?.mobile_aadhaar || b.data.mobile || b.s1?.mobile_fastag || '';
                const model = b.s1?.model || b.data.model || '—';
                const suffix = b.s1?.suffix || b.data.suffix_1 || '';
                const colour = b.s1?.colour || b.data.colour_1 || '—';
                const sentAccounts = Boolean(
                  b.prep?.accessories_sent_to_accounts_at ||
                  b.acc?.bo_forwarded_at ||
                  b.acc?.status === 'forwarded_bo' ||
                  b.acc?.status === 'completed',
                );
                const done = isCompleted(b);
                const hasBill = Boolean(b.acc?.bill_number);
                const stockStatus = b.acc?.stock_status || 'pending';
                const delYmd = normalizeDeliveryYmd(
                  b.s1?.delivery_date,
                  b.sub?.tl_confirmed_delivery_date,
                  b.data.likely_delivery_date,
                );

                const statusLabel = sentAccounts
                  ? 'Sent to Accounts ✓'
                  : done
                  ? 'Ready for Accounts'
                  : hasBill
                  ? 'Margin Sign-Off'
                  : stockStatus === 'full_stock'
                  ? 'Bill Pending'
                  : stockStatus === 'partial_stock'
                  ? 'Partial Stock'
                  : 'Pending';

                const isGreen = sentAccounts || done;
                const isWarn = !isGreen && stockStatus === 'partial_stock';

                return (
                  <Link
                    key={b.id}
                    href={`/accessories/${b.id}${asHref}`}
                    className={styles.row}
                    style={{ gridTemplateColumns: ACC_GRID }}
                  >
                    <span className={styles.slCol}>{idx + 1}</span>
                    <div className={styles.customerCol}>
                      <strong>{customerName}</strong>
                      <small>
                        Order {b.data.booking_number || b.id.slice(0, 8)}
                        {customerPhone ? ` · ${customerPhone}` : ''}
                      </small>
                      {b.sub?.tl_special_request && (
                        <div style={{ marginTop: 4 }}>
                          <SpecialRequestBadge active notes={b.sub.tl_special_request_notes} compact />
                        </div>
                      )}
                    </div>
                    <div className={styles.vehicleCol}>
                      <strong>
                        {model}
                        {suffix ? ` (${suffix})` : ''}
                      </strong>
                      <small style={{ color: '#475569' }}>{colour}</small>
                    </div>
                    <div className={styles.vehicleCol}>
                      <span className={styles.vinCode} style={{ display: 'block' }}>{b.sub?.allocation_ref || '—'}</span>
                      <small style={{ color: '#475569', display: 'block', marginTop: 2 }}>{b.sub?.engine_no || '—'}</small>
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#0f172a' }}>
                      {delYmd ? formatShortDeliveryDate(delYmd) : '—'}
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#0f172a' }}>
                      {b.acc?.bill_number ? (
                        <>
                          <span style={{ display: 'block', fontFamily: 'monospace', fontSize: 12.5 }}>{b.acc.bill_number}</span>
                          <small style={{ color: '#475569', fontWeight: 500 }}>
                            ₹{Number(b.acc.total_bill_amount || 0).toLocaleString('en-IN')}
                          </small>
                        </>
                      ) : (
                        <span style={{ color: '#64748b', fontWeight: 500 }}>Not billed</span>
                      )}
                    </div>
                    <div>
                      <span
                        className={`${styles.statusIndicator} ${
                          isGreen
                            ? styles.statusPassedText
                            : isWarn
                            ? styles.statusReworkText
                            : styles.statusPendingText
                        }`}
                      >
                        <span
                          className={`${styles.statusDot} ${
                            isGreen
                              ? styles.dotPassed
                              : isWarn
                              ? styles.dotRework
                              : styles.dotPending
                          }`}
                          aria-hidden="true"
                        />
                        {statusLabel}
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
              <Icon name="tools" style={{ width: '28px', height: '28px', opacity: 0.45 }} />
              <h3>No vehicles in Accessories queue</h3>
              <p>Vehicles appear here once Back Office finalises Stage 1 and dispatches them to Accessories.</p>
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
              {renderRows(grouped.tomorrow, 'No Accessories vehicles scheduled for tomorrow.')}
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
              {renderRows(grouped.nextWeek, 'No Accessories vehicles scheduled for the next 7 days.')}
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
