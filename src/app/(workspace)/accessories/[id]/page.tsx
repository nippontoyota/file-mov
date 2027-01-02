import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { bookingData } from '@/modules/bookings/fields';
import { uuid } from '@/lib/errors';
import type { RegistrationStage1Data } from '@/modules/bookings/registration';
import type { Form20Data } from '@/modules/back-office/form20-types';
import { AccessoriesFileWorkbench } from '@/components/accessories/accessories-file-workbench';

export const metadata: Metadata = { title: 'Accessories' };

export default async function AccessoriesFilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ as?: string }>;
}) {
  const { id } = await params;
  if (!uuid.test(id)) notFound();

  const search = searchParams ? await searchParams : {};
  const asParam = search.as || '';
  const session = await requireStaff(asParam || 'accessories');
  const membership = session.memberships.find(m =>
    ['Accessories', 'BO', 'SM', 'Accounts', 'Admin'].includes(m.role),
  );
  if (!membership) redirect('/workspace');

  const [bookingRes, accessoriesRes, billDocRes, deliveryRes] = await Promise.all([
    session.client
      .from('bookings')
      .select(
        'id,state,revision,deleted_at,data,branches(name),sales_submissions(allocation_ref,engine_no,tl_confirmed_delivery_date,tl_special_request,tl_special_request_notes,registration_stage1_data),bo_preparations(*)',
      )
      .eq('id', id)
      .maybeSingle(),
    session.client.from('accessories_records').select('*').eq('booking_id', id).maybeSingle(),
    session.client
      .from('booking_documents')
      .select('id')
      .eq('booking_id', id)
      .eq('kind', 'accessories_bill')
      .eq('status', 'ready')
      .order('version', { ascending: false })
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
  const parsed = bookingData(b.data);
  const sub = Array.isArray(b.sales_submissions) ? b.sales_submissions[0] : b.sales_submissions;
  const prep = Array.isArray(b.bo_preparations) ? b.bo_preparations[0] : b.bo_preparations;
  const s1 = (sub?.registration_stage1_data || null) as Partial<RegistrationStage1Data> | null;
  const f20 = (prep?.form20_data || null) as Partial<Form20Data> | null;

  const roleSet = new Set(session.memberships.map(m => m.role));
  const effectiveRole = asParam === 'accessories' || asParam === 'accs' || asParam === 'ax' ? 'Accessories' : membership.role;
  const canEdit = effectiveRole === 'Accessories' || roleSet.has('Accessories') || roleSet.has('Admin');
  const canSignMargin = canEdit || roleSet.has('SM');

  return (
    <AccessoriesFileWorkbench
      bookingId={b.id}
      revision={b.revision}
      customerName={s1?.customer_name || parsed.customer_name || 'Customer'}
      customerPhone={s1?.mobile_aadhaar || parsed.mobile || s1?.mobile_fastag || ''}
      orderId={parsed.booking_number || b.id.slice(0, 8)}
      carModel={s1?.model || parsed.model || ''}
      suffix={s1?.suffix || parsed.suffix_1 || ''}
      colour={s1?.colour || parsed.colour_1 || ''}
      allocationRef={sub?.allocation_ref || f20?.chassis_no || null}
      engineNo={sub?.engine_no || f20?.engine_no || null}
      specialRequest={Boolean(sub?.tl_special_request)}
      specialRequestNotes={sub?.tl_special_request_notes || null}
      deliveryDate={s1?.delivery_date || sub?.tl_confirmed_delivery_date || parsed.likely_delivery_date || null}
      boFinalisedByName={prep?.bo_stage1_finalised_by_name || null}
      dispatchedAt={prep?.accessories_dispatched_at || null}
      sentToAccountsAt={prep?.accessories_sent_to_accounts_at || accessoriesRes.data?.bo_forwarded_at || null}
      sentToAccountsByName={prep?.accessories_sent_to_accounts_by_name || null}
      asParam={asParam || undefined}
      canEdit={canEdit}
      canSignMargin={canSignMargin}
      accessories={accessoriesRes.data}
      delivery={deliveryRes.data}
      billDoc={billDocRes.data ?? null}
    />
  );
}
