# Commute Planner

Find the quickest way into work across Greater Manchester: drive to a Metrolink park and ride and take the tram,
or drive all the way, ranked on live traffic, tram timetables and cost.

- **Sign in** with an email magic link (Supabase Auth).
- **First run:** enter your home address, then a destination. The app suggests every park and ride option plus
  driving, using estimated drive times and TfGM's tram timetable; pick the ones to track, your leave window and days.
- **Automatic checks:** a background job (Vercel Cron, every 5 minutes) gets a live TomTom traffic time for each
  active route while its leave window is open, and saves it. Routes from nearby homes to the same place share requests.
- **Plans:** free = 2 automatic routes, premium = 10 (not sold yet). Limits are enforced in the database.

## Stack

Next.js (App Router, JavaScript) on Vercel · Supabase (Postgres + Auth, row level security) · TomTom Routing + Search ·
TfGM GTFS timetable (Open Government Licence).

```
app/                 pages, API routes (app/api/*) and the cron job (app/api/cron/collect)
app/components/App.jsx   the signed-in app (dashboard, onboarding, add/edit route)
lib/engine/          journey maths: tram legs, fares, drive estimates, TomTom (no framework code)
lib/server/core.js   shared server logic (due checks, readings, history)
lib/supabase/        Supabase clients (browser, server, service role)
supabase/migrations/ database schema, policies and plan limits
scripts/build_timetable.py   rebuilds lib/engine/timetable-data.js from TfGM's GTFS zip
tests/               `npm test` (plain Node)
```

## No-database mode (TomTom only)

Leave the Supabase variables unset and the app runs with just `TOMTOM_API_KEY`: no sign-in, and each browser keeps
its own home, routes and live checks in local storage. Live checks run while the page is open (see below); the background
job, plans and history across devices need Supabase. Setting the Supabase variables (and redeploying) switches the
accounts version back on. Note that in this mode the address search and live check endpoints are open to anyone with
the URL, so keep the URL private or watch TomTom usage.

## Setup

1. **Supabase:** create a project (London region). Run `supabase/migrations/0001_init.sql` in the SQL editor.
   - Auth → URL configuration: set Site URL to the app's URL and add `https://<your-domain>/auth/confirm` to redirect URLs.
   - Auth → Email templates → Magic link: change the link to
     `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email` so links work when opened in a different
     browser or the phone's mail app.
   - Supabase's built-in email sender is rate-limited (a few emails an hour). Before inviting users, add custom SMTP
     (e.g. Resend's free tier) under Auth → SMTP.
2. **Vercel:** import the GitHub repo. Add environment variables (the Vercel Supabase integration adds the first three):
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TOMTOM_API_KEY`,
   and optionally `CRON_SECRET` (Vercel Cron sends it automatically).
3. Deploy. Cron needs a Pro plan for every-5-minute schedules.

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
