-- AI assistant connections (MCP over OAuth). Run once in the Supabase SQL editor after 0004 (it only builds on 0002).
--
-- When someone connects an assistant (Claude, ChatGPT, Cursor...) and approves it on /oauth/authorize, the
-- assistant gets its own token: a row in api_keys with kind = 'mcp'. So it has the account's usual limits and
-- usage counting, doesn't use up the person's 1 API key, and they can disconnect it on the API keys page.
-- One connection per app: connecting the same app again replaces the old token. At most 10 per person (the oldest
-- go first).
--
--   Connections:      select * from public.api_key_usage where kind = 'mcp';
--   Disconnect all:   update public.api_keys set revoked_at = now() where kind = 'mcp' and user_id = '...';

alter table public.api_keys
  add column kind text not null default 'api' check (kind in ('api', 'mcp')),
  add column oauth_client text;               -- the OAuth client_id, for kind = 'mcp'

-- One-time codes from the approve step, swapped for a token within 5 minutes. Only a hash is stored.
create table public.oauth_codes (
  code_hash text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  client_id text not null,
  client_name text,
  redirect_uri text not null,
  code_challenge text not null,               -- PKCE S256
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.oauth_codes enable row level security;
revoke all on public.oauth_codes from anon, authenticated;

-- The 1-key limit is for API keys only; assistant connections don't count.
create or replace function public.create_api_key(p_name text, p_per_minute int default 60, p_user_id uuid default null) returns text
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
  if (select count(*) from public.api_keys a where a.user_id = p_user_id and a.kind = 'api' and a.revoked_at is null) >= acct.max_keys then
    raise exception 'key_limit: you can have % active API key%', acct.max_keys, case when acct.max_keys = 1 then '' else 's' end
      using errcode = 'P0001';
  end if;
  insert into public.api_keys (name, user_id, key_hash, key_prefix, per_minute, per_day, tomtom_per_minute, tomtom_per_day)
  values (left(p_name, 80), p_user_id, encode(sha256(convert_to(k, 'UTF8')), 'hex'), left(k, 12),
    acct.per_minute, acct.per_day, acct.tomtom_per_minute, acct.tomtom_per_day);
  return k;
end $$;

-- The token endpoint: uses up a code (once), checks it belongs to this client, redirect URI and PKCE verifier
-- (p_challenge = S256 of the verifier, worked out by the server), and returns a new token. Null if anything is off.
create function public.oauth_exchange_code(p_code_hash text, p_client_id text, p_redirect_uri text, p_challenge text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  c public.oauth_codes;
  acct public.api_accounts;
  k text := 'cmt_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  update public.oauth_codes o set used_at = now()
  where o.code_hash = p_code_hash and o.used_at is null and o.expires_at > now()
  returning * into c;
  if not found then return null; end if;
  if c.client_id <> p_client_id or c.redirect_uri <> p_redirect_uri or c.code_challenge <> p_challenge then return null; end if;

  perform pg_advisory_xact_lock(hashtext(c.user_id::text));
  insert into public.api_accounts (user_id) values (c.user_id) on conflict do nothing;
  select * into acct from public.api_accounts a where a.user_id = c.user_id;

  -- Connecting the same app again replaces its old token; keep at most 10 (this one included).
  update public.api_keys a set revoked_at = now()
  where a.user_id = c.user_id and a.kind = 'mcp' and a.revoked_at is null
    and (a.oauth_client = c.client_id or a.id in (
      select b.id from public.api_keys b where b.user_id = c.user_id and b.kind = 'mcp' and b.revoked_at is null
      order by b.created_at desc offset 9));

  insert into public.api_keys (name, user_id, kind, oauth_client, key_hash, key_prefix, per_minute, per_day, tomtom_per_minute, tomtom_per_day)
  values (left(coalesce(nullif(c.client_name, ''), 'AI assistant'), 80), c.user_id, 'mcp', c.client_id,
    encode(sha256(convert_to(k, 'UTF8')), 'hex'), left(k, 12),
    acct.per_minute, acct.per_day, acct.tomtom_per_minute, acct.tomtom_per_day);

  delete from public.oauth_codes o where o.expires_at < now() - interval '1 day';
  return k;
end $$;
revoke execute on function public.oauth_exchange_code(text, text, text, text) from public, anon, authenticated;
grant execute on function public.oauth_exchange_code(text, text, text, text) to service_role;

-- Same view as 0002, with the kind added at the end.
create or replace view public.api_key_usage with (security_invoker = true) as
select k.id, k.user_id, k.name, k.key_prefix, k.per_minute, k.per_day, k.tomtom_per_minute, k.tomtom_per_day,
  k.created_at, k.last_used_at, k.revoked_at,
  coalesce(sum(u.requests) filter (where u.day = (now() at time zone 'Europe/London')::date), 0) as today,
  coalesce(sum(u.tomtom_requests) filter (where u.day = (now() at time zone 'Europe/London')::date), 0) as tomtom_today,
  coalesce(sum(u.requests) filter (where u.day > (now() at time zone 'Europe/London')::date - 30), 0) as last_30_days,
  coalesce(sum(u.requests), 0) as total,
  coalesce(sum(u.rejected), 0) as rate_limited,
  k.kind
from public.api_keys k left join public.api_usage u on u.key_id = k.id
group by k.id
order by k.created_at;
revoke all on public.api_key_usage from anon, authenticated;
