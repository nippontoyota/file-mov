import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { normalizeSchemeRules, type SmMonthlyMatrixRow } from './discounts';

/**
 * Fetches active branch monthly discount rules via the restricted-projection RPC
 * `get_branch_discount_catalog`. Safe for SO / TL / SM: never exposes confidential
 * Management budgets, KITTY pools, or P&L ledgers.
 */
export async function fetchBranchDiscountCatalog(
  client: SupabaseClient<Database>,
  branchId: string | null | undefined,
  monthYm?: string,
): Promise<SmMonthlyMatrixRow[]> {
  if (!branchId) return [];
  const { data, error } = await client.rpc('get_branch_discount_catalog', {
    p_branch: branchId,
    p_month_ym: monthYm || undefined,
  });
  if (error || !Array.isArray(data)) return [];

  const out: SmMonthlyMatrixRow[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const id = typeof row.id === 'string' ? row.id : '';
    const model = typeof row.model === 'string' ? row.model : '';
    const month_ym = typeof row.month_ym === 'string' ? row.month_ym : '';
    if (!id || !model || !month_ym) continue;

    out.push({
      id,
      branch_id: typeof row.branch_id === 'string' ? row.branch_id : branchId,
      month_ym,
      model,
      suffix: typeof row.suffix === 'string' ? row.suffix : '',
      so_limit: Number(row.so_limit || 0),
      tl_limit: Number(row.tl_limit || 0),
      // Not exposed to non-SM roles by RPC; kept 0 safely here
      sm_limit: 0,
      management_budget: 0,
      kitty_allowance: 0,
      scheme_rules: normalizeSchemeRules(row.scheme_rules),
      notes: null,
      active: row.active !== false,
      updated_by_name: null,
      updated_at: typeof row.updated_at === 'string' ? row.updated_at : '',
    });
  }
  return out;
}
