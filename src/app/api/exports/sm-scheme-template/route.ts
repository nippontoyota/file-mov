import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/modules/identity/session';
import { getCurrentYearMonthIST } from '@/modules/team-leader/priority';
import { buildSampleSchemeWorkbook } from '@/modules/sales-manager/scheme-excel';

export async function GET(request: NextRequest) {
  const asParam = request.nextUrl.searchParams.get('as') || 'sm';
  const session = await requireStaff(asParam);
  const smMembership = session.memberships.find((m) => m.role === 'SM');
  if (!smMembership) {
    return NextResponse.json({ error: 'Only Sales Manager can download scheme templates.' }, { status: 403 });
  }

  const rawMonth = (request.nextUrl.searchParams.get('month') || '').trim();
  const monthYm = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : getCurrentYearMonthIST();
  const buffer = buildSampleSchemeWorkbook(monthYm);

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="nippon-sm-schemes-template-${monthYm}.xlsx"`,
      'Cache-Control': 'private, no-store, max-age=0',
    },
  });
}
