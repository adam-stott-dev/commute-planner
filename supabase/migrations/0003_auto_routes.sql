-- Routes are checked automatically by default, up to the plan's limit. A route the person pauses themselves stays
-- paused; one that was only paused because the plan was full is turned on again by the app when a slot frees up
-- (after an upgrade, or after deleting or pausing another route). Run after 0001 and 0002.
alter table public.routes add column paused_by_user boolean not null default false;
