-- MegaPay webhook flood opens one pooler socket per callback and starves Auth.
select pg_terminate_backend(pid) as killed,
       state,
       extract(epoch from (now() - query_start))::int as query_age_s,
       left(regexp_replace(coalesce(query, ''), '\s+', ' ', 'g'), 80) as query
  from pg_stat_activity
 where backend_type = 'client backend'
   and pid <> pg_backend_pid()
   and usename = 'postgres'
   and query ilike '%megapay_webhook_events%';
