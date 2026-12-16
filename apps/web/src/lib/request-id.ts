/**
 * One id per deliberate press of a pay button. The server records it on the deposit, so a repeat of the
 * same press (double click, retry, replay) returns the first deposit and never sends a second M-Pesa prompt.
 */
export function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('')
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`
}

/** Run `start` once per identical call while one is still in flight (guards double clicks). */
export function singleFlight<T>(inflight: Map<string, Promise<T>>, key: string, start: () => Promise<T>): Promise<T> {
  const running = inflight.get(key)
  if (running) return running
  const next = start().finally(() => inflight.delete(key))
  inflight.set(key, next)
  return next
}
