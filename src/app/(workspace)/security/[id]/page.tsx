import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { bookingData } from '@/modules/bookings/fields';
import { uuid } from '@/lib/errors';
import { SecurityFileWorkbench } from '@/components/security/security-file-workbench';

export const metadata: Metadata = { title: 'Security' };

export default async function SecurityFilePage({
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
  const session = await requireStaff(asParam || 'security');
  const membership = session.memberships.find(m =>
    ['Security', 'BO', 'Accounts', 'SM', 'Admin'].includes(m.role),
  );
  if (!membership) redirect('/workspace');

  const [bookingRes, deliveryRes, docsRes] = await Promise.all([
    session.client
      .from('bookings')
      .select(
        'id,state,revision,deleted_at,data,branches(name),sales_submissions(allocation_ref,tl_special_request,tl_special_request_notes),bo_preparations(rto_registration_no,hsrp_status)',
      )
      .eq('id', id)
      .maybeSingle(),
    session.client.from('delivery_records').select('*').eq('booking_id', id).maybeSingle(),
    session.client
      .from('booking_documents')
      .select('id,kind')
      .eq('booking_id', id)
      .in('kind', ['gate_pass', 'delivery_acknowledgment'])
      .eq('status', 'ready')
      .order('version', { ascending: false }),
  ]);

  if (bookingRes.error || !bookingRes.data || bookingRes.data.deleted_at) {
    notFound();
  }

  const b = bookingRes.data;
  const parsed = bookingData(b.data);
  const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
  const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
  const docs = docsRes.data || [];
  const gatePassDoc = docs.find(d => d.kind === 'gate_pass') ?? null;
  const deliveryDoc = docs.find(d => d.kind === 'delivery_acknowledgment') ?? null;

  const roleSet = new Set(session.memberships.map(m => m.role));
  const effectiveRole = asParam === 'security' || asParam === 'sec' ? 'Security' : membership.role;
  const canSecurityAct = effectiveRole === 'Security' || roleSet.has('Security') || roleSet.has('Admin');
  const canDeliverAct = canSecurityAct || roleSet.has('SO') || roleSet.has('BO');

  return (
    <SecurityFileWorkbench
      bookingId={b.id}
      revision={b.revision}
      customerName={parsed.customer_name || 'Customer'}
      registeredName={parsed.registration_name || parsed.customer_name || 'Customer'}
      orderId={parsed.booking_number || b.id.slice(0, 8)}
      branchName={b.branches?.name || 'Showroom'}
      modelLine={[parsed.model, parsed.suffix_1, parsed.colour_1].filter(Boolean).join(' · ')}
      allocationRef={sub?.allocation_ref || null}
      specialRequest={Boolean(sub?.tl_special_request)}
      specialRequestNotes={sub?.tl_special_request_notes || null}
      rtoRegistrationNo={prep?.rto_registration_no || null}
      hsrpStatus={prep?.hsrp_status || null}
      asParam={asParam || undefined}
      canSecurityAct={canSecurityAct}
      canDeliverAct={canDeliverAct}
      delivery={deliveryRes.data}
      gatePassDoc={gatePassDoc ? { id: gatePassDoc.id } : null}
      deliveryDoc={deliveryDoc ? { id: deliveryDoc.id } : null}
    />
  );
}
