import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { Icon } from '@/components/workspace/icon';
import { QueueAutoSearch } from '@/components/workspace/queue-auto-search';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { RegistrationTypePill } from '@/components/workspace/registration-type-pill';
import { bookingData } from '@/modules/bookings/fields';
import { cachedQuery, CACHE_TAGS } from '@/lib/cache-tags';
import styles from './accounts.module.css';

export const metadata: Metadata = { title: 'Accounts' };

interface SearchParams {
  tab?: string;
  q?: string;
  as?: string;
}

export default async function AccountsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const asParam = params.as || '';
  const session = await requireStaff(asParam || 'acc');
  const accountsMembership = session.memberships.find(m => ['Accounts', 'BO', 'SM', 'Admin'].includes(m.role));
  if (!accountsMembership) redirect('/workspace');

  const branchId = accountsMembership.branch_id;
  const activeTab = params.tab || 'all';
  const queryText = (params.q || '').trim().toLowerCase();

  const bookingsData = await cachedQuery(
    ['accounts-queue', branchId, session.user.id, accountsMembership.role],
    [CACHE_TAGS.queues.accounts],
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
            accounts_dispatched_at,
            accounts_returned_at,
            road_tax_dispatched_at,
            accounts_completed_at,
            pdi_dispatched_at,
            pdi_sent_to_accounts_at,
            accessories_dispatched_at,
            accessories_sent_to_accounts_at,
            reg_completed_at,
            rto_completed_at
          ),
          sales_submissions (
            allocation_ref,
            allocated_at,
            tl_special_request,
            tl_special_request_notes
          ),
          insurance_policies (
            id,
            status,
            policy_number
          ),
          accounts_records (
            id,
            status,
            tally_voucher_no,
            invoice_number,
            invoice_date,
            total_invoice_amount,
            fastag_tag_id,
            road_tax_receipt_no,
            updated_at
          ),
          delivery_records (
            status,
            financial_closure_at,
            sm_gate_pass_approved_at,
            sm_gate_pass_no,
            gate_pass_no,
            security_file_returned_at,
            archived_at
          )
        `)
        .eq('branch_id', branchId)
        .is('deleted_at', null)
        .in('state', ['bo_review', 'allocated', 'delivered', 'archived'])
        .order('updated_at', { ascending: false });
      if (error) {
        console.error('[accounts/page] query error:', error);
        throw new Error('Accounts queue unavailable');
      }
      return data || [];
    },
  );

  const allDispatched = (bookingsData || []).map(b => {
    const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
    const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
    const policy = Array.isArray(b.insurance_policies) ? b.insurance_policies[0] : b.insurance_policies;
    const accounts = Array.isArray(b.accounts_records) ? b.accounts_records[0] : b.accounts_records;
    const delivery = Array.isArray(b.delivery_records) ? b.delivery_records[0] : b.delivery_records;
    const data = bookingData(b.data);

    const isCleared = Boolean(prep?.accounts_completed_at) || accounts?.status === 'cleared';
    const isFinalCleared = Boolean(delivery?.financial_closure_at);
    const isRegDone = Boolean(prep?.reg_completed_at || prep?.rto_completed_at);
    const isPdiSent = !prep?.pdi_dispatched_at || Boolean(prep?.pdi_sent_to_accounts_at);
    const isAccSent = !prep?.accessories_dispatched_at || Boolean(prep?.accessories_sent_to_accounts_at);
    const isReadyFinalClearance = isCleared && !isFinalCleared && isRegDone && isPdiSent && isAccSent;
    const isRoadTaxDispatched = Boolean(prep?.road_tax_dispatched_at);
    const hasRoadTax = Boolean(accounts?.road_tax_receipt_no);
    const isReturnedToBo = Boolean(prep?.accounts_returned_at);
    const hasTallyDone = Boolean(accounts?.tally_voucher_no && accounts?.invoice_number);
    const hasFastagDone = Boolean(accounts?.fastag_bank && accounts?.fastag_tag_id);

    let priorityRank = 4;
    if (isReadyFinalClearance) priorityRank = 0; // Registration + PDI + Accessories ready for Accounts approval
    else if (isRoadTaxDispatched && !hasRoadTax && !isCleared) priorityRank = 1; // Road Tax due now
    else if (!hasTallyDone || !hasFastagDone) priorityRank = 2; // Tally / FASTag pending
    else if (isReturnedToBo && !isRoadTaxDispatched && !isCleared) priorityRank = 3; // Waiting BO VAHAN check
    else if (!isCleared) priorityRank = 2; // Complete clearance / road tax paid

    return {
      ...b,
      prep,
      sub,
      policy,
      accounts,
      delivery,
      isReadyFinalClearance,
      isFinalCleared,
      data,
      priorityRank,
    };
  })
    .filter(b => Boolean(b.prep?.accounts_dispatched_at || b.accounts))
    .sort((a, b) => a.priorityRank - b.priorityRank);

  const totalFiles = allDispatched.length;
  const pendingInvoiceCount = allDispatched.filter(b => !b.accounts?.tally_voucher_no || !b.accounts?.invoice_number).length;
  const pendingFastagCount = allDispatched.filter(b => !b.accounts?.fastag_tag_id).length;
  const pendingRoadTaxCount = allDispatched.filter(b => Boolean(b.prep?.road_tax_dispatched_at) && !b.accounts?.road_tax_receipt_no).length;
  const readyFinalCount = allDispatched.filter(b => b.isReadyFinalClearance).length;
  const clearedCount = allDispatched.filter(b => b.isFinalCleared || Boolean(b.prep?.accounts_completed_at) || b.accounts?.status === 'cleared').length;
  const archivePendingCount = allDispatched.filter(b => Boolean(b.delivery?.security_file_returned_at) && !b.delivery?.archived_at).length;

  let filtered = allDispatched;
  if (activeTab === 'ready_clearance') {
    filtered = filtered.filter(b => b.isReadyFinalClearance);
  } else if (activeTab === 'pending_invoice') {
    filtered = filtered.filter(b => !b.accounts?.tally_voucher_no || !b.accounts?.invoice_number);
  } else if (activeTab === 'pending_fastag') {
    filtered = filtered.filter(b => !b.accounts?.fastag_tag_id);
  } else if (activeTab === 'pending_road_tax') {
    filtered = filtered.filter(b => Boolean(b.prep?.road_tax_dispatched_at) && !b.accounts?.road_tax_receipt_no);
  } else if (activeTab === 'cleared') {
    filtered = filtered.filter(b => b.isFinalCleared || Boolean(b.prep?.accounts_completed_at) || b.accounts?.status === 'cleared');
  } else if (activeTab === 'archive_pending') {
    filtered = filtered.filter(b => Boolean(b.delivery?.security_file_returned_at) && !b.delivery?.archived_at);
  }

  if (queryText) {
    filtered = filtered.filter(b =>
      (b.data.customer_name && b.data.customer_name.toLowerCase().includes(queryText)) ||
      (b.data.booking_number && b.data.booking_number.toLowerCase().includes(queryText)) ||
      (b.customer_id && b.customer_id.toLowerCase().includes(queryText)) ||
      (b.sub?.allocation_ref && b.sub.allocation_ref.toLowerCase().includes(queryText)) ||
      (b.accounts?.invoice_number && b.accounts.invoice_number.toLowerCase().includes(queryText))
    );
  }

  const buildTabHref = (tabKey?: string) => {
    const qs = new URLSearchParams();
    if (tabKey && tabKey !== 'all') qs.set('tab', tabKey);
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (asParam) qs.set('as', asParam);
    const str = qs.toString();
    return str ? `/accounts?${str}` : '/accounts';
  };

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div>
          <h1>Accounts Desk</h1>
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
            href={buildTabHref('pending_invoice')}
            className={`${styles.filterTab} ${activeTab === 'pending_invoice' ? styles.filterTabActive : ''}`}
          >
            Tally <span className={styles.tabBadge}>{pendingInvoiceCount}</span>
          </Link>
          <Link
            href={buildTabHref('pending_fastag')}
            className={`${styles.filterTab} ${activeTab === 'pending_fastag' ? styles.filterTabActive : ''}`}
          >
            FASTag <span className={styles.tabBadge}>{pendingFastagCount}</span>
          </Link>
          <Link
            href={buildTabHref('pending_road_tax')}
            className={`${styles.filterTab} ${activeTab === 'pending_road_tax' ? styles.filterTabActive : ''}`}
          >
            Road Tax <span className={styles.tabBadge}>{pendingRoadTaxCount}</span>
          </Link>
          <Link
            href={buildTabHref('ready_clearance')}
            className={`${styles.filterTab} ${activeTab === 'ready_clearance' ? styles.filterTabActive : ''}`}
          >
            Final Clearance <span className={styles.tabBadge}>{readyFinalCount}</span>
          </Link>
          <Link
            href={buildTabHref('cleared')}
            className={`${styles.filterTab} ${activeTab === 'cleared' ? styles.filterTabActive : ''}`}
          >
            Cleared <span className={styles.tabBadge}>{clearedCount}</span>
          </Link>
          {archivePendingCount > 0 && (
            <Link
              href={buildTabHref('archive_pending')}
              className={`${styles.filterTab} ${activeTab === 'archive_pending' ? styles.filterTabActive : ''}`}
            >
              Archive <span className={styles.tabBadge}>{archivePendingCount}</span>
            </Link>
          )}
        </div>

        <QueueAutoSearch
          basePath="/accounts"
          initialQuery={params.q || ''}
          activeTab={activeTab}
          asParam={asParam}
          ariaLabel="Search Accounts queue"
          placeholder="Search customer, VIN, invoice..."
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
          <span>Steps</span>
          <span>Status</span>
        </div>

        {filtered.length === 0 ? (
          <div className={styles.empty}>
            <Icon name="card" style={{ width: '28px', height: '28px', opacity: 0.45 }} />
            <h3>No accounts files</h3>
            <p>{queryText ? 'No files match your search.' : 'Files dispatched to Accounts appear here.'}</p>
          </div>
        ) : (
          filtered.map((b, index) => {
            const isCleared = Boolean(b.prep?.accounts_completed_at) || b.accounts?.status === 'cleared';
            const isRoadTaxDispatched = Boolean(b.prep?.road_tax_dispatched_at);
            const isReturnedToBo = Boolean(b.prep?.accounts_returned_at);
            const hasInvoice = Boolean(b.accounts?.invoice_number);
            const hasFastag = Boolean(b.accounts?.fastag_tag_id);
            const hasRoadTax = Boolean(b.accounts?.road_tax_receipt_no);
            const isFrozen = Boolean(b.delivery?.sm_gate_pass_approved_at || b.delivery?.gate_pass_no);
            const passNo = b.delivery?.sm_gate_pass_no || b.delivery?.gate_pass_no || '';
            const openHref = `/accounts/${b.id}${asParam ? `?as=${encodeURIComponent(asParam)}` : ''}`;

            return (
              <Link
                key={b.id}
                href={openHref}
                className={styles.row}
                style={isFrozen ? { opacity: 0.72, background: '#f1f5f9' } : undefined}
              >
                <span className={styles.slCol}>{index + 1}</span>

                <div className={styles.customerCol}>
                  <strong>{b.data.customer_name || 'Customer'}</strong>
                  <small>
                    Order {b.data.booking_number || '—'} · {b.so_name}
                  </small>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                    <RegistrationTypePill type={b.data.registration_type} compact showMissing />
                    {b.sub?.tl_special_request && (
                      <SpecialRequestBadge active notes={b.sub.tl_special_request_notes} compact />
                    )}
                  </div>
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

                <div className={styles.stepChips}>
                  <span className={`${styles.stepChip} ${hasInvoice ? styles.stepChipDone : styles.stepChipIdle}`}>
                    {hasInvoice
                      ? b.accounts?.tally_voucher_no
                        ? `Tally · ${b.accounts.tally_voucher_no}`
                        : `Tally · ${b.accounts?.invoice_number}`
                      : 'Tally & Invoice'}
                  </span>
                  <span className={`${styles.stepChip} ${hasFastag ? styles.stepChipDone : styles.stepChipIdle}`}>
                    FASTag
                  </span>
                  <span className={`${styles.stepChip} ${hasRoadTax ? styles.stepChipDone : styles.stepChipIdle}`}>
                    Road Tax
                  </span>
                </div>

                <div>
                  {isFrozen ? (
                    <span className={styles.statusIndicator} style={{ color: '#475569' }}>
                      <span className={styles.statusDot} style={{ background: '#64748b' }} aria-hidden="true" />
                      Gate Pass {passNo || 'Issued'} · Frozen
                    </span>
                  ) : b.isFinalCleared ? (
                    <span className={`${styles.statusIndicator} ${styles.statusClearedText}`}>
                      <span className={`${styles.statusDot} ${styles.dotCleared}`} aria-hidden="true" />
                      {b.delivery?.sm_gate_pass_approved_at ? 'Gate Pass Approved ✓' : 'Final Cleared ✓'}
                    </span>
                  ) : b.isReadyFinalClearance ? (
                    <span className={`${styles.statusIndicator} ${styles.statusPendingText}`}>
                      <span className={`${styles.statusDot} ${styles.dotPending}`} aria-hidden="true" />
                      Approve Delivery Clearance
                    </span>
                  ) : isCleared ? (
                    <span className={`${styles.statusIndicator} ${styles.statusClearedText}`}>
                      <span className={`${styles.statusDot} ${styles.dotCleared}`} aria-hidden="true" />
                      Road Tax Cleared
                    </span>
                  ) : isRoadTaxDispatched ? (
                    <span className={`${styles.statusIndicator} ${hasRoadTax ? styles.statusClearedText : styles.statusPendingText}`}>
                      <span className={`${styles.statusDot} ${hasRoadTax ? styles.dotCleared : styles.dotPending}`} aria-hidden="true" />
                      {hasRoadTax ? 'Road Tax Paid' : 'Road Tax Pending'}
                    </span>
                  ) : isReturnedToBo ? (
                    <span className={`${styles.statusIndicator} ${styles.statusClearedText}`}>
                      <span className={`${styles.statusDot} ${styles.dotCleared}`} aria-hidden="true" />
                      Returned to BO
                    </span>
                  ) : (
                    <span className={`${styles.statusIndicator} ${styles.statusPendingText}`}>
                      <span className={`${styles.statusDot} ${styles.dotPending}`} aria-hidden="true" />
                      In Progress
                    </span>
                  )}
                </div>
              </Link>
            );
          })
        )}
      </div>
    </div>
  );
}
