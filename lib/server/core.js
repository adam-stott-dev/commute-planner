// Server-side logic shared by the API routes and the background job. No Next.js imports, so it's testable.
import { EXTRAS, PLANS, COSTS } from "../engine/config.js";
import { londonParts, toHHMM, fromHHMM } from "../engine/time.js";
import { routeJourney, estimateDrive, driveTarget, PR, suggest, londonDate } from "../engine/journey.js";
import { liveDrive, paced } from "../engine/tomtom.js";
import { timetableInfo } from "../engine/tram.js";
import { inArea } from "../engine/geo.js";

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
    unofficial: j.unofficial, spaces: j.spaces, cost: j.cost, dayMins: j.dayMins, noReturn: j.noReturn,
    tram: j.tram && j.tram.mode === "tram" ? {
      from: j.tram.from, alight: j.tram.alight, waitMins: j.tram.waitMins, headwayMins: j.tram.headwayMins,
      tramMins: j.tram.tramMins, walkMins: j.tram.walkMins, borrowed: j.tram.borrowed,
      departures: j.tram.departures, lines: j.tram.lines,
    } : j.tram ? { mode: j.tram.mode, borrowed: j.tram.borrowed } : null,
    return: j.return ? {
      ...j.return,
      tram: j.return.tram && j.return.tram.mode === "tram" ? {
        from: j.return.tram.from, alight: j.return.tram.alight, waitMins: j.return.tram.waitMins, headwayMins: j.return.tram.headwayMins,
        tramMins: j.return.tram.tramMins, walkMins: j.return.tram.walkMins, borrowed: j.return.tram.borrowed, departures: j.return.tram.departures,
      } : j.return.tram || null,
    } : undefined,
  };
}

// A route's leave-work window (routes saved before migration 0006 use the default).
export const returnWindow = (r) => ({ from: hhmm(r.return_from) || EXTRAS.returnFrom, to: hhmm(r.return_to) || EXTRAS.returnTo });
const hhmm = (t) => (t ? String(t).slice(0, 5) : null);

// When the trip home for a route sets off: now if it's inside today's leave-work window, otherwise the start of that
// window on the next of the route's days (today if it hasn't started yet).
export function returnTime(route, now) {
  const w = returnWindow(route), p = londonParts(now), days = route.days?.length ? route.days : [1, 2, 3, 4, 5];
  const from = fromHHMM(w.from), to = fromHHMM(w.to);
  if (days.includes(p.dow) && p.mins <= to) return p.mins >= from ? now : londonDate(p.date, from);
  return londonDate(nextDay(days, new Date(now.getTime() + 86400000)), from);
}

// Recent TomTom answers, kept while this server instance stays warm. Every open page refreshes once a minute,
// so a second tab, a second person on the same route or the background job reuse an answer under a minute old
// instead of spending another request.
const recentDrives = new Map();
function cachedDrive(from, to, key, at) {
  const k = `${from.lat.toFixed(3)},${from.lon.toFixed(3)}>${to.lat.toFixed(4)},${to.lon.toFixed(4)}`;
  const hit = recentDrives.get(k);
  if (hit && at - hit.at >= 0 && at - hit.at < EXTRAS.liveReuseSecs * 1000) return hit.drive;
  const drive = liveDrive(from, to, key);
  recentDrives.set(k, { at, drive });
  drive.catch(() => recentDrives.get(k)?.drive === drive && recentDrives.delete(k)); // don't keep failures
  if (recentDrives.size > 2000) for (const [x, v] of recentDrives) if (at - v.at >= EXTRAS.liveReuseSecs * 1000) recentDrives.delete(x);
  return drive;
}

// Live TomTom checks for a set of routes. Routes from (almost) the same home to the same place share one request.
export async function liveJourneys(items, now, key) {
  const drive = (from, to) => cachedDrive(from, to, key, now.getTime());
  return paced(items, async ({ route, profile }) => {
    try { return routeJourney(route, now, await drive(home(profile), driveTarget(route)), Number(profile.mpg) || undefined, { home: home(profile), at: returnTime(route, now) }); }
    catch (e) { return { error: e.message, name: routeName(route) }; }
  });
}

export function estimateNow(route, profile, now) {
  return routeJourney(route, now, estimateDrive(home(profile), driveTarget(route)), Number(profile.mpg) || undefined, { home: home(profile), at: returnTime(route, now) });
}

// Next date (London) on or after `now` that's one of the route's days.
export function nextDay(days, now) {
  for (let i = 0; i < 8; i++) {
    const p = londonParts(new Date(now.getTime() + i * 86400000));
    if (days.includes(p.dow)) return p.date;
  }
  return londonParts(now).date;
}

// The next time (London) a commute leaving at `leaveFrom` (HH:MM) on one of `days` (ISO weekdays) sets off.
export const nextLeave = (leaveFrom, days, now) => londonDate(nextDay(days, now), fromHHMM(leaveFrom));

// Public API (/api/v1/journeys): every option from one point to another, ranked on estimated drive times (no TomTom
// calls, so it costs no quota). Tags mark the best, fastest and cheapest usable options.
export function apiJourneys({ from, to, at, parkingCost = 0, mpg, backAt }) {
  const options = suggest({ home: from, dest: to, now: at, mpg, parkingCost, backAt }).map((o) => ({ stop_id: o.stop_id ?? null, ...compact(o) }));
  const usable = options.filter((o) => o.totalMins != null && !o.noTrams && !o.noReturn);
  const pick = (f) => usable.reduce((a, b) => (!a || f(b) < f(a) ? b : a), null);
  const tags = [["best", usable[0]], ["fastest", pick((o) => o.dayMins ?? o.totalMins)], ["cheapest", pick((o) => o.cost.total)]];
  return options.map((o) => ({ ...o, tags: usable.length > 1 ? tags.filter(([, x]) => x === o).map(([t]) => t) : [] }));
}

export const parkAndRides = () => [...PR.values()].map((p) => ({
  id: p.id, name: p.name, stop: p.stop, lat: p.lat, lon: p.lon, spaces: p.spaces ?? null, unofficial: !!p.unofficial, fullBy: p.fullBy || null,
}));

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

// Dashboard rows: the latest live reading per route (from `recent`, newest first) or an estimate for leaving now.
export function dashboard({ routes, profile, recent, now }) {
  const latest = new Map();
  for (const r of recent || []) if (!latest.has(r.route_id) && !String(r.flags || "").includes("e")) latest.set(r.route_id, r);
  return routes.map((r) => {
    const live = latest.get(r.id);
    return {
      route: r, name: routeName(r),
      journey: live ? live.detail : hasHome(profile) ? compact(estimateNow(r, profile, now)) : null,
      live: !!live, takenAt: live?.taken_at || now.toISOString(),
    };
  });
}

// Routes to turn on so that everything is checked automatically up to the plan's limit: paused routes the person
// didn't pause themselves (they were only paused because the plan was full), best first. `rows` are dashboard rows.
export function routesToResume(rows, max) {
  const free = max - rows.filter((x) => x.route.active).length;
  if (free <= 0) return [];
  return rows.filter((x) => !x.route.active && x.route.paused_by_user === false)
    .sort((a, b) => (a.journey?.score ?? 1e9) - (b.journey?.score ?? 1e9))
    .slice(0, free).map((x) => x.route.id);
}

// No-database mode: the browser keeps the profile, routes and readings and sends them with each request.
// These check that input, since it comes straight from the client.
const num = (x) => (x === null || x === undefined || x === "" ? NaN : Number(x));
const hhmmOk = (t) => /^\d{2}:\d{2}(:\d{2})?$/.test(String(t));

export function cleanProfile(p) {
  const lat = num(p?.home_lat), lon = num(p?.home_lon), mpg = num(p?.mpg);
  const placed = Number.isFinite(lat) && Number.isFinite(lon) && inArea({ lat, lon });
  return {
    home_label: placed ? String(p.home_label || "").slice(0, 200) : null,
    home_lat: placed ? lat : null, home_lon: placed ? lon : null,
    mpg: mpg > 0 && mpg < 200 ? mpg : COSTS.defaultMpg, plan: "free",
  };
}

export function cleanRoutes(list, max = LOCAL_MAX_ROUTES) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, max).filter((r) => {
    const dest = { lat: num(r?.dest_lat), lon: num(r?.dest_lon) };
    return r && typeof r.id === "string" && Number.isFinite(dest.lat) && Number.isFinite(dest.lon) && inArea(dest) &&
      (r.mode === "drive" || (r.mode === "park_ride" && PR.has(r.stop_id))) && hhmmOk(r.leave_from) && hhmmOk(r.leave_to) &&
      (r.return_from == null || hhmmOk(r.return_from)) && (r.return_to == null || hhmmOk(r.return_to)) &&
      Array.isArray(r.days) && r.days.length && r.days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7);
  }).map((r) => ({
    id: r.id.slice(0, 64), dest_label: String(r.dest_label || "").slice(0, 200), dest_lat: Number(r.dest_lat), dest_lon: Number(r.dest_lon),
    mode: r.mode, stop_id: r.mode === "park_ride" ? r.stop_id : null, parking_cost: Math.max(0, num(r.parking_cost) || 0),
    leave_from: r.leave_from, leave_to: r.leave_to, ...(r.return_from != null && { return_from: r.return_from }),
    ...(r.return_to != null && { return_to: r.return_to }), days: r.days, active: !!r.active, created_at: r.created_at,
  }));
}
// Routes one browser can keep in no-database mode.
export const LOCAL_MAX_ROUTES = 10;

export const info = () => ({ timetable: timetableInfo, checkEveryMins: EXTRAS.checkEveryMins });

// Signed-in edits through /api/v1/me: only these fields can be written, and only sensible values. The database
// checks them again (constraints, row level security, the plan's route limit).
export function profileInput(p) {
  const out = {};
  if (p?.home_lat !== undefined || p?.home_lon !== undefined) {
    const lat = num(p.home_lat), lon = num(p.home_lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !inArea({ lat, lon })) return { error: "Your home needs to be in Greater Manchester for now." };
    Object.assign(out, { home_lat: lat, home_lon: lon, home_label: String(p.home_label || "").slice(0, 200) });
  }
  if (p?.mpg !== undefined) {
    const mpg = num(p.mpg);
    if (!(mpg > 0 && mpg < 200)) return { error: "Fuel economy must be more than 0 and under 200 mpg." };
    out.mpg = mpg;
  }
  return { values: out };
}

export function routeInput(r) {
  const [clean] = cleanRoutes([{ ...r, id: "new" }], 1);
  if (!clean) return null;
  const { id, created_at, ...row } = clean;
  return row;
}

export function routePatch(p) {
  const out = {};
  if (p?.leave_from !== undefined) { if (!hhmmOk(p.leave_from)) return null; out.leave_from = p.leave_from; }
  if (p?.leave_to !== undefined) { if (!hhmmOk(p.leave_to)) return null; out.leave_to = p.leave_to; }
  if (p?.return_from !== undefined) { if (!hhmmOk(p.return_from)) return null; out.return_from = p.return_from; }
  if (p?.return_to !== undefined) { if (!hhmmOk(p.return_to)) return null; out.return_to = p.return_to; }
  if (p?.days !== undefined) {
    if (!Array.isArray(p.days) || !p.days.length || !p.days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) return null;
    out.days = p.days;
  }
  if (p?.parking_cost !== undefined) out.parking_cost = Math.max(0, num(p.parking_cost) || 0);
  // Pausing by hand keeps the route paused; turning it on clears that (see routesToResume).
  if (p?.active !== undefined) { out.active = !!p.active; out.paused_by_user = !p.active; }
  return out;
}
