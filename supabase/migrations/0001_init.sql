-- Commute planner: users, their routes, and live readings taken by the background job.
-- Run once in the Supabase SQL editor (or `supabase db push`).

-- Plans: how many routes each plan can have checked automatically. Premium isn't sold yet.
create table public.plans (
  id text primary key,
  max_routes int not null
);
insert into public.plans (id, max_routes) values ('free', 2), ('premium', 10);

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  home_label text,
  home_lat double precision,
  home_lon double precision,
  mpg numeric not null default 30 check (mpg > 0 and mpg < 200),
  plan text not null default 'free' references public.plans (id),
  created_at timestamptz not null default now()
);

create table public.routes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  dest_label text not null,
  dest_lat double precision not null,
  dest_lon double precision not null,
  mode text not null check (mode in ('park_ride', 'drive')),
  stop_id text,                         -- park and ride id (lib/engine/config.js) when mode = 'park_ride'
  parking_cost numeric not null default 0 check (parking_cost >= 0),
  leave_from time not null default '07:00',
  leave_to time not null default '08:30',
  days smallint[] not null default '{1,2,3,4,5}', -- ISO weekdays, 1 = Monday
  active boolean not null default true, -- checked automatically by the background job
  created_at timestamptz not null default now(),
  check (mode = 'drive' or stop_id is not null),
  check (leave_to >= leave_from),
  check (days <@ '{1,2,3,4,5,6,7}' and cardinality(days) between 1 and 7)
);
create index routes_user_idx on public.routes (user_id);
create index routes_active_idx on public.routes (active) where active;

-- One row per route per 5-minute slot, written by the background job (or "check now").
create table public.readings (
  id bigint generated always as identity primary key,
  route_id uuid not null references public.routes (id) on delete cascade,
  taken_at timestamptz not null default now(),
  local_date date not null,
  slot time not null,
  total_mins int,
  drive_mins int,
  delay_mins int,
  cost numeric,
  flags text not null default '',          -- e = TomTom error, n = no trams, f = car park likely full
  detail jsonb,                            -- full journey breakdown (tram times, alight stop, ...)
  unique (route_id, local_date, slot)
);
create index readings_route_time_idx on public.readings (route_id, taken_at desc);

-- New users get a profile automatically.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Users can't change their own plan (only the service role can, e.g. from a future billing webhook).
create function public.protect_plan() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.plan is distinct from old.plan and coalesce(auth.role(), '') <> 'service_role' then
    new.plan := old.plan;
  end if;
  return new;
end $$;
create trigger profiles_protect_plan before update on public.profiles
  for each row execute function public.protect_plan();

-- Enforce the plan's route limit on active routes, in the database so no client can get round it.
create function public.enforce_route_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare lim int; n int;
begin
  if not new.active then return new; end if;
  select p.max_routes into lim from public.profiles pr join public.plans p on p.id = pr.plan where pr.user_id = new.user_id;
  select count(*) into n from public.routes r where r.user_id = new.user_id and r.active and r.id <> new.id;
  if n >= coalesce(lim, 2) then
    raise exception 'route_limit: your plan allows % automatic routes', coalesce(lim, 2) using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger routes_limit before insert or update of active on public.routes
  for each row execute function public.enforce_route_limit();

-- Row level security: everyone sees only their own data. The background job uses the service role.
alter table public.plans enable row level security;
alter table public.profiles enable row level security;
alter table public.routes enable row level security;
alter table public.readings enable row level security;

create policy "plans are readable" on public.plans for select to authenticated using (true);
create policy "own profile" on public.profiles for select to authenticated using (user_id = (select auth.uid()));
create policy "update own profile" on public.profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own routes" on public.routes for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own readings" on public.readings for select to authenticated
  using (exists (select 1 from public.routes r where r.id = route_id and r.user_id = (select auth.uid())));
