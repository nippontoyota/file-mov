import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { TlCounterCheckWorkbench } from '@/components/team-leader/tl-counter-check-workbench';
import { bookingData } from '@/modules/bookings/fields';
import { fetchBranchDiscountCatalog } from '@/modules/bookings/discount-catalog.server';
import { uuid } from '@/lib/errors';

export const metadata: Metadata = {
  title: 'TL Document & Address Counter-Check | Nippon Toyota',
};

export default async function TeamLeaderFilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ as?: string }>;
}) {
  const { id } = await params;
  if (!uuid.test(id)) notFound();

  const search = await searchParams;
  const asParam = search.as || '';
  const session = await requireStaff(asParam || 'tl');

  const tlMembership = session.memberships.find((m) => ['TL', 'Admin'].includes(m.role));
  if (!tlMembership) redirect('/workspace');

  const [bookingRes, docsRes, paymentsRes, vcRes, deliveryRes] = await Promise.all([
    session.client
      .from('bookings')
      .select(
        'id,branch_id,customer_id,state,revision,updated_at,so_name,data,deleted_at,branches(name),teams(name),sales_submissions(received_at,tl_details_verified_at,tl_approved_at,tl_approver_name,tl_address_status,tl_address_notes,tl_aadhaar_status,tl_pan_status,tl_correction_summary,tl_checked_at,tl_confirmed_delivery_date,tl_special_request,tl_special_request_notes,tl_second_choice_model,tl_second_choice_suffix,tl_second_choice_colour,stock_block_unlocked_at,tl_block_triggered_at,tl_block_trigger_ref,stock_blocked_at,stock_block_ref,engine_no,allocation_ref,allocated_at,allocator_name,sm_approved_at,sm_approver_name,approved_discount,discount_items,sm_tkm_share,sm_nippon_share,discount_invoice_treatment,discount_invoice_deduction,discount_off_invoice,finance_type,outer_finance_bank,registration_stage1_data,registration_stage1_saved_at,registration_stage1_saved_by_name,registration_stage2_data,registration_stage2_saved_at,registration_stage2_saved_by_name,registration_edited_by_sm_name,registration_sent_to_tl_at,registration_sent_to_tl_by_name,registration_tl_verified_at,registration_tl_verifier_name,registration_tl_comments,registration_sent_to_sm_at,registration_sent_to_sm_by_name)',
      )
      .eq('id', id)
      .maybeSingle(),
    session.client
      .from('booking_documents')
      .select('id,kind,filename,status,version,mime_type')
      .eq('booking_id', id)
      .order('version', { ascending: false }),
    session.client
      .from('booking_payments')
      .select('id,amount,payment_method,payment_type,reference_no,status,receipt_no,created_at,proof_document_id,receipt_document_id')
      .eq('booking_id', id)
      .order('created_at', { ascending: false }),
    session.client
      .from('vehicle_change_requests')
      .select('id,booking_id,requested_by_name,prev_model,prev_suffix,prev_colour,prev_interior,new_model,new_suffix,new_colour,new_interior,reason,proof_document_id,created_at')
      .eq('booking_id', id)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    session.client
      .from('delivery_records')
      .select('sm_gate_pass_approved_at,sm_gate_pass_approved_by_name,sm_gate_pass_no,gate_pass_no')
      .eq('booking_id', id)
      .maybeSingle(),
  ]);

  if (bookingRes.error || !bookingRes.data || bookingRes.data.deleted_at) {
    notFound();
  }

  const b = bookingRes.data;
  const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
  const data = bookingData(b.data);

  const pendingVc = vcRes.data
    ? {
        ...vcRes.data,
        order_id: data.booking_number || b.customer_id || b.id.slice(0, 8),
        customer_name: data.customer_name || 'Customer',
      }
    : null;
  const discountMatrices = await fetchBranchDiscountCatalog(session.client, b.branch_id);

  return (
    <TlCounterCheckWorkbench
      key={`${b.id}:${b.revision}:${sub?.tl_block_trigger_ref || ''}:${sub?.tl_second_choice_model || ''}:${sub?.registration_sent_to_tl_at || ''}:${sub?.registration_tl_verified_at || ''}:${sub?.registration_sent_to_sm_at || ''}`}
      booking={b}
      data={data}
      sub={sub}
      documents={docsRes.data || []}
      payments={paymentsRes.data || []}
      pendingVehicleChange={pendingVc}
      discountMatrices={discountMatrices}
      delivery={deliveryRes.data}
      asParam={asParam}
    />
  );
}
