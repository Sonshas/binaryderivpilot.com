import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { parseMegapayConfig, type MegapayConfig } from './payments/megapay.ts'
import { withDirectDb } from './direct-db.ts'
import { paymentEnv } from './edge-env.ts'
import { loadDepositDirect } from './direct-money.ts'
import { depositFeesFromMap, mergeMegapayConfig, parseQuickAmounts, type SettingsMap } from './payments/payment-settings.ts'

export const UNAVAILABLE_MESSAGE = 'Deposits temporarily unavailable'

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

export type ServerConfig = MegapayConfig

export function serverConfig(): ServerConfig {
  return parseMegapayConfig(paymentEnv())
}

export async function loadPaymentSettingsMap(admin: SupabaseClient): Promise<SettingsMap> {
  try {
    return await withDirectDb(async (sql) => {
      const rows = await sql`select key, value from public.payment_settings`
      const map: SettingsMap = {}
      for (const row of rows) {
        const key = String(row.key ?? '')
        if (key) map[key] = String(row.value ?? '')
      }
      return map
    }, 4_000)
  } catch (directErr) {
    console.error('payment_settings.direct', directErr instanceof Error ? directErr.message : 'error')
  }
  try {
    const result = await Promise.race([
      admin.from('payment_settings').select('key, value'),
      new Promise<{ data: null; error: { message: string } }>((_, reject) => {
        setTimeout(() => reject(new Error('timeout')), 3_000)
      }),
    ])
    if (result.error) {
      await logEdgeError(admin, 'payments', 'payment_settings.load', result.error, {
        code: (result.error as { code?: string }).code,
      })
      return {}
    }
    const map: SettingsMap = {}
    for (const row of result.data ?? []) {
      const key = String((row as { key?: unknown }).key ?? '')
      if (!key) continue
      map[key] = String((row as { value?: unknown }).value ?? '')
    }
    return map
  } catch {
    return {}
  }
}

export async function resolveServerConfig(admin: SupabaseClient): Promise<ServerConfig & { quickAmounts: number[] }> {
  const base = serverConfig()
  const map = await loadPaymentSettingsMap(admin)
  const money = mergeMegapayConfig(base, map)
  const deposit = depositFeesFromMap(map, base)
  return { ...base, ...money, quickAmounts: parseQuickAmounts(deposit.quickAmounts) }
}

export function adminClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

export interface SystemIssueInput {
  source: 'web' | 'edge' | 'probe'
  area: string
  operation: string
  code?: string | null
  message: string
  route?: string | null
  userId?: string | null
}

export async function recordSystemIssue(admin: SupabaseClient, issue: SystemIssueInput): Promise<void> {
  try {
    const { error } = await admin.rpc('report_system_issue', {
      p_source: issue.source,
      p_area: issue.area,
      p_operation: issue.operation,
      p_code: issue.code ?? null,
      p_message: issue.message,
      p_route: issue.route ?? null,
      p_user_id: issue.userId ?? null,
    })
    if (error) console.error('report_system_issue', error.code ?? 'error')
  } catch (err) {
    console.error('report_system_issue', err instanceof Error ? err.message : 'error')
  }
}

/** Feed reconnect / timeout blips — log to console only, do not open staff issues. */
export function isTransientEdgeNoise(message: string): boolean {
  return /deriv websocket (closed|error)|deriv websocket not (connected|open)|deriv connection timeout|deriv unavailable|live price is unavailable|request idle timeout|failed to fetch|signal timed out|timeouterror|aborted|aborterror/i.test(
    message,
  )
}

/** console.error + system_issues — use for edge failures that must not stay silent. */
export async function logEdgeError(
  admin: SupabaseClient | null,
  area: string,
  operation: string,
  err: unknown,
  extras?: { code?: string | null; userId?: string | null },
): Promise<void> {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : err && typeof err === 'object' && 'message' in err
          ? String((err as { message: unknown }).message)
          : String(err)
  const code =
    extras?.code ??
    (err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code ?? '') || null : null)
  console.error(operation, message)
  if (!admin || isTransientEdgeNoise(message)) return
  await recordSystemIssue(admin, {
    source: 'edge',
    area,
    operation,
    code,
    message: message.slice(0, 500),
    userId: extras?.userId ?? null,
  })
}

function userFromAccessToken(token: string): {
  id: string
  email?: string
  app_metadata?: Record<string, unknown>
} | null {
  const parts = token.split('.')
  if (parts.length < 2 || !parts[1]) return null
  try {
    const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (parts[1].length % 4)) % 4)
    const json = atob(padded)
    const payload = JSON.parse(json) as {
      sub?: unknown
      email?: unknown
      exp?: unknown
      app_metadata?: unknown
    }
    const id = typeof payload.sub === 'string' ? payload.sub : ''
    if (!id) return null
    if (typeof payload.exp === 'number' && payload.exp * 1000 < Date.now() - 30_000) return null
    const appMeta =
      payload.app_metadata && typeof payload.app_metadata === 'object' && !Array.isArray(payload.app_metadata)
        ? (payload.app_metadata as Record<string, unknown>)
        : undefined
    return {
      id,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      app_metadata: appMeta,
    }
  } catch {
    return null
  }
}

export async function userFromRequest(_admin: SupabaseClient, req: Request) {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) return null
  return userFromAccessToken(token)
}

export async function realPaymentsEnabled(admin: SupabaseClient): Promise<boolean> {
  void admin
  try {
    const flag = await withDirectDb(async (sql) => {
      const rows = await sql`
        select value from public.feature_flags
         where key = 'REAL_PAYMENTS_ENABLED'
         limit 1
      `
      return rows[0]?.value
    }, 2_500)
    if (flag === false || flag === 'false' || flag === 'f') return false
    if (flag === true || flag === 'true' || flag === 't') return true
    return true
  } catch {
    return true
  }
}

export interface DepositRow {
  id: string
  user_id: string
  amount: number | string
  currency: string
  status: string
  provider: string | null
  provider_reference: string | null
  details: Record<string, unknown>
  created_at: string
}

export const DEPOSIT_COLUMNS = 'id, user_id, amount, currency, status, provider, provider_reference, details, created_at'

export async function loadDeposit(admin: SupabaseClient, id: string): Promise<DepositRow | null> {
  try {
    const row = await loadDepositDirect(id)
    return (row as DepositRow | null) ?? null
  } catch (err) {
    console.error('deposit.load', err instanceof Error ? err.message : 'error')
  }
  const { data } = await admin.from('deposits').select(DEPOSIT_COLUMNS).eq('id', id).maybeSingle()
  return (data as DepositRow | null) ?? null
}

export function publicDeposit(d: DepositRow) {
  return {
    deposit_id: d.id,
    reference: (d.details?.reference as string | undefined) ?? null,
    status: d.status,
    amount_usd: Number(d.amount),
    amount_kes: Number(d.details?.amount_kes),
    rate: Number(d.details?.rate),
    receipt: (d.details?.mpesa_receipt as string | undefined) ?? null,
    failure_reason:
      d.status === "COMPLETED"
        ? null
        : ((d.details?.failure_reason as string | undefined) ??
          (d as { result_desc?: string | null }).result_desc ??
          null),
    created_at: d.created_at,
  }
}
