// Public API (/api/v1): Metrolink timetable, API keys and journeys. Plain Node, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { zipSync } from "fflate";
import { buildData, cleanStopName } from "../scripts/build-metrolink.mjs";
import { Timetable } from "../lib/metrolink/timetable.js";
import { localToInstant, formatLocalIso } from "../lib/metrolink/time.js";
import { checkApiKey, hashKey, keyStoreConfig } from "../lib/server/api-keys.js";
import { apiRoute, pointParam, fromApp } from "../lib/server/api.js";
import { apiJourneys, parkAndRides, nextLeave, profileInput, routeInput, routePatch, routesToResume } from "../lib/server/core.js";
import { handleKeyRequest } from "../lib/server/key-accounts.js";
import { londonDate } from "../lib/engine/journey.js";

const fixtureDir = path.join(import.meta.dirname, "fixtures", "gtfs");
let fixture;
function loadFixture() {
  if (!fixture) {
    const files = {};
    for (const name of readdirSync(fixtureDir)) files[name] = new Uint8Array(readFileSync(path.join(fixtureDir, name)));
    const log = console.log;
    console.log = () => {};
    try { fixture = buildData(zipSync(files), "fixture"); } finally { console.log = log; }
  }
  return new Timetable(fixture);
}

test("keeps Metrolink routes, merging them into lines", () => {
  const tt = loadFixture();
  assert.deepEqual(tt.data.routes.map((r) => [r.id, r.mode, r.gtfsIds]), [["purple-line", "tram", ["PURP", "PURP2"]], ["replacement-bus", "bus", ["RB1"]]]);
  assert.equal(tt.findRoute("purple").longName, "Etihad Campus - Piccadilly"); // from the busiest pattern
  assert.equal(tt.findRoute("PURP2").id, "purple-line");
});

test("groups platforms into stops", () => {
  const tt = loadFixture();
  assert.deepEqual(tt.data.stops.map((s) => s.id), ["etihad-campus", "new-islington", "piccadilly"]);
  assert.equal(tt.findStop("piccadilly").platforms.length, 2);
  assert.equal(tt.findStop("9400ZZMAPIC2").id, "piccadilly");
  assert.equal(tt.findStop("Etihad Campus").id, "etihad-campus");
});

test("cleans stop names", () => {
  assert.equal(cleanStopName("Piccadilly (Manchester Metrolink)"), "Piccadilly");
  assert.equal(cleanStopName("Market Street Metrolink Stop"), "Market Street");
  assert.equal(cleanStopName("Exchange Square Tram Stop"), "Exchange Square");
});

test("weekday departures, de-duplicated and excluding the terminating stop", () => {
  const tt = loadFixture();
  const from = new Date("2026-10-16T07:55:00+01:00"); // Friday
  const deps = tt.departures(tt.findStop("piccadilly"), { from, limit: 10, withinMinutes: 60 });
  assert.equal(deps.length, 1);
  assert.equal(deps[0].tripId, "T1");
  assert.equal(deps[0].scheduledDeparture, "2026-10-16T08:00:00+01:00");
  assert.equal(deps[0].minutesUntilDeparture, 5);
  assert.equal(deps[0].platform.code, "A");
  assert.equal(deps[0].destination, "Etihad Campus");
  // T2 terminates at Piccadilly, so Etihad Campus only lists trams leaving it
  assert.deepEqual(tt.departures(tt.findStop("etihad-campus"), { from, limit: 10, withinMinutes: 60 }).map((d) => d.tripId), ["T2"]);
});

test("after-midnight trips belong to the previous service day", () => {
  const tt = loadFixture();
  const deps = tt.departures(tt.findStop("piccadilly"), { from: new Date("2026-10-17T00:05:00+01:00"), limit: 5, withinMinutes: 30 });
  assert.equal(deps[0]?.tripId, "T3"); // Friday's service at 24:10
  assert.equal(deps[0].serviceDate, "2026-10-16");
  assert.equal(deps[0].scheduledDeparture, "2026-10-17T00:10:00+01:00");
});

test("calendar_dates exceptions swap services", () => {
  const tt = loadFixture();
  // Monday 19 Oct 2026: the WK service is removed and SAT added; WK2 still runs
  const deps = tt.departures(tt.findStop("piccadilly"), { from: new Date("2026-10-19T07:00:00+01:00"), limit: 10, withinMinutes: 180 });
  assert.deepEqual(deps.map((d) => d.tripId), ["T1DUP", "T4"]);
});

test("route filter and route patterns", () => {
  const tt = loadFixture();
  const route = tt.findRoute("purple-line");
  assert.ok(tt.departures(tt.findStop("new-islington"), { from: new Date("2026-10-16T07:00:00+01:00"), limit: 10, route }).length >= 2);
  const patterns = tt.routePatterns(route);
  assert.equal(patterns.length, 2);
  assert.deepEqual(patterns.find((p) => p.direction === 0).stops.map((s) => s.id), ["piccadilly", "new-islington", "etihad-campus"]);
});

test("nearby stops are sorted by distance", () => {
  const stops = loadFixture().listStops({ near: { lat: 53.4856, lon: -2.2015 }, limit: 2 });
  assert.equal(stops[0].id, "etihad-campus");
  assert.ok(stops[0].distanceMetres < 50);
});

test("local time conversion across the October clock change", () => {
  assert.equal(formatLocalIso(localToInstant("20261024", 12 * 3600)), "2026-10-24T12:00:00+01:00");
  assert.equal(formatLocalIso(localToInstant("20261025", 12 * 3600)), "2026-10-25T12:00:00+00:00");
  assert.equal(formatLocalIso(localToInstant("20261025", 25 * 3600)), "2026-10-26T01:00:00+00:00");
});

test("API keys are hashed the same way as the database does", () => {
  // select encode(sha256(convert_to('x', 'UTF8')), 'hex')
  assert.equal(hashKey("x"), "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881");
  assert.equal(keyStoreConfig({ NEXT_PUBLIC_SUPABASE_URL: "u" }), null);
  assert.deepEqual(keyStoreConfig({ SUPABASE_URL: "u", SUPABASE_SERVICE_ROLE_KEY: "k" }), { url: "u", key: "k" });
});

test("API key checks: missing, unknown, allowed, rate limited, store down", async () => {
  const now = Date.parse("2026-10-20T08:00:30Z"), reset_at = "2026-10-20T08:01:00+00:00";
  const seen = [];
  const rpc = async (hash) => {
    seen.push(hash);
    if (hash === hashKey("good")) return { allowed: true, per_minute: 60, remaining: 59, reset_at };
    if (hash === hashKey("busy")) return { allowed: false, per_minute: 60, remaining: 0, reset_at };
    return null;
  };
  assert.equal((await checkApiKey(null, { rpc, now })).code, "missing_api_key");
  assert.equal((await checkApiKey("nope", { rpc, now })).status, 401);
  assert.deepEqual(await checkApiKey("good", { rpc, now }), { ok: true, limit: 60, remaining: 59, reset: Date.parse(reset_at), dayLimit: null, dayRemaining: null });
  assert.ok(!seen.includes("good")); // only hashes leave the server
  const busy = await checkApiKey("busy", { rpc, now });
  assert.deepEqual([busy.status, busy.retryAfter], [429, 30]);
  assert.match(busy.message, /60 a minute/);

  const down = async () => { throw new Error("connection refused"); };
  const err = console.error;
  console.error = () => {};
  try {
    assert.equal((await checkApiKey("good", { rpc: down, now: now + 60000 })).ok, true); // valid a minute ago
    assert.equal((await checkApiKey("other", { rpc: down, now })).status, 503);
    assert.equal((await checkApiKey("good", { rpc: down, now: now + 11 * 60000 })).status, 503);
    assert.equal((await checkApiKey("good", { rpc: down, now: now + 60000, tomtom: true })).status, 503); // TomTom calls must be counted

  } finally { console.error = err; }
});

test("API routes send CORS and rate limit headers, and errors in one shape", async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k" });
  try {
    const check = async (k) => (k === "good" ? { ok: true, limit: 60, remaining: 10, reset: 1_800_000_000_000 } : { ok: false, status: 401, code: "invalid_api_key", message: "no" });
    const route = apiRoute(() => Response.json({ hi: 1 }), { check });
    const ok = await route(new Request("https://a.test/api/v1/x", { headers: { "X-API-Key": "good" } }));
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("access-control-allow-origin"), "*");
    assert.equal(ok.headers.get("x-ratelimit-remaining"), "10");
    const viaQuery = await route(new Request("https://a.test/api/v1/x?api_key=good"));
    assert.equal(viaQuery.status, 200);
    const bad = await route(new Request("https://a.test/api/v1/x", { headers: { "X-API-Key": "bad" } }));
    assert.deepEqual([bad.status, (await bad.json()).error.code], [401, "invalid_api_key"]);
    const pub = await apiRoute(() => Response.json({}), { isPublic: true, check })(new Request("https://a.test/api/v1/status"));
    assert.equal(pub.status, 200);
    const err = console.error;
    console.error = () => {};
    const boom = await apiRoute(() => { throw new Error("x"); }, { check })(new Request("https://a.test/", { headers: { "X-API-Key": "good" } })).finally(() => (console.error = err));
    assert.deepEqual([boom.status, (await boom.json()).error.code], [500, "internal_error"]);
  } finally { process.env = saved; }
});

test("without the key store the API is closed in production", async () => {
  const saved = { ...process.env };
  for (const k of ["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"]) delete process.env[k];
  try {
    const route = apiRoute(() => Response.json({}));
    process.env.NODE_ENV = "production";
    assert.equal((await route(new Request("https://a.test/"))).status, 503);
    process.env.NODE_ENV = "development";
    assert.equal((await route(new Request("https://a.test/"))).status, 200);
  } finally { process.env = saved; }
});

test("journeys rank every park and ride plus driving, with tags", () => {
  const from = { lat: 53.610138, lon: -2.287132 }, to = { lat: 53.477953, lon: -2.25642 };
  const opts = apiJourneys({ from, to, at: londonDate("2026-10-16", 450), parkingCost: 9 });
  assert.equal(opts.length, parkAndRides().length + 1);
  assert.deepEqual(opts[0].tags.includes("best"), true);
  for (const t of ["best", "fastest", "cheapest"]) assert.equal(opts.filter((o) => o.tags.includes(t)).length, 1);
  assert.ok(opts.find((o) => o.kind === "park_ride").stop_id);
  assert.equal(opts.find((o) => o.kind === "drive").cost.parking, 9);
  assert.deepEqual(pointParam("53.48, -2.24"), { lat: 53.48, lon: -2.24 });
  assert.equal(pointParam("53.48"), null);
});

test("daily and TomTom limits say which limit was hit", async () => {
  const now = Date.parse("2026-10-20T15:00:00Z");
  const seen = [];
  const rpc = async (hash, tomtom) => {
    seen.push(tomtom);
    return tomtom
      ? { allowed: false, limited_by: "minute", per_minute: 2, remaining: 0, per_day: 50, remaining_today: 10, reset_at: "2026-10-20T15:01:00Z" }
      : { allowed: false, limited_by: "day", per_minute: 60, remaining: 40, per_day: 5000, remaining_today: 0, reset_at: "2026-10-20T23:00:00Z" };
  };
  const day = await checkApiKey("k", { rpc, now });
  assert.deepEqual([day.status, day.retryAfter, day.dayRemaining], [429, 8 * 3600, 0]);
  assert.match(day.message, /5000 a day/);
  const tt = await checkApiKey("k", { rpc, now, tomtom: true });
  assert.match(tt.message, /address search are limited to 2 a minute/);
  assert.deepEqual(seen, [false, true]);
});

test("signed-in people reach the API only from the app's own pages", async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k" });
  try {
    const app = { "Sec-Fetch-Site": "same-origin" };
    let keyed = 0;
    const check = async (k, o) => { keyed++; return k ? { ok: true, limit: 2, remaining: 1, reset: 0, tomtom: o.tomtom } : { ok: false, status: 401, code: "missing_api_key", message: "" }; };
    const someone = async () => ({ user: { id: "u" }, profile: {} });
    const nobody = async () => null;
    const echo = (req, ctx, caller) => Response.json({ who: caller.user?.id ?? (caller.key ? "key" : null) });
    const req = (headers, method = "GET") => new Request("https://a.test/api/v1/x", { method, headers });

    // Default routes: a signed-in person in the app, or a key from anywhere.
    const either = apiRoute(echo, { check, resolveUser: someone });
    assert.equal((await (await either(req(app))).json()).who, "u");
    assert.equal(keyed, 0);
    assert.equal((await either(req({}))).status, 401); // no key, not the app: needs a key
    assert.equal((await (await either(req({ "X-API-Key": "k" }))).json()).who, "key");
    assert.equal((await apiRoute(echo, { check, resolveUser: nobody })(req(app))).status, 401);
    const signedInRes = await either(req(app));
    assert.equal(signedInRes.headers.get("vary"), "Cookie");

    // /me routes: the app only, never a key.
    const mine = apiRoute(echo, { auth: "user", check, resolveUser: someone });
    assert.equal((await mine(req(app))).status, 200);
    assert.equal((await mine(req({ "X-API-Key": "k" }))).status, 403);
    assert.equal((await mine(req({ "Sec-Fetch-Site": "cross-site" }))).status, 403);
    assert.equal((await mine(req({ Origin: "https://a.test", Host: "a.test" }, "POST"))).status, 200);
    assert.equal((await mine(req({ Origin: "https://evil.test", Host: "a.test" }, "POST"))).status, 403);

    // TomTom routes pass the flag on to the key check.
    let flag;
    const tomtomRoute = apiRoute(echo, { tomtom: true, check: async (k, o) => { flag = o.tomtom; return { ok: true, limit: null }; } });
    await tomtomRoute(req({ "X-API-Key": "k" }));
    assert.equal(flag, true);
  } finally { process.env = saved; }
  assert.equal(fromApp(new Request("https://a.test/", { headers: { "Sec-Fetch-Site": "same-site" } })), false);
});

test("the keys page: 1 key per account unless raised, revoke only your own", async () => {
  const calls = [];
  const q = (result) => {
    const chain = new Proxy({}, { get: (t, prop) => (prop === "then" ? (res) => res(result) : (...args) => { calls.push([prop, ...args]); return chain; }) });
    return chain;
  };
  let rpcResult = { data: "cmk_new", error: null }, updated = [{ id: "a" }];
  const db = {
    from: (table) => q(table === "api_accounts" ? { data: null } : table === "api_keys" ? { data: updated, error: null } : { data: [{ id: "a", name: "Mine" }], error: null }),
    rpc: async (fn, args) => { calls.push([fn, args]); return rpcResult; },
  };
  const user = { id: "u1", email: "a@b.c" };
  assert.equal((await handleKeyRequest({ method: "GET", user: null }, db)).status, 401);
  const list = await handleKeyRequest({ method: "GET", user }, db);
  assert.deepEqual([list.body.maxKeys, list.body.keys.length], [1, 1]);
  assert.equal((await handleKeyRequest({ method: "POST", user, body: { name: " " } }, db)).status, 400);
  const made = await handleKeyRequest({ method: "POST", user, body: { name: "My app" } }, db);
  assert.deepEqual([made.status, made.body.key], [201, "cmk_new"]);
  assert.deepEqual(calls.find((c) => c[0] === "create_api_key")[1], { p_name: "My app", p_user_id: "u1" });
  rpcResult = { data: null, error: { message: "key_limit: you can have 1 active API key" } };
  const full = await handleKeyRequest({ method: "POST", user, body: { name: "Another" } }, db);
  assert.equal(full.body.error.message, "You can have 1 active API key. Revoke one first, or ask for more.");
  assert.equal((await handleKeyRequest({ method: "DELETE", user, id: "a" }, db)).status, 200);
  assert.ok(calls.some((c) => c[0] === "eq" && c[1] === "user_id" && c[2] === "u1"));
  updated = [];
  assert.equal((await handleKeyRequest({ method: "DELETE", user, id: "someone-elses" }, db)).status, 404);
});

test("the app's edits only accept sensible values", () => {
  assert.equal(profileInput({ home_lat: 51.5, home_lon: -0.1 }).error.includes("Greater Manchester"), true);
  assert.deepEqual(profileInput({ mpg: 45 }).values, { mpg: 45 });
  const r = { dest_label: "Work", dest_lat: 53.478, dest_lon: -2.2564, mode: "park_ride", stop_id: "whitefield", leave_from: "07:00", leave_to: "08:00", days: [1, 2], active: true, user_id: "someone-else" };
  const row = routeInput(r);
  assert.equal(row.stop_id, "whitefield");
  assert.equal("user_id" in row || "id" in row, false);
  assert.equal(routeInput({ ...r, stop_id: "nowhere" }), null);
  assert.deepEqual(routePatch({ active: 0, leave_from: "06:30", user_id: "x" }), { active: false, paused_by_user: true, leave_from: "06:30" });
  assert.deepEqual(routePatch({ active: true }), { active: true, paused_by_user: false });
  assert.equal(routePatch({ days: [0] }), null);
  // Destination nicknames: tidied, capped at 40 characters, blank removes it.
  assert.equal(routeInput({ ...r, dest_nickname: "  My   gym " }).dest_nickname, "My gym");
  assert.equal(routeInput(r).dest_nickname, null);
  assert.deepEqual(routePatch({ dest_nickname: "   " }), { dest_nickname: null });
  assert.equal(routePatch({ dest_nickname: "x".repeat(60) }).dest_nickname.length, 40);
  const at = nextLeave("07:30", [1], new Date("2026-10-20T12:00:00Z")); // a Tuesday: next Monday
  assert.equal(at.toISOString(), "2026-10-26T07:30:00.000Z");
});

test("paused routes are resumed up to the plan limit, best first, unless paused by hand", () => {
  const row = (id, active, paused_by_user, score) => ({ route: { id, active, paused_by_user }, journey: { score } });
  const rows = [row("a", true, false, 50), row("b", false, false, 70), row("c", false, true, 10), row("d", false, false, 60), row("e", false, false, 80)];
  assert.deepEqual(routesToResume(rows, 3), ["d", "b"]);
  assert.deepEqual(routesToResume(rows, 1), []);
  // Before migration 0003 the column is missing, so nothing is resumed.
  assert.deepEqual(routesToResume([{ route: { id: "x", active: false }, journey: null }], 10), []);
});
