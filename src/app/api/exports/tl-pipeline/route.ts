import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireStaff } from '@/modules/identity/session';
import { bookingData } from '@/modules/bookings/fields';
import { buildCsvText, buildXlsxBuffer } from '@/lib/excel-xlsx';
import { verifyExcelFeedToken } from '@/lib/excel-feed-token';
import {
  compareBlockingPriority,
  getCurrentYearMonthIST,
  getDeliveryBlockingPriority,
} from '@/modules/team-leader/priority';
import { uuid } from '@/lib/errors';
import type { Database, Json } from '@/lib/database.types';

interface FeedSubmission {
  tl_details_verified_at?: string | null;
  tl_approved_at?: string | null;
  tl_approver_name?: string | null;
  tl_confirmed_delivery_date?: string | null;
  tl_special_request?: boolean | null;
  tl_special_request_notes?: string | null;
  tl_second_choice_model?: string | null;
  tl_second_choice_suffix?: string | null;
  tl_second_choice_colour?: string | null;
  stock_block_unlocked_at?: string | null;
  tl_block_triggered_at?: string | null;
  tl_block_trigger_ref?: string | null;
  allocation_ref?: string | null;
  stock_blocked_at?: string | null;
}

interface FeedPayment {
  amount?: number | string | null;
  status?: string | null;
  payment_type?: string | null;
  receipt_no?: string | null;
}

interface NormalizedFeedItem {
  id: string;
  state: string;
  so_name: string | null;
  data: Json;
  updated_at: string;
  team_name: string | null;
  sub: FeedSubmission | null;
  payments: FeedPayment[];
}

function stageLabel(state: string, sub?: FeedSubmission | null): string {
  if (state === 'draft') return 'SO Draft';
  if (state === 'cashier_review') return 'With Cashier';
  if (state === 'tl_review') return 'Pending TL Call';
  if (state === 'sm_review') {
    if (sub?.allocation_ref) return 'VIN Blocked · SM Review';
    if (sub?.tl_block_triggered_at) return 'Block Triggered · Stock Blocking';
    if (sub?.stock_block_unlocked_at || sub?.tl_approved_at) return 'Verified by TL · Block Unlocked';
    return 'With SM';
  }
  if (state === 'allocated') return 'VIN Allocated · Balance Needed';
  if (state === 'bo_review') return 'With Back Office';
  if (state === 'archived') return 'Archived';
  return state;
}

export async function GET(req: NextRequest) {
  const format = (req.nextUrl.searchParams.get('format') || 'xlsx').toLowerCase();
  const branchParam = req.nextUrl.searchParams.get('branch')?.trim() || '';
  const teamParam = req.nextUrl.searchParams.get('team')?.trim() || 'all';
  const tokenParam = req.nextUrl.searchParams.get('token')?.trim() || '';
  const asParam = req.nextUrl.searchParams.get('as')?.trim() || '';

  let items: NormalizedFeedItem[] = [];

  if (tokenParam) {
    if (!uuid.test(branchParam)) {
      return NextResponse.json({ error: 'Invalid branch parameter.' }, { status: 400 });
    }
    const cleanTeam = teamParam && teamParam !== 'all' ? (uuid.test(teamParam) ? teamParam : null) : 'all';
    if (!cleanTeam) {
      return NextResponse.json({ error: 'Invalid team parameter.' }, { status: 400 });
    }
    if (!verifyExcelFeedToken(tokenParam, branchParam, cleanTeam)) {
      return NextResponse.json({ error: 'Unauthorized Excel auto-link token.' }, { status: 401 });
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceKey) {
      return NextResponse.json({ error: 'Service unavailable.' }, { status: 503 });
    }
    const schema = (process.env.NEXT_PUBLIC_SUPABASE_SCHEMA || process.env.SUPABASE_SCHEMA || 'public') as 'public';
    const svc = createClient<Database>(url, serviceKey, {
      db: { schema },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data, error } = await svc.rpc('export_tl_pipeline_feed', {
      p_branch: branchParam,
      p_team: cleanTeam === 'all' ? undefined : cleanTeam,
    });
    if (error) {
      return NextResponse.json({ error: 'Could not load pipeline feed.' }, { status: 500 });
    }
    items = Array.isArray(data) ? (data as unknown as NormalizedFeedItem[]) : [];
  } else {
    let session;
    try {
      session = await requireStaff(asParam || 'tl');
    } catch {
      return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });
    }

    const tlScope = session.memberships.find((m) =>
      ['TL', 'SM', 'Finance', 'Admin'].includes(m.role),
    );
    if (!tlScope) {
      return NextResponse.json({ error: 'Team Leader / Manager role required.' }, { status: 403 });
    }

    const teamFilter = tlScope.role === 'TL' && tlScope.team_id ? tlScope.team_id : null;
    let query = session.client
      .from('bookings')
      .select(
        `
        id,
        state,
        customer_id,
        so_name,
        data,
        updated_at,
        teams(name),
        sales_submissions(
          tl_details_verified_at,
          tl_approved_at,
          tl_approver_name,
          tl_confirmed_delivery_date,
          tl_special_request,
          tl_special_request_notes,
          tl_second_choice_model,
          tl_second_choice_suffix,
          tl_second_choice_colour,
          stock_block_unlocked_at,
          tl_block_triggered_at,
          tl_block_trigger_ref,
          allocation_ref,
          stock_blocked_at
        ),
        booking_payments(amount, status, payment_type, receipt_no)
      `,
      )
      .eq('branch_id', tlScope.branch_id)
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
      .limit(500);

    if (teamFilter) {
      query = query.eq('team_id', teamFilter);
    }

    const { data: rows, error } = await query;
    if (error) {
      return NextResponse.json({ error: 'Could not load pipeline rows.' }, { status: 500 });
    }

    items = (rows || []).map((r) => {
      const sub = Array.isArray(r.sales_submissions) ? r.sales_submissions[0] : r.sales_submissions;
      const teamObj = Array.isArray(r.teams) ? r.teams[0] : r.teams;
      const pays = Array.isArray(r.booking_payments) ? r.booking_payments : [];
      return {
        id: r.id,
        state: r.state,
        so_name: r.so_name,
        data: r.data,
        updated_at: r.updated_at,
        team_name: teamObj?.name || '',
        sub: sub || null,
        payments: pays,
      };
    });
  }

  const headers = [
    'Order ID',
    'Customer Name',
    'Mobile No',
    'Sales Officer',
    'Team',
    'Blocking Priority',
    'Stage / Block Status',
    'Choice 1 Model',
    'Choice 1 Suffix',
    'Choice 1 Colour',
    '2nd Choice Model',
    '2nd Choice Suffix',
    '2nd Choice Colour',
    'SO Likely Delivery Date',
    'TL Confirmed Delivery Date',
    'Special Request',
    'Special Request Notes',
    'Verified by TL',
    'Block Trigger Ref',
    'Blocked VIN',
    'Advance Verified (Rs)',
    'Advance Receipt No',
    'Booking Date',
    'Last Updated',
  ];

  const currentMonthKey = getCurrentYearMonthIST();
  const mappedRows = items
    .map((b) => {
      const d = bookingData(b.data);
      const sub = b.sub;
      const pays = b.payments || [];
      const advVerified = pays
        .filter((p) => p.payment_type === 'booking_advance' && p.status === 'verified')
        .reduce((sum, p) => sum + Number(p.amount || 0), 0);
      const advRcpt = pays.find((p) => p.payment_type === 'booking_advance' && p.receipt_no)?.receipt_no || '';
      const deliveryDate = sub?.tl_confirmed_delivery_date || d.likely_delivery_date || '';
      const priority = getDeliveryBlockingPriority(
        {
          deliveryDate,
          hasAllocation: Boolean(sub?.allocation_ref),
        },
        currentMonthKey,
      );

      return {
        priority,
        specialRequest: Boolean(sub?.tl_special_request),
        blockTriggered: Boolean(sub?.tl_block_triggered_at),
        updatedAt: b.updated_at,
        row: {
          order_id: d.booking_number || '',
          customer_name: d.customer_name || '',
          mobile: d.mobile || '',
          so_name: b.so_name || '',
          team: b.team_name || '',
          blocking_priority: priority.label,
          stage: stageLabel(b.state, sub),
          choice1_model: d.model || '',
          choice1_suffix: d.suffix_1 || '',
          choice1_colour: d.colour_1 || '',
          second_model: sub?.tl_second_choice_model || d.model_2 || '',
          second_suffix: sub?.tl_second_choice_suffix || d.suffix_2 || '',
          second_colour: sub?.tl_second_choice_colour || d.colour_2 || '',
          so_delivery_date: d.likely_delivery_date || '',
          delivery_date: deliveryDate,
          special_request: sub?.tl_special_request ? 'Yes' : 'No',
          special_request_notes: sub?.tl_special_request_notes || d.special_request || '',
          verified_by_tl: sub?.tl_approved_at ? 'Signed' : 'Pending',
          block_trigger_ref: sub?.tl_block_trigger_ref || '',
          vin: sub?.allocation_ref || '',
          advance_verified: advVerified,
          receipt_no: advRcpt,
          booking_date: d.booking_date || '',
          updated_at: new Date(b.updated_at).toISOString(),
        },
      };
    })
    .sort(compareBlockingPriority);

  const urgentMonthCount = mappedRows.filter((r) => r.priority.isUrgentMonth).length;
  const exportRows = mappedRows.map((entry) => entry.row);

  if (format === 'json') {
    return NextResponse.json(
      {
        ok: true,
        generated_at: new Date().toISOString(),
        metrics: {
          total_bookings: exportRows.length,
          pending_tl_call: items.filter((r) => r.state === 'tl_review').length,
          verified_by_tl: exportRows.filter((r) => r.verified_by_tl === 'Signed').length,
          this_month_blocking_priority: urgentMonthCount,
          block_triggered: exportRows.filter((r) => Boolean(r.block_trigger_ref || r.vin)).length,
          special_requests: exportRows.filter((r) => r.special_request === 'Yes').length,
        },
        rows: exportRows,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const sheetRows = exportRows.map((r) => [
    r.order_id,
    r.customer_name,
    r.mobile,
    r.so_name,
    r.team,
    r.blocking_priority,
    r.stage,
    r.choice1_model,
    r.choice1_suffix,
    r.choice1_colour,
    r.second_model,
    r.second_suffix,
    r.second_colour,
    r.so_delivery_date,
    r.delivery_date,
    r.special_request,
    r.special_request_notes,
    r.verified_by_tl,
    r.block_trigger_ref,
    r.vin,
    r.advance_verified,
    r.receipt_no,
    r.booking_date,
    r.updated_at,
  ]);

  if (format === 'csv') {
    const csv = buildCsvText(headers, sheetRows);
    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="nippon-tl-pipeline.csv"',
        'Cache-Control': 'no-store',
      },
    });
  }

  const metricsHeaders = ['Metric', 'Value', 'Generated At'];
  const metricsRows = [
    ['Total Bookings', exportRows.length, new Date().toISOString()],
    ['Pending TL Call / Verification', items.filter((r) => r.state === 'tl_review').length, ''],
    ['Verified & Signed by TL', exportRows.filter((r) => r.verified_by_tl === 'Signed').length, ''],
    ['This Month / Overdue Blocking Priority', urgentMonthCount, ''],
    ['Vehicle Block Triggered / VIN Blocked', exportRows.filter((r) => Boolean(r.block_trigger_ref || r.vin)).length, ''],
    ['Special Requests (Yes)', exportRows.filter((r) => r.special_request === 'Yes').length, ''],
    ['Advance Receipts Verified (Rs)', exportRows.reduce((s, r) => s + Number(r.advance_verified || 0), 0), ''],
  ];

  const xlsxBuf = buildXlsxBuffer([
    { name: 'TL Pipeline', headers, rows: sheetRows },
    { name: 'Flow Metrics', headers: metricsHeaders, rows: metricsRows },
  ]);

  return new NextResponse(new Uint8Array(xlsxBuf), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="nippon-tl-pipeline.xlsx"',
      'Cache-Control': 'no-store',
    },
  });
}
