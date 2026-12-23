import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { uuid } from '@/lib/errors';
import { PdiWorkbench } from '@/components/pdi/pdi-workbench';

export const metadata: Metadata = { title: 'PDI' };

export default async function PdiFilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ as?: string }>;
}) {
  const { id } = await params;
  const query = searchParams ? await searchParams : {};
  const asParam = query.as || '';
  const session = await requireStaff(asParam || 'pdi');
  if (!uuid.test(id)) notFound();

  const pdiMembership = session.memberships.find(m => ['PDI', 'BO', 'Admin'].includes(m.role));
  if (!pdiMembership) redirect('/workspace');

  const bookingRes = await session.client
    .from('bookings')
    .select(
      'id,customer_id,state,revision,updated_at,so_name,data,deleted_at,branches(name),sales_submissions(allocation_ref,engine_no,tl_confirmed_delivery_date,tl_special_request,tl_special_request_notes,registration_stage1_data),bo_preparations(bo_stage1_finalised_at,bo_stage1_finalised_by_name,pdi_dispatched_at,pdi_status,pdi_inspector_name,pdi_notes,pdi_completed_at,form20_data)',
    )
    .eq('id', id)
    .maybeSingle();

  if (bookingRes.error || !bookingRes.data || bookingRes.data.deleted_at) {
    notFound();
  }

  const b = bookingRes.data;
  const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
  const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;

  if (!prep?.pdi_dispatched_at && !session.memberships.some(m => ['BO', 'Admin'].includes(m.role))) {
    notFound();
  }

  return (
    <PdiWorkbench
      booking={b}
      submission={sub}
      prep={prep}
      asParam={asParam || 'pdi'}
    />
  );
}
