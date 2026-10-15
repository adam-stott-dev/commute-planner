// Door-to-door journeys: park and ride (drive + park + tram + walk) or drive all the way.
import { EXTRAS, COSTS, PARK_AND_RIDES } from "./config.js";
import { STOPS, stopIndex, tramLeg } from "./tram.js";
import { straightKm } from "./geo.js";
import { londonParts, toHHMM } from "./time.js";

export const PR = new Map(PARK_AND_RIDES.map((p) => [p.id, { ...p, name: p.name || p.stop, ...pick(STOPS[stopIndex(p.stop)]) }]));
function pick(s) { if (!s) throw new Error("park and ride stop missing from timetable"); return { lat: s.lat, lon: s.lon }; }

export const fuelCost = (km, mpg = COSTS.defaultMpg) => ((km * 2) / 1.609344 / mpg) * 4.54609 * (COSTS.petrolPencePerLitre / 100);
export const score = (o) => (o.totalMins == null ? 1e9 : o.totalMins + (o.cost.total * 60) / COSTS.valueOfTimePerHour);
const rank = (o) => (o.error ? 3 : o.noTrams ? 2 : o.parkingFull ? 1 : 0);
export const byBest = (a, b) => rank(a) - rank(b) || score(a) - score(b) || (a.totalMins ?? 1e9) - (b.totalMins ?? 1e9);

export function estimateDrive(from, to) {
  const km = straightKm(from, to), E = EXTRAS.estimate;
  return { driveMins: Math.round(km * E.perKmMins + E.baseMins), delayMins: null, km: +(km * E.roadKmPerStraightKm).toFixed(1), estimated: true };
}

// Where the car goes for a route: the park and ride stop, or the destination itself.
export const driveTarget = (r) => (r.mode === "park_ride" ? PR.get(r.stop_id) : { lat: r.dest_lat, lon: r.dest_lon });

export function parkRideJourney({ prId, dest, now, drive, mpg }) {
  const pr = PR.get(prId);
  const at = londonParts(new Date(now.getTime() + drive.driveMins * 60000));
  const ready = at.mins + EXTRAS.parkMins;
  const tram = tramLeg(pr.stop, dest, at.date, at.dow, ready);
  const usable = tram.mode === "tram";
  const fuel = fuelCost(drive.km, mpg), fare = usable ? tram.fare.price : 0;
  return {
    kind: "park_ride", stop_id: prId, name: pr.name, unofficial: !!pr.unofficial, spaces: pr.spaces ?? null,
    ...drive, parkMins: EXTRAS.parkMins, tram,
    totalMins: usable ? Math.round(drive.driveMins + EXTRAS.parkMins + tram.waitMins + tram.tramMins + tram.walkMins) : null,
    arriveAtStop: `${at.hour}:${at.minute}`, readyAt: toHHMM(ready),
    noTrams: !usable, parkingFull: Boolean(pr.fullBy && at.dow <= 5 && `${at.hour}:${at.minute}` >= pr.fullBy), parkingFullBy: pr.fullBy || null,
    cost: { fuel: +fuel.toFixed(2), tram: fare, parking: 0, total: +(fuel + fare).toFixed(2), zones: usable ? tram.fare.zones : null },
  };
}

export function driveJourney({ now, drive, mpg, parkingCost = 0, walkMins = 3 }) {
  const fuel = fuelCost(drive.km, mpg);
  const at = londonParts(new Date(now.getTime() + drive.driveMins * 60000));
  return {
    kind: "drive", name: "Drive all the way", ...drive, parkMins: EXTRAS.parkMins, walkMins,
    totalMins: Math.round(drive.driveMins + EXTRAS.parkMins + walkMins), arriveAtStop: `${at.hour}:${at.minute}`,
    noTrams: false, parkingFull: false,
    cost: { fuel: +fuel.toFixed(2), tram: 0, parking: +parkingCost, total: +(fuel + +parkingCost).toFixed(2) },
  };
}

// The journey for a saved route, given a drive time (live or estimated).
export function routeJourney(route, now, drive, mpg) {
  const dest = { lat: route.dest_lat, lon: route.dest_lon };
  const j = route.mode === "park_ride"
    ? parkRideJourney({ prId: route.stop_id, dest, now, drive, mpg })
    : driveJourney({ now, drive, mpg, parkingCost: route.parking_cost || 0, walkMins: route.walk_mins ?? 3 });
  return { ...j, score: j.totalMins == null ? null : Math.round(score(j)) };
}

// Every option from home to a destination, on estimated drive times, best first.
export function suggest({ home, dest, now, mpg, parkingCost = 0 }) {
  const opts = [...PR.keys()].map((id) => parkRideJourney({ prId: id, dest, now, drive: estimateDrive(home, PR.get(id)), mpg }));
  opts.push(driveJourney({ now, drive: estimateDrive(home, dest), mpg, parkingCost }));
  return opts.sort(byBest).map((o) => ({ ...o, score: o.totalMins == null ? null : Math.round(score(o)) }));
}

// A Date for a London wall-clock time on a given day (handles BST/GMT).
export function londonDate(dateKey, mins) {
  const [y, m, d] = dateKey.split("-").map(Number);
  let t = Date.UTC(y, m - 1, d, Math.floor(mins / 60), mins % 60);
  for (let i = 0; i < 2; i++) { const p = londonParts(new Date(t)); t -= ((p.mins - mins + 1440) % 1440 > 720 ? (p.mins - mins) - 1440 : (p.mins - mins)) * 60000; }
  return new Date(t);
}
