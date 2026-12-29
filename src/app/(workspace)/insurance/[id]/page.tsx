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
      .select('id,customer_id,state,revision,updated_at,so_name,data,deleted_at,branches(name),teams(name),sales_submissions(allocation_ref,allocated_at,allocator_name,sm_approved_at,sm_approver_name,ctdms_invoice_no,approved_discount,discount_items,sm_tkm_share,sm_nippon_share,discount_invoice_treatment,discount_invoice_deduction,discount_off_invoice,discount_verified_at,discount_verifier_name,discount_remarks,stock_block_ref,stock_blocked_at,engine_no,tl_special_request,tl_special_request_notes,finance_type,outer_finance_bank,tl_confirmed_delivery_date,registration_stage1_data,registration_stage1_saved_at,registration_stage1_saved_by_name,registration_stage2_data,registration_stage2_saved_at,registration_stage2_saved_by_name,registration_edited_by_sm_at,registration_edited_by_sm_name),bo_preparations(insurance_dispatched_at,insurance_completed_at,bo_stage1_finalised_at,bo_stage1_finalised_by_name,form20_data)')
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
      .select('id,status,company_name,policy_number,idv_amount,premium_amount,document_id,tally_ref,issued_at,insurance_channel,external_reason,external_notes,policy_tenure_type,coverage_type,margin_amount,pa_cover')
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
  const customerPhotoDoc = docs.find(d => d.kind === 'customer_photo' && d.status === 'ready') ?? null;
  const dlDoc = docs.find(d => d.kind === 'driving_licence' && d.status === 'ready') ?? null;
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
      payments={payments}
      aadhaarDoc={aadhaarDoc}
      panDoc={panDoc}
      customerPhotoDoc={customerPhotoDoc}
      dlDoc={dlDoc}
      form20Doc={form20Doc}
      policyDoc={policyDoc}
      prep={prep}
      policy={policyRes.data}
      docs={docs}
      asParam={asParam}
    />
  );
}
