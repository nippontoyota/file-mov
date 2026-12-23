import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { bookingData } from '@/modules/bookings/fields';
import { uuid } from '@/lib/errors';
import { AccessoriesFileWorkbench } from '@/components/accessories/accessories-file-workbench';

export const metadata: Metadata = { title: 'Accessories' };

export default async function AccessoriesFilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ as?: string }>;
}) {
  const { id } = await params;
  if (!uuid.test(id)) notFound();

  const search = searchParams ? await searchParams : {};
  const asParam = search.as || '';
  const session = await requireStaff(asParam || 'accessories');
  const membership = session.memberships.find(m =>
    ['Accessories', 'BO', 'SM', 'Accounts', 'Admin'].includes(m.role),
  );
  if (!membership) redirect('/workspace');

  const [bookingRes, accessoriesRes, billDocRes] = await Promise.all([
    session.client
      .from('bookings')
      .select(
        'id,state,revision,deleted_at,data,branches(name),sales_submissions(allocation_ref,tl_special_request,tl_special_request_notes)',
      )
      .eq('id', id)
      .maybeSingle(),
    session.client.from('accessories_records').select('*').eq('booking_id', id).maybeSingle(),
    session.client
      .from('booking_documents')
      .select('id')
      .eq('booking_id', id)
      .eq('kind', 'accessories_bill')
      .eq('status', 'ready')
      .order('version', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (bookingRes.error || !bookingRes.data || bookingRes.data.deleted_at) {
    notFound();
  }

  const b = bookingRes.data;
  const parsed = bookingData(b.data);
  const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
  const roleSet = new Set(session.memberships.map(m => m.role));
  const effectiveRole = asParam === 'accessories' || asParam === 'accs' ? 'Accessories' : membership.role;
  const canEdit = effectiveRole === 'Accessories' || roleSet.has('Accessories') || roleSet.has('Admin');
  const canSignMargin = canEdit || roleSet.has('SM');

  return (
    <AccessoriesFileWorkbench
      bookingId={b.id}
      revision={b.revision}
      customerName={parsed.customer_name || 'Customer'}
      orderId={parsed.booking_number || b.id.slice(0, 8)}
      branchName={b.branches?.name || 'Showroom'}
      modelLine={[parsed.model, parsed.suffix_1, parsed.colour_1].filter(Boolean).join(' · ')}
      allocationRef={sub?.allocation_ref || null}
      specialRequest={Boolean(sub?.tl_special_request)}
      specialRequestNotes={sub?.tl_special_request_notes || null}
      asParam={asParam || undefined}
      canEdit={canEdit}
      canSignMargin={canSignMargin}
      accessories={accessoriesRes.data}
      billDoc={billDocRes.data ?? null}
    />
  );
}
