import { createHmac, timingSafeEqual } from 'node:crypto';

function feedSecret(): string | null {
  return (
    process.env.EXCEL_FEED_SECRET ||
    process.env.DOCUMENT_VERIFICATION_SECRET ||
    process.env.STOCK_BLOCK_WEBHOOK_SECRET ||
    null
  );
}

export function createExcelFeedToken(branchId: string, teamId?: string | null): string | null {
  const secret = feedSecret();
  if (!secret || !branchId) return null;
  const scope = `${branchId}:${teamId || 'all'}`;
  return createHmac('sha256', secret).update(`excel-feed:${scope}`).digest('hex');
}

export function verifyExcelFeedToken(
  token: string,
  branchId: string,
  teamId?: string | null,
): boolean {
  const expected = createExcelFeedToken(branchId, teamId);
  if (!expected || !token) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(token.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
