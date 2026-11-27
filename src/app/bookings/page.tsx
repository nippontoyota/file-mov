import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { requireSales } from '@/modules/bookings/session';
import { bookingData } from '@/modules/bookings/fields';
import { WorkspaceShell } from '@/components/workspace/shell';
import { SearchSelect } from '@/components/search-select';
import { Icon } from '@/components/workspace/icon';
import { ActionForm } from '@/components/action-form';
import { createTestBooking } from '@/modules/bookings/actions';
import { DeleteBookingButton } from '@/components/bookings/delete-booking-button';
import styles from '@/components/bookings/booking.module.css';
export default async function Bookings({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; search_by?: string; as?: string }> }) {
  const params = await searchParams;
  const asParam = params.as || '';
  const session = await requireSales(asParam);
  const q = typeof params.q==='string' ? params.q.trim().slice(0,200) : '';
  const searchBy = params.search_by==='name' ? 'name' : 'customer_id';
  const page = /^\d{1,5}$/.test(params.page || '') ? Math.max(1,Math.min(Number(params.page),10000)) : 1;
  let query = session.client.from('bookings').select('id,state,customer_id,data,revision,updated_at,so_name', { count:'exact' }).is('deleted_at', null).order('updated_at',{ascending:false}).range((page-1)*50,page*50-1);
  if(q) query=searchBy==='customer_id' ? query.eq('customer_id',q) : query.ilike('data->>customer_name',`%${q.replace(/[%_\\]/g,'\\$&')}%`);
  const result = await query;
  if(result.error) throw new Error('Booking list unavailable');
  const canCreate=session.memberships.some(m=>m.role==='SO');
  const isSO = session.memberships.some(m => m.role === 'SO');
  const isTL = session.memberships.some(m => m.role === 'TL');
  const isSM = session.memberships.some(m => m.role === 'SM');
  const asQuery = asParam ? `?as=${asParam}` : '';
  const title=session.memberships.some(m=>m.role==='BO') ? 'Back Office files' :
    session.memberships.some(m=>m.role==='Insurance') ? 'Insurance files' :
    session.memberships.some(m=>m.role==='Accounts') ? 'Accounts files' :
    session.memberships.some(m=>m.role==='Accessories') ? 'Accessories files' :
    session.memberships.some(m=>m.role==='SM') ? 'Branch bookings' :
    session.memberships.some(m=>m.role==='TL') ? 'Team bookings' : 'My bookings';
  return <WorkspaceShell {...session} page="bookings">
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '20px', padding: '10px 14px', background: '#ffffff', border: '1px solid var(--line)', borderRadius: '8px', fontSize: '13px' }}>
      <span style={{ fontWeight: 600, color: 'var(--muted)' }}>Tab Role:</span>
      <Link href="/bookings?as=so" style={{ padding: '4px 10px', borderRadius: '4px', textDecoration: 'none', background: isSO ? 'var(--red)' : '#f1f5f9', color: isSO ? '#ffffff' : 'var(--ink)', fontWeight: 600 }}>SO (Sales Officer)</Link>
      <Link href="/bookings?as=tl" style={{ padding: '4px 10px', borderRadius: '4px', textDecoration: 'none', background: isTL ? 'var(--red)' : '#f1f5f9', color: isTL ? '#ffffff' : 'var(--ink)', fontWeight: 600 }}>TL (Team Leader)</Link>
      <Link href="/bookings?as=sm" style={{ padding: '4px 10px', borderRadius: '4px', textDecoration: 'none', background: isSM ? 'var(--red)' : '#f1f5f9', color: isSM ? '#ffffff' : 'var(--ink)', fontWeight: 600 }}>SM (Sales Manager)</Link>
      <Link href="/cashier" target="_blank" style={{ padding: '4px 10px', borderRadius: '4px', textDecoration: 'none', background: '#f1f5f9', color: 'var(--ink)', fontWeight: 500 }}>Cashier Desk</Link>
      <Link href="/back-office" target="_blank" style={{ padding: '4px 10px', borderRadius: '4px', textDecoration: 'none', background: '#f1f5f9', color: 'var(--ink)', fontWeight: 500 }}>Back Office Desk</Link>
      <Link href="/insurance" target="_blank" style={{ padding: '4px 10px', borderRadius: '4px', textDecoration: 'none', background: '#f1f5f9', color: 'var(--ink)', fontWeight: 500 }}>Insurance Desk</Link>
      <Link href="/accounts" target="_blank" style={{ padding: '4px 10px', borderRadius: '4px', textDecoration: 'none', background: '#f1f5f9', color: 'var(--ink)', fontWeight: 500 }}>Accounts Desk</Link>
      <Link href="/accessories" target="_blank" style={{ padding: '4px 10px', borderRadius: '4px', textDecoration: 'none', background: '#f1f5f9', color: 'var(--ink)', fontWeight: 500 }}>Accessories Desk</Link>
      <Link href="/security" target="_blank" style={{ padding: '4px 10px', borderRadius: '4px', textDecoration: 'none', background: '#f1f5f9', color: 'var(--ink)', fontWeight: 500 }}>Security Desk</Link>
    </div>
    <div className={styles.pageHeader}>
      <div><span className={styles.eyebrow}>Sales & Fulfilment / Customer files</span><h1>{title}</h1><p>Saved booking details for your assigned scope.</p></div>
      {canCreate && <div className={styles.actionsGroup}>
        <Link className={styles.action} href={`/bookings/new${asQuery}`}><Icon name="folder" />New booking</Link>
        <ActionForm action={createTestBooking} label="Create test booking" secondary>
          <input type="hidden" name="operation" value={randomUUID()} />
        </ActionForm>
      </div>}
    </div>
    <form action="/bookings" className={styles.search}><label>Search by<SearchSelect key={searchBy} name="search_by" label="Search by" defaultValue={searchBy} options={[{value:"customer_id",label:"Customer ID"},{value:"name",label:"Customer name"}]} /></label><label>Search value<input name="q" defaultValue={q} maxLength={200} placeholder="Customer ID or name" type="search" /></label><button>Search</button></form>
    <div className={styles.list}>
      <div className={styles.columns} aria-hidden="true"><span>Customer ID</span><span>Customer / booking</span><span>Vehicle</span><span>Last saved</span><span>Action</span></div>
      {!result.data.length && <div className={styles.empty}><Icon name="folder" /><h2>{q ? 'No matching bookings' : 'No booking files yet'}</h2><p>{q ? 'Check the Customer ID or search by customer name.' : canCreate ? 'Create a file for a confirmed booking to get started.' : 'Booking drafts from your Sales Officers will appear here.'}</p></div>}
      {result.data.map(b=>{const data=bookingData(b.data);return <div key={b.id} className={styles.row}>
        <Link href={`/bookings/${b.id}${asQuery}`} className={styles.rowLink} aria-label={`Open customer ${b.customer_id || 'ID not entered'}, booking ${data.booking_number || b.id.slice(0,8)} for ${data.customer_name || 'unnamed customer'}`}>
          <span><strong>{b.customer_id || 'Customer ID not entered'}</strong><small>{b.state==='draft'?'Draft':b.state==='tl_review'?'With TL':b.state==='sm_review'?'With SM':b.state==='allocated'?'Allocated':b.state==='bo_review'?'With Back Office':b.state} · v{b.revision}</small></span>
          <span><strong>{data.customer_name || 'Customer not entered'}</strong><small>Booking {data.booking_number || 'number not entered'}</small><small>{b.so_name}</small></span>
          <span>{data.model || 'Model not entered'}<small>{[data.suffix_1,data.colour_1].filter(Boolean).join(' / ')}</small></span>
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
    <div className={styles.pagination}><span>{result.count || 0} files{q ? ' matching your search' : ''}</span>{page>1 && <Link href={`/bookings?${new URLSearchParams({q,search_by:searchBy,page:String(page-1)})}`}>Previous</Link>}{page*50<(result.count || 0) && <Link href={`/bookings?${new URLSearchParams({q,search_by:searchBy,page:String(page+1)})}`}>Next</Link>}</div>
  </WorkspaceShell>;
}
