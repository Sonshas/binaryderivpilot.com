import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls: Array<{ name: string; method: string; body?: unknown }> = []
const responses = new Map<string, unknown>()

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  getSupabase: () => ({
    functions: {
      async invoke(name: string, options: { method: string; body?: unknown }) {
        calls.push({ name, method: options.method, body: options.body })
        const data = responses.get(`${options.method} ${name}`)
        return data ? { data, error: null } : { data: null, error: new Error('not found') }
      },
    },
  }),
}))

const { depositMethodLabel, depositService, resolveDepositProvider } = await import('@/services/deposits')

const darajaConfig = {
  provider: 'daraja',
  enabled: true,
  paybill: '4043291',
  kes_per_usd: 130,
  min_kes: 1600,
  max_kes: 150000,
  message: null,
}
const pending = { deposit_id: 'd1', reference: 'OMT-ABCD2345', status: 'PENDING', amount_usd: 12.31, amount_kes: 1600, receipt: null, failure_reason: null }

beforeEach(() => {
  calls.length = 0
  responses.clear()
})

describe('resolveDepositProvider', () => {
  it('always resolves to daraja', () => {
    expect(resolveDepositProvider({ provider: 'daraja' })).toBe('daraja')
    expect(resolveDepositProvider({ provider: 'megapay' })).toBe('daraja')
    expect(resolveDepositProvider({})).toBe('daraja')
    expect(resolveDepositProvider(null)).toBe('daraja')
  })

  it('labels the Paybill for Daraja', () => {
    expect(depositMethodLabel({ provider: 'daraja', paybill: '4043291' })).toBe(
      'Phone Mart Communication · M-Pesa paybill 4043291',
    )
    expect(depositMethodLabel({ provider: 'daraja', paybill: null })).toBe(
      'Phone Mart Communication · M-Pesa paybill 4043291',
    )
  })
})

describe('depositService provider selection', () => {
  it('uses only the Daraja functions for config, start, and status', async () => {
    responses.set('GET mpesa-deposit', darajaConfig)
    responses.set('POST mpesa-deposit', pending)
    responses.set('POST mpesa-status', { ...pending, status: 'COMPLETED', receipt: 'NLJ7RT61SV' })

    const config = await depositService.getConfig()
    expect(config).toEqual({
      ok: true,
      data: { provider: 'daraja', paybill: '4043291', enabled: true, kesPerUsd: 130, minKes: 1600, maxKes: 150000, message: null },
    })
    const started = await depositService.startDeposit('daraja', 1600, '254712345678')
    expect(started.ok && started.data.status).toBe('PENDING')
    const status = await depositService.checkStatus('daraja', 'd1')
    expect(status.ok && status.data.receipt).toBe('NLJ7RT61SV')
    const depositCalls = calls
      .filter((c) => c.name !== 'system-issues')
      .map((c) => `${c.method} ${c.name}`)
    expect(depositCalls).toEqual([
      'GET mpesa-deposit',
      'POST mpesa-deposit',
      'POST mpesa-status',
    ])
    expect(calls.find((c) => c.method === 'POST' && c.name === 'mpesa-deposit')?.body).toEqual({
      amount_kes: 1600,
      phone: '254712345678',
      request_id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    })
  })

  it('sends one prompt per press: a double click shares one request and a new press gets a new id', async () => {
    responses.set('POST mpesa-deposit', pending)
    const [first, second] = await Promise.all([
      depositService.startDeposit('daraja', 1600, '254712345678'),
      depositService.startDeposit('daraja', 1600, '254712345678'),
    ])
    expect(second).toBe(first)
    const sends = () => calls.filter((c) => c.method === 'POST' && c.name === 'mpesa-deposit')
    expect(sends()).toHaveLength(1)
    await depositService.startDeposit('daraja', 1600, '254712345678')
    expect(sends()).toHaveLength(2)
    const ids = sends().map((c) => (c.body as { request_id: string }).request_id)
    expect(new Set(ids).size).toBe(2)
  })

  it('falls back to Phone Mart Communication paybill defaults when Edge config probes fail', async () => {
    const config = await depositService.getConfig()
    expect(config.ok).toBe(true)
    if (!config.ok) return
    expect(config.data.enabled).toBe(true)
    expect(config.data.provider).toBe('daraja')
    expect(config.data.paybill).toBe('4043291')
    expect(depositMethodLabel(config.data)).toBe('Phone Mart Communication · M-Pesa paybill 4043291')
    expect(config.data.minKes).toBeGreaterThan(0)
    expect(config.data.maxKes).toBeGreaterThan(config.data.minKes)
  })

  it('surfaces STK start failures instead of treating them as pending', async () => {
    responses.set('POST mpesa-deposit', {
      error: 'M-Pesa did not send the prompt. Wait a minute and try again.',
      deposit_id: 'd-fail',
      status: 'FAILED',
    })
    const started = await depositService.startDeposit('daraja', 1600, '254712345678')
    expect(started.ok).toBe(false)
    if (started.ok) return
    expect(started.error).toMatch(/did not send the prompt/)
  })

  it('does not call a failed send "deposits unavailable" when the edge returns no usable body', async () => {
    const started = await depositService.startDeposit('daraja', 1600, '254712345678')
    expect(started.ok).toBe(false)
    if (started.ok) return
    expect(started.error).toMatch(/did not send the prompt/)
    expect(started.error).not.toMatch(/temporarily unavailable/i)
  })
})
