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
            vahan_app_no,
            vahan_entered_at,
            accounts_dispatched_at,
            accounts_returned_at,
            vahan_docs_verified_at,
            road_tax_dispatched_at,
            accounts_completed_at,
            rto_registration_no,
            reg_completed_at,
            reg_completion_mode,
            accessories_dispatched_at,
            accessories_completed_at
          ),
          accounts_records (
            road_tax_receipt_no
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
        .in('state', ['bo_review', 'allocated', 'delivered', 'archived'])
        .order('updated_at', { ascending: false });
      if (error) {
        console.error('[back-office/page] query error:', error);
        throw new Error('Back Office queue unavailable');
      }
      return data || [];
    },
  );

  type BoBucket = 'stage1' | 'vahan' | 'plate' | 'waiting_dept' | 'completed';

  const getBoPriority = (b: {
    state?: string;
    prep: {
      bo_stage1_finalised_at?: string | null;
      insurance_dispatched_at?: string | null;
      insurance_completed_at?: string | null;
      vahan_app_no?: string | null;
      accounts_dispatched_at?: string | null;
      accounts_returned_at?: string | null;
      vahan_docs_verified_at?: string | null;
      road_tax_dispatched_at?: string | null;
      accounts_completed_at?: string | null;
      rto_registration_no?: string | null;
      reg_completed_at?: string | null;
      reg_completion_mode?: string | null;
    } | null | undefined;
    acc: { road_tax_receipt_no?: string | null } | null | undefined;
    docs: Array<{ kind: string; status: string }>;
    data: { registration_type?: string | null };
  }) => {
    const p = b.prep;
    const isTemp = b.data.registration_type === 'temporary';
    const hasTax = Boolean(b.acc?.road_tax_receipt_no);
    const hasPlate = Boolean(p?.rto_registration_no);
    const isTempCompleted = isTemp && (Boolean(p?.reg_completed_at) || p?.reg_completion_mode === 'temporary');
    const readyAccountsSend = Boolean(p?.insurance_completed_at && p?.vahan_app_no);
    const vahanVerified = Boolean(p?.vahan_docs_verified_at || p?.road_tax_dispatched_at);

    if (
      b.state === 'delivered' ||
      b.state === 'archived' ||
      isTempCompleted ||
      (!isTemp && hasPlate)
    ) {
      return {
        rank: 9,
        bucket: 'completed' as BoBucket,
        tone: 'done' as const,
        label: isTemp ? 'Temp Reg Completed ✓' : `Plate ${p?.rto_registration_no || 'Allocated'} ✓`,
        sub: p?.accounts_completed_at ? 'Accounts Cleared' : 'Registration Completed',
        tab: 'vahan' as const,
      };
    }
    if (p?.accounts_returned_at && !vahanVerified) {
      return {
        rank: 1,
        bucket: 'vahan' as BoBucket,
        tone: 'urgent' as const,
        label: 'Verify VAHAN & Send Road Tax',
        sub: 'Tally & FASTag returned from Accounts',
        tab: 'vahan' as const,
      };
    }
    if (hasTax && isTemp && !isTempCompleted) {
      return {
        rank: 2,
        bucket: 'vahan' as BoBucket,
        tone: 'urgent' as const,
        label: 'Upload Temp Certificate',
        sub: 'Road Tax paid · Temp reg waiting cert',
        tab: 'vahan' as const,
      };
    }
    if (hasTax && !isTemp && !hasPlate) {
      return {
        rank: 2,
        bucket: 'plate' as BoBucket,
        tone: 'urgent' as const,
        label: 'Allocate Number Plate',
        sub: 'Road Tax paid · Permanent reg waiting',
        tab: 'vahan' as const,
      };
    }
    if (readyAccountsSend && !p?.accounts_dispatched_at) {
      return {
        rank: 3,
        bucket: 'vahan' as BoBucket,
        tone: 'action' as const,
        label: 'Send Package to Accounts ✓',
        sub: `VAHAN ${p?.vahan_app_no} + Docs ready`,
        tab: 'vahan' as const,
      };
    }
    if (p?.insurance_completed_at && !p?.accounts_dispatched_at) {
      return {
        rank: 4,
        bucket: 'vahan' as BoBucket,
        tone: 'action' as const,
        label: 'Enter VAHAN App No.',
        sub: 'Insurance returned to BO',
        tab: 'vahan' as const,
      };
    }
    if (!p?.bo_stage1_finalised_at) {
      return {
        rank: 5,
        bucket: 'stage1' as BoBucket,
        tone: 'action' as const,
        label: 'Finalise Stage 1 Details',
        sub: 'Verify customer, address & KYC',
        tab: 'stage1' as const,
      };
    }
    if (!p?.insurance_dispatched_at && !p?.insurance_completed_at) {
      return {
        rank: 6,
        bucket: 'stage1' as BoBucket,
        tone: 'action' as const,
        label: 'Dispatch Insurance / PDI / Acc',
        sub: 'Stage 1 finalised',
        tab: 'stage1' as const,
      };
    }
    if (p?.road_tax_dispatched_at && !hasTax) {
      return {
        rank: 7,
        bucket: 'waiting_dept' as BoBucket,
        tone: 'waiting' as const,
        label: 'With Accounts · Road Tax Due',
        sub: 'VAHAN verified by BO',
        tab: 'vahan' as const,
      };
    }
    if (p?.accounts_dispatched_at && !p?.accounts_returned_at) {
      return {
        rank: 8,
        bucket: 'waiting_dept' as BoBucket,
        tone: 'waiting' as const,
        label: 'With Accounts · Tally & FASTag',
        sub: `VAHAN ${p?.vahan_app_no || 'Sent'}`,
        tab: 'vahan' as const,
      };
    }
    return {
      rank: 8,
      bucket: 'waiting_dept' as BoBucket,
      tone: 'waiting' as const,
      label: 'With Insurance Desk',
      sub: 'Dispatched for policy issuance',
      tab: 'stage1' as const,
    };
  };

  const allBookings = (bookingsData || []).map(b => {
    const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
    const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
    const acc = Array.isArray(b.accounts_records) ? b.accounts_records[0] : b.accounts_records;
    const docs = Array.isArray(b.booking_documents) ? b.booking_documents : [];
    const form20Signed = Boolean(
      prep?.form20_signed || docs.some(d => d.kind === 'form20' && d.status === 'ready')
    );
    const data = bookingData(b.data);
    const priority = getBoPriority({ state: b.state, prep, acc, docs, data });
    return {
      ...b,
      prep,
      sub,
      acc,
      docs,
      form20Signed,
      data,
      priority,
    };
  }).sort((a, b) => a.priority.rank - b.priority.rank);

  const activeBookingsCount = allBookings.filter(b => b.priority.bucket !== 'completed').length;
  const stage1Count = allBookings.filter(b => b.priority.bucket === 'stage1').length;
  const vahanCount = allBookings.filter(b => b.priority.bucket === 'vahan').length;
  const plateCount = allBookings.filter(b => b.priority.bucket === 'plate').length;
  const waitingDeptCount = allBookings.filter(b => b.priority.bucket === 'waiting_dept').length;
  const completedCount = allBookings.filter(b => b.priority.bucket === 'completed').length;

  let filtered = allBookings;
  if (activeTab === 'all') {
    filtered = filtered.filter(b => b.priority.bucket !== 'completed');
  } else if (activeTab === 'stage1' || activeTab === 'bo_action' || activeTab === 'pdi_pending' || activeTab === 'ready_dispatch') {
    filtered = filtered.filter(b =>
      activeTab === 'bo_action'
        ? b.priority.bucket === 'stage1' || b.priority.bucket === 'vahan' || b.priority.bucket === 'plate'
        : b.priority.bucket === 'stage1'
    );
  } else if (activeTab === 'vahan' || activeTab === 'vahan_plate' || activeTab === 'form20_pending' || activeTab === 'vahan_pending') {
    filtered = filtered.filter(b => b.priority.bucket === 'vahan');
  } else if (activeTab === 'plate') {
    filtered = filtered.filter(b => b.priority.bucket === 'plate');
  } else if (activeTab === 'waiting_dept' || activeTab === 'dispatched') {
    filtered = filtered.filter(b => b.priority.bucket === 'waiting_dept');
  } else if (activeTab === 'completed') {
    filtered = filtered.filter(b => b.priority.bucket === 'completed');
  }

  if (queryText) {
    filtered = filtered.filter(b =>
      (b.customer_id && b.customer_id.toLowerCase().includes(queryText)) ||
      (b.data.customer_name && b.data.customer_name.toLowerCase().includes(queryText)) ||
      (b.data.booking_number && b.data.booking_number.toLowerCase().includes(queryText)) ||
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
        </div>
      </div>

      <div className={styles.toolbarRow}>
        <div className={styles.filterBar}>
          <Link
            href={buildTabHref('all')}
            className={`${styles.filterTab} ${activeTab === 'all' ? styles.filterTabActive : ''}`}
          >
            Active <span className={styles.tabBadge}>{activeBookingsCount}</span>
          </Link>
          <Link
            href={buildTabHref('stage1')}
            className={`${styles.filterTab} ${activeTab === 'stage1' ? styles.filterTabActive : ''}`}
          >
            Stage 1 &amp; Dispatch <span className={styles.tabBadge}>{stage1Count}</span>
          </Link>
          <Link
            href={buildTabHref('vahan')}
            className={`${styles.filterTab} ${activeTab === 'vahan' ? styles.filterTabActive : ''}`}
          >
            VAHAN &amp; Accounts <span className={styles.tabBadge}>{vahanCount}</span>
          </Link>
          <Link
            href={buildTabHref('plate')}
            className={`${styles.filterTab} ${activeTab === 'plate' ? styles.filterTabActive : ''}`}
          >
            Number Plate <span className={styles.tabBadge}>{plateCount}</span>
          </Link>
          <Link
            href={buildTabHref('waiting_dept')}
            className={`${styles.filterTab} ${activeTab === 'waiting_dept' ? styles.filterTabActive : ''}`}
          >
            With Other Depts <span className={styles.tabBadge}>{waitingDeptCount}</span>
          </Link>
          <Link
            href={buildTabHref('completed')}
            className={`${styles.filterTab} ${activeTab === 'completed' ? styles.filterTabActive : ''}`}
          >
            Completed <span className={styles.tabBadge}>{completedCount}</span>
          </Link>
        </div>

        <QueueAutoSearch
          basePath="/back-office"
          initialQuery={params.q || ''}
          activeTab={activeTab}
          asParam={asParam}
          ariaLabel="Search Back Office queue"
          placeholder="Search customer, Order ID, VIN..."
          wrapClassName={styles.searchWrap}
          inputClassName={styles.searchInput}
          clearClassName={styles.clearBtn}
        />
      </div>

      <div className={styles.list}>
        <div className={styles.listHeader}>
          <span>Sl.</span>
          <span>Customer</span>
          <span>Vehicle &amp; VIN</span>
          <span>Priority Next Step</span>
          <span>Stage Track</span>
        </div>

        {filtered.length === 0 ? (
          <div className={styles.empty}>
            <Icon name="folder" style={{ width: '28px', height: '28px', opacity: 0.45 }} />
            <h3>No booking files</h3>
            <p>{queryText ? 'No files match your search.' : 'Allocated files appear here for Back Office.'}</p>
          </div>
        ) : (
          filtered.map((b, index) => {
            const qs = new URLSearchParams();
            qs.set('tab', b.priority.tab);
            if (asParam) qs.set('as', asParam);
            const openHref = `/back-office/${b.id}?${qs.toString()}`;
            const toneClass =
              b.priority.tone === 'done'
                ? styles.statusPassedText
                : b.priority.tone === 'urgent'
                ? styles.statusReworkText
                : styles.statusPendingText;
            const dotClass =
              b.priority.tone === 'done'
                ? styles.dotPassed
                : b.priority.tone === 'urgent'
                ? styles.dotRework
                : styles.dotPending;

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
                  <div className={styles.vehicleMeta}>
                    {b.sub?.allocation_ref ? (
                      <span className={styles.vinCode}>{b.sub.allocation_ref}</span>
                    ) : (
                      <span className={styles.vinPending}>VIN pending</span>
                    )}
                  </div>
                </div>

                <div>
                  <span className={`${styles.statusIndicator} ${toneClass}`}>
                    <span className={`${styles.statusDot} ${dotClass}`} aria-hidden="true" />
                    {b.priority.label}
                  </span>
                  <span className={styles.subMeta}>{b.priority.sub}</span>
                </div>

                <div className={styles.deptChips}>
                  <span
                    className={`${styles.deptChip} ${
                      b.prep?.bo_stage1_finalised_at ? styles.deptChipDone : styles.deptChipWaiting
                    }`}
                  >
                    S1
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
                    PDI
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
                    Ins
                  </span>
                  {b.prep?.vahan_app_no && (
                    <span className={`${styles.deptChip} ${styles.deptChipDone}`}>
                      VAHAN
                    </span>
                  )}
                  <span
                    className={`${styles.deptChip} ${
                      b.prep?.accounts_completed_at || b.acc?.road_tax_receipt_no
                        ? styles.deptChipDone
                        : b.prep?.accounts_dispatched_at || b.prep?.accounts_returned_at
                        ? styles.deptChipWaiting
                        : styles.deptChipIdle
                    }`}
                  >
                    Acc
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
                    Accessories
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
