import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SETTLE_FAST_WINDOW_MS,
  SETTLE_FIRST_DELAY_MS,
  SETTLE_GIVE_UP_MS,
  SETTLE_RETRY_MS,
  SETTLE_SLOW_RETRY_MS,
  createSettlementWatcher,
} from "@/lib/settlement-watcher";

const T0 = Date.UTC(2026, 11, 17, 10, 0, 0);

function trade(id: string, expiresInMs: number, status = "open") {
  return { id, status, expiresAt: new Date(T0 + expiresInMs).toISOString() };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("settlement watcher", () => {
  it("asks for settlement right after expiry and stops once the trade shows settled", async () => {
    const settle = vi.fn().mockResolvedValue({ ok: true, data: [{ status: "won" }] });
    const onSettled = vi.fn();
    const w = createSettlementWatcher({ settle, onSettled });
    w.watch(trade("t1", 1_000));
    await vi.advanceTimersByTimeAsync(1_000 + SETTLE_FIRST_DELAY_MS - 1);
    expect(settle).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledWith("t1");
    expect(onSettled).toHaveBeenCalledWith("t1");
    expect(w.size()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it("keeps retrying every few seconds while the trade is still open or the call fails", async () => {
    const settle = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, data: [{ status: "open" }] })
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValue({ ok: true, data: [{ status: "lost" }] });
    const onSettled = vi.fn();
    const w = createSettlementWatcher({ settle, onSettled });
    w.watch(trade("t1", 0));
    await vi.advanceTimersByTimeAsync(SETTLE_FIRST_DELAY_MS);
    expect(settle).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SETTLE_RETRY_MS);
    expect(settle).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(SETTLE_RETRY_MS);
    expect(settle).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(SETTLE_RETRY_MS);
    expect(settle).toHaveBeenCalledTimes(4);
    expect(onSettled).toHaveBeenCalledWith("t1");
    expect(w.size()).toBe(0);
  });

  it("slows down after two minutes overdue and gives up after eleven (the server sweep still settles it)", async () => {
    const settle = vi.fn().mockResolvedValue({ ok: true, data: [{ status: "open" }] });
    const w = createSettlementWatcher({ settle });
    w.watch(trade("t1", 0));
    await vi.advanceTimersByTimeAsync(SETTLE_FAST_WINDOW_MS + 1_000);
    const callsAtSlow = settle.mock.calls.length;
    await vi.advanceTimersByTimeAsync(SETTLE_SLOW_RETRY_MS);
    expect(settle.mock.calls.length).toBe(callsAtSlow + 1);
    await vi.advanceTimersByTimeAsync(SETTLE_GIVE_UP_MS);
    expect(w.size()).toBe(0);
    const calls = settle.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settle.mock.calls.length).toBe(calls);
  });

  it("watches overdue trades straight away (page loaded with open overdue trades)", async () => {
    const settle = vi.fn().mockResolvedValue({ ok: true, data: [{ status: "won" }] });
    const w = createSettlementWatcher({ settle });
    w.watch(trade("old", -30_000));
    await vi.advanceTimersByTimeAsync(SETTLE_FIRST_DELAY_MS);
    expect(settle).toHaveBeenCalledWith("old");
    expect(w.size()).toBe(0);
  });

  it("ignores settled trades, trades without an expiry and duplicates", async () => {
    const settle = vi.fn().mockResolvedValue({ ok: true, data: [{ status: "open" }] });
    const w = createSettlementWatcher({ settle });
    w.watch(trade("done", 0, "won"));
    w.watch({ id: "noexp", status: "open", expiresAt: null });
    w.watch(trade("dup", 0));
    w.watch(trade("dup", 0));
    expect(w.size()).toBe(1);
    await vi.advanceTimersByTimeAsync(SETTLE_FIRST_DELAY_MS);
    expect(settle).toHaveBeenCalledTimes(1);
    w.stop();
  });

  it("kick() settles due trades immediately, never overlapping an in-flight request", async () => {
    let release: (value: { ok: boolean; data: { status: string }[] }) => void = () => {};
    const settle = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      )
      .mockResolvedValue({ ok: true, data: [{ status: "won" }] });
    const w = createSettlementWatcher({ settle });
    w.watch(trade("t1", 0));
    w.watch(trade("future", 60_000));
    await vi.advanceTimersByTimeAsync(SETTLE_FIRST_DELAY_MS);
    expect(settle).toHaveBeenCalledTimes(1);
    w.kick();
    await vi.advanceTimersByTimeAsync(0);
    expect(settle).toHaveBeenCalledTimes(1);
    release({ ok: true, data: [{ status: "open" }] });
    await vi.advanceTimersByTimeAsync(0);
    w.kick();
    await vi.advanceTimersByTimeAsync(0);
    expect(settle).toHaveBeenCalledTimes(2);
    expect(settle).not.toHaveBeenCalledWith("future");
    expect(w.size()).toBe(1);
    w.stop();
  });
});
