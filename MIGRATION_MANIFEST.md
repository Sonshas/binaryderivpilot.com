# Migration manifest

**Only file:** `migrations/20260920111952_smartbasebinary_host_schema.sql`

`supabase/migrations/` holds a byte-identical copy of that file (in some clones it is a junction to `migrations/`; in this clone it is a real folder, so copy the file over after every edit). Do not keep separate incremental `.sql` files on disk - fold new DDL into the host schema under a `-- from: <timestamp>_name.sql` marker, then delete the individual file.

Current through: `20261217210000_remove_withdrawals_global_pause.sql` (global withdrawals kill switch removed from `request_real_withdrawal` and `mpesa-withdraw`; applied live, mpesa-withdraw redeployed). Previous: `20261217200000_enable_real_withdrawals.sql` (`REAL_WITHDRAWALS_ENABLED` set true; applied live). Previous: `20261217140000_restore_admin_trade_settings.sql` (admin Trade settings drive trades again: `real_digit_payout_rate` reads `TRADE_PAYOUT_PERCENT`, `settle_real_trade` settles on the win-rate digits 0..n-1; applied live, with real-trade and real-trade-settle redeployed). Previous: `20261217150000_real_trade_settle_sweep_5s.sql` (real-trade settle sweep cron every 5 seconds, only fires when a real trade is due; applied live). Previous: `20261217130000_digit_contracts_settle_on_exit_digit.sql` (all digit contracts settle on the real exit digit by their own terms; `real_digit_payout_rate` = 0.9761 / p_win; `settle_real_trade` updated; applied live). Previous: `20261217093000_enable_real_trading.sql` (`REAL_TRADING_ENABLED` set true after the settlement stack was verified, applied live)

Folded at the end of the host schema and applied live (2026-12-16): `20261122040000_superadmin_sonshas_only.sql`, `20261122090000_admin_earned_total.sql`, `20261213173000_remove_real_daily_profit_limit.sql`, `20261215190000_prompt_limit_and_settlement.sql` (plus `service_role` grants on `public.prompt_sends`).

Also folded and applied live (2026-12-16): `20261216153800_deposit_request_id_unique.sql` (unique `deposits_request_id_uidx`).
