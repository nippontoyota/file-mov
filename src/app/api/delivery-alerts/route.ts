import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/modules/identity/session';
import { uuid } from '@/lib/errors';

const AS_TO_ROLE: Record<string, string> = {
  so: 'SO',
  tl: 'TL',
  sm: 'SM',
  bo: 'BO',
  pdi: 'PDI',
  ins: 'Insurance',
  insurance: 'Insurance',
  acc: 'Accounts',
  accounts: 'Accounts',
  fin: 'Finance',
  finance: 'Finance',
  cashier: 'Cashier',
  ax: 'Accessories',
  accs: 'Accessories',
  accessories: 'Accessories',
  sec: 'Security',
  security: 'Security',
  admin: 'Admin',
};

function deskHrefForRole(role: string, bookingId: string, asParam: string): string {
  const qs = asParam ? `?as=${encodeURIComponent(asParam)}` : '';
  switch (role) {
    case 'PDI':
      return `/pdi/${bookingId}${qs || '?as=pdi'}`;
    case 'Accessories':
      return `/accessories/${bookingId}${qs || '?as=accessories'}`;
    case 'Accounts':
      return `/accounts/${bookingId}${qs || '?as=acc'}`;
    case 'BO':
      return `/back-office/${bookingId}${qs || '?as=bo'}`;
    case 'Insurance':
      return `/insurance/${bookingId}${qs || '?as=ins'}`;
    case 'Finance':
      return `/finance/${bookingId}${qs || '?as=fin'}`;
    case 'SM':
      return `/sales-manager?tab=gate_pass&as=${encodeURIComponent(asParam || 'sm')}`;
    case 'TL':
      return `/team-leader/${bookingId}${qs || '?as=tl'}`;
    case 'Security':
      return `/security/${bookingId}${qs || '?as=security'}`;
    default:
      return `/bookings/${bookingId}${qs}`;
  }
}

export async function GET(request: NextRequest) {
  try {
    const asParam = request.nextUrl.searchParams.get('as') || '';
    const session = await requireStaff(asParam || undefined);

    const mappedRole = AS_TO_ROLE[asParam.toLowerCase()];
    const activeMembership =
      (mappedRole && session.memberships.find(m => m.role === mappedRole)) ||
      session.memberships[0];
    if (!activeMembership) {
      return NextResponse.json({ alerts: [] });
    }

    const roleContext = (mappedRole || activeMembership.role).toUpperCase();
    const branchId = activeMembership.branch_id;
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    const [alertsRes, readsRes] = await Promise.all([
      session.client
        .from('delivery_schedule_alerts')
        .select('*')
        .eq('branch_id', branchId)
        .gte('created_at', sevenDaysAgo)
        .order('created_at', { ascending: false })
        .limit(12),
      session.client
        .from('delivery_schedule_alert_reads')
        .select('alert_id')
        .eq('staff_id', session.user.id)
        .eq('role_context', roleContext),
    ]);

    if (alertsRes.error || readsRes.error) {
      return NextResponse.json({ alerts: [] });
    }

    const ackedIds = new Set((readsRes.data || []).map(r => r.alert_id));
    const canonicalRole = mappedRole || activeMembership.role;

    const unread = (alertsRes.data || [])
      .filter(a => !ackedIds.has(a.id))
      .filter(a => {
        if (canonicalRole === 'Admin') return true;
        return Array.isArray(a.target_roles) && a.target_roles.includes(canonicalRole);
      })
      .map(a => ({
        id: a.id,
        bookingId: a.booking_id,
        orderNumber: a.order_number,
        customerName: a.customer_name,
        vehicleLabel: a.vehicle_label,
        vin: a.vin,
        previousDate: a.previous_date,
        newDate: a.new_date,
        deliveryTime: a.delivery_time,
        changeReason: a.change_reason,
        isTomorrow: a.is_tomorrow,
        changedByName: a.changed_by_name,
        createdAt: a.created_at,
        roleContext,
        deskHref: deskHrefForRole(canonicalRole, a.booking_id, asParam),
      }));

    return NextResponse.json({ alerts: unread });
  } catch {
    return NextResponse.json({ alerts: [] }, { status: 401 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      alertId?: string;
      asRole?: string;
    };
    const alertId = String(body.alertId || '').trim();
    const asRole = String(body.asRole || '').trim();
    if (!uuid.test(alertId)) {
      return NextResponse.json({ error: 'Invalid alert id' }, { status: 400 });
    }

    const session = await requireStaff(asRole || undefined);
    const mappedRole = AS_TO_ROLE[asRole.toLowerCase()];
    const activeMembership =
      (mappedRole && session.memberships.find(m => m.role === mappedRole)) ||
      session.memberships[0];
    const roleContext = (mappedRole || activeMembership?.role || 'DEFAULT').toUpperCase();

    const { error } = await session.client.rpc('acknowledge_delivery_schedule_alert', {
      p_alert_id: alertId,
      p_role_context: roleContext,
    });

    if (error) {
      return NextResponse.json({ error: 'Could not acknowledge alert' }, { status: 403 });
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
}
