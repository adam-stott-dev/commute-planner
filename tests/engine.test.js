// Run with: npm test  (plain Node, no network: TomTom is faked)
import { test } from "node:test";
import assert from "node:assert/strict";
import { suggest, londonDate, routeJourney } from "../lib/engine/journey.js";
import { fare, stopIndex, tramLeg, timetableInfo } from "../lib/engine/tram.js";
import * as C from "../lib/server/core.js";

const home = { lat: 53.610138, lon: -2.287132 }, work = { lat: 53.477953, lon: -2.25642 };

test("fares use the cheapest zone combination", () => {
  assert.equal(fare(stopIndex("Whitefield"), stopIndex("Deansgate-Castlefield")).zones, "1-3");
  assert.equal(fare(stopIndex("Radcliffe"), stopIndex("Victoria")).price, 7.1);
  assert.equal(fare(stopIndex("Parkway"), stopIndex("Piccadilly")).zones, "1-2");
});

test("suggestions rank every park and ride plus driving", () => {
  const s = suggest({ home, dest: work, now: londonDate("2026-10-16", 450), parkingCost: 9 });
  assert.equal(s.length, 18);
  assert.ok(s[0].score <= s[1].score);
  assert.ok(s.some((o) => o.kind === "drive" && o.cost.parking === 9));
});

// The first Friday inside the timetable (it is rebuilt weekly, so a fixed date would fall out of range).
function fridayInTimetable() {
  const d = new Date(`${timetableInfo.from}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7));
  return d.toISOString().slice(0, 10);
}

test("tram leg picks the stop with the lowest wait + tram + walk", () => {
  const t = tramLeg("Whitefield", work, fridayInTimetable(), 5, 470);
  assert.equal(t.mode, "tram");
  assert.equal(t.alight, "Deansgate-Castlefield");
  assert.ok(t.departures.length > 0);
});

test("dates beyond the timetable borrow the same weekday", () => {
  // The first Friday at least a week after the data ends (the timetable is rebuilt weekly, so no fixed date).
  const d = new Date(`${timetableInfo.to}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7 + ((5 - d.getUTCDay() + 7) % 7));
  const t = tramLeg("Whitefield", work, d.toISOString().slice(0, 10), 5, 470);
  assert.equal(t.borrowed, true);
});

test("routes are due only inside their window and days", () => {
  const r = { active: true, days: [1, 2, 3, 4, 5], leave_from: "07:00:00", leave_to: "08:00:00" };
  assert.equal(C.isDue(r, londonDate("2026-10-16", 7 * 60 + 30)), true);
  assert.equal(C.isDue(r, londonDate("2026-10-16", 8 * 60 + 10)), false);
  assert.equal(C.isDue(r, londonDate("2026-10-17", 7 * 60 + 30)), false);
  assert.equal(C.isDue({ ...r, active: false }, londonDate("2026-10-16", 7 * 60 + 30)), false);
});

test("routes to the same place from the same home share one TomTom request", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: true, status: 200, json: async () => ({ routes: [{ summary: { travelTimeInSeconds: 1200, trafficDelayInSeconds: 60, lengthInMeters: 12000 } }] }) }; };
  const profile = { home_lat: home.lat, home_lon: home.lon, mpg: 30 };
  const route = { id: "a", mode: "park_ride", stop_id: "whitefield", dest_lat: work.lat, dest_lon: work.lon };
  const js = await C.liveJourneys([{ route, profile }, { route: { ...route, id: "b" }, profile }], londonDate("2026-10-16", 450), "k");
  assert.equal(calls, 1);
  assert.equal(js[0].totalMins, js[1].totalMins);
});

test("a TomTom answer under a minute old is reused, then refreshed", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: true, status: 200, json: async () => ({ routes: [{ summary: { travelTimeInSeconds: 900, trafficDelayInSeconds: 0, lengthInMeters: 9000 } }] }) }; };
  const profile = { home_lat: home.lat + 0.01, home_lon: home.lon, mpg: 30 };
  const items = [{ route: { id: "c", mode: "drive", dest_lat: work.lat, dest_lon: work.lon, parking_cost: 9 }, profile }];
  const t0 = londonDate("2026-10-19", 450);
  await C.liveJourneys(items, t0, "k");
  await C.liveJourneys(items, new Date(t0.getTime() + 30000), "k");
  assert.equal(calls, 1);
  await C.liveJourneys(items, new Date(t0.getTime() + 60000), "k");
  assert.equal(calls, 2);
});

test("history finds the best slot in the window", () => {
  const route = { leave_from: "07:00:00", leave_to: "08:00:00" };
  const readings = [["07:00", 60], ["07:30", 70], ["07:30", 72], ["08:30", 40], ["07:15", 55]].map(([slot, t]) => ({ local_date: "2026-10-16", slot, total_mins: t, flags: "" }));
  const h = C.history(readings, route);
  assert.equal(h.best, "07:15");
  assert.ok(!h.slots.some((s) => s.slot === "08:30"));
});

test("insights find the peak, best time and weekday pattern from stored readings", () => {
  const route = { id: "r1", leave_from: "07:00:00", leave_to: "08:00:00" };
  const rows = [];
  // Mon 16 Nov and Tue 17 Nov 2026 (Tuesday slower), a one-off outside the window, and flagged rows to ignore.
  for (const [date, extra] of [["2026-11-16", 0], ["2026-11-17", 6], ["2026-11-23", 0]])
    for (const [slot, t] of [["07:00", 40], ["07:30", 50], ["08:00", 45]])
      rows.push({ route_id: "r1", local_date: date, slot: `${slot}:00`, total_mins: t + extra, drive_mins: 20, delay_mins: t - 40, flags: "" });
  rows.push({ route_id: "r1", local_date: "2026-11-16", slot: "09:00", total_mins: 30, flags: "" });
  rows.push({ route_id: "r1", local_date: "2026-11-16", slot: "07:00", total_mins: 5, flags: "e" });
  rows.push({ route_id: "other", local_date: "2026-11-16", slot: "07:00", total_mins: 5, flags: "" });
  const [x] = C.insights(rows, [route]);
  assert.deepEqual(x.slots.map((s) => s.slot), ["07:00", "07:30", "08:00"]); // 09:00 seen on 1 day only
  assert.equal(x.best.slot, "07:00");
  assert.equal(x.peak.slot, "07:30");
  assert.equal(x.peak.typicalMins, 50);
  assert.equal(x.slots[1].delayMins, 10);
  assert.deepEqual(x.weekdays.map((d) => d.dow), [1, 2]);
  assert.equal(x.weekdays[1].slots["07:30"].typicalMins, 56);
  assert.ok(x.weekdays[1].typicalMins > x.weekdays[0].typicalMins);
  assert.deepEqual(x.mornings.map((m) => m.date), ["2026-11-16", "2026-11-17", "2026-11-23"]);
  assert.equal(x.readings, 9);
  assert.deepEqual(C.insights([], [route])[0].slots, []);
});

test("no-database mode only accepts sensible data from the browser", () => {
  assert.equal(C.cleanProfile({ home_lat: 51.5, home_lon: -0.1 }).home_lat, null); // London: outside the area
  assert.equal(C.cleanProfile({ home_lat: "", home_lon: "" }).home_lat, null);
  const p = C.cleanProfile({ home_label: "Home", home_lat: home.lat, home_lon: home.lon, mpg: 45, plan: "premium" });
  assert.deepEqual([p.home_lat, p.mpg, p.plan], [home.lat, 45, "free"]);
  const ok = { id: "a", dest_label: "Work", dest_lat: work.lat, dest_lon: work.lon, mode: "park_ride", stop_id: "whitefield", leave_from: "07:00", leave_to: "08:00", days: [1, 2], active: true };
  const routes = C.cleanRoutes([ok, { ...ok, id: "b", stop_id: "nowhere" }, { ...ok, id: "c", days: [9] }, { ...ok, id: "d", mode: "drive", stop_id: "x" }]);
  assert.deepEqual(routes.map((r) => r.id), ["a", "d"]);
  assert.equal(routes[1].stop_id, null);
  assert.equal(C.cleanRoutes(Array.from({ length: 50 }, (_, i) => ({ ...ok, id: `r${i}` }))).length, C.LOCAL_MAX_ROUTES);
});

test("dashboard uses a recent live reading, otherwise an estimate", () => {
  const profile = { home_lat: home.lat, home_lon: home.lon, mpg: 30 };
  const route = { id: "a", mode: "park_ride", stop_id: "whitefield", dest_lat: work.lat, dest_lon: work.lon };
  const now = londonDate("2026-10-16", 450);
  const live = { route_id: "a", taken_at: now.toISOString(), flags: "", detail: { totalMins: 42 } };
  assert.equal(C.dashboard({ routes: [route], profile, recent: [live], now })[0].journey.totalMins, 42);
  const est = C.dashboard({ routes: [route], profile, recent: [{ ...live, flags: "e" }], now })[0];
  assert.equal(est.live, false);
  assert.equal(est.journey.estimated, true);
});
