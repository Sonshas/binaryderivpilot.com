-- Drop idle postgres-role Edge sockets so Auth can reconnect (auth_admin was 0).
select pg_terminate_backend(pid) as killed,
       state,
       left(regexp_replace(coalesce(query, ''), '\s+', ' ', 'g'), 80) as query
  from pg_stat_activity
 where backend_type = 'client backend'
   and pid <> pg_backend_pid()
   and usename = 'postgres'
   and state in ('idle', 'idle in transaction', 'idle in transaction (aborted)');
