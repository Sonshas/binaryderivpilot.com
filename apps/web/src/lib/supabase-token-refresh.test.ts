import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'sb-testref-auth-token'
const store = new Map<string, string>()
const ANON = 'eyJanon.key.value'

function session(expiresInSec: number, access: string, refresh = 'refresh-1') {
  return JSON.stringify({
    access_token: access,
    refresh_token: refresh,
    expires_at: Math.floor(Date.now() / 1000) + expiresInSec,
    user: { id: 'u1', email: 'a@b.c' },
  })
}

async function load() {
  vi.resetModules()
  vi.stubEnv('VITE_SUPABASE_URL', 'https://testref.supabase.co')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', ANON)
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '')
  return import('./supabase')
}

describe('expired access token handling', () => {
  beforeEach(() => {
    store.clear()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('refreshes an expired stored token before a direct fetch uses it', async () => {
    store.set(KEY, session(-120, 'old-token'))
    const fetchMock = vi.fn(async (url: string) => {
      expect(String(url)).toContain('grant_type=refresh_token')
      return new Response(
        JSON.stringify({ access_token: 'new-token', refresh_token: 'refresh-2', expires_in: 3600 }),
        { status: 200 },
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    const { freshAccessToken } = await load()
    expect(await freshAccessToken()).toBe('new-token')
    expect(JSON.parse(store.get(KEY)!).refresh_token).toBe('refresh-2')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not refresh a token that still has time left', async () => {
    store.set(KEY, session(1800, 'live-token-0123456789abcdef'))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { freshAccessToken } = await load()
    expect(await freshAccessToken()).toBe('live-token-0123456789abcdef')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('retries a Data API call once with a refreshed token after "JWT expired"', async () => {
    store.set(KEY, session(1800, 'stale-token'))
    const seen: string[] = []
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('grant_type=refresh_token')) {
        return new Response(
          JSON.stringify({ access_token: 'new-token', refresh_token: 'refresh-2', expires_in: 3600 }),
          { status: 200 },
        )
      }
      const bearer = new Headers(init?.headers).get('Authorization')
      seen.push(String(bearer))
      return bearer === 'Bearer new-token'
        ? new Response('[]', { status: 200 })
        : new Response(JSON.stringify({ code: 'PGRST303', message: 'JWT expired' }), { status: 401 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const { dataApiFetch } = await load()
    const res = await dataApiFetch('https://testref.supabase.co/rest/v1/wallets?select=*', {
      headers: { apikey: ANON, Authorization: 'Bearer stale-token' },
    })
    expect(res.status).toBe(200)
    expect(seen).toEqual(['Bearer stale-token', 'Bearer new-token'])
  })

  it('does not retry anonymous calls or other 401s', async () => {
    store.set(KEY, session(1800, 'live-token-0123456789abcdef'))
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ message: 'nope' }), { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)
    const { dataApiFetch } = await load()
    const anon = await dataApiFetch('https://testref.supabase.co/rest/v1/markets', {
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}` },
    })
    expect(anon.status).toBe(401)
    const other = await dataApiFetch('https://testref.supabase.co/rest/v1/markets', {
      headers: { apikey: ANON, Authorization: 'Bearer live-token' },
    })
    expect(other.status).toBe(401)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
