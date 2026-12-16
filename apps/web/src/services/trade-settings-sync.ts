import { getSupabase } from '@/lib/supabase'
import { saveTradeSettings, tradeSettingsFromRows } from '@/lib/trade-settings'

/**
 * Adopt the admin's saved payout % and win rates (public.trading_settings, readable by any signed-in
 * user) so demo quotes and settlement in this browser match what the admin configured.
 * Returns true when settings were applied; never throws.
 */
export async function syncTradeSettingsFromServer(): Promise<boolean> {
  const client = getSupabase()
  if (!client) return false
  try {
    // trading_settings is not in the generated client types; readable by authenticated users via RLS.
    const untyped = client as unknown as {
      from(table: string): {
        select(columns: string): PromiseLike<{
          data: Array<{ key?: unknown; value?: unknown }> | null
          error: unknown
        }>
      }
    }
    const { data, error } = await untyped.from('trading_settings').select('key, value')
    if (error) return false
    const patch = tradeSettingsFromRows(data)
    if (Object.keys(patch).length === 0) return false
    saveTradeSettings(patch)
    return true
  } catch {
    return false
  }
}
