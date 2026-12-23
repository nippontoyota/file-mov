import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@supabase/supabase-js';
import { CACHE_TAGS, invalidateTags } from '@/lib/cache-tags';
import { uuid } from '@/lib/errors';
import type { Database, Json } from '@/lib/database.types';

function verifyWebhookSecret(req: NextRequest): boolean {
  const configured = process.env.STOCK_BLOCK_WEBHOOK_SECRET;
  if (!configured) {
    return false;
  }
  const provided = req.headers.get('x-stock-block-secret') || '';
  const a = Buffer.from(configured, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!process.env.STOCK_BLOCK_WEBHOOK_SECRET) {
    return NextResponse.json(
      { error: 'Stock blocking webhook secret is not configured.' },
      { status: 503 }
    );
  }
  if (!verifyWebhookSecret(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const orderId = typeof body.order_id === 'string' ? body.order_id.trim() : '';
  const vin = typeof (body.vin ?? body.chassis_no) === 'string'
    ? String(body.vin ?? body.chassis_no).trim()
    : '';
  const eventType = typeof body.event_type === 'string' ? body.event_type.trim().toLowerCase() : 'blocked';
  const branchIdInput = typeof body.branch_id === 'string' ? body.branch_id.trim() : '';
  const branchNameInput = typeof body.branch_name === 'string' ? body.branch_name.trim() : '';

  if (!orderId) {
    return NextResponse.json({ error: 'order_id is required.' }, { status: 400 });
  }
  if (!['blocked', 'reallotted', 'released'].includes(eventType)) {
    return NextResponse.json({ error: 'event_type must be blocked, reallotted, or released.' }, { status: 400 });
  }
  if (eventType !== 'released' && !vin) {
    return NextResponse.json({ error: 'vin or chassis_no is required when blocking stock.' }, { status: 400 });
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

  let branchId = uuid.test(branchIdInput) ? branchIdInput : '';
  if (!branchId && branchNameInput) {
    const { data: br } = await svc
      .from('branches')
      .select('id')
      .ilike('name', `%${branchNameInput}%`)
      .limit(1)
      .maybeSingle();
    if (br?.id) branchId = br.id;
  }

  if (!branchId) {
    return NextResponse.json({ error: 'Valid branch_id or branch_name is required.' }, { status: 400 });
  }

  const { data, error } = await svc.rpc('ingest_stock_block_webhook', {
    p_branch: branchId,
    p_order_id: orderId,
    p_vin: vin || '',
    p_engine_no: typeof body.engine_no === 'string' ? body.engine_no : undefined,
    p_model: typeof body.model === 'string' ? body.model : undefined,
    p_suffix: typeof body.suffix === 'string' ? body.suffix : undefined,
    p_colour: typeof body.colour === 'string' ? body.colour : undefined,
    p_block_ref: typeof body.block_ref === 'string' ? body.block_ref : undefined,
    p_event_type: eventType,
    p_external_event_id: typeof body.external_event_id === 'string' ? body.external_event_id : undefined,
    p_blocked_by: typeof body.blocked_by === 'string' ? body.blocked_by : undefined,
    p_raw_payload: body as Json,
  });

  if (error) {
    return NextResponse.json({ error: error.message || 'Failed to apply stock block event.' }, { status: 400 });
  }

  const result = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  const bookingId = typeof result.booking_id === 'string' ? result.booking_id : null;

  invalidateTags(
    CACHE_TAGS.queues.bookings,
    CACHE_TAGS.queues.salesManager,
    CACHE_TAGS.queues.backOffice,
    CACHE_TAGS.queues.finance,
  );
  revalidatePath('/sales-manager');
  revalidatePath('/bookings');
  revalidatePath('/back-office');
  if (bookingId) {
    revalidatePath(`/sales-manager/${bookingId}`);
    revalidatePath(`/bookings/${bookingId}`);
    revalidatePath(`/back-office/${bookingId}`);
  }

  return NextResponse.json({ ok: true, ...result });
}

export async function GET(req: NextRequest) {
  if (!process.env.STOCK_BLOCK_WEBHOOK_SECRET) {
    return NextResponse.json(
      { error: 'Stock blocking webhook secret is not configured.' },
      { status: 503 },
    );
  }
  if (!verifyWebhookSecret(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const branchId = req.nextUrl.searchParams.get('branch_id')?.trim() || '';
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

  let query = svc
    .from('bookings')
    .select(
      'id,branch_id,state,so_name,data,updated_at,sales_submissions!inner(tl_approved_at,tl_approver_name,tl_confirmed_delivery_date,tl_special_request,tl_special_request_notes,tl_second_choice_model,tl_second_choice_suffix,tl_second_choice_colour,stock_block_unlocked_at,tl_block_triggered_at,tl_block_trigger_ref,allocation_ref)',
    )
    .eq('state', 'sm_review')
    .is('deleted_at', null)
    .not('sales_submissions.stock_block_unlocked_at', 'is', null)
    .order('updated_at', { ascending: false })
    .limit(200);

  if (branchId && uuid.test(branchId)) {
    query = query.eq('branch_id', branchId);
  }

  const { data: rows, error } = await query;
  if (error) {
    return NextResponse.json({ error: 'Could not query block-unlocked orders.' }, { status: 500 });
  }

  const orders = (rows || []).map((r) => {
    const d = (r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : {}) as Record<string, string>;
    const sub = Array.isArray(r.sales_submissions) ? r.sales_submissions[0] : r.sales_submissions;
    return {
      booking_id: r.id,
      branch_id: r.branch_id,
      order_id: d.booking_number || '',
      customer_name: d.customer_name || '',
      mobile: d.mobile || '',
      so_name: r.so_name,
      primary_choice: {
        model: d.model || '',
        suffix: d.suffix_1 || '',
        colour: d.colour_1 || '',
      },
      second_choice: {
        model: sub?.tl_second_choice_model || '',
        suffix: sub?.tl_second_choice_suffix || '',
        colour: sub?.tl_second_choice_colour || '',
      },
      confirmed_delivery_date: sub?.tl_confirmed_delivery_date || d.likely_delivery_date || null,
      special_request: Boolean(sub?.tl_special_request),
      special_request_notes: sub?.tl_special_request_notes || '',
      stock_block_unlocked_at: sub?.stock_block_unlocked_at || null,
      tl_block_triggered_at: sub?.tl_block_triggered_at || null,
      tl_block_trigger_ref: sub?.tl_block_trigger_ref || null,
      tl_approver_name: sub?.tl_approver_name || '',
      allocation_ref: sub?.allocation_ref || null,
    };
  });

  return NextResponse.json({ ok: true, count: orders.length, orders });
}
