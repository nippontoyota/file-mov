import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { cachedQuery, CACHE_TAGS } from '@/lib/cache-tags';

export const requireSales = cache(async (roleOverride?: string) => {
  const session = await requireStaff(roleOverride);
  if (!session.memberships.some(m => ['SO','TL','SM','BO','Insurance','Accounts','Cashier','Accessories','Security','Admin'].includes(m.role))) redirect('/login');
  return session;
});

// Only previously saved values from bookings visible under this user's RLS.
export async function bookingSuggestions(
  client: Awaited<ReturnType<typeof requireSales>>['client'],
  scopeKey = 'default',
) {
  return cachedQuery(
    ['booking-suggestions', scopeKey],
    [CACHE_TAGS.suggestions],
    60,
    async () => {
      const fields = ['tl_name', 'model', 'suffix_1', 'colour_1', 'interior_colour', 'financier_name', 'financier_branch', 'registration_suffix', 'registration_colour'];
      const [bookingsResult, stage1Result] = await Promise.all([
        client.from('bookings').select('data').is('deleted_at', null).order('updated_at', { ascending: false }).limit(120),
        client.from('sales_submissions').select('registration_stage1_data').order('updated_at', { ascending: false }).limit(120),
      ]);
      if (bookingsResult.error) throw new Error('Booking suggestions unavailable');
      const map = Object.fromEntries(fields.map(key => [key, [...new Set(bookingsResult.data.flatMap(row => {
        const data = row.data;
        const value = data && typeof data === 'object' && !Array.isArray(data) ? data[key] : null;
        return typeof value === 'string' && value.trim() ? [value.trim()] : [];
      }))].sort()]));

      if (!stage1Result.error && Array.isArray(stage1Result.data)) {
        const stage1Banks = new Set<string>(map.financier_name || []);
        const stage1Branches = new Set<string>(map.financier_branch || []);
        for (const row of stage1Result.data) {
          const s1 = row.registration_stage1_data;
          if (!s1 || typeof s1 !== 'object' || Array.isArray(s1)) continue;
          const bank = (s1 as Record<string, unknown>).hypothecation_bank;
          const branch = (s1 as Record<string, unknown>).hypothecation_branch;
          if (typeof bank === 'string' && bank.trim() && bank.trim().toUpperCase() !== 'CASH PURCHASE') {
            stage1Banks.add(bank.trim());
          }
          if (typeof branch === 'string' && branch.trim()) {
            stage1Branches.add(branch.trim());
          }
        }
        map.financier_name = [...stage1Banks].sort();
        map.financier_branch = [...stage1Branches].sort();
      }

      return map;
    },
  );
}
