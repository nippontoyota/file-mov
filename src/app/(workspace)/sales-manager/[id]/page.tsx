import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { SmFileWorkbench } from '@/components/sales-manager/sm-file-workbench';
import { bookingData } from '@/modules/bookings/fields';
import {
  matchMonthlySchemeMatrix,
  normalizeSchemeRules,
  type SmMonthlyMatrixRow,
} from '@/modules/bookings/discounts';
import { getCurrentYearMonthIST } from '@/modules/team-leader/priority';
import { uuid } from '@/lib/errors';

export const metadata: Metadata = {
  title: 'SM Discount Review & Stock Match | Nippon Toyota',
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

  const [bookingRes, docsRes, paymentsRes, matricesRes, deliveryRes] = await Promise.all([
    session.client
      .from('bookings')
      .select('id,branch_id,customer_id,state,revision,updated_at,so_name,data,deleted_at,branches(name),teams(name),sales_submissions(allocation_ref,allocated_at,allocator_name,sm_approved_at,sm_approver_name,tl_approved_at,tl_confirmed_delivery_date,tl_special_request,tl_special_request_notes,tl_second_choice_model,tl_second_choice_suffix,tl_second_choice_colour,stock_block_unlocked_at,proposed_discount,approved_discount,discount_items,sm_tkm_share,sm_nippon_share,sm_authority_tier,sm_kitty_delta,sm_claim_proof_status,discount_invoice_treatment,discount_invoice_deduction,discount_off_invoice,discount_verified_at,discount_verifier_name,discount_remarks,stock_block_ref,stock_blocked_at,stock_block_source,engine_no,finance_type,outer_finance_bank,registration_stage1_data,registration_stage1_saved_at,registration_stage1_saved_by_name,registration_stage2_data,registration_stage2_saved_at,registration_stage2_saved_by_name,registration_edited_by_sm_at,registration_edited_by_sm_name,registration_sent_to_tl_at,registration_sent_to_tl_by_name,registration_tl_verified_at,registration_tl_verifier_name,registration_tl_comments,registration_sent_to_sm_at,registration_sent_to_sm_by_name)')
      .eq('id', id)
      .maybeSingle(),
    session.client
      .from('booking_documents')
      .select('id,kind,filename,status,version')
      .eq('booking_id', id)
      .order('version', { ascending: false }),
    session.client
      .from('booking_payments')
      .select('id,amount,payment_method,payment_type,reference_no,status,receipt_no,created_at,proof_document_id,receipt_document_id')
      .eq('booking_id', id)
      .order('created_at', { ascending: false }),
    session.client
      .from('sm_monthly_scheme_matrices')
      .select('*')
      .eq('branch_id', smMembership.branch_id)
      .eq('active', true)
      .order('month_ym', { ascending: false }),
    session.client
      .from('delivery_records')
      .select('status,financial_closure_at,sm_gate_pass_approved_at,sm_gate_pass_approved_by_name,sm_gate_pass_no,gate_pass_no')
      .eq('booking_id', id)
      .maybeSingle(),
  ]);

  if (bookingRes.error || !bookingRes.data || bookingRes.data.deleted_at) {
    notFound();
  }

  const b = bookingRes.data;
  const docs = docsRes.data || [];
  const payments = paymentsRes.data || [];
  const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
  const data = bookingData(b.data);
  const matrices: SmMonthlyMatrixRow[] = (matricesRes.data || []).map((m) => ({
    id: m.id,
    branch_id: m.branch_id,
    month_ym: m.month_ym,
    model: m.model,
    suffix: m.suffix || '',
    so_limit: Number(m.so_limit || 0),
    tl_limit: Number(m.tl_limit || 0),
    sm_limit: Number(m.sm_limit || 0),
    management_budget: Number(m.management_budget || 0),
    kitty_allowance: Number(m.kitty_allowance || 0),
    scheme_rules: normalizeSchemeRules(m.scheme_rules),
    notes: m.notes,
    active: Boolean(m.active),
    updated_by_name: m.updated_by_name,
    updated_at: m.updated_at,
  }));
  const matchedMatrix = matchMonthlySchemeMatrix(
    matrices,
    data.model,
    data.suffix_1,
    getCurrentYearMonthIST(),
  );

  const { data: stockEvents } = await session.client
    .from('stock_block_events')
    .select('id,order_id,vin_chassis,engine_no,block_ref,event_type,match_status,blocked_by_external,created_at')
    .eq('branch_id', b.branch_id)
    .or(
      data.booking_number
        ? `booking_id.eq.${b.id},order_id.ilike.${data.booking_number.trim()}`
        : `booking_id.eq.${b.id}`,
    )
    .order('created_at', { ascending: false })
    .limit(5);

  return (
    <>
      <SmFileWorkbench
        booking={b}
        data={data}
        sub={sub}
        delivery={deliveryRes.data}
        documents={docs}
        payments={payments}
        stockEvents={stockEvents || []}
        matchedMatrix={matchedMatrix}
        asParam={asParam}
      />
    </>
  );
}
