import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { Icon } from '@/components/workspace/icon';
import { bookingData } from '@/modules/bookings/fields';
import {
  getCoverageTypeLabel,
  getExternalReasonLabel,
  getPolicyTenureLabel,
} from '@/modules/insurance/constants';
import { InsuranceAutoSearch } from '@/components/insurance/insurance-auto-search';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { RegistrationTypePill } from '@/components/workspace/registration-type-pill';
import { cachedQuery, CACHE_TAGS } from '@/lib/cache-tags';
import type { Form20Data } from '@/modules/back-office/form20-types';
import styles from './insurance.module.css';

export const metadata: Metadata = { title: 'Insurance' };

interface SearchParams {
  tab?: string;
  q?: string;
  as?: string;
}

export default async function InsurancePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const asParam = params.as || '';
  const session = await requireStaff(asParam || 'ins');
  const insuranceMembership = session.memberships.find(m => ['Insurance', 'BO', 'SM', 'Admin'].includes(m.role));
  if (!insuranceMembership) redirect('/workspace');

  const branchId = insuranceMembership.branch_id;
  const activeTab = params.tab || 'all';
  const queryText = (params.q || '').trim().toLowerCase();

  const bookingsData = await cachedQuery(
    ['insurance-queue', branchId, session.user.id, insuranceMembership.role],
    [CACHE_TAGS.queues.insurance],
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
            insurance_dispatched_at,
            insurance_completed_at,
            form20_data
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
            company_name,
            policy_number,
            idv_amount,
            premium_amount,
            issued_at,
            hypothecation_bank,
            document_id,
            insurance_channel,
            external_reason,
            policy_tenure_type,
            coverage_type,
            margin_amount
          )
        `)
        .eq('branch_id', branchId)
        .is('deleted_at', null)
        .in('state', ['bo_review', 'allocated', 'delivered', 'archived'])
        .order('updated_at', { ascending: false });
      if (error) {
        console.error('[insurance/page] query error:', error);
        throw new Error('Insurance queue unavailable');
      }
      return data || [];
    },
  );

  const allDispatched = (bookingsData || []).map(b => {
    const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
    const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
    const policy = Array.isArray(b.insurance_policies) ? b.insurance_policies[0] : b.insurance_policies;
    const data = bookingData(b.data);
    const f20 = (prep?.form20_data ?? null) as Partial<Form20Data> | null;
    const isFinanced = Boolean(
      policy?.hypothecation_bank ||
      (f20?.agreement_type && f20.agreement_type !== 'none' && f20.financier_name)
    );
    return {
      ...b,
      prep,
      sub,
      policy,
      data,
      isFinanced,
    };
  }).filter(b => Boolean(b.prep?.insurance_dispatched_at || b.policy));

  const totalFiles = allDispatched.length;
  const issuedCount = allDispatched.filter(b => b.policy?.status === 'issued').length;
  const inHouseCount = allDispatched.filter(
    b => b.policy?.status === 'issued' && b.policy?.insurance_channel !== 'external',
  ).length;
  const externalCount = allDispatched.filter(
    b => b.policy?.insurance_channel === 'external',
  ).length;
  const pendingCount = allDispatched.filter(b => !b.policy || b.policy.status !== 'issued').length;
  const financedCount = allDispatched.filter(b => b.isFinanced).length;

  let filtered = allDispatched;
  if (activeTab === 'pending') {
    filtered = filtered.filter(b => !b.policy || b.policy.status !== 'issued');
  } else if (activeTab === 'in_house') {
    filtered = filtered.filter(
      b => b.policy?.status === 'issued' && b.policy?.insurance_channel !== 'external',
    );
  } else if (activeTab === 'external') {
    filtered = filtered.filter(b => b.policy?.insurance_channel === 'external');
  } else if (activeTab === 'issued') {
    filtered = filtered.filter(b => b.policy?.status === 'issued');
  } else if (activeTab === 'financed') {
    filtered = filtered.filter(b => b.isFinanced);
  }

  if (queryText) {
    filtered = filtered.filter(b =>
      (b.customer_id && b.customer_id.toLowerCase().includes(queryText)) ||
      (b.data.customer_name && b.data.customer_name.toLowerCase().includes(queryText)) ||
      (b.sub?.allocation_ref && b.sub.allocation_ref.toLowerCase().includes(queryText)) ||
      (b.data.model && b.data.model.toLowerCase().includes(queryText)) ||
      (b.policy?.policy_number && b.policy.policy_number.toLowerCase().includes(queryText)) ||
      (b.policy?.external_reason && b.policy.external_reason.toLowerCase().includes(queryText))
    );
  }

  const buildTabHref = (tabKey?: string) => {
    const qs = new URLSearchParams();
    if (tabKey && tabKey !== 'all') qs.set('tab', tabKey);
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (asParam) qs.set('as', asParam);
    const str = qs.toString();
    return str ? `/insurance?${str}` : '/insurance';
  };

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div>
          <h1>Insurance Desk</h1>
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
            href={buildTabHref('pending')}
            className={`${styles.filterTab} ${activeTab === 'pending' ? styles.filterTabActive : ''}`}
          >
            Pending <span className={styles.tabBadge}>{pendingCount}</span>
          </Link>
          <Link
            href={buildTabHref('in_house')}
            className={`${styles.filterTab} ${activeTab === 'in_house' ? styles.filterTabActive : ''}`}
          >
            In-House <span className={styles.tabBadge}>{inHouseCount}</span>
          </Link>
          <Link
            href={buildTabHref('external')}
            className={`${styles.filterTab} ${activeTab === 'external' ? styles.filterTabActive : ''}`}
          >
            External <span className={styles.tabBadge}>{externalCount}</span>
          </Link>
          <Link
            href={buildTabHref('issued')}
            className={`${styles.filterTab} ${activeTab === 'issued' ? styles.filterTabActive : ''}`}
          >
            Completed <span className={styles.tabBadge}>{issuedCount}</span>
          </Link>
          <Link
            href={buildTabHref('financed')}
            className={`${styles.filterTab} ${activeTab === 'financed' ? styles.filterTabActive : ''}`}
          >
            Financed <span className={styles.tabBadge}>{financedCount}</span>
          </Link>
        </div>

        <InsuranceAutoSearch
          initialQuery={params.q || ''}
          activeTab={activeTab}
          asParam={asParam}
        />
      </div>

      <div className={styles.list}>
        <div className={styles.listHeader}>
          <span>Sl. No.</span>
          <span>Customer</span>
          <span>Vehicle &amp; Chassis</span>
          <span>Policy</span>
          <span>Status</span>
        </div>

        {filtered.length === 0 ? (
          <div className={styles.empty}>
            <Icon name="shield" style={{ width: '28px', height: '28px', opacity: 0.45 }} />
            <h3>No insurance files</h3>
            <p>{queryText ? 'No files match your search.' : 'Files dispatched by Back Office appear here.'}</p>
          </div>
        ) : (
          filtered.map((b, index) => {
            const isIssued = b.policy?.status === 'issued';
            const openHref = `/insurance/${b.id}${asParam ? `?as=${encodeURIComponent(asParam)}` : ''}`;

            return (
              <Link key={b.id} href={openHref} className={styles.row}>
                <span className={styles.slCol}>{index + 1}</span>

                <div className={styles.customerCol}>
                  <strong>{b.data.customer_name || 'Customer'}</strong>
                  <small>Order {b.data.booking_number || '—'} · {b.so_name}</small>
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
                  {b.sub?.allocation_ref ? (
                    <span className={styles.vinCode}>{b.sub.allocation_ref}</span>
                  ) : (
                    <small style={{ color: '#b45309' }}>Chassis pending</small>
                  )}
                </div>

                <div>
                  {b.policy?.insurance_channel === 'external' ? (
                    <div>
                      <span className={styles.channelExternalPill}>External Insurance</span>
                      <small style={{ display: 'block', fontSize: '12px', color: '#475569', marginTop: '4px' }}>
                        {getExternalReasonLabel(b.policy.external_reason)}
                      </small>
                    </div>
                  ) : b.policy?.policy_number ? (
                    <div>
                      <strong style={{ fontSize: '13px', color: 'var(--ink)' }}>{b.policy.company_name}</strong>
                      <small style={{ display: 'block', fontSize: '12px', color: 'var(--muted)', marginTop: '2px' }}>
                        #{b.policy.policy_number} · {getPolicyTenureLabel(b.policy.policy_tenure_type)} ·{' '}
                        {getCoverageTypeLabel(b.policy.coverage_type)}
                      </small>
                    </div>
                  ) : (
                    <small style={{ color: 'var(--muted)' }}>
                      Dispatched {b.prep?.insurance_dispatched_at ? new Date(b.prep.insurance_dispatched_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'recently'}
                    </small>
                  )}
                </div>

                <div>
                  {b.policy?.insurance_channel === 'external' ? (
                    <div>
                      <span className={`${styles.statusIndicator} ${styles.statusExternalText}`}>
                        <span className={`${styles.statusDot} ${styles.dotExternal}`} aria-hidden="true" />
                        External Logged
                      </span>
                      {b.policy?.issued_at && (
                        <small style={{ display: 'block', fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                          {new Date(b.policy.issued_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                        </small>
                      )}
                    </div>
                  ) : isIssued ? (
                    <div>
                      <span className={`${styles.statusIndicator} ${styles.statusPassedText}`}>
                        <span className={`${styles.statusDot} ${styles.dotPassed}`} aria-hidden="true" />
                        In-House Issued
                      </span>
                      {Number(b.policy?.margin_amount || 0) > 0 && (
                        <small style={{ display: 'block', fontSize: '11px', color: '#047857', marginTop: '2px', fontWeight: 600 }}>
                          Margin Rs. {Number(b.policy?.margin_amount).toLocaleString('en-IN')}
                        </small>
                      )}
                    </div>
                  ) : b.policy?.policy_number ? (
                    <span className={`${styles.statusIndicator} ${styles.statusPendingText}`}>
                      <span className={`${styles.statusDot} ${styles.dotPending}`} aria-hidden="true" />
                      Saved
                    </span>
                  ) : (
                    <span className={`${styles.statusIndicator} ${styles.statusPendingText}`}>
                      <span className={`${styles.statusDot} ${styles.dotPending}`} aria-hidden="true" />
                      Pending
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
