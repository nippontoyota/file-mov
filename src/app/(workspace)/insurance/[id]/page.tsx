import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { InsuranceSplitWorkspace } from '@/components/insurance/insurance-split-workspace';
import { bookingData } from '@/modules/bookings/fields';
import { uuid } from '@/lib/errors';
import type { Form20Data } from '@/modules/back-office/form20-types';

export const metadata: Metadata = { title: 'Insurance File' };

export default async function InsuranceFilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ as?: string }>;
}) {
  const search = await searchParams;
  const asParam = search?.as || '';
  const session = await requireStaff(asParam || 'ins');
  const membership = session.memberships.find(m => ['Insurance', 'BO', 'SM', 'Admin'].includes(m.role));
  if (!membership) redirect('/workspace');

  const { id } = await params;
  if (!uuid.test(id)) notFound();

  const [bookingRes, docsRes, paymentsRes, policyRes] = await Promise.all([
    session.client
      .from('bookings')
      .select('id,customer_id,state,revision,updated_at,so_name,data,deleted_at,branches(name),teams(name),sales_submissions(allocation_ref,allocated_at,allocator_name,sm_approved_at,sm_approver_name),bo_preparations(insurance_dispatched_at,insurance_completed_at,form20_data)')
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
      .select('id,status,policy_type,company_name,policy_number,idv_amount,premium_amount,policy_start_date,policy_end_date,nominee_name,nominee_relation,nominee_age,hypothecation_bank,add_ons,document_id,tally_ref,issued_at')
      .eq('booking_id', id)
      .maybeSingle(),
  ]);

  if (bookingRes.error || !bookingRes.data || bookingRes.data.deleted_at) {
    notFound();
  }

  const b = bookingRes.data;
  const docs = docsRes.data || [];
  const payments = paymentsRes.data || [];

  const rawPrep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
  const prep = rawPrep
    ? {
        insurance_dispatched_at: rawPrep.insurance_dispatched_at,
        insurance_completed_at: rawPrep.insurance_completed_at,
        form20_data: (rawPrep.form20_data ?? null) as Partial<Form20Data> | null,
      }
    : null;
  const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
  const data = bookingData(b.data);

  const advancePayment = payments.find(p => p.payment_type === 'booking_advance') ?? null;
  const aadhaarDoc = docs.find(d => d.kind === 'aadhaar' && d.status === 'ready') ?? null;
  const panDoc = docs.find(d => d.kind === 'pan' && d.status === 'ready') ?? null;
  const form20DocRaw = docs.find(d => d.kind === 'form20' && d.status === 'ready');
  const form20Doc = form20DocRaw ? { id: form20DocRaw.id, version: form20DocRaw.version } : null;
  const policyDocRaw = docs.find(d => d.kind === 'insurance_policy' && d.status === 'ready');
  const policyDoc = policyDocRaw ? { id: policyDocRaw.id, version: policyDocRaw.version } : null;

  return (
    <InsuranceSplitWorkspace
      booking={b}
      customerName={data.customer_name}
      bookingNumber={data.booking_number}
      modelName={data.model}
      suffixName={data.suffix_1}
      colourName={data.colour_1}
      submission={sub}
      advancePayment={advancePayment}
      aadhaarDoc={aadhaarDoc}
      panDoc={panDoc}
      form20Doc={form20Doc}
      policyDoc={policyDoc}
      prep={prep}
      policy={policyRes.data}
      asParam={asParam}
    />
  );
}
