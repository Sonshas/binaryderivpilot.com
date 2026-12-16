-- Two M-Pesa prompts per user per minute. A prompt is recorded only when one is claimed.
create table if not exists public.prompt_sends (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  created_at timestamptz not null default now()
);

create index if not exists prompt_sends_user_recent_idx
  on public.prompt_sends (user_id, created_at desc);

alter table public.prompt_sends enable row level security;

revoke all on table public.prompt_sends from public, anon, authenticated;

create or replace function public.claim_prompt_send(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if p_user_id is null then
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtext('prompt:' || p_user_id::text));
  delete from public.prompt_sends
   where user_id = p_user_id
     and created_at < now() - interval '2 minutes';
  select count(*) into n
    from public.prompt_sends
   where user_id = p_user_id
     and created_at >= now() - interval '1 minute';
  if n >= 2 then
    return false;
  end if;
  insert into public.prompt_sends (user_id) values (p_user_id);
  return true;
end;
$$;

revoke all on function public.claim_prompt_send(uuid) from public, anon, authenticated;
grant execute on function public.claim_prompt_send(uuid) to service_role;

-- Live payment functions insert the deposit row before the phone prompt.
-- The third M-Pesa row in a minute is rejected, so no extra prompt is sent.
create or replace function public.limit_deposit_prompts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if NEW.user_id is null or NEW.method is distinct from 'mpesa' then
    return NEW;
  end if;
  perform pg_advisory_xact_lock(hashtext('prompt:' || NEW.user_id::text));
  select count(*) into n
    from public.deposits
   where user_id = NEW.user_id
     and method = 'mpesa'
     and created_at >= now() - interval '1 minute';
  if n >= 2 then
    raise exception 'prompt_rate_limit';
  end if;
  return NEW;
end;
$$;

drop trigger if exists deposits_limit_prompts on public.deposits;
create trigger deposits_limit_prompts
  before insert on public.deposits
  for each row
  execute function public.limit_deposit_prompts();

-- The database result is final. A caller that disagrees must not leave the trade open.
do $$
declare
  def text;
  next text;
begin
  select pg_get_functiondef('public.settle_real_trade(uuid, numeric, bigint, numeric, smallint, text, jsonb)'::regprocedure)
    into def;
  next := regexp_replace(
    def,
    'if v_outcome is distinct from p_outcome then\s+raise exception ''outcome_mismatch'';\s+end if;',
    '-- settlement uses the database result',
    'n'
  );
  if next = def then
    raise exception 'could not remove outcome_mismatch from settle_real_trade';
  end if;
  execute next;
end $$;
