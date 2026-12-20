# Commute Planner

Find the quickest way into work across Greater Manchester: drive to a Metrolink park and ride and take the tram,
or drive all the way, ranked on live traffic, tram timetables and cost.

- **Sign in** with an email magic link (Supabase Auth).
- **First run:** enter your home address, then a destination. The app suggests every park and ride option plus
  driving, using estimated drive times and TfGM's tram timetable; pick the ones to track, your leave window and days.
- **Automatic checks:** a background job (Vercel Cron, every 5 minutes) gets a live TomTom traffic time for each
  active route while its leave window is open, and saves it. Routes from nearby homes to the same place share requests.
- **Plans:** free = 2 automatic routes, premium = 10 (not sold yet). Limits are enforced in the database.
  Routes are automatic by default up to the limit; ones paused only because the plan was full turn on again when
  there's room (e.g. after upgrading). "Automatic checks" on the dashboard picks which ones.
- **One API** (`/api/v1`, docs at `/docs`): the app and other apps use the same endpoints. Other apps need an API
  key, which people create themselves after signing in. See [Public API and docs](#public-api-and-docs).

## Stack

Next.js (App Router, JavaScript) on Vercel · Supabase (Postgres + Auth, row level security) · TomTom Routing + Search ·
TfGM GTFS timetable (Open Government Licence).

```
app/(app)/           the app's pages
app/api/             the API (app/api/v1) and the cron job (app/api/cron/collect)
app/(app)/components/App.jsx   the app (dashboard, onboarding, add/edit route), all through /api/v1
lib/engine/          journey maths: tram legs, fares, drive estimates, TomTom (no framework code)
lib/server/core.js   shared server logic (due checks, readings, history)
lib/supabase/        Supabase clients (browser, server, service role)
lib/metrolink/       scheduled Metrolink departures, stops and lines for the public API
lib/server/api*.js   API wrapper (who can call, limits, caching, errors) and API key checks
app/api/v1/          the API (the app uses it too); openapi.json is the spec
app/(docs), content/docs, lib/docs   the docs site at /docs (Fumadocs), with the API keys page
scripts/build-metrolink.mjs  builds data/metrolink.json from TfGM's GTFS zip (runs before every build)
supabase/migrations/ database schema, policies and plan limits
scripts/build_timetable.py   rebuilds lib/engine/timetable-data.js from TfGM's GTFS zip
tests/               `npm test` (plain Node)
```

## No-database mode (TomTom only)

Leave the Supabase variables unset and the app runs with just `TOMTOM_API_KEY`: no sign-in, and each browser keeps
its own home, routes and live checks in local storage. Live checks run while the page is open (see below); the background
job, plans and history across devices need Supabase. Setting the Supabase variables (and redeploying) switches the
accounts version back on. In this mode there are no accounts, so the API lets the app's own pages through unsigned
(other callers still need a key, and keys need Supabase). It's for local development (`npm run dev`): a deployed build
without Supabase shows "Not open yet" and the API answers nobody, unless you set `ALLOW_NO_DATABASE=1` on purpose.

## Setup

1. **Supabase:** create a project (London region). Run `supabase/migrations/0001_init.sql`, then
   `0002_api_keys.sql`, `0003_auto_routes.sql` and `0005_mcp_oauth.sql`, in that order, in the SQL editor.
   - Auth → URL configuration: set Site URL to the app's URL and add `https://<your-domain>/**` to redirect URLs.
   - Auth → Email templates → Magic link **and** Confirm signup (first-time emails use this one): change the link to
     `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next={{ .RedirectTo }}` so links work when
     opened in a different browser or the phone's mail app, and return to the app or the API keys page.
   - Supabase's built-in email sender is rate-limited (a few emails an hour). Before inviting users, add custom SMTP
     (e.g. Resend's free tier) under Auth → SMTP.
2. **Vercel:** import the GitHub repo. Add environment variables (the Vercel Supabase integration adds the first three):
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TOMTOM_API_KEY`,
   and optionally `CRON_SECRET` (Vercel Cron sends it automatically).
3. Deploy. Cron needs a Pro plan for every-5-minute schedules.

## Public API and docs

Everything goes through one API under `/api/v1` (merged from the former tfgm-metrolink-api repo), including the app's
own screens. The docs, with a playground for every endpoint, are at `/docs`; the spec is `/api/v1/openapi.json`.

- **Journeys:** `/journeys` (park and ride or drive, ranked; estimates, no TomTom), `/park-and-rides`, `/places`
  (address search, TomTom).
- **Metrolink:** `/stops`, `/stops/{stop}`, `/stops/{stop}/departures`, `/routes`, `/routes/{route}` (scheduled times).
- **Your account** (`/me/...`): dashboard, live checks, profile, routes and history. The app only.
- **Public:** `/status`, `/openapi.json`.

**Who can call it** (`lib/server/api.js`): a signed-in person from the app's own pages (session cookie and a
same-origin request), or anyone with an API key. Signed-in people can't use the API from scripts or other sites
without a key, and `/me` never accepts a key.

**API keys** (`supabase/migrations/0002_api_keys.sql`): people sign in on `/docs/api-keys` with the same magic link
as the app and create their key there. Only a SHA-256 hash is stored. Each account gets 1 active key; admins raise
`max_keys` (and the limits new keys get) in the `api_accounts` table, or change one key in `api_keys`. Every key
request calls `use_api_key`, which applies the key's limits and counts usage per day (`select * from api_key_usage`).
Default limits: 60 a minute and 5,000 a day, and for endpoints that call TomTom (`/places`) 2 a minute and 50 a day.
Over a limit returns 429 with `Retry-After`.

**MCP server** (`/api/mcp`, `lib/mcp`): the same tools for AI assistants over MCP (Streamable HTTP, stateless, JSON
only; protocol 2025-03-26 to 2026-07-28). Each tool call runs the matching `/api/v1` handler with the caller's
token, so it counts against that token's limits. `/me` isn't exposed. People connect from `/docs/mcp` (Add to
Cursor / VS Code buttons, or paste the URL into Claude or ChatGPT) and sign in with the usual magic link: OAuth 2.1
in `lib/server/oauth.js` (discovery under `/.well-known`, stateless dynamic client registration, PKCE, approve page
at `/oauth/authorize`). Approving mints a token that is an `api_keys` row with `kind = 'mcp'` (migration 0005), with
the account's usual limits; it doesn't count towards the 1-key limit and is listed on `/docs/api-keys` to disconnect.
API keys also work as bearer tokens (or `?api_key=`).

**Caching:** `/status` and the spec are cached by Vercel's CDN. Other answers are cached only in the caller's
browser (the CDN can't check keys or sign-in): stops and lines for an hour, departures for 30 seconds, journeys for
1 to 10 minutes, history for 2 minutes, address searches for a day (also kept on the server, so a repeat costs no
TomTom request). The dashboard is never cached; the app keeps its last copy for offline use.

**Docs site** (Fumadocs): `content/docs` (Markdown pages), `app/(docs)` (its own root layout, so its Tailwind styles
never reach the app in `app/(app)`), `lib/docs`. After changing `openapi.json`, run `npm run docs:generate` to rebuild
the API reference pages.

**Metrolink data:** `npm run build` first runs `npm run data`, which downloads TfGM's GTFS zip and writes
`data/metrolink.json` (not committed), so each deploy has the latest timetable; the weekly timetable refresh push
triggers one. If TfGM's download fails, the build fails and the previous deploy stays live. Offline:
`GTFS_FILE=path/to/TfGMgtfsnew.zip npm run data`.

## TomTom usage

The free tier is 20,000 routing requests a month. One automatic route with a 1-hour window on weekdays uses about
13 checks a day, about 280 a month, so the free tier covers roughly 70 routes (about 35 free users) before needing
pay-as-you-go credit. Address searches also count.

The dashboard loads live times when it opens and refreshes them every minute while it's the focused window
(`EXTRAS.liveRefreshSecs`). Each refresh costs one request per route with live checks on, so a page kept in front of
you uses about 60 requests an hour per route. A TomTom answer under 55 seconds old (`EXTRAS.liveReuseSecs`) is reused
for other tabs, other people on the same route and the background job. The last refresh is kept in the browser, so
the page shows it straight away on the next visit and keeps showing it when offline.

## Timetable

`lib/engine/timetable-data.js` covers a fixed date range; after it ends, the same weekday from the data is used and
the app says so.

The **Refresh tram timetable** GitHub Action (`.github/workflows/refresh-timetable.yml`) rebuilds it every Monday from
https://odata.tfgm.com/opendata/downloads/TfGMgtfsnew.zip, six weeks ahead. It runs `npm test` and checks the data
covers the next four weeks with a normal service, then pushes to main (Vercel redeploys). If anything fails it commits
nothing and GitHub emails you. Run it by hand from the Actions tab ("Run workflow"). To do it locally instead:
`python3 scripts/build_timetable.py TfGMgtfsnew.zip [last-date]`, commit and push.

## Licence

No licence is granted. The code is public to read, but all rights are reserved: you may not copy, modify or
redistribute it without permission. The tram timetable comes from TfGM under the Open Government Licence.
