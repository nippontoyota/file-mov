import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { bookingData } from '@/modules/bookings/fields';
import { uuid } from '@/lib/errors';
import { FinanceFileDesk } from '@/components/finance/finance-file-desk';
import type { Form20Data } from '@/modules/back-office/form20-types';
import type { ExtraFormsDataMap } from '@/modules/back-office/extra-forms';

export const metadata: Metadata = { title: 'Finance File' };

export default async function FinanceFilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ as?: string }>;
}) {
  const search = await searchParams;
  const asParam = search?.as || '';
  const session = await requireStaff(asParam || 'fin');
  const finMembership = session.memberships.find(m => ['Finance', 'Admin'].includes(m.role));
  if (!finMembership) redirect('/workspace');

  const { id } = await params;
  if (!uuid.test(id)) notFound();

  const [
    bookingRes,
    docsRes,
    paymentsRes,
    policyRes,
    accountsRes,
    accessoriesRes,
    deliveryRes,
    ledgerRes,
  ] = await Promise.all([
    session.client
      .from('bookings')
      .select(`
        id,
        branch_id,
        customer_id,
        state,
        revision,
        so_name,
        data,
        deleted_at,
        branches(name),
        teams(name),
        sales_submissions(allocation_ref, allocated_at, allocator_name, sm_approved_at, sm_approver_name, approved_discount, ctdms_invoice_no, discount_items, sm_tkm_share, sm_nippon_share, discount_invoice_treatment, discount_invoice_deduction, discount_off_invoice, discount_verified_at, discount_verifier_name, discount_remarks, stock_block_ref, stock_blocked_at, engine_no, tl_special_request, tl_special_request_notes, finance_type, outer_finance_bank, tl_confirmed_delivery_date, registration_stage1_data, registration_stage1_saved_at, registration_stage1_saved_by_name, registration_stage2_data, registration_stage2_saved_at, registration_stage2_saved_by_name, registration_edited_by_sm_at, registration_edited_by_sm_name),
        bo_preparations(*)
      `)
      .eq('id', id)
      .maybeSingle(),
    session.client
      .from('booking_documents')
      .select('id,kind,filename,status,version')
      .eq('booking_id', id)
      .order('version', { ascending: false }),
    session.client
      .from('booking_payments')
      .select('id,amount,payment_method,payment_type,reference_no,receipt_no,status,proof_document_id,receipt_document_id,created_at,verified_at,forwarded_to_accounts_at,forwarded_by_name,finance_batch_ref')
      .eq('booking_id', id)
      .order('created_at', { ascending: false }),
    session.client
      .from('insurance_policies')
      .select('status,company_name,policy_number,premium_amount')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('accounts_records')
      .select('status,invoice_number,invoice_date,ex_showroom_amount,tcs_amount,road_tax_amount,fastag_security_deposit')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('accessories_records')
      .select('status,bill_number,total_bill_amount,profit_loss_amount')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('delivery_records')
      .select('status,gate_pass_no,sm_gate_pass_approved_at,sm_gate_pass_approved_by_name,sm_gate_pass_no,delivered_at,security_file_returned_at')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('finance_ledger_entries')
      .select('*')
      .eq('booking_id', id)
      .maybeSingle(),
  ]);

  if (bookingRes.error || !bookingRes.data || bookingRes.data.deleted_at) {
    notFound();
  }

  const b = bookingRes.data;
  const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
  const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
  const d = bookingData(b.data);

  let isMonthLocked = false;
  if (ledgerRes.data?.month_closed_ym) {
    const { data: closingRow } = await session.client
      .from('month_end_closings')
      .select('status')
      .eq('branch_id', b.branch_id)
      .eq('period_ym', ledgerRes.data.month_closed_ym)
      .maybeSingle();
    isMonthLocked = closingRow?.status === 'closed';
  }

  return (
    <FinanceFileDesk
      key={`${b.id}:${b.revision}:${ledgerRes.data?.finance_type || ''}:${ledgerRes.data?.outer_finance_bank || ''}:${ledgerRes.data?.updated_at || ''}`}
      booking={b}
      customerName={d.customer_name || 'Customer Booking'}
      bookingNumber={d.booking_number || ''}
      modelLine={[d.model, d.suffix_1, d.colour_1].filter(Boolean).join(' · ')}
      allocationRef={sub?.allocation_ref || ''}
      asParam={asParam || 'fin'}
      submission={sub}
      prep={prep}
      insurancePolicy={policyRes.data}
      accountsRecord={accountsRes.data}
      accessoriesRecord={accessoriesRes.data}
      deliveryRecord={deliveryRes.data}
      payments={paymentsRes.data || []}
      docs={docsRes.data || []}
      savedForm20={(prep?.form20_data as Partial<Form20Data> | null | undefined) ?? null}
      savedFormsData={(prep?.forms_data as ExtraFormsDataMap | null | undefined) ?? null}
      financeLedger={ledgerRes.data}
      isMonthLocked={isMonthLocked}
    />
  );
}
