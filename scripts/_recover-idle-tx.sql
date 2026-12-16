-- Kill abandoned edge/pooler transactions that fill the 60-connection cap
-- and take Auth + PostgREST + admin offline.
select pg_terminate_backend(pid) as killed,
       usename,
       state,
       extract(epoch from (now() - xact_start))::int as xact_age_s,
       left(regexp_replace(coalesce(query, ''), '\s+', ' ', 'g'), 80) as query
  from pg_stat_activity
 where backend_type = 'client backend'
   and pid <> pg_backend_pid()
   and state in ('idle in transaction', 'idle in transaction (aborted)');

-- 0 disables idle-session kill. RESET would inherit a non-zero database default and
-- break Auth again (57P05 / "Database error finding user").
alter database postgres set idle_session_timeout = '0';
alter role authenticator set idle_session_timeout = '0';
alter role authenticator set idle_in_transaction_session_timeout = '20s';
alter role postgres set idle_in_transaction_session_timeout = '20s';
