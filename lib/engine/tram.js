// Metrolink leg from a park and ride stop to wherever is quickest to walk to the destination from.
// Single-seat journeys only (no changing trams). Wait = half the gap between suitable trams.
import TT from "./timetable-data.js";
import { EXTRAS, FARES } from "./config.js";
import { straightKm, walkMins } from "./geo.js";
import { toHHMM } from "./time.js";

const STOP_IX = new Map(TT.stops.map((s, i) => [s.name, i]));
export const STOPS = TT.stops;
export const stopIndex = (name) => STOP_IX.get(name);
export const timetableInfo = { from: TT.from, to: TT.to, builtAt: TT.builtAt };

const AT = TT.stops.map(() => []); // stop -> [[patternIdx, position], ...]
TT.patterns.forEach((p, pi) => p.stops.forEach((s, pos) => AT[s].push([pi, pos])));

const isoDow = (d) => { const x = new Date(`${d}T12:00:00Z`).getUTCDay(); return x === 0 ? 7 : x; };
function dayIndex(dateKey, dow) {
  if (TT.days[dateKey] !== undefined) return { di: TT.days[dateKey], borrowed: false };
  const same = Object.keys(TT.days).sort().find((d) => isoDow(d) === dow);
  return same ? { di: TT.days[same], borrowed: true } : null;
}
const startsCache = new Map();
function startsFor(di) {
  if (!startsCache.has(di)) {
    const m = new Map(), flat = TT.dayTrips[di];
    for (let i = 0; i < flat.length; i += 2) { if (!m.has(flat[i])) m.set(flat[i], []); m.get(flat[i]).push(flat[i + 1]); }
    startsCache.set(di, m);
  }
  return startsCache.get(di);
}

// Stops close enough to walk to the destination (or just the nearest if none are).
export function alightOptions(dest) {
  const all = TT.stops.map((s, i) => ({ idx: i, km: straightKm(s, dest) })).sort((a, b) => a.km - b.km);
  const near = all.filter((c) => c.km <= EXTRAS.maxWalkKm);
  return new Map((near.length ? near : all.slice(0, 1)).map((c) => [c.idx, walkMins(c.km)]));
}

export function fare(fromIdx, toIdx) {
  let best = null;
  for (const a of TT.stops[fromIdx].zones) for (const b of TT.stops[toIdx].zones) {
    const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
    if (FARES[key] != null && (!best || FARES[key] < best.price)) best = { price: FARES[key], zones: key };
  }
  return best || { price: FARES["1-4"], zones: "1-4" };
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const modeOf = (xs) => { const c = new Map(); xs.forEach((x) => c.set(x, (c.get(x) || 0) + 1)); return [...c].sort((a, b) => b[1] - a[1])[0][0]; };
const half = (x) => Math.round(x) / 2;

export function tramLeg(originName, dest, dateKey, dow, readyMins) {
  const o = STOP_IX.get(originName);
  const d = dayIndex(dateKey, dow);
  const base = { borrowed: d?.borrowed || false, departures: [], lines: [] };
  if (o === undefined || !d) return { ...base, mode: "none" };
  const cands = alightOptions(dest);
  if (cands.has(o) && cands.get(o) <= 5) return { ...base, mode: "none", reason: "destination is next to this stop" };
  const starts = startsFor(d.di);
  const W = EXTRAS.windowMins;

  // Every tram from the origin in range, with each walkable stop it reaches and how long it takes.
  const trips = [];
  for (const [pi, pos] of AT[o]) {
    const p = TT.patterns[pi];
    for (const s of starts.get(pi) || []) {
      const dep = s + p.mins[pos];
      if (dep < readyMins - W || dep > readyMins + 90) continue;
      const reach = new Map();
      for (let j = pos + 1; j < p.stops.length; j++) {
        const walk = cands.get(p.stops[j]);
        if (walk != null && !reach.has(p.stops[j])) reach.set(p.stops[j], p.mins[j] - p.mins[pos]);
      }
      if (!reach.size) continue;
      let best = null;
      for (const [a, tram] of reach) if (!best || tram + cands.get(a) < best.tram + best.walk) best = { alight: a, tram, walk: cands.get(a) };
      trips.push({ dep, line: p.line, dest: p.dest, reach, ...best });
    }
  }
  trips.sort((a, b) => a.dep - b.dep);
  const fmtLine = (i) => TT.lines[i] || { name: "Metrolink", colour: "#888" };
  const inWin = (t) => t.dep >= readyMins - W && t.dep < readyMins + W;
  const near = trips.filter(inWin);
  const byLine = new Map();
  for (const t of near) { const l = byLine.get(t.line) || []; l.push(t); byLine.set(t.line, l); }
  const lines = [...byLine].map(([i, ts]) => ({
    line: fmtLine(i).name, colour: fmtLine(i).colour, everyMins: Math.round((2 * W) / ts.length),
    alight: TT.stops[modeOf(ts.map((t) => t.alight))].name, tramMins: median(ts.map((t) => t.tram)),
  }));

  // For each stop you could get off at: average wait for a tram that goes there + tram time + walk. Pick the lowest.
  let pickBest = null;
  for (const [a, walk] of cands) {
    const serving = trips.filter((t) => t.reach.has(a));
    const nextA = serving.find((t) => t.dep >= readyMins);
    if (!nextA || nextA.dep - readyMins > 90) continue;
    const nearA = serving.filter(inWin);
    const headway = nearA.length ? (2 * W) / nearA.length : nextA.dep - readyMins;
    const tram = median((nearA.length ? nearA : [nextA]).map((t) => t.reach.get(a)));
    const total = half(headway) + tram + walk;
    if (!pickBest || total < pickBest.total) pickBest = { a, walk, headway, tram, total };
  }
  if (!pickBest) return { ...base, mode: "none", lines };
  const alight = pickBest.a;
  return {
    ...base,
    mode: "tram",
    from: originName,
    alight: TT.stops[alight].name,
    headwayMins: Math.round(pickBest.headway),
    waitMins: half(pickBest.headway),
    tramMins: pickBest.tram,
    walkMins: pickBest.walk,
    fare: fare(o, alight),
    departures: trips.filter((t) => t.dep >= readyMins).slice(0, 6).map((t) => ({
      time: toHHMM(t.dep), line: fmtLine(t.line).name, colour: fmtLine(t.line).colour, to: TT.stops[t.dest].name,
      alight: TT.stops[t.alight].name, tramMins: t.tram, walkMins: t.walk,
    })),
    lines,
  };
}

// The way back: walk from the destination to whichever stop is quickest, then a direct tram to `targetName` (the stop
// where the car was left). Same rules as the morning leg: wait = half the gap between suitable trams.
export function tramBack(dest, targetName, dateKey, dow, leaveMins) {
  const t = STOP_IX.get(targetName);
  const d = dayIndex(dateKey, dow);
  const base = { borrowed: d?.borrowed || false, departures: [] };
  if (t === undefined || !d) return { ...base, mode: "none" };
  const cands = alightOptions(dest);
  if (cands.has(t) && cands.get(t) <= 5) return { ...base, mode: "none", reason: "destination is next to this stop" };
  const starts = startsFor(d.di);
  const W = EXTRAS.windowMins;

  let pickBest = null;
  for (const [b, walk] of cands) {
    if (b === t) continue;
    const ready = leaveMins + walk;
    const trips = [];
    for (const [pi, pos] of AT[b]) {
      const p = TT.patterns[pi];
      const j = p.stops.indexOf(t, pos + 1);
      if (j < 0) continue;
      for (const s of starts.get(pi) || []) {
        const dep = s + p.mins[pos];
        if (dep >= ready - W && dep <= ready + 90) trips.push({ dep, line: p.line, dest: p.dest, tram: p.mins[j] - p.mins[pos] });
      }
    }
    trips.sort((x, y) => x.dep - y.dep);
    const next = trips.find((x) => x.dep >= ready);
    if (!next || next.dep - ready > 90) continue;
    const near = trips.filter((x) => x.dep >= ready - W && x.dep < ready + W);
    const headway = near.length ? (2 * W) / near.length : next.dep - ready;
    const tram = median((near.length ? near : [next]).map((x) => x.tram));
    const total = walk + half(headway) + tram;
    if (!pickBest || total < pickBest.total) pickBest = { b, walk, headway, tram, total, trips: trips.filter((x) => x.dep >= ready) };
  }
  if (!pickBest) return { ...base, mode: "none" };
  const fmtLine = (i) => TT.lines[i] || { name: "Metrolink", colour: "#888" };
  return {
    ...base,
    mode: "tram",
    from: TT.stops[pickBest.b].name,
    alight: targetName,
    walkMins: pickBest.walk,
    headwayMins: Math.round(pickBest.headway),
    waitMins: half(pickBest.headway),
    tramMins: pickBest.tram,
    fare: fare(pickBest.b, t),
    departures: pickBest.trips.slice(0, 6).map((x) => ({
      time: toHHMM(x.dep), line: fmtLine(x.line).name, colour: fmtLine(x.line).colour, to: TT.stops[x.dest].name, tramMins: x.tram,
    })),
  };
}

// One contactless daily cap covers both trips: the price for every zone travelled in either direction.
export function dayFare(...fares) {
  const zs = fares.filter(Boolean).flatMap((f) => f.zones.split("-").map(Number));
  if (!zs.length) return null;
  const key = `${Math.min(...zs)}-${Math.max(...zs)}`;
  return { price: FARES[key] ?? FARES["1-4"], zones: FARES[key] != null ? key : "1-4" };
}
