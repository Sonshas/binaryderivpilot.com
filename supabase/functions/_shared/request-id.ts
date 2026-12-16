/**
 * An M-Pesa prompt is only sent for a deliberate press of the pay button. Each press carries a fresh
 * request id; the server records it on the deposit, so a replayed, retried or scripted call with the
 * same id returns the original deposit instead of sending another phone prompt.
 */
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const REQUEST_ID_MESSAGE =
  "Refresh the page, then press Pay to request an M-Pesa prompt.";

export function parseRequestId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  return REQUEST_ID.test(value) ? value.toLowerCase() : null;
}
