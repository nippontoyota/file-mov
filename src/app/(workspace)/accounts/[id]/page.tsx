import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { AccountsSplitWorkspace } from '@/components/accounts/accounts-split-workspace';
import { bookingData } from '@/modules/bookings/fields';
import { uuid } from '@/lib/errors';
import type { Form20Data } from '@/modules/back-office/form20-types';

export const metadata: Metadata = { title: 'Accounts File' };

export default async function AccountsFilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ as?: string }>;
}) {
  const search = await searchParams;
  const asParam = search?.as || '';
  const session = await requireStaff(asParam || 'acc');
  const membership = session.memberships.find(m => ['Accounts', 'BO', 'SM', 'Admin'].includes(m.role));
  if (!membership) redirect('/workspace');

  const { id } = await params;
  if (!uuid.test(id)) notFound();

  const [bookingRes, docsRes, paymentsRes, policyRes, accountsRes, accessoriesRes, deliveryRes, ledgerRes] = await Promise.all([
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
      .select('id,amount,payment_method,payment_type,reference_no,status,receipt_no,created_at,forwarded_to_accounts_at,forwarded_by_name,finance_batch_ref,proof_document_id,receipt_document_id')
      .eq('booking_id', id)
      .order('created_at', { ascending: false }),
    session.client
      .from('insurance_policies')
      .select('*')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('accounts_records')
      .select('id,status,invoice_number,invoice_date,ex_showroom_amount,tcs_amount,total_invoice_amount,invoice_document_id,tally_voucher_no,tally_entry_date,tally_narration,fastag_tag_id,fastag_bank,fastag_security_deposit,fastag_wallet_balance,fastag_mobile,fastag_portal_ref,fastag_remarks,fastag_document_id,road_tax_receipt_no,road_tax_amount,road_tax_payment_mode,road_tax_paid_date,road_tax_document_id')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('accessories_records')
      .select('id,status,bill_number,total_bill_amount,profit_loss_amount,margin_signed')
      .eq('booking_id', id)
      .maybeSingle(),
    session.client
      .from('delivery_records')
      .select('id,status,financial_closure_at,financial_closure_notes,sm_gate_pass_approved_at,sm_gate_pass_approved_by_name,sm_gate_pass_no,sm_gate_pass_notes,gate_pass_no,delivered_at,security_file_returned_at,archived_at,archive_location')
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
  const docs = docsRes.data || [];
  const payments = paymentsRes.data || [];

  const rawPrep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
  const prep = rawPrep
    ? {
        accounts_dispatched_at: rawPrep.accounts_dispatched_at,
        accounts_returned_at: rawPrep.accounts_returned_at,
        vahan_docs_verified_at: rawPrep.vahan_docs_verified_at,
        road_tax_dispatched_at: rawPrep.road_tax_dispatched_at,
        accounts_completed_at: rawPrep.accounts_completed_at,
        pdi_dispatched_at: rawPrep.pdi_dispatched_at,
        pdi_status: rawPrep.pdi_status,
        pdi_completed_at: rawPrep.pdi_completed_at,
        pdi_sent_to_accounts_at: rawPrep.pdi_sent_to_accounts_at,
        pdi_sent_to_accounts_by_name: rawPrep.pdi_sent_to_accounts_by_name,
        accessories_dispatched_at: rawPrep.accessories_dispatched_at,
        accessories_completed_at: rawPrep.accessories_completed_at,
        accessories_sent_to_accounts_at: rawPrep.accessories_sent_to_accounts_at,
        accessories_sent_to_accounts_by_name: rawPrep.accessories_sent_to_accounts_by_name,
        rto_completed_at: rawPrep.rto_completed_at,
        rto_registration_no: rawPrep.rto_registration_no,
        reg_completed_at: rawPrep.reg_completed_at,
        reg_completion_mode: rawPrep.reg_completion_mode,
        vahan_app_no: rawPrep.vahan_app_no,
        vahan_entered_at: rawPrep.vahan_entered_at,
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
  const saleLetterDocRaw = docs.find(d => d.kind === 'sale_letter' && d.status === 'ready');
  const saleLetterDoc = saleLetterDocRaw ? { id: saleLetterDocRaw.id, version: saleLetterDocRaw.version } : null;
  const disclaimerDocRaw = docs.find(d => d.kind === 'disclaimer' && d.status === 'ready');
  const disclaimerDoc = disclaimerDocRaw ? { id: disclaimerDocRaw.id, version: disclaimerDocRaw.version } : null;
  const vahanAckDocRaw = docs.find(d => d.kind === 'vahan_ack' && d.status === 'ready');
  const vahanAckDoc = vahanAckDocRaw ? { id: vahanAckDocRaw.id, version: vahanAckDocRaw.version } : null;
  const invoiceDocRaw = docs.find(d => d.kind === 'vehicle_invoice' && d.status === 'ready');
  const invoiceDoc = invoiceDocRaw ? { id: invoiceDocRaw.id, version: invoiceDocRaw.version, filename: invoiceDocRaw.filename } : null;
  const fastagDocRaw = docs.find(d => d.kind === 'fastag_document' && d.status === 'ready');
  const fastagDoc = fastagDocRaw ? { id: fastagDocRaw.id, version: fastagDocRaw.version, filename: fastagDocRaw.filename } : null;
  const roadTaxDocRaw = docs.find(d => d.kind === 'road_tax_receipt' && d.status === 'ready');
  const roadTaxDoc = roadTaxDocRaw ? { id: roadTaxDocRaw.id, version: roadTaxDocRaw.version, filename: roadTaxDocRaw.filename } : null;

  return (
    <AccountsSplitWorkspace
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
      form20Doc={form20Doc}
      policyDoc={policyDoc}
      saleLetterDoc={saleLetterDoc}
      disclaimerDoc={disclaimerDoc}
      vahanAckDoc={vahanAckDoc}
      invoiceDoc={invoiceDoc}
      fastagDoc={fastagDoc}
      roadTaxDoc={roadTaxDoc}
      prep={prep}
      policy={policyRes.data}
      accounts={accountsRes.data}
      accessories={accessoriesRes.data}
      delivery={deliveryRes.data}
      financeLedger={ledgerRes.data}
      docs={docs}
      asParam={asParam}
    />
  );
}
