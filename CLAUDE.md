# Commuter: notes for Claude

Multi-user commute planner for Greater Manchester (working name; the brand is still to be chosen). See README.md for setup.
This repository is public: keep personal details (addresses, postcodes, emails, Vercel/Supabase ids) and secrets out
of code, docs, examples, screenshots and commit messages. Use public places (e.g. M2 5PD) in examples.

## Working agreements
- Owner: Adam. Prefers direct, frank assessments; keep running costs at or near zero.
- Never handle secrets (TomTom key, Supabase keys, CRON_SECRET): Adam adds them in Vercel/Supabase himself.
- Deploy to a Vercel preview first and check it before production.
- `npm test` runs plain-Node tests (no network). Keep `lib/engine` and `lib/server/core.js` free of Next.js imports so they stay testable.

## Product decisions
- Supabase Auth, email magic link only. Greater Manchester only (Metrolink timetable coverage).
- First run: home address → add route (destination, leave window, days, parking cost) → app suggests every park and ride
  option plus driving, ranked on estimates → user picks routes to track.
- Plans: free = 2 automatic routes, premium = 10 (planned £1.99/month; billing NOT built yet). Limit enforced by a
  Postgres trigger; users cannot change their own plan.
- Ranking: total minutes + daily cost at £30/hour (`COSTS.valueOfTimePerHour`). Tags: Best, Fastest, Cheapest.
- Tram leg: direct trams only; alight at the stop with the lowest wait + tram + walk to the destination. Fares use the
  TfGM zone map (`FARES` in lib/engine/config.js, checked 15 Oct 2026).
- TomTom: stick with TomTom. Free tier = 20,000 routing requests/month (≈35 free users at 2 routes, 1-hour windows).
  Use a separate key from Adam's personal site, which uses ~15k/month on its own.

## Status (15 Oct 2026)
- Built and tested locally: schema (RLS/limits on local Postgres), engine + core tests, full onboarding flow in a
  browser harness. NOT yet run: real `next build`, real Supabase, real TomTom.
- Next: create Supabase project + run supabase/migrations/0001_init.sql, set magic-link template and redirect URLs,
  connect this repo to a new Vercel project, add env vars, deploy preview, fix build issues.
- Timetable data (lib/engine/timetable-data.js) is rebuilt every Monday by the "Refresh tram timetable" GitHub Action
  (pushes to main after tests). Manual rebuild: scripts/build_timetable.py with a fresh TfGM GTFS zip.
- One API (/api/v1, Oct 2026), merged from the tfgm-metrolink-api repo (ported to plain JS). The app's frontend uses
  it too: signed-in people from the app's own pages (cookie + same-origin), or an API key; /me is app-only. Keys:
  migration 0002, self-serve on /docs/api-keys (Fumadocs, same magic link), 1 per account unless an admin raises
  api_accounts.max_keys; per-key minute/day limits, much lower for TomTom endpoints (/places). /journeys never calls TomTom.
- MCP server at /api/mcp (Oct 2026): the public /api/v1 tools for AI assistants, for everyone, not just API users.
  People sign in with the magic link through our own OAuth 2.1 server (lib/server/oauth.js, migration 0005); each
  connection is a `kind = 'mcp'` api_keys row with normal limits. Setup buttons on /docs/mcp; "Use with AI" in the app.
- Live tram times: not possible for now. TfGM closed its developer portal (Oct 2026); existing API keys still work but
  no new ones are issued, and Adam has none. Branch `archive/live-tram-times` holds a working implementation (TFGM_API_KEY) if that changes.

## Related
- Adam's personal single-user site (a separate Vercel project, not in this repo). Its journeys end at
  St Peter's Square or Market Street with no walk; it has a 5-minute weekday morning job storing readings in Vercel Blob.
