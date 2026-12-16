import { getSupabase } from '@/lib/supabase'
import { newRequestId, singleFlight } from '@/lib/request-id'
import { edgeErrorMessage } from '@/services/system-issues'

const FUNCTION = 'scanner-stk'
const UNAVAILABLE = 'Payments temporarily unavailable. Nothing was taken from your trading balance.'

export type ExternalStkKind = 'scanner' | 'verification' | 'tax'
export type ScannerStkStatus = 'PENDING' | 'COMPLETED' | 'FAILED' | 'CANCELLED'

export type Result<T> = { ok: true; data: T } | { ok: false; error: string }

type StartResult = Result<{ checkoutRequestId: string; amountKes: number }>

async function authedClient() {
  const client = getSupabase()
  if (!client) return null
  const { data } = await client.auth.getSession()
  if (!data.session) return null
  return client
}

const startInflight = new Map<string, Promise<StartResult>>()

async function sendServicePrompt(amountKes: number, phone: string, kind: ExternalStkKind): Promise<StartResult> {
  const client = await authedClient()
  if (!client) return { ok: false, error: UNAVAILABLE }
  const { data, error } = await client.functions.invoke<Record<string, unknown>>(FUNCTION, {
    method: 'POST',
    body: { action: 'start', amount_kes: amountKes, phone, kind, request_id: newRequestId() },
  })
  if (error || !data || typeof data.checkout_request_id !== 'string') {
    return { ok: false, error: await edgeErrorMessage(error, UNAVAILABLE, { area: 'payments', operation: 'scanner-stk.start' }) }
  }
  const sent = Number(data.amount_kes)
  return {
    ok: true,
    data: { checkoutRequestId: data.checkout_request_id, amountKes: Number.isFinite(sent) ? sent : amountKes },
  }
}

export const scannerStkService = {
  /** One prompt per press: a double click while a send is in flight shares the first send. */
  start(amountKes: number, phone: string, kind: ExternalStkKind = 'scanner'): Promise<StartResult> {
    return singleFlight(startInflight, `${kind}:${amountKes}:${phone}`, () => sendServicePrompt(amountKes, phone, kind))
  },

  async status(checkoutRequestId: string): Promise<Result<{ status: ScannerStkStatus; failureReason: string | null }>> {
    const client = await authedClient()
    if (!client) return { ok: false, error: UNAVAILABLE }
    const { data, error } = await client.functions.invoke<Record<string, unknown>>(FUNCTION, {
      method: 'POST',
      body: { action: 'status', checkout_request_id: checkoutRequestId },
    })
    if (error || !data || typeof data.status !== 'string') {
      return { ok: false, error: await edgeErrorMessage(error, UNAVAILABLE, { area: 'payments', operation: 'scanner-stk.status' }) }
    }
    const status = data.status as ScannerStkStatus
    return {
      ok: true,
      data: {
        status,
        failureReason: typeof data.failure_reason === 'string' ? data.failure_reason : null,
      },
    }
  },
}
