/**
 * Keeps asking the backend to settle a member's open real trades until each one shows as settled,
 * so the result appears within seconds of expiry even between server-side sweeps.
 */

export const SETTLE_FIRST_DELAY_MS = 1_000;
export const SETTLE_RETRY_MS = 2_000;
export const SETTLE_SLOW_RETRY_MS = 10_000;
export const SETTLE_FAST_WINDOW_MS = 2 * 60_000;
export const SETTLE_GIVE_UP_MS = 11 * 60_000;

export interface WatchableTrade {
  id: string;
  status: string;
  expiresAt: string | null;
}

export type SettleCall = (
  tradeId: string,
) => Promise<{ ok: boolean; data?: ReadonlyArray<{ status: string }> }>;

export interface SettlementWatcherDeps {
  settle: SettleCall;
  onSettled?: (tradeId: string) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

interface Entry {
  expiryMs: number;
  timer: unknown;
  inflight: boolean;
}

export function createSettlementWatcher(deps: SettlementWatcherDeps) {
  const now = deps.now ?? Date.now;
  const setTimer =
    deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer =
    deps.clearTimer ??
    ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const entries = new Map<string, Entry>();

  function schedule(id: string, entry: Entry, delayMs: number) {
    clearTimer(entry.timer);
    entry.timer = setTimer(() => void attempt(id), Math.max(0, delayMs));
  }

  async function attempt(id: string): Promise<void> {
    const entry = entries.get(id);
    if (!entry || entry.inflight) return;
    entry.inflight = true;
    let settled = false;
    try {
      const result = await deps.settle(id);
      const row = result.ok ? result.data?.[0] : undefined;
      settled = !!row && row.status !== "open";
    } catch {
      settled = false;
    } finally {
      entry.inflight = false;
    }
    if (!entries.has(id)) return;
    if (settled) {
      entries.delete(id);
      deps.onSettled?.(id);
      return;
    }
    const overdue = now() - entry.expiryMs;
    if (overdue > SETTLE_GIVE_UP_MS) {
      entries.delete(id);
      return;
    }
    schedule(
      id,
      entry,
      overdue < SETTLE_FAST_WINDOW_MS ? SETTLE_RETRY_MS : SETTLE_SLOW_RETRY_MS,
    );
  }

  return {
    watch(trade: WatchableTrade): void {
      if (trade.status !== "open" || !trade.expiresAt || entries.has(trade.id))
        return;
      const expiryMs = new Date(trade.expiresAt).getTime();
      if (!Number.isFinite(expiryMs)) return;
      const entry: Entry = { expiryMs, timer: null, inflight: false };
      entries.set(trade.id, entry);
      schedule(trade.id, entry, expiryMs - now() + SETTLE_FIRST_DELAY_MS);
    },
    /** Settle every watched trade that is already due right now (tab visible again, back online, ...). */
    kick(): void {
      for (const [id, entry] of entries) {
        if (entry.expiryMs <= now() && !entry.inflight) schedule(id, entry, 0);
      }
    },
    size(): number {
      return entries.size;
    },
    stop(): void {
      for (const entry of entries.values()) clearTimer(entry.timer);
      entries.clear();
    },
  };
}
