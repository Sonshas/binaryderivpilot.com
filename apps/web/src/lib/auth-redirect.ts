import { isAdminEmail } from '@/lib/admin-emails'

export const TRADE_ROUTE = '/app/trade'
export const ADMIN_ROUTE = '/admin'
export const CONFIRM_EMAIL_ROUTE = '/auth/confirm'
export const RESET_PASSWORD_ROUTE = '/reset-password'

function originBase(origin: string): string {
  return origin.replace(/\/+$/, '')
}

export function confirmEmailRedirectUrl(origin: string): string {
  return `${originBase(origin)}${CONFIRM_EMAIL_ROUTE}`
}

export function resetPasswordRedirectUrl(origin: string): string {
  return `${originBase(origin)}${RESET_PASSWORD_ROUTE}`
}

function safeAppPath(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const path = value.trim()
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null
  const bare = path.split(/[?#]/)[0] ?? ''
  if (bare === '/login' || bare === '/signup' || bare === '/register') return null
  return path
}

export function resolvePostAuthPath(search: string, state: unknown, email?: string | null): string {
  const params = new URLSearchParams(search)
  const fromQuery = safeAppPath(params.get('redirect')) ?? safeAppPath(params.get('from'))
  if (fromQuery) return fromQuery
  if (state && typeof state === 'object' && 'from' in state) {
    const fromState = safeAppPath((state as { from?: unknown }).from)
    if (fromState) return fromState
  }
  if (isAdminEmail(email)) return ADMIN_ROUTE
  return TRADE_ROUTE
}

export function tradeRedirectUrl(origin: string): string {
  return `${origin}${TRADE_ROUTE}`
}
