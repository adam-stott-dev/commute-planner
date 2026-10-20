-- API keys for the public API (/api/v1). Run once in the Supabase SQL editor after 0001 (or `supabase db push`).
--
-- Only a SHA-256 hash of each key is stored; the key itself is shown once, when it's created.
-- People make their own keys on the docs site (/docs/api-keys). Each account gets 1 active key and the default limits;
-- an admin can change both for one person in api_accounts (Table Editor), and any single key's limits in api_keys.
--
-- Limits, per key: requests a minute and a day, and much lower ones for endpoints that call TomTom (address search),
-- since TomTom's free tier is shared with the app. Going over returns 429 Too Many Requests.
--
--   Raise someone's keys:  update public.api_accounts set max_keys = 3 where user_id = '...';
--   Key by hand:           select public.create_api_key('Partner name', 600);   -- 600 requests a minute
--   Revoke:                update public.api_keys set revoked_at = now() where key_prefix = 'cmk_1a2b3c4d';
--   Usage:                 select * from public.api_key_usage;

-- Per-person allowance: how many active keys they can have, and the limits their new keys get.
-- A row appears the first time someone creates a key.
create table public.api_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  max_keys int not null default 1 check (max_keys >= 0),
  per_minute int not null default 60 check (per_minute > 0),
  per_day int default 5000 check (per_day > 0),          -- null = no daily limit
  tomtom_per_minute int not null default 2 check (tomtom_per_minute >= 0),
  tomtom_per_day int not null default 50 check (tomtom_per_day >= 0),
  note text,                                             -- for admins, e.g. why the limits were raised
  created_at timestamptz not null default now()
);

create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  user_id uuid references auth.users (id) on delete cascade, -- who made it on the docs site; null = made by hand
  key_hash text not null unique,          -- hex SHA-256 of the key
  key_prefix text not null,               -- first 12 characters, to recognise a key in lists
  per_minute int not null default 60 check (per_minute > 0),
  per_day int default 5000 check (per_day > 0),
  tomtom_per_minute int not null default 2 check (tomtom_per_minute >= 0),
  tomtom_per_day int not null default 50 check (tomtom_per_day >= 0),
  window_start timestamptz,               -- current one-minute windows (all requests, and TomTom ones)
  window_count int not null default 0,
  tomtom_window_start timestamptz,
  tomtom_window_count int not null default 0,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index api_keys_user_idx on public.api_keys (user_id);

-- Requests per key per day (London date). Rejected = over a limit.
create table public.api_usage (
  key_id uuid not null references public.api_keys (id) on delete cascade,
  day date not null,
  requests int not null default 0,
  tomtom_requests int not null default 0,
  rejected int not null default 0,
  primary key (key_id, day)
);

-- Nobody but the service role (the server) and admins in the dashboard can read or write these.
alter table public.api_accounts enable row level security;
alter table public.api_keys enable row level security;
alter table public.api_usage enable row level security;
revoke all on public.api_accounts, public.api_keys, public.api_usage from anon, authenticated;

-- Called by the server for every API key request: checks the key, applies its limits and counts the request.
-- p_tomtom = the endpoint calls TomTom, so the TomTom limits apply. Returns null for an unknown or revoked key.
create function public.use_api_key(p_hash text, p_tomtom boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w timestamptz := date_trunc('minute', now());
  today date := (now() at time zone 'Europe/London')::date;
  k public.api_keys;
  minute_count int; minute_limit int; day_limit int; day_used int; why text;
begin
  -- Updating the key's row also locks it, so one key's requests are counted one at a time.
  if p_tomtom then
    update public.api_keys a set
      tomtom_window_count = case when a.tomtom_window_start = w then a.tomtom_window_count + 1 else 1 end,
      tomtom_window_start = w, last_used_at = now()
    where a.key_hash = p_hash and a.revoked_at is null
    returning * into k;
    if not found then return null; end if;
    minute_count := k.tomtom_window_count; minute_limit := k.tomtom_per_minute; day_limit := k.tomtom_per_day;
    select u.tomtom_requests into day_used from public.api_usage u where u.key_id = k.id and u.day = today;
  else
    update public.api_keys a set
      window_count = case when a.window_start = w then a.window_count + 1 else 1 end,
      window_start = w, last_used_at = now()
    where a.key_hash = p_hash and a.revoked_at is null
    returning * into k;
    if not found then return null; end if;
    minute_count := k.window_count; minute_limit := k.per_minute; day_limit := k.per_day;
    select u.requests into day_used from public.api_usage u where u.key_id = k.id and u.day = today;
  end if;
  day_used := coalesce(day_used, 0);
  why := case when minute_count > minute_limit then 'minute' when day_limit is not null and day_used >= day_limit then 'day' end;

  insert into public.api_usage as u (key_id, day, requests, tomtom_requests, rejected)
  values (k.id, today, (why is null)::int, (why is null and p_tomtom)::int, (why is not null)::int)
  on conflict (key_id, day) do update set
    requests = u.requests + excluded.requests, tomtom_requests = u.tomtom_requests + excluded.tomtom_requests,
    rejected = u.rejected + excluded.rejected;

  return jsonb_build_object(
    'allowed', why is null, 'limited_by', why, 'tomtom', p_tomtom,
    'per_minute', minute_limit, 'remaining', greatest(minute_limit - minute_count, 0),
    'per_day', day_limit, 'remaining_today', case when day_limit is null then null else greatest(day_limit - day_used - (why is null)::int, 0) end,
    'reset_at', case when why = 'day' then ((today + 1)::timestamp at time zone 'Europe/London') else w + interval '1 minute' end);
end $$;

-- Makes a new key and returns it. This is the only time the key is shown: copy it then.
-- With p_user_id (the docs site), the person's api_accounts row decides how many keys they can have and the limits.
create function public.create_api_key(p_name text, p_per_minute int default 60, p_user_id uuid default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  k text := 'cmk_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  acct public.api_accounts;
begin
  if p_user_id is null then
    insert into public.api_keys (name, key_hash, key_prefix, per_minute)
    values (left(p_name, 80), encode(sha256(convert_to(k, 'UTF8')), 'hex'), left(k, 12), p_per_minute);
    return k;
  end if;
  perform pg_advisory_xact_lock(hashtext(p_user_id::text));
  insert into public.api_accounts (user_id) values (p_user_id) on conflict do nothing;
  select * into acct from public.api_accounts a where a.user_id = p_user_id;
  if (select count(*) from public.api_keys a where a.user_id = p_user_id and a.revoked_at is null) >= acct.max_keys then
    raise exception 'key_limit: you can have % active API key%', acct.max_keys, case when acct.max_keys = 1 then '' else 's' end
      using errcode = 'P0001';
  end if;
  insert into public.api_keys (name, user_id, key_hash, key_prefix, per_minute, per_day, tomtom_per_minute, tomtom_per_day)
  values (left(p_name, 80), p_user_id, encode(sha256(convert_to(k, 'UTF8')), 'hex'), left(k, 12),
    acct.per_minute, acct.per_day, acct.tomtom_per_minute, acct.tomtom_per_day);
  return k;
end $$;

-- Supabase lets anon/authenticated run new functions by default; these are for the server only.
revoke execute on function public.use_api_key(text, boolean), public.create_api_key(text, int, uuid) from public, anon, authenticated;
grant execute on function public.use_api_key(text, boolean), public.create_api_key(text, int, uuid) to service_role;

-- One row per key: its limits, today's requests (all and TomTom), the last 30 days and all time.
create view public.api_key_usage with (security_invoker = true) as
select k.id, k.user_id, k.name, k.key_prefix, k.per_minute, k.per_day, k.tomtom_per_minute, k.tomtom_per_day,
  k.created_at, k.last_used_at, k.revoked_at,
  coalesce(sum(u.requests) filter (where u.day = (now() at time zone 'Europe/London')::date), 0) as today,
  coalesce(sum(u.tomtom_requests) filter (where u.day = (now() at time zone 'Europe/London')::date), 0) as tomtom_today,
  coalesce(sum(u.requests) filter (where u.day > (now() at time zone 'Europe/London')::date - 30), 0) as last_30_days,
  coalesce(sum(u.requests), 0) as total,
  coalesce(sum(u.rejected), 0) as rate_limited
from public.api_keys k left join public.api_usage u on u.key_id = k.id
group by k.id
order by k.created_at;
revoke all on public.api_key_usage from anon, authenticated;
