import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@supabase/supabase-js';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';
import { uuid } from '@/lib/errors';
import type { Database, Json } from '@/lib/database.types';

function verifyCtdmsSecret(req: NextRequest): boolean {
  const configured = process.env.CTDMS_WEBHOOK_SECRET;
  if (!configured) return false;
  const provided = req.headers.get('x-ctdms-secret') || '';
  const a = Buffer.from(configured, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function asStr(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

export async function POST(req: NextRequest) {
  if (!process.env.CTDMS_WEBHOOK_SECRET) {
    return NextResponse.json(
      { error: 'CTDMS webhook secret is not configured.' },
      { status: 503 },
    );
  }
  if (!verifyCtdmsSecret(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    return NextResponse.json({ error: 'Database service unavailable.' }, { status: 503 });
  }

  const schema = (process.env.NEXT_PUBLIC_SUPABASE_SCHEMA || process.env.SUPABASE_SCHEMA || 'public') as 'public';
  const svc = createClient<Database>(url, serviceKey, {
    db: { schema },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const ordersList = Array.isArray(body.orders)
    ? (body.orders as Record<string, unknown>[])
    : [body];

  if (ordersList.length === 0 || ordersList.length > 200) {
    return NextResponse.json({ error: 'Provide between 1 and 200 orders.' }, { status: 400 });
  }

  const defaultBranchId = asStr(body.branch_id);
  const defaultBranchName = asStr(body.branch_name);

  let resolvedDefaultBranch = defaultBranchId && uuid.test(defaultBranchId) ? defaultBranchId : '';
  if (!resolvedDefaultBranch && defaultBranchName) {
    const { data: br } = await svc
      .from('branches')
      .select('id')
      .ilike('name', `%${defaultBranchName}%`)
      .limit(1)
      .maybeSingle();
    if (br?.id) resolvedDefaultBranch = br.id;
  }

  const syncedIds: string[] = [];

  for (const item of ordersList) {
    const orderId = asStr(item.order_id ?? item.booking_number);
    if (!orderId) {
      return NextResponse.json({ error: 'Each CTDMS order requires order_id.' }, { status: 400 });
    }

    const itemBranchId = asStr(item.branch_id);
    const itemBranchName = asStr(item.branch_name);
    let branchId = itemBranchId && uuid.test(itemBranchId) ? itemBranchId : resolvedDefaultBranch;

    if (!branchId && itemBranchName) {
      const { data: br } = await svc
        .from('branches')
        .select('id')
        .ilike('name', `%${itemBranchName}%`)
        .limit(1)
        .maybeSingle();
      if (br?.id) branchId = br.id;
    }

    if (!branchId) {
      return NextResponse.json({ error: `Valid branch_id or branch_name is required for Order ${orderId}.` }, { status: 400 });
    }

    const rawDate = asStr(item.booking_date);
    const bookingDate = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : undefined;

    const { data, error } = await svc.rpc('ingest_ctdms_order_webhook', {
      p_branch: branchId,
      p_order_id: orderId,
      p_customer_name: asStr(item.customer_name),
      p_communication_address: asStr(item.communication_address ?? item.address),
      p_contact_person: asStr(item.contact_person ?? item.customer_name),
      p_pin: asStr(item.pin),
      p_mobile: asStr(item.mobile),
      p_email: asStr(item.email),
      p_booking_date: bookingDate,
      p_model: asStr(item.model),
      p_suffix: asStr(item.suffix ?? item.suffix_1),
      p_colour: asStr(item.colour ?? item.colour_1),
      p_interior_colour: asStr(item.interior_colour),
      p_gst_billing: asStr(item.gst_billing),
      p_registration_type: asStr(item.registration_type),
      p_customer_code: asStr(item.customer_code),
      p_enquiry_number: asStr(item.enquiry_number),
      p_tl_name: asStr(item.tl_name),
      p_so_name: asStr(item.so_name),
      p_raw_payload: item as Json,
    });

    if (error || !data) {
      return NextResponse.json(
        { error: error?.message || `Failed to ingest CTDMS order ${orderId}.` },
        { status: 400 },
      );
    }

    syncedIds.push(data);
  }

  invalidateTags(CACHE_TAGS.queues.bookings, CACHE_TAGS.suggestions);
  revalidatePath('/bookings/new');
  revalidatePath('/bookings');

  return NextResponse.json({ ok: true, count: syncedIds.length, ids: syncedIds });
}
