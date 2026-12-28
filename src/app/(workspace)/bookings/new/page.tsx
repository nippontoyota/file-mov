import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireSales, bookingSuggestions } from '@/modules/bookings/session';
import { fetchBranchDiscountCatalog } from '@/modules/bookings/discount-catalog.server';
import { OrderIntakeWorkbench } from '@/components/bookings/order-intake-workbench';
import styles from '@/components/bookings/booking.module.css';

export const metadata: Metadata = { title: 'New Booking' };

export default async function NewBooking({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  const params = await searchParams;
  const asParam = params.as || 'so';
  const session = await requireSales(asParam);
  const scopes = session.memberships.filter(m => m.role==='SO');
  const asQuery = asParam ? `?as=${asParam}` : '';
  if (!scopes.length) redirect(`/bookings${asQuery}`);
  const initialData = {};
  const branchId = scopes[0].branch_id;

  const [suggestions, ctdmsRes, existingBookingsRes, stockEventsRes, discountMatrices] = await Promise.all([
    bookingSuggestions(session.client, session.user.id),
    session.client
      .from('ctdms_orders')
      .select('order_id,norm_order_id,customer_name,model')
      .eq('branch_id', branchId)
      .order('updated_at', { ascending: false })
      .limit(20),
    session.client
      .from('bookings')
      .select('data')
      .eq('branch_id', branchId)
      .is('deleted_at', null)
      .limit(300),
    session.client
      .from('stock_block_events')
      .select('order_id,vin_chassis,event_type')
      .eq('branch_id', branchId)
      .in('event_type', ['blocked', 'reallotted'])
      .limit(50),
    fetchBranchDiscountCatalog(session.client, branchId),
  ]);

  const activeOrderSet = new Set(
    (existingBookingsRes.data || [])
      .map((r) => String((r.data as Record<string, unknown>)?.booking_number || '').trim().replace(/\s+/g, '').toUpperCase())
      .filter(Boolean),
  );
  const stockVinByNormOrder = new Map<string, string>();
  for (const ev of stockEventsRes.data || []) {
    if (ev.vin_chassis) {
      stockVinByNormOrder.set(ev.order_id.trim().replace(/\s+/g, '').toUpperCase(), ev.vin_chassis);
    }
  }

  const pendingOrders = (ctdmsRes.data || [])
    .filter((o) => {
      const norm = o.norm_order_id || o.order_id.trim().replace(/\s+/g, '').toUpperCase();
      return !activeOrderSet.has(norm);
    })
    .slice(0, 6)
    .map((o) => {
      const norm = o.norm_order_id || o.order_id.trim().replace(/\s+/g, '').toUpperCase();
      return {
        order_id: o.order_id,
        customer_name: o.customer_name,
        model: o.model,
        vin_chassis: stockVinByNormOrder.get(norm) || null,
      };
    });

  return <>
    <Link className={styles.back} href={`/bookings${asQuery}`}>← Back to bookings</Link>
    <div className={styles.pageHeader}>
      <div><span className={styles.eyebrow}>Customer file / Sales Officer</span><h1>New booking file</h1></div>
    </div>
    <OrderIntakeWorkbench
      branchId={branchId}
      asParam={asParam}
      initialData={initialData}
      formKeySuffix="empty"
      pendingOrders={pendingOrders}
      suggestions={suggestions}
      scopes={scopes.map(m => ({ id: m.id, label: `${m.branches?.name} / ${m.teams?.name}` }))}
      soName={session.profile.display_name}
      discountMatrices={discountMatrices}
    />
  </>;
}
