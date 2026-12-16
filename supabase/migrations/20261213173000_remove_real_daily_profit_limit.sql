-- Real trading no longer stops for the day after a profit cap.
create or replace function public.real_trade_daily_status(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_day_start timestamptz;
  v_net numeric;
begin
  v_day_start := date_trunc('day', now() at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
  select coalesce(sum(profit_loss), 0) into v_net
    from public.trade_settlements
   where user_id = p_user_id
     and account_mode = 'real'
     and is_simulated = false
     and created_at >= v_day_start;
  return jsonb_build_object(
    'net_profit', v_net,
    'limit', null,
    'reached', false,
    'day_start', v_day_start
  );
end;
$$;
