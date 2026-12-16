const PLACE_ERROR_RE =
  /real_trading_disabled|daily_limit_reached|insufficient_funds|too_many_open_trades|stale_entry_tick|invalid_stake|invalid_duration|wallet_not_found|wallet_not_ready|invalid_payout_rate|invalid_contract|invalid_idempotency_key|invalid_entry_tick/i

/** Postgres.js reports exceptions as `6543:daily_limit_reached`, not the bare name. */
export function placeErrorCode(message: string): string | null {
  const match = PLACE_ERROR_RE.exec(message)
  return match ? match[0].toLowerCase() : null
}
