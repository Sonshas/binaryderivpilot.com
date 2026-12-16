-- Hard recovery: drop abandoned / idle clients so Auth and PostgREST can reconnect.
-- Keep only this session and essential system workers.
select pg_terminate_backend(pid) as killed,
       usename,
       state,
       extract(epoch from (now() - coalesce(xact_start, state_change)))::int as age_s,
       left(regexp_replace(coalesce(query, ''), '\s+', ' ', 'g'), 80) as query
  from pg_stat_activity
 where backend_type = 'client backend'
   and pid <> pg_backend_pid()
   and usename in (
     'postgres',
     'authenticator',
     'supabase_auth_admin',
     'supabase_admin'
   )
   and (
     state in ('idle in transaction', 'idle in transaction (aborted)')
     or (state = 'idle' and state_change < now() - interval '15 seconds')
     or (state = 'active' and query_start < now() - interval '30 seconds'
         and query ~* 'set_config|megapay_webhook|begin')
   );

-- Ensure new sessions auto-drop abandoned transactions.
-- 0 disables idle-session kill. RESET would inherit a non-zero database default and
-- break Auth again (57P05 / "Database error finding user").
alter database postgres set idle_session_timeout = '0';
alter role authenticator set idle_session_timeout = '0';
alter role authenticator set idle_in_transaction_session_timeout = '20s';
alter role postgres set idle_in_transaction_session_timeout = '20s';
alter role supabase_auth_admin set idle_in_transaction_session_timeout = '30s';
