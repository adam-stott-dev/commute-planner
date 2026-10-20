-- API keys for the public API (/api/v1). Independent of 0001: it can be run on its own, so API keys can work while
-- the app itself stays in no-database mode. Run once in the Supabase SQL editor (or `supabase db push`).
--
-- Only a SHA-256 hash of each key is stored; the key itself is shown once, when it's created.
--   Create:  select public.create_api_key('Name of the app or person', 60);   -- 60 = requests per minute
--   Revoke:  update public.api_keys set revoked_at = now() where key_prefix = 'cmk_1a2b3c4d';
--   Usage:   select * from public.api_key_usage;

create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  key_hash text not null unique,          -- hex SHA-256 of the key
  key_prefix text not null,               -- first 12 characters, to recognise a key in lists
  per_minute int not null default 60 check (per_minute > 0),
  window_start timestamptz,               -- current one-minute rate limit window
  window_count int not null default 0,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

-- Requests per key per day (London date). Rejected = over the rate limit.
create table public.api_usage (
  key_id uuid not null references public.api_keys (id) on delete cascade,
  day date not null,
  requests int not null default 0,
  rejected int not null default 0,
  primary key (key_id, day)
);

-- Nobody but the service role (the server) can read or write these.
alter table public.api_keys enable row level security;
alter table public.api_usage enable row level security;
revoke all on public.api_keys, public.api_usage from anon, authenticated;

-- Called by the server for every API request: checks the key, applies its per-minute limit and counts the request.
-- Returns null for an unknown or revoked key.
create function public.use_api_key(p_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w timestamptz := date_trunc('minute', now());
  k public.api_keys;
  ok boolean;
begin
  update public.api_keys a set
    window_count = case when a.window_start = w then a.window_count + 1 else 1 end,
    window_start = w,
    last_used_at = now()
  where a.key_hash = p_hash and a.revoked_at is null
  returning * into k;
  if not found then return null; end if;

  ok := k.window_count <= k.per_minute;
  insert into public.api_usage as u (key_id, day, requests, rejected)
  values (k.id, (now() at time zone 'Europe/London')::date, case when ok then 1 else 0 end, case when ok then 0 else 1 end)
  on conflict (key_id, day) do update set requests = u.requests + excluded.requests, rejected = u.rejected + excluded.rejected;

  return jsonb_build_object(
    'allowed', ok, 'per_minute', k.per_minute, 'remaining', greatest(k.per_minute - k.window_count, 0),
    'reset_at', w + interval '1 minute', 'name', k.name);
end $$;

-- Makes a new key and returns it. This is the only time the key is shown: copy it then.
create function public.create_api_key(p_name text, p_per_minute int default 60) returns text
language plpgsql security definer set search_path = '' as $$
declare k text := 'cmk_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  insert into public.api_keys (name, key_hash, key_prefix, per_minute)
  values (p_name, encode(sha256(convert_to(k, 'UTF8')), 'hex'), left(k, 12), p_per_minute);
  return k;
end $$;

-- Supabase lets anon/authenticated run new functions by default; these are for the server only.
revoke execute on function public.use_api_key(text), public.create_api_key(text, int) from public, anon, authenticated;
grant execute on function public.use_api_key(text), public.create_api_key(text, int) to service_role;

-- One row per key: today's requests, the last 30 days and all time.
create view public.api_key_usage with (security_invoker = true) as
select k.name, k.key_prefix, k.per_minute, k.created_at, k.last_used_at, k.revoked_at,
  coalesce(sum(u.requests) filter (where u.day = (now() at time zone 'Europe/London')::date), 0) as today,
  coalesce(sum(u.requests) filter (where u.day > (now() at time zone 'Europe/London')::date - 30), 0) as last_30_days,
  coalesce(sum(u.requests), 0) as total,
  coalesce(sum(u.rejected), 0) as rate_limited
from public.api_keys k left join public.api_usage u on u.key_id = k.id
group by k.id
order by k.created_at;
revoke all on public.api_key_usage from anon, authenticated;
