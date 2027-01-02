import type { Metadata } from 'next';
import Link from 'next/link';
import { requireSales } from '@/modules/bookings/session';
import { bookingData } from '@/modules/bookings/fields';
import { Icon } from '@/components/workspace/icon';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { RegistrationTypePill } from '@/components/workspace/registration-type-pill';
import { DeleteBookingButton } from '@/components/bookings/delete-booking-button';
import { BookingsAutoSearch } from '@/components/bookings/bookings-auto-search';
import { SoBookingsDashboard } from '@/components/bookings/so-bookings-dashboard';
import { buildSoDashboardSummary, type SoBookingQueryRow } from '@/modules/bookings/so-dashboard';
import styles from '@/components/bookings/booking.module.css';

function statusMeta(
  state: string,
  revision: number,
  returnReason?: string | null,
  cashierReturnReason?: string | null,
  hasCashierReceipt?: boolean,
): { label: string; color: string; dot: string; version: string } {
  if (state === 'draft') {
    if (cashierReturnReason) {
      return { label: 'Returned by Cashier', color: '#b91c1c', dot: '#dc2626', version: `v${revision}` };
    }
    if (returnReason) {
      return {
        label: returnReason.startsWith('SM Discount Revision:') ? 'Returned by SM' : 'Returned by TL',
        color: '#b91c1c',
        dot: '#dc2626',
        version: `v${revision}`,
      };
    }
    if (hasCashierReceipt) {
      return { label: 'Cashier Verified', color: '#166534', dot: '#16a34a', version: `v${revision}` };
    }
    return { label: 'Draft', color: '#475467', dot: '#94a3b8', version: `v${revision}` };
  }
  if (state === 'cashier_review') return { label: 'With Cashier', color: '#9a5b08', dot: '#d97706', version: `v${revision}` };
  if (state === 'tl_review') return { label: 'With TL', color: '#9a5b08', dot: '#d97706', version: `v${revision}` };
  if (state === 'sm_review') return { label: 'With SM', color: '#9a5b08', dot: '#d97706', version: `v${revision}` };
  if (state === 'allocated') return { label: 'Balance Needed', color: '#9a5b08', dot: '#d97706', version: `v${revision}` };
  if (state === 'bo_review') return { label: 'With Back Office', color: '#1d4ed8', dot: '#2563eb', version: `v${revision}` };
  if (state === 'archived' || state === 'delivered') {
    return { label: state === 'archived' ? 'Archived' : 'Delivered', color: '#166534', dot: '#16a34a', version: `v${revision}` };
  }
  return { label: state, color: '#475467', dot: '#94a3b8', version: `v${revision}` };
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ as?: string }> }): Promise<Metadata> {
  const params = await searchParams;
  if (params.as) {
    return { title: params.as.toUpperCase() };
  }
  try {
    const session = await requireSales();
    const role = session.memberships[0]?.role || 'SO';
    return { title: role };
  } catch {
    return { title: 'SO' };
  }
}

export default async function Bookings({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; as?: string; stage?: string }> }) {
  const params = await searchParams;
  const asParam = params.as || '';
  const session = await requireSales(asParam);
  const canCreate = session.memberships.some(m => m.role === 'SO');
  const isSoDashboard = canCreate && (!asParam || asParam.toLowerCase() === 'so');
  const q = typeof params.q === 'string' ? params.q.trim().slice(0, 200) : '';
  const sanitized = q ? q.replace(/[%_\\]/g, '\\$&') : '';
  const searchOr = sanitized
    ? `customer_id.ilike.%${sanitized}%,data->>customer_name.ilike.%${sanitized}%,data->>booking_number.ilike.%${sanitized}%,data->>mobile.ilike.%${sanitized}%`
    : '';
  const asQuery = asParam ? `?as=${asParam}` : '';
  const title = session.memberships.some(m => m.role === 'BO') ? 'Back Office files' :
    session.memberships.some(m => m.role === 'Insurance') ? 'Insurance files' :
    session.memberships.some(m => m.role === 'Accounts') ? 'Accounts files' :
    session.memberships.some(m => m.role === 'Accessories') ? 'Accessories files' :
    session.memberships.some(m => m.role === 'SM') ? 'Branch bookings' :
    session.memberships.some(m => m.role === 'TL') ? 'Team bookings' : 'My bookings';

  if (isSoDashboard) {
    let soQuery = session.client
      .from('bookings')
      .select(
        'id,state,customer_id,data,revision,updated_at,so_name,cashier_return_reason,sales_submissions(*),bo_preparations(*),delivery_records(*),booking_payments(*)',
      )
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
      .range(0, 499);
    if (searchOr) {
      soQuery = soQuery.or(searchOr);
    }
    const soResult = await soQuery;
    if (soResult.error) {
      console.error('[bookings/page] SO dashboard query error:', soResult.error);
      throw new Error('Booking list unavailable');
    }
    const summary = buildSoDashboardSummary((soResult.data || []) as unknown as SoBookingQueryRow[]);
    return (
      <SoBookingsDashboard
        summary={summary}
        asParam={asParam}
        searchQuery={q}
        initialStage={params.stage}
      />
    );
  }

  const page = /^\d{1,5}$/.test(params.page || '') ? Math.max(1, Math.min(Number(params.page), 10000)) : 1;
  let query = session.client
    .from('bookings')
    .select(
      'id,state,customer_id,data,revision,updated_at,so_name,cashier_return_reason,sales_submissions(allocation_ref,stock_blocked_at,tl_checked_at,tl_approved_at,tl_correction_summary,tl_special_request,tl_special_request_notes),booking_payments(amount,status,receipt_document_id)',
      { count: 'exact' },
    )
    .is('deleted_at', null)
    .order('updated_at', { ascending: false })
    .range((page - 1) * 50, page * 50 - 1);
  if (searchOr) {
    query = query.or(searchOr);
  }
  const result = await query;
  if (result.error) {
    console.error('[bookings/page] query error:', result.error);
    throw new Error('Booking list unavailable');
  }

  return <>
    <div className={styles.pageHeader}>
      <div>
        <h1>{title}</h1>
        <p>{result.count || 0} file{(result.count || 0) === 1 ? '' : 's'}{q ? ' matching your search' : ''}</p>
      </div>
      <div className={styles.actionsGroup}>
        <BookingsAutoSearch initialQuery={q} asParam={asParam} />
        {canCreate && (
          <Link className={styles.action} href={`/bookings/new${asQuery}`}>
            <Icon name="folder" />New booking
          </Link>
        )}
      </div>
    </div>
    <div className={styles.list}>
      {result.data.length > 0 && (
        <div className={styles.columns} aria-hidden="true">
          <span>Sl. No.</span>
          <span>Order ID</span>
          <span>Customer</span>
          <span>Vehicle</span>
          <span>Chassis / VIN</span>
          <span>Payments</span>
          <span>Stage</span>
          <span>Last saved</span>
          <span aria-hidden="true" />
        </div>
      )}
      {!result.data.length && <div className={styles.empty}><Icon name="folder" /><h2>{q ? 'No matching bookings' : 'No booking files yet'}</h2><p>{q ? 'Check the Order ID or search by customer name.' : canCreate ? 'Create a file for a confirmed booking to get started.' : 'Booking drafts from your Sales Officers will appear here.'}</p></div>}
      {result.data.map((b, index) => {
        const data = bookingData(b.data);
        const subRaw = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
        const isReturned = b.state === 'draft' && Boolean(subRaw?.tl_correction_summary && !subRaw.tl_checked_at && !subRaw.tl_approved_at);
        const paymentsList = Array.isArray(b.booking_payments) ? b.booking_payments : [];
        const hasCashierReceipt = paymentsList.some((p) => p.status === 'verified' && Boolean(p.receipt_document_id));
        const badge = statusMeta(
          b.state,
          b.revision,
          isReturned ? subRaw?.tl_correction_summary : null,
          b.cashier_return_reason,
          hasCashierReceipt,
        );
        const verifiedTotal = paymentsList
          .filter(p => p.status === 'verified')
          .reduce((sum, p) => sum + Number(p.amount || 0), 0);
        const pendingPayments = paymentsList.filter(p => p.status === 'pending_verification').length;
        const vin = subRaw?.allocation_ref;
        const stockBlocked = Boolean(subRaw?.stock_blocked_at);

        return <div key={b.id} className={styles.row}>
        <Link href={`/bookings/${b.id}${asQuery}`} className={styles.rowLink} aria-label={`Open Order ID ${data.booking_number || b.id.slice(0,8)} for ${data.customer_name || 'unnamed customer'}`}>
          <span className={styles.slCol}>{(page - 1) * 50 + index + 1}</span>
          <span><strong>{data.booking_number || 'Pending'}</strong></span>
          <span><strong>{data.customer_name || 'Customer not entered'}</strong><small>{b.so_name}</small><span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}><RegistrationTypePill type={data.registration_type} compact showMissing />{subRaw?.tl_special_request && <SpecialRequestBadge active notes={subRaw.tl_special_request_notes} compact />}</span></span>
          <span><strong>{data.model || 'Model not entered'}</strong><small>{[data.suffix_1, data.colour_1].filter(Boolean).join(' · ')}</small></span>
          <span>
            {vin ? (
              <>
                <span className={styles.vinCode}>{vin}</span>
                <small>{stockBlocked ? 'Stock Blocked' : 'Allotted'}</small>
              </>
            ) : (
              <small style={{ marginTop: 0 }}>VIN pending</small>
            )}
          </span>
          <span>
            {verifiedTotal > 0 ? (
              <>
                <strong style={{ color: '#166534' }}>₹{verifiedTotal.toLocaleString('en-IN')}</strong>
                <small>{pendingPayments > 0 ? `${pendingPayments} awaiting Cashier` : 'Cashier verified'}</small>
              </>
            ) : pendingPayments > 0 ? (
              <>
                <strong style={{ color: '#b45309' }}>{pendingPayments} pending</strong>
                <small>Awaiting Cashier</small>
              </>
            ) : (
              <small style={{ marginTop: 0 }}>No receipts</small>
            )}
          </span>
          <span>
            <span className={styles.statusIndicator} style={{ color: badge.color }}>
              <span className={styles.statusDot} style={{ background: badge.dot }} aria-hidden="true" />
              {badge.label}
            </span>
            <small className={styles.statusMeta}>{badge.version}</small>
          </span>
          <span>{new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeZone:'Asia/Kolkata'}).format(new Date(b.updated_at))}</span>
        </Link>
        <span className={styles.rowAction}>
          <DeleteBookingButton
            bookingId={b.id}
            customerName={data.customer_name}
            bookingNumber={data.booking_number}
            customerId={b.customer_id}
          />
        </span>
      </div>;})}
    </div>
    {(page > 1 || page * 50 < (result.count || 0)) && (
      <div className={styles.pagination}>
        <span>{result.count || 0} files{q ? ' matching your search' : ''}</span>
        {page > 1 && <Link href={`/bookings?${new URLSearchParams({ ...(q ? { q } : {}), page: String(page - 1) })}`}>Previous</Link>}
        {page * 50 < (result.count || 0) && <Link href={`/bookings?${new URLSearchParams({ ...(q ? { q } : {}), page: String(page + 1) })}`}>Next</Link>}
      </div>
    )}
  </>;
}
