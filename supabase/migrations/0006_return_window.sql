-- The trip home: each route gets a leave-work window, like the morning leave window. The app estimates the journey
-- back (walk, direct tram back to the park and ride where the car is, drive home) from the timetable, so it costs no
-- TomTom quota. Run after 0001-0005 (0004 and 0005 come with PRs #9 and #8; this one doesn't depend on them).
alter table public.routes add column return_from time not null default '17:00';
alter table public.routes add column return_to time not null default '18:00';
alter table public.routes add constraint routes_return_window check (return_to >= return_from);
