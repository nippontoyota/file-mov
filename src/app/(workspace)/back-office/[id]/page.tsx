import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { BoSplitWorkspace } from '@/components/back-office/bo-split-workspace';
import { bookingData } from '@/modules/bookings/fields';
import { uuid } from '@/lib/errors';

export const metadata: Metadata = { title: 'BO' };

export default async function BackOfficeWorkbenchPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ tab?: string; toast?: string }>;
}) {
  const session = await requireStaff('bo');
  const boMembership = session.memberships.find(m => ['BO', 'SM', 'Admin'].includes(m.role));
  if (!boMembership) redirect('/workspace');

  const { id } = await params;
  if (!uuid.test(id)) notFound();

  const search = await searchParams;
  const initialTab = (search?.tab === 'pdi' || search?.tab === 'forms' || search?.tab === 'form20')
    ? search.tab
    : undefined;

  const [bookingRes, docsRes, paymentsRes, insuranceRes, accountsRes, accessoriesRes] = await Promise.all([
    session.client
      .from('bookings')
      .select('id,customer_id,state,revision,updated_at,so_name,data,deleted_at,branches(name),teams(name),sales_submissions(allocation_ref,allocated_at,allocator_name,sm_approved_at,sm_approver_name),bo_preparations(*)')
      .eq('id', id)
      .maybeSingle(),
    session.client
      .from('booking_documents')
      .select('id,kind,filename,status,version')
      .eq('booking_id', id)
      .order('version', { ascending: false }),
    session.client
      .from('booking_payments')
      .select('id,amount,payment_method,payment_type,reference_no,status,receipt_no,created_at')
      .eq('booking_id', id)
      .order('created_at', { ascending: false }),
    session.client
      .from('insurance_policies')
      .select('id,status,policy_number,issued_at,company_name')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('accounts_records')
      .select('id,status,invoice_number,invoiced_at,fastag_tag_id,road_tax_receipt_no')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('accessories_records')
      .select('id,status,bill_number,total_bill_amount,billed_at')
      .eq('booking_id', id)
      .maybeSingle(),
  ]);

  if (bookingRes.error || !bookingRes.data || bookingRes.data.deleted_at) {
    notFound();
  }

  const b = bookingRes.data;
  const docs = docsRes.data || [];
  const payments = paymentsRes.data || [];

  const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
  const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
  const data = bookingData(b.data);

  const advancePayment = payments.find(p => p.payment_type === 'booking_advance');

  const aadhaarDoc = docs.find(d => d.kind === 'aadhaar' && d.status === 'ready');
  const panDoc = docs.find(d => d.kind === 'pan' && d.status === 'ready');

  const isBOReady = b.state === 'bo_review' || b.state === 'allocated';

  return (
    <BoSplitWorkspace
      booking={b}
      customerName={data.customer_name}
      bookingNumber={data.booking_number}
      modelName={data.model}
      suffixName={data.suffix_1}
      colourName={data.colour_1}
      isBOReady={isBOReady}
      submission={sub}
      advancePayment={advancePayment}
      aadhaarDoc={aadhaarDoc}
      panDoc={panDoc}
      prep={prep}
      docs={docs}
      insurancePolicy={insuranceRes.data}
      accountsRecord={accountsRes.data}
      accessoriesRecord={accessoriesRes.data}
      initialTab={initialTab}
    />
  );
}
