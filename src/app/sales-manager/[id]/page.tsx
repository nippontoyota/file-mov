import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { WorkspaceShell } from '@/components/workspace/shell';
import { SmFileWorkbench } from '@/components/sales-manager/sm-file-workbench';
import { bookingData } from '@/modules/bookings/fields';
import { uuid } from '@/lib/errors';

export const metadata: Metadata = {
  title: 'SM File Review & Allocation | Nippon Toyota',
};

export default async function SalesManagerFilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ as?: string; toast?: string }>;
}) {
  const { id } = await params;
  if (!uuid.test(id)) notFound();

  const search = await searchParams;
  const asParam = search.as || '';
  const session = await requireStaff(asParam || 'sm');

  const smMembership = session.memberships.find(m => ['SM', 'Admin'].includes(m.role));
  if (!smMembership) redirect('/workspace');

  const [bookingRes, docsRes, paymentsRes] = await Promise.all([
    session.client
      .from('bookings')
      .select('id,customer_id,state,revision,updated_at,so_name,data,deleted_at,branches(name),teams(name),sales_submissions(allocation_ref,allocated_at,allocator_name,sm_approved_at,sm_approver_name,tl_approved_at)')
      .eq('id', id)
      .maybeSingle(),
    session.client
      .from('booking_documents')
      .select('id,kind,filename,status,version')
      .eq('booking_id', id)
      .order('version', { ascending: false }),
    session.client
      .from('booking_payments')
      .select('id,amount,payment_method,payment_type,reference_no,status,receipt_no,created_at,proof_document_id')
      .eq('booking_id', id)
      .order('created_at', { ascending: false }),
  ]);

  if (bookingRes.error || !bookingRes.data || bookingRes.data.deleted_at) {
    notFound();
  }

  const b = bookingRes.data;
  const docs = docsRes.data || [];
  const payments = paymentsRes.data || [];
  const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
  const data = bookingData(b.data);

  return (
    <WorkspaceShell {...session} page="sales-manager">
      <SmFileWorkbench
        booking={b}
        data={data}
        sub={sub}
        documents={docs}
        payments={payments}
        asParam={asParam}
      />
    </WorkspaceShell>
  );
}
