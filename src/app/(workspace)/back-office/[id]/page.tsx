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
  const initialTab = (
    search?.tab === 'stage1' ||
    search?.tab === 'pdi' ||
    search?.tab === 'vahan' ||
    search?.tab === 'forms' ||
    search?.tab === 'form20'
  )
    ? search.tab
    : undefined;

  const [bookingRes, docsRes, paymentsRes, insuranceRes, accountsRes, accessoriesRes, deliveryRes] = await Promise.all([
    session.client
      .from('bookings')
      .select('id,customer_id,state,revision,updated_at,so_name,data,deleted_at,branches(name),teams(name),sales_submissions(allocation_ref,allocated_at,allocator_name,sm_approved_at,sm_approver_name,approved_discount,ctdms_invoice_no,discount_items,sm_tkm_share,sm_nippon_share,discount_invoice_treatment,discount_invoice_deduction,discount_off_invoice,discount_verified_at,discount_verifier_name,discount_remarks,stock_block_ref,stock_blocked_at,engine_no,tl_special_request,tl_special_request_notes,finance_type,outer_finance_bank,tl_confirmed_delivery_date,registration_stage1_data,registration_stage1_saved_at,registration_stage1_saved_by_name,registration_stage2_data,registration_stage2_saved_at,registration_stage2_saved_by_name,registration_edited_by_sm_at,registration_edited_by_sm_name),bo_preparations(*)')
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
      .select('id,status,policy_number,issued_at,company_name,premium_amount,idv_amount,policy_start_date,policy_end_date,insurance_channel,external_reason,external_notes,policy_tenure_type,coverage_type,margin_amount,pa_cover,document_id')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('accounts_records')
      .select('id,status,invoice_number,invoice_date,invoiced_at,ex_showroom_amount,tcs_amount,total_invoice_amount,tally_voucher_no,tally_entry_date,fastag_tag_id,fastag_bank,fastag_security_deposit,road_tax_receipt_no,road_tax_amount,road_tax_paid_date,road_tax_recorded_at')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('accessories_records')
      .select('id,status,bill_number,total_bill_amount,profit_loss_amount,billed_at')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('delivery_records')
      .select('id,status,gate_pass_no,sm_gate_pass_approved_at,sm_gate_pass_approved_by_name,sm_gate_pass_no,delivered_at,security_file_returned_at')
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
      payments={payments}
      aadhaarDoc={aadhaarDoc}
      panDoc={panDoc}
      prep={prep}
      docs={docs}
      insurancePolicy={insuranceRes.data}
      accountsRecord={accountsRes.data}
      accessoriesRecord={accessoriesRes.data}
      deliveryRecord={deliveryRes.data}
      initialTab={initialTab}
    />
  );
}
