// Scheduled Metrolink departures, stops and lines from data/metrolink.json (built by scripts/build-metrolink.mjs).
// Data shape:
//   stops    [{ id (slug), name, lat, lon, platforms: [{ gtfsId, name, code, lat, lon }] }]
//   routes   [{ id (slug, e.g. "purple-line"), gtfsIds, mode: "tram"|"bus", shortName, longName, color, textColor }]
//   services { serviceId: { days: [Mon..Sun booleans], start, end (YYYYMMDD), added, removed } }
//   trips    [{ id, route (index), service, headsign, direction, times: [stopIdx, platformIdx, arrSecs, depSecs, ...] }]
// Seconds are since local midnight of the service day and can go past 24:00.
import { formatDate, formatLocalIso, localToInstant, shiftDate, toLocalParts, weekday } from "./time.js";

// Entries per stop visit in trip.times
export const VISIT_WIDTH = 4;

export class Timetable {
  constructor(data) {
    this.data = data;
    this.stopById = new Map();
    this.routeById = new Map();
    data.stops.forEach((s, i) => {
      this.stopById.set(s.id, i);
      for (const p of s.platforms) this.stopById.set(p.gtfsId.toLowerCase(), i);
    });
    data.routes.forEach((r, i) => {
      // "purple-line", "purple" and any of the line's GTFS route_ids all work.
      this.routeById.set(r.id, i);
      this.routeById.set(r.id.replace(/-line$/, ""), i);
      for (const g of r.gtfsIds) this.routeById.set(g.toLowerCase(), i);
    });

    this.visitsByStop = data.stops.map(() => []); // [{ trip, offset into trip.times }]
    this.routesByStop = data.stops.map(() => new Set());
    data.trips.forEach((trip, t) => {
      const last = trip.times.length - VISIT_WIDTH;
      for (let o = 0; o <= last; o += VISIT_WIDTH) {
        const stop = trip.times[o];
        this.routesByStop[stop].add(trip.route);
        // A tram's final stop is an arrival only, so it is not a departure from there.
        if (o !== last) this.visitsByStop[stop].push({ trip: t, offset: o });
      }
    });
  }

  findStop(id) {
    const i = this.stopById.get(id.toLowerCase()) ?? this.stopById.get(slug(id));
    return i === undefined ? undefined : this.data.stops[i];
  }

  findRoute(id) {
    const key = id.toLowerCase();
    const i = this.routeById.get(key) ?? this.routeById.get(slug(key));
    return i === undefined ? undefined : this.data.routes[i];
  }

  routeSummary(route) {
    return { id: route.id, mode: route.mode, name: route.shortName, longName: route.longName, color: route.color, textColor: route.textColor };
  }

  stopSummary(stop) {
    const i = this.stopById.get(stop.id);
    return { id: stop.id, name: stop.name, lat: stop.lat, lon: stop.lon, routes: [...this.routesByStop[i]].map((r) => this.data.routes[r].id) };
  }

  listStops({ q, near, limit } = {}) {
    let list = this.data.stops.map((s) => this.stopSummary(s));
    if (q) {
      const lq = q.toLowerCase();
      list = list.filter((s) => s.name.toLowerCase().includes(lq) || s.id.includes(slug(lq)));
    }
    if (near) {
      list = list
        .map((s) => ({ ...s, distanceMetres: Math.round(haversine(near.lat, near.lon, s.lat, s.lon)) }))
        .sort((a, b) => a.distanceMetres - b.distanceMetres);
    }
    return limit ? list.slice(0, limit) : list;
  }

  isServiceActive(serviceId, date) {
    const s = this.data.services[serviceId];
    if (!s) return false;
    if (s.removed.includes(date)) return false;
    if (s.added.includes(date)) return true;
    return date >= s.start && date <= s.end && s.days[weekday(date)];
  }

  // Next scheduled departures from a stop, soonest first.
  departures(stop, { from, limit, route, withinMinutes }) {
    const stopIdx = this.stopById.get(stop.id);
    const routeIdx = route ? this.data.routes.indexOf(route) : -1;
    const fromMs = from.getTime();
    const untilMs = fromMs + (withinMinutes ?? 24 * 60) * 60000;
    const today = toLocalParts(from).date;

    const found = [];
    // The feed repeats some trips under overlapping service calendars; show each tram once.
    const seen = new Set();
    // Yesterday's service day can run past midnight (times beyond 24:00:00).
    for (const serviceDate of [shiftDate(today, -1), today, shiftDate(today, 1)]) {
      const active = new Map();
      for (const v of this.visitsByStop[stopIdx]) {
        const trip = this.data.trips[v.trip];
        if (routeIdx >= 0 && trip.route !== routeIdx) continue;
        let on = active.get(trip.service);
        if (on === undefined) active.set(trip.service, (on = this.isServiceActive(trip.service, serviceDate)));
        if (!on) continue;

        const depart = localToInstant(serviceDate, trip.times[v.offset + 3]);
        const at = depart.getTime();
        if (at < fromMs || at > untilMs) continue;

        const platformIdx = trip.times[v.offset + 1];
        const key = `${trip.route}|${platformIdx}|${at}|${trip.headsign}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const platform = stop.platforms[platformIdx];
        found.push({
          at,
          dep: {
            tripId: trip.id,
            route: this.routeSummary(this.data.routes[trip.route]),
            destination: trip.headsign,
            platform: { id: platform.gtfsId, code: platform.code },
            serviceDate: formatDate(serviceDate),
            scheduledArrival: formatLocalIso(localToInstant(serviceDate, trip.times[v.offset + 2])),
            scheduledDeparture: formatLocalIso(depart),
            minutesUntilDeparture: Math.floor((at - fromMs) / 60000),
          },
        });
      }
    }
    found.sort((a, b) => a.at - b.at);
    return found.slice(0, limit).map((f) => f.dep);
  }

  // Ordered stop lists for each direction, taken from the trip that calls at the most stops.
  routePatterns(route) {
    const routeIdx = this.data.routes.indexOf(route);
    const best = new Map();
    this.data.trips.forEach((trip, t) => {
      if (trip.route !== routeIdx) return;
      const key = String(trip.direction ?? trip.headsign);
      const current = best.get(key);
      if (current === undefined || this.data.trips[current].times.length < trip.times.length) best.set(key, t);
    });
    return [...best.values()].map((t) => {
      const trip = this.data.trips[t];
      const stops = [];
      for (let o = 0; o < trip.times.length; o += VISIT_WIDTH) stops.push(this.stopSummary(this.data.stops[trip.times[o]]));
      return { direction: trip.direction, destination: trip.headsign, stops };
    });
  }
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

function haversine(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}
