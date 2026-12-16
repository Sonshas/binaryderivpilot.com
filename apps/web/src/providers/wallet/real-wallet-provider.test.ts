import { beforeEach, describe, expect, it, vi } from 'vitest'

const session = vi.hoisted(() => ({
  user: null as null | { id: string; email: string },
  token: null as string | null,
}))

const getSupabase = vi.hoisted(() => vi.fn())

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  getSupabase,
  peekStoredAuthUser: () =>
    session.user
      ? {
          id: session.user.id,
          email: session.user.email,
          created_at: '2026-01-01T00:00:00Z',
          user_metadata: {},
        }
      : null,
  peekStoredAccessToken: () => session.token,
  freshAccessToken: async () => session.token,
  supabaseApiAuth: () => ({ url: 'https://example.supabase.co', key: 'anon-key-anon-key' }),
  clearStoredAuthSession: () => undefined,
  dataApiFetch: vi.fn(),
}))

import { realWalletProvider } from './real-wallet-provider'

function walletRow(available: number | string, isSimulated: boolean | string = false) {
  return {
    id: 'wallet-1',
    user_id: 'user-1',
    account_id: 'acct-1',
    account_mode: 'real',
    currency: 'USD',
    balance: available,
    available_balance: available,
    locked_balance: 0,
    status: 'ready',
    is_simulated: isSimulated,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
}

describe('real wallet balance read', () => {
  beforeEach(() => {
    session.user = { id: 'user-1', email: 'trader@example.com' }
    session.token = 'header.payload.signature-token'
    getSupabase.mockReset()
    getSupabase.mockImplementation(() => {
      throw new Error('auth client should not read the real wallet')
    })
  })

  it('shows a zero available balance from the real wallet row', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      expect(url).toContain('/rest/v1/wallets')
      expect(url).toContain('account_mode=eq.real')
      expect(url).toContain('is_simulated=eq.false')
      expect(url).not.toContain('/rest/v1/users')
      return new Response(JSON.stringify([walletRow('0.00')]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await realWalletProvider.getWallet('real')

    expect(result.connected).toBe(true)
    expect(result.data.availableBalance).toBe(0)
    expect(result.data.balance).toBe(0)
    expect(result.data.isSimulated).toBe(false)
    expect(result.data.currency).toBe('USD')
    expect(result.data.accountMode).toBe('real')
    expect(getSupabase).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reads a non-zero available balance without calling getSession', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(JSON.stringify([walletRow('35.45')]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }),
    )

    const result = await realWalletProvider.getWallet('real')

    expect(result.connected).toBe(true)
    expect(result.data.availableBalance).toBe(35.45)
    expect(getSupabase).not.toHaveBeenCalled()
  })

  it('does not invent a balance when the real wallet row is missing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }),
    )

    const result = await realWalletProvider.getWallet('real')

    expect(result.connected).toBe(false)
    expect(result.data.availableBalance).toBeNull()
    expect(result.data.balance).toBeNull()
    expect(getSupabase).not.toHaveBeenCalled()
  })

  it('still reads the balance when is_simulated is the string false', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(JSON.stringify([walletRow(0, 'false')]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }),
    )

    const result = await realWalletProvider.getWallet('real')

    expect(result.connected).toBe(true)
    expect(result.data.availableBalance).toBe(0)
    expect(result.data.isSimulated).toBe(false)
  })
})
