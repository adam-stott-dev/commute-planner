// Server-side logic shared by the API routes and the background job. No Next.js imports, so it's testable.
import { EXTRAS, PLANS } from "../engine/config.js";
import { londonParts, toHHMM, fromHHMM } from "../engine/time.js";
import { routeJourney, estimateDrive, driveTarget, PR, suggest, londonDate } from "../engine/journey.js";
import { liveDrive, paced } from "../engine/tomtom.js";
import { timetableInfo } from "../engine/tram.js";

export const routeName = (r) => (r.mode === "drive" ? "Drive all the way" : PR.get(r.stop_id)?.name || r.stop_id);
export const hasHome = (p) => p && p.home_lat != null && p.home_lon != null;
export const home = (p) => ({ lat: p.home_lat, lon: p.home_lon });
export const maxRoutes = (p) => PLANS[p?.plan]?.maxRoutes ?? PLANS.free.maxRoutes;

export function slotFor(now) {
  const p = londonParts(now), step = EXTRAS.checkEveryMins;
  return { date: p.date, dow: p.dow, slot: toHHMM(Math.round(p.mins / step) * step), mins: p.mins };
}

// Is this route due an automatic check right now?
export function isDue(route, now, slackMins = 2) {
  if (!route.active) return false;
  const p = londonParts(now);
  if (!route.days.includes(p.dow)) return false;
  return p.mins >= fromHHMM(route.leave_from) && p.mins <= fromHHMM(route.leave_to) + slackMins;
}

export function readingRow(route, now, j) {
  const s = slotFor(now);
  const flags = (j.error ? "e" : "") + (j.noTrams ? "n" : "") + (j.parkingFull ? "f" : "");
  return {
    route_id: route.id, taken_at: now.toISOString(), local_date: s.date, slot: s.slot,
    total_mins: j.totalMins ?? null, drive_mins: j.driveMins ?? null, delay_mins: j.delayMins ?? null,
    cost: j.cost?.total ?? null, flags,
    detail: j.error ? { error: j.error } : compact(j),
  };
}

// What the page needs from a journey (keeps stored readings small).
export function compact(j) {
  return {
    kind: j.kind, name: j.name, totalMins: j.totalMins, driveMins: j.driveMins, delayMins: j.delayMins, km: j.km,
    parkMins: j.parkMins, walkMins: j.walkMins, arriveAtStop: j.arriveAtStop, readyAt: j.readyAt, score: j.score,
    noTrams: j.noTrams, parkingFull: j.parkingFull, parkingFullBy: j.parkingFullBy, estimated: !!j.estimated,
    unofficial: j.unofficial, spaces: j.spaces, cost: j.cost,
    tram: j.tram && j.tram.mode === "tram" ? {
      from: j.tram.from, alight: j.tram.alight, waitMins: j.tram.waitMins, headwayMins: j.tram.headwayMins,
      tramMins: j.tram.tramMins, walkMins: j.tram.walkMins, borrowed: j.tram.borrowed,
      departures: j.tram.departures, lines: j.tram.lines,
    } : j.tram ? { mode: j.tram.mode, borrowed: j.tram.borrowed } : null,
  };
}

// Live TomTom checks for a set of routes. Routes from (almost) the same home to the same place share one request.
export async function liveJourneys(items, now, key) {
  const memo = new Map();
  const drive = (from, to) => {
    const k = `${from.lat.toFixed(3)},${from.lon.toFixed(3)}>${to.lat.toFixed(4)},${to.lon.toFixed(4)}`;
    if (!memo.has(k)) memo.set(k, liveDrive(from, to, key));
    return memo.get(k);
  };
  return paced(items, async ({ route, profile }) => {
    try { return routeJourney(route, now, await drive(home(profile), driveTarget(route)), Number(profile.mpg) || undefined); }
    catch (e) { return { error: e.message, name: routeName(route) }; }
  });
}

export function estimateNow(route, profile, now) {
  return routeJourney(route, now, estimateDrive(home(profile), driveTarget(route)), Number(profile.mpg) || undefined);
}

// Next date (London) on or after `now` that's one of the route's days.
export function nextDay(days, now) {
  for (let i = 0; i < 8; i++) {
    const p = londonParts(new Date(now.getTime() + i * 86400000));
    if (days.includes(p.dow)) return p.date;
  }
  return londonParts(now).date;
}

export function suggestions({ profile, dest, leaveFrom, days, parkingCost, now }) {
  const date = nextDay(days, now);
  const at = londonDate(date, fromHHMM(leaveFrom));
  return {
    date, leaveFrom,
    options: suggest({ home: home(profile), dest, now: at, mpg: Number(profile.mpg) || undefined, parkingCost }).map(compact)
      .map((o, i, all) => ({ ...o, stop_id: o.kind === "park_ride" ? [...PR.values()].find((p) => p.name === o.name)?.id : null })),
  };
}

// "Best time to leave": typical (median) total for each slot in the route's window.
export function history(readings, route) {
  const by = new Map();
  for (const r of readings) {
    if (r.flags || r.total_mins == null) continue;
    const slot = String(r.slot).slice(0, 5);
    if (fromHHMM(slot) < fromHHMM(route.leave_from) || fromHHMM(slot) > fromHHMM(route.leave_to)) continue;
    if (!by.has(slot)) by.set(slot, { t: [], dates: new Set() });
    by.get(slot).t.push(r.total_mins); by.get(slot).dates.add(r.local_date);
  }
  const med = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
  const slots = [...by].sort(([a], [b]) => fromHHMM(a) - fromHHMM(b))
    .map(([slot, v]) => ({ slot, typicalMins: med(v.t), mornings: v.dates.size, arrive: toHHMM(fromHHMM(slot) + med(v.t)) }));
  const best = slots.reduce((a, b) => (!a || b.typicalMins < a.typicalMins ? b : a), null);
  return { slots, best: best?.slot || null, mornings: new Set(readings.map((r) => r.local_date)).size };
}

export const info = () => ({ timetable: timetableInfo, checkEveryMins: EXTRAS.checkEveryMins });
